import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AGE_RULES, LIBRARY_SEARCH_LIMITS, LOCAL_LIMIT_KINDS, OPEN_LIMIT_KINDS, SOFT_SIGNS, STUDY_DESIGNS, TERM_RELATIONS, termKey } from "@/lib/librarySearch";

/**
 * The database function is the authority and repeats the contract's bounds and
 * vocabularies. This reads the newest migration that defines it.
 */
const folder = "supabase/migrations";
const file = readdirSync(folder)
  .filter((name) => name.endsWith(".sql") && /^CREATE (OR REPLACE )?FUNCTION public\.search_library_structured\(/m.test(readFileSync(`${folder}/${name}`, "utf8")))
  .sort()
  .at(-1);
const sql = readFileSync(`${folder}/${file}`, "utf8");

const constants = new Map(Array.from(sql.matchAll(/^ {2}c_(\w+)\s+constant int := (\d+);/gm), ([, name, value]) => [name, Number(value)]));
const quoted = (text: string) => Array.from(text.matchAll(/'([a-z_]+)'/g), ([, word]) => word);
const between = (start: string, end: string) => {
  const from = sql.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return sql.slice(from + start.length, sql.indexOf(end, from + start.length));
};

describe("the search function and the TypeScript contract", () => {
  it("use the same bounds", () => {
    const names: Record<string, string> = { maxAlternativesTotal: "max_alternatives_total", minYear: "min_year", maxYear: "max_year" };
    const snake = (key: string) => names[key] ?? key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    // These bound the proposal and the conversation, which the database never sees.
    const local = ["maxEditBytes", "maxOperations", "maxNotApplied", "maxQuestions", "maxWordsLength"];
    const shared = Object.entries(LIBRARY_SEARCH_LIMITS).filter(([key]) => !local.includes(key));
    expect(local.map((key) => LIBRARY_SEARCH_LIMITS[key as keyof typeof LIBRARY_SEARCH_LIMITS])).toEqual([16_384, 12, 6, 3, 200]);
    expect(shared.length).toBeGreaterThan(12);
    for (const [key, value] of shared) expect([key, constants.get(snake(key))]).toEqual([key, value]);
  });

  it("use the same kinds, designs, age rules and term relations", () => {
    const known = between("LEFT JOIN (VALUES", ") AS k(kind, fields)");
    expect(Array.from(known.matchAll(/\('([a-z_]+)', ARRAY/g), ([, kind]) => kind).sort()).toEqual([...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS].filter((kind) => kind !== "selection").sort());
    const designs = between("WITH designs(design, matches, compatible, mention) AS (VALUES", "), asked AS");
    expect(Array.from(designs.matchAll(/^ {6}\('([a-z_]+)',/gm), ([, design]) => design).sort()).toEqual([...STUDY_DESIGNS].sort());
    expect(quoted(between("'{indexed_age,rule}' NOT IN (", ")")).sort()).toEqual([...AGE_RULES].sort());
    expect(quoted(between("v_age_classes := CASE", "END;")).sort()).toEqual([...AGE_RULES].sort());
    expect(between("a.v -> 'relation' NOT IN (", ")").match(/[a-z]+/g)?.sort()).toEqual([...TERM_RELATIONS].sort());
  });

  it("exchange the same signs between the parts of a term", () => {
    expect(`-\\p{White_Space}${between("c_soft constant text := '[-' || c_blank || '", "]';").replace(/''/g, "'")}`).toBe(SOFT_SIGNS);
    // The database writes the blanks out. Its own class of them also holds four control characters, which no term can hold.
    const blank = new RegExp(`[${between("c_blank constant text := '", "';")}]`, "u");
    const differ = Array.from({ length: 0x10000 }, (_, code) => code).filter((code) => blank.test(String.fromCharCode(code)) !== /\p{White_Space}/u.test(String.fromCharCode(code)));
    expect(differ).toEqual([0x1c, 0x1d, 0x1e, 0x1f]);
  });

  it("replace the same signs in a term", () => {
    const signs = (name: string) => Array.from(between(`  ${name} constant text := '`, "';\n").replace(/''/g, "'"));
    const [from, to] = [signs("c_from"), signs("c_to  ")];
    expect(from).toHaveLength(7);
    expect(to).toHaveLength(7);
    const key = (sign: string) => termKey({ text: `one${sign}two`, match: "words", relation: "literal" });
    expect(from.map(key)).toEqual(to.map(key));
  });
});
