import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { noteCategoryTone, noteChoiceChipClass, noteDeadlineChipClass, SUSPENDED_NOTES_CATEGORY_ID } from "@/lib/note-operative-tone";
import type { NoteOperativeHit } from "@/lib/note-operative-matches";
import { cn } from "@/lib/utils";
import { noteRichTextHtml, noteRichTextIsEmpty } from "@shared/note-rich-text";

/** Le sospese hanno testo formattato, le operative testo semplice. */
function NoteText({ note, rich }: { note: string; rich: boolean }) {
  const className = "mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-muted/60 px-3 py-2 text-sm leading-5 text-foreground";
  if (!rich) return <p className={className}>{note}</p>;
  if (noteRichTextIsEmpty(note)) return null;
  return <div className={className} dangerouslySetInnerHTML={{ __html: noteRichTextHtml(note) }} />;
}

/** Note divise per categoria, solo con i campi compilati. Usato nel dialog del task e nel registro chiavi. */
export function NoteOperativeHitList({ hits }: { hits: NoteOperativeHit[] }) {
  return (
    <>
      {hits.map((hit) => {
        const tone = noteCategoryTone(hit.categoryId, hit.dayOnly);
        return (
          <section key={hit.categoryId} className={cn("overflow-hidden rounded-xl border-2 bg-card shadow-sm", tone.border)}>
            <header className={cn("border-b px-3 py-1.5 text-sm font-semibold", tone.header, tone.border, tone.title)}>
              {hit.category}
            </header>
            <ul>
              {hit.entries.map((entry, index) => {
                const clock = entry.time ? entry.time.replace(/^0(\d:)/, "$1") : null;
                return (
                  <li key={`${hit.category}-${index}`} className="border-b border-border/50 px-3 py-2 last:border-b-0">
                    {entry.choice || clock || entry.billing ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.choice ? (
                          <span
                            className={cn(
                              "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                              noteChoiceChipClass(entry.choice),
                            )}
                          >
                            {entry.choice}
                          </span>
                        ) : null}
                        {clock ? (
                          <span
                            className={cn(
                              "inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold",
                              noteDeadlineChipClass(entry.choice, tone.chip),
                            )}
                          >
                            entro le {clock}
                          </span>
                        ) : null}
                        {entry.billing ? (
                          <span
                            className={cn(
                              "inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium uppercase",
                              entry.billing === "Sì"
                                ? "border-green-600 bg-green-500/30 text-green-800 dark:border-green-400 dark:bg-green-500/40 dark:text-green-200"
                                : "border-red-500 bg-red-500/20 text-red-700 dark:text-red-300",
                            )}
                          >
                            {entry.billing === "Sì" ? "Da fatturare" : "Da non fatturare"}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {entry.street ? <p className="mt-1.5 text-sm leading-5 text-foreground/80">{entry.street}</p> : null}
                    {entry.reasons.map((reason) => (
                      <p key={reason.label} className="mt-1.5 text-sm leading-5 text-foreground">
                        <span className="text-muted-foreground">{reason.label}: </span>
                        {reason.text}
                      </p>
                    ))}
                    {entry.materials.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {entry.materials.map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center rounded border border-yellow-600 bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {entry.notes.map((note) => (
                      <NoteText key={note} note={note} rich={hit.categoryId === SUSPENDED_NOTES_CATEGORY_ID} />
                    ))}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

export function NoteOperativeTaskPanel({
  hits,
  onOpen,
}: {
  hits: NoteOperativeHit[];
  onOpen: () => void;
}) {
  if (hits.length === 0) return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-extrabold uppercase tracking-wide text-foreground">Note operative</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-viewer-allow=""
          className="h-7 border-2 border-custom-blue px-2"
          onClick={onOpen}
        >
          <ClipboardList className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          Apri
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        <NoteOperativeHitList hits={hits} />
      </div>
    </div>
  );
}
