// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  MAX_EXISTING_PROJECT_SUGGESTIONS,
  MAX_EXISTING_TAG_SUGGESTIONS,
  MAX_NEW_PROJECT_NAME_LENGTH,
  MAX_NEW_PROJECT_SUGGESTIONS,
  MAX_NEW_TAG_SUGGESTIONS,
  MAX_PROVIDER_ARRAY_ITEMS,
  MAX_REASON_LENGTH,
  type OwnedProject,
  type OwnedTag,
  type TaxonomyRefMap,
} from "../contract.ts";
import { parseSuggestionsResponse } from "../parse.ts";
import { fixtureUuid } from "./fixtures/academicLibrary.ts";

/**
 * AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A — how many suggestions one
 * generation may return, at the pure module boundary.
 *
 * This is OUTPUT capacity: a different number from the taxonomy capacity pinned
 * in `capacity.test.ts`, which is how many Projects and Tags one request may
 * compare against. The approved maxima are 5 existing Projects, 15 existing
 * Tags, 3 new Projects and 5 new Tags, 28 in all, up from 3/5/2/3. They are
 * maxima, not counts: an empty or short list is a valid answer.
 *
 * Every expected count below is a literal number on purpose. Derived from the
 * constants, these tests would pass at any cap. Written out, they fail at the
 * former 3/5/2/3, which is the negative control the change was qualified with.
 * The handler-level half (one request, one unit, the refund paths at the larger
 * size) is in `handler.test.ts`.
 */

const project = (n: number): OwnedProject => ({
  id: fixtureUuid(0x0c1, n),
  name: `Project ${String(n).padStart(2, "0")}`,
  description: null,
});
const tag = (n: number): OwnedTag => ({
  id: fixtureUuid(0x0c2, n),
  name: `tag ${String(n).padStart(2, "0")}`,
});

/** 26 Projects and 26 Tags: one more of each than the per-array ceiling allows. */
function refMap(): TaxonomyRefMap {
  return {
    projects: new Map(Array.from({ length: 26 }, (_, i) => [`P${i + 1}`, project(i + 1)])),
    tags: new Map(Array.from({ length: 26 }, (_, i) => [`T${i + 1}`, tag(i + 1)])),
  };
}

const EMPTY = { existingProjects: [], existingTags: [], newProjects: [], newTags: [] };

const existingProjectItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ ref: `P${i + 1}`, reason: `Project reason ${i + 1}.` }));
const existingTagItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ ref: `T${i + 1}`, reason: `Tag reason ${i + 1}.` }));
const newProjectItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    name: `Proposed project ${i + 1}`,
    description: null,
    reason: `New project reason ${i + 1}.`,
  }));
const newTagItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    name: `proposed tag ${i + 1}`,
    reason: `New tag reason ${i + 1}.`,
  }));

function parse(payload: unknown, map: TaxonomyRefMap = refMap()) {
  return parseSuggestionsResponse(JSON.stringify(payload), map);
}

function expectValid(result: ReturnType<typeof parse>) {
  if (!result.ok) throw new Error(`expected valid, got ${result.reason}/${result.detail}`);
  return result.suggestions;
}

function expectRefused(result: ReturnType<typeof parse>, detail: string) {
  expect(result).toEqual({ ok: false, reason: "parse", detail });
}

type Suggestions = ReturnType<typeof expectValid>;
type Category = keyof Suggestions;

const counts = (s: Suggestions) => ({
  existingProjects: s.existingProjects.length,
  existingTags: s.existingTags.length,
  newProjects: s.newProjects.length,
  newTags: s.newTags.length,
});

/** What each category's kept entries must be, in provider order. */
const keptIdentity: Record<Category, (s: Suggestions) => string[]> = {
  existingProjects: (s) => s.existingProjects.map((p) => p.id),
  existingTags: (s) => s.existingTags.map((t) => t.id),
  newProjects: (s) => s.newProjects.map((p) => p.name),
  newTags: (s) => s.newTags.map((t) => t.name),
};
const sentIdentity: Record<Category, (count: number) => string[]> = {
  existingProjects: (count) => Array.from({ length: count }, (_, i) => project(i + 1).id),
  existingTags: (count) => Array.from({ length: count }, (_, i) => tag(i + 1).id),
  newProjects: (count) => Array.from({ length: count }, (_, i) => `Proposed project ${i + 1}`),
  newTags: (count) => Array.from({ length: count }, (_, i) => `proposed tag ${i + 1}`),
};

