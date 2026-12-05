import { supabase } from "@/integrations/supabase/client";
import { getErrorMessage } from "@/lib/errorUtils";
import { classifyWriteFailure } from "./writeOutcome";

/**
 * What the pre-migration deletion path managed to do
 * (PAPERLUME-PAPER-DELETION-RELIABILITY-001C).
 *
 *  - `deleted`: the DELETE answered without an error. `cleanupFailed` says
 *    whether Storage then failed to remove an attachment. On this path that
 *    failure is unrecoverable (nothing records the paths), so the caller must
 *    say so rather than report an unqualified success.
 *  - `not-sent`: the attachment paths could not be read, so the DELETE was
 *    never sent. Nothing changed.
 *  - `rejected`: the database refused the DELETE (`classifyWriteFailure`).
 *    Nothing was deleted.
 *  - `uncertain`: the DELETE got no usable answer, so it may have committed.
 *    Storage was not touched: removing files for papers that may still exist
 *    would destroy their attachments. `hadAttachments` says whether any files
 *    were waiting for that cleanup.
 */
export type LegacyPaperDeletionResult =
  | { outcome: "deleted"; cleanupFailed: boolean }
  | { outcome: "not-sent"; message: string }
  | { outcome: "rejected"; message: string }
  | { outcome: "uncertain"; hadAttachments: boolean };

/**
 * Delete papers the way PaperLume did before the durable cleanup queue existed.
 *
 * Reached only when `delete_papers_with_attachment_cleanup` is absent — that is,
 * on a database that predates migration `20260904120000`. Merging to `main`
 * deploys the frontend through Vercel while the migration is a separate step, so
 * this window is real and paper deletion has to keep working inside it.
 *
 * The sequence is unchanged from what shipped: read the attachment paths, delete
 * the papers (metadata cascades, quota refunds), then ask Storage to remove the
 * objects. The cleanup is best-effort and, on failure, lossy — that is precisely
 * the gap the queue closes, and it cannot be closed from the client against a
 * schema that has no queue.
 *
 * One thing IS fixed here, because it is a defect rather than a limitation:
 * `storage.remove()` reports most failures by RETURNING `{ error }` rather than
 * throwing, so the original `try { await remove() } catch` reported success for
 * every one of them. Both shapes now count, and the caller can tell the user the
 * truth about what remains.
 */
export async function legacyDeletePapersWithBestEffortCleanup(
  userId: string,
  paperIds: readonly string[],
): Promise<LegacyPaperDeletionResult> {
  // Attachment paths must be read BEFORE the delete — the cascade takes the
  // metadata rows with the papers.
  let storagePaths: string[];
  try {
    const { data: attachments, error: readError } = await supabase
      .from("paper_attachments")
      .select("file_path")
      .in("paper_id", [...paperIds]);
    if (readError) {
      return { outcome: "not-sent", message: getErrorMessage(readError) };
    }
    storagePaths = (attachments ?? []).map((row) => row.file_path);
  } catch (error) {
    return { outcome: "not-sent", message: getErrorMessage(error) };
  }

  // The explicit `.eq("user_id", userId)` is defense-in-depth on top of the
  // `papers` table's RLS, matching every other mutation in this hook family.
  let deleteError: unknown;
  try {
    ({ error: deleteError } = await supabase
      .from("papers")
      .delete()
      .in("id", [...paperIds])
      .eq("user_id", userId));
  } catch {
    return { outcome: "uncertain", hadAttachments: storagePaths.length > 0 };
  }

  if (deleteError) {
    return classifyWriteFailure(deleteError as { code?: unknown }) === "rejected"
      ? { outcome: "rejected", message: getErrorMessage(deleteError) }
      : { outcome: "uncertain", hadAttachments: storagePaths.length > 0 };
  }

  if (storagePaths.length === 0) {
    return { outcome: "deleted", cleanupFailed: false };
  }

  let cleanupFailed = false;
  try {
    const { error: storageError } = await supabase.storage.from("attachments").remove(storagePaths);
    cleanupFailed = Boolean(storageError);
  } catch {
    cleanupFailed = true;
  }

  return { outcome: "deleted", cleanupFailed };
}
