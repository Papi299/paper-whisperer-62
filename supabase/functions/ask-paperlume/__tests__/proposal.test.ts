// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  AGE_RULES,
  CONCEPT_ROLES,
  LOCAL_LIMIT_KINDS,
  OPEN_LIMIT_KINDS,
  parseSearchEdit,
  QUESTION_KINDS,
  STUDY_DESIGNS,
  TERM_MATCHES,
  TERM_RELATIONS,
  UNSUPPORTED_KINDS,
} from "../../_shared/librarySearch/contract.ts";
import { applySearchEdit, createSearch, type SearchState } from "../../_shared/librarySearch/state.ts";
import { PROPOSAL_SCHEMA, readProposal } from "../proposal.ts";
import { requires, words, type Row } from "./support.ts";

type Schema = Record<string, unknown>;
const fields = PROPOSAL_SCHEMA.schema.properties as Record<string, Schema>;

/** Limits of every kind an answer can set, and two values for each. */
const LIMITS: readonly [field: string, kind: string, value: Row, other: Row][] = [
  ["set_years", "years", { from: 2020, to: null }, { from: null, to: 2024 }],
  ["set_study_design", "study_design", { designs: ["review"], include_unconfirmed: false }, { designs: ["meta_analysis"], include_unconfirmed: true }],
  ["set_indexed_age", "indexed_age", { rule: "require_adult" }, { rule: "require_child" }],
  ["set_notes", "notes", { present: true }, { present: false }],
  ["set_authors", "authors", { names: ["Larsen I"] }, { names: ["Smith A"] }],
  ["set_journals", "journals", { names: ["Appetite"] }, { names: ["Obesity"] }],
];
const LISTS = Object.keys(fields).filter((field) => field !== "start_over");

const empty = createSearch();
/** A search at revision 1 with a limit of every kind. */
const full = ((): SearchState => {
  const operations = LIMITS.map(([, kind, value]) => ({ op: "add_limit", limit: { kind, ...value } }));
  const outcome = applySearchEdit(empty, { version: 1, base_revision: 0, operations, unsupported: [], questions: [] });
  if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
  return outcome.state;
})();

const read = (answer: unknown, state = empty) => readProposal(typeof answer === "string" ? answer : JSON.stringify(answer), state);
const editOf = (answer: unknown, state = empty) => {
  const outcome = read(answer, state);
  if (!outcome.ok) throw new Error(outcome.detail);
  return outcome.edit;
};
const detailOf = (answer: unknown) => {
  const outcome = read(answer);
  return outcome.ok ? "accepted" : outcome.detail;
};

describe("the format as a schema", () => {
  /** Every part of the schema, with where it stands. */
  const parts = (schema: Schema, at: string): [at: string, schema: Schema][] => [
    [at, schema],
    ...Object.entries((schema.properties ?? {}) as Record<string, Schema>).flatMap(([name, child]) => parts(child, `${at}.${name}`)),
    ...(schema.items ? parts(schema.items as Schema, `${at}[]`) : []),
  ];
  const all = parts(PROPOSAL_SCHEMA.schema, "answer");

  it.each(all)("%s keeps to what every strict dialect accepts", (_, { ...schema }) => {
    // Exactly these keywords, so no union of shapes and no bounds, which one provider or another refuses.
    const allowed: Record<string, string[]> = { object: ["additionalProperties", "properties", "required", "type"], array: ["items", "type"], string: ["type"], boolean: ["type"], "integer,null": ["type"] };
    expect(Object.keys(schema).filter((keyword) => keyword !== "enum").sort()).toEqual(allowed[String(schema.type)]);
    if (schema.type === "object") expect(schema).toMatchObject({ required: Object.keys(schema.properties as Schema), additionalProperties: false });
    if (Array.isArray(schema.type)) expect(schema.type).toEqual(["integer", "null"]);
    if ("enum" in schema) expect(schema.type).toBe("string");
  });

  it("names the vocabularies of the search, and no other values", () => {
    const enums = Object.fromEntries(all.filter(([, schema]) => schema.enum).map(([at, schema]) => [at, schema.enum]));
    const term = (at: string) => ({ [`${at}.terms[].match`]: TERM_MATCHES, [`${at}.terms[].relation`]: TERM_RELATIONS });
    expect(enums).toEqual({
      "answer.add_concepts[].role": CONCEPT_ROLES,
      ...term("answer.add_concepts[]"),
      "answer.replace_concepts[].role": CONCEPT_ROLES,
      ...term("answer.replace_concepts[]"),
      ...term("answer.add_terms[]"),
      "answer.set_study_design[].designs[]": STUDY_DESIGNS,
      "answer.set_indexed_age[].rule": AGE_RULES,
      "answer.remove_limits[]": [...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS],
      "answer.unsupported[].kind": UNSUPPORTED_KINDS,
      "answer.questions[].kind": QUESTION_KINDS,
    });
    expect(PROPOSAL_SCHEMA.name).toMatch(/^[a-z_]{1,64}$/);
  });
});

