// @vitest-environment node
/**
 * A limit is one range of years without a gap (PAPERLUME-AI-RESEARCH-ASSISTANT-001C5A).
 * Each message is judged with every range of a grid and with no years at all, and only the
 * listed one may run by itself. So no year comes along for which nobody asked, and no part of
 * a wish is lost. What the user gets to see of a proposal that waits, and what it costs, is
 * in `current-year.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { applySearchEdit, createSearch, type SearchState } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";
import { readProposal } from "../proposal.ts";
import { requires, words, type Row } from "./support.ts";

type Ends = readonly [from: number | null, to: number | null];
/** A message, the years of the search, the closest range that one limit can be, and what stays open. */
type Waits = [message: string, before: Ends | null, closest: Ends, missing: readonly string[]];
const THIS_YEAR = 2027;
/** No limit to the years. */
const ALL_YEARS: Ends = [null, null];
/** The years that most of the searches here have already. */
const OLD: Ends = [2010, 2020];
const SLEEP: Row = { add_concepts: [requires("sleep")] };
const without = (...texts: string[]): Row => ({ add_concepts: [requires("sleep"), { role: "exclude", terms: words(...texts) }] });
const show = ([from, to]: Ends) => `${from ?? "..."} to ${to ?? "..."}`;

/** A search after these answers, one step each. */
const search = (...answers: readonly Row[]) =>
  answers.reduce<SearchState>((state, answer) => {
    const read = readProposal(JSON.stringify(answer), state);
    const outcome = read.ok ? applySearchEdit(state, read.edit, { acceptUnsupported: true }) : null;
    if (outcome?.status !== "applied") throw new Error(JSON.stringify([answer, read, outcome]));
    return outcome.state;
  }, createSearch());
const limitedTo = ([from, to]: Ends): Row => ({ set_years: [{ from, to }] });
/** Sleep and these years. Without them, the message is the first one and has to bring the topic. */
const sleepIn = (before: Ends | null) => (before ? search(SLEEP, limitedTo(before)) : search());
const answerFor = (before: Ends | null, ends: Ends, topics = SLEEP): Row => ({ ...(before ? {} : topics), ...(ends[0] !== null || ends[1] !== null ? limitedTo(ends) : before ? { remove_limits: ["years"] } : {}) });
const judge = (message: string, before: Ends | null, ends: Ends, topics?: Row) => judgeAnswer(message, sleepIn(before), JSON.stringify(answerFor(before, ends, topics)), THIS_YEAR);

/** The ranges that run by themselves. An end can be open, each year of the message and of the limits, the one before it or behind it, and where the last five years begin and end. */
function running(message: string, before: Ends | null, others: Ends = ALL_YEARS, topics?: Row): string[] {
  const state = sleepIn(before);
  const named = [...(message.match(/\b20\d\d\b/g) ?? []).map(Number), ...(before ?? []), ...others].flatMap((year) => (year === null ? [] : [year - 1, year, year + 1]));
  const ends = [null, ...new Set([...named, THIS_YEAR - 5, THIS_YEAR - 4, THIS_YEAR - 1, THIS_YEAR])];
  const ranges = ends.flatMap((from) => ends.map((to): Ends => [from, to])).filter(([from, to]) => from === null || to === null || from <= to);
  return ranges.filter((range) => judgeAnswer(message, state, JSON.stringify(answerFor(before, range, topics)), THIS_YEAR).kind === "change").map(show);
}

