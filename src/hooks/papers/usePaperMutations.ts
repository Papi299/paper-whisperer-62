import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Paper, PaperWithTags, Project, Tag } from "@/types/database";
import { queryKeys } from "@/lib/queryKeys";
import { NormalizationConfig, RawPaperData, withoutEnrichment } from "@/lib/normalizePaperData";
import { MANUAL_ACQUISITION } from "@/lib/acquisitionRepresentation";
import {
  AUTHOR_PROVENANCE_SOURCES,
  authorsArraysEqual,
  buildUnstructuredAuthorProvenance,
} from "@/lib/authorProvenance";
import { CacheSnapshot, ServerFilterParams, ServerSortParams } from "./types";
import { useNormalizationWorker } from "@/hooks/useNormalizationWorker";
import { usePaperCacheHelpers } from "./usePaperCacheHelpers";
import { drainAttachmentCleanupQueue } from "@/lib/attachmentCleanup";
import {
  isAttachmentCleanupSchemaMissing,
  noteAttachmentCleanupObjectPresent,
} from "@/lib/attachmentCleanupAvailability";
import { legacyDeletePapersWithBestEffortCleanup } from "./deletePapersCompat";
import { isPaperHeldByStudyError, STUDY_RECORD_DELETE_COPY } from "@/lib/studyRecord/paperGuards";
import { classifyWriteFailure } from "./writeOutcome";

/** How one of `updatePaper`'s writes ended. `"skipped"`: not needed, or not reached. */
type WriteStep = "skipped" | "committed" | "rejected" | "uncertain";

/** `snapshot`, with one paper's cached authors replaced by the ones the database holds. */
function withCachedAuthors(snapshot: CacheSnapshot, paperId: string, authors: readonly string[]): CacheSnapshot {
  if (!snapshot.papers) return snapshot;
  return {
    ...snapshot,
    papers: {
      ...snapshot.papers,
      pages: snapshot.papers.pages.map((page) => ({
        ...page,
        papers: page.papers.map((row) => (row.id === paperId ? { ...row, authors: [...authors] } : row)),
      })),
    },
  };
}

