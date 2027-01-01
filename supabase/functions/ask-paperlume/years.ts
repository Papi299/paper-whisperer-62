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
  /** False for "March 2020" or "early 2020". A search knows whole years only. */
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
/** "March 2020", "early 2020", "01/2020". */
const DATE =
  "((?:(?:the )?(?:beginning|start|middle|end) of |(?:early|mid|late|spring|summer|autumn|fall|winter|q[1-4]|" +
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?|\\d{1,2}(?:st|nd|rd|th)?),? |\\d{1,2}[./]){0,3})";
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
/** "On" ends the phrase, or it begins a topic: "everything from 2023 on tirzepatide". */
const ONWARDS = "onwards?|forwards?|on(?= ?(?:$|[^ \\p{L}\\p{Nd}]))|(?:and|or) (?:later|newer|after|up|onwards?|beyond|more recent)";
const BACKWARDS = "(?:and|or) (?:older|earlier|before)";
const TO = `(?: ?[-/] ?| (?:to|thru|\u00e0|a|${TO_WORDS})${END_OF} | )`;
const PAPERS = "papers?|articles?|stud(?:y|ies)|publications?|trials?|rcts?|reviews?|literature|published|dated|c[ao]me out";
/** "The last two years of life" are not those of the papers. */
const OF_PAPERS = `(?! of (?!(?:${PAPERS}|research|evidence)(?![\\p{L}\\p{Nd}])))`;
const COUNTS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const COUNT = `(\\d{1,2}|${COUNTS.slice(1).join("|")})`;
const UNITS = "years?|yrs?|decades?";
const OLDER_THAN = `(?:older than|more than|over) ${COUNT}`;

/** A wish for years begins like this. */
export const BEGINS_YEARS = `(?:(?:${PAPERS}|all|only|just|from) ){0,3}(?:(?:${[AFTER, BEFORE, SINCE, UNTIL].join("|")}|from) ${THE}${DATE}${YEAR}|(?:the )?(?:last|past) (?:${COUNT} )?(?:${UNITS}))`;
/** The same, or a number of years. */
export const IS_OF_YEARS = `${BEGINS_YEARS}|${OLDER_THAN} (?:${UNITS})`;

const first = (year: string) => Number(year.slice(0, 4));
/** The last year of a decade. */
const last = (year: string) => first(year) + (year.endsWith("s") ? 9 : 0);
const yearsIn = (count = "one", unit: string) => (/^\d/.test(count) ? Number(count) : COUNTS.indexOf(count)) * (unit.startsWith("decade") ? 10 : 1);
const SAME: YearEnd = ["same"];

