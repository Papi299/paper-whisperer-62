import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AGE_INDEXING, AGE_RULE_FINDS, AGE_RULES, DESIGN_EVIDENCE, DESIGN_LIMIT_FINDS, LABEL_MINUS, LABEL_PLUS, LIBRARY_SEARCH_LIMITS, LOCAL_LIMIT_KINDS, NOT_COMPARABLE, OPEN_LIMIT_KINDS, STUDY_DESIGNS, TERM_RELATIONS, TERM_SIGNS, termKey } from "@/lib/librarySearch";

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
    // The classes of papers that a limit finds, which the function counts from 1.
    const classes = (numbers: string, names: readonly string[]) => numbers.split(",").map((number) => names[Number(number) - 1]);
    const ages = Array.from(between("v_age_classes := CASE", "END;").matchAll(/'([a-z_]+)' THEN '\{([\d,]+)\}'/g), ([, rule, numbers]) => [rule, classes(numbers, AGE_INDEXING)]);
    expect(Object.fromEntries(ages)).toEqual(AGE_RULE_FINDS);
    const found = Array.from(between("v_design_classes := CASE", "END;").matchAll(/WHEN (true|false) THEN '\{([\d,]+)\}'/g), ([, unconfirmed, numbers]) => [unconfirmed, classes(numbers, DESIGN_EVIDENCE)]);
    expect(Object.fromEntries(found)).toEqual({ false: DESIGN_LIMIT_FINDS[0], true: DESIGN_LIMIT_FINDS[1] });
  });
});

/** A text constant of the function. The migration puts some of them together from others, which are read in turn. */
const constant = (name: string): string => together(new RegExp(`^ {2}c_${name}\\s+constant text := ([^;]*);`, "m").exec(sql)?.[1] ?? "");
const together = (expression: string) =>
  Array.from(expression.matchAll(/'((?:[^']|'')*)'|\bc_(\w+)/g), ([, literal, name]) => (name ? constant(name) : literal.replace(/''/g, "'"))).join("");
const key = (text: string) => termKey({ text, match: "words", relation: "literal" });

/** What the database accepts in a text for each sign of a term, and the single signs that this could be. */
const formsOfSigns = () => {
  const pairs = between("c_forms   constant jsonb := jsonb_build_object(", ");\n").matchAll(/('(?:[^']|'')+'), ((?:(?: \|\| )?(?:'(?:[^']|'')*'|c_\w+))+)/g);
  return new Map(Array.from(pairs, ([, sign, form]) => [together(sign), new RegExp(`^(?:${together(form)})$`)]));
};
const SINGLE = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((sign) => !/[\s\d\p{L}\ud800-\udfff]/u.test(sign));

