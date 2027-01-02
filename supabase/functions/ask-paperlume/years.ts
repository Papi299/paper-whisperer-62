/**
 * ask-paperlume — the years of publication a message asks for
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C2). Pure.
 *
 * "Since 2020" fixes the first year, "before 2018" the last one, and "from 2015 to 2018"
 * both. Here such words become years that can be compared with a limit: "after 2020"
 * begins in 2021, and "nothing before 2018" in 2018.
 *
 * Not every number of four digits is a year of publication. One that stands alone, counts
 * something ("2000 mg"), or says when something else happened ("diagnosed after 2015") is
 * not read. A limit that was made of it is then shown to the user first.
 *
 * Years that are counted back from this one are whole calendar years, with both ends. In 2027
 * "the last five years" are 2023 to 2027, and "the previous five complete calendar years" 2022
 * to 2026 (docs/ask-paperlume-service.md §6). This module has no clock: whoever asks says
 * which year it is.
 */

/** Where something stands in a text. */
export type Span = readonly [start: number, end: number];
/** What a message says of something: it asks for it, leaves it out, only permits it, or nobody can tell from its words. */
export type Side = "in" | "out" | "allowed" | "unclear";

/** The years that one end of a limit may have. Null leaves it open. "same" is what it was, for an end that the message does not speak of. */
export type YearEnd = readonly (number | null | "same")[];
/** One place where a message says which years it wants. */
export interface AskedYears {
  readonly at: Span;
  readonly from: YearEnd;
  readonly to: YearEnd;
  /** False for "March 2020", "early 2020" or "the last 12 months". A search knows whole years only. */
  readonly isExact: boolean;
  /** "Extend it to 2024" keeps the years that were there. */
  readonly isAdded: boolean;
  /** Said by leaving out the others: "nothing before 2018". */
  readonly isLeftOut: boolean;
  /** The years in its words, also if it leaves them out. */
  readonly said: Pick<AskedYears, "from" | "to">;
  /** What they are said of if that is only a part of the papers: the trials in "no trials before 2018". */
  readonly of: Span | null;
}
interface ReadYears {
  readonly asked: readonly AskedYears[];
  /** Years of which the words do not show what they are for, as in "make it 2015". */
  readonly bare: readonly AskedYears[];
  /** Words that may ask for years and name none: "recent papers", "no older papers", "from the 90s", and a year that ends a phrase, as in "sleep in 2020". */
  readonly vague: readonly Span[];
}

