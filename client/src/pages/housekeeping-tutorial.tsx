import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { format, parseISO } from "date-fns";
import { it } from "date-fns/locale";
import {
  AlertCircle,
  ArrowDown,
  CalendarIcon,
  Clock,
  Copy,
  Download,
  Lock,
  RotateCcw,
  Users,
  Search,
  Upload,
} from "lucide-react";
import {
  assignApartment,
  cloneTutorialDay,
  formatCleaningDuration,
  parseTutorialDay,
  scheduleCleaner,
  TUTORIAL_DAY_TEMPLATE,
  tutorialDayToJson,
  TutorialDayError,
  unassignedApartments,
  type TutorialApartment,
  type TutorialDay,
  type TutorialPriority,
} from "@shared/tutorial-day";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { CleanerTriadMark, TaskTriadMark } from "@/components/triad-mark";
import { cn } from "@/lib/utils";
import { getCleanerHexColor } from "@/lib/cleaner-colors";
import { useToast } from "@/hooks/use-toast";

const STORAGE_IMPORTED = "wass_tutorial_imported_day";
const STORAGE_PRACTICE = "wass_tutorial_practice_day";

const PRIORITY_COLUMNS: Array<{
  priority: TutorialPriority;
  title: string;
  icon: "clock" | "alert-circle" | "arrow-down";
}> = [
  { priority: "early-out", title: "EARLY OUT", icon: "clock" },
  { priority: "high", title: "HIGH PRIORITY", icon: "alert-circle" },
  { priority: "low", title: "LOW PRIORITY", icon: "arrow-down" },
];

