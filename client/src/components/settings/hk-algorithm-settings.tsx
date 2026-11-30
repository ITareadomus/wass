import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Check, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import {
  HK_BUILTIN_PROFILES,
  HK_CONSTRAINT_FIELDS,
  HK_CONSTRAINT_PRESETS,
  constraintOrderOf,
  nextCustomProfileId,
  sameHkConstraintSettings,
  type ConstraintMode,
  type HkConstraintRankId,
  type HkConstraintSettings,
  type HkNamedProfile,
  type HkProfileLibrary,
} from "@shared/hk-constraint-settings";

const PRESET_DETAILS = Object.fromEntries(HK_BUILTIN_PROFILES.map((preset) => [preset.id, preset.detail]));

const MODE_LABELS: Array<{ id: ConstraintMode; label: string }> = [
  { id: "off", label: "Spento" },
  { id: "soft", label: "Preferibile" },
  { id: "hard", label: "Obbligatorio" },
];

function ConstraintRankRow({
  id,
  position,
  children,
}: {
  id: HkConstraintRankId;
  position: number;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex gap-3 bg-background p-4", isDragging && "relative z-10 shadow-lg")}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="mt-0.5 flex h-9 w-9 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing"
        aria-label={`Sposta, posizione ${position}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function ModeSwitch({
  value,
  onChange,
}: {
  value: ConstraintMode;
  onChange: (mode: ConstraintMode) => void;
}) {
  return (
    <div className="inline-flex shrink-0 rounded-lg border bg-muted p-1" role="group">
      {MODE_LABELS.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm transition-colors",
            value === option.id
              ? "bg-background font-medium text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function HkAlgorithmSettings({
  value,
  profiles,
  onChange,
}: {
  value: HkConstraintSettings;
  profiles: HkProfileLibrary;
  onChange: (next: { constraints: HkConstraintSettings; profiles: HkProfileLibrary }) => void;
}) {
  const groups = Array.from(new Set(HK_CONSTRAINT_FIELDS.map((field) => field.group)));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const stateRef = useRef({ value, profiles });
  stateRef.current = { value, profiles };
  const active = profiles.profiles.find((profile) => profile.id === profiles.activeId) ?? profiles.profiles[0];
  const [triadeLevels, setTriadeLevels] = useState<Array<{ weight: 1 | 2 | 3; name: string }>>([
    { weight: 1, name: "Livello 1" },
    { weight: 2, name: "Livello 2" },
    { weight: 3, name: "Livello 3" },
  ]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/triade/catalog")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.levels)) return;
        setTriadeLevels([1, 2, 3].map((weight) => {
          const match = data.levels.find((level: { weight?: number }) => Number(level?.weight) === weight);
          const name = String(match?.name ?? "").trim();
          return { weight: weight as 1 | 2 | 3, name: name || `Livello ${weight}` };
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const publish = (constraints: HkConstraintSettings, library: HkProfileLibrary) => {
    stateRef.current = { value: constraints, profiles: library };
    onChange({ constraints, profiles: library });
  };

  const writeActive = (constraints: HkConstraintSettings) => {
    const current = stateRef.current.profiles;
    publish(constraints, {
      ...current,
      profiles: current.profiles.map((profile) =>
        profile.id === current.activeId ? { ...profile, settings: constraints } : profile,
      ),
    });
  };

  const selectProfile = (profile: HkNamedProfile) => {
    setConfirmDeleteId(null);
    const current = stateRef.current.profiles;
    publish({ ...profile.settings }, { ...current, activeId: profile.id });
  };

  const startRename = (profile: HkNamedProfile) => {
    setConfirmDeleteId(null);
    setEditingId(profile.id);
    setDraftName(profile.name);
  };

  const commitRename = (profile: HkNamedProfile) => {
    const name = draftName.trim().slice(0, 40);
    setEditingId(null);
    if (!name || name === profile.name) return;
    const current = stateRef.current;
    publish(current.value, {
      ...current.profiles,
      profiles: current.profiles.profiles.map((item) => (item.id === profile.id ? { ...item, name } : item)),
    });
  };

  const addProfile = () => {
    const current = stateRef.current;
    if (current.profiles.profiles.length >= 12) return;
    const id = nextCustomProfileId(current.profiles.profiles);
    const created: HkNamedProfile = {
      id,
      name: "Nuovo profilo",
      builtin: null,
      settings: { ...current.value },
    };
    publish(current.value, { activeId: id, profiles: [...current.profiles.profiles, created] });
    setEditingId(id);
    setDraftName(created.name);
    setConfirmDeleteId(null);
  };

  const deleteProfile = (profile: HkNamedProfile) => {
    if (profile.builtin) return;
    const current = stateRef.current;
    const remaining = current.profiles.profiles.filter((item) => item.id !== profile.id);
    const nextActive = current.profiles.activeId === profile.id ? remaining[0]?.id ?? "balanced" : current.profiles.activeId;
    const next = remaining.find((item) => item.id === nextActive);
    publish(next ? { ...next.settings } : current.value, { activeId: nextActive, profiles: remaining });
    setConfirmDeleteId(null);
    setEditingId(null);
  };

  const setMode = (id: keyof HkConstraintSettings, mode: ConstraintMode) => {
    writeActive({ ...stateRef.current.value, [id]: mode });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const constraintOrder = constraintOrderOf(value.constraintOrder);

  const onConstraintDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const current = stateRef.current.value;
    const order = constraintOrderOf(current.constraintOrder);
    const from = order.indexOf(String(active.id) as HkConstraintRankId);
    const to = order.indexOf(String(over.id) as HkConstraintRankId);
    if (from < 0 || to < 0) return;
    writeActive({ ...current, constraintOrder: arrayMove(order, from, to) });
  };

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Profili</h2>
          <p className="text-sm text-muted-foreground">
            Aggiungi un profilo, cambiane il nome e regola gli switch. Dopo Salva, l'assegnazione li confronta tutti in timeline.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {profiles.profiles.map((profile) => {
            const selected = profile.id === active?.id;
            const editing = editingId === profile.id;
            return (
              <div
                key={profile.id}
                className={cn(
                  "rounded-xl border p-4 text-left transition-colors",
                  selected ? "border-primary bg-primary/5" : "hover:bg-muted/60",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  {editing ? (
                    <input
                      autoFocus
                      aria-label="Nome del profilo"
                      value={draftName}
                      maxLength={40}
                      onChange={(event) => setDraftName(event.target.value)}
                      onBlur={() => commitRename(profile)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename(profile);
                        }
                        if (event.key === "Escape") setEditingId(null);
                      }}
                      className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm font-medium"
                    />
                  ) : (
                    <button type="button" onClick={() => selectProfile(profile)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate font-medium">{profile.name}</span>
                    </button>
                  )}
                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      aria-label={editing ? "Conferma nome" : `Rinomina ${profile.name}`}
                      onMouseDown={(event) => {
                        if (editing) event.preventDefault();
                      }}
                      onClick={() => (editing ? commitRename(profile) : startRename(profile))}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {editing ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
                    </button>
                    {profile.builtin ? null : confirmDeleteId === profile.id ? (
                      <button
                        type="button"
                        onClick={() => deleteProfile(profile)}
                        className="rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10"
                      >
                        Elimina
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Elimina ${profile.name}`}
                        onClick={() => setConfirmDeleteId(profile.id)}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
                <button type="button" onClick={() => selectProfile(profile)} className="mt-1 w-full text-left">
                  <p className="text-sm text-muted-foreground">
                    {profile.builtin && sameHkConstraintSettings(profile.settings, HK_CONSTRAINT_PRESETS[profile.builtin])
                      ? PRESET_DETAILS[profile.builtin]
                      : profile.builtin
                        ? "Parte da un profilo di base, con switch modificati."
                        : "Profilo creato da te."}
                  </p>
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={addProfile}
            disabled={profiles.profiles.length >= 12}
            className="flex min-h-24 items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-sm font-medium text-muted-foreground hover:bg-muted/60 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Aggiungi profilo
          </button>
        </div>
      </div>

      {groups.map((group) => (
        <section key={group} className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{group}</h2>
            <Button type="button" variant="outline" onClick={() => setPriorityOpen(true)}>
              Priorità vincoli
            </Button>
          </div>
          <div className="divide-y rounded-xl border">
            {HK_CONSTRAINT_FIELDS.filter((field) => field.group === group).map((field) => {
              const mode = value[field.id] as ConstraintMode;
              return (
                <div key={field.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="max-w-xl">
                    <div className="font-medium">{field.title}</div>
                    <p className="text-sm text-muted-foreground">{field.detail}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {field.id === "formatoreTriade" && (
                      <div className="flex flex-wrap items-center gap-3">
                        {triadeLevels.map((level) => {
                          const key = `formatoreLevel${level.weight}` as "formatoreLevel1" | "formatoreLevel2" | "formatoreLevel3";
                          return (
                            <div key={level.weight} className="flex items-center gap-2">
                              <Checkbox
                                id={`formatore-triade-${level.weight}`}
                                checked={Boolean(value[key])}
                                onCheckedChange={(checked) => {
                                  const current = stateRef.current.value;
                                  writeActive({ ...current, [key]: checked === true });
                                }}
                              />
                              <Label htmlFor={`formatore-triade-${level.weight}`} className="cursor-pointer text-sm">
                                {level.name}
                              </Label>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {field.id === "travel" && (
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
                          disabled={value.travel === "off"}
                          value={value.travelHardMaxMin}
                          className="w-24"
                          onChange={(event) => {
                            const next = Number(event.target.value);
                            if (!Number.isFinite(next)) return;
                            writeActive({
                              ...value,
                              travelHardMaxMin: Math.min(180, Math.max(5, Math.round(next))),
                            });
                          }}
                        />
                        <span className="text-sm text-muted-foreground">min</span>
                      </div>
                    )}
                    <ModeSwitch value={mode} onChange={(next) => setMode(field.id, next)} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <Dialog open={priorityOpen} onOpenChange={setPriorityOpen}>
        <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Priorità vincoli</DialogTitle>
            <DialogDescription>
              Trascina dalla maniglia. Il primo vince quando due vincoli della stessa forza non possono stare insieme. Un obbligatorio resta più forte di un preferibile, anche se sta più in basso.
            </DialogDescription>
          </DialogHeader>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onConstraintDragEnd}>
            <SortableContext items={constraintOrder} strategy={verticalListSortingStrategy}>
              <div className="divide-y rounded-xl border">
                {constraintOrder.map((id, index) => {
                  const field = HK_CONSTRAINT_FIELDS.find((item) => item.id === id);
                  if (!field) return null;
                  return (
                    <ConstraintRankRow key={field.id} id={field.id as HkConstraintRankId} position={index + 1}>
                      <div className="font-medium">
                        <span className="mr-2 text-muted-foreground">{index + 1}</span>
                        {field.title}
                      </div>
                      <p className="text-sm text-muted-foreground">{field.detail}</p>
                    </ConstraintRankRow>
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>
        </DialogContent>
      </Dialog>

      <p className="text-sm text-muted-foreground">
        Obbligatorio evita quell'abbinamento finché c'è un'altra scelta. Preferibile lo fa pesare. Spento lo ignora. Se due obbligatori si scontrano, vince quello più in alto; lo stesso vale tra due preferibili. Ogni cleaner resta entro 4 task; un quinto entra solo se con 4 i task non ci stanno tutti. Se i posti bastano, ogni task viene assegnato.
        {active ? ` Il profilo aperto è ${active.name}.` : ""}
      </p>
    </div>
  );
}