describe("the signs in a term", () => {
  it("are the same on both sides", () => {
    const { from, to, times, ...kinds } = TERM_SIGNS;
    expect([constant("from"), constant("to")]).toEqual([from, to]);
    expect(Array.from(to)).toHaveLength(Array.from(from).length);
    for (const [name, value] of Object.entries(kinds)) expect([name, constant(name)]).toEqual([name, value]);
    expect(constant("refused")).toBe(NOT_COMPARABLE.source);
    // Which of them may be exchanged between two words, and that whatever compares also counts at a number.
    expect(constant("soft")).toBe(`[-${constant("blank")}${kinds.dash}${kinds.slash}${kinds.quote}${kinds.unseen}]`);
    expect(constant("counted")).toBe(kinds.compare + kinds.plus + kinds.percent + times + kinds.money);
    // The database writes the blanks out. Its own class of them also holds four control characters, which no term can hold.
    const blank = new RegExp(`[${constant("blank")}]`, "u");
    const differ = Array.from({ length: 0x10000 }, (_, code) => code).filter((code) => blank.test(String.fromCharCode(code)) !== /\p{White_Space}/u.test(String.fromCharCode(code)));
    expect(differ).toEqual([0x1c, 0x1d, 0x1e, 0x1f]);
  });

  it("are read alike in each of the forms that the database accepts for them in a text", () => {
    const forms = formsOfSigns();
    expect(Array.from(forms.keys()).join("")).toBe(".,:/-'()+%=~®°*$¢£¥₩<>≤≥≠→±⊟⊞⊖⊝⊕×");
    const spelled = ["->", "-->", "–>", "!=", "+/-", "+/−", "⁺/⁻", "-/-", "−/−", "+/+", ">=", "≥", "> or =", ">/=", "<=", "< OR =", "</=", "''", "′′"];
    let compared = 0;
    // The last four stand for something only behind a name, or between two numbers with blanks.
    for (const [sign, form] of [...forms].slice(0, -4)) {
      for (const other of [...SINGLE, ...spelled].filter((text) => form.test(text))) {
        expect([other, key(`dose 2${other}5`)]).toEqual([other, key(`dose 2${sign}5`)]);
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(100);
    for (const dash of SINGLE.filter((sign) => forms.get("⊖")?.test(sign))) expect([dash, key(`CD45RA${dash} cells`)]).toEqual([dash, key("CD45RA- cells")]);
    for (const dash of SINGLE.filter((sign) => forms.get("⊝")?.test(sign) && sign !== "⊖")) expect([dash, key(`ER${dash} cells`)]).toEqual([dash, key("ER- cells")]);
    for (const plus of SINGLE.filter((sign) => forms.get("⊕")?.test(sign))) expect([plus, key(`CD45RA${plus} cells`)]).toEqual([plus, key("CD45RA+ cells")]);
    for (const plus of SINGLE.filter((sign) => forms.get("⊕")?.test(sign))) expect([plus, key(`ER${plus} cells`)]).toEqual([plus, key("ER+ cells")]);
  });

  it("are given to the same names in a term", () => {
    const CLASSES: Record<string, string> = { alnum: "\\p{L}\\p{Nd}", alpha: "\\p{L}", upper: "\\p{Lu}", digit: "\\p{Nd}", space: "\\p{White_Space}" };
    const pattern = (name: string) => new RegExp(constant(name).replace(/\[:(\w+):\]/g, (_, kind) => CLASSES[kind]), "gu");
    const [minus, plus] = [pattern("label_minus"), pattern("label_plus")];
    // A name with its sign, what follows it, and the next name with or without a sign: "ER- rather than PR-positive".
    const next = ["", "PR", "PR+", "PR-", "PR -", "(PR)-positive", "PD-L1+", "B-cell", "pre-", "(N)-", "(N)", "positive", "5", "\u0663", "K+-ATPase", "++-ATPase", "PR, HCV- and C virus-infected"];
    let signed = 0;
    for (const name of ["ER", "Hb", "T", "Rh(D)", "(ER)", "5-HT", "HER2", "\u05d0\u05d9"]) {
      for (const sign of ["-", "+", "(-)", " (+)", " -", " +", "^-", "^+", "--", "++", "-)"]) {
        for (const between of ["", " ", ",", ", ", "/", " / ", "(", "-", " (", " and ", ", and ", " AND/OR ", " or ", " nor ", " to ", " vs. ", " versus ", " as well as ", " but not ", " rather than ", " & ", " in "]) {
          for (const other of next) {
            const text = name + sign + between + other;
            const here = text.replace(LABEL_MINUS, "$1\u229d").replace(LABEL_PLUS, "$1$2\u2295");
            expect([text, text.replace(minus, "$1\u229d").replace(plus, "$1$2\u2295")]).toEqual([text, here]);
            if (here !== text) signed += 1;
          }
        }
      }
    }
    expect(signed).toBeGreaterThan(10_000);
  });

  it("are looked for in all of their forms by every list that has one of them", () => {
    // Where one list lacked the ring, "20˚-25 °C" held "-25 °C". Left out are the constants that read a term, where each sign has its
    // first form, those that only decide faster what the full pattern decides as well, those for headings, and those made of others.
    const elsewhere = /^(from|to|refused|numbered|named|status|before_sign|label_\w+|dotted|surely_\w+|\w+_headings)$/;
    const names = Array.from(sql.matchAll(/^ {2}c_(\w+)\s+constant text := (?!replace)/gm), ([, name]) => name).filter((name) => !elsewhere.test(name));
    expect(names.length).toBeGreaterThan(30);
    const lists = new Set(names.flatMap((name) => Array.from(constant(name).matchAll(/\[(?!:\w+:\])\^?((?:\\.|\[:\w+:\]|[^\]\\])*)\]/g), ([, list]) => list.replace(/\[:\w+:\]/g, ""))));
    expect(lists.size).toBeGreaterThan(40);
    const families = [...formsOfSigns()].slice(0, -4).map(([sign, form]) => ({ sign, all: SINGLE.filter((other) => form.test(other)) }));
    const lacking = new Set<string>();
    for (const list of lists) {
      const holds = new RegExp(`[${list}]`, "u");
      for (const { sign, all } of families) {
        const missing = all.filter((other) => !holds.test(other));
        if (missing.length > 0 && missing.length < all.length) lacking.add(`${sign} without ${missing.length > 1 ? `${missing.length} others` : missing[0]}`);
      }
    }
    // "5 ≈ 8" is no range. And of two dashes in a row, the second is a minus unless both are hyphens. So these are told from the other dashes.
    expect([...lacking].sort()).toEqual(["- without 26 others", "- without 3 others", "~ without ≈"]);
  });
});
