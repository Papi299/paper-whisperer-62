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
    for (const end of words("now, today, date, present, present day, the present")) expectOnly(`sleep, 2015 to ${end}`, [[2015, null], [2015, 2027]]);
    for (const text of ["from 2015 right up to today", "2015 all the way to now", "2015-now", "2015 \u2013 present", "papers on insomnia 2015-today", "between 2015 and now", "between the start of 2015 and today"]) expectOnly(`sleep, ${text}`, [[2015, null], [2015, 2027]]);
  });
  it("begin with the start of a year and end with the end of one, and have a part of it the other way round", () => {
    for (const text of ["since the start of 2015", "from the start of 2015", "from the beginning of 2015"]) expectOnly(`sleep, ${text}`, [[2015, null]]);
    for (const text of ["until the end of 2015", "by the end of 2015", "published by the end of 2015", "through the end of 2015"]) expectOnly(`sleep, ${text}`, [[null, 2015]]);
    expectOnly("sleep from the start of 2015 to the end of 2018", [[2015, 2018]]);
    for (const [text, asked = text] of [
      ["until the start of 2015"], ["until the beginning of 2015"], ["up to the start of 2015"], ["before the start of 2015"], ["before the end of 2015"], ["after the start of 2015"], ["after the end of 2015"], ["since the end of 2015"], ["from the end of 2015"],
      ["at the start of 2015", "the start of 2015"], ["at the beginning of 2015", "the beginning of 2015"], ["at the end of 2015", "the end of 2015"], ["published by the start of 2015", "by the start of 2015"],
    ]) {
      expect([text, missing(`sleep, ${text}`)]).toEqual([text, [asked]]);
      for (const ends of [[2015, null], [2014, null], [2016, null], [null, 2015], [null, 2014], [2015, 2015], [2014, 2015], [2015, 2016]] as const) expect([text, ends, judge(`sleep, ${text}`, ends)]).toEqual([text, ends, expect.objectContaining({ kind: "refused", missing: [asked] })]);
    }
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
  it("are this year and the ones before it, as many as are asked for", () => {
    const counts = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    counts.forEach((count, n) => {
      for (const text of [`sleep, last ${count} years`, `sleep in the past ${n + 1} years`]) expectOnly(text, [[2027 - n, 2027]]);
    });
    for (const [text, from] of [["last 1 year", 2027], ["the past one year", 2027], ["last 5 yrs", 2023], ["last 99 years", 1929], ["the last five years, including this year", 2023], ["the last five years counting this year", 2023], ["the last five years including the current year", 2023], ["past two decades", 2008]] as const) expectOnly(`sleep, ${text}`, [[from, 2027]]);
    // In another year, they are others.
    expect([[2023, 2027], [2026, 2030], [2025, 2030], [2026, null]].map(([from, to]) => isSearched("sleep, last five years", [from, to], 2030))).toEqual([false, true, false, false]);
    // No limit has none of them, or begins behind its end.
    for (const ends of [[2027, 2027], [2026, 2027], [null, 2027]] as const) expect([ends, isSearched("sleep, last 0 years", ends)]).toEqual([ends, false]);
  });
  it("end with the one before this when they have to be complete", () => {
    for (const before of words("last, past, previous, preceding")) for (const complete of words("complete, completed, full, whole, complete calendar, completed calendar, full calendar, whole calendar")) {
      expect([before, complete, isSearched(`sleep, the ${before} five ${complete} years`, [2022, 2026]), isSearched(`sleep, the ${before} five ${complete} years`, [2023, 2027])]).toEqual([before, complete, true, false]);
    }
    for (const [text, from] of [["the previous five complete calendar years", 2022], ["last 5 completed years", 2022], ["the last 1 full year", 2026], ["the last complete year", 2026], ["previous ten full yrs", 2017]] as const) expectOnly(`sleep, ${text}`, [[from, 2026]]);
  });
  it("are last year or this one, which are read like a year in numbers", () => {
    expectOnly("papers from last year on sleep", [[2026, 2026]]);
    expectOnly("this year's papers on sleep", [[2027, 2027]]);
    for (const [text, right] of [
      ["since last year", [2026, null]], ["starting last year", [2026, null]], ["since the beginning of last year", [2026, null]], ["since this year", [2027, null]], ["from last year on", [2026, null]], ["after last year", [2027, null]],
      ["before last year", [null, 2025]], ["before this year", [null, 2026]], ["until last year", [null, 2026]], ["until the end of last year", [null, 2026]], ["ending last year", [null, 2026]], ["up to this year", [null, 2027]],
      ["2015 to last year", [2015, 2026]], ["2015 to this year", [2015, 2027]], ["from last year to this year", [2026, 2027]],
      ["from the beginning of last year", [2026, null]], ["last year or later", [2026, null]], ["published by the end of last year", [null, 2026]], ["last year or earlier", [null, 2026]], ["last year and before", [null, 2026]], ["this year or older", [null, 2027]],
      ["between 2015 and last year", [2015, 2026]], ["between 2015 and this year", [2015, 2027]], ["between 2015 and the end of last year", [2015, 2026]], ["between last year and this year", [2026, 2027]],
      ["this and last year", [2026, 2027]], ["last and this year", [2026, 2027]], ["this or last year", [2026, 2027]],
      ["this year and last", [2026, 2027]], ["this year or last year", [2026, 2027]], ["last year and this year", [2026, 2027]], ["last year or this", [2026, 2027]], ["nothing from this year and last", [null, 2025]],
    ] as const) expectOnly(`sleep, ${text}`, [right]);
    for (const text of ["from last year to now", "since last year until today", "from the beginning of last year to now", "between last year and now", "between last year and today"]) expectOnly(`sleep, ${text}`, [[2026, null], [2026, 2027]]);
    // But not with a month.
    expect(missing("sleep, this year and last month")).toEqual(["this year", "last month"]);
  });
  it("are older than a number of them, which leaves one year open", () => {
    for (const text of ["papers older than 10 years on sleep", "papers more than ten years old on sleep", "papers over 10 years ago on sleep", "papers that are older than 10 years on sleep", "sleep, everything older than 10 yrs", "sleep, anything that is more than 10 years old"]) expect([text, isSearched(text, [null, 2017]), isSearched(text, [null, 2016]), isSearched(text, [2017, null]), isSearched(text, [null, 2018])]).toEqual([text, true, true, false, false]);
  });

  it("are shown first when whole years cannot be exactly what is asked for", () => {
    for (const asked of [
      // A time that is measured to the day,
      "last 12 months", "past month", "previous 6 weeks", "preceding week", "last 90 days", "last 2 days", "last day", "past day", "last 1 day", "last one day", "last 24 hours", "last 24h", "past 48 hrs", "last hour", "preceding 60 months ending today", "12 months until now", "five years to last year", "five years before this year", "last five years up to today", "last five years, ending today", "last five years to date", "last five years to the present", "last five years to the day",
      // words that can mean other years as well,
      "last decade", "past decade", "past year", "previous year", "previous five years", "preceding 5 years", "last five calendar years", "previous calendar year", "past 2 full decades",
      // and a number that is not read.
      "last years", "last decades", "last few years", "last couple of years", "last several years", "last half a decade", "last 2.5 years", "last three to five years", "last two or three years", "last two and a half years", "last eleven years", "last twelve years", "last dozen years", "last fifteen years", "last twenty five years", "last 120 years", "last 5+ years",
    ]) {
      expect([asked, missing(`sleep, the ${asked}`)]).toEqual([asked, [asked]]);
      for (const ends of [[2022, 2026], [2022, 2027], [2023, 2027], [2026, 2026], [2026, 2027], [2027, 2027], [2026, null], [1908, 2027]] as const) expect([asked, ends, judge(`sleep, the ${asked}`, ends)]).toEqual([asked, ends, expect.objectContaining({ kind: "refused", missing: [asked] })]);
    }
    // "The last year" is not "last year", and both can be meant with a month.
    for (const [text, asked] of [["of the last year", "last year"], ["since October last year", "since October last year"], ["before March this year", "before March this year"], ["from late last year", "late last year"], ["until May last year", "until May last year"], ["2015 to June this year", "2015 to June this year"],
      ["since October of last year", "since October of last year"], ["from the summer of last year", "the summer of last year"], ["from the first half of this year", "the first half of this year"], ["from the first six months of last year", "the first six months of last year"], ["from the early part of last year", "the early part of last year"],
      ["from the end of last year", "the end of last year"], ["published at the end of last year", "the end of last year"], ["published at the start of last year", "the start of last year"], ["before the start of this year", "before the start of this year"], ["until the start of this year", "until the start of this year"]]) {
      for (const ends of [[2026, 2026], [2026, 2027], [2026, null], [null, 2026], [2015, 2027]] as const) expect([text, ends, judge(`sleep, papers ${text}`, ends)]).toEqual([text, ends, expect.objectContaining({ kind: "refused", missing: [asked] })]);
    }
  });
  it("are shown first when the words beside them make another time of them", () => {
    for (const [text, asked = text] of [
      ["older than the last five years"], ["before the last five years"], ["prior to the past 5 years"], ["from before the last decade", "before the last decade"], ["older than the last five complete years"], ["older than the past 12 months"], ["by last year"],
      ["all years before this year"], ["the years before last year"], ["the year before last year"], ["the year before last"], ["last year and the year before"], ["last year and the two years before"], ["the last 2 years and 6 months", "last 2 years and 6 months"], ["the last year and a half", "last year and a half"],
    ]) {
      expect([text, missing(`sleep, papers ${text}`)]).toEqual([text, [asked]]);
      for (const ends of [[2022, 2026], [2022, 2027], [2023, 2027], [2024, 2027], [2025, 2025], [2025, 2026], [2026, 2026], [2026, 2027], [2027, 2027], [2018, 2027], [2026, null], [null, 2017], [null, 2022], [null, 2025], [null, 2026]] as const) expect([text, ends, judge(`sleep, papers ${text}`, ends)]).toEqual([text, ends, expect.objectContaining({ kind: "refused", missing: [asked] })]);
    }
    // No range has the last five years, and this one not.
    for (const without of ["not counting", "excluding", "but not", "without"]) for (const ends of [[2022, 2026], [2023, 2026], [2023, 2027]] as const) expect([without, ends, isSearched(`sleep, the last five years, ${without} this year`, ends)]).toEqual([without, ends, false]);
    expect(missing("sleep, the last five years, not counting this year")).toEqual(["last five years", "not counting this year"]);
    // To leave out what is older asks for the years themselves.
    for (const text of ["nothing older than the last five years", "no papers older than the past 5 years", "exclude anything older than the last 5 years"]) expect([text, isSearched(`sleep, ${text}`, [2023, 2027]), isSearched(`sleep, ${text}`, [null, 2022]), isSearched(`sleep, ${text}`, [2022, 2027])]).toEqual([text, true, false, false]);
  });
  it("may come close when the message is told that they are no more than that", () => {
    const told = (asked: string, [from, to]: Ends, kind: string) => judgeAnswer(`sleep, the ${asked}`, createSearch(), JSON.stringify({ add_concepts: [TOPIC], set_years: [{ from, to }], unsupported: [{ kind, words: asked }] }), 2027);
    for (const asked of ["preceding 60 months ending today", "previous five years"]) {
      for (const ends of [[2022, 2026], [2022, 2027], [2023, 2027]] as const) expect([asked, ends, told(asked, ends, "date_precision")]).toEqual([asked, ends, expect.objectContaining({ kind: "unsupported", missing: [] })]);
      for (const ends of [[2021, 2027], [2022, null], [2024, 2027], [2022, 2025]] as const) expect([asked, ends, told(asked, ends, "date_precision").kind]).toEqual([asked, ends, "refused"]);
    }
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
    // Nothing comes behind this year, and something does behind last year.
    for (const [text, right] of [["nothing from the last five years", [[null, 2022]]], ["no papers of this year", [[null, 2026]]], ["exclude the past ten years", [[null, 2017]]], ["exclude the past decade", []], ["nothing from last year", []], ["without the last five completed years", []]] as const) {
      for (const ends of [[null, 2017], [null, 2021], [null, 2022], [null, 2025], [null, 2026], [2022, 2026], [2023, 2027], [2026, 2026], [2027, null]] as const) expect([text, ends, isSearched(`sleep, ${text}`, ends)]).toEqual([text, ends, right.some((one) => isSame(one, ends))]);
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
    for (const [text, ends] of [["since 03/2015", [2015, null]], ["before March 2015", [null, 2014]], ["before March 2015", [null, 2015]], ["after mid 2015", [2015, null]], ["after mid 2015", [2016, null]], ["from March 2015 to May 2018", [2015, 2018]], ["2015 to June 2018", [2015, 2018]], ["March 2015 - 2018", [2015, 2018]], ["until May 2015", [null, 2015]],
      ["since May of 2015", [2015, null]], ["from the first half of 2015", [2015, 2015]], ["from 2015 to May of 2018", [2015, null]], ["from 2015 to May of 2018", [2015, 2018]]] as const) {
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
    for (const text of ["sleep in the last 2 years of life", "sleep in the last year of life", "sleep over the past decade of care"]) expect([text, missing(text), ...[[2026, 2027], [2027, 2027], [2018, 2027]].map(([from, to]) => isSearched(text, [from, to]))]).toEqual([text, [], false, false, false]);
    for (const what of words("research, evidence, literature, publications, papers")) expect([what, isSearched(`sleep, the last five years of ${what}`, [2023, 2027]), isSearched(`sleep, the last five years of ${what}`, [2022, 2027])]).toEqual([what, true, false]);
    // The same of months, before a word that could be a topic.
    for (const text of ["sleep and past-month cannabis use", "sleep and last 30 days drinking", "sleep in the last 3 months of pregnancy"]) expect([text, missing(text)]).toEqual([text, []]);
    // And of a day or of hours, which a study can last, a person can be old, and a dose can be for.
    for (const text of ["sleep and past-day drinking", "sleep in the last 24 hours of life", "sleep in the last 24 hours before surgery", "sleep on the last day of the year", "sleep on the last day of treatment", "sleep by the last day of treatment", "the previous day's sleep", "sleep, one-day follow-up", "sleep with a follow-up of 1 day", "sleep at the age of 1 day", "sleep and caffeine twice a day", "sleep, 24-hour recordings", "sleep for 8 hours"]) {
      expect([text, missing(text), ...[[2026, 2027], [2027, 2027], [2027, null]].map(([from, to]) => isSearched(text, [from, to]))]).toEqual([text, [], false, false, false]);
    }
  });
  it("stands alone, and the user decides", () => {
    for (const message of ["sleep 2015", "sleep, 2015", "sleep in 2015", "sleep and 2015"]) expect([message, isSearched(message, [2015, 2015]), isSearched(message, [2015, null])]).toEqual([message, false, false]);
  });
  it("is too early or too late for one", () => {
    for (const message of ["sleep since 1400", "sleep since 2150", "sleep since 20155"]) expect([message, isSearched(message, [1500, null])]).toEqual([message, false]);
    expect([isSearched("sleep since 1500", [1500, null]), isSearched("sleep until 2099", [null, 2099])]).toEqual([true, true]);
  });
});
