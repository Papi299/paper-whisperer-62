import { describe, expect, it, vi } from "vitest";
import { presetPayloadSchema } from "@/hooks/useFilterPresets";
import { applySearchEdit, createSearch, projectToPreset, setLocalLimit, type SearchState, type StudyTypeGroup } from "@/lib/librarySearch";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const GROUPS: StudyTypeGroup[] = [
  { name: "Empty group", types: [] },
  { name: "Reviews", types: ["Systematic Review", "Review"] },
  { name: "Trials", types: ["Randomized Controlled Trial", "Clinical Trial"] },
  { name: "RCT", types: ["Randomized Controlled Trial"] },
];
const PROJECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const term = (text: string, relation = "literal", match = "words") => ({ text, match, relation });
const concept = (role: string, ...alternatives: unknown[]) => ({ op: "add_concept", concept: { role, alternatives } });
const limit = (value: unknown) => ({ op: "add_limit", limit: value });

function searchFor(operations: unknown[], local: unknown[] = [], unsupported: unknown[] = []): SearchState {
  let state = createSearch();
  if (operations.length + unsupported.length > 0) {
    const outcome = applySearchEdit(state, { version: 1, base_revision: 0, operations, unsupported, questions: [] }, { acceptUnsupported: true });
    if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
    state = outcome.state;
  }
  for (const value of local) {
    const outcome = setLocalLimit(state, state.revision, value);
    if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
    state = outcome.state;
  }
  return state;
}
const project = (operations: unknown[], local: unknown[] = [], unsupported: unknown[] = [], groups = GROUPS) => projectToPreset(searchFor(operations, local, unsupported), groups);
const summary = (projection: ReturnType<typeof projectToPreset>) => projection.criteria.map(({ source, fidelity, reasons }) => [source, fidelity, ...reasons].join(" "));

