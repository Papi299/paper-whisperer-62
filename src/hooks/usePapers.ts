import { useMemo } from "react";
import { useQuery, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Paper, PaperAttachment, PaperWithTags, Project, Tag } from "@/types/database";
import { NormalizationConfig } from "@/lib/normalizePaperData";
import { queryKeys } from "@/lib/queryKeys";
import { buildPapersQuery, buildPapersCountQuery } from "@/lib/buildPapersQuery";
import { normalizeStatisticalMethodsForDomain } from "@/lib/statisticalMethods";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { timedQueryFn } from "@/lib/queryTiming";
import { PapersPage, ServerFilterParams, ServerSortParams, areServerFiltersReady } from "./papers/types";
import { usePaperCacheHelpers } from "./papers/usePaperCacheHelpers";
import { useResolvedFilterParams } from "./papers/useResolvedFilterParams";
import { useProjectMutations } from "./papers/useProjectMutations";
import { useTagMutations } from "./papers/useTagMutations";
import { usePaperMutations } from "./papers/usePaperMutations";
import { useBulkMutations } from "./papers/useBulkMutations";

const PAGE_SIZE = 100;

/**
 * Every Project or Tag the user owns, read in 1,000-row pages.
 *
 * A single `select()` stops at the Data API's `max_rows` (1,000 by Supabase's
 * default), and AI Organization suggestions can name any of up to 2,000 Tags
 * and 500 Projects (AI-ORGANIZATION-LIMITS-001A). A Tag missing from this list
 * shows in the suggestion panel as "No longer in your library", cannot be
 * selected, and is absent from the Tag picker the paper is saved from. `id` breaks name ties,
 * so the page boundaries are deterministic.
 *
 * Like every `fetchAllPages` read, this ends on the first page shorter than
 * 1,000 rows, so it is complete only while the server's `max_rows` is at least
 * 1,000 (Supabase's default). Unlike the Edge Function's keyset read, a lower
 * ceiling would shorten this list without an error.
 *
 * Offset pages are not a snapshot. A Project or Tag created or deleted while the
 * pages are read can shift a later page by one row, so a row may be read twice
 * (kept once here, by id) or, rarely, missed until this query is next fetched.
 */
