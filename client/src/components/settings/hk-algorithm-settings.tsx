import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  HK_CONSTRAINT_PRESETS,
  type HkConstraintSettings,
  type HkProfileLibrary,
} from "@shared/hk-constraint-settings";

const PRIORITY = [
  {
    title: "Partire dopo il checkout e finire prima del check-in",
    detail: "È il vincolo più importante. La pulizia non inizia prima dell'uscita e deve chiudersi prima dell'arrivo.",
  },
  {
    title: "Livelli triade",
    detail: "Un cleaner prende solo appartamenti del suo livello o più bassi. Se i cleaner non bastano, l'assegnazione non parte.",
  },
  {
    title: "Distanza tra appartamenti",
    detail: "Dopo orari e triade, i giri restano entro il massimo di minuti tra una tappa e l'altra.",
  },
  {
    title: "Carico di lavoro",
    detail: "Le ore si scelgono prima di Assegna: stessa media, oppure ore preferite cleaner per cleaner.",
  },
];

export function HkAlgorithmSettings({
  value,
  profiles,
  onChange,
}: {
  value: HkConstraintSettings;
  profiles: HkProfileLibrary;
  onChange: (next: { constraints: HkConstraintSettings; profiles: HkProfileLibrary }) => void;
}) {
  const travelMax = Number.isFinite(value.travelHardMaxMin) ? value.travelHardMaxMin : HK_CONSTRAINT_PRESETS.balanced.travelHardMaxMin;

  const writeTravelMax = (minutes: number) => {
    const nextValue = Math.min(180, Math.max(5, Math.round(minutes)));
    const constraints = { ...value, travelHardMaxMin: nextValue, travel: "hard" as const };
    onChange({
      constraints,
      profiles: {
        ...profiles,
        profiles: profiles.profiles.map((profile) =>
          profile.id === profiles.activeId ? { ...profile, settings: { ...profile.settings, travelHardMaxMin: nextValue, travel: "hard" } } : profile,
        ),
      },
    });
  };

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Come assegna</h2>
          <p className="text-sm text-muted-foreground">
            Cerca di rispettare tutti i vincoli e non lascia appartamenti fuori. I task preassegnati restano sul cleaner in cui sono già.
            Se mancano cleaner del livello giusto, Assegna si ferma e puoi scegliere di ignorare la triade.
          </p>
        </div>
        <ol className="divide-y rounded-xl border">
          {PRIORITY.map((item, index) => (
            <li key={item.title} className="flex gap-3 p-4">
              <span className="mt-0.5 text-sm font-medium text-muted-foreground">{index + 1}</span>
              <div>
                <div className="font-medium">{item.title}</div>
                <p className="text-sm text-muted-foreground">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Valore modificabile</h2>
        <div className="flex flex-col gap-3 rounded-xl border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <div className="font-medium">Massimo di viaggio tra appartamenti</div>
            <p className="text-sm text-muted-foreground">
              Minuti massimi tra una tappa e l'altra. Dopo Salva vale per la prova algoritmo e per Assegna in housekeeping.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="travel-hard-max" className="whitespace-nowrap text-sm">
              Massimo
            </Label>
            <Input
              id="travel-hard-max"
              type="number"
              min={5}
              max={180}
              step={5}
              value={travelMax}
              className="w-24"
              onChange={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next)) return;
                writeTravelMax(next);
              }}
            />
            <span className="text-sm text-muted-foreground">min</span>
          </div>
        </div>
      </section>
    </div>
  );
}
