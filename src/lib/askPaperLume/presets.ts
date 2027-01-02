/**
 * "Can I save this as a preset?", answered by rules alone. No model takes part, nothing
 * leaves the browser, and nothing is saved, changed or applied.
 *
 * `projectToPreset` says what a preset would keep of the search and what it would lose.
 * Here the saved presets are compared with that preset, field by field. Equal filters
 * are not equal papers: the caveats of the projection hold for every one of them.
 */
import type { FilterPreset, PresetPayload } from "@/hooks/useFilterPresets";
import { projectToPreset, type PresetProjection, type StudyTypeGroup } from "@/lib/librarySearch";
import { deepFreeze } from "../../../supabase/functions/_shared/librarySearch/contract.ts";
import type { SearchState } from "../../../supabase/functions/_shared/librarySearch/state.ts";

export type PresetPart = "text" | "years" | "study_type" | "notes" | "keywords" | "projects" | "tags";

export interface RelevantPreset {
  readonly id: string;
  readonly name: string;
  /** All filters are those of the preset that the search would become. */
  readonly same_filters: boolean;
  /** Filters that both have, set alike. */
  readonly shared: readonly PresetPart[];
  /** Filters that both have, with some values in common. */
  readonly overlapping: readonly PresetPart[];
  /** Filters that only one of them has, or that have nothing in common. */
  readonly different: readonly PresetPart[];
}

export interface PresetAnswer {
  readonly projection: PresetProjection;
  /** The saved presets with something in common, the closest first, at most {@link MAX_RELEVANT_PRESETS}. */
  readonly relevant: readonly RelevantPreset[];
}

export const MAX_RELEVANT_PRESETS = 5;

/** The values a preset sets, part by part. An empty list is a filter that is off. */
function partsOf(payload: PresetPayload): Readonly<Record<PresetPart, readonly string[]>> {
  const query = payload.searchQuery.trim().toLowerCase();
  // With more than one value it matters whether all or any of them are wanted.
  const ids = (values: readonly string[], mode: string) => (values.length > 1 ? [...values, `match:${mode}`] : values);
  return {
    // Every word is required, in any order. Quotation marks make a phrase.
    text: query.includes('"') ? [query] : query.split(/\s+/).filter(Boolean),
    years: payload.yearFrom || payload.yearTo ? [`${payload.yearFrom}-${payload.yearTo}`] : [],
    study_type: payload.studyType === "all" ? [] : [payload.studyType.toLowerCase()],
    notes: payload.notesPresence === "all" ? [] : [payload.notesPresence],
    keywords: payload.selectedKeywords,
    projects: ids(payload.selectedProjectIds, payload.projectMatchMode),
    tags: ids(payload.selectedTagIds, payload.tagMatchMode),
  };
}

function compare({ id, name, payload }: Pick<FilterPreset, "id" | "name" | "payload">, wanted: ReturnType<typeof partsOf>): RelevantPreset {
  const saved = partsOf(payload);
  const [shared, overlapping, different]: PresetPart[][] = [[], [], []];
  for (const part of Object.keys(wanted) as PresetPart[]) {
    const [a, b] = [new Set(wanted[part]), new Set(saved[part])];
    if (a.size + b.size === 0) continue;
    const common = [...a].filter((value) => b.has(value));
    if (common.length === a.size && common.length === b.size) shared.push(part);
    else if (common.some((value) => !value.startsWith("match:"))) overlapping.push(part);
    else different.push(part);
  }
  return { id, name, same_filters: overlapping.length + different.length === 0, shared, overlapping, different };
}

/** What a preset would keep of this search, and which saved presets come close to it. */
export function explainAsPreset(state: SearchState, groups: readonly StudyTypeGroup[], presets: readonly Pick<FilterPreset, "id" | "name" | "payload">[]): PresetAnswer {
  const projection = projectToPreset(state, groups);
  const wanted = partsOf(projection.payload);
  const relevant = presets
    .map((preset) => compare(preset, wanted))
    .filter(({ shared, overlapping }) => shared.length + overlapping.length > 0)
    .sort(
      (a, b) =>
        b.shared.length - a.shared.length ||
        b.overlapping.length - a.overlapping.length ||
        a.different.length - b.different.length ||
        a.name.localeCompare(b.name, "en") ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, MAX_RELEVANT_PRESETS);
  return deepFreeze({ projection, relevant });
}