/** A pattern that only matches whole words. */
export const whole = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{Nd}_])(?:${pattern})(?![\\p{L}\\p{Nd}_])`, "gu");

const ANY_YEAR = "(?:1[5-9]|20)\\d(?:0s|\\d)";
const YEAR = `(${ANY_YEAR})`;
const THE = "(?:(?:the )?years? |the )?";
/** "March 2020", "early 2020", "01/2020", "May of 2020", "the first six months of 2020". */
const DATE =
  "((?:(?:the )?(?:(?:(?:first|second|third|fourth|last) (?:[^ ]+ )?)?(?:beginning|start|middle|end|half|quarter|part|months?|weeks?|days?) of|(?:early|mid|late|spring|summer|autumn|fall|winter|q[1-4]|" +
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?|\\d{1,2}(?:st|nd|rd|th)?),?(?: of)?) |\\d{1,2}[./]){0,3})";
/** What a number counts if it is no year. */
const COUNTED =
  "(?! ?(?:%|(?:m|k|mc|\u00b5|\u03bc)?g|m?l|mm|iu|kcal|units?|steps?|hours?|days?|weeks?|months?|patients?|participants?|people|persons?|subjects?|individuals?|(?:wo)?men|adults?|children|cases?|controls?|samples?|births?)(?![\\p{L}\\p{Nd}]))";
/** "In or after 2020" has 2020 in it. */
const OR_IN = "(?:in|on|during) (?:or|and) ";
const AFTER = `(?<!${OR_IN})after|(?:newer|later|more recent) than|post|nach|despu[e\u00e9]s de|apr[e\u00e8]s|\u05d0\u05d7\u05e8\u05d9`;
const BEFORE = `(?<!${OR_IN})before|prior to|(?:older|earlier|further back) than|pre|vor|antes de|avant|\u05dc\u05e4\u05e0\u05d9`;
/** "The start year should be 2008", "start at 2008". */
const SET_TO = "(?: (?:year|date))?(?: (?:should|must|to|is|be|have been)){0,2}";
/** "The lower limit is 2008", "2021 as the last year". */
const FIRST_ONE = "(?:lower|bottom) (?:limit|bound|end)|(?:first|earliest) year";
const LAST_ONE = "(?:upper|top) (?:limit|bound|end)|(?:last|final|latest) year";
const AS_THE = "(?: (?:as|is|be|to be|should be|must be))?(?: (?:the|my|our))?";
/** The first day of a year begins with it, and the last one ends with it. */
const START_OF = "(?: (?:the )?(?:beginning|start) of)?";
const END_OF = "(?: (?:the )?end of)?";
const FROM = `from${START_OF}`;
const SINCE = `(?:since|${OR_IN}after|(?:start(?:s|ing)?|begin(?:s|ning)?|${FIRST_ONE})${SET_TO}(?: (?:in|at|from|with|of))?|back (?:to|until|as far as)|as far back as|as (?:of|from)|seit|ab|desde|depuis|\u05de\u05d0\u05d6)${START_OF}`;
const TO_WORDS = "(?:until|till|through|up (?:to|until))(?: and including)?|bis|hasta|jusqu'en|\u05e2\u05d3";
const UNTIL = `(?:${TO_WORDS}|runs? (?:up )?to|${OR_IN}before|(?:end(?:s|ing)?|stop(?:s|ping)?|cap(?:ped)?(?: (?:it|this|that|them|the (?:years?|range|search)))?|${LAST_ONE})${SET_TO}(?: (?:in|at|with|of))?)${END_OF}`;
/** "Since the start of 2020" and "to the end of 2020" have all of that year. "Until the start of 2020" and "at the end of 2020" have a part of it, and are no such limits. */
const FROM_ON = `(?!(?<!from (?:the )?)(?:start|beginning) of )(?:${SINCE})`;
const UP_TO = `(?!(?<!(?<!\\p{L})(?:by|(?<!from [^,.;]*)to) (?:the )?)end of )(?:${UNTIL})`;
/** "On" ends the phrase, or it begins a topic: "everything from 2023 on tirzepatide". */
const ONWARDS = "onwards?|forwards?|on(?= ?(?:$|[^ \\p{L}\\p{Nd}]))|(?:and|or) (?:later|newer|after|up|onwards?|beyond|more recent)";
const BACKWARDS = "(?:and|or) (?:older|earlier|before)";
const TO = `(?: ?[-/] ?| (?:to|thru|\u00e0|a|${TO_WORDS})${END_OF} | )`;
const PAPERS = "papers?|articles?|stud(?:y|ies)|publications?|trials?|rcts?|reviews?|literature|published|dated|c[ao]me out";
/** "The last two years of life" are not those of the papers. */
const OF_PAPERS = `(?! of (?!(?:${PAPERS}|research|evidence)(?![\\p{L}\\p{Nd}])))`;
const COUNTS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const IN_WORDS = COUNTS.slice(1).join("|");
export const COUNT = `(\\d{1,2}|${IN_WORDS})`;
const UNITS = "years?|yrs?|decades?";
const OLDER_THAN = `(?:older than|more than|over) ${COUNT}`;
/** So a time begins that is counted back from now. */
const BACK = "(?:last|past|previous|preceding)";
const COMPLETE = "(?:complete|completed|full|whole)(?: calendar)?";
/** Any number of them, also one that is not read as a number: "few", "2.5", "three to five", "fifteen". */
const SOME = `(?:(?:\\d[^ ]*|a|few|couple|several|of|or|to|and|half|${IN_WORDS}|eleven|twelve|dozen|\\p{L}+(?:teen|ty)) ){1,4}`;
/** Too short for a limit of whole years. */
const SHORTER = "months?|weeks?|days";
/** The same, and a single day or hours: "in the last day", "the last 24h". Something else happens "on the last day" or "the previous day". */
const SHORTEST = `${SHORTER}|(?<!(?:previous|preceding|(?<!\\p{L})on (?:the )?(?:last|past)) )day|h(?:ours?|rs?)?`;
const THIS = "(?:this|(?:the )?current) year";
const NAMED = `(?:last year|${THIS})`;
const THIS_OR_LAST = `${DATE}(this|last|(?:the )?current) year`;
const NOW = "(?:the )?(?:now|today|present(?: day)?)";
/** Behind a number of them: "the 60 months ending today", "the five years before this year". */
const UP_TO_A_DAY = `,? (?:(?:${UNTIL}|to|before) (?:${NOW}|${NAMED})|to (?:date|the day))`;
/** There is no such number in front. */
const ALONE = `(?<!(?:${UNITS}|${SHORTER}),? )`;
/** Any time that is counted from now. */
const TIME = `(?:${THIS}|${BACK} (?:${SOME})?(?:(?:${COMPLETE}|calendar) )?(?:${UNITS}|${SHORTER}))`;

/** A wish for years begins like this. */
export const BEGINS_YEARS = `(?:(?:${PAPERS}|all|only|just|from) ){0,3}(?:(?:${[AFTER, BEFORE, SINCE, UNTIL].join("|")}|from) (?:${THE}${DATE}${YEAR}|${THIS_OR_LAST})|${DATE}${THIS}|(?:the )?${BACK} (?:${SOME})?(?:(?:${COMPLETE}|calendar) )?(?:${UNITS}))`;
/** The same, or a number of years. */
export const IS_OF_YEARS = `${BEGINS_YEARS}|${OLDER_THAN} (?:${UNITS})`;

const first = (year: string) => Number(year.slice(0, 4));
/** The last year of a decade. */
const last = (year: string) => first(year) + (year.endsWith("s") ? 9 : 0);
/** The years in so many of a unit. A part of one counts as a whole one. */
function yearsIn(count = "one", unit: string): number {
  const number = /^\d/.test(count) ? Number(count) : COUNTS.indexOf(count);
  return unit.startsWith("decade") ? number * 10 : Math.ceil(number / (unit.startsWith("m") ? 12 : unit.startsWith("w") ? 52 : unit.startsWith("day") ? 365 : unit.startsWith("h") ? 8760 : 1));
}
const SAME: YearEnd = ["same"];

interface Form {
  readonly pattern: RegExp;
  /** What the groups of the pattern say, or null if that is not clear. */
  readonly read: (groups: readonly (string | undefined)[], thisYear: number) => Pick<AskedYears, "from" | "to"> | null;
  /** The groups that hold something more exact than a year. */
  readonly dates?: readonly number[];
  readonly isAdded?: true;
  /** Nothing comes behind them. Left out, they leave what was before: "nothing from the last five years". */
  readonly isUntilNow?: true;
  /** Before a word that could be a topic, or behind a name in capitals, these may be part of a title, as in "the 2015 guidelines" and "NHANES 2005-2010". */
  readonly standsAlone?: "before it" | "on both sides";
}
const between = (from: string, to: string) => (first(from) <= last(to) ? { from: [first(from)], to: [last(to)] } : null);
const named = (word: string, thisYear: number) => (word === "last" ? thisYear - 1 : thisYear);
/** "2015 to last year", "between 2015 and now". */
const upTo: Form["read"] = ([, year, , end], thisYear) => ({ from: [first(year!)], to: end ? [named(end, thisYear)] : [null, thisYear] });
/**
 * Any other time that is counted back from now: to the day ("the last 12 months"), in words
 * that can mean other years as well ("the past year", "the previous five years", "the last
 * decade"), or with a number that is not read ("the last few years"). Whole years come close,
 * if it has a number, and it is never taken for exactly those.
 */
const NEARLY: Pick<Form, "dates" | "isUntilNow" | "read"> = {
  dates: [1],
  isUntilNow: true,
  read: ([some, unit], thisYear) => {
    // "The last years" may be any number, and "the last months" are less than a year.
    const count = some?.trim() ?? (/^(?:year|yr|decade)s$/.test(unit!) ? "some" : "one");
    const years = yearsIn(count, unit!);
    return new RegExp(`^(?:\\d{1,3}|${IN_WORDS})$`).test(count) ? { from: [thisYear - years, thisYear - years + 1], to: [thisYear - 1, thisYear] } : { from: [], to: [] };
  },
};
const EXTEND = `(?:extend|stretch|expand|widen)(?: (?!${ANY_YEAR})[^ ,.;]+){0,6}`;
/** In this order: what one of them has read is no longer there for the next. */
const FORMS: readonly Form[] = [
  // No span: the first year goes, and nothing shows which end the second one is.
  { pattern: whole(`(?:chang|switch|mov|replac|shift)\\p{L}* (?:from )?(?:${ANY_YEAR}|${NAMED}) (?:to|by|with|into)(?= (?:${ANY_YEAR}|${NAMED}))`), read: () => null },
  // "Extend the start from 2010 to 2005" moves it, and "extend it from 2020 to 2024" brings these years.
  { pattern: whole(`${EXTEND} from ${YEAR} to ${YEAR}${COUNTED}`), isAdded: true, read: ([from, to]) => between(from!, to!) ?? between(to!, to!) },
  // "Change the end from 2020 to 2024" moves that end.
  { pattern: whole(`(?<=(?:chang|switch|mov|shift)\\p{L}* (?:(?:the|my|its) )?)(?:(${FIRST_ONE}|(?:start|beginning)(?: (?:year|date))?)|${LAST_ONE}|end(?: (?:year|date))?) from ${YEAR} to ${YEAR}${COUNTED}`), read: ([isStart, , year]) => (isStart ? { from: [first(year!)], to: SAME } : { from: SAME, to: [last(year!)] }) },
  { pattern: whole(`${EXTEND} to(?: include)?${END_OF} (?:${THE}${YEAR}|${THIS_OR_LAST})(?!(?:${TO}|,? (?:and|or) )${ANY_YEAR})`), isAdded: true, dates: [1], read: ([year, , word], thisYear) => (word ? { from: [named(word, thisYear)], to: [named(word, thisYear)] } : between(year!, year!)) },
  { pattern: whole(`(?:${AFTER}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], read: ([date, year]) => ({ from: date ? [last(year!), last(year!) + 1] : [last(year!) + 1], to: SAME }) },
  { pattern: whole(`(?:${BEFORE}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], read: ([date, year]) => ({ from: SAME, to: date ? [first(year!) - 1, first(year!)] : [first(year!) - 1] }) },
  { pattern: whole(`(?:(?:${FROM}|between|${SINCE}) )?${THE}${DATE}${YEAR}(?: right| all the way)?${TO}(?:${THIS_OR_LAST}|${NOW}|date)`), dates: [0, 2], read: upTo },
  { pattern: whole(`between${START_OF} ${THE}${DATE}${YEAR} and${END_OF} (?:${THIS_OR_LAST}|${NOW})`), dates: [0, 2], read: upTo },
  { pattern: whole(`(?:${FROM}|between|during|in|von|zwischen|de|entre|${SINCE}) ${THE}${DATE}${YEAR}${TO}${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], read: ([, from, , to]) => between(from!, to!) },
  { pattern: whole(`(?:between|zwischen|entre)${START_OF} ${THE}${DATE}${YEAR} (?:and|und|y|et)${END_OF} ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], read: ([, from, , to]) => between(from!, to!) },
  // No limit runs from 2025 to 2023.
  { pattern: whole(`${DATE}${YEAR}${TO}${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], standsAlone: "on both sides", read: ([, from, , to]) => between(from!, to!) ?? { from: [], to: [] } },
  // "2015, 2016 and 2017", or "the 1980s and 1990s". No limit has 2015 and 2018 alone.
  {
    pattern: whole(`((?:${ANY_YEAR}, )*${ANY_YEAR},? (?:and|or) ${ANY_YEAR})${COUNTED}`),
    standsAlone: "on both sides",
    read: ([list]) => {
      const years = list!.match(/\d{4}s?/g)!.sort();
      return years.every((year, n) => n === 0 || first(year) === last(years[n - 1]) + 1) ? between(years[0], years.at(-1)!) : { from: [], to: [] };
    },
  },
  // "2015-20". A number up to twelve may be a month.
  { pattern: whole(`(?:(?:from|between|during|in|${SINCE}) )?${YEAR}[ /](1[3-9]|[2-9]\\d)${COUNTED}`), standsAlone: "on both sides", read: ([from, to]) => between(from!, from!.slice(0, 2) + to!) },
  { pattern: whole(`(?:(?:${FROM}|${SINCE}) )?${YEAR}(?: (?:${ONWARDS})|\\+|${AS_THE} (?:${FIRST_ONE}))|(?:${FROM_ON}) ${THE}${DATE}${YEAR}`), dates: [1], read: ([from, , since]) => ({ from: [first((from ?? since)!)], to: SAME }) },
  { pattern: whole(`${YEAR}(?: (?:${BACKWARDS})|${AS_THE} (?:${LAST_ONE}))|(?:${UP_TO}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [1], read: ([to, , until]) => ({ from: SAME, to: [last((to ?? until)!)] }) },
  // "Published by 2018" may have 2018 in it or not.
  { pattern: whole(`(?<=(?:published|appeared|available|out) )by( (?:the )?end of)? ${THE}${DATE}${YEAR}`), dates: [1], read: ([end, , year]) => ({ from: SAME, to: end ? [last(year!)] : [last(year!), first(year!) - 1] }) },
  // "Papers from 2020" can be those of 2020, or those since then. "From the 1990s" are those of ten years.
  { pattern: whole(`${FROM} ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], standsAlone: "before it", read: ([, year]) => ({ from: [first(year!)], to: year!.endsWith("s") ? [last(year!)] : [last(year!), "same"] }) },
  { pattern: whole(`(?:(?:${PAPERS}) (?:(?:in|at|during|of) )?|\ue009 ?(?:(?:in|during) )?)${THE}${DATE}${YEAR}${COUNTED}|${YEAR} (?:only|papers|articles|publications)`), dates: [0], standsAlone: "before it", read: ([, year, other]) => between((year ?? other)!, (year ?? other)!) },
  // "At the end of 2020."
  { pattern: whole(`((?:the )?(?:start|beginning|end) of )${THE}${YEAR}`), dates: [0], read: ([, year]) => between(year!, year!) },
  // "This year and last" are two, as "2026 and 2027" are.
  { pattern: whole(`(?:this year (?:and|or) last|last year (?:and|or) this)(?: year)?(?! (?:${SHORTER}))|(?:this (?:and|or) last|last (?:and|or) this) year`), isUntilNow: true, read: (_, thisYear) => ({ from: [thisYear - 1], to: [thisYear] }) },
  { pattern: whole(`(?:from|since|between)${START_OF} ${THIS_OR_LAST} (?:to|(?<=between [^,]*)and|${TO_WORDS})${END_OF} (?:${THIS_OR_LAST}|${NOW}|date)`), dates: [0, 2], read: ([, from, , to], thisYear) => ({ from: [named(from!, thisYear)], to: to ? [named(to, thisYear)] : [null, thisYear] }) },
  // "Since last year" and "before this year" have one end, and "until today" has none.
  { pattern: whole(`${FROM_ON} ${THIS_OR_LAST}(?: (?:${ONWARDS}))?|(?:from )?${THIS_OR_LAST} (?:${ONWARDS})`), dates: [0, 2], read: ([, since, , from], thisYear) => ({ from: [named((since ?? from)!, thisYear)], to: SAME }) },
  { pattern: whole(`(?:${AFTER}) ${THIS_OR_LAST}`), dates: [0], read: ([, year], thisYear) => ({ from: [named(year!, thisYear) + 1], to: SAME }) },
  { pattern: whole(`${ALONE}(?:${BEFORE}) ${THIS_OR_LAST}`), dates: [0], read: ([, year], thisYear) => ({ from: SAME, to: [named(year!, thisYear) - 1] }) },
  { pattern: whole(`${ALONE}(?!last year)${UP_TO} (?:${THIS_OR_LAST}|${NOW})|${THIS_OR_LAST} (?:${BACKWARDS})`), dates: [0, 2], read: ([, until, , to], thisYear) => ({ from: SAME, to: (until ?? to) ? [named((until ?? to)!, thisYear)] : [null, thisYear] }) },
  { ...NEARLY, pattern: whole(`(?:${BACK} )?(${SOME})(${UNITS}|${SHORTER})${UP_TO_A_DAY}`) },
  // The words beside such a time can make another one of it: "older than the last five years", "the year before last year", "the last 2 years and 6 months". "Nothing older than the last five years" has just those.
  {
    pattern: whole(`(?<![\ue000-\ue003][^,\ue000-\ue009]*)(?:(?:(?:the|all) )?years? )?(?:${BEFORE}|by) (?:the )?${TIME}|(?:the )?year before last|${TIME} (?:and|or|plus) (?:the )?(?:${SOME})?(?:${UNITS}|${SHORTER}|half)(?: before)?`),
    read: () => ({ from: [], to: [] }),
  },
  // "The previous five complete calendar years" end with the one before this, and "the last five years" with this one.
  { pattern: whole(`${BACK} (?:${COUNT} ${COMPLETE} (?:years?|yrs?)|${COMPLETE} year)${OF_PAPERS}`), read: ([count], thisYear) => ({ from: [thisYear - yearsIn(count, "year")], to: [thisYear - 1] }) },
  { pattern: whole(`(?:last|past) ${COUNT} (${UNITS})(?:,? (?:including|counting) ${THIS})?${OF_PAPERS}`), isUntilNow: true, read: ([count, unit], thisYear) => ({ from: [thisYear - yearsIn(count, unit!) + 1], to: [thisYear] }) },
  { pattern: whole(`(?:counting )?${DATE}(?<!(?:the|past) )last year(?!${UP_TO_A_DAY})${OF_PAPERS}`), dates: [0], read: (_, thisYear) => ({ from: [thisYear - 1], to: [thisYear - 1] }) },
  { pattern: whole(`(?:counting )?${DATE}${THIS}`), dates: [0], isUntilNow: true, read: (_, thisYear) => ({ from: [thisYear], to: [thisYear] }) },
  { ...NEARLY, pattern: whole(`${BACK} (${SOME})?(?:(?:${COMPLETE}|calendar) )?(${UNITS})${OF_PAPERS}`) },
  // "Past month cannabis use" is a topic.
  { ...NEARLY, standsAlone: "before it", pattern: whole(`${BACK} (${SOME}|\\d{1,3}(?=h))?(${SHORTEST})${OF_PAPERS}`) },
  { pattern: whole(`(?<=(?:^|(?:${PAPERS}|(?:any|every)thing|[\ue000-\ue009])(?: (?:that|which) (?:is|are))?) ?)${OLDER_THAN} (${UNITS})(?: ago| old)?`), read: ([count, unit], thisYear) => ({ from: SAME, to: [0, 1].map((n) => thisYear - yearsIn(count, unit!) - n) }) },
];
/** Such a wish speaks of one end only: "start in 2003 instead" keeps the last year. "Last year" without a number is the one that has just gone, and "the start of 2003" and "the end of 2003" are times. */
export const IS_ONE_END = new RegExp(`^(?!last years?(?!.*${ANY_YEAR}))(?:(?:start|begin|end)(?!\\p{L}* of )|stop|cap|${FIRST_ONE}|${LAST_ONE})(?!\\p{L}*ly)|${ANY_YEAR}${AS_THE} (?:${FIRST_ONE}|${LAST_ONE})$`, "u");
/** In front of an order: "don't drop the upper limit" is none. */
export const NOT_DENIED = "(?<!(?:not|never|no need to) )";
/** An order to take one away: "drop the upper limit", "no end date", "don't cap the end". */
export const OPENS = {
  from: openEnd(`${FIRST_ONE}|(?:start|beginning)(?: (?:year|date))?`),
  to: openEnd(`${LAST_ONE}|end(?: (?:year|date))?`),
};
function openEnd(end: string): string {
  // "No end-stage renal disease" and "no first-year students" go on with a word of their own.
  const isAll = "(?= ?(?:$|[.,;:!?)\\n]|(?:and|but|or|please|for|to|on|of the|then|now|at all|any ?more|since|from|after|so|because|as)(?![\\p{L}\\p{Nd}])))";
  return `${NOT_DENIED}(?:(?:remove|delete|drop|skip|ignore|disregard|forget(?: about)?|lift|take away|get rid of|clear|reset|open|not (?:cap|limit|set)) (?:the|my|any|an?)|(?:no|without)(?: an?| any)?) (?:${end})${isAll}|the (?:${end}) (?:open|(?:is|does|can be|stays?) (?:not (?:matter|important)|open|irrelevant|unimportant))`;
}
/** They may follow a year that is asked for, and begin no title: "tirzepatide 2022-2024 RCTs", "2017 to 2025 instead". */
const AFTER_YEARS = /^(?:rcts?|reviews?|instead|again|inclusive|would|should|will|could|is|are)$/;
/** All that stands between two periods, or between a year and a period. A line break is a mark here. */
const JOINS = /^,?[ \ue004](?:(?:and|or|plus|[&+])(?: also)?|also)[ \ue004](?:(?:the )?years? )?$/;
/** So goes a list on behind a period, and maybe with another one right there. "The 2010-2020 plus 2021 update" has a single year. */
const GOES_ON = new RegExp(`^,?[ \ue004]plus[ \ue004](${YEAR}${TO}\\d)?`, "u");
/** The year is of something else: of a diagnosis, a treatment, or the data. "Trials conducted since 2020" may mean the papers. */
const OF_SOMETHING_ELSE = new RegExp(
  `(?<![\\p{L}\\p{Nd}])(?:(?:born|diagnos\\p{L}+|treated|enrol\\p{L}+|recruit\\p{L}+|followed|admitted|hospitali[sz]\\p{L}+|operated|collected|(?<!(?:${PAPERS}) )(?:conducted|performed))(?: [^ ,.;\ue004]+){0,4}|data|cohorts?) $`,
  "u",
);

/** In front of a year that is left out: nothing, or words that do not make another time of it, as "by" and "around" would. */
const LEAVES_OUT_THE_YEAR = new RegExp(`(?:^|[,\ue000-\ue002\ue004-\ue009])(?: ?(?:for|in|from|of|during|the|year|count|counting|including|any|all|anything|everything|those|${PAPERS}))* ?$`, "u");

/** Words for old papers, and for new ones. */
export const OLD = "old(?:er|est)?|early|earlier|outdated";
export const NEW = "new(?:er|est)?|recent|later|latest";
/** "The latest trials", but not "recent surgery", and "no older papers". */
const ofPapers = (words: string, between: string) => whole(`(?:${words})(?=(?:${between}) (?:${PAPERS})(?![\\p{L}\\p{Nd}]))`);
const RECENT = ofPapers("recent(?:ly)?|latest|newest", "(?: [^ ,.;:]+){0,2}");
const OLDER = ofPapers(OLD, "(?: (?!(?:adults?|people|persons?|patients?|men|women|children) )[^ ,.;:]+)?");

/** A decade of which nothing shows the century. People are "in their nineties". */
const DECADE = whole("(?:from|since|in|of|during|before|after|until) the (?:(?:early|mid|late)[ -])?(?:'?[5-9]0s|(?:fif|six|seven|eigh|nine)ties)");

/** One less for the last year of what is left, one more for the first. */
function leftOut({ from, to }: Pick<AskedYears, "from" | "to">, isUntilNow: boolean): Pick<AskedYears, "from" | "to"> {
  const moved = (end: YearEnd, by: number) => end.filter((year) => typeof year === "number").map((year) => year + by);
  // "Nothing from 2018" can leave out that year only.
  if ((to.length === 1 && to[0] === "same") || isUntilNow) return { from: SAME, to: moved(from, -1) };
  // Years in the middle cannot be left out with one limit.
  return from.includes("same") ? { from: moved(to, 1), to: SAME } : { from: [], to: [] };
}

/**
 * The years in `text`, which is a message as `scope.ts` compares it, with its marks.
 * `sideOf` tells whether the message asks for the years at a place, which may have a last
 * year only, and of what. `isSmall` tells whether a text holds no word that could be a
 * topic, and `isName` whether the user wrote a word in capitals.
 */
export function readYears(text: string, sideOf: (at: Span, isLastYear: boolean) => { readonly side: Side; readonly of: Span | null }, isSmall: (text: string) => boolean, isName: (word: string) => boolean, thisYear: number): ReadYears {
  const asked: AskedYears[] = [];
  const inTitles: { readonly at: Span; readonly ask: () => void }[] = [];
  let rest = text;
  for (const { pattern, read, dates = [], standsAlone, isAdded = false, isUntilNow = false } of FORMS) {
    rest = rest.replace(pattern, (found: string, ...more: unknown[]) => {
      const index = more.find((value): value is number => typeof value === "number")!;
      const groups = more.slice(0, more.indexOf(index)) as (string | undefined)[];
      const [before, behind] = [text.slice(0, index), text.slice(index + found.length)];
      const next = /^ ?([\p{L}\p{Nd}]*)/u.exec(behind)![1];
      const isInATitle = (standsAlone !== undefined && !isSmall(next) && !AFTER_YEARS.test(next)) || (standsAlone === "on both sides" && !/\d (?:and|or) $/.test(before) && isName(/([\p{L}\p{Nd}]*) ?$/u.exec(before)![1]));
      const years = OF_SOMETHING_ELSE.test(before) ? null : read(groups, thisYear);
      const at: Span = [index, index + found.length];
      const ask = () => {
        if (!years) return;
        const { side, of } = sideOf(at, years.from.includes("same") && !years.to.includes("same"));
        const isLeftOut = side === "out";
        if (isLeftOut || side === "in") asked.push({ at, ...(isLeftOut ? leftOut(years, isUntilNow) : years), said: years, isExact: dates.every((group) => !groups[group]?.trim()), isAdded, isLeftOut, of });
      };
      if (isInATitle) inTitles.push({ at, ask });
      else ask();
      return "_".repeat(found.length);
    });
  }
  // Beside a period that is asked for stands another one, and no title: "COPD 2010-2020 and 2023-2025", "2010-2020 and 2023-2025 sleep papers". Behind a "plus" it may stand further away: "2010-2020 plus papers from 2023 to 2025". "NHANES 2005-2010 and since 2020" begins with a title, and so does "the 2010-2015 PLUS study since 2018".
  const areJoined = (between: string, other: number) => JOINS.test(between) && (/\d/.test(text[other]) || between.includes("plus"));
  const goesOn = ([start, end]: Span) => {
    const [plus, years] = (!/\bthe $/.test(text.slice(0, start)) && GOES_ON.exec(text.slice(end))) || [];
    return years !== undefined || asked.some(({ at: [next] }) => next >= end && (plus !== undefined || areJoined(text.slice(end, next), next)));
  };
  const isBeside = ({ at }: { readonly at: Span }) => goesOn(at) || asked.some(({ at: [other, end] }) => end <= at[0] && areJoined(text.slice(end, at[0]), other));
  for (let next; (next = inTitles.findIndex(isBeside)) >= 0; ) inTitles.splice(next, 1)[0].ask();
  const spans = (pattern: RegExp, side: Side = "in") => Array.from(rest.matchAll(pattern), ({ index, 0: found }): Span => [index, index + found.length]).filter((at) => sideOf(at, false).side === side);
  // "1500 calories" and "the 2015 guidelines" go on with a word of their own, and "the declaration of 1975" is a name.
  const endsAPhrase = ([start, end]: Span) => !/ of $/.test(rest.slice(0, start)) && parseInt(rest.slice(start, end), 10) >= 1900 && parseInt(rest.slice(start, end), 10) <= thisYear + 1 && (isSmall(/^ ?([\p{L}\p{Nd}]*)/u.exec(rest.slice(end))![1]) || goesOn([start, end]));
  const bare: AskedYears[] = [];
  const ranges = asked.filter(({ said: { from, to } }) => typeof from[0] === "number" && typeof to[0] === "number");
  for (const { index, 0: found, 1: date, 2: year } of rest.matchAll(whole(DATE + YEAR + COUNTED))) {
    const [before, start, end] = [rest.slice(0, index), index + date.length, index + found.length];
    const said = { from: [first(year)], to: [last(year)] };
    const one: AskedYears = { at: [start, end], ...said, said, isExact: true, isAdded: false, isLeftOut: false, of: null };
    const { side } = sideOf(one.at, false);
    // "2018 to 2020 and 2023" asks for that year as well.
    const isListed = ranges.some(({ at: [from, to] }) => JOINS.test(to <= index ? rest.slice(to, index) : rest.slice(end, from)));
    if (side === "in") (isListed && endsAPhrase(one.at) ? asked : bare).push(one);
    // "Except 2024" and "2024 should be excluded" leave out a year, and "without Larsen 2015" a paper.
    else if (side !== "allowed" && (endsAPhrase(one.at) || /^ (?:should|must|can|could|may) (?:be )?\ue005/u.test(rest.slice(end))) && isSmall(before.split(/[,\ue000-\ue009]|(?<!\p{L})(?:and|or|nor) /u).at(-1)!.replace(whole("years?|count(?:ing)?"), " ")) && !OF_SOMETHING_ELSE.test(before))
      asked.push({ ...one, at: [index, end], ...leftOut(said, false), isExact: date === "" && LEAVES_OUT_THE_YEAR.test(before), isLeftOut: true });
  }
  return { asked: asked.sort((a, b) => a.at[0] - b.at[0]), bare, vague: [...spans(RECENT), ...spans(OLDER, "out"), ...spans(DECADE), ...bare.map(({ at }) => at).filter(endsAPhrase)] };
}