function readStoredDay(key: string): TutorialDay | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return parseTutorialDay(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeStoredDay(key: string, day: TutorialDay | null) {
  if (!day) {
    localStorage.removeItem(key);
    return;
  }
  localStorage.setItem(key, JSON.stringify(day));
}

function matchesSearch(apartment: TutorialApartment, query: string): boolean {
  if (!query) return true;
  const haystack = [
    apartment.task_id,
    apartment.logistic_code,
    apartment.alias,
    apartment.address,
    apartment.apt_code,
    apartment.customer_name,
    apartment.customer_reference,
    apartment.type_apt,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function downloadJson(filename: string, contents: string) {
  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ApartmentCard({
  apartment,
  highlighted,
  dragging,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  apartment: TutorialApartment;
  highlighted: boolean;
  dragging: boolean;
  onOpen: () => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
}) {
  return (
    <button
      type="button"
      draggable={!apartment.locked}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      data-testid={`tutorial-task-${apartment.logistic_code}`}
      className={cn(
        "relative flex min-h-[58px] w-full flex-col items-start rounded-md border-2 bg-background px-2 py-1.5 text-left shadow-sm",
        apartment.premium ? "border-amber-400" : "border-custom-blue",
        highlighted && "ring-2 ring-yellow-400",
        dragging && "opacity-50",
        apartment.locked && "cursor-not-allowed opacity-70",
      )}
    >
      {!apartment.confirmed_operation && (
        <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-gray-900 text-[10px] text-white">
          ?
        </span>
      )}
      {apartment.locked ? (
        <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-gray-600 text-white">
          <Lock className="h-2.5 w-2.5" />
        </span>
      ) : null}
      <div className="flex w-full items-center gap-1">
        <span className="text-[13px] font-extrabold leading-none">{apartment.logistic_code}</span>
        <TaskTriadMark triade={apartment.triade} size="sm" />
        {apartment.customer_reference ? (
          <span className="text-[11px] font-bold text-red-600">({apartment.customer_reference})</span>
        ) : null}
        {apartment.premium ? <Badge className="h-4 px-1 text-[10px]">Premium</Badge> : null}
        {apartment.collaborator_ids.length > 1 ? (
          <Badge className="h-4 bg-indigo-500 px-1 text-[10px] flex items-center text-white" title="Collaborazione">
            <Users className="h-2.5 w-2.5 text-white" strokeWidth={2.5} aria-hidden />
          </Badge>
        ) : null}
      </div>
      <span className="text-[10px] font-semibold opacity-80">
        {apartment.alias}
        {apartment.type_apt ? ` (${apartment.type_apt})` : ""}
      </span>
      <span className="text-[10px] text-muted-foreground">
        {apartment.checkout_time ? `↓${apartment.checkout_time}` : "↓ --"}{" "}
        {apartment.checkin_time ? `↑${apartment.checkin_time}` : "↑ --"} ·{" "}
        {formatCleaningDuration(apartment.cleaning_time)}
      </span>
    </button>
  );
}

export default function HousekeepingTutorial() {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importedDay, setImportedDay] = useState<TutorialDay | null>(() => readStoredDay(STORAGE_IMPORTED));
  const [day, setDay] = useState<TutorialDay | null>(
    () => readStoredDay(STORAGE_PRACTICE) ?? readStoredDay(STORAGE_IMPORTED),
  );
  const [paste, setPaste] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<TutorialApartment | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [copyDate, setCopyDate] = useState<Date>(new Date());
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    writeStoredDay(STORAGE_PRACTICE, day);
  }, [day]);

  const query = search.trim().toLowerCase();
  const workDateLabel = day ? format(parseISO(day.workDate), "dd/MM/yyyy", { locale: it }) : "";

  const applyImported = (next: TutorialDay, silent = false) => {
    const snapshot = cloneTutorialDay(next);
    setImportedDay(snapshot);
    setDay(cloneTutorialDay(snapshot));
    writeStoredDay(STORAGE_IMPORTED, snapshot);
    writeStoredDay(STORAGE_PRACTICE, snapshot);
    setImportError(null);
    setPaste("");
    if (!silent) {
      toast({
        title: "Giornata tutorial caricata",
        description: `${snapshot.apartments.length} appartamenti e ${snapshot.cleaners.length} cleaner. Nessun dato è stato scritto sul database.`,
      });
    }
  };

  const importUnknown = (raw: unknown) => {
    try {
      applyImported(parseTutorialDay(raw));
    } catch (error) {
      const message =
        error instanceof TutorialDayError
          ? error.message
          : error instanceof SyntaxError
            ? "JSON non valido."
            : "Import non riuscito.";
      setImportError(message);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    importUnknown(await file.text());
  };

  const resetPractice = () => {
    if (!importedDay) return;
    setDay(cloneTutorialDay(importedDay));
  };

  const clearDay = () => {
    setImportedDay(null);
    setDay(null);
    writeStoredDay(STORAGE_IMPORTED, null);
    writeStoredDay(STORAGE_PRACTICE, null);
  };

  const copyLiveDay = async (includeAssignments: boolean) => {
    const dateStr = format(copyDate, "yyyy-MM-dd");
    setCopying(true);
    setCopyDialogOpen(false);
    try {
      const username = (() => {
        try {
          return String(JSON.parse(localStorage.getItem("user") || "{}")?.username ?? "").trim();
        } catch {
          return "";
        }
      })();
      const response = await fetch(
        `/api/tutorial/day-snapshot?date=${encodeURIComponent(dateStr)}&assignments=${includeAssignments ? "1" : "0"}`,
        { headers: username ? { "x-wass-username": username } : {} },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.day) {
        throw new Error(payload?.error || "Copia giornata non riuscita");
      }
      applyImported(parseTutorialDay(payload.day), true);
      toast({
        title: includeAssignments ? "Giornata copiata con assegnazioni" : "Giornata copiata senza assegnazioni",
        description: `Dati del ${format(copyDate, "dd/MM/yyyy", { locale: it })} caricati solo nel tutorial.`,
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Copia non riuscita",
        description: error instanceof Error ? error.message : "Impossibile copiare la giornata",
      });
    } finally {
      setCopying(false);
    }
  };

  const moveTask = (taskId: number, cleanerId: number | null, sequence?: number) => {
    setDay((current) => (current ? assignApartment(current, taskId, cleanerId, sequence) : current));
  };

  const onDragStart = (event: DragEvent<HTMLButtonElement>, apartment: TutorialApartment) => {
    if (apartment.locked) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData("text/plain", String(apartment.task_id));
    event.dataTransfer.effectAllowed = "move";
    setDraggingId(apartment.task_id);
  };

  const readDraggedId = (event: DragEvent) => {
    const raw = event.dataTransfer.getData("text/plain");
    const id = Number(raw);
    return Number.isInteger(id) ? id : draggingId;
  };

  const schedules = useMemo(() => {
    if (!day) return new Map<number, ReturnType<typeof scheduleCleaner>>();
    return new Map(day.cleaners.map((cleaner) => [cleaner.id, scheduleCleaner(day, cleaner)]));
  }, [day]);

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground" data-viewer-allow="">
      <div className="mx-auto flex w-full max-w-[1920px] flex-1 flex-col px-4 pb-6 pt-14">
        <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          Tutorial locale: appartamenti e cleaner restano solo in questa pagina. Import, assegnazioni e reset non toccano il database.
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[25px] font-bold leading-[44px]">
              Tutorial Housekeeping{workDateLabel ? ` del ${workDateLabel}` : ""}
            </h1>
            <p className="text-sm text-muted-foreground">
              Importa una giornata finta, poi trascina gli appartamenti sui cleaner già convocati.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="border-2 border-custom-blue" data-testid="tutorial-copy-date">
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {format(copyDate, "dd/MM/yyyy", { locale: it })}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="end">
                <Calendar
                  mode="single"
                  selected={copyDate}
                  onSelect={(date) => date && setCopyDate(date)}
                  locale={it}
                />
              </PopoverContent>
            </Popover>
            <Button
              className="border-2 border-custom-blue"
              onClick={() => setCopyDialogOpen(true)}
              disabled={copying}
              data-testid="tutorial-copy-day"
            >
              <Copy className="mr-2 h-4 w-4" />
              {copying ? "Copia in corso…" : "Copia giornata"}
            </Button>
            <Button variant="outline" className="border-2 border-custom-blue" onClick={() => fileRef.current?.click()}>
              <Upload className="mr-2 h-4 w-4" />
              Importa JSON
            </Button>
            <Button
              variant="outline"
              className="border-2 border-custom-blue"
              onClick={() => downloadJson("tutorial-day.example.json", tutorialDayToJson(TUTORIAL_DAY_TEMPLATE))}
            >
              <Download className="mr-2 h-4 w-4" />
              Scarica formato
            </Button>
            {day ? (
              <>
                <Button variant="outline" onClick={resetPractice}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Ripristina import
                </Button>
                <Button variant="ghost" onClick={clearDay}>
                  Svuota
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            void onFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />

        {!day ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="rounded-lg border-2 border-custom-blue p-4">
              <h2 className="mb-2 text-lg font-semibold">Incolla la giornata</h2>
              <Textarea
                value={paste}
                onChange={(event) => setPaste(event.target.value)}
                placeholder='{"workDate":"2026-12-21","cleaners":[...],"apartments":[...]}'
                className="min-h-[280px] font-mono text-xs"
              />
              {importError ? <p className="mt-2 text-sm text-red-600">{importError}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={() => importUnknown(paste)} disabled={!paste.trim()}>
                  Carica JSON incollato
                </Button>
                <Button variant="outline" onClick={() => applyImported(parseTutorialDay(TUTORIAL_DAY_TEMPLATE))}>
                  Carica esempio minimo
                </Button>
              </div>
            </div>
            <div className="rounded-lg border p-4 text-sm">
              <h2 className="mb-2 text-lg font-semibold">Formato richiesto</h2>
              <p className="mb-3 text-muted-foreground">
                Un solo file JSON. I cleaner sono già convocati. Gli appartamenti senza{" "}
                <code>assigned_cleaner_id</code> restano nei container.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <strong>workDate</strong>: YYYY-MM-DD
                </li>
                <li>
                  <strong>cleaners[]</strong>: id, name, lastname, alias, role, start_time, end_time. Utili anche
                  contract_type, address, lat, lng.
                </li>
                <li>
                  <strong>apartments[]</strong>: task_id, logistic_code, alias, address, lat, lng, type_apt, priority
                  (early-out / high / low), cleaning_time in minuti, checkout_time, checkin_time, pax_out, pax_in,
                  customer_name, customer_reference.
                </li>
                <li>
                  Opzionali: premium, straordinaria, customer_note, confirmed_operation, locked, assigned_cleaner_id,
                  sequence.
                </li>
              </ul>
            </div>
          </div>
        ) : (
          <>
            <div className="relative mb-4">
              <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-custom-blue" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cerca task..."
                className="border-2 border-custom-blue pl-10"
                data-testid="input-search-task"
              />
            </div>

            <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              {PRIORITY_COLUMNS.map((column) => {
                const apartments = unassignedApartments(day, column.priority);
                const Icon = column.icon === "clock" ? Clock : column.icon === "alert-circle" ? AlertCircle : ArrowDown;
                return (
                  <div
                    key={column.priority}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDropTarget(column.priority);
                    }}
                    onDragLeave={() => setDropTarget((current) => (current === column.priority ? null : current))}
                    onDrop={(event) => {
                      event.preventDefault();
                      const taskId = readDraggedId(event);
                      if (taskId != null) moveTask(taskId, null);
                      setDropTarget(null);
                      setDraggingId(null);
                    }}
                    className={cn(
                      "rounded-lg border-2 border-custom-blue bg-custom-blue-light/40 p-3",
                      dropTarget === column.priority && "ring-2 ring-custom-blue",
                    )}
                  >
                    <div className="mb-3 flex items-center text-sm font-semibold">
                      <Icon className="mr-2 h-5 w-5 text-muted-foreground" />
                      {column.title}
                      <span className="ml-auto text-muted-foreground">{apartments.length}</span>
                    </div>
                    <div className="flex min-h-[120px] flex-col gap-2">
                      {apartments.map((apartment) => (
                        <ApartmentCard
                          key={apartment.task_id}
                          apartment={apartment}
                          highlighted={matchesSearch(apartment, query) && Boolean(query)}
                          dragging={draggingId === apartment.task_id}
                          onOpen={() => setSelected(apartment)}
                          onDragStart={(event) => onDragStart(event, apartment)}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDropTarget(null);
                          }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-lg border-2 border-custom-blue">
              <div className="border-b-2 border-custom-blue px-3 py-2 text-sm font-semibold">
                Timeline · {day.cleaners.length} cleaner convocati
              </div>
              <div className="divide-y">
                {day.cleaners.map((cleaner) => {
                  const stops = schedules.get(cleaner.id) ?? [];
                  const color = getCleanerHexColor(cleaner.id);
                  return (
                    <div
                      key={cleaner.id}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!cleaner.locked) setDropTarget(`cleaner-${cleaner.id}`);
                      }}
                      onDragLeave={() =>
                        setDropTarget((current) => (current === `cleaner-${cleaner.id}` ? null : current))
                      }
                      onDrop={(event) => {
                        event.preventDefault();
                        const taskId = readDraggedId(event);
                        if (taskId != null && !cleaner.locked) moveTask(taskId, cleaner.id);
                        setDropTarget(null);
                        setDraggingId(null);
                      }}
                      className={cn(
                        "grid gap-3 p-3 md:grid-cols-[220px_minmax(0,1fr)]",
                        dropTarget === `cleaner-${cleaner.id}` && "bg-custom-blue-light/50",
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                        <div>
                          <div className="flex items-center gap-1 font-semibold">
                            {cleaner.alias || `${cleaner.name} ${cleaner.lastname}`.trim()}
                            <CleanerTriadMark triade={cleaner.triade} size="sm" />
                            {cleaner.locked ? <Lock className="h-3.5 w-3.5 text-muted-foreground" /> : null}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {cleaner.name} {cleaner.lastname} · {cleaner.role}
                            {cleaner.locked ? " · bloccato" : ""}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {cleaner.start_time} – {cleaner.end_time} · {cleaner.contract_type}
                          </div>
                        </div>
                      </div>
                      <div className="flex min-h-[64px] flex-wrap gap-2">
                        {stops.length === 0 ? (
                          <p className="self-center text-sm text-muted-foreground">Nessun appartamento assegnato</p>
                        ) : (
                          stops.map((stop) => (
                            <div
                              key={stop.apartment.task_id}
                              onDragOver={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setDropTarget(`cleaner-${cleaner.id}-${stop.sequence}`);
                              }}
                              onDrop={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                const taskId = readDraggedId(event);
                                if (taskId != null && !cleaner.locked) moveTask(taskId, cleaner.id, stop.sequence - 1);
                                setDropTarget(null);
                                setDraggingId(null);
                              }}
                              className="w-[220px]"
                            >
                              <div className="mb-1 text-[11px] text-muted-foreground">
                                #{stop.sequence} · {stop.startTime}-{stop.endTime}
                                {stop.travelMinutes ? ` · viaggio ${stop.travelMinutes} min` : ""}
                              </div>
                              <ApartmentCard
                                apartment={stop.apartment}
                                highlighted={matchesSearch(stop.apartment, query) && Boolean(query)}
                                dragging={draggingId === stop.apartment.task_id}
                                onOpen={() => setSelected(stop.apartment)}
                                onDragStart={(event) => onDragStart(event, stop.apartment)}
                                onDragEnd={() => {
                                  setDraggingId(null);
                                  setDropTarget(null);
                                }}
                              />
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-lg" data-viewer-allow="">
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.logistic_code} · {selected.alias}
                </DialogTitle>
                <DialogDescription>{selected.address}</DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <div>
                  <dt className="text-muted-foreground">Tipo</dt>
                  <dd>{selected.type_apt}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Priorità</dt>
                  <dd>{selected.priority}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Durata</dt>
                  <dd>
                    {selected.cleaning_time} min ({formatCleaningDuration(selected.cleaning_time)})
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Pax out / in</dt>
                  <dd>
                    {selected.pax_out} / {selected.pax_in}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Check-out</dt>
                  <dd>
                    {selected.checkout_date} {selected.checkout_time ?? "--"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Check-in</dt>
                  <dd>
                    {selected.checkin_date} {selected.checkin_time ?? "--"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Cliente</dt>
                  <dd>{selected.customer_name}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Riferimento</dt>
                  <dd>{selected.customer_reference || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Triade</dt>
                  <dd className="flex items-center gap-2">
                    <TaskTriadMark triade={selected.triade} size="sm" />
                    {selected.triade?.name || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Triade cliente</dt>
                  <dd className="flex items-center gap-2">
                    <TaskTriadMark triade={selected.customer_triade} size="sm" />
                    {selected.customer_triade?.name || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Blocco</dt>
                  <dd>{selected.locked ? selected.locked_reason || "Bloccato" : "No"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Codice apt</dt>
                  <dd>{selected.apt_code || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Coordinate</dt>
                  <dd>
                    {selected.lat}, {selected.lng}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Nota cliente</dt>
                  <dd>{selected.customer_note || "—"}</dd>
                </div>
              </dl>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={copyDialogOpen} onOpenChange={setCopyDialogOpen}>
        <AlertDialogContent data-viewer-allow="">
          <AlertDialogHeader>
            <AlertDialogTitle>Copiare la giornata del {format(copyDate, "dd/MM/yyyy", { locale: it })}?</AlertDialogTitle>
            <AlertDialogDescription>
              Porto nel tutorial appartamenti, cleaner convocati, lock e triade di quella data. Il database non viene modificato.
              Scegli se copiare anche le assegnazioni.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <Button variant="outline" onClick={() => void copyLiveDay(false)}>
              Senza assegnazioni
            </Button>
            <Button onClick={() => void copyLiveDay(true)}>Con assegnazioni</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
