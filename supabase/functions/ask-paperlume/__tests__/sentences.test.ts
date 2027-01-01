// @vitest-environment node
/**
 * Ordinary sentences, put together from one or two requests and what people say around them
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C2). Whoever builds a sentence knows what it means.
 * So each proposal is right or wrong by construction: the right one is run, and one that
 * differs from it in a single place is not.
 *
 * The sentences are always the same ones. Left aside is what the service does not compare (a
 * topic that is missing), and what people would read in two ways themselves: "exclude
 * statins and papers on pain", or "only reviews" beside "trials are fine".
 */
import { describe, expect, it } from "vitest";
import type { StudyDesign } from "../../_shared/librarySearch/contract.ts";
import { applySearchEdit, createSearch, type SearchState } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";
import { readProposal } from "../proposal.ts";
import { words, type Row } from "./support.ts";

type Ends = readonly [from: number | null, to: number | null];
/** What a search has beside asthma. */
interface Search {
  readonly years: Ends;
  readonly designs: readonly StudyDesign[];
  readonly things: Readonly<Record<string, "require" | "exclude">>;
}
/** One request: its words, and the years or the thing it speaks of. */
interface Part {
  readonly words: string;
  readonly years?: { readonly from?: number | null; readonly to?: number | null };
  readonly thing?: string;
  readonly side?: "out" | "in" | "may";
  /** Behind something that is left out, it could be the next thing of a list. */
  readonly isLoose?: boolean;
}

const DESIGNS: Readonly<Record<string, StudyDesign>> = { reviews: "review", "case reports": "case_report", RCTs: "randomized_controlled_trial", "systematic reviews": "systematic_review", "cohort studies": "observational_study" };
const TOPICS = ["semaglutide", "sleep apnea", "surgery", "children", "vaping", "statins", "pain", "ER+", "yoga"];
const WAYS: readonly (readonly [words: string, side: "out" | "in" | "may", isLoose?: true])[] = [
  ...["exclude A", "no A", "leave out A", "without A", "I want you to exclude A", "I'd like you to leave out A", "please exclude A", "don't show me A", "A should stay out"].map((way) => [way, "out"] as const),
  ["A should be excluded", "out", true],
  ...["only A", "just A", "I want A", "show me A"].map((way) => [way, "in"] as const),
  ["papers on A", "in", true],
  ["A only", "in", true],
  ...["A are fine", "A are fine too", "A can stay", "do not exclude A", "A are ok", "A are also welcome", "A are fine, no need to leave them out"].map((way) => [way, "may"] as const),
];
const FIRST_YEAR = ["since Y", "nothing before Y", "not before Y", "start in Y", "start in Y instead", "the lower limit is Y", "make Y the first year", "from Y onwards"];
const LAST_YEAR = ["until Y", "nothing after Y", "no later than Y", "stop at Y", "end in Y instead", "cap it at Y", "upper limit of Y", "Y as the last year"];
const BOTH_YEARS = ["Y to Z", "from Y to Z", "between Y and Z", "Y-Z only", "Y to Z instead", "Y-Z instead", "from Y to Z instead", "the years Y to Z"];
/** Only where there are years. */
const OPEN = [
  ...["drop the upper limit", "no end date", "the end year does not matter", "don't cap the end"].map((way) => [way, { to: null }] as const),
  ...["drop the lower bound", "no start date", "the start year does not matter"].map((way) => [way, { from: null }] as const),
  ...["forget the years", "no year limit", "remove the year limit"].map((way) => [way, { from: null, to: null }] as const),
];
/** What stays as it is, where there is such a limit. */
const SAME = ["keep the A", "same A", "don't change the A", "leave the A as they are", "the A should stay"];
const BEFORE = ["", "", "", "ok ", "no wait, ", "no, ", "hi, ", "sorry, ", "no thanks, ", "I think ", "please ", "actually ", "hold on, "];
const AFTER =
  "||| please|, thanks|, thank you very much| for my thesis| for the study| for our project|, right?|, no?| here| if possible| because there are too many| since I have those| as they are useless|, sorry| actually| at the moment| this time|, ok?| pls| though|, I think| from the list|, that's all|, cheers".split("|");
const LINKS = [". ", "; ", " and ", ", ", ", and ", " but "];

const OLD: readonly Search[] = [
  { years: [null, null], designs: [], things: {} },
  { years: [2005, 2018], designs: [], things: {} },
  { years: [null, null], designs: [], things: { yoga: "exclude" } },
  { years: [null, null], designs: ["randomized_controlled_trial"], things: {} },
  { years: [2005, 2018], designs: ["randomized_controlled_trial", "systematic_review"], things: {} },
];

