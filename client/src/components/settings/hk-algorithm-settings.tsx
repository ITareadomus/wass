import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  HK_CONSTRAINT_PRESETS,
  HK_RANKABLE_CONSTRAINT_LABELS,
  rankableConstraintOrder,
  withRankableConstraintOrder,
  type HkConstraintSettings,
  type HkProfileLibrary,
  type HkRankableConstraintId,
} from "@shared/hk-constraint-settings";
import { ChevronDown, ChevronUp } from "lucide-react";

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
  const rankable = rankableConstraintOrder(value.constraintOrder);

  const writeSettings = (constraints: HkConstraintSettings) => {
    onChange({
      constraints,
      profiles: {
        ...profiles,
        profiles: profiles.profiles.map((profile) =>
          profile.id === profiles.activeId ? { ...profile, settings: { ...constraints } } : profile,
        ),
      },
    });
  };

  const writeTravelMax = (minutes: number) => {
    const nextValue = Math.min(180, Math.max(5, Math.round(minutes)));
    writeSettings({ ...value, travelHardMaxMin: nextValue, travel: "hard" });
  };

  const moveConstraint = (id: HkRankableConstraintId, direction: -1 | 1) => {
    const index = rankable.indexOf(id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= rankable.length) return;
    const next = rankable.slice();
    const [item] = next.splice(index, 1);
    next.splice(nextIndex, 0, item);
    writeSettings({
      ...value,
      constraintOrder: withRankableConstraintOrder(value.constraintOrder, next),
    });
  };

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Come assegna</h2>
          <p className="text-sm text-muted-foreground">
            Cerca di rispettare tutti i vincoli e non lascia appartamenti fuori. I task preassegnati restano sul cleaner in cui sono già.
            Se due vincoli non possono stare insieme, conta prima quello più in alto. Sposta le voci per cambiare l&apos;importanza.
            Se mancano cleaner del livello giusto, Assegna si ferma e puoi scegliere di ignorare la triade.
          </p>
        </div>
        <ol className="divide-y rounded-xl border">
          {rankable.map((id, index) => {
            const item = HK_RANKABLE_CONSTRAINT_LABELS[id];
            return (
              <li key={id} className="flex items-start gap-3 p-4">
                <span className="mt-1 w-5 text-sm font-medium text-muted-foreground">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{item.title}</div>
                  <p className="text-sm text-muted-foreground">{item.detail}</p>
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    disabled={index === 0}
                    onClick={() => moveConstraint(id, -1)}
                    aria-label={`Alza ${item.title}`}
                    data-testid={`button-raise-constraint-${id}`}
                  >
                    <ChevronUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    disabled={index === rankable.length - 1}
                    onClick={() => moveConstraint(id, 1)}
                    aria-label={`Abbassa ${item.title}`}
                    data-testid={`button-lower-constraint-${id}`}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Valore modificabile</h2>
        <div className="flex flex-col gap-3 rounded-xl border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <div className="font-medium">Massimo di viaggio tra appartamenti</div>
            <p className="text-sm text-muted-foreground">
              Minuti massimi tra una tappa e l&apos;altra. Dopo Salva vale per la prova algoritmo e per Assegna in housekeeping.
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