interface Form {
  readonly pattern: RegExp;
  /** What the groups of the pattern say, or null if that is not clear. */
  readonly read: (groups: readonly (string | undefined)[], thisYear: number) => Pick<AskedYears, "from" | "to"> | null;
  /** The groups that hold something more exact than a year. */
  readonly dates?: readonly number[];
  readonly isAdded?: true;
  /** Before a word that could be a topic, or behind a name in capitals, these may be part of a title, as in "the 2015 guidelines" and "NHANES 2005-2010". */
  readonly standsAlone?: "before it" | "on both sides";
}
const between = (from: string, to: string) => (first(from) <= last(to) ? { from: [first(from)], to: [last(to)] } : null);
/** In this order: what one of them has read is no longer there for the next. */
const FORMS: readonly Form[] = [
  // No span: the first year goes, and nothing shows which end the second one is.
  { pattern: whole(`(?:chang|switch|mov|replac|shift)\\p{L}* (?:from )?${YEAR} (?:to|by|with|into)(?= ${YEAR})`), read: () => null },
  { pattern: whole(`(?:extend|stretch|expand|widen)(?: [^ ,.;]+){0,6} to ${THE}${YEAR}`), isAdded: true, read: ([year]) => between(year!, year!) },
  { pattern: whole(`(?:${AFTER}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], read: ([date, year]) => ({ from: date ? [last(year!), last(year!) + 1] : [last(year!) + 1], to: SAME }) },
  { pattern: whole(`(?:${BEFORE}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], read: ([date, year]) => ({ from: SAME, to: date ? [first(year!) - 1, first(year!)] : [first(year!) - 1] }) },
  { pattern: whole(`(?:(?:${FROM}|between|${SINCE}) )?${THE}${DATE}${YEAR}(?: right| all the way)?${TO}(?:(last year)|(?:the )?(?:now|today|date|present(?: day)?|this year))`), dates: [0], read: ([, year, isLast], thisYear) => ({ from: [first(year!)], to: isLast ? [thisYear - 1] : [null, thisYear] }) },
  { pattern: whole(`(?:${FROM}|between|during|in|von|zwischen|de|entre|${SINCE}) ${THE}${DATE}${YEAR}${TO}${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], read: ([, from, , to]) => between(from!, to!) },
  { pattern: whole(`(?:between|zwischen|entre)${START_OF} ${THE}${DATE}${YEAR} (?:and|und|y|et)${END_OF} ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], read: ([, from, , to]) => between(from!, to!) },
  { pattern: whole(`${DATE}${YEAR}${TO}${THE}${DATE}${YEAR}${COUNTED}`), dates: [0, 2], standsAlone: "on both sides", read: ([, from, , to]) => between(from!, to!) },
  // "2015, 2016 and 2017", or "the 1980s and 1990s". No limit has only the first and the last of them.
  {
    pattern: whole(`((?:${ANY_YEAR}, )*${ANY_YEAR},? (?:and|or) ${ANY_YEAR})${COUNTED}`),
    standsAlone: "on both sides",
    read: ([list]) => {
      const years = list!.match(/\d{4}s?/g)!.sort();
      return years.every((year, n) => n === 0 || first(year) === last(years[n - 1]) + 1) ? between(years[0], years.at(-1)!) : null;
    },
  },
  // "2015-20". A number up to twelve may be a month.
  { pattern: whole(`(?:(?:from|between|during|in|${SINCE}) )?${YEAR}[ /](1[3-9]|[2-9]\\d)${COUNTED}`), standsAlone: "on both sides", read: ([from, to]) => between(from!, from!.slice(0, 2) + to!) },
  { pattern: whole(`(?:(?:${FROM}|${SINCE}) )?${YEAR}(?: (?:${ONWARDS})|\\+|${AS_THE} (?:${FIRST_ONE}))|(?:${SINCE}) ${THE}${DATE}${YEAR}`), dates: [1], read: ([from, , since]) => ({ from: [first((from ?? since)!)], to: SAME }) },
  { pattern: whole(`${YEAR}(?: (?:${BACKWARDS})|${AS_THE} (?:${LAST_ONE}))|(?:${UNTIL}) ${THE}${DATE}${YEAR}${COUNTED}`), dates: [1], read: ([to, , until]) => ({ from: SAME, to: [last((to ?? until)!)] }) },
  // "Published by 2018" may have 2018 in it or not.
  { pattern: whole(`(?<=(?:published|appeared|available|out) )by( (?:the )?end of)? ${THE}${DATE}${YEAR}`), dates: [1], read: ([end, , year]) => ({ from: SAME, to: end ? [last(year!)] : [last(year!), first(year!) - 1] }) },
  // "Papers from 2020" can be those of 2020, or those since then. "From the 1990s" are those of ten years.
  { pattern: whole(`${FROM} ${THE}${DATE}${YEAR}${COUNTED}`), dates: [0], standsAlone: "before it", read: ([, year]) => ({ from: [first(year!)], to: year!.endsWith("s") ? [last(year!)] : [last(year!), "same"] }) },
  { pattern: whole(`(?:(?:${PAPERS}) (?:(?:in|during|of) )?|\ue009 ?(?:(?:in|during) )?)${THE}${DATE}${YEAR}${COUNTED}|${YEAR} (?:only|papers|articles|publications)`), dates: [0], standsAlone: "before it", read: ([, year, other]) => between((year ?? other)!, (year ?? other)!) },
  // "Until today" ends nowhere.
  { pattern: whole(`(?:${TO_WORDS}) (?:(last year)|(?:the )?(?:now|today|present(?: day)?|this year))`), read: ([isLast], thisYear) => ({ from: SAME, to: isLast ? [thisYear - 1] : [null, thisYear] }) },
  { pattern: whole(`(?<!(?:the|past) )last year${OF_PAPERS}`), read: (_, thisYear) => between(String(thisYear - 1), String(thisYear - 1)) },
  { pattern: whole("this year"), read: (_, thisYear) => ({ from: [thisYear], to: [thisYear, null, "same"] }) },
  // "The last five years" begin four or five years ago. "The last years" may be any number.
  { pattern: whole(`(?:last|past) (?:${COUNT} )?(${UNITS})${OF_PAPERS}`), read: ([count, unit], thisYear) => (count || !unit!.endsWith("s") ? { from: [0, 1].map((n) => thisYear - yearsIn(count, unit!) + n), to: ["same", null, thisYear] } : null) },
  { pattern: whole(`(?<=(?:^|(?:${PAPERS}|(?:any|every)thing|[\ue000-\ue009])(?: (?:that|which) (?:is|are))?) ?)${OLDER_THAN} (${UNITS})(?: ago| old)?`), read: ([count, unit], thisYear) => ({ from: SAME, to: [0, 1].map((n) => thisYear - yearsIn(count, unit!) - n) }) },
];
/** Such a wish speaks of one end only: "start in 2003 instead" keeps the last year. "Last year" alone is the one that has just gone. */
export const IS_ONE_END = new RegExp(`^(?!last year$)(?:start|begin|end|stop|cap|${FIRST_ONE}|${LAST_ONE})(?!\\p{L}*ly)|.(?:${FIRST_ONE}|${LAST_ONE})$`, "u");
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
/** The year is of something else: of a diagnosis, a treatment, or the data. "Trials conducted since 2020" may mean the papers. */
const OF_SOMETHING_ELSE = new RegExp(
  `(?<![\\p{L}\\p{Nd}])(?:(?:born|diagnos\\p{L}+|treated|enrol\\p{L}+|recruit\\p{L}+|followed|admitted|hospitali[sz]\\p{L}+|operated|collected|(?<!(?:${PAPERS}) )(?:conducted|performed))(?: [^ ,.;\ue004]+){0,4}|data|cohorts?) $`,
  "u",
);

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
function leftOut({ from, to }: Pick<AskedYears, "from" | "to">): Pick<AskedYears, "from" | "to"> {
  const moved = (end: YearEnd, by: number) => end.filter((year) => typeof year === "number").map((year) => year + by);
  if (to.includes("same")) return { from: SAME, to: moved(from, -1) };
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
  let rest = text;
  for (const { pattern, read, dates = [], standsAlone, isAdded = false } of FORMS) {
    rest = rest.replace(pattern, (found: string, ...more: unknown[]) => {
      const index = more.find((value): value is number => typeof value === "number")!;
      const groups = more.slice(0, more.indexOf(index)) as (string | undefined)[];
      const [before, behind] = [text.slice(0, index), text.slice(index + found.length)];
      const next = /^ ?([\p{L}\p{Nd}]*)/u.exec(behind)![1];
      const isInATitle = (standsAlone !== undefined && !isSmall(next) && !AFTER_YEARS.test(next)) || (standsAlone === "on both sides" && isName(/([\p{L}\p{Nd}]*) ?$/u.exec(before)![1]));
      const years = isInATitle || OF_SOMETHING_ELSE.test(before) ? null : read(groups, thisYear);
      const at: Span = [index, index + found.length];
      if (years) {
        const { side, of } = sideOf(at, years.from.includes("same") && !years.to.includes("same"));
        const isLeftOut = side === "out";
        if (isLeftOut || side === "in") asked.push({ at, ...(isLeftOut ? leftOut(years) : years), said: years, isExact: dates.every((group) => !groups[group]?.trim()), isAdded, isLeftOut, of });
      }
      return "_".repeat(found.length);
    });
  }
  const spans = (pattern: RegExp, side: Side = "in") => Array.from(rest.matchAll(pattern), ({ index, 0: found }): Span => [index, index + found.length]).filter((at) => sideOf(at, false).side === side);
  const bare = spans(whole(YEAR + COUNTED));
  // "1500 calories" and "the 2015 guidelines" go on with a word of their own, and "the declaration of 1975" is a name.
  const endsAPhrase = ([start, end]: Span) => !/ of $/.test(rest.slice(0, start)) && Number(rest.slice(start, end)) >= 1900 && Number(rest.slice(start, end)) <= thisYear + 1 && isSmall(/^ ?([\p{L}\p{Nd}]*)/u.exec(rest.slice(end))![1]);
  const yearAt = (at: Span): AskedYears => {
    const said = { from: [first(rest.slice(...at))], to: [last(rest.slice(...at))] };
    return { at, ...said, said, isExact: true, isAdded: false, isLeftOut: false, of: null };
  };
  return { asked: asked.sort((a, b) => a.at[0] - b.at[0]), bare: bare.map(yearAt), vague: [...spans(RECENT), ...spans(OLDER, "out"), ...spans(DECADE), ...bare.filter(endsAPhrase)] };
}