const concept = (role: "require" | "exclude", text: string) => ({ role, terms: words(text) });
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** What a model would answer to lead from one search to the other. */
function answerFor(state: SearchState, old: Search, next: Search): Row {
  const changed = [...new Set([...Object.keys(old.things), ...Object.keys(next.things)])].filter((thing) => old.things[thing] !== next.things[thing]);
  const gone = state.plan.concepts.filter(({ alternatives }) => changed.includes(alternatives[0].text)).map(({ ref }) => ref);
  const added = changed.flatMap((thing) => (next.things[thing] ? [concept(next.things[thing], thing)] : []));
  const [isOpen, hasNoDesign] = [next.years.every((year) => year === null), next.designs.length === 0];
  const lifted = [...(!same(old.years, next.years) && isOpen ? ["years"] : []), ...(!same(old.designs, next.designs) && hasNoDesign ? ["study_design"] : [])];
  return {
    ...(added.length > 0 && { add_concepts: added }),
    ...(gone.length > 0 && { remove_concepts: gone }),
    ...(!same(old.years, next.years) && !isOpen && { set_years: [{ from: next.years[0], to: next.years[1] }] }),
    ...(!same(old.designs, next.designs) && !hasNoDesign && { set_study_design: [{ designs: next.designs, include_unconfirmed: false }] }),
    ...(lifted.length > 0 && { remove_limits: lifted }),
  };
}
function apply(state: SearchState, answer: Row): SearchState {
  if (Object.keys(answer).length === 0) return state;
  const read = readProposal(JSON.stringify(answer), state);
  if (!read.ok) throw new Error(JSON.stringify([answer, read]));
  const outcome = applySearchEdit(state, read.edit);
  if (outcome.status !== "applied") throw new Error(JSON.stringify([answer, outcome]));
  return outcome.state;
}

/** The search that these requests ask for. */
function meant(old: Search, parts: readonly Part[]): Search {
  const [from, to] = (["from", "to"] as const).map((end, n) => parts.reduce<number | null>((year, { years }) => (years?.[end] === undefined ? year : years[end]), old.years[n]));
  const things = { ...old.things };
  const wanted: StudyDesign[] = [];
  let designs = [...old.designs];
  for (const { thing, side } of parts) {
    if (thing === undefined) continue;
    const isDesign = thing in DESIGNS;
    if (side === "out") things[thing] = "exclude";
    else if (side === "may") {
      if (things[thing] === "exclude") delete things[thing];
      if (isDesign && designs.length > 0 && !designs.includes(DESIGNS[thing])) designs = [...designs, DESIGNS[thing]];
    } else if (isDesign) wanted.push(DESIGNS[thing]);
    else things[thing] = "require";
  }
  return { years: [from, to], designs: wanted.length > 0 ? wanted : designs, things };
}
/** The same with one mistake. */
function mistakes(old: Search, right: Search, parts: readonly Part[]): readonly Search[] {
  const [from, to] = right.years;
  const years = ([[to, from], [null, to], [from, null], [null, null], [from && from + 1, to], [from, to && to - 1], old.years] as const).filter(([first, last]) => first === null || last === null || first <= last).map((ends) => ({ ...right, years: ends }));
  const without = (thing: string) => Object.fromEntries(Object.entries(right.things).filter(([name]) => name !== thing));
  const things = parts.flatMap(({ words, thing, side }): readonly Search[] => {
    if (thing === undefined) return [];
    const design = DESIGNS[thing] as StudyDesign | undefined;
    const withSide = (role: "require" | "exclude") => ({ ...right, things: { ...right.things, [thing]: role } });
    // "I want RCTs" does not say that no systematic reviews may stay. "Only RCTs" does.
    const isThere = design !== undefined && old.designs.includes(design) && !/only|just/.test(words);
    if (side === "in") return design === undefined ? [withSide("exclude")] : [...(isThere ? [] : [{ ...right, designs: old.designs }]), { ...withSide("exclude"), designs: old.designs }];
    if (side === "may") return [withSide("exclude"), withSide("require"), ...(design === undefined ? [] : [{ ...right, designs: [design] }, { ...right, designs: old.designs }])];
    // A limit to trials leaves out the reviews by itself.
    const isNeedless = design !== undefined && right.designs.length > 0 && !right.designs.includes(design);
    return [withSide("require"), ...(isNeedless ? [] : [{ ...right, things: without(thing) }])];
  });
  const more: Search = { ...right, things: { ...right.things, adults: "exclude" } };
  // What was there goes by the way.
  const gone = Object.keys(old.things).filter((thing) => !parts.some((part) => part.thing === thing)).map((thing) => ({ ...right, things: without(thing) }));
  return [...years, ...things, more, ...gone, { ...right, designs: [] }].filter((wrong) => !same(wrong, right) && !same(wrong, old));
}

