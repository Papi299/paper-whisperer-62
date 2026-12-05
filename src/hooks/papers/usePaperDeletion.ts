import { useCallback, useEffect, useRef } from "react";
import { useQueryClient, type InfiniteData, type Query, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { queryKeys } from "@/lib/queryKeys";
import { drainAttachmentCleanupQueue, type AttachmentCleanupResult } from "@/lib/attachmentCleanup";
import { noteAttachmentCleanupObjectPresent } from "@/lib/attachmentCleanupAvailability";
import { isPaperHeldByStudyError } from "@/lib/studyRecord/paperGuards";
import { legacyDeletePapersWithBestEffortCleanup } from "./deletePapersCompat";
import {
  DELETION_RECONCILIATION_TIMEOUT_MS,
  distinctPaperIds,
  reconcilePaperDeletion,
  requestPaperDeletion,
} from "./paperDeletion";
import { usePaperCacheHelpers } from "./usePaperCacheHelpers";
import { useResolvedFilterParams } from "./useResolvedFilterParams";
import type { PapersPage, ServerFilterParams, ServerSortParams } from "./types";

/** The words one kind of deletion (single or bulk) uses for each outcome. */
export interface PaperDeletionCopy {
  /**
   * Confirmed: the database answered that it deleted every requested paper
   * (on the pre-migration path: its DELETE returned no error).
   */
  deletedTitle: string;
  /** Refused by the database for any reason but a study record, or never sent. */
  failedTitle: string;
  failedDescription: string;
  /** Refused because a study record links to a paper. */
  heldTitle: string;
  heldDescription: string;
  /** Unconfirmed, then reconciled: what the refreshed library holds. */
  reconciledAbsent: string;
  reconciledPresent: string;
  reconciledPartial: (absent: number, requested: number) => string;
  /** Pre-migration path only: papers observed gone after an unconfirmed DELETE kept their files. */
  attachmentsMayRemain: string;
}

/** Copy shared by single and bulk deletion. */
export const PAPER_DELETION_COPY = {
  cleanupPending: "Attachment file cleanup is pending and will retry automatically.",
  cleanupFailed: "One or more attachment files could not be removed.",
  unconfirmedTitle: "Deletion could not be confirmed",
  /**
   * The exact-ID read failed or ran out of time, or the deletion failed
   * unexpectedly after its request was sent: nothing is known.
   */
  unchecked: "Your library could not be checked. Reload the page before you try again.",
  /** The exact-ID read succeeded, but the library on screen was not re-read. */
  unrefreshed: "Your library could not be refreshed. Reload the page before you try again.",
} as const;

/** How a call to `deletePapers` ended, for callers and tests. */
export type PaperDeletionOutcome =
  /** The database confirmed the deletion (on the pre-migration path: its DELETE returned no error). */
  | "deleted"
  /** The database refused, or the request was never sent; a re-read of the library was requested. */
  | "rejected"
  /** No confirmation; the library was re-read and the user told what it holds. */
  | "reconciled"
  /**
   * No confirmation, and the requested papers could not be read back, or the
   * library on screen was not fully re-read, or the deletion failed
   * unexpectedly after its request was sent.
   */
  | "unreconciled"
  /**
   * The user signed out or changed, or the Dashboard unmounted, before it
   * ended: nothing was shown, the answer wrote nothing, and that user's
   * library was marked stale.
   */
  | "abandoned"
  /** Nothing to do. */
  | "skipped";

export interface PaperDeletionOptions {
  /** Bound on reconciliation. Tests shorten it. */
  reconciliationTimeoutMs?: number;
}

/** A query's write counter when an operation began. */
type QueryMark = { dataUpdateCount: number } | undefined;

function markQuery(queryClient: QueryClient, queryKey: QueryKey): QueryMark {
  const state = queryClient.getQueryState(queryKey);
  return state ? { dataUpdateCount: state.dataUpdateCount } : undefined;
}

/**
 * Lower a cached count by a confirmed number of deleted papers. A read of the
 * count still running may have read the database before the deletion committed,
 * and a refetch joins a first read rather than restarting it, so that read is
 * cancelled and the count is read again if it is on screen, or marked stale if
 * not. Otherwise a count with no value yet (its own query fills it in), or one
 * the caller knows the deletion took nothing from (a delta of 0), is left as it
 * is. The count is lowered only if the number is known, the count is not marked
 * stale, and nothing has written or re-read it since the request (a newer value
 * may already include the deletion); if not, it is read again if it is on
 * screen, or marked stale if not.
 */
function applyConfirmedDelta(queryClient: QueryClient, queryKey: QueryKey, mark: QueryMark, delta: number | null): void {
  const state = queryClient.getQueryState<number>(queryKey);
  if (!state) return;
  if (state.fetchStatus !== "idle") {
    void queryClient.cancelQueries({ queryKey, exact: true });
    void queryClient.invalidateQueries({ queryKey, exact: true });
    return;
  }
  if (state.data === undefined || delta === 0) return;
  const unchanged =
    delta !== null &&
    mark !== undefined &&
    state.dataUpdateCount === mark.dataUpdateCount &&
    !state.isInvalidated &&
    typeof state.data === "number";
  if (unchanged) {
    queryClient.setQueryData<number>(queryKey, Math.max(0, (state.data as number) - (delta as number)));
  } else {
    void queryClient.invalidateQueries({ queryKey, exact: true });
  }
}

/**
 * Shared single and bulk paper deletion with truthful outcomes
 * (PAPERLUME-PAPER-DELETION-RELIABILITY-001C).
 *
 * The rows leave the list at once, so focus can move on; nothing else changes
 * until the database answers:
 *
 *  - **Confirmed**: the total falls by the confirmed number and the filtered
 *    count by how many of the papers the shown filter held, each only if that
 *    number is known, the count is idle and not marked stale, and nothing has
 *    written or re-read it since the request; otherwise it is read again if on
 *    screen, or marked stale if not. A count with no value yet is left as it is
 *    unless a read of it is running, and so is one the deletion took nothing
 *    from, if the database returned a number (the pre-migration path returns
 *    none, so there such a count is read again if on screen, or marked stale if
 *    not). Other filters' counts are marked stale, and read again if on screen.
 *    Every cached list and select-all set loses the deleted papers. A read of
 *    any of these still running may predate the deletion: it is cancelled, and
 *    the query is read again if it is on screen, or marked stale if not. The
 *    attachment cleanup queue drains, as before. A cleanup failure is a
 *    warning, never a restore.
 *  - **Refused**: the rows come back (only if nothing has changed the list or
 *    successfully re-read it since the removal), a re-read of the library is
 *    requested, and the user is told it was not deleted. Counts were never
 *    lowered, so there is nothing to undo.
 *  - **Unconfirmed** (no answer, or one that does not confirm the request):
 *    no retry and no fallback. The library is re-read and the requested ids
 *    are read back directly. The rows follow the exact-id read only if
 *    nothing has changed the list or successfully re-read it since the
 *    removal; when that read fails or runs out of time, the list as it was
 *    before the removal is put back on the same condition. The user is told
 *    what was observed, or that it could not be observed. Bounded by
 *    `reconciliationTimeoutMs`.
 *
 * After every await it checks that the same user is still signed in with the
 * Dashboard mounted; if not, it only marks that user's caches stale (after a
 * confirmed deletion it only stops: its cache work is already done).
 */
export function usePaperDeletion(
  userId: string | undefined,
  serverFilterParams: ServerFilterParams,
  serverSortParams: ServerSortParams,
  options?: PaperDeletionOptions,
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // The list on screen is keyed by the last RESOLVED filter params. Writing to
  // the raw params' key while a filter is resolving would miss it.
  const filterParams = useResolvedFilterParams(serverFilterParams);
  const { cancelQueries, updatePapersCache } = usePaperCacheHelpers(userId, filterParams, serverSortParams);
  const timeoutMs = options?.reconciliationTimeoutMs ?? DELETION_RECONCILIATION_TIMEOUT_MS;

  /** The user this hook is mounted for; cleared on unmount and on a change of user. */
  const liveUserRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    liveUserRef.current = userId;
    return () => {
      liveUserRef.current = undefined;
    };
  }, [userId]);

  const deletePapers = useCallback(
    async (paperIds: readonly string[], copy: PaperDeletionCopy): Promise<PaperDeletionOutcome> => {
      const uid = userId;
      if (!uid || paperIds.length === 0) return "skipped";

      const isLive = () => liveUserRef.current === uid;
      const ids = distinctPaperIds(paperIds);
      const idSet = new Set(ids);
      const isRequested = (id: string) => idSet.has(id.toLowerCase());

      const listKey = queryKeys.papers.list(uid, filterParams, serverSortParams);
      const countKey = queryKeys.papers.count(uid);
      const filteredCountKey = queryKeys.papers.filteredCount(uid, filterParams);
      const filteredIdsKey = queryKeys.papers.filteredIds(uid, filterParams);

      /** Mark every cache this deletion can change as stale, without writing or fetching. */
      const markLibraryStale = () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(uid), refetchType: "none" });
        void queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(uid), refetchType: "none" });
        void queryClient.invalidateQueries({ queryKey: ["junction"], refetchType: "none" });
      };
      const abandon = (): PaperDeletionOutcome => {
        markLibraryStale();
        return "abandoned";
      };

      let requestSent = false;
      let stopWatchingList: (() => void) | undefined;
      try {
        const refreshOwed = await cancelQueries();
        if (!isLive()) return abandon();

        const snapshot = queryClient.getQueryData<InfiniteData<PapersPage>>(listKey);
        const countMark = markQuery(queryClient, countKey);
        const filteredCountMark = markQuery(queryClient, filteredCountKey);

        // How many requested papers the active filter holds, judged before the
        // request: a visible row is in it, and so is anything in the cached
        // select-all set. `null` when that cannot be told.
        const visibleIds = new Set(
          (snapshot?.pages ?? []).flatMap((page) => page.papers.map((row) => row.id.toLowerCase())),
        );
        const filteredIdsAtStart = queryClient.getQueryData<string[]>(filteredIdsKey);
        const filteredIdSet = filteredIdsAtStart ? new Set(filteredIdsAtStart.map((id) => id.toLowerCase())) : null;
        let requestedInFilter: number | null = 0;
        for (const id of ids) {
          if (visibleIds.has(id) || filteredIdSet?.has(id)) requestedInFilter = (requestedInFilter ?? 0) + 1;
          else if (!filteredIdSet) {
            requestedInFilter = null;
            break;
          }
        }

        // Rows only. Counts wait for the answer: the app lowers no total on its
        // own before a confirmed one — least of all to an invented zero that
        // would read as an empty library.
        updatePapersCache((old) => old.filter((paper) => !isRequested(paper.id)));
        const optimistic = queryClient.getQueryData<InfiniteData<PapersPage>>(listKey);

        // A fetch of the list that returns the very rows the removal left can
        // keep the same data object (structural sharing, as when the loaded
        // list is one page), yet it is newer than the snapshot. Watch for the
        // list's own fetch results; a manual write that changes nothing (a tag
        // rename elsewhere) is not one.
        const listHash = queryClient.getQueryCache().find({ queryKey: listKey, exact: true })?.queryHash;
        let listFetchedSinceRemoval = false;
        stopWatchingList = queryClient.getQueryCache().subscribe((event) => {
          if (
            event.type === "updated" &&
            event.query.queryHash === listHash &&
            event.action.type === "success" &&
            !event.action.manual
          ) {
            listFetchedSinceRemoval = true;
          }
        });

        /**
         * Put back the requested rows that `keep` accepts, but only if the list
         * still holds exactly what the removal wrote and has not been
         * successfully re-read since: a later write or fetch result is newer
         * than the snapshot.
         */
        const restoreRows = (keep: (id: string) => boolean) => {
          if (snapshot === undefined || optimistic === undefined || optimistic === snapshot) return;
          if (queryClient.getQueryData(listKey) !== optimistic) return;
          if (listFetchedSinceRemoval) return;
          const restored = ids.every(keep)
            ? snapshot
            : {
                ...snapshot,
                pages: snapshot.pages.map((page) => ({
                  ...page,
                  papers: page.papers.filter((row) => !isRequested(row.id) || keep(row.id.toLowerCase())),
                })),
              };
          queryClient.setQueryData(listKey, restored);
        };

        const settleRejected = (error: unknown): PaperDeletionOutcome => {
          restoreRows(() => true);
          // A refusal proves this request deleted nothing, not that the papers
          // exist: one deleted elsewhere is refused as "does not exist". Re-read.
          void queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(uid) });
          if (isPaperHeldByStudyError(error)) {
            toast({ title: copy.heldTitle, description: copy.heldDescription, variant: "destructive" });
          } else {
            toast({ title: copy.failedTitle, description: copy.failedDescription, variant: "destructive" });
          }
          return "rejected";
        };

        const settleConfirmed = (deletedCount: number | null) => {
          applyConfirmedDelta(queryClient, countKey, countMark, deletedCount);
          applyConfirmedDelta(queryClient, filteredCountKey, filteredCountMark, deletedCount === null ? null : requestedInFilter);
          // Other filters' counts may include the deleted papers too: mark them
          // stale, and read one that is on screen (after a filter change made
          // while the request ran) again. A read of one still running may
          // predate the deletion, and its answer would clear that mark: cancel
          // it first.
          const activeFilteredCountHash = queryClient.getQueryCache().find({ queryKey: filteredCountKey, exact: true })?.queryHash;
          for (const query of queryClient.getQueryCache().findAll({ queryKey: queryKeys.papers.all(uid) })) {
            if (query.queryKey[2] !== "filteredCount" || query.queryHash === activeFilteredCountHash) continue;
            if (query.state.fetchStatus !== "idle") void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
            void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
          }
          // No cached list or select-all set may keep a deleted paper: a list
          // read while the request ran (a new filter's, or this one re-read by
          // another write) may hold it, and select-all would offer it to a bulk
          // request, which is refused whole.
          let listReadRequested = false;
          for (const query of queryClient.getQueryCache().findAll({ queryKey: queryKeys.papers.all(uid) })) {
            if (query.queryKey[2] === "list") {
              const reread = pruneCachedQuery<InfiniteData<PapersPage>>(queryClient, query, (data) =>
                data.pages.some((page) => page.papers.some((row) => isRequested(row.id)))
                  ? { ...data, pages: data.pages.map((page) => ({ ...page, papers: page.papers.filter((row) => !isRequested(row.id)) })) }
                  : undefined,
              );
              if (reread && query.queryHash === listHash) listReadRequested = true;
            } else if (query.queryKey[2] === "filteredIds") {
              pruneCachedQuery<string[]>(queryClient, query, (ids) => {
                if (!Array.isArray(ids)) return undefined;
                const kept = ids.filter((id) => !isRequested(id));
                return kept.length === ids.length ? undefined : kept;
              });
            }
          }
          // The list refresh this deletion put off (a fetch it cancelled, or an
          // invalidation its removal cleared) is still owed, unless the pruning
          // above has just requested one (a second would cancel that read and
          // start the list's pages again).
          if (refreshOwed && !listReadRequested) void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
          removeOtherListCaches(queryClient, uid, listKey);
          // Identity links cascade away with their papers.
          void queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(uid) });
        };

        const settleUncertain = async (legacyHadAttachments: boolean): Promise<PaperDeletionOutcome> => {
          const result = await reconcilePaperDeletion(queryClient, uid, ids, timeoutMs);
          if (!isLive()) return abandon();

          if (result.status === "unknown") {
            restoreRows(() => true);
            markLibraryStale();
            toast({ title: PAPER_DELETION_COPY.unconfirmedTitle, description: PAPER_DELETION_COPY.unchecked, variant: "destructive" });
            return "unreconciled";
          }

          const stillPresent = (id: string) => result.present.has(id);
          const absent = ids.filter((id) => !stillPresent(id)).length;
          restoreRows(stillPresent);

          if (result.status === "unrefreshed") {
            markLibraryStale();
            toast({ title: PAPER_DELETION_COPY.unconfirmedTitle, description: PAPER_DELETION_COPY.unrefreshed, variant: "destructive" });
            return "unreconciled";
          }

          removeOtherListCaches(queryClient, uid, listKey);
          void queryClient.invalidateQueries({ queryKey: ["junction"], refetchType: "none" });
          if (absent > 0) void queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(uid) });
          let description =
            absent === ids.length ? copy.reconciledAbsent : absent === 0 ? copy.reconciledPresent : copy.reconciledPartial(absent, ids.length);
          if (legacyHadAttachments && absent > 0) description = `${description} ${copy.attachmentsMayRemain}`;
          toast(
            absent === ids.length
              ? { title: PAPER_DELETION_COPY.unconfirmedTitle, description }
              : { title: PAPER_DELETION_COPY.unconfirmedTitle, description, variant: "destructive" },
          );
          return "reconciled";
        };

        requestSent = true;
        const request = await requestPaperDeletion(paperIds);
        if (!isLive()) return abandon();

        switch (request.kind) {
          case "rejected":
            return settleRejected(request.error);

          case "uncertain":
            return await settleUncertain(false);

          case "committed": {
            noteAttachmentCleanupObjectPresent("delete_papers_with_attachment_cleanup");
            settleConfirmed(request.deletedCount);
            // Committed. The papers are gone whatever Storage does next, so a
            // cleanup failure is a warning, never a restore.
            let cleanup: AttachmentCleanupResult;
            try {
              cleanup = await drainAttachmentCleanupQueue(uid);
            } catch {
              cleanup = { status: "pending", removed: 0, pending: null };
            }
            if (!isLive()) return "deleted";
            toast(
              cleanup.status === "pending"
                ? { title: copy.deletedTitle, description: PAPER_DELETION_COPY.cleanupPending }
                : { title: copy.deletedTitle },
            );
            return "deleted";
          }

          case "schema-missing": {
            // Pre-migration database: the deletion path that shipped before the
            // queue existed. Its outcomes are classified the same way.
            const legacy = await legacyDeletePapersWithBestEffortCleanup(uid, paperIds);
            if (!isLive()) return abandon();
            switch (legacy.outcome) {
              case "not-sent":
              case "rejected":
                restoreRows(() => true);
                void queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(uid) });
                toast({ title: copy.failedTitle, description: legacy.message, variant: "destructive" });
                return "rejected";
              case "uncertain":
                return await settleUncertain(legacy.hadAttachments);
              case "deleted":
                // This path returns no count, so neither count is lowered (see
                // applyConfirmedDelta).
                settleConfirmed(null);
                toast(
                  legacy.cleanupFailed
                    ? { title: copy.deletedTitle, description: PAPER_DELETION_COPY.cleanupFailed }
                    : { title: copy.deletedTitle },
                );
                return "deleted";
            }
          }
        }
      } catch {
        // Not expected: every step above reports failure by value. Claim
        // nothing, and re-read the library so no optimistic row outlives it.
        if (!isLive()) return abandon();
        markLibraryStale();
        void queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(uid) });
        if (requestSent) {
          toast({ title: PAPER_DELETION_COPY.unconfirmedTitle, description: PAPER_DELETION_COPY.unchecked, variant: "destructive" });
          return "unreconciled";
        }
        toast({ title: copy.failedTitle, description: copy.failedDescription, variant: "destructive" });
        return "rejected";
      } finally {
        stopWatchingList?.();
      }
    },
    [userId, filterParams, serverSortParams, cancelQueries, updatePapersCache, queryClient, toast, timeoutMs],
  );

  return { deletePapers };
}