async function fetchOwnedTaxonomy<T extends { id: string }>(
  table: "projects" | "tags",
  userId: string,
): Promise<T[]> {
  const rows = await fetchAllPages<T>(() =>
    supabase.from(table).select("*").eq("user_id", userId).order("name").order("id"),
  );
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/** Raw database row shape at the query boundary: identical to `Paper` except
 *  `statistical_methods`, which can still be a transitional JSON value (null,
 *  string, or array) until the C20 reconciliation migration reaches production. */
type RawPaperRow = Omit<Paper, "statistical_methods"> & {
  statistical_methods: unknown;
  /** Nested rows from the `paper_attachments(...)` embed in the select. */
  paper_attachments?: PaperAttachment[];
};

export function usePapers(
  userId: string | undefined,
  serverFilterParams: ServerFilterParams,
  serverSortParams: ServerSortParams,
  normalizationConfig?: NormalizationConfig,
) {
  const queryClient = useQueryClient();

  // Hold the last resolved filter params. The query key, queryFn, and enabled
  // all use them so that during filter transitions (filterPaperIds=undefined)
  // the query stays on the old key with old data rather than disabling/resetting.
  // When new filters resolve, the params update → key changes → placeholderData
  // bridges the gap with old results while the new query fetches. Paper deletion
  // aims its cache writes with the same hook, so both name the same keys.
  const activeFilterParams = useResolvedFilterParams(serverFilterParams);

  // Sort params are always defined — no ref-gating needed.
  const activeSortParams = serverSortParams;

  // ── Infinite query: papers with server-side filtering + sorting ──
  const {
    data,
    isLoading: papersLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<PapersPage, Error>({
    queryKey: queryKeys.papers.list(userId!, activeFilterParams, activeSortParams),
    queryFn: async ({ pageParam }): Promise<PapersPage> => {
      const start = performance.now();
      const page = pageParam as number;
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      const { filterPaperIds } = activeFilterParams;

      // Short-circuit: filter resolved with no matches
      if (filterPaperIds !== null && filterPaperIds !== undefined && filterPaperIds.length === 0) {
        return { papers: [], hasMore: false };
      }

      // Build query with shared predicate builder (display needs attachments).
      // Explicit column list excludes search_vector (~4KB/row) and abstract (~3KB/row).
      // abstract is loaded on demand via useAbstract when expanding, editing, or analyzing.
      // has_abstract (stored generated boolean) lets the UI toggle expand/analyze buttons.
      const query = buildPapersQuery(
        userId!,
        activeFilterParams,
        activeSortParams,
        "id, user_id, title, authors, year, journal, pmid, doi, has_abstract, study_type, raw_study_type, statistical_methods, keywords, raw_keywords, mesh_terms, substances, pubmed_url, journal_url, drive_url, tldr, notes, insert_order, created_at, updated_at, paper_attachments(id, file_name, file_path, file_type)",
      );

      const { data: papersData, error: papersError } = await query.range(from, to);
      if (papersError) throw papersError;

      const rawRows = (papersData as unknown as RawPaperRow[]) || [];
      const rawPapers = rawRows.map((row) => ({
        ...row,
        statistical_methods: normalizeStatisticalMethodsForDomain(row.statistical_methods),
      }));
      const paperIds = rawPapers.map((p) => p.id);

      // Fetch junction tables for this page's papers
      const [paperTagsResult, paperProjectsResult] =
        paperIds.length > 0
          ? await Promise.all([
              supabase.from("paper_tags").select("paper_id, tag_id").in("paper_id", paperIds),
              supabase.from("paper_projects").select("paper_id, project_id").in("paper_id", paperIds),
            ])
          : [{ data: [], error: null }, { data: [], error: null }];

      if (paperTagsResult.error) throw paperTagsResult.error;
      if (paperProjectsResult.error) throw paperProjectsResult.error;

      const paperTagsData = paperTagsResult.data;
      const paperProjectsData = paperProjectsResult.data;

      // Build raw papers with junction IDs
      const papers = rawPapers.map((paper) => {
        const tagIds = (paperTagsData || [])
          .filter((pt: { paper_id: string; tag_id: string }) => pt.paper_id === paper.id)
          .map((pt: { tag_id: string }) => pt.tag_id);

        const projectIds = (paperProjectsData || [])
          .filter((pp: { paper_id: string; project_id: string }) => pp.paper_id === paper.id)
          .map((pp: { project_id: string }) => pp.project_id);

        return {
          ...paper,
          tagIds,
          projectIds,
          paper_attachments: paper.paper_attachments,
        };
      });

      const ms = performance.now() - start;
      if (ms > 1000) {
        console.warn(`[SLOW QUERY] papers.list (page ${page}): ${ms.toFixed(0)}ms`);
      } else if (import.meta.env.DEV) {
        console.debug(`[query] papers.list (page ${page}): ${ms.toFixed(0)}ms`);
      }

      return {
        papers,
        hasMore: rawPapers.length === PAGE_SIZE,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _allPages, lastPageParam) => {
      if (!lastPage.hasMore) return undefined;
      return (lastPageParam as number) + 1;
    },
    // Always enabled once userId exists — resolved params keep the query stable
    // during filter transitions rather than disabling/re-enabling.
    enabled: !!userId && areServerFiltersReady(activeFilterParams),
    // Keep previous results visible while new filter/search query fetches
    placeholderData: (prev) => prev,
  });

  // ── Projects (one cached list, not per paper page; read in full by fetchOwnedTaxonomy) ──
  // `isError` is surfaced alongside `isLoading` for the same reason the pools
  // surface theirs: `data` falls back to `[]`, so a failed read is otherwise
  // indistinguishable from a user who owns no projects. A surface that offers
  // taxonomy as import context has to be able to tell those apart.
  const { data: projectsData, isLoading: projectsLoading, isError: projectsError } = useQuery({
    queryKey: queryKeys.projects.all(userId!),
    queryFn: timedQueryFn("projects", () => fetchOwnedTaxonomy<Project>("projects", userId!)),
    enabled: !!userId,
    staleTime: 60_000,
  });

  // ── Tags (one cached list, not per paper page; read in full by fetchOwnedTaxonomy) ──
  const { data: tagsData, isLoading: tagsLoading, isError: tagsError } = useQuery({
    queryKey: queryKeys.tags.all(userId!),
    queryFn: timedQueryFn("tags", () => fetchOwnedTaxonomy<Tag>("tags", userId!)),
    enabled: !!userId,
    staleTime: 60_000,
  });

  // ── Total paper count (separate lightweight query — stays unfiltered) ──
  const { data: totalCount, isLoading: totalCountLoading } = useQuery({
    queryKey: queryKeys.papers.count(userId!),
    queryFn: timedQueryFn("papers.totalCount", async () => {
      const { count, error } = await supabase
        .from("papers")
        .select("*", { count: "exact", head: true })
        .eq("user_id", userId!);
      if (error) throw error;
      return count ?? 0;
    }),
    enabled: !!userId,
    staleTime: 30_000,
  });

  // ── Filtered count (lightweight HEAD query — filter-only key, sort-independent) ──
  const { data: filteredCount } = useQuery({
    queryKey: queryKeys.papers.filteredCount(userId!, activeFilterParams),
    queryFn: timedQueryFn("papers.filteredCount", async () => {
      const { filterPaperIds } = activeFilterParams;
      // Short-circuit: filter resolved with no matches
      if (filterPaperIds !== null && filterPaperIds !== undefined && filterPaperIds.length === 0) {
        return 0;
      }
      const { count, error } = await buildPapersCountQuery(userId!, activeFilterParams);
      if (error) throw error;
      return count ?? 0;
    }),
    enabled: !!userId && areServerFiltersReady(activeFilterParams),
    placeholderData: (prev) => prev,
  });

  // ── All filtered paper IDs (for select-all — filter-only key, sort-independent) ──
  const { data: allFilteredIds } = useQuery<string[]>({
    queryKey: queryKeys.papers.filteredIds(userId!, activeFilterParams),
    queryFn: timedQueryFn("papers.filteredIds", async () => {
      const { filterPaperIds } = activeFilterParams;
      // Short-circuit: filter resolved with no matches
      if (filterPaperIds !== null && filterPaperIds !== undefined && filterPaperIds.length === 0) {
        return [];
      }
      const papers = await fetchAllPages<{ id: string }>(
        () => buildPapersQuery(userId!, activeFilterParams, activeSortParams, "id"),
      );
      return papers.map((p) => p.id);
    }),
    enabled: !!userId && areServerFiltersReady(activeFilterParams),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  // ── Server-side keyword options (filter-only key, sort-independent) ──
  const { data: serverKeywordOptions } = useQuery<string[]>({
    queryKey: queryKeys.papers.keywordOptions(userId!, activeFilterParams),
    queryFn: timedQueryFn("papers.keywordOptions (RPC)", async () => {
      const { filterPaperIds, yearFrom, yearTo, studyTypes } = activeFilterParams;
      // Short-circuit: filter resolved with no matches
      if (filterPaperIds !== null && filterPaperIds !== undefined && filterPaperIds.length === 0) {
        return [];
      }
      // These RPC args default to NULL server-side. The generated types make
      // them optional (`?: T`), so omit them via `?? undefined` (JSON-dropped)
      // rather than passing `null` — the DB default yields the same SQL NULL.
      const { data, error } = await supabase.rpc("get_keyword_options", {
        p_user_id: userId!,
        p_paper_ids: filterPaperIds ?? undefined,
        p_year_from: yearFrom ?? undefined,
        p_year_to: yearTo ?? undefined,
        p_study_types: studyTypes ?? undefined,
      });
      if (error) throw error;
      return (data as { keyword: string }[]).map((r) => r.keyword);
    }),
    enabled: !!userId && areServerFiltersReady(activeFilterParams),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  // NOTE: auto-fetch-all useEffect removed — pages now load lazily via
  // IntersectionObserver sentinel in PaperList.

  // `totalCountLoading` is part of the aggregate on purpose. The unfiltered
  // count is the authoritative "is this library empty?" signal, and it resolves
  // independently of the filtered papers query — a filter that matches nothing
  // makes `papers` resolve to `[]` immediately while the count is still in
  // flight. Without it in `loading`, the `totalCount ?? papers.length` fallback
  // below reads as an authoritative zero and the consumer briefly renders
  // first-run onboarding to a user who owns papers. Dashboard's existing
  // `loading && papers.length === 0` gate turns this into "wait" instead.
  //
  // This only ever gates the *initial* resolution: React Query's `isLoading` is
  // false once the query holds data, so a background refetch after `staleTime`
  // never replaces a rendered library with a spinner, and a populated page
  // (`papers.length > 0`) is not blocked by the gate either.
  const loading = papersLoading || projectsLoading || tagsLoading || totalCountLoading;

  // The unfiltered count is authoritative exactly when the query has produced a
  // real result — i.e. exactly when the `?? papers.length` fallback below is
  // *not* in play. Both a pending count and a definitively **failed** one leave
  // `data` undefined, and neither of them means "zero": once retries are
  // exhausted React Query clears `isLoading`, so `loading` above goes false and
  // the fallback would hand the consumer a fabricated `0` for a library whose
  // size is simply unknown. Publishing that distinction lets the empty-state
  // consumer require positive proof of emptiness before showing first-run
  // guidance, instead of inferring it from an absent answer.
  //
  // Keying this off data presence rather than `isSuccess` is deliberate: if a
  // *background* refetch fails after an earlier success, React Query keeps the
  // last known count, and a slightly stale real count is still authority — an
  // already-classified library must not flip to an unknown state because a
  // revalidation failed.
  const isTotalCountAuthoritative = totalCount !== undefined;

  // Stable references
  const projects = useMemo(() => projectsData ?? [], [projectsData]);
  const tags = useMemo(() => tagsData ?? [], [tagsData]);

  // Hydrate raw papers + junction IDs -> PaperWithTags (with safety dedup by ID)
  const papers = useMemo(() => {
    const rawPapers = data?.pages.flatMap((p) => p.papers) ?? [];
    if (rawPapers.length === 0) return [];

    // Safety dedup: first occurrence wins (preserves optimistic state from page 0)
    const seen = new Set<string>();
    const unique = rawPapers.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });

    const tagsMap = new Map(tags.map((t) => [t.id, t]));
    const projectsMap = new Map(projects.map((p) => [p.id, p]));

    return unique.map((raw): PaperWithTags => ({
      ...raw,
      tags: raw.tagIds.map((id) => tagsMap.get(id)).filter((t): t is Tag => !!t),
      projects: raw.projectIds.map((id) => projectsMap.get(id)).filter((p): p is Project => !!p),
    }));
  }, [data, tags, projects]);

  // ── Cache helpers ──
  const { updatePapersCache, invalidateAndRefetch } = usePaperCacheHelpers(userId, serverFilterParams, serverSortParams);

  // ── Taxonomy mutations ──
  const { createProject, updateProject, deleteProject } = useProjectMutations(userId, projects, serverFilterParams, serverSortParams);
  const { createTag, updateTag, deleteTag } = useTagMutations(userId, tags, serverFilterParams, serverSortParams);

  // ── Paper mutations ──
  const { addPaperManually, updatePaper, deletePaper } = usePaperMutations(userId, papers, projects, tags, normalizationConfig, serverFilterParams, serverSortParams);

  // ── Bulk mutations ──
  const { bulkImportPapers, bulkImportFromParsedData, bulkDeletePapers, bulkSetProjects, bulkSetTags, reevaluateStudyTypes, reevaluateKeywords } = useBulkMutations(userId, papers, projects, tags, normalizationConfig, serverFilterParams, serverSortParams);

  // ── All keywords across ALL papers (unfiltered — for Sidebar import suggestions) ──
  const { data: allKeywords } = useQuery<string[]>({
    queryKey: queryKeys.papers.allKeywords(userId!),
    queryFn: timedQueryFn("papers.allKeywords", async () => {
      const { data, error } = await supabase
        .from("papers")
        .select("keywords")
        .eq("user_id", userId!);
      if (error) throw error;
      const set = new Set<string>();
      (data || []).forEach((row: { keywords: string[] | null }) => {
        (row.keywords || []).forEach((kw: string) => set.add(kw));
      });
      return Array.from(set).sort();
    }),
    enabled: !!userId,
    staleTime: 120_000,
  });

  // ── All study types across ALL papers (unfiltered — for Sidebar import suggestions) ──
  const { data: allStudyTypes } = useQuery<string[]>({
    queryKey: queryKeys.papers.allStudyTypes(userId!),
    queryFn: timedQueryFn("papers.allStudyTypes", async () => {
      const { data, error } = await supabase
        .from("papers")
        .select("study_type")
        .eq("user_id", userId!);
      if (error) throw error;
      const set = new Set<string>();
      (data || []).forEach((row: { study_type: string | null }) => {
        if (row.study_type) {
          row.study_type
            .split(/[,;]+/)
            .map((t: string) => t.trim())
            .filter(Boolean)
            .forEach((t: string) => set.add(t));
        }
      });
      return Array.from(set).sort();
    }),
    enabled: !!userId,
    staleTime: 120_000,
  });

  return {
    papers,
    projects,
    tags,
    loading,
    tagsLoading,
    projectsLoading,
    tagsError,
    projectsError,
    allKeywords: allKeywords ?? [],
    allStudyTypes: allStudyTypes ?? [],
    totalCount: totalCount ?? papers.length,
    isTotalCountAuthoritative,
    filteredCount: filteredCount ?? papers.length,
    allFilteredIds,
    serverKeywordOptions,
    fetchNextPage,
    hasNextPage: hasNextPage ?? false,
    isFetchingNextPage,
    createProject,
    updateProject,
    deleteProject,
    createTag,
    updateTag,
    deleteTag,
    addPaperManually,
    bulkImportPapers,
    bulkImportFromParsedData,
    updatePaper,
    deletePaper,
    bulkDeletePapers,
    bulkSetProjects,
    bulkSetTags,
    reevaluateStudyTypes,
    reevaluateKeywords,
    updatePapersCache,
    refetch: () => queryClient.invalidateQueries({ queryKey: queryKeys.papers.all(userId!) }),
  };
}