const CATEGORIES: ReadonlyArray<{
  key: Category;
  cap: number;
  former: number;
  items: (count: number) => unknown[];
}> = [
  { key: "existingProjects", cap: 5, former: 3, items: existingProjectItems },
  { key: "existingTags", cap: 15, former: 5, items: existingTagItems },
  { key: "newProjects", cap: 3, former: 2, items: newProjectItems },
  { key: "newTags", cap: 5, former: 3, items: newTagItems },
];

describe("the approved output caps, pinned", () => {
  it("allows at most 5 existing Projects, 15 existing Tags, 3 new Projects and 5 new Tags", () => {
    expect({
      MAX_EXISTING_PROJECT_SUGGESTIONS,
      MAX_EXISTING_TAG_SUGGESTIONS,
      MAX_NEW_PROJECT_SUGGESTIONS,
      MAX_NEW_TAG_SUGGESTIONS,
    }).toEqual({
      MAX_EXISTING_PROJECT_SUGGESTIONS: 5,
      MAX_EXISTING_TAG_SUGGESTIONS: 15,
      MAX_NEW_PROJECT_SUGGESTIONS: 3,
      MAX_NEW_TAG_SUGGESTIONS: 5,
    });
  });

  it("allows 28 suggestions in all, up from 13", () => {
    expect(
      MAX_EXISTING_PROJECT_SUGGESTIONS +
        MAX_EXISTING_TAG_SUGGESTIONS +
        MAX_NEW_PROJECT_SUGGESTIONS +
        MAX_NEW_TAG_SUGGESTIONS,
    ).toBe(28);
  });

  it("keeps the separate per-array ceiling at 25, above every category cap", () => {
    expect(MAX_PROVIDER_ARRAY_ITEMS).toBe(25);
    for (const cap of [
      MAX_EXISTING_PROJECT_SUGGESTIONS,
      MAX_EXISTING_TAG_SUGGESTIONS,
      MAX_NEW_PROJECT_SUGGESTIONS,
      MAX_NEW_TAG_SUGGESTIONS,
    ]) {
      expect(cap).toBeLessThan(MAX_PROVIDER_ARRAY_ITEMS);
    }
  });
});

describe("each category's boundaries, through the real parser", () => {
  // 0, either side of the former cap, either side of the new cap, and the
  // per-array ceiling. Each category is filled alone, so a count can only be
  // decided by that category's own cap.
  const rows = CATEGORIES.flatMap(({ key, cap, former, items }) =>
    [...new Set([0, former - 1, former, former + 1, cap - 1, cap, cap + 1, 25])]
      .sort((a, b) => a - b)
      .map((count) => [key, count, Math.min(count, cap), items] as const),
  );

  it.each(rows)("%s: %i returned, the first %i kept", (key, count, kept, items) => {
    const suggestions = expectValid(parse({ ...EMPTY, [key]: items(count) }));
    expect(keptIdentity[key](suggestions)).toEqual(sentIdentity[key](count).slice(0, kept));
    expect(counts(suggestions)).toEqual({ ...counts(expectValid(parse(EMPTY))), [key]: kept });
  });

  it.each(CATEGORIES.map(({ key, items }) => [key, items] as const))(
    "%s: 26 items pass the per-array ceiling of 25, and the whole answer is refused",
    (key, items) => {
      expectRefused(parse({ ...EMPTY, [key]: items(26) }), `${key}_over_ceiling`);
    },
  );
});

describe("the server keeps the model's order and does not re-rank", () => {
  it("keeps the first 15 Tags in exactly the order the answer gave them", () => {
    // Relevance order is a model instruction. The parser verifies identity and
    // bounds, not relevance: it keeps the answer's order and cuts at the cap.
    const order = [20, 3, 11, 1, 25, 7, 14, 2, 19, 9, 16, 5, 22, 13, 8, 4, 17, 6, 24, 10];
    const suggestions = expectValid(
      parse({ ...EMPTY, existingTags: order.map((n) => ({ ref: `T${n}`, reason: `Tag ${n}.` })) }),
    );
    expect(suggestions.existingTags.map((t) => t.id)).toEqual(order.slice(0, 15).map((n) => tag(n).id));
  });

  it("keeps the first 5 Projects in the answer's order", () => {
    const order = [9, 2, 17, 4, 12, 1, 6];
    const suggestions = expectValid(
      parse({ ...EMPTY, existingProjects: order.map((n) => ({ ref: `P${n}`, reason: `Project ${n}.` })) }),
    );
    expect(suggestions.existingProjects.map((p) => p.id)).toEqual(
      order.slice(0, 5).map((n) => project(n).id),
    );
  });
});

