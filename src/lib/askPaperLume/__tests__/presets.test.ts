import { describe, expect, it, vi } from "vitest";
import type { PresetPayload } from "@/hooks/useFilterPresets";
import { explainAsPreset, MAX_RELEVANT_PRESETS, replaySteps, type AskStep } from "@/lib/askPaperLume";
import type { LocalLimit, SearchEdit, StudyTypeGroup } from "@/lib/librarySearch";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const [A, B, C] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const GROUPS: StudyTypeGroup[] = [{ name: "RCT", types: ["Randomized Controlled Trial"] }];
const EMPTY: PresetPayload = { version: 3, searchQuery: "", yearFrom: "", yearTo: "", studyType: "all", notesPresence: "all", selectedKeywords: [], selectedProjectIds: [], selectedTagIds: [], projectMatchMode: "any", tagMatchMode: "any" };
const preset = (name: string, payload: Partial<PresetPayload>) => ({ id: `id-${name}`, name, payload: { ...EMPTY, ...payload } });

const word = (text: string) => ({ op: "add_concept", concept: { role: "require", alternatives: [{ text, match: "words", relation: "literal" }] } });
const limit = (value: unknown) => ({ op: "add_limit", limit: value });
const edit = (operations: unknown[], unsupported: unknown[] = []): AskStep => ({ kind: "edit", edit: { version: 1, base_revision: 0, operations, unsupported, questions: [] } as unknown as SearchEdit, without_unsupported: unsupported.length > 0 });
const pick = (value: unknown): AskStep => ({ kind: "set_filter", limit: value as LocalLimit });
/** The bridge from a conversation to a preset, as the panel will use it. */
function explain(steps: AskStep[], presets: Parameters<typeof explainAsPreset>[2] = [], groups = GROUPS) {
  const replay = replaySteps(steps);
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return explainAsPreset(replay.current, groups, presets);
}

/** "semaglutide and appetite", randomized trials since 2020, without the wish about animals. */
const SEARCH = [
  edit(
    [word("semaglutide"), word("appetite"), limit({ kind: "years", from: 2020, to: null }), limit({ kind: "study_design", designs: ["randomized_controlled_trial"], include_unconfirmed: false }), limit({ kind: "indexed_age", rule: "exclude_child_only" })],
    [{ kind: "other", words: "no animal studies" }],
  ),
];

describe("what a preset keeps of a conversation", () => {
  it("says part by part what is kept, what only comes close and what is lost", () => {
    const { projection } = explain(SEARCH);
    expect(projection.payload).toEqual({ ...EMPTY, searchQuery: "semaglutide appetite", yearFrom: "2020", studyType: "RCT" });
    expect(projection.criteria.map(({ source, fidelity }) => [source, fidelity])).toEqual([["c1", "approximate"], ["c3", "approximate"], ["years", "exact"], ["study_design", "approximate"], ["indexed_age", "omitted"], ["n5", "omitted"]]);
    // It is worth saving, but it does not promise the same papers.
    expect([projection.savable, projection.equivalent, projection.coverage]).toEqual([true, false, "not_guaranteed"]);
    expect(projection.caveats).toContain("reads_at_most_1000_papers");
  });

  it("cannot keep a search that is only a selection of papers", () => {
    const { projection, relevant } = explain([pick({ kind: "selection", paper_ids: [A], complete: true })], [preset("Everything", {})]);
    expect([projection.savable, relevant]).toEqual([false, []]);
  });
});

describe("the saved presets that come close", () => {
  it("puts the closest first, and says where they agree and where not", () => {
    const presets = [
      preset("Other drug", { searchQuery: "liraglutide", notesPresence: "has" }),
      preset("Semaglutide", { searchQuery: "Semaglutide" }),
      preset("Trials since 2020", { yearFrom: "2020", studyType: "rct" }),
      preset("Same", { searchQuery: "appetite  semaglutide", yearFrom: "2020", studyType: "RCT" }),
      preset("Older", { searchQuery: "semaglutide appetite", yearFrom: "2010", studyType: "RCT", selectedTagIds: [A] }),
    ];
    const before = JSON.stringify(presets);
    expect(explain(SEARCH, presets).relevant).toEqual([
      { id: "id-Same", name: "Same", same_filters: true, shared: ["text", "years", "study_type"], overlapping: [], different: [] },
      { id: "id-Trials since 2020", name: "Trials since 2020", same_filters: false, shared: ["years", "study_type"], overlapping: [], different: ["text"] },
      { id: "id-Older", name: "Older", same_filters: false, shared: ["text", "study_type"], overlapping: [], different: ["years", "tags"] },
      { id: "id-Semaglutide", name: "Semaglutide", same_filters: false, shared: [], overlapping: ["text"], different: ["years", "study_type"] },
    ]);
    expect(JSON.stringify(presets)).toBe(before);
  });

  it.each<[name: string, filter: unknown, saved: Partial<PresetPayload>, expected: string]>([
    ["the same Projects in another order", { kind: "projects", include: [A, B], match: "all", exclude: [] }, { selectedProjectIds: [B, A], projectMatchMode: "all" }, "shared"],
    ["the same Projects, but any of them", { kind: "projects", include: [A, B], match: "all", exclude: [] }, { selectedProjectIds: [A, B], projectMatchMode: "any" }, "overlapping"],
    ["one Project, where any and all are the same", { kind: "projects", include: [A], match: "any", exclude: [] }, { selectedProjectIds: [A], projectMatchMode: "all" }, "shared"],
    ["one of two Tags", { kind: "tags", include: [A, B], match: "any", exclude: [] }, { selectedTagIds: [B, C], tagMatchMode: "any" }, "overlapping"],
    ["other Tags with the same match", { kind: "tags", include: [A, B], match: "any", exclude: [] }, { selectedTagIds: [C, `${C}x`], tagMatchMode: "any" }, "none"],
    ["the same keyword", { kind: "keywords", include: ["Obesity"], match: "any", exclude: [] }, { selectedKeywords: ["Obesity"] }, "shared"],
    ["a keyword in other letters", { kind: "keywords", include: ["Obesity"], match: "any", exclude: [] }, { selectedKeywords: ["obesity"] }, "none"],
  ])("compares %s", (_, filter, saved, expected) => {
    const [found] = explain([pick(filter)], [preset("P", saved)]).relevant;
    expect(found ? (found.shared.length > 0 ? "shared" : "overlapping") : "none").toBe(expected);
  });

  it("compares notes, a year at either end and a phrase", () => {
    const steps = [edit([limit({ kind: "notes", present: true }), limit({ kind: "years", from: null, to: 2015 })])];
    expect(explain(steps, [preset("P", { notesPresence: "has", yearTo: "2015" })]).relevant[0]).toMatchObject({ same_filters: true, shared: ["years", "notes"] });
    expect(explain(steps, [preset("P", { notesPresence: "none", yearFrom: "2015" })]).relevant).toEqual([]);
    expect(explain(SEARCH, [preset("P", { searchQuery: '"semaglutide appetite"' })]).relevant).toEqual([]);
  });

  it("lists a few, in an order that does not depend on how they were stored", () => {
    const presets = Array.from({ length: 9 }, (_, n) => preset(`Set ${9 - n}`, { yearFrom: "2020" }));
    const names = explain(SEARCH, presets).relevant.map(({ name }) => name);
    expect(names).toEqual(["Set 1", "Set 2", "Set 3", "Set 4", "Set 5"]);
    expect(names).toHaveLength(MAX_RELEVANT_PRESETS);
    expect(explain(SEARCH, [...presets].reverse()).relevant.map(({ name }) => name)).toEqual(names);
  });
});