describe("projectToPreset", () => {
  it("keeps years, notes, Projects, Tags, one keyword and a whole study-type group exactly", () => {
    const projection = project(
      [limit({ kind: "years", from: 2018, to: 2022 }), limit({ kind: "notes", present: false })],
      [
        { kind: "projects", include: [PROJECT, OTHER], match: "all", exclude: [] },
        { kind: "tags", include: [OTHER, PROJECT], match: "all", exclude: [] },
        { kind: "keywords", include: ["Obesity"], match: "any", exclude: [] },
        { kind: "assigned_study_types", group: "Reviews", values: ["Review", "Systematic Review"] },
      ],
    );
    expect(projection.payload).toEqual({
      version: 3,
      searchQuery: "",
      yearFrom: "2018",
      yearTo: "2022",
      studyType: "Reviews",
      notesPresence: "none",
      selectedKeywords: ["Obesity"],
      selectedProjectIds: [PROJECT, OTHER],
      selectedTagIds: [OTHER, PROJECT],
      projectMatchMode: "all",
      tagMatchMode: "all",
    });
    expect(summary(projection)).toEqual(["projects exact", "tags exact", "keywords exact", "assigned_study_types exact", "years exact", "notes exact"]);
    // Each part is exact, and still nothing promises the same papers.
    expect([projection.coverage, projection.equivalent, projection.savable]).toEqual(["not_guaranteed", false, true]);
    expect(projection.caveats).toEqual(["order_not_kept", "sorted_list_may_skip_papers", "reads_at_most_1000_papers", "long_id_list_may_fail"]);
  });

  describe("separates the same rule from the same papers", () => {
    const years = limit({ kind: "years", from: 2024, to: null });
    const keyword = (include: string[], exclude: string[] = []) => ({ kind: "keywords", include, match: "any", exclude });
    // Even an equivalent preset depends on the order of the dashboard's list.
    const always = ["order_not_kept", "sorted_list_may_skip_papers"];
    const byIds = [...always, "long_id_list_may_fail"];
    const cut = [...always, "reads_at_most_1000_papers", "long_id_list_may_fail"];
    it.each<[string, unknown[], unknown[], string[], ...unknown[]]>([
      // name, operations, local limits, criteria, coverage, equivalent, savable, caveats
      ["one keyword", [], [keyword(["exercise"])], ["keywords exact"], "not_guaranteed", false, true, cut],
      // The years narrow the list only after it was cut off.
      ["a frequent keyword and a year", [years], [keyword(["exercise"])], ["keywords exact", "years exact"], "not_guaranteed", false, true, cut],
      ["a topic", [concept("require", term("exercise"))], [], ["c1 approximate text_search_differs"], "not_guaranteed", false, true, cut],
      ["a Project", [], [{ kind: "projects", include: [PROJECT], match: "any", exclude: [] }], ["projects exact"], "not_guaranteed", false, true, byIds],
      ["a Tag", [], [{ kind: "tags", include: [OTHER], match: "all", exclude: [] }], ["tags exact"], "not_guaranteed", false, true, byIds],
      ["years, notes and assigned types", [years, limit({ kind: "notes", present: true })], [{ kind: "assigned_study_types", group: "RCT", values: ["Randomized Controlled Trial"] }],
        ["assigned_study_types exact", "years exact", "notes exact"], "complete", true, true, always],
      // All papers of these years, but the search had left some of them out.
      ["a dropped exclusion", [years, concept("exclude", term("mice"))], [], ["c1 omitted no_exclusions", "years exact"], "complete", false, true, always],
      // Every paper that fits the preset, which reads another type than the search did.
      ["a study design", [years, limit({ kind: "study_design", designs: ["randomized_controlled_trial"], include_unconfirmed: false })], [], ["years exact", "study_design approximate assigned_type_only"], "complete", false, true, always],
      ["a keyword whose exclusion is dropped", [], [keyword(["exercise"], ["mice"])], ["keywords approximate no_exclusions"], "not_guaranteed", false, true, cut],
      ["nothing that a preset can hold", [concept("exclude", term("mice"))], [keyword([], ["rats"])], ["c1 omitted no_exclusions", "keywords omitted no_exclusions"], "not_guaranteed", false, false, always],
    ])("%s", (_name, operations, local, criteria, ...rest) => {
      const projection = project(operations, local);
      expect(summary(projection)).toEqual(criteria);
      expect([projection.coverage, projection.equivalent, projection.savable, projection.caveats]).toEqual(rest);
    });

    it("promises nothing for type names that the dashboard cannot send as they are", () => {
      const named = (...types: string[]) => {
        const projection = project([], [{ kind: "assigned_study_types", group: "G", values: types }], [], [...GROUPS, { name: "G", types }]);
        expect([projection.payload.studyType, ...summary(projection)]).toEqual(["G", "assigned_study_types exact"]);
        return [projection.coverage, projection.equivalent, projection.caveats];
      };
      const long = (n: number, letter: string, length: number) => Array.from({ length: n }, (_, i) => String(i).padStart(length, letter));
      // 48 names of 160 characters, 48 commas of three each and "=" leave 175 of the 8,000.
      for (const types of [["Cohort, prospective", "Trial (phase III)", "Children's study", "מחקר עוקבה"], [...long(48, "x", 160), "y".repeat(175)]]) expect(named(...types)).toEqual(["complete", true, always]);
      // The first two would ask for the one type that is called `Cohort,prospective`. A Hebrew letter takes six characters.
      for (const types of [['"Cohort', 'prospective"'], ["Cohort", "Trial\\"], [...long(48, "x", 160), "y".repeat(176)], long(14, "מ", 100)]) expect(named(...types)).toEqual(["not_guaranteed", false, [...always, "type_names_may_fail"]]);
    });

    it("an empty search", () => {
      const projection = projectToPreset(createSearch(), GROUPS);
      expect([projection.criteria, projection.coverage, projection.equivalent, projection.savable]).toEqual([[], "not_guaranteed", false, false]);
    });
  });

  it("says what is lost from the semaglutide conversation", () => {
    const projection = project([
      concept("require", term("Ozempic", "synonym"), term("semaglutide"), term("Wegovy", "synonym")),
      concept("require", term("appetite")),
      limit({ kind: "study_design", designs: ["randomized_controlled_trial"], include_unconfirmed: false }),
      limit({ kind: "years", from: 2020, to: null }),
      limit({ kind: "indexed_age", rule: "exclude_child_only" }),
    ]);
    expect(summary(projection)).toEqual([
      "c1 approximate text_search_differs alternatives_dropped",
      "c5 approximate text_search_differs",
      "study_design approximate assigned_type_only",
      "years exact",
      "indexed_age omitted no_age_filter",
    ]);
    expect(projection.payload).toMatchObject({ searchQuery: "semaglutide appetite", studyType: "RCT", yearFrom: "2020" });
    expect([projection.coverage, projection.equivalent, projection.savable]).toEqual(["not_guaranteed", false, true]);
    expect(projection.caveats).toEqual(["order_not_kept", "sorted_list_may_skip_papers", "reads_at_most_1000_papers", "long_id_list_may_fail"]);
  });

  it("omits what a preset has no field for, and says that nothing is left to save", () => {
    const projection = project(
      [concept("exclude", term("mice")), concept("require", term("AN", "literal", "acronym")), limit({ kind: "authors", names: ["Cohen"] }), limit({ kind: "journals", names: ["Appetite"] })],
      [{ kind: "selection", paper_ids: [PROJECT], complete: true }],
      [{ kind: "sample_size", words: "at least 50 people" }],
    );
    expect(summary(projection)).toEqual(["c1 omitted no_exclusions", "c3 omitted text_too_short", "selection omitted no_paper_selection", "authors omitted no_author_filter", "journals omitted no_journal_filter", "n5 omitted not_searchable"]);
    expect([projection.coverage, projection.equivalent, projection.savable]).toEqual(["not_guaranteed", false, false]);
    expect(projection.payload.searchQuery).toBe("");
  });

  it("keeps a term the dashboard can look for, and no other", () => {
    const text = (...terms: ReturnType<typeof term>[]) => { const p = project([concept("require", ...terms)]); return [p.payload.searchQuery, ...summary(p)]; };
    // The dashboard's text search ignores WHO and ALL, which are common English words to it.
    expect(text(term("WHO", "literal", "acronym"))).toEqual(["", "c1 omitted common_words_only"]);
    expect(text(term("ALL", "literal", "acronym"), term("acute lymphoblastic leukemia", "synonym"))).toEqual(["acute lymphoblastic leukemia", "c1 approximate text_search_differs alternatives_dropped"]);
    expect(text(term("AN", "literal", "acronym"), term("anorexia nervosa", "synonym"))).toEqual(["anorexia nervosa", "c1 approximate text_search_differs alternatives_dropped"]);
  });

  it("does not turn 'any of these keywords' into 'all of them', or drop an exclusion silently", () => {
    const keywords = (include: string[], match: string, exclude: string[] = []) => project([], [{ kind: "keywords", include, match, exclude }]);
    expect(summary(keywords(["A1", "B1"], "all"))).toEqual(["keywords exact"]);
    expect(summary(keywords(["A1", "B1"], "any"))).toEqual(["keywords omitted keywords_match_all_only"]);
    expect(keywords(["A1", "B1"], "any").payload.selectedKeywords).toEqual([]);
    expect(summary(keywords(["A1"], "any", ["C1"]))).toEqual(["keywords approximate no_exclusions"]);
    expect(summary(project([], [{ kind: "tags", include: [], match: "any", exclude: [OTHER] }]))).toEqual(["tags omitted no_exclusions"]);
    expect(summary(project([], [{ kind: "projects", include: [PROJECT], match: "any", exclude: [OTHER] }]))).toEqual(["projects approximate no_exclusions"]);
  });

  it("uses a study-type group only when it stands for the same types", () => {
    const assigned = (group: string, values: string[], groups = GROUPS) => project([], [{ kind: "assigned_study_types", group, values }], [], groups);
    // The group was renamed: what counts is what it holds now.
    expect(assigned("Old name", ["Randomized Controlled Trial"]).payload.studyType).toBe("RCT");
    expect(summary(assigned("RCT", ["Randomized Controlled Trial", "Cohort"]))).toEqual(["assigned_study_types omitted no_matching_group"]);
    // A group without types, or one called "all", makes the dashboard filter nothing.
    expect(assigned("RCT", ["Cohort"], [{ name: "RCT", types: [] }]).savable).toBe(false);
    expect(assigned("all", ["Cohort"], [{ name: "all", types: ["Cohort"] }]).savable).toBe(false);

    // The dashboard joins two groups whose names differ only in letter case.
    const twins = [{ name: "RCT", types: ["Randomized Controlled Trial"] }, { name: "rct", types: ["Cohort"] }];
    for (const groups of [twins, [...twins].reverse()]) {
      expect(summary(assigned("RCT", ["Randomized Controlled Trial"], groups))).toEqual(["assigned_study_types omitted no_matching_group"]);
      expect(summary(assigned("RCT", ["Randomized Controlled Trial", "Cohort"], groups))).toEqual(["assigned_study_types exact"]);
    }
  });

  it("lets a group stand for study designs only when it holds each of them and nothing else", () => {
    const design = (designs: string[], groups = GROUPS, local: unknown[] = []) => {
      const projection = project([limit({ kind: "study_design", designs, include_unconfirmed: false })], local, [], groups);
      return [projection.payload.studyType, ...summary(projection)];
    };
    // "Trials" also holds other clinical trials, so it cannot stand for RCTs alone.
    expect(design(["randomized_controlled_trial"])).toEqual(["RCT", "study_design approximate assigned_type_only"]);
    // Whatever the order of the groups, the one that covers more is taken.
    for (const groups of [GROUPS, [...GROUPS].reverse()]) expect(design(["clinical_trial"], groups)[0]).toBe("Trials");
    expect(design(["case_report"])).toEqual(["all", "study_design omitted no_matching_group"]);
    const separate = [{ name: "Meta-analyses", types: ["Meta-Analysis"] }, { name: "Other trials", types: ["Clinical Trial"] }, { name: "RCT", types: ["Randomized Controlled Trial"] }];
    // One of the two designs would be missing from any single group.
    expect(design(["randomized_controlled_trial", "meta_analysis"], separate)).toEqual(["all", "study_design omitted no_matching_group"]);
    // Randomized trials are clinical trials, and this group leaves them out.
    expect(design(["clinical_trial"], separate)).toEqual(["Other trials", "study_design approximate assigned_type_only types_left_out"]);
    expect(design(["clinical_trial"], [separate[2]])).toEqual(["all", "study_design omitted no_matching_group"]);
    expect(design(["review"], GROUPS, [{ kind: "assigned_study_types", group: "RCT", values: ["Randomized Controlled Trial"] }])).toEqual(["RCT", "assigned_study_types exact", "study_design omitted study_type_filter_in_use"]);
  });

  it("writes payloads the current preset format accepts, without switching to phrase search", () => {
    const projection = project([concept("require", term('"food intake"'))]);
    expect(projection.payload.searchQuery).toBe("food intake");
    expect([projection, projection.payload, projection.payload.selectedTagIds, projection.criteria[0].reasons, projection.caveats].every(Object.isFrozen)).toBe(true);
    expect(presetPayloadSchema.parse(projection.payload)).toEqual(projection.payload);
  });
});
