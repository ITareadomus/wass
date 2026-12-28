import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NoteOperativeHitList } from "@/components/note-operative-task-panel";
import type { NoteSheet } from "@/components/passaggio-consegne-dialog";
import type { NoteOperativeHit } from "@/lib/note-operative-matches";
import { SUSPENDED_NOTES_CATEGORY_ID } from "@/lib/note-operative-tone";

/** Pallino viola sulla riga della chiave: c'è almeno una nota operativa o sospesa per quel codice. */
export function KeyNotesBadge({ logisticCode, onOpen }: { logisticCode: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="button-key-notes"
      data-viewer-allow=""
      title="Vedi le note di questo appartamento"
      aria-label={`Vedi le note operative e sospese di ${logisticCode}`}
      onClick={onOpen}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-purple-600 bg-white text-purple-600 touch-manipulation hover:bg-purple-100"
    >
      <ClipboardList className="h-5 w-5" aria-hidden />
    </button>
  );
}

export function KeyNotesDialog({
  open,
  logisticCode,
  hits,
  onOpenChange,
  onOpenSheet,
}: {
  open: boolean;
  logisticCode: string;
  hits: NoteOperativeHit[];
  onOpenChange: (open: boolean) => void;
  onOpenSheet: (sheet: NoteSheet) => void;
}) {
  const hasSuspended = hits.some((hit) => hit.categoryId === SUSPENDED_NOTES_CATEGORY_ID);
  const hasOperative = hits.some((hit) => hit.categoryId !== SUSPENDED_NOTES_CATEGORY_ID);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-viewer-allow="" className="!flex max-h-[88vh] max-w-lg flex-col gap-4">
        <DialogHeader>
          <DialogTitle>Note di {logisticCode}</DialogTitle>
          <DialogDescription className="sr-only">Note operative e sospese di questo appartamento</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
          <NoteOperativeHitList hits={hits} />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {hasOperative ? (
            <Button
              type="button"
              variant="outline"
              data-testid="button-open-operative-notes"
              className="border-2 border-green-600 text-green-700 hover:text-green-700 dark:text-green-300"
              onClick={() => onOpenSheet("operative")}
            >
              Apri note operative
            </Button>
          ) : null}
          {hasSuspended ? (
            <Button
              type="button"
              variant="outline"
              data-testid="button-open-suspended-notes"
              className="border-2 border-purple-600 text-purple-700 hover:text-purple-700 dark:text-purple-300"
              onClick={() => onOpenSheet("suspended")}
            >
              Apri note sospese
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
