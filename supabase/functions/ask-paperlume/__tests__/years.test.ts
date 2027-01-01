// @vitest-environment node
/**
 * Which years of publication a message asks for (`years.ts`), seen from outside: the right
 * years are searched at once, and every other first or last year is shown to the user first.
 * Each word that the reader knows has a case of its own.
 */
import { describe, expect, it } from "vitest";
import { createSearch } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";

type Ends = readonly [from: number | null, to: number | null];
const TOPIC = { role: "require", terms: [{ text: "sleep", match: "words", relation: "literal" }] };
const judge = (message: string, [from, to]: Ends, thisYear = 2027) => judgeAnswer(message, createSearch(), JSON.stringify({ add_concepts: [TOPIC], set_years: [{ from, to }] }), thisYear);
const isSearched = (message: string, ends: Ends, thisYear?: number) => judge(message, ends, thisYear).kind === "change";
/** What a search without any years does not do of a message. */
const missing = (message: string) => {
  const judgement = judgeAnswer(message, createSearch(), JSON.stringify({ add_concepts: [TOPIC] }), 2027);
  return "missing" in judgement ? judgement.missing : [];
};

const isSame = (one: Ends, other: Ends) => one[0] === other[0] && one[1] === other[1];
/** Other years for one or both ends. */
function others([from, to]: Ends): Ends[] {
  const near = (year: number | null) => (year === null ? [2012, 2020, 2022] : [null, year - 1, year + 1]);
  const all: readonly Ends[] = [...near(from).map((other): Ends => [other, to]), ...near(to).map((other): Ends => [from, other]), [from ?? to, to ?? from], [2003, 2005]];
  return all.filter((ends) => !isSame(ends, [from, to]) && (ends[0] !== null || ends[1] !== null) && (ends[0] === null || ends[1] === null || ends[0] <= ends[1]));
}
const expectOnly = (message: string, right: readonly Ends[]) => {
  for (const ends of right) expect([message, ends, isSearched(message, ends)]).toEqual([message, ends, true]);
  for (const ends of right.flatMap(others).filter((ends) => !right.some((one) => isSame(one, ends)))) expect([message, ends, isSearched(message, ends)]).toEqual([message, ends, false]);
};

const words = (text: string) => text.split(", ");