describe("an answer as a change", () => {
  const concept = { role: "exclude", terms: words("semaglutide", "Ozempic") };
  const proposed = { role: "exclude", alternatives: concept.terms };
  it.each<[field: string, value: unknown, operations: Row[]]>([
    ["start_over", true, [{ op: "reset" }]],
    ["start_over", false, []],
    ["add_concepts", [concept, requires("appetite")], [{ op: "add_concept", concept: proposed }, { op: "add_concept", concept: { role: "require", alternatives: words("appetite") } }]],
    ["replace_concepts", [{ ref: "c1", ...concept }], [{ op: "replace_concept", ref: "c1", concept: proposed }]],
    ["remove_concepts", ["c1", "c2"], [{ op: "remove_concept", ref: "c1" }, { op: "remove_concept", ref: "c2" }]],
    ["add_terms", [{ ref: "c1", terms: concept.terms }], [{ op: "add_alternatives", ref: "c1", alternatives: concept.terms }]],
    ["remove_terms", [{ ref: "c1", terms: ["a2", "a3"] }], [{ op: "remove_alternatives", ref: "c1", alternatives: ["a2", "a3"] }]],
    ...LIMITS.map(([field, kind, value]): [string, unknown, Row[]] => [field, [value], [{ op: "add_limit", limit: { kind, ...value } }]]),
    ["remove_limits", ["years", "projects"], [{ op: "remove_limit", kind: "years" }, { op: "remove_limit", kind: "projects" }]],
    ["dismiss_not_applied", ["n3"], [{ op: "dismiss_not_applied", ref: "n3" }]],
  ])("%s: %j", (field, value, operations) => {
    expect(editOf({ [field]: value })).toEqual({ version: 1, base_revision: 0, operations, unsupported: [], questions: [] });
    if (operations.length > 0) expect(parseSearchEdit(editOf({ [field]: value }))).toMatchObject({ ok: true });
  });

  describe("and how its terms are compared", () => {
    const CAN = ["add_concepts", "replace_concepts", "add_terms"] as const;
    const matchOf = (field: (typeof CAN)[number], text: unknown, match: string) => {
      const terms = [{ text: "appetite", match: "words", relation: "literal" }, { text, match, relation: "synonym" }];
      const entry = { add_concepts: { role: "require", terms }, replace_concepts: { ref: "c1", role: "exclude", terms }, add_terms: { ref: "c1", terms } }[field];
      const [operation] = editOf({ [field]: [entry] }).operations as unknown as { concept?: { alternatives: Row[] }; alternatives?: Row[] }[];
      const [first, second] = operation.concept?.alternatives ?? operation.alternatives ?? [];
      expect(first).toEqual(terms[0]);
      expect(second).toEqual({ ...terms[1], match: second.match });
      return second.match;
    };
    it.each(CAN)("%s", (field) => {
      // Too few capitals for an acronym, but whole words that can be searched.
      for (const text of ["Tregs", "p53", "c-Myc", "Lp(a)", "hot", "Shank"]) expect([text, matchOf(field, text, "acronym")]).toEqual([text, "words"]);
      // Small words in capitals are abbreviations, whatever the model calls them.
      for (const text of ["AN", "AS", "ALL", "IT", "WHO", "SAME", " AN "]) expect([text, matchOf(field, text, "words"), matchOf(field, text, "acronym")]).toEqual([text, "acronym", "acronym"]);
      // A topic such as "men" is a word, and "as" is neither, so it is left for the search to refuse.
      expect(matchOf(field, "as", "acronym")).toBe("acronym");
      for (const text of ["men", "age", "BED", "ER", "mTOR", "AN patients"]) expect([text, matchOf(field, text, "words")]).toEqual([text, "words"]);
      for (const text of ["ER", "HbA1c", "mTOR"]) expect([text, matchOf(field, text, "acronym")]).toEqual([text, "acronym"]);
      // What cannot be searched at all stays as it is, and so does what is no text.
      for (const text of ["+", "K", "", 5, null, ["ER"]]) expect([text, matchOf(field, text, "acronym")]).toEqual([text, "acronym"]);
    });
    it("leaves out a short name that only its capital tells from a word", () => {
      const termsFor = (...terms: [text: string, match: string, relation: string][]) => {
        const [operation] = editOf({ add_concepts: [{ role: "require", terms: terms.map(([text, match, relation]) => ({ text, match, relation })) }] }).operations as unknown as { concept: { alternatives: Row[] } }[];
        return operation.concept.alternatives.map(({ text, match }) => `${text}: ${match}`);
      };
      const names = ["As", "In", "He", "No", "Mg", "Hg", "Mo", "Met", "Kit", "Al", "Se", "Hb", "A\u03b2", " Mg "];
      for (const relation of ["synonym", "narrower", "related"]) expect(names.filter((name) => termsFor(["magnesium", "words", "literal"], [name, "acronym", relation]).join() !== "magnesium: words")).toEqual([]);
      // What the user wrote is never left out, nor is the only name. The search refuses it, and the answer names it.
      expect(termsFor(["Mg", "acronym", "literal"], ["magnesium", "words", "synonym"])).toEqual(["Mg: acronym", "magnesium: words"]);
      expect(termsFor(["Mg", "acronym", "synonym"], ["Zn", "acronym", "synonym"])).toEqual(["Mg: acronym", "Zn: acronym"]);
      // As a word it is what the model wants.
      expect(termsFor(["haemoglobin", "words", "literal"], ["Hb", "words", "synonym"], ["Hba", "words", "synonym"])).toEqual(["haemoglobin: words", "Hb: words", "Hba: words"]);
    });
    it("is refused for a small word that is called an acronym", () => {
      const edit = editOf({ add_concepts: [{ role: "require", terms: [{ text: "arsenic", match: "words", relation: "synonym" }, { text: "As", match: "acronym", relation: "literal" }] }] });
      expect(parseSearchEdit(edit)).toMatchObject({ ok: false, issues: [{ code: "unsearchable_term", path: "edit.operations[0].concept.alternatives[1].text" }] });
    });
    it("is not worked out for a text that is too long anyway", () => {
      const start = performance.now();
      for (const text of ["-".repeat(39_000), "+a".repeat(19_000), " ".repeat(39_000), "A".repeat(39_000)]) expect(matchOf("add_terms", text, "acronym")).toBe("acronym");
      expect(performance.now() - start).toBeLessThan(500);
    });
  });

  it("keeps what cannot be applied and what is asked beside the operations", () => {
    const unsupported = [{ kind: "sample_size", words: "more than 100 participants" }];
    const questions = [{ kind: "projects", words: "Which Project do you mean?" }];
    expect(editOf({ unsupported, questions })).toEqual({ version: 1, base_revision: 0, operations: [], unsupported, questions });
  });

  it.each(LIMITS)("%s replaces a limit that is set, and adds one after start_over", (field, kind, _, other) => {
    const limit = { kind, ...other };
    expect(editOf({ [field]: [other] }, full).operations).toEqual([{ op: "replace_limit", limit }]);
    expect(editOf({ [field]: [other], start_over: true }, full).operations).toEqual([{ op: "reset" }, { op: "add_limit", limit }]);
    for (const answer of [{ [field]: [other] }, { [field]: [other], start_over: true }]) expect(applySearchEdit(full, editOf(answer, full)).status).toBe("applied");
  });

  it("adds a limit beside one of another kind", () => {
    const one = applySearchEdit(empty, { version: 1, base_revision: 0, operations: [{ op: "add_limit", limit: { kind: "years", from: 2020, to: null } }], unsupported: [], questions: [] });
    if (one.status !== "applied") throw new Error(JSON.stringify(one));
    expect(editOf({ set_years: [{ from: 2022, to: null }], set_notes: [{ present: true }] }, one.state).operations).toMatchObject([{ op: "replace_limit" }, { op: "add_limit" }]);
  });

  it("begins anew before anything else, wherever the answer says so", () => {
    expect(editOf({ add_concepts: [requires("sleep")], start_over: true }).operations.map(({ op }) => op)).toEqual(["reset", "add_concept"]);
  });

  it("reads a missing list as an empty one", () => {
    const nothing = Object.fromEntries(LISTS.map((field) => [field, []]));
    expect(editOf({})).toEqual(editOf({ start_over: false, ...nothing }));
    expect(editOf({ set_notes: [{ present: true }] })).toEqual(editOf({ start_over: false, ...nothing, set_notes: [{ present: true }] }));
  });

  it("takes the version and the revision from the server, never from the model", () => {
    expect(editOf({ start_over: true }, full)).toMatchObject({ version: 1, base_revision: 1 });
    expect(detailOf({ start_over: true, version: 1 })).toBe("unknown_field");
    expect(detailOf({ start_over: true, base_revision: 0 })).toBe("unknown_field");
  });

  it.each([
    ["```json\n", "\n```"],
    ["```JSON\r\n", "\r\n```  "],
    ["```\n", "\n```\n"],
    ["```json", "```"],
    ["\n  ", "  \n"],
  ])("is read out of %j", (before, behind) => {
    expect(editOf(`${before}{ "start_over": true }${behind}`)).toEqual(editOf({ start_over: true }));
  });

  it.each([["between its parts", " ", ""], ["behind it", "", " "], ["before the end of a code block", "```json", " ```"]])("is read at once with 39,900 blanks %s", (_, before, behind) => {
    const blanks = " ".repeat(39_900);
    const start = performance.now();
    expect(editOf(before === " " ? `{${blanks}"start_over": true }` : `${before}{ "start_over": true }${blanks}${behind.trim()}`)).toEqual(editOf({ start_over: true }));
    // The work grew with the square of the blanks once, and took seconds.
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("an answer that is refused", () => {
  /** Something a model could have copied from the message. It must not come back in a code for the log. */
  const SECRET = "SECRET_words";
  const entryOf = (field: string) => (fields[field].items as Schema).properties as Record<string, unknown> | undefined;
  const withObjects = LISTS.filter(entryOf);
  const sound = (field: string) => Object.fromEntries(Object.keys(entryOf(field) ?? {}).map((name) => [name, SECRET]));

  it.each<[what: string, answer: unknown, detail: string]>([
    ["text", `Here is the change: ${SECRET}`, "not_json"],
    ["nothing", "", "not_json"],
    ["half an object", `{ "add_concepts": [{ "role": "${SECRET}`, "not_json"],
    ["an array", [{ start_over: true, SECRET }], "not_an_object"],
    ["null", "null", "not_an_object"],
    ["a string", JSON.stringify(SECRET), "not_an_object"],
    ["an unknown field", { start_over: true, [SECRET]: [] }, "unknown_field"],
    ["a field of the search's own edit", { operations: [{ op: SECRET }] }, "unknown_field"],
    ["a word for true", { start_over: SECRET }, "start_over_not_a_boolean"],
    ["a number for true", { start_over: 1 }, "start_over_not_a_boolean"],
    ["a list for true", { start_over: [SECRET] }, "start_over_not_a_boolean"],
  ])("%s", (_, answer, detail) => {
    expect(detailOf(answer)).toBe(detail);
  });

  it.each(LISTS)("%s that is no list", (field) => {
    for (const value of [SECRET, { [SECRET]: SECRET }, 5, true]) expect(detailOf({ [field]: value })).toBe(`${field}_not_a_list`);
  });

  it.each(withObjects)("%s with an entry of another shape", (field) => {
    const { [Object.keys(sound(field))[0]]: _, ...less } = sound(field);
    for (const entry of [SECRET, null, [SECRET], less, { ...sound(field), [SECRET]: SECRET }, { ...less, [SECRET]: SECRET }]) expect(detailOf({ [field]: [entry] })).toBe(`${field}_entry`);
    // Values are judged later, by the rules of the search.
    expect(detailOf({ [field]: [sound(field)] })).toBe("accepted");
  });

  it.each(LIMITS)("%s with two entries", (field, _, value, other) => {
    expect(detailOf({ [field]: [value, other] })).toBe(`${field}_more_than_one`);
  });

  it("a list with a sound and an unsound entry", () => {
    expect(detailOf({ unsupported: [{ kind: "other", words: "x" }, { kind: "other" }] })).toBe("unsupported_entry");
  });

  it("an answer of more than 40,000 characters", () => {
    const long = (length: number) => JSON.stringify({ remove_concepts: ["x".repeat(length - 24)] });
    expect(long(40_000)).toHaveLength(40_000);
    expect([detailOf(long(40_000)), detailOf(long(40_001))]).toEqual(["accepted", "too_long"]);
  });
});