describe("every item is validated before the cap truncates", () => {
  it("refuses an unknown Tag ref in position 16, the first one past the 15-Tag cap", () => {
    const items = [...existingTagItems(15), { ref: "T99", reason: "Invented." }];
    expectRefused(parse({ ...EMPTY, existingTags: items }), "existing_item_unknown_ref");
  });

  it("refuses a database id in place of a Tag ref in position 25", () => {
    const items = [...existingTagItems(24), { ref: tag(3).id, reason: "An id, not a ref." }];
    expectRefused(parse({ ...EMPTY, existingTags: items }), "existing_item_bad_ref_syntax");
  });

  it("refuses a malformed Project ref in position 6, the first one past the 5-Project cap", () => {
    const items = [...existingProjectItems(5), { ref: "project-6", reason: "Not a ref." }];
    expectRefused(parse({ ...EMPTY, existingProjects: items }), "existing_item_bad_ref_syntax");
  });

  it("refuses an extra field such as a score on Tag 20, past the cap", () => {
    const items = [...existingTagItems(19), { ref: "T20", reason: "Fits.", score: 0.91 }];
    expectRefused(parse({ ...EMPTY, existingTags: items }), "existing_item_unknown_key");
  });

  it("refuses an over-length name on new Project 4, the first one past the 3-Project cap", () => {
    const items = [
      ...newProjectItems(3),
      { name: "x".repeat(MAX_NEW_PROJECT_NAME_LENGTH + 1), description: null, reason: "Too long." },
    ];
    expectRefused(parse({ ...EMPTY, newProjects: items }), "new_project_bad_name");
  });

  it("refuses an over-length reason on new Tag 5, the last one inside the cap", () => {
    const items = [...newTagItems(4), { name: "proposed tag 5", reason: "r".repeat(MAX_REASON_LENGTH + 1) }];
    expectRefused(parse({ ...EMPTY, newTags: items }), "new_tag_bad_reason");
  });

  it("refuses an over-length reason on new Tag 6, the first one past the 5-Tag cap", () => {
    const items = [...newTagItems(5), { name: "proposed tag 6", reason: "r".repeat(MAX_REASON_LENGTH + 1) }];
    expectRefused(parse({ ...EMPTY, newTags: items }), "new_tag_bad_reason");
  });
});

describe("a repeated entry never takes a slot", () => {
  it("keeps 15 distinct Tags when the answer repeats ten of them, each with its first reason", () => {
    const items: Array<{ ref: string; reason: string }> = [];
    for (let n = 1; n <= 15; n += 1) {
      items.push({ ref: `T${n}`, reason: `First ${n}.` });
      if (n <= 10) items.push({ ref: `T${n}`, reason: `Again ${n}.` });
    }
    expect(items).toHaveLength(25);
    const suggestions = expectValid(parse({ ...EMPTY, existingTags: items }));
    expect(suggestions.existingTags).toEqual(
      Array.from({ length: 15 }, (_, i) => ({ id: tag(i + 1).id, name: tag(i + 1).name, reason: `First ${i + 1}.` })),
    );
  });

  it("keeps 5 distinct Projects when the answer repeats four of them", () => {
    const refs = ["P1", "P1", "P2", "P2", "P3", "P3", "P4", "P4", "P5"];
    const suggestions = expectValid(
      parse({ ...EMPTY, existingProjects: refs.map((ref) => ({ ref, reason: "Fits." })) }),
    );
    expect(suggestions.existingProjects.map((p) => p.id)).toEqual([1, 2, 3, 4, 5].map((n) => project(n).id));
  });

  it("keeps 5 distinct new Tags when names repeat after trimming and case folding", () => {
    const names = ["Alpha", " alpha ", "Beta", "BETA", "Gamma", "gamma ", "Delta", "Epsilon", "Zeta"];
    const suggestions = expectValid(
      parse({ ...EMPTY, newTags: names.map((name) => ({ name, reason: "New." })) }),
    );
    expect(suggestions.newTags.map((t) => t.name)).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
  });

  it("keeps 3 distinct new Projects when names repeat", () => {
    const names = ["Sleep", "sleep", "Recovery", " RECOVERY ", "Load management", "Taper"];
    const suggestions = expectValid(
      parse({ ...EMPTY, newProjects: names.map((name) => ({ name, description: null, reason: "New." })) }),
    );
    expect(suggestions.newProjects.map((p) => p.name)).toEqual(["Sleep", "Recovery", "Load management"]);
  });
});