describe("the years of a message", () => {

  it("begin behind a year", () => {
    for (const word of words("after, newer than, later than, more recent than, post, nach, despu\u00e9s de, despues de, apr\u00e8s, apres, \u05d0\u05d7\u05e8\u05d9")) expectOnly(`sleep, ${word} 2015`, [[2016, null]]);
  });
  it("end before a year", () => {
    for (const word of words("before, prior to, older than, earlier than, further back than, pre, vor, antes de, avant, \u05dc\u05e4\u05e0\u05d9")) expectOnly(`sleep, ${word} 2015`, [[null, 2014]]);
  });
  it("begin with a year", () => {
    for (const word of words("since, in or after, on and after, during or after, starting, starting in, starting from, starting with, beginning, beginning in, start in, start at, starts in, begin in, begins with, the start is, the start should have been, the start year should be, change the start year to, the start date must be, set the start to, back to, back until, as of, as from, seit, ab, desde, depuis, \u05de\u05d0\u05d6")) expectOnly(`sleep, ${word} 2015`, [[2015, null]]);
    for (const word of words("onward, onwards, forward, forwards, and later, or later, or newer, and after, and up, or up, and onwards, and beyond, or more recent, and more recent")) expectOnly(`sleep, 2015 ${word}`, [[2015, null]]);
    for (const word of words("lower limit, the lower limit is, a lower limit of, lower bound, lower end, bottom limit, first year, the first year should be, earliest year")) expectOnly(`sleep, ${word} 2015`, [[2015, null]]);
    for (const word of words("as the first year, is the earliest year, as my lower limit, should be the lower bound, the first year, to be the lower limit, must be the first year")) expectOnly(`sleep, with 2015 ${word}`, [[2015, null]]);
    for (const text of ["sleep, 2015+", "sleep, from 2015 on", "from 2015 on, sleep", "sleep, since 2015 onwards", "sleep since the year 2015", "sleep since the beginning of 2015", "sleep since the start of the year 2015", "sleep from the beginning of 2015 onwards"]) expectOnly(text, [[2015, null]]);
  });
  it("end with a year", () => {
    for (const word of words("until, in or before, on and before, till, up to, through, ending, ending in, end in, ends at, ends with, the end is, the end year should be, change the end to, set the end to, bis, hasta, jusqu'en, \u05e2\u05d3")) expectOnly(`sleep, ${word} 2015`, [[null, 2015]]);
    for (const word of words("stop at, stops in, stopping at, cap at, capped at, cap it at, cap this at, cap that at, cap them at, cap the years at, cap the range at, cap the search at, upper limit, the upper limit is, an upper limit of, upper bound, upper end, top limit, last year, the last year is, final year, the latest year should be")) expectOnly(`sleep, ${word} 2015`, [[null, 2015]]);
    for (const word of words("as the last year, is the final year, as my upper limit, should be the upper bound, the latest year, to be the upper limit, must be the last year")) expectOnly(`sleep, with 2015 ${word}`, [[null, 2015]]);
    for (const word of words("and older, or older, or earlier, and earlier, or before, and before")) expectOnly(`sleep, 2015 ${word}`, [[null, 2015]]);
    for (const word of words("up to and including, until and including, up until, until the end of, up to the end of, through the end of, published by the end of")) expectOnly(`sleep, ${word} 2015`, [[null, 2015]]);
    // Nobody says whether 2015 is one of them.
    for (const word of words("published by, appeared by, out by")) expect([word, isSearched(`sleep, ${word} 2015`, [null, 2015]), isSearched(`sleep, ${word} 2015`, [2015, null]), isSearched(`sleep, ${word} 2015`, [null, 2013])]).toEqual([word, true, false, false]);
  });
  it("lie between two", () => {
    for (const link of ["-", "\u2013", " - ", "/", " to ", " until ", " till ", " through ", " thru ", " up to ", " bis ", " hasta ", " jusqu'en ", " \u00e0 ", " a ", " \u05e2\u05d3 ", " up to and including ", " to the end of ", " until the end of ", " up until "]) expectOnly(`sleep, 2015${link}2018`, [[2015, 2018]]);
    for (const text of ["from 2015 up to and including 2018", "since 2015 until the end of 2018", "from the beginning of 2015 to the end of 2018", "between the start of 2015 and the end of 2018"]) expectOnly(`sleep ${text}`, [[2015, 2018]]);
    for (const opener of words("from, between, during, in, von, zwischen, de, entre, since, starting, as of")) expectOnly(`sleep ${opener} 2015 to 2018`, [[2015, 2018]]);
    for (const text of ["sleep between 2015 and 2018", "sleep zwischen 2015 und 2018", "sleep entre 2015 y 2018", "sleep entre 2015 et 2018", "sleep, 2015-18", "sleep, 2015/18"]) expectOnly(text, [[2015, 2018]]);
    // Up to twelve it could be a month.
    expect(isSearched("sleep, 2010-12", [2010, 2012])).toBe(false);
  });
  it("go on until today", () => {
    for (const end of words("now, today, date, present, present day, this year, the present")) expectOnly(`sleep, 2015 to ${end}`, [[2015, null], [2015, 2027]]);
    for (const text of ["from 2015 right up to today", "2015 all the way to now", "2015-now", "2015 \u2013 present", "papers on insomnia 2015-today"]) expectOnly(`sleep, ${text}`, [[2015, null], [2015, 2027]]);
  });
  it("are a list", () => {
    for (const text of ["2015 and 2016", "2015 or 2016", "2016 and 2015", "papers from 2015, and 2016"]) expectOnly(`sleep, ${text}`, [[2015, 2016]]);
    for (const text of ["1970s and 1980s papers", "papers from 1980s and 1970s"]) expectOnly(`sleep, ${text}`, [[1970, 1989]]);
    for (const text of ["2015, 2016 and 2017", "papers from 2015, 2016, and 2017", "2015, 2016, 2017 or 2018"]) expectOnly(`sleep, ${text}`, [[2015, text.endsWith("2018") ? 2018 : 2017]]);
    // One limit cannot have the first and the last of them and leave out the years between.
    for (const ends of [[2015, 2018], [2015, 2015], [2018, null]] as const) expect([ends, isSearched("sleep, 2015 and 2018", ends)]).toEqual([ends, false]);
  });
  it("are one year, or may be", () => {
    for (const text of ["papers in 2015 on sleep", "sleep papers of 2015", "sleep, published 2015", "sleep, published in 2015", "sleep, only 2015", "sleep, only in 2015", "sleep, 2015 only", "sleep, 2015 papers", "sleep: articles during 2015", "sleep: what came out in 2015", "whatever has come out in 2015 on sleep"]) expectOnly(text, [[2015, 2015]]);
    // Papers of a design need the design as well. What is missing tells of which years it is.
    const isOfTheYear = (message: string, ends: Ends) => !(judge(message, ends) as { missing?: readonly string[] }).missing?.some((words) => words.includes("2015"));
    for (const word of words("paper, papers, article, articles, study, studies, publication, publications, trial, trials, RCT, RCTs, review, reviews, literature, published, dated")) {
      const message = `sleep, ${word} in 2015`;
      expect([message, isOfTheYear(message, [2015, 2015]), isOfTheYear(message, [2015, null]), isOfTheYear(message, [2014, 2015])]).toEqual([message, true, false, false]);
    }
    // "From 2015" can be that year, or since then.
    expectOnly("sleep papers from 2015", [[2015, 2015], [2015, null]]);
  });
  it("are a decade", () => {
    for (const [text, ends] of [["since the 2010s", [2010, null]], ["before the 1990s", [null, 1989]], ["after the 1990s", [2000, null]], ["until the 1990s", [null, 1999]], ["papers from the 1990s", [1990, 1999]], ["from the 1990s to the 2000s", [1990, 2009]]] as const) {
      expect([text, isSearched(`sleep, ${text}`, ends)]).toEqual([text, true]);
      for (const other of others(ends)) expect([text, other, isSearched(`sleep, ${text}`, other)]).toEqual([text, other, false]);
    }
  });
  it("are counted from this one", () => {
    const counts = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    counts.forEach((count, n) => {
      for (const text of [`sleep, last ${count} years`, `sleep in the past ${n + 1} years`]) {
        // Five years back from 2027 is 2022, and with 2027 the fifth of them is 2023. Later than this year, nothing was published.
        for (const from of [2026 - n, 2027 - n]) expect([text, isSearched(text, [from, null]), isSearched(text, [from, 2027])]).toEqual([text, true, true]);
        for (const ends of [[2025 - n, null], [2028 - n, null], [null, 2026 - n], [2026 - n, 2026]] as const) expect([text, ends, isSearched(text, ends)]).toEqual([text, ends, false]);
      }
    });
    expect([isSearched("sleep, the last decade", [2017, null]), isSearched("sleep, past two decades", [2007, null]), isSearched("sleep, last 5 yrs", [2022, null]), isSearched("sleep, the last decade", [2007, null]), isSearched("sleep, last 5 yrs", [2017, null])]).toEqual([true, true, true, false, false]);
    // "Last year" is the one before this, and "the last year" can have begun in it.
    expectOnly("papers from last year on sleep", [[2026, 2026]]);
    expectOnly("this year's papers on sleep", [[2027, 2027], [2027, null]]);
    for (const text of ["sleep, papers of the last year", "sleep in the past year"]) expect([text, ...[[2026, null], [2027, null], [2026, 2027], [2025, null], [null, 2026]].map(([from, to]) => isSearched(text, [from, to]))]).toEqual([text, true, true, true, false, false]);
    // In another year, they are others.
    expect([isSearched("sleep, last five years", [2022, null], 2030), isSearched("sleep, last five years", [2025, null], 2030)]).toEqual([false, true]);
    for (const text of ["papers older than 10 years on sleep", "papers more than ten years old on sleep", "papers over 10 years ago on sleep", "papers that are older than 10 years on sleep", "sleep, everything older than 10 yrs", "sleep, anything that is more than 10 years old"]) expect([text, isSearched(text, [null, 2017]), isSearched(text, [null, 2016]), isSearched(text, [2017, null]), isSearched(text, [null, 2018])]).toEqual([text, true, true, false, false]);
  });

  it("are the other ones when they are left out", () => {
    for (const [text, right] of [
      ["nothing before 2015", [2015, null]], ["no papers after 2015", [null, 2015]], ["exclude anything older than 2015", [2015, null]], ["without papers since 2015", [null, 2014]], ["drop papers until 2015", [2016, null]], ["not before 2015", [2015, null]], ["no older than 2015", [2015, null]], ["not after 2015", [null, 2015]],
    ] as const) expectOnly(`sleep, ${text}`, [right]);
    // Twelve years back from 2027 is 2015, and a paper of that year may be twelve years old or eleven.
    for (const text of ["exclude papers that are older than 12 years", "nothing that is more than 12 years old", "exclude anything older than 12 years", "no papers older than 12 years"]) {
      for (const from of [2015, 2016]) expect([text, isSearched(`sleep, ${text}`, [from, null])]).toEqual([text, true]);
      for (const ends of [[2014, null], [2017, null], [null, 2015], [null, 2014]] as const) expect([text, ends, isSearched(`sleep, ${text}`, ends)]).toEqual([text, ends, false]);
    }
    // No limit can leave out years in the middle.
    for (const ends of [[2015, 2018], [null, 2014], [2019, null]] as const) expect([ends, judge("sleep, no papers from 2015 to 2018", ends)]).toEqual([ends, expect.objectContaining({ kind: "refused", missing: ["no papers from 2015 to 2018"] })]);
  });
  it("are not asked for when they are given up", () => {
    for (const text of ["not only since 2015", "not limited to 2015 to 2018", "do not exclude papers before 2015"]) expect([text, judge(`sleep, ${text}`, [2015, null]).kind]).toEqual([text, "refused"]);
  });

  it("are less than a date, which the user has to see", () => {
    for (const date of words("january, jan, february, feb, march, mar, april, apr, may, june, jun, july, jul, august, aug, september, sep, sept, october, oct, november, nov, december, dec, early, mid, late, spring, summer, autumn, fall, winter, q1, q4, 1 march, 1st march, 2nd march, 3rd march, 4th march, march 1st, the middle of, the end of")) {
      const message = `sleep since ${date} 2015`;
      expect([message, judge(message, [2015, null])]).toEqual([message, expect.objectContaining({ kind: "refused", reason: "direction_unclear", missing: [message.slice(6)] })]);
    }
    for (const [text, ends] of [["since 03/2015", [2015, null]], ["before March 2015", [null, 2014]], ["before March 2015", [null, 2015]], ["after mid 2015", [2015, null]], ["after mid 2015", [2016, null]], ["from March 2015 to May 2018", [2015, 2018]], ["2015 to June 2018", [2015, 2018]], ["March 2015 - 2018", [2015, 2018]], ["until May 2015", [null, 2015]]] as const) {
      expect([text, judge(`sleep, ${text}`, ends)]).toEqual([text, expect.objectContaining({ kind: "refused", missing: [text] })]);
    }
  });
});

