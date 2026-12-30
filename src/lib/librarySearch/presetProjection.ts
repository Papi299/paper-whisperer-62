/**
 * What a saved filter preset can keep of a structured search.
 *
 * Presets keep their current format (version 3) and the dashboard keeps its own
 * filters, so most structured searches lose something on the way. This module
 * only says what: it maps each part of a search to the preset fields and marks
 * it exact, approximate or omitted, with reasons. It writes nothing. A caller
 * has to show the differences and let the user decide before saving.
 *
 * "Exact" means that the dashboard applies the same rule. It is claimed only
 * where both sides were compared: `buildPapersQuery`, `resolveJunctionPaperIds`
 * and `filter_papers_by_keywords` on one side, the search function on the other.
 *
 * The same rule is not yet the same list. The dashboard may read only a part of
 * the papers that fit a rule, so `coverage` answers that question on its own, and
 * `equivalent` needs both. Both speak of the dashboard's default order.
 */
import type { PresetPayload } from "@/hooks/useFilterPresets";
import { deepFreeze, termParts, type StudyDesign } from "../../../supabase/functions/_shared/librarySearch/contract.ts";
import type { SearchState } from "../../../supabase/functions/_shared/librarySearch/state.ts";

export type PresetLossReason =
  /** The search text looks for whole word beginnings, and in other fields: not in MeSH headings or substances, but in authors, the journal and private notes. */
  | "text_search_differs"
  /** Only one term of the concept is kept; a preset has no "or". */
  | "alternatives_dropped"
  /** The dashboard looks for one or two characters inside every word. */
  | "text_too_short"
  /** The dashboard's text search ignores common English words, so it cannot look for WHO or for ALL. */
  | "common_words_only"
  | "no_exclusions"
  | "no_age_filter"
  | "no_author_filter"
  | "no_journal_filter"
  | "no_paper_selection"
  /** Several keywords are always combined with "and". */
  | "keywords_match_all_only"
  /** A preset filters by the type PaperLume assigned, not by the recorded one. */
  | "assigned_type_only"
  /** Another group holds a type that counts as well, such as randomized trials beside a group of other clinical trials. */
  | "types_left_out"
  /** No study-type group stands for all of this and nothing else. A group without types would filter nothing. */
  | "no_matching_group"
  | "study_type_filter_in_use"
  /** The search itself could not apply it either. */
  | "not_searchable";

export interface PresetCriterion {
  /** A concept or criterion reference (`c3`, `n7`) or the kind of a limit. */
  readonly source: string;
  readonly fidelity: "exact" | "approximate" | "omitted";
  readonly reasons: readonly PresetLossReason[];
}

export interface PresetProjection {
  readonly payload: PresetPayload;
  readonly criteria: readonly PresetCriterion[];
  /**
   * Whether the dashboard is sure to list every paper that fits the preset, as long
   * as its list keeps the default order. Years, notes and assigned types are
   * conditions of its paged query, and only unusual names of types can spoil that. The
   * other filters become a list of paper ids first, which can be incomplete or too long
   * to send: see `caveats`. The number of papers a search found settles nothing here,
   * because a list is cut off before the other filters narrow it.
   */
  readonly coverage: "complete" | "not_guaranteed";
  /** The preset lists the same papers, in the default order: every part is exact, and coverage is complete. */
  readonly equivalent: boolean;
  /** False when nothing survives: such a preset would list the whole library. */
  readonly savable: boolean;
  readonly caveats: readonly PresetCaveat[];
}

export type PresetCaveat =
  /** The dashboard sorts by date added or by a column, the search by relevance and then by year. */
  | "order_not_kept"
  /** The dashboard reads its list in pages. Sorted by a column, papers that share a value have no fixed order, so a page can skip some and repeat others. The default order, by date added, has no ties. */
  | "sorted_list_may_skip_papers"
  /** A search text and the keywords each become a list of at most 1,000 papers: `search_papers` returns no more, and the Data API ends the answers for keywords and for a text of one or two characters there. Nothing says which ones are missing. */
  | "reads_at_most_1000_papers"
  /** Text, keywords, Projects and Tags put the id of every paper they found into the address of one request, which fails when it gets too long. */
  | "long_id_list_may_fail"
  /** The names of the assigned types stand in that address too. These are too long for it together, or one holds a quotation mark or a backslash, which the dashboard does not escape there. */
  | "type_names_may_fail";

/** A group of the user's study-type pool, as the dashboard's filter offers it. */
export interface StudyTypeGroup {
  readonly name: string;
  readonly types: readonly string[];
}