describe("collision promotion stays inside the new caps", () => {
  it("promotes a unique 'new' Tag collision into the 15th existing-Tag slot", () => {
    const suggestions = expectValid(
      parse({
        ...EMPTY,
        existingTags: existingTagItems(14),
        newTags: [{ name: " TAG 15 ", reason: "Already in the library." }, ...newTagItems(5)],
      }),
    );
    expect(suggestions.existingTags.map((t) => t.id)).toEqual(
      Array.from({ length: 15 }, (_, i) => tag(i + 1).id),
    );
    expect(suggestions.existingTags[14]).toEqual({
      id: tag(15).id,
      name: "tag 15",
      reason: "Already in the library.",
    });
    expect(suggestions.newTags.map((t) => t.name)).toEqual(sentIdentity.newTags(5));
  });

  it("drops a promotion once all 15 existing-Tag slots are taken, and never returns it as new", () => {
    const suggestions = expectValid(
      parse({
        ...EMPTY,
        existingTags: existingTagItems(15),
        newTags: [{ name: "tag 16", reason: "Would be a 16th." }],
      }),
    );
    expect(suggestions.existingTags.map((t) => t.id)).toEqual(
      Array.from({ length: 15 }, (_, i) => tag(i + 1).id),
    );
    expect(suggestions.newTags).toEqual([]);
  });

  it("never returns the same Tag id twice when a 'new' name repeats a suggested Tag", () => {
    const suggestions = expectValid(
      parse({
        ...EMPTY,
        existingTags: existingTagItems(12),
        newTags: [{ name: "Tag 07", reason: "Same Tag again." }],
      }),
    );
    const ids = suggestions.existingTags.map((t) => t.id);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    expect(suggestions.newTags).toEqual([]);
  });

  it("promotes into the 5th existing-Project slot and drops a promotion past it", () => {
    const suggestions = expectValid(
      parse({
        ...EMPTY,
        existingProjects: existingProjectItems(4),
        newProjects: [
          { name: "project 05", description: null, reason: "Fifth." },
          { name: "PROJECT 06", description: null, reason: "Would be a sixth." },
        ],
      }),
    );
    expect(suggestions.existingProjects.map((p) => p.id)).toEqual([1, 2, 3, 4, 5].map((n) => project(n).id));
    expect(suggestions.newProjects).toEqual([]);
  });

  it("still drops an ambiguous collision, with free slots on both sides", () => {
    const map: TaxonomyRefMap = {
      projects: new Map(),
      tags: new Map([
        ["T1", { id: fixtureUuid(0x0c3, 1), name: "Dup" }],
        ["T2", { id: fixtureUuid(0x0c3, 2), name: " dup " }],
      ]),
    };
    const suggestions = expectValid(parse({ ...EMPTY, newTags: [{ name: "DUP", reason: "Which one?" }] }, map));
    expect(suggestions.existingTags).toEqual([]);
    expect(suggestions.newTags).toEqual([]);
  });
});

describe("no category ever exceeds its cap", () => {
  it("returns 5, 15, 3 and 5 from an answer at the per-array ceiling in every category", () => {
    const suggestions = expectValid(
      parse({
        existingProjects: existingProjectItems(25),
        existingTags: existingTagItems(25),
        newProjects: newProjectItems(25),
        newTags: newTagItems(25),
      }),
    );
    expect(counts(suggestions)).toEqual({ existingProjects: 5, existingTags: 15, newProjects: 3, newTags: 5 });
  });

  it("returns all 28 entries of an answer that is exactly at every maximum, in order", () => {
    const suggestions = expectValid(
      parse({
        existingProjects: existingProjectItems(5),
        existingTags: existingTagItems(15),
        newProjects: newProjectItems(3),
        newTags: newTagItems(5),
      }),
    );
    expect(Object.keys(suggestions)).toEqual(["existingProjects", "existingTags", "newProjects", "newTags"]);
    for (const { key } of CATEGORIES) {
      expect(keptIdentity[key](suggestions)).toEqual(sentIdentity[key](counts(suggestions)[key]));
    }
    expect(counts(suggestions)).toEqual({ existingProjects: 5, existingTags: 15, newProjects: 3, newTags: 5 });
  });

  it("keeps min(returned, cap) in every category, across every mix of boundary counts", () => {
    const sizes = [0, 1, 3, 5, 6, 15, 16, 25];
    const caps = { existingProjects: 5, existingTags: 15, newProjects: 3, newTags: 5 };
    let checked = 0;
    for (const a of sizes) {
      for (const b of sizes) {
        for (const c of sizes) {
          for (const d of sizes) {
            const suggestions = expectValid(
              parse({
                existingProjects: existingProjectItems(a),
                existingTags: existingTagItems(b),
                newProjects: newProjectItems(c),
                newTags: newTagItems(d),
              }),
            );
            expect(counts(suggestions)).toEqual({
              existingProjects: Math.min(a, caps.existingProjects),
              existingTags: Math.min(b, caps.existingTags),
              newProjects: Math.min(c, caps.newProjects),
              newTags: Math.min(d, caps.newTags),
            });
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(sizes.length ** 4);
  });
});