/** Numbers that look random and are the same in every run (mulberry32). */
function numbers(seed: number): () => number {
  let now = seed >>> 0;
  return () => {
    now = (now + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(now ^ (now >>> 15), now | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function sentenceFrom(old: Search, random: () => number): { readonly message: string; readonly parts: readonly Part[] } | null {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const part = (): Part => {
    if (random() < 0.45) {
      if (old.years[0] !== null && random() < 0.2) return { words: pick(SAME).replace("A", pick(["years", "dates"])), years: {} };
      if (old.designs.length > 0 && random() < 0.3) return { words: pick(SAME).replace("A", pick(["study designs", "limits"])), years: {} };
      if (old.years[0] !== null && random() < 0.3) {
        const [way, years] = pick(OPEN);
        return { words: way, years };
      }
      const year = 2006 + Math.floor(random() * 11);
      const end = random();
      if (end < 0.4) return { words: pick(FIRST_YEAR).replace("Y", String(year)), years: { from: year } };
      if (end < 0.8) return { words: pick(LAST_YEAR).replace("Y", String(year)), years: { to: year } };
      const to = year + 1 + (year % 5);
      return { words: pick(BOTH_YEARS).replace("Y", String(year)).replace("Z", String(to)), years: { from: year, to } };
    }
    const thing = random() < 0.5 ? pick(TOPICS) : pick(Object.keys(DESIGNS));
    const [way, side, isLoose] = pick(WAYS);
    return { words: way.replace("A", thing), thing, side, isLoose };
  };
  const parts = random() < 0.35 ? [part()] : [part(), part()];
  const [one, two] = parts;
  if (two !== undefined) {
    if ((one.years && two.years) || (one.thing !== undefined && two.thing !== undefined && (one.thing.includes(two.thing) || two.thing.includes(one.thing)))) return null;
    // "Only pain" and "trials are fine" do not say whether the limit to trials goes.
    const isOfDesign = ({ thing = "" }: Part) => thing in DESIGNS;
    const [wanted, welcome] = (["in", "may"] as const).map((side) => parts.find((some) => some.side === side));
    if (wanted && welcome && isOfDesign(welcome)) return null;
  }
  // Without trials, a limit to trials finds nothing. "Reviews" may be the systematic ones too.
  const isLimitTo = (design: StudyDesign) => old.designs.includes(design) || (design === "review" && old.designs.includes("systematic_review"));
  if (parts.some(({ thing = "", side }) => side === "out" && thing in DESIGNS && isLimitTo(DESIGNS[thing]))) return null;
  // Whoever only permits ER+ still names it, and the signs are checked first (`signs.test.ts`).
  if (parts.some(({ thing, side }) => thing === "ER+" && side === "may")) return null;
  const isListed = two?.isLoose && (one.side === "out" || one.side === "may" || /^(?:no|not|nothing|drop|forget|remove|don't|do not) /.test(one.words));
  const link = pick(isListed ? LINKS.slice(0, 2) : LINKS);
  // "Until 2012 and statins should be excluded" can be one list, and so can "pain and statins are fine".
  const isOneList = link === " and " && / (?:should|are|can) /.test(two?.words ?? "");
  const message = pick(BEFORE) + parts.map((some) => some.words).join(isOneList ? ", and " : link) + pick(AFTER);
  return { message: message.trim(), parts };
}

describe("an ordinary sentence", () => {
  it.each(OLD.flatMap((old, n) => [1, 2, 3, 4].map((part) => [n + 1, part, old] as const)))("has the change run that it means, and no other (search %i, part %i)", (search, part, old) => {
    const state = apply(apply(createSearch(), { add_concepts: [concept("require", "asthma")] }), answerFor(createSearch(), { years: [null, null], designs: [], things: {} }, old));
    const random = numbers(search * 10 + part);
    const count = { right: 0, wrong: 0 };
    const held: unknown[] = [];
    const run: unknown[] = [];
    for (let n = 0; n < 40; n += 1) {
      const sentence = sentenceFrom(old, random);
      if (sentence === null) continue;
      const { message, parts } = sentence;
      const right = meant(old, parts);
      const judge = (next: Search) => {
        const answer = answerFor(state, old, next);
        return [message, answer, judgeAnswer(message, state, JSON.stringify(answer), 2027)] as const;
      };
      if (!same(right, old)) {
        count.right += 1;
        const judged = judge(right);
        if (judged[2].kind !== "change") held.push(judged);
      }
      for (const wrong of mistakes(old, right, parts)) {
        count.wrong += 1;
        const judged = judge(wrong);
        if (judged[2].kind === "change") run.push(judged);
      }
    }
    expect({ held, run }).toEqual({ held: [], run: [] });
    expect(count.right).toBeGreaterThan(15);
    expect(count.wrong).toBeGreaterThan(80);
  });
});