const RANDOMIZED = ["randomized controlled trial", "randomised controlled trial", "rct"];

/** Assigned types that name a design unmistakably, in lower case: `is` for the design itself, `counts` for a special case of it. */
const DESIGN_LABELS: Readonly<Record<StudyDesign, { readonly is: readonly string[]; readonly counts?: readonly string[] }>> = {
  randomized_controlled_trial: { is: RANDOMIZED, counts: ["pragmatic clinical trial"] },
  clinical_trial: { is: ["clinical trial", "controlled clinical trial"], counts: [...RANDOMIZED, "pragmatic clinical trial"] },
  observational_study: { is: ["observational study"] },
  systematic_review: { is: ["systematic review"] },
  meta_analysis: { is: ["meta-analysis"], counts: ["network meta-analysis"] },
  review: { is: ["review"], counts: ["systematic review", "scoping review"] },
  case_report: { is: ["case report", "case reports"] },
  practice_guideline: { is: ["guideline", "practice guideline"] },
};

/** The words PostgreSQL's `english` text search leaves out. */
const COMMON_WORDS = new Set(
  ("i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself they them their theirs themselves " +
    "what which who whom this that these those am is are was were be been being have has had having do does did doing a an the and but if or because as until while " +
    "of at by for with about against between into through during before after above below to from up down in out on off over under again further then once here there " +
    "when where why how all any both each few more most other some such no nor not only own same so than too very s t can will just don should now").split(" "),
);

/** Why the dashboard's search box could not look for a term at all, or null when it could. */
function notForSearchBox(text: string): "text_too_short" | "common_words_only" | null {
  const parts = termParts(text);
  if (parts.join("").length < 3) return "text_too_short";
  return parts.every((part) => COMMON_WORDS.has(part.toLowerCase())) ? "common_words_only" : null;
}