describe("years that are added", () => {
  it.each<[message: string, before: Ends, right: Ends]>([
    // They follow on the ones that are there, or overlap them, on either side.
    ["also 2021 to 2027", OLD, [2010, 2027]],
    ["also 2019 to 2027", OLD, [2010, 2027]],
    ["also 2005 to 2009", OLD, [2005, 2020]],
    ["also 2005 to 2012", OLD, [2005, 2020]],
    ["2021 to 2027 as well", OLD, [2010, 2027]],
    ["2005 to 2009 too", OLD, [2005, 2020]],
    ["also 2015 to 2018", [2019, 2022], [2015, 2022]],
    ["also 2021", OLD, [2010, 2021]],
    ["2009 too", OLD, [2009, 2020]],
    ["also the last seven years", OLD, [2010, 2027]],
    ["include the last ten years", OLD, [2010, 2027]],
    ["also the last six completed years", OLD, [2010, 2026]],
    ["and 2021 to 2027", OLD, [2010, 2027]],
    ["additionally 2021 to 2027", OLD, [2010, 2027]],
    ["2021 to 2027 in addition", OLD, [2010, 2027]],
    ["+ 2021 to 2027", OLD, [2010, 2027]],
    ["not only 2010 to 2020 but also 2021 to 2027", OLD, [2010, 2027]],
    ["expand the search to the last ten years", OLD, [2010, 2027]],
    ["extend it from 2020 to 2024", OLD, [2010, 2024]],
    ["extend it to 2021 and 2022", OLD, [2010, 2022]],
    ["also, 2021 to 2027", OLD, [2010, 2027]],
    ["2021 to 2027, too", OLD, [2010, 2027]],
    ["2021, as well", OLD, [2010, 2021]],
    ["just add 2021 to 2027", OLD, [2010, 2027]],
    ["also earlier years, 2005 to 2009", OLD, [2005, 2020]],
    // A comma or a colon stands between the order and the years.
    ["add another period, 2021 to 2025", OLD, [2010, 2025]],
    ["add another period: 2018 to 2025", OLD, [2010, 2025]],
    ["Please add a second period, 2005 to 2009.", OLD, [2005, 2020]],
    ["add another period, 2012 to 2014", OLD, OLD],
    ["add another date range, the last ten years", OLD, [2010, 2027]],
    ["add three more years, 2021 to 2023", OLD, [2010, 2023]],
    ["include 2 more years: 2021-2022", OLD, [2010, 2022]],
    ["add three years, 2021 to 2023", OLD, [2010, 2023]],
    ["add an earlier period, 2005 to 2009", OLD, [2005, 2020]],
    ["add another period, since 2021", OLD, [2010, null]],
    ["add another period, 2005 to 2009", [2010, null], [2005, null]],
    // One has all of the other.
    ["also 2005 to 2025", OLD, [2005, 2025]],
    ["extend the years from 2005 to 2025", OLD, [2005, 2025]],
    ["also 2012 to 2014", OLD, OLD],
    // An open end stays open.
    ["also since 2021", OLD, [2010, null]],
    ["also since 2015", OLD, [2010, null]],
    ["also since 2005", OLD, [2005, null]],
    ["also after 2020", OLD, [2010, null]],
    ["also papers from the start of 2021", OLD, [2010, null]],
    ["also papers starting in 2021", OLD, [2010, null]],
    ["also papers starting in 2015", OLD, [2010, null]],
    ["also papers back to 2015", OLD, [2010, null]],
    ["and since 2021", OLD, [2010, null]],
    ["also before 2010", OLD, [null, 2020]],
    ["also before 2015", OLD, [null, 2020]],
    ["also 2005 to 2009", [2010, null], [2005, null]],
    ["also since 2005", [2010, null], [2005, null]],
    ["also 2011 to 2015", [null, 2010], [null, 2015]],
    ["also before 2022", [null, 2010], [null, 2021]],
    ["also since 2011", [null, 2010], ALL_YEARS],
    ["also before 2010", [2010, null], ALL_YEARS],
    // "Until" goes on from the first year that is there.
    ["also until 2027", OLD, [2010, 2027]],
    ["also papers ending in 2022", OLD, [2010, 2022]],
  ])("run as one range when no year lies between: %s", (message, before, right) => {
    expect([message, before, running(message, before, right)]).toEqual([message, before, [show(right)]]);
  });

  it.each<[message: string, before: Ends, right: Ends]>([
    ["only 2023 to 2027", OLD, [2023, 2027]],
    ["2023 to 2027 instead", OLD, [2023, 2027]],
    ["2023 to 2027", OLD, [2023, 2027]],
    ["only the last five years", OLD, [2023, 2027]],
    ["and only the last five years", OLD, [2023, 2027]],
    ["also, only the last five years", OLD, [2023, 2027]],
    ["also just 2023 to 2027", OLD, [2023, 2027]],
    ["and 2023 to 2027 only", OLD, [2023, 2027]],
    ["the last five years instead", OLD, [2023, 2027]],
    ["another period instead, 2023 to 2025", OLD, [2023, 2025]],
    ["add another period instead, 2023 to 2025", OLD, [2023, 2025]],
    ["add another period, 2023 to 2025 instead", OLD, [2023, 2025]],
    ["change the period, 2023 to 2025", OLD, [2023, 2025]],
    ["don't add another period, change it to 2023 to 2025", OLD, [2023, 2025]],
    ["add another period, change it to 2018 to 2025", OLD, [2018, 2025]],
    // No order for more years: a filter, a topic that becomes wider, and one that is refused, asked about or taken back.
    ["add a date filter, 2018 to 2025", OLD, [2018, 2025]],
    ["add a date range: 2018 to 2025", OLD, [2018, 2025]],
    ["broaden the topic, 2018 to 2025", OLD, [2018, 2025]],
    ["I want a wider range, 2018 to 2025", OLD, [2018, 2025]],
    ["I want a new date range, 2018 to 2025", OLD, [2018, 2025]],
    ["change the years to 2018-2025 and broaden the topic", OLD, [2018, 2025]],
    ["I don't want to add another period, use 2018 to 2025", OLD, [2018, 2025]],
    ["no need to add another period, use 2018 to 2025", OLD, [2018, 2025]],
    ["never add another period, use 2018 to 2025", OLD, [2018, 2025]],
    ["rather than add another period, use 2018 to 2025", OLD, [2018, 2025]],
    ["Why did you add another period? I want 2018 to 2025", OLD, [2018, 2025]],
    ["add another period, 2018 to 2025, instead of 2010 to 2020", OLD, [2018, 2025]],
    ["add another period, 2018 to 2025, replacing the old one", OLD, [2018, 2025]],
    ["add another period, 2018 to 2025, rather than 2010 to 2020", OLD, [2018, 2025]],
    ["add another period, 2018 to 2025, not 2010 to 2020", OLD, [2018, 2025]],
    ["add another period, 2018 to 2025, and remove the old one", OLD, [2018, 2025]],
    ["drop 2010-2020, add a new period: 2023 to 2025", OLD, [2023, 2025]],
    ["also use another period, 2018 to 2025", OLD, [2018, 2025]],
    ["also switch to another period, 2018 to 2025", OLD, [2018, 2025]],
    ["also change to another period, 2018 to 2025", OLD, [2018, 2025]],
    ["forget the old period, add a new period: 2018 to 2025", OLD, [2018, 2025]],
    ["reset the dates, add a new date range, 2018 to 2025", OLD, [2018, 2025]],
    ["clear the years, add a new date range, 2018 to 2025", OLD, [2018, 2025]],
    ["scrap the period, add a new period: 2018 to 2025", OLD, [2018, 2025]],
    ["and 2015 to 2018", OLD, [2015, 2018]],
    ["in addition 2015 to 2018", OLD, [2015, 2018]],
    ["only include papers since 2015", OLD, [2015, 2020]],
    ["just include 2015 to 2018", OLD, [2015, 2018]],
    ["also limit it to 2015 to 2018", OLD, [2015, 2018]],
    ["also make it 2015 to 2018", OLD, [2015, 2018]],
    ["also restrict the years to the last five years", OLD, [2023, 2027]],
    ["and change the years to 2023 to 2027", OLD, [2023, 2027]],
    ["and set the years to 2023-2027", OLD, [2023, 2027]],
    ["only papers since 2015, please add that", OLD, [2015, 2020]],
    ["and since 2018", OLD, [2018, 2020]],
    ["since 2023", OLD, [2023, null]],
    ["papers starting in 2023", OLD, [2023, null]],
    ["up to 2027", OLD, [2010, 2027]],
    ["go back to 2005", OLD, [2005, 2020]],
    ["also go back to 2005", OLD, [2005, 2020]],
    ["also stop at 2019", OLD, [2010, 2019]],
    ["extend the start from 2010 to 2005", OLD, [2005, 2020]],
    ["move the start from 2010 to 2005", OLD, [2005, 2020]],
    ["start from 2015 to 2018", OLD, [2015, 2018]],
    ["change the end from 2020 to 2024", OLD, [2010, 2024]],
    ["extend it to 2024", OLD, [2010, 2024]],
    ["extend it to include 2024", OLD, [2010, 2024]],
    ["extend it to the end of 2022", OLD, [2010, 2022]],
    ["extend the range to last year", OLD, [2010, 2026]],
  ])("are others when they take the place of the old ones, or those are extended: %s", (message, before, right) => {
    expect([message, before, running(message, before, right)]).toEqual([message, before, [show(right)]]);
  });

  it("go on until today with this year as the last one, or with none", () => {
    for (const message of ["also until today", "also papers up to now"]) expect([message, running(message, OLD)]).toEqual([message, [show([2010, null]), show([2010, 2027])]]);
  });

  it("are not changed by a word of the topic", () => {
    expect(running("also papers on climate change to 2024", OLD)).toEqual([]);
  });

  it.each<Waits>([
    // One year lies between, or more.
    ["also 2022 to 2027", OLD, [2010, 2027], ["2022 to 2027"]],
    ["also 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["also 2005 to 2008", OLD, [2005, 2020], ["2005 to 2008"]],
    ["also 2015 to 2018", [2020, 2022], [2015, 2022], ["2015 to 2018"]],
    ["also 2022", OLD, [2010, 2022], ["2022"]],
    ["2008 too", OLD, [2008, 2020], ["2008"]],
    ["also this year", OLD, [2010, 2027], ["this year"]],
    ["also last year", OLD, [2010, 2026], ["last year"]],
    ["last year's papers too please", OLD, [2010, 2026], ["last year"]],
    ["also last year and this year", OLD, [2010, 2027], ["last year and this year"]],
    ["also the last five completed years", OLD, [2010, 2026], ["last five completed years"]],
    ["also the last five years", OLD, [2010, 2027], ["last five years"]],
    ["the last five years as well", OLD, [2010, 2027], ["last five years"]],
    ["plus the last five years", OLD, [2010, 2027], ["last five years"]],
    ["as well as the last five years", OLD, [2010, 2027], ["last five years"]],
    ["and the last five years", OLD, [2010, 2027], ["last five years"]],
    ["in addition 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["2023 to 2027, in addition", OLD, [2010, 2027], ["2023 to 2027"]],
    ["furthermore 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["moreover, the last five years", OLD, [2010, 2027], ["last five years"]],
    ["on top of that, the last five years", OLD, [2010, 2027], ["last five years"]],
    ["& the last five years", OLD, [2010, 2027], ["last five years"]],
    ["not only 2010 to 2020 but also 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["expand the search to the last five years", OLD, [2010, 2027], ["last five years"]],
    ["extend it to cover 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["extend it to 2023 and 2024", OLD, [2010, 2024], ["2023 and 2024"]],
    ["also, the last five years", OLD, [2010, 2027], ["last five years"]],
    ["also: 2023 to 2027", OLD, [2010, 2027], ["2023 to 2027"]],
    ["the last five years, too", OLD, [2010, 2027], ["last five years"]],
    ["2023 to 2027, as well please", OLD, [2010, 2027], ["2023 to 2027"]],
    ["just add the last five years", OLD, [2010, 2027], ["last five years"]],
    ["I'd just like the last five years as well", OLD, [2010, 2027], ["last five years"]],
    ["add another period, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period, 2005 to 2008", OLD, [2005, 2020], ["2005 to 2008"]],
    ["can you add another time period: 2023-2025?", OLD, [2010, 2025], ["2023-2025"]],
    ["add one more range, the last five years", OLD, [2010, 2027], ["last five years"]],
    ["include another period, since 2023", OLD, [2010, null], ["since 2023"]],
    ["add three more years, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period, please, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period, if possible, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period, I mean 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["one more change: add another period, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period, i.e. 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another period for sleep, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["add another set of years, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["don't forget to add another period, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["I'd like to add another period, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["let's add an additional period to the search: 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ["I want another period as well, 2023 to 2025", OLD, [2010, 2025], ["2023 to 2025"]],
    ...[".", ";", "!", "?", "\n"].map((sign): Waits => [`add another period${sign} 2023 to 2025`, OLD, [2010, 2025], ["2023 to 2025"]]),
    // Each word that calls it one more, and each one for a period.
    ...["another", "a second", "a third", "an additional", "an extra", "a further", "a separate", "a new", "a later", "one more"].map((more): Waits => [`add ${more} period, 2023 to 2025`, OLD, [2010, 2025], ["2023 to 2025"]]),
    ...["more years", "more dates", "another range", "another date range", "another year range", "two more periods", "another time frame", "another timeframe", "another span", "another window", "another interval", "another publication date range"].map((more): Waits => [`add ${more}, 2023 to 2025`, OLD, [2010, 2025], ["2023 to 2025"]]),
    // The same with an open end.
    ["also since 2022", OLD, [2010, null], ["since 2022"]],
    ["also papers since last year", OLD, [2010, null], ["since last year"]],
    ["also papers starting in 2023", OLD, [2010, null], ["starting in 2023"]],
    ["and since 2023", OLD, [2010, null], ["since 2023"]],
    ["and before 2005", OLD, [null, 2020], ["before 2005"]],
    ["also papers ending in 2008", OLD, [null, 2020], ["ending in 2008"]],
    ["also before 2009", OLD, [null, 2020], ["before 2009"]],
    ["also 2005 to 2008", [2010, null], [2005, null], ["2005 to 2008"]],
    ["also before 2009", [2010, null], ALL_YEARS, ["before 2009"]],
    ["also 2012 to 2015", [null, 2010], [null, 2015], ["2012 to 2015"]],
    ["also since 2012", [null, 2010], ALL_YEARS, ["since 2012"]],
    // Nothing shows whether 2010 stays the first year.
    ["also before 2022", OLD, [2010, 2021], ["before 2022"]],
    ["also papers on data sets from 2023 to 2027", OLD, [2010, 2027], ["from 2023 to 2027"]],
    // It may be the end that is missing, or it may bring more papers.
    ["also until 2022", [2010, null], [2010, 2022], ["until 2022"]],
    ["also since 2015", [null, 2020], [2015, 2020], ["since 2015"]],
    // Two times in one message, in either order.
    ["also 2005 to 2008 and 2021 to 2027", OLD, [2005, 2027], ["2005 to 2008", "2021 to 2027"]],
    ["sleep from 2010 to 2012 and from 2015 to 2018", null, [2010, 2018], ["from 2010 to 2012", "from 2015 to 2018"]],
    ["sleep from 2015 to 2018 and from 2010 to 2012", null, [2010, 2018], ["from 2015 to 2018", "from 2010 to 2012"]],
    ["sleep before 2010 and since 2015", null, ALL_YEARS, ["before 2010", "since 2015"]],
    ["sleep 2018 to 2020 and 2023", null, [2018, 2023], ["2018 to 2020", "2023"]],
    ["sleep, 2015 and 2018", null, [2015, 2018], ["2015 and 2018"]],
    ["sleep 2015 to 2018, 2020 too", null, [2015, 2018], ["2020"]],
    ["sleep 2015 to 2018 and also 2020", null, [2015, 2018], ["2020"]],
    ["sleep 2015, 2017 to 2019", null, [2017, 2019], ["2015"]],
    ["sleep in 2018 and since 2020", null, [2020, null], ["2018"]],
    // A "plus" between them is an "and". It used to make a title of the first one.
    ["2010-2020 plus 2023-2025", OLD, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["2023-2025 plus 2010-2020", OLD, [2010, 2025], ["2023-2025", "2010-2020"]],
    ["sleep 2010-2020 plus 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep 2023 to 2025 plus 2010 to 2020", null, [2010, 2025], ["2023 to 2025", "2010 to 2020"]],
    ["sleep 2010-2020 plus papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep 2010-2020 plus the last five years", null, [2010, 2027], ["2010-2020", "last five years"]],
    ["sleep 2010-2020 plus since 2023", null, [2010, null], ["2010-2020", "since 2023"]],
    ["sleep 2010-2020 plus newer papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep from 2010 to 2020 plus 2023 to 2025", null, [2010, 2025], ["from 2010 to 2020", "2023 to 2025"]],
    ["sleep 2010-2020 plus another period, 2023 to 2025", null, [2010, 2025], ["2010-2020", "2023 to 2025"]],
    ["sleep 2010-2020 plus\n2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep 2010-2020\nplus papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep 2010-2020 plus\npapers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep 2010-2020, plus papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep 2018 plus 2023-2025", null, [2018, 2025], ["2018", "2023-2025"]],
    ["sleep papers from 2018 plus 2023-2025", null, [2018, 2025], ["2023-2025"]],
    ["sleep 2010-2012 plus 2015-2017 plus 2020-2022", null, [2010, 2022], ["2010-2012", "2015-2017", "2020-2022"]],
    // One range would do for these, as it would beside an "and". It is shown first.
    ["sleep 2010-2020 plus 2021-2025", null, [2010, 2025], ["2010-2020", "2021-2025"]],
    ["sleep 2010-2020 plus 2018-2025", null, [2010, 2025], ["2010-2020", "2018-2025"]],
    // Nor is one of two a title behind a name in capitals, or in front of a topic. An "AND" is no such name.
    ["sleep in COPD 2010-2020 plus 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 and 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 or 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 & 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 + 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020, and 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 and also 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020, also 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020\nand 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 and\n2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 AND 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 OR 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 and the years 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep in COPD 2010-2020 plus the last five years", null, [2010, 2027], ["2010-2020", "last five years"]],
    ["sleep in COPD 2010-2020, plus papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep in COPD 2010-2020\nplus papers from 2023 to 2025", null, [2010, 2025], ["2010-2020", "from 2023 to 2025"]],
    ["sleep 2010-2020 and the year 2023", null, [2010, 2023], ["2010-2020", "2023"]],
    ["sleep 2010-2020 AND 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep 2010-2020 PLUS 2023-2025", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["2010-2020 and 2023-2025 sleep papers", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["2010-2020 plus 2023-2025 sleep papers", null, [2010, 2025], ["2010-2020", "2023-2025"]],
    ["sleep from 2010 to 2020 plus 2023 to 2025 worldwide", null, [2010, 2025], ["from 2010 to 2020", "2023 to 2025"]],
    // Nobody can tell what years these are.
    ["sleep 2010-2020 plus 2025-2023", null, [2010, 2025], ["2010-2020", "2025-2023"]],
  ])("wait for the user when other years lie between: %s", (message, before, closest, missing) => {
    // Not the range around both, not one of them alone, and no part of it.
    expect([message, before, running(message, before, closest)]).toEqual([message, before, []]);
    expect([message, judge(message, before, closest)]).toEqual([message, expect.objectContaining({ kind: "refused", reason: "direction_unclear", missing })]);
  });
});

describe("years that are left out", () => {
  it.each<[message: string, before: Ends | null, right: Ends]>([
    ["sleep 2015 to 2020, excluding 2020", null, [2015, 2019]],
    ["sleep 2015 to 2020, except 2015", null, [2016, 2020]],
    ["sleep 2015 to 2020, except 2019 and 2020", null, [2015, 2018]],
    ["sleep 2015 to 2020, except 2015 to 2016", null, [2017, 2020]],
    ["sleep 2015 to 2020, not counting 2020", null, [2015, 2019]],
    ["sleep 2015 to 2020, don't count 2020", null, [2015, 2019]],
    ["sleep 2015 to 2020, except for the year 2020", null, [2015, 2019]],
    ["sleep 2015 to 2020, 2020 excluded", null, [2015, 2019]],
    ["sleep since 2015, except 2015", null, [2016, null]],
    ["sleep until 2020, except 2020", null, [null, 2019]],
    ["exclude 2020", OLD, [2010, 2019]],
    ["exclude 2010", OLD, [2011, 2020]],
    ["no papers from 2020", OLD, [2010, 2019]],
    ["exclude 2018 to 2020", OLD, [2010, 2017]],
    ["exclude 2010", [2010, null], [2011, null]],
    ["exclude 2020", [null, 2020], [null, 2019]],
    ["2015 to 2020 instead, except 2020", OLD, [2015, 2019]],
    // It is not one of them anyway.
    ["sleep 2015 to 2018, not 2020", null, [2015, 2018]],
    ["sleep since 2015, excluding 2014", null, [2015, null]],
    ["sleep since 2015, excluding older years", null, [2015, null]],
    ["sleep since 2015, no fixed end year", null, [2015, null]],
  ])("end the range one year before, or begin it one later, when they lie at an end of it: %s", (message, before, right) => {
    expect([message, before, running(message, before, right)]).toEqual([message, before, [show(right)]]);
  });

  it.each<[message: string, before: Ends, right: Ends]>([
    ["exclude papers from the last five years", OLD, OLD],
    ["no papers from this year and last", OLD, OLD],
    ["no papers since 2023", OLD, OLD],
    ["exclude papers until 2005", OLD, OLD],
    ["exclude 2023 to 2027", OLD, OLD],
    ["exclude last year", OLD, OLD],
    // What is there of them goes.
    ["exclude papers from the last five years", [2010, 2025], [2010, 2022]],
    ["exclude papers from the last five years", [2010, null], [2010, 2022]],
    ["no papers since 2018", OLD, [2010, 2017]],
    ["exclude papers until 2012", OLD, [2013, 2020]],
    // These say where the range has to end, or to begin.
    ["nothing after 2022", OLD, [2010, 2022]],
    ["nothing before 2005", OLD, [2005, 2020]],
    ["papers since 2015, but nothing from the last five years", OLD, [2015, 2022]],
  ])("bring no others when the range does not have them: %s", (message, before, right) => {
    expect([message, before, running(message, before, right)]).toEqual([message, before, [show(right)]]);
  });

  it.each<[message: string, before: Ends, right: Ends]>([
    ["the start should be 2005, not 2008", [2008, 2015], [2005, 2015]],
    ["until 2022, not 2020", OLD, [2010, 2022]],
    ["since 2018, not 2020", [2020, null], [2018, null]],
    ["since 2018 instead of 2020", [2020, null], [2018, null]],
    ["make it 2015, not 2018", [2018, null], [2015, null]],
    ["2015 to 2018, not 2010 to 2020", OLD, [2015, 2018]],
    ["2015 to 2018 instead of 2010 to 2020", OLD, [2015, 2018]],
  ])("are not meant by a word about the old limit: %s", (message, before, right) => {
    expect([message, before, running(message, before, right)]).toEqual([message, before, [show(right)]]);
  });

  it.each(["why not 2020?", "I don't have 2020 yet", "there is nothing for 2020", "who excluded 2020?", "besides 2020"])("are not cut off by words that are no order: %s", (message) => {
    expect([message, running(message, OLD)]).toEqual([message, []]);
  });

  /** Each way to say it, and what of it is named if that is not all. */
  const LEFT_OUT: readonly (readonly [said: string, named?: string])[] = [
    ["except 2018"], ["excluding 2018"], ["exclude 2018"], ["without 2018"], ["but not 2018"], ["not 2018"], ["no 2018"], ["minus 2018"], ["apart from 2018"], ["other than 2018"], ["omit 2018"], ["skip 2018"], ["leave out 2018"],
    ["except for the year 2018"], ["with the exception of 2018", "exception of 2018"], ["not counting 2018"], ["don't count 2018"], ["nothing from 2018"], ["no papers from 2018"], ["excluding papers published in 2018"], ["except those from 2018"], ["except March 2018"],
    ["2018 excluded"], ["2018 should be excluded"], ["leave 2018 out", "2018 out"], ["except 2018 and 2019"], ["except 2017 to 2018"], ["I don't want 2018", "don't want 2018"],
  ];
  it.each(LEFT_OUT)("wait for the user when the others lie on both sides of them: %s", (said, named = said) => {
    for (const [asked, closest] of [["2015 to 2022", [2015, 2022]], ["since 2015", [2015, null]]] as const) {
      const message = `sleep ${asked}, ${said}`;
      // Not all of them, not one side alone, and nothing else.
      expect([message, running(message, null)]).toEqual([message, []]);
      expect([message, judge(message, null, closest)]).toEqual([message, expect.objectContaining({ kind: "refused", reason: "direction_unclear", missing: [named] })]);
    }
  });

  it.each<[message: string, before: Ends | null, closest: Ends, missing: readonly string[], topics?: Row]>([
    ["exclude 2015", OLD, OLD, ["exclude 2015"]],
    ["no papers from 2015", OLD, OLD, ["no papers from 2015"]],
    ["2015 should be excluded", OLD, OLD, ["2015 should be excluded"]],
    ["exclude 2012 to 2014", OLD, OLD, ["exclude 2012 to 2014"]],
    ["also 2021 to 2027, but not 2015", OLD, [2010, 2027], ["but not 2015"]],
    ["exclude the crisis years 2012 and 2013", OLD, OLD, ["crisis years 2012"]],
    ["sleep since 2015, excluding the covid years 2020-2021", null, [2015, null], ["covid years 2020-2021"]],
    ["sleep since 2015 minus the covid years 2020-2022", null, [2015, null], ["covid years 2020-2022"]],
    ["sleep since 2015, not the pandemic years", null, [2015, null], ["pandemic years"]],
    ["sleep since 2005, except the 2010s", null, [2005, null], ["except the 2010s"]],
    ["sleep until 2022, except 2018", null, [null, 2022], ["except 2018"]],
    // Of years that are counted from now, nobody can tell whether they are fewer then or others.
    ["the previous five complete calendar years, except 2024", OLD, [2022, 2026], ["except 2024"]],
    ["sleep from the last five years, excluding 2024", null, [2023, 2027], ["excluding 2024"]],
    ["sleep from the last five years, except 2027", null, [2023, 2027], ["except 2027"]],
    ["sleep from the last five years minus 2024", null, [2023, 2027], ["minus 2024"]],
    ["sleep from the last five years, without last year", null, [2023, 2027], ["without last year"]],
    ["sleep from the last five years, excluding the current year", null, [2023, 2027], ["excluding the current year"]],
    ["sleep from the last five years, except this year", null, [2023, 2027], ["except this year"]],
    // Something else is left out with it.
    ["sleep since 2015, excluding surgery and 2018", null, [2015, null], ["excluding surgery and 2018"], without("surgery")],
    ["sleep since 2015, no surgery or 2018", null, [2015, null], ["no surgery or 2018"], without("surgery")],
    // No word here is known, and the year is none of a name.
    ["sleep since 2015, save 2018", null, [2015, null], ["2018"]],
    ["sleep since 2015, cut 2018", null, [2015, null], ["2018"]],
    // An end that is said beside them leaves some out, too.
    ["sleep from the last five years up to 2026", null, [2023, 2026], ["last five years"]],
  ])("wait for the user wherever they are said: %s", (message, before, closest, missing, topics) => {
    expect([message, before, running(message, before, closest, topics)]).toEqual([message, before, []]);
    expect([message, judge(message, before, closest, topics)]).toEqual([message, expect.objectContaining({ kind: "refused", reason: "direction_unclear", missing })]);
  });
});

describe("a number beside the years", () => {
  it.each<[message: string, topics: Row]>([
    ["sleep since 2010, exclude the 2015 guidelines", without("2015 guidelines")],
    ["sleep since 2010, exclude Larsen 2015", without("Larsen 2015")],
    ["sleep since 2010, without 2000 mg melatonin", without("2000 mg melatonin")],
    ["sleep since 2010, without the NHANES 2015 data", without("NHANES 2015")],
    ["sleep since 2010, excluding patients born in 2015", without("born in 2015")],
    ["sleep since 2010 in NHANES 2015", { add_concepts: [requires("sleep"), requires("NHANES 2015")] }],
    ["sleep since 2010, like Larsen 2015", SLEEP],
    ["sleep since 2010, Larsen 2015 is a good example", SLEEP],
    ["sleep since 2010, we changed the dose in 2015", SLEEP],
    ["sleep since 2010, the 2015 guideline was wrong", SLEEP],
    ["do not exclude 2015, sleep since 2010", SLEEP],
  ])("is no year that is left out when it belongs to something else: %s", (message, topics) => {
    expect([message, running(message, null, ALL_YEARS, topics)]).toEqual([message, [show([2010, null])]]);
  });
});

describe("a plus or a topic beside the years", () => {
  const and = (...texts: string[]): Row => ({ add_concepts: [requires("sleep"), requires(...texts)] });
  it.each<[message: string, topics: Row, right: Ends]>([
    // It joins two topics, or is the sign of a name or a word of one.
    ["sleep plus apnea 2010-2020", and("apnea"), OLD],
    ["sleep in ER+ breast cancer 2010-2020", and("ER+ breast cancer"), OLD],
    ["sleep in HER2+ 2010-2020", and("HER2+"), OLD],
    ["sleep since 2022 in the PLUS 2010-2020 trial", and("PLUS"), [2022, null]],
    // It belongs to a title, and so do the years before it.
    ["sleep since 2022, the 2010-2015 PLUS study", and("PLUS"), [2022, null]],
    ["sleep, the 2010-2015 PLUS study since 2018", and("PLUS"), [2018, null]],
    ["the 2010-2015 PLUS study on sleep since 2018", and("PLUS"), [2018, null]],
    ["sleep since 2022, 2010-2020 plus 2021 update", and("update"), [2022, null]],
    ["sleep since 2022, the 2010-2020 plus guidelines", and("guidelines"), [2022, null]],
    ["sleep since 2022 in the Medicare 2010-2020 Plus cohort", and("Medicare Plus"), [2022, null]],
    ["sleep since 2022, the 2010-2020 plus 2021 update", and("update"), [2022, null]],
    ["sleep 2018-2025 and 2015 ACC/AHA guidelines", and("ACC/AHA guidelines"), [2018, 2025]],
    // A survey has years of its own, and the papers have others.
    ["sleep in NHANES 2005-2010 and since 2020", and("NHANES"), [2020, null]],
  ])("takes a plus that belongs to something else for no second period: %s", (message, topics, right) => {
    expect([message, running(message, null, ALL_YEARS, topics)]).toEqual([message, [show(right)]]);
  });

  it.each<[message: string, topics: Row]>([
    ["sleep in ER+ breast cancer 2010-2020 plus 2023-2025", and("ER+ breast cancer")],
    ["sleep in HER2+ 2010-2020 plus 2023-2025", and("HER2+")],
    ["sleep plus apnea 2010-2020 plus 2023-2025", and("apnea")],
    ["sleep 2010-2020 plus apnea 2023-2025", and("apnea")],
  ])("sees two periods beside such a name as well: %s", (message, topics) => {
    expect([message, running(message, null, ALL_YEARS, topics)]).toEqual([message, []]);
  });

  it("lets none of two periods run alone if both look like titles", () => {
    // An answer without years does run. Nobody notices there that they are missing (§13 of the service document).
    expect(running("sleep AND COPD 2010-2020 papers and 2023-2025", null, ALL_YEARS, and("COPD"))).toEqual([show(ALL_YEARS)]);
  });

  it.each(["add apnea and another period, 2023 to 2025", "add another period and apnea, 2023 to 2025"])("waits for the user when an order adds a topic and a period: %s", (message) => {
    const state = search(SLEEP, limitedTo(OLD));
    const ranges: readonly Ends[] = [OLD, [2010, 2025], [2023, 2025], [2023, null], [2021, 2025]];
    expect([message, ranges.filter((range) => judgeAnswer(message, state, JSON.stringify({ add_concepts: [requires("apnea")], ...limitedTo(range) }), THIS_YEAR).kind === "change").map(show)]).toEqual([message, []]);
  });

  it.each<[message: string, topic: string]>([
    ["add apnea, 2023 to 2025", "apnea"],
    ["I'd like to add apnea: 2023 to 2025", "apnea"],
    ["add the incubation period, 2023 to 2025", "incubation period"],
    ["add more range of motion studies, 2023 to 2025", "range of motion"],
    ["also papers on apnea, 2023 to 2025", "apnea"],
    ["add apnea, 2023 to 2025 instead", "apnea"],
  ])("replaces the years beside a topic that is added: %s", (message, added) => {
    const state = search(SLEEP, limitedTo(OLD));
    const ranges: readonly Ends[] = [OLD, [2010, 2025], [2023, 2025], [2023, null], [2021, 2025]];
    expect([message, ranges.filter((range) => judgeAnswer(message, state, JSON.stringify({ add_concepts: [requires(added)], ...limitedTo(range) }), THIS_YEAR).kind === "change").map(show)]).toEqual([message, [show([2023, 2025])]]);
  });
});

describe("the other parts of a search", () => {
  const state = search(without("surgery"), { set_study_design: [{ designs: ["randomized_controlled_trial"], include_unconfirmed: false }] }, { set_authors: [{ names: ["Larsen"] }] }, limitedTo(OLD));
  const [topic, exclusion] = state.plan.concepts.map(({ ref }) => ref);
  const judged = (message: string, answer: Row) => judgeAnswer(message, state, JSON.stringify(answer), THIS_YEAR);
  const ranges: readonly Ends[] = [OLD, [2010, 2027], [2010, null], [2023, 2027], [2021, 2027], [2010, 2024], [2010, 2019], [2010, 2014], [2016, 2020], [2005, 2027]];

  it.each<[message: string, right: Ends | null]>([
    ["only adults, and also 2021 to 2027", [2010, 2027]],
    ["also 2021 to 2027, but only adults", [2010, 2027]],
    ["and 2021 to 2027, only adults", [2010, 2027]],
    ["only adults, 2023 to 2027", [2023, 2027]],
    ["also adults, only the last five years", [2023, 2027]],
    ["only the last five years, also only adults", [2023, 2027]],
    ["only adults, and also the last five years", null],
    ["also the last five years, but only adults", null],
    ["the last five years as well, only adults please", null],
    ["and 2023 to 2027, but only adults", null],
  ])('can have an "only" of their own beside years that are added: %s', (message, right) => {
    const adults = { set_indexed_age: [{ rule: "require_adult" }] };
    expect([message, ranges.filter((range) => judged(message, { ...limitedTo(range), ...adults }).kind === "change").map(show)]).toEqual([message, right ? [show(right)] : []]);
  });

  const insomnia = { add_concepts: [requires("insomnia")] };
  const caseReports = { set_study_design: [{ designs: ["randomized_controlled_trial", "case_report"], include_unconfirmed: false }] };
  it.each<[message: string, more: Row]>([
    ["papers from 2015 to 2018 that also mention insomnia", insomnia],
    ["only papers from 2015 to 2018 that also mention insomnia", insomnia],
    ["2015 to 2018, also case reports", caseReports],
    ["only 2015 to 2018, also case reports", caseReports],
    ["also case reports, 2015 to 2018", caseReports],
  ])('can have an "also" that adds no years: %s', (message, more) => {
    expect([message, [...ranges, [2015, 2018] as const].filter((range) => judged(message, { ...limitedTo(range), ...more }).kind === "change").map(show)]).toEqual([message, [show([2015, 2018])]]);
  });

  it.each<[message: string, right: Ends | null]>([
    ["also 2021 to 2027", [2010, 2027]],
    ["also since 2015", [2010, null]],
    ["2023 to 2027 instead", [2023, 2027]],
    ["extend it to 2024", [2010, 2024]],
    ["exclude 2020", [2010, 2019]],
    ["also 2023 to 2027", null],
    ["also the last five years", null],
    ["exclude 2015", null],
  ])("stay while the years change, and a proposal that touches them waits: %s", (message, right) => {
    expect([message, ranges.filter((range) => judged(message, limitedTo(range)).kind === "change").map(show)]).toEqual([message, right ? [show(right)] : []]);
    for (const more of [{ remove_limits: ["authors"] }, { remove_limits: ["study_design"] }, { remove_concepts: [exclusion] }, { remove_concepts: [topic] }, { start_over: true, ...SLEEP }]) {
      for (const range of right ? [right] : ranges) expect([message, more, range, judged(message, { ...limitedTo(range), ...more }).kind]).toEqual([message, more, range, "refused"]);
    }
  });
});