export function usePaperMutations(
  userId: string | undefined,
  papers: PaperWithTags[],
  projects: Project[],
  tags: Tag[],
  normalizationConfig: NormalizationConfig | undefined,
  serverFilterParams: ServerFilterParams,
  serverSortParams: ServerSortParams,
) {
  const { snapshotCache, rollbackCache, cancelQueries, updatePapersCache, adjustCount, adjustFilteredCount, removeStaleListCaches, invalidateAndRefetch } = usePaperCacheHelpers(userId, serverFilterParams, serverSortParams);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { normalize } = useNormalizationWorker();
  /**
   * Papers whose stored author list is not known to match the loaded list: an
   * update that carried authors failed, and no later one has succeeded. See the
   * provenance guard in `updatePaper`.
   */
  const authorsToReconcileRef = useRef(new Set<string>());

  const addPaperManually = useCallback(
    async (paperData: {
      title: string;
      authors: string;
      year: string;
      journal: string;
      pmid: string;
      doi: string;
      abstract: string;
      keywords: string;
      driveUrl: string;
      pubmedUrl?: string;
    }, options?: { targetProjectIds?: string[]; targetTagIds?: string[] }): Promise<boolean> => {
      if (!userId) return false;

      const authorsArray = paperData.authors.split(",").map((a) => a.trim()).filter((a) => a.length > 0);
      const keywordsArray = paperData.keywords.split(",").map((k) => k.trim()).filter((k) => k.length > 0);
      const yearNum = paperData.year ? parseInt(paperData.year) : null;
      if (yearNum !== null && (isNaN(yearNum) || yearNum < 1800 || yearNum > new Date().getFullYear() + 1)) {
        toast({ title: "Invalid year", description: `Year must be between 1800 and ${new Date().getFullYear() + 1}.`, variant: "destructive" });
        return false;
      }

      const manualTitle = paperData.title.trim();
      const manualPmid = paperData.pmid.trim();
      if (manualPmid && !/^\d+$/.test(manualPmid)) {
        toast({ title: "Invalid PMID", description: "PMID must be a number (e.g., 12345678).", variant: "destructive" });
        return false;
      }
      const manualDoi = paperData.doi.trim();

      // Normalize the input DOI to match the form the DB stores (which in
      // turn matches the `idx_papers_user_doi_unique` partial index on
      // `lower(doi) WHERE doi IS NOT NULL`). Mirrors the DOI normalization
      // in `src/lib/normalizePaperData.ts` (strips `https://(dx.)?doi.org/`
      // / `doi:` prefix and lowercases). Keeping the rule inline rather
      // than importing keeps `addPaperManually`'s scope tight; if the two
      // ever drift the per-user unique index on `lower(doi)` is the
      // backstop and the post-insert `23505` branch still fires.
      const normalizedDoi = manualDoi
        ? manualDoi.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)/i, "").trim().toLowerCase()
        : "";

      // ── Server-side duplicate preflight ──────────────────────────────
      //
      // Replaces a previous client-side `papers.some(...)` check that
      // scanned only the currently *loaded* (paginated/filtered) papers
      // array. That check missed duplicates that were not on the visible
      // page — the user could re-add a paper they already owned and only
      // discover the collision via the post-insert `23505` toast. It also
      // hard-blocked on title equality, which **contradicts the standing
      // PMID/DOI-only product decision** in `docs/start-here.md`
      // (Duplicate detection policy). Title-based blocking is now gone.
      //
      // We run up to two narrow queries scoped to the current user via
      // RLS (and an explicit `eq("user_id", userId)` for clarity). Each
      // is `.limit(1).maybeSingle()` so the per-user partial unique
      // indexes (`idx_papers_user_pmid_unique`, `idx_papers_user_doi_unique`)
      // make the result deterministic and `null` is a non-error.
      // Sequential, not parallel: PMID first, bail on hit. Keeps mocks
      // simple, avoids PostgREST `.or()` value-escaping edge cases on
      // DOIs containing reserved chars, and saves the second RTT when
      // PMID already matched. The preflight is a UX improvement only;
      // DB unique-constraint handling on insert (the `23505` branch
      // below) remains the data-integrity backstop for races.
      const preflightFailureToast = () => {
        toast({
          title: "Could not check for duplicates",
          description: "Please check your connection and try again.",
          variant: "destructive",
        });
      };
      const duplicateToast = () => {
        toast({
          title: "Duplicate paper",
          description: `"${manualTitle}" already exists (duplicate PMID or DOI).`,
          variant: "destructive",
        });
      };

      if (manualPmid) {
        const { data: pmidHit, error: pmidErr } = await supabase
          .from("papers")
          .select("id")
          .eq("user_id", userId)
          .eq("pmid", manualPmid)
          .limit(1)
          .maybeSingle();
        if (pmidErr) {
          preflightFailureToast();
          return false;
        }
        if (pmidHit) {
          duplicateToast();
          return false;
        }
      }

      if (normalizedDoi) {
        const { data: doiHit, error: doiErr } = await supabase
          .from("papers")
          .select("id")
          .eq("user_id", userId)
          .eq("doi", normalizedDoi)
          .limit(1)
          .maybeSingle();
        if (doiErr) {
          preflightFailureToast();
          return false;
        }
        if (doiHit) {
          duplicateToast();
          return false;
        }
      }

      const rawPaper: RawPaperData = {
        title: manualTitle,
        authors: authorsArray,
        // Manually typed names carry no source structure whatsoever: the user
        // wrote a comma-separated string, so every entry is `unknown` with no
        // components, no identifiers and no ORCID. An empty list yields null —
        // the single representation of "no provenance persisted" — rather than
        // an empty array.
        author_provenance: buildUnstructuredAuthorProvenance(
          authorsArray,
          AUTHOR_PROVENANCE_SOURCES.manual,
          "authors",
        ),
        year: yearNum,
        journal: paperData.journal.trim() || null,
        pmid: manualPmid || null,
        doi: manualDoi || null,
        abstract: paperData.abstract.trim() || null,
        keywords: keywordsArray,
        mesh_terms: [],
        substances: [],
        study_type: null,
        // Typed text: decoded once on create, as before. Never persisted.
        acquisition: MANUAL_ACQUISITION,
        pubmed_url: paperData.pubmedUrl?.trim() || (manualPmid ? `https://pubmed.ncbi.nlm.nih.gov/${manualPmid}/` : null),
        journal_url: null,
        drive_url: paperData.driveUrl.trim() || null,
      };

      // Both branches return a new object holding only `NormalizedPaperData`'s
      // fields, so the spread below cannot carry `acquisition` into the insert.
      const [normalized] = normalizationConfig
        ? await normalize([rawPaper], normalizationConfig)
        : [withoutEnrichment(rawPaper)];

      const insertData = {
        user_id: userId,
        ...normalized,
        raw_study_type: null,
        // The exact array enrichment received, not the typed text as split.
        raw_keywords: normalized.raw_keywords,
        // Spelled out rather than left to the spread: normalization returns the
        // field as optional, and an explicit `null` is what the column's
        // "no provenance" state is, where an absent key would be ambiguous.
        author_provenance: normalized.author_provenance ?? null,
      };

      const { data: insertedPaper, error } = await supabase.from("papers").insert(insertData).select().single();

      if (error) {
        if (error.code === "23505") {
          toast({ title: "Duplicate paper", description: `"${manualTitle}" already exists (duplicate PMID or DOI).`, variant: "destructive" });
        } else {
          toast({ title: "Error adding paper", description: error.message, variant: "destructive" });
        }
        return false;
      }

      const paperId = (insertedPaper as Paper).id;

      // Assign project/tags if specified. Failures here are NOT treated as a
      // hard rollback — the paper row already exists and removing it would
      // surprise the user. Instead, we mirror the existing bulk-import
      // pattern in `useBulkMutations.ts` (PR for "Bulk import assignment-
      // failure visibility"): capture each RPC's `{ error }`, push a short
      // human-readable label into `assignmentWarnings`, and surface a single
      // destructive toast at the end ("Paper added with warnings") with a
      // concise description that names which assignment(s) failed. The
      // function still returns `true` on this partial-success path because
      // the paper IS created and the dialog should close — the destructive
      // toast plus the missing chips in the row are the user-visible signal
      // that manual reassignment is needed.
      const assignmentWarnings: string[] = [];

      if (options?.targetProjectIds && options.targetProjectIds.length > 0) {
        const { error: projError } = await supabase.rpc("set_paper_projects", {
          p_paper_id: paperId,
          p_project_ids: options.targetProjectIds,
        });
        if (projError) {
          assignmentWarnings.push("project assignment failed");
        }
      }
      if (options?.targetTagIds && options.targetTagIds.length > 0) {
        const { error: tagError } = await supabase.rpc("set_paper_tags", {
          p_paper_id: paperId,
          p_tag_ids: options.targetTagIds,
        });
        if (tagError) {
          assignmentWarnings.push("tag assignment failed");
        }
      }

      // No optimistic insert — new paper may not match active server filter.
      // Invalidate to refetch with current filters. Always invalidate so the
      // newly-inserted row appears even when assignment(s) failed; without
      // this, a partial-success would leave the user looking at a stale list
      // and unable to see the paper that was actually created.
      invalidateAndRefetch();

      if (assignmentWarnings.length > 0) {
        toast({
          title: "Paper added with warnings",
          description: `The paper was added, but ${assignmentWarnings.join(" and ")} — you may need to assign the project/tag manually.`,
          variant: "destructive",
        });
      } else {
        toast({ title: "Paper added manually" });
      }
      return true;
    },
    // `papers` removed from deps: the previous client-side `papers.some(...)`
    // duplicate check has been replaced by a server-side preflight, so the
    // closure no longer reads the loaded papers array. `projects` / `tags` /
    // `queryClient` are pre-existing unused deps flagged by `react-hooks/
    // exhaustive-deps`; leaving them alone here keeps this PR strictly
    // focused on the duplicate-detection bug.
    [userId, projects, tags, normalizationConfig, normalize, invalidateAndRefetch, queryClient, toast],
  );

  /**
   * Update an existing paper's fields, tags, and/or project assignments.
   *
   * Returns `true` only after every requested write — the `papers` row update
   * (when there are field changes), the `set_paper_tags` RPC (when `tagIds`
   * is provided), and the `set_paper_projects` RPC (when `projectIds` is
   * provided) — has succeeded. Returns `false` if `userId` is missing or any
   * of those writes fails. Existing rollback + destructive-toast behavior on
   * each handled failure path is preserved verbatim; only the return type
   * changed.
   *
   * Callers that need to keep an Edit dialog open on failure (notably
   * `EditPaperDialog` via the Dashboard `handleSavePaper` wrapper) should
   * branch on this boolean — close only when it is `true`. Callers that do
   * not care about success/failure (e.g. AI analysis flows) may ignore the
   * returned value; their error surface is unchanged.
   *
   * A failure can come after part of the update was stored. The three writes
   * are separate requests, and rolling the cache back does not roll the
   * database back (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C). So each
   * write's outcome is recorded: committed, rejected (the database refused it,
   * so nothing was stored) or uncertain (no reliable answer: it may have
   * committed; see `classifyWriteFailure`). After a failure the cache shows
   * what is known to be stored, and every cache a committed or possibly
   * committed write affected is refreshed, the same ones a success refreshes:
   * the paper lists and counts, the paper's abstract, the author-identity
   * dataset when the authors changed, and the Tag/Project membership caches.
   */
  const updatePaper = useCallback(
    async (
      paperId: string,
      updates: Partial<Paper> & { tagIds?: string[]; projectIds?: string[] },
    ): Promise<boolean> => {
      if (!userId) return false;
      const { tagIds, projectIds, ...paperUpdates } = updates;
      const carriesAuthors = "authors" in paperUpdates;

      // ── Stale-provenance prevention ──────────────────────────────────
      //
      // Structured provenance describes the exact author strings some source
      // supplied. Once the user rewrites those strings, the old given/family
      // components, affiliations, identifiers and ORCID no longer describe what
      // is stored — and an ORCID left attached to a name the user changed is a
      // false claim about a person, the worst failure this column can produce.
      // So any real change to the authors array replaces provenance wholesale
      // with honest manual/unknown entries for the new array.
      //
      // It must be a *change* that triggers this, not merely the presence of
      // the key. `EditPaperDialog` sends authors only when the user edited
      // them, or to write back a list a failed save tried to change
      // (Q3-EDIT-BOUNDARY-INTEGRITY-001B/001C), but a caller may still pass an
      // unchanged array, and keying off presence alone would then erase PubMed
      // provenance for nothing. The comparison is exact
      // and order-sensitive — provenance is bound to the literal string, so a
      // punctuation-only edit or a reorder still invalidates it.
      //
      // Fail closed when the paper is not in the loaded list: unable to prove
      // the authors are unchanged, rebuild. That direction is safe because the
      // rebuilt value is truthful — the user did submit these strings through
      // the manual edit form — whereas keeping unproven provenance risks the
      // stale-ORCID failure above.
      //
      // Assigned onto `paperUpdates` so `authors` and `author_provenance` are
      // written by the SAME `papers` UPDATE below, never as two statements that
      // could interleave or half-fail.
      //
      // After a failed update that carried authors, the loaded list is not
      // evidence of what is stored (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C):
      // that update's authors may have committed before a later write failed,
      // while the cache went back to the list it showed before. Comparing a
      // restored author list against that cache would call it unchanged, and
      // the old names would be written next to the provenance of the names the
      // failed update stored. So the next update that carries authors reads the
      // stored list first, through the user's own client and ownership filter:
      //   - the stored list already IS the submitted one: `authors` is left out
      //     of the UPDATE, so the names, their provenance (an ORCID included)
      //     and the identity links stay exactly as they are;
      //   - it differs: the submitted list is written with rebuilt provenance,
      //     as for any author edit;
      //   - it cannot be read: nothing is written at all. The caller is told the
      //     save failed and may try again.
      // Every failure marks the paper, whatever its outcome looked like: one
      // narrow read on the next author save is cheaper than trusting an error
      // classification the client cannot prove complete.
      //
      // The read runs after the optimistic update below, never before it. A
      // session reopened on this paper while the read is out then opens on this
      // Save's row, as one reopened while the writes are out does; otherwise it
      // would take the list's older row as its baseline and could write it back.

      // Whether the active list owed a refresh that cancelling its fetch drops;
      // see `refreshOwedList`.
      const listRefreshOwed = (await cancelQueries()) === true;
      let snapshot = snapshotCache();

      /** Put values on this paper's cached row: its columns, and the Tag and Project sets given. */
      const applyToCachedPaper = (
        fields: Partial<Paper>,
        nextTagIds: string[] | undefined,
        nextProjectIds: string[] | undefined,
      ) =>
        updatePapersCache((allPapers) =>
          allPapers.map((p) => {
            if (p.id !== paperId) return p;
            const updatedTags = nextTagIds ? tags.filter((t) => nextTagIds.includes(t.id)) : p.tags;
            const updatedProjects = nextProjectIds !== undefined ? projects.filter((pr) => nextProjectIds.includes(pr.id)) : p.projects;
            return { ...p, ...fields, tags: updatedTags, projects: updatedProjects };
          }),
        );

      /**
       * On a failure that reached nothing: re-issue the list refresh this update
       * cancelled. Without it, a refresh owed after an earlier uncertain write
       * would be lost, and the list would keep values the database may no
       * longer hold until something else refetched it.
       */
      const refreshOwedList = () => {
        if (listRefreshOwed) queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(userId) });
      };

      // Optimistic: apply field changes immediately (paper is already in the visible list)
      applyToCachedPaper(paperUpdates, tagIds, projectIds);

      if (carriesAuthors) {
        const nextAuthors = paperUpdates.authors ?? [];
        const reconcile = authorsToReconcileRef.current.has(paperId);
        let storedAuthors: readonly string[] | undefined;
        if (reconcile) {
          const { data, error } = await supabase
            .from("papers")
            .select("authors")
            .eq("id", paperId)
            .eq("user_id", userId)
            .single();
          if (error || !data) {
            rollbackCache(snapshot);
            refreshOwedList();
            toast({
              title: "Couldn't save the authors",
              description:
                "The authors saved for this paper couldn't be checked after the earlier failed save, so nothing was saved. Try again.",
              variant: "destructive",
            });
            return false;
          }
          storedAuthors = (data.authors as string[] | null) ?? [];
          // A rollback from here on returns the row to the stored names, not to
          // the list as it was before this Save.
          snapshot = withCachedAuthors(snapshot, paperId, storedAuthors);
        } else {
          storedAuthors = papers.find((paper) => paper.id === paperId)?.authors;
        }
        const authorsUnchanged =
          storedAuthors !== undefined &&
          authorsArraysEqual(storedAuthors, nextAuthors);

        if (!authorsUnchanged) {
          paperUpdates.author_provenance = buildUnstructuredAuthorProvenance(
            nextAuthors,
            AUTHOR_PROVENANCE_SOURCES.manual,
            "authors",
          );
        } else if (reconcile) {
          delete paperUpdates.authors;
        }
      }

      const steps: { paper: WriteStep; tags: WriteStep; projects: WriteStep } = {
        paper: "skipped",
        tags: "skipped",
        projects: "skipped",
      };

      /**
       * The failure tail. The cache goes back to what it showed before this
       * update, which is not the database going back: whatever committed stays
       * committed. So the row then gets back what is known to be stored (the
       * paper columns, and a Tag set that committed before Projects failed),
       * and every cache a committed or possibly committed write affected is
       * refreshed. A write that was rejected changed nothing, and a write never
       * reached is nothing to refresh; only a list refresh this update cancelled
       * is issued again.
       */
      const fail = (title: string, error: { message: string }): false => {
        rollbackCache(snapshot);
        if (steps.paper === "committed" || steps.tags === "committed") {
          applyToCachedPaper(
            steps.paper === "committed" ? paperUpdates : {},
            steps.tags === "committed" ? tagIds : undefined,
            undefined,
          );
        }
        // An uncertain UPDATE may have replaced the abstract, so the row must not
        // carry one: Edit Paper takes a carried abstract as known. Without it, the
        // dialog falls back to the abstract read, invalidated below.
        if (steps.paper === "uncertain" && "abstract" in paperUpdates) {
          applyToCachedPaper({ abstract: undefined }, undefined, undefined);
        }
        if ("authors" in paperUpdates) authorsToReconcileRef.current.add(paperId);

        const reached = (step: WriteStep) => step === "committed" || step === "uncertain";
        if (reached(steps.paper)) {
          if ("abstract" in paperUpdates) {
            queryClient.invalidateQueries({ queryKey: queryKeys.papers.abstract(paperId) });
          }
          // The identity-link trigger runs in the UPDATE's own transaction.
          if ("author_provenance" in paperUpdates) {
            queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(userId) });
          }
        }
        if (reached(steps.tags) || reached(steps.projects)) {
          queryClient.invalidateQueries({ queryKey: ["junction"] });
        }
        if (reached(steps.paper) || reached(steps.tags) || reached(steps.projects)) {
          removeStaleListCaches();
          queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(userId) });
        } else {
          refreshOwedList();
        }
        toast({ title, description: error.message, variant: "destructive" });
        return false;
      };

      // Persist to DB. The explicit `.eq("user_id", userId)` is
      // defense-in-depth on top of the `papers` table's RLS — RLS already
      // restricts writes to rows owned by the calling user, but the
      // client-side filter makes ownership intent explicit and prevents
      // an accidental cross-user write if RLS were ever loosened.
      if (Object.keys(paperUpdates).length > 0) {
        const { error } = await supabase
          .from("papers")
          .update(paperUpdates)
          .eq("id", paperId)
          .eq("user_id", userId);
        if (error) {
          steps.paper = classifyWriteFailure(error);
          return fail("Error updating paper", error);
        }
        steps.paper = "committed";
      }

      if (tagIds !== undefined) {
        const { error: tagError } = await supabase.rpc("set_paper_tags", { p_paper_id: paperId, p_tag_ids: tagIds });
        if (tagError) {
          steps.tags = classifyWriteFailure(tagError);
          return fail("Error updating tags", tagError);
        }
        steps.tags = "committed";
      }

      if (projectIds !== undefined) {
        const { error: projError } = await supabase.rpc("set_paper_projects", { p_paper_id: paperId, p_project_ids: projectIds });
        if (projError) {
          steps.projects = classifyWriteFailure(projError);
          return fail("Error updating projects", projError);
        }
        steps.projects = "committed";
      }

      // Every write succeeded, so the stored authors are the submitted ones.
      if (carriesAuthors) authorsToReconcileRef.current.delete(paperId);

      // If abstract was updated, invalidate its on-demand cache entry
      if ('abstract' in paperUpdates) {
        queryClient.invalidateQueries({ queryKey: queryKeys.papers.abstract(paperId) });
      }

      // AUTHOR-IDENTITY-RESOLUTION-001C: a real change to the authors array
      // makes the database delete every author-identity link on this paper, in
      // the same transaction as the update. That happens server-side, in a
      // trigger, so nothing on the client would otherwise know: the cached
      // identity dataset would keep listing a link to a mention that no longer
      // exists, and the identity manager would show a person as still resolved
      // to text the user just rewrote.
      //
      // Keyed off the same `author_provenance` rebuild decision above, so the
      // two stay in step: whenever provenance is replaced because the authors
      // moved, the identity links have been cleared for exactly the same reason.
      if ("author_provenance" in paperUpdates && userId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(userId) });
      }

      // Post-confirm: invalidate to fix any filter membership changes
      // (e.g., year/study_type edit may take paper out of active filter)
      removeStaleListCaches();
      if (tagIds !== undefined || projectIds !== undefined) {
        // Junction membership changed — invalidate junction caches
        queryClient.invalidateQueries({ queryKey: ["junction"] });
      }
      // Invalidate the active papers list so it refetches with correct membership
      queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(userId) });

      toast({ title: "Paper updated" });
      return true;
    },
    // `papers` is a real dependency now: the stale-provenance guard above reads
    // the currently loaded paper to decide whether the authors array actually
    // changed. It shares the identity churn `tags`/`projects` already have, and
    // a stale closure here would compare against outdated authors — exactly the
    // mistake the guard exists to prevent.
    [userId, papers, tags, projects, cancelQueries, snapshotCache, updatePapersCache, rollbackCache, removeStaleListCaches, queryClient, toast],
  );

  /**
   * The cache/notification tail shared by every successful single-paper delete,
   * whichever path performed it. Split out so the durable path and the
   * pre-migration fallback cannot drift in what they invalidate.
   */
  const finishPaperDeletion = useCallback(
    (message: { title: string; description?: string }) => {
      removeStaleListCaches();
      // AUTHOR-IDENTITY-RESOLUTION-001C: the paper's identity links cascade away
      // with it. The identities themselves survive — a person is not deleted
      // because a paper was — but the cached links now name a paper that is gone.
      if (userId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.authorIdentities.all(userId) });
      }
      toast(message);
    },
    [userId, removeStaleListCaches, queryClient, toast],
  );

  const legacyDeletePapers = useCallback(
    (paperIds: string[]) => legacyDeletePapersWithBestEffortCleanup(userId ?? "", paperIds),
    [userId],
  );

  const deletePaper = useCallback(
    async (paperId: string) => {
      if (!userId) return;

      await cancelQueries();
      const snapshot = snapshotCache();

      // Optimistic: remove paper and decrement counts immediately (always safe)
      updatePapersCache((old) => old.filter((p) => p.id !== paperId));
      adjustCount(-1);
      adjustFilteredCount(-1);

      // ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001. One transaction queues every
      // attachment path this deletion makes unreachable and then deletes the
      // paper, so the Storage keys can never be lost by the same statement that
      // orphans their binaries. Attachment metadata still cascades, and its
      // AFTER DELETE trigger still refunds storage quota, exactly as before.
      //
      // Single delete goes through the same bulk-capable RPC with a one-element
      // array rather than a second function: two implementations of
      // "enqueue before delete" would be two places for the ordering to drift.
      const { error: rpcError } = await supabase.rpc("delete_papers_with_attachment_cleanup", {
        p_paper_ids: [paperId],
      });

      if (rpcError) {
        if (!isAttachmentCleanupSchemaMissing(rpcError)) {
          // Nothing committed. The paper is still there, so the optimistic
          // removal must be undone.
          rollbackCache(snapshot);
          // EVIDENCE-RECORDS-001C1: a study record links to this paper, and the
          // NO ACTION key refused the whole transaction (the check before the
          // confirmation is advisory, so a link made since lands here). Only that
          // key is explained this way.
          if (isPaperHeldByStudyError(rpcError)) {
            toast({ title: "Paper not deleted", description: STUDY_RECORD_DELETE_COPY.refusedSingle, variant: "destructive" });
            return;
          }
          // Bounded copy: the RPC's guards describe paths, namespaces and
          // ownership, none of which belongs in a toast.
          toast({
            title: "Error deleting paper",
            description: "The paper could not be deleted. Please try again.",
            variant: "destructive",
          });
          return;
        }

        // Pre-migration database: fall back to the deletion path that shipped
        // before the queue existed. Its cleanup is best-effort and non-durable
        // — that is the gap this feature closes once the migration is applied —
        // but a returned `{ error }` is now recognised as a failure instead of
        // being invisible, so the user is told the truth about it.
        const legacy = await legacyDeletePapers([paperId]);
        if (!legacy.ok) {
          rollbackCache(snapshot);
          toast({ title: "Error deleting paper", description: legacy.message, variant: "destructive" });
          return;
        }
        finishPaperDeletion(legacy.cleanupFailed
          ? { title: "Paper deleted", description: "One or more attachment files could not be removed." }
          : { title: "Paper deleted" });
        return;
      }

      noteAttachmentCleanupObjectPresent("delete_papers_with_attachment_cleanup");

      // Committed. The paper is gone from the library whatever Storage does
      // next, so a cleanup failure becomes a warning — never a rollback, which
      // would show the user a paper the database no longer has.
      const cleanup = await drainAttachmentCleanupQueue(userId);
      finishPaperDeletion(cleanup.status === "pending"
        ? { title: "Paper deleted", description: "Attachment file cleanup is pending and will retry automatically." }
        : { title: "Paper deleted" });
    },
    [userId, cancelQueries, snapshotCache, updatePapersCache, adjustCount, adjustFilteredCount, rollbackCache, legacyDeletePapers, finishPaperDeletion, toast],
  );

  return { addPaperManually, updatePaper, deletePaper };
}