describe("a number that is no year of publication", () => {
  it("counts something", () => {
    for (const unit of "% mg kg mcg \u00b5g \u03bcg g ml l mm iu kcal unit units step steps hour hours day days week weeks month months patient patients participant participants people person persons subject subjects individual individuals men women adult adults children case cases control controls sample samples birth births".split(" ")) {
      for (const text of [`sleep from 2000 ${unit}`, `sleep after 2000 ${unit}`, `sleep before 2000${unit === "%" ? "" : " "}${unit}`]) {
        for (const ends of [[2000, null], [2001, null], [null, 1999]] as const) expect([text, ends, isSearched(text, ends)]).toEqual([text, ends, false]);
        // "Adults" may be missing, and no year is.
        expect([text, missing(text).filter((words) => words.includes("2000"))]).toEqual([text, []]);
      }
    }
    expect([isSearched("sleep from 2000", [2000, null]), missing("sleep from 2000")]).toEqual([true, ["from 2000"]]);
  });
  it("is the year of something else", () => {
    for (const event of "born, diagnosed, treated, enrolled, enroled, recruited, followed, admitted, hospitalised, hospitalized, operated, collected, conducted, performed, diagnosed with cancer, data, cohort, cohorts".split(", ")) {
      const message = `sleep in people ${event} since 2015`;
      expect([message, isSearched(message, [2015, null])]).toEqual([message, false]);
    }
    // The years of a paper that reports a trial can be meant as well, and those of cohort studies are.
    for (const message of ["sleep trials conducted since 2015", "cohort studies on sleep since 2015"]) expect([message, judge(message, [2015, null])]).toEqual([message, expect.objectContaining(message.startsWith("cohort") ? { missing: ["cohort studies"] } : { missing: ["trials"] })]);
  });
  it("is a range behind a topic, but not behind a name in capitals", () => {
    for (const text of ["sleep 2015 to 2018", "insomnia and sleep 2015-2018", "sleep apnea 2015\u20132018", "insomnia, sleep 2015-18"]) expectOnly(text, [[2015, 2018]]);
    for (const text of ["sleep in NHANES 2015 to 2018", "sleep in NHANES 2015-18", "sleep, KNHANES 2015 and 2016"]) for (const ends of [[2015, 2018], [2015, 2016], [2015, null]] as const) expect([text, ends, isSearched(text, ends)]).toEqual([text, ends, false]);
  });
  it("is part of a name", () => {
    for (const [message, ends] of [["the 2015 sleep guidelines", [2015, 2015]], ["sleep in NHANES 2005-2010", [2005, 2010]], ["sleep, NHANES 2005-10 data", [2005, 2010]], ["sleep in the COVID 2019 era", [2019, 2019]], ["sleep, H1N1 2009", [2009, null]]] as const) expect([message, isSearched(message, ends)]).toEqual([message, false]);
  });
  it("is a part of a life, and not of the literature", () => {
    for (const text of ["sleep in the last 2 years of life", "sleep in the last year of life", "sleep over the past decade of care"]) expect([text, isSearched(text, [2025, null]), isSearched(text, [2026, null]), isSearched(text, [2017, null])]).toEqual([text, false, false, false]);
    for (const what of words("research, evidence, literature, publications, papers")) expect([what, isSearched(`sleep, the last five years of ${what}`, [2022, null]), isSearched(`sleep, the last five years of ${what}`, [2012, null])]).toEqual([what, true, false]);
  });
  it("stands alone, and the user decides", () => {
    for (const message of ["sleep 2015", "sleep, 2015", "sleep in 2015", "sleep and 2015"]) expect([message, isSearched(message, [2015, 2015]), isSearched(message, [2015, null])]).toEqual([message, false, false]);
  });
  it("is too early or too late for one", () => {
    for (const message of ["sleep since 1400", "sleep since 2150", "sleep since 20155"]) expect([message, isSearched(message, [1500, null])]).toEqual([message, false]);
    expect([isSearched("sleep since 1500", [1500, null]), isSearched("sleep until 2099", [null, 2099])]).toEqual([true, true]);
  });
});