/**
 * After a confirmed deletion, take the deleted papers out of a cached query
 * (`prune` returns the data without them, or `undefined` when it holds none).
 * A read of the query still running may have read the database before the
 * deletion committed; when it lands, its answer replaces the data (or fills
 * it, on a first read) and clears any invalidation. So that read is
 * cancelled. The query goes back at once to the state it had before the read
 * began; if a cache write landed during that read, it keeps that write's data
 * instead, in an error state that holds the cancellation until it is written
 * or a new read of it answers. It then loses the deleted papers, and is read
 * again if it is on screen, or marked stale if not. The pruned data keeps its
 * timestamp and any stale mark. Returns whether a read was cancelled; the
 * query was then invalidated (read again if on screen).
 */
function pruneCachedQuery<T>(queryClient: QueryClient, query: Query, prune: (data: T) => T | undefined): boolean {
  const readCancelled = query.state.fetchStatus !== "idle";
  if (readCancelled) void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
  if (query.state.data !== undefined) {
    const pruned = prune(query.state.data as T);
    if (pruned !== undefined) {
      const wasInvalidated = query.state.isInvalidated;
      queryClient.setQueryData<T>(query.queryKey, pruned, { updatedAt: query.state.dataUpdatedAt });
      if (wasInvalidated && !readCancelled) {
        void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: "none" });
      }
    }
  }
  if (readCancelled) void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
  return readCancelled;
}

/**
 * Drop cached lists for other filters and sorts, which may still show deleted
 * papers. Kept: the list the deletion started on, and any list something is
 * observing, so the one on screen survives a filter change made while the
 * deletion ran.
 */
function removeOtherListCaches(queryClient: QueryClient, userId: string, keepKey: QueryKey): void {
  const keepHash = queryClient.getQueryCache().find({ queryKey: keepKey, exact: true })?.queryHash;
  queryClient.removeQueries({
    queryKey: queryKeys.papers.all(userId),
    type: "inactive",
    predicate: (query) => query.queryKey[2] === "list" && query.queryHash !== keepHash,
  });
}
