/**
 * Whole answers of the service for the tests: no field is missing, and every number fits the
 * others. What the service itself wrote is in `../__fixtures__/examples.json`.
 */
import { ASK_VERSION, describeChange, notesFor, replaySteps, type AskMessageRequest, type AskRunRequest, type AskStep } from "@/lib/askPaperLume";
import { modelContext, type FoundPapers, type SearchEdit, type SearchState } from "@/lib/librarySearch";

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export type Body = Record<string, unknown>;
/** As it comes over the wire. */
const sent = (value: unknown) => JSON.parse(JSON.stringify(value)) as Body;

/** A step that adds one topic, as an accepted proposal leaves it. */
export const topic = (revision: number, text: string, role: "require" | "exclude" = "require"): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: revision, operations: [{ op: "add_concept", concept: { role, alternatives: [{ text, match: "words", relation: "literal" }] } }], unsupported: [], questions: [] } as unknown as SearchEdit,
  without_unsupported: false,
});

export function statesAfter(steps: readonly AskStep[]): readonly SearchState[] {
  const replay = replaySteps(steps);
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return replay.states;
}

/** A library of `total` papers that all meet every part of the search. */
export function found(state: SearchState, total: number, { limit, offset }: AskRunRequest["page"] = { limit: 25, offset: 0 }, withIds = false): FoundPapers {
  const { concepts, limits } = state.plan;
  const has = (kind: string) => limits.some((limit) => limit.kind === kind);
  const counts = { alone: total, without: total, unrecorded: 0 };
  const ids = Array.from({ length: total }, (_, n) => uuid(n + 1));
  const page = ids.slice(offset, offset + limit);
  return {
    version: 1,
    status: "ok",
    scope: { kind: state.local.some(({ kind }) => kind === "selection") ? "selection" : "library", papers: total },
    total,
    constraints: [
      ...concepts.map(({ ref, role }) => ({ kind: "concept" as const, ref, role, ...counts })),
      ...[...limits, ...state.local].flatMap(({ kind }) => (kind === "selection" ? [] : [{ kind, ...counts }])),
    ],
    study_design: has("study_design") ? { of: total, recorded_match: total, recorded_other: 0, unconfirmed: 0, not_recorded: 0 } : null,
    indexed_age: has("indexed_age") ? { of: total, child_only: 0, child_and_adult: 0, adult_only: total, no_age_heading: 0, no_headings: 0 } : null,
    missing: { of: total, year: 0, abstract: 0, headings: 0, study_design: 0 },
    page: { limit, offset, returned: page.length },
    papers: page.map((id) => ({
      id,
      title: `Paper ${Number(id.slice(-12))}`,
      year: 2024,
      journal: null,
      authors: { names: [], total: 0 },
      assigned_study_type: null,
      recorded_types: [],
      study_design: has("study_design") ? ("recorded_match" as const) : null,
      indexed_age: has("indexed_age") ? ("adult_only" as const) : null,
      matches: {},
    })),
    ordered_ids: withIds ? { ids: ids.slice(0, 500), omitted: Math.max(total - 500, 0) } : null,
    facets: null,
  };
}

const head = ({ request_id, base_revision }: AskMessageRequest) => ({ version: ASK_VERSION, request_id, base_revision, charge: "counted" });
/** What a step does, as the service says it beside the step, and what of the message it does not do. */
export function offer(steps: readonly AskStep[], proposal: AskStep, missing: readonly string[] = []): Body {
  const states = statesAfter([...steps, proposal]);
  return sent({ proposal, change: describeChange(states[states.length - 2], states[states.length - 1]), missing });
}
export const NO_OFFER = { proposal: null, change: null, missing: [] };

export function answered(request: AskMessageRequest, step: AskStep, total = 1): Body {
  const states = statesAfter([...request.steps, step]);
  const state = states[states.length - 1];
  const { proposal, change } = offer(request.steps, step);
  const answer = found(state, total);
  return sent({ ...head(request), outcome: "answered", step: proposal, change, warnings: [], search: modelContext(state), answer, notes: notesFor(state, answer) });
}

export function ran(request: AskRunRequest, total = 1): Body {
  const states = statesAfter(request.steps);
  const state = states[states.length - 1];
  const answer = found(state, total, request.page, request.with_ids);
  return sent({ version: ASK_VERSION, outcome: "ran", base_revision: request.base_revision, search: modelContext(state), answer, notes: notesFor(state, answer) });
}

/** Any other outcome of a message, or an error, with the fields that are its own. */
export const said = (request: AskMessageRequest, fields: Body): Body => sent({ ...head(request), ...("error" in fields ? { message: "It did not work." } : {}), ...fields });