/** The most characters that the names of types may take in an address: half of the 16 KB from which errors are reported. */
const MAX_TYPE_NAMES = 8_000;
const namesMayFail = (types: readonly string[]) => types.some((type) => /["\\]/.test(type)) || String(new URLSearchParams([["", types.join(",")]])).length > MAX_TYPE_NAMES;

const sameSet = (a: readonly string[], b: readonly string[]) => new Set([...a, ...b]).size === new Set(a).size && new Set(a).size === new Set(b).size;

/** The groups that filter something, joined where the names differ only in letter case, as the dashboard joins them. */
function usableGroups(groups: readonly StudyTypeGroup[]): StudyTypeGroup[] {
  const joined = new Map<string, { name: string; types: string[] }>();
  for (const { name, types } of groups) {
    const known = joined.get(name.toLowerCase());
    if (known) known.types.push(...types);
    else joined.set(name.toLowerCase(), { name, types: [...types] });
  }
  // The dashboard reads the name "all" as no filter.
  return [...joined.values()].filter(({ name, types }) => name !== "all" && types.length > 0);
}

export function projectToPreset(state: SearchState, groups: readonly StudyTypeGroup[]): PresetProjection {
  const payload: PresetPayload = {
    version: 3,
    searchQuery: "",
    yearFrom: "",
    yearTo: "",
    studyType: "all",
    notesPresence: "all",
    selectedKeywords: [],
    selectedProjectIds: [],
    selectedTagIds: [],
    projectMatchMode: "any",
    tagMatchMode: "any",
  };
  const criteria: PresetCriterion[] = [];
  const add = (source: string, fidelity: PresetCriterion["fidelity"], ...reasons: PresetLossReason[]) => criteria.push({ source, fidelity, reasons });

  // Every word of the search text is required, so one term of each concept fits.
  const words: string[] = [];
  for (const { ref, role, alternatives } of state.plan.concepts) {
    if (role === "exclude") {
      add(ref, "omitted", "no_exclusions");
      continue;
    }
    // The user's own words first.
    const ordered = [...alternatives.filter((term) => term.relation === "literal"), ...alternatives.filter((term) => term.relation !== "literal")];
    const kept = ordered.find((term) => notForSearchBox(term.text) === null);
    if (!kept) {
      add(ref, "omitted", notForSearchBox(ordered[0].text) ?? "text_too_short");
      continue;
    }
    // Quotation marks would switch the dashboard to its phrase search.
    words.push(...kept.text.replace(/"/g, " ").split(/\s+/).filter(Boolean));
    add(ref, "approximate", "text_search_differs", ...(alternatives.length > 1 ? (["alternatives_dropped"] as const) : []));
  }
  payload.searchQuery = words.join(" ");

  const pool = usableGroups(groups);

  // Local limits first: the assigned type is the one a preset can keep exactly.
  for (const limit of state.local) {
    switch (limit.kind) {
      case "projects":
      case "tags":
        if (limit.include.length > 0) {
          if (limit.kind === "projects") {
            payload.selectedProjectIds = [...limit.include];
            payload.projectMatchMode = limit.match;
          } else {
            payload.selectedTagIds = [...limit.include];
            payload.tagMatchMode = limit.match;
          }
        }
        if (limit.exclude.length === 0) add(limit.kind, "exact");
        else add(limit.kind, limit.include.length > 0 ? "approximate" : "omitted", "no_exclusions");
        break;
      case "keywords": {
        const usable = limit.include.length === 1 || (limit.include.length > 1 && limit.match === "all");
        if (usable) payload.selectedKeywords = [...limit.include];
        const reasons: PresetLossReason[] = [];
        if (limit.include.length > 0 && !usable) reasons.push("keywords_match_all_only");
        if (limit.exclude.length > 0) reasons.push("no_exclusions");
        add(limit.kind, usable ? (reasons.length > 0 ? "approximate" : "exact") : "omitted", ...reasons);
        break;
      }
      case "assigned_study_types": {
        const group = pool.find(({ types }) => sameSet(types, limit.values));
        if (group) payload.studyType = group.name;
        add(limit.kind, group ? "exact" : "omitted", ...(group ? [] : (["no_matching_group"] as const)));
        break;
      }
      case "selection":
        add(limit.kind, "omitted", "no_paper_selection");
        break;
    }
  }

  for (const limit of state.plan.limits) {
    switch (limit.kind) {
      case "years":
        payload.yearFrom = limit.from === null ? "" : String(limit.from);
        payload.yearTo = limit.to === null ? "" : String(limit.to);
        add(limit.kind, "exact");
        break;
      case "notes":
        payload.notesPresence = limit.present ? "has" : "none";
        add(limit.kind, "exact");
        break;
      case "study_design": {
        if (payload.studyType !== "all") {
          add(limit.kind, "omitted", "study_type_filter_in_use");
          break;
        }
        const wanted = limit.designs.map((design) => DESIGN_LABELS[design]);
        const counts = (type: string) => wanted.some(({ is, counts = [] }) => [...is, ...counts].includes(type.toLowerCase()));
        // Nothing but the designs asked for, and each of them. The widest such group loses least.
        const group = pool
          .filter(({ types }) => types.every(counts) && wanted.every(({ is }) => types.some((type) => is.includes(type.toLowerCase()))))
          .sort((a, b) => b.types.length - a.types.length)[0];
        if (!group) {
          add(limit.kind, "omitted", "no_matching_group");
          break;
        }
        payload.studyType = group.name;
        const leftOut = pool.some(({ types }) => types.some((type) => counts(type) && !group.types.includes(type)));
        add(limit.kind, "approximate", "assigned_type_only", ...(leftOut ? (["types_left_out"] as const) : []));
        break;
      }
      case "indexed_age":
        add(limit.kind, "omitted", "no_age_filter");
        break;
      case "authors":
        add(limit.kind, "omitted", "no_author_filter");
        break;
      case "journals":
        add(limit.kind, "omitted", "no_journal_filter");
        break;
    }
  }
  for (const { ref } of state.plan.not_applied) add(ref, "omitted", "not_searchable");

  const cutOff = payload.searchQuery !== "" || payload.selectedKeywords.length > 0;
  const byIds = cutOff || payload.selectedProjectIds.length > 0 || payload.selectedTagIds.length > 0;
  const byNames = namesMayFail(pool.find(({ name }) => name === payload.studyType)?.types ?? []);
  const caveats: PresetCaveat[] = ["order_not_kept", "sorted_list_may_skip_papers"];
  if (cutOff) caveats.push("reads_at_most_1000_papers");
  if (byIds) caveats.push("long_id_list_may_fail");
  if (byNames) caveats.push("type_names_may_fail");
  const savable = criteria.some((criterion) => criterion.fidelity !== "omitted");
  const coverage = savable && !byIds && !byNames ? "complete" : "not_guaranteed";
  return deepFreeze({
    payload,
    criteria,
    coverage,
    equivalent: coverage === "complete" && criteria.every((criterion) => criterion.fidelity === "exact"),
    savable,
    caveats,
  });
}
