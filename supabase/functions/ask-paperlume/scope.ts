/**
 * ask-paperlume — does a proposal go the way the user asked?
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C1). Pure.
 *
 * A proposal can be valid in every part and still do the opposite of the message, or more
 * than the message asked for. Three checks compare the search before and after, and the
 * words of the message, before anything is searched:
 *
 *  1. {@link unclearTerms}: a term has a sign that can be read in two ways, such as
 *     "ER + breast cancer". Nobody can say what it would find, so it is neither searched
 *     nor offered.
 *  2. {@link againstTheMessage}: a term is required although the message leaves it out, or
 *     left out although the message asks for it, or leaves nothing out at all. Or the
 *     message says "no" or "not" near a new term, and its words do not show of what. The
 *     same holds for a limit: "not by Larsen" asks for no paper of Larsen, and "nothing
 *     before 2018" for none that is older.
 *  3. {@link unasked}: something leaves the search, changes it or makes it wider, or a
 *     sign picks out a group, and the message does not speak of it. "Only since 2020"
 *     takes no topic away, and "breast cancer" is not "ER+ breast cancer".
 *
 * What fails 2. or 3. may still be meant, in words that are not known here. So it is not
 * run by itself: the user sees what would be searched, left out and taken away, and decides.
 *
 * No topic, marker or disease is named in this file. It knows the small words that leave
 * something out, and looks where the message names a term. They are a closed list, in the
 * languages in which `signs.ts` reads a sign. In any other, an exclusion is shown first.
 */
import { termKey, type ConceptRole, type LocalLimit, type LocalLimitKind, type OpenLimit, type OpenLimitKind, type SearchConcept, type SearchTerm, type StudyDesign, type UnsupportedKind } from "../_shared/librarySearch/contract.ts";
import type { SearchState } from "../_shared/librarySearch/state.ts";
import { asComparable, SMALL_WORDS, unclearSigns, unspokenSigns } from "./signs.ts";
import { animalIn, asksToLeaveOutAnimals } from "./wishes.ts";

/** The terms of a search with a sign that can be read in two ways. */
export const unclearTerms = (state: SearchState): string[] => state.plan.concepts.flatMap(({ alternatives }) => alternatives.map(({ text }) => text).filter((text) => unclearSigns(text) !== null));

// ── The words that leave something out ─────────────────────────────────────

/** They leave out what stands behind them. */
const LEAVES_OUT =
  "exclud(?:e|ing)|excl\\.?|(?:exclusion|exception) of|omit(?:ting)?|without|except(?: for)?|barring|(?:other|rather) than|instead of|(?:apart|aside) from|no(?! longer)|none|nothing|(?:any|every)thing but|all but|(?:but|and) not|not about|avoid|" +
  "(?:aber|und) nicht|(?:mais|et) (?:pas|non)|\u05d0\u05d1\u05dc \u05dc\u05d0|\u05d5\u05dc\u05d0|ohne|ausser|au\u00dfer|kein\\p{L}{0,2}|sin|excepto|salvo|excluy\\p{L}+|excluir|sans|sauf|exclu(?:ez|re|ant)|\u05d5?(?:\u05d1\u05dc\u05d9|\u05dc\u05dc\u05d0|\u05dc\u05de\u05e2\u05d8|\u05dc\u05d4\u05d5\u05e6\u05d9\u05d0)";
/** They take it out of the search as it stands, be it a topic or an exclusion. */
const TAKES_AWAY =
  "remove|delete|never mind|drop(?! (?:in|out)(?![\\p{L}\\p{Nd}]))|skip|ignore|disregard|hide|forget(?: about)?|discard|undo|cancel|lift|get rid of|(?:leave|leaving|take|filter|throw|screen) out|stop (?:showing|giving|listing|including)(?: (?:me|us))?";
/** They may say something else than that it is left out: "statins do not work". */
const NOT = "not|never|no longer|non|neither|nor|nicht|nie|pas|ni|\u05d5?(?:\u05dc\u05d0|\u05d0\u05d9\u05df|\u05d0\u05dc)";
/** But not with one of these: "I do not want", "should not include". */
const WANTED = "want|need|wish|show|see|include|have|list|give|bring|return|contain|mention|care about|(?:look|search)(?:ing)? for|interested in";
/** They may also name a topic, or say what the library has: "D-dimer to exclude embolism", "how to avoid surgery", "removing the appendix", "there is nothing on it yet". */
const MAY_LEAVE_OUT =
  "(?:there (?:is|are|was|were)|(?:is|are|was|were) there|(?:i|we) (?:have|had|see|got))(?: \\p{L}+)? (?:no|nothing|none|not)|(?:i|we) (?:do|did|have|had|can|could) not (?:have|had|got|see|seen)|" +
  `(?<!(?<![\\p{L}\\p{Nd}])(?:want|wants|like|love|need|wish|prefer|sure|try|trying|remember|have|going) )to (?:exclude|omit|avoid|rule out|${TAKES_AWAY})|(?:that|which|who) (?:ha(?:ve|s|d) )?(?:excluded|omitted)|excludes|omits|` +
  "(?<!(?:^|[,.;:!?\\n]|(?<![\\p{L}\\p{Nd}])(?:and|but|please|should|must)) ?)avoid|avoid(?:s|ing)|(?:when|how|why|whether|if) not|rul(?:e|es|ed|ing) out|eliminat(?:e|es|ed|ing)|besides|(?:remov|delet|dropp|skipp|ignor|forgett|discard|cancel|lift)ing|(?:taking|filtering) out";
/** They stand behind what they leave out: "ER+ should be excluded", "take ER+ out". A bare "out" does so only right behind it: "patients who drop out". */
const IS_OUT =
  "(?:(?:to )?be )?(?:excluded|omitted)|(?:to )?be (?:removed|dropped|ignored|skipped|avoided)|(?:left|taken|filtered) out|unwanted|irrelevant|(?<!(?:may|might|could) )not (?:(?:to )?be )?(?:wanted|needed|necessary|required|included|relevant|interesting|of (?:any )?interest)|of no interest|can go(?! )|" +
  "(?<=(?<![\\p{L}\\p{Nd}])(?:leave|leaving|keep|keeping|take|taking|filter|throw|screen) [^,;.!?\\n\ue000-\ue007]{1,80} )(?<!(?:drop|dropped|burn|burned|carry|carried|find|turn|work|rule|ruled) )out|ausschlie(?:\u00df|ss)en|ausgeschlossen|weglassen|raus|excluid[oa]s?|exclue?s?";

/** The same, or what a study did: "women who had their ovaries removed". */
const MAY_BE_OUT = "removed|dropped|ignored|skipped|avoided";

/** "Not just ER+" leaves nothing out, and gives ER+ up. */
const NOT_ONLY = `(?:${NOT}) (?:only|just|necessarily|merely|(?:limited|restricted) to)`;
/** "Exclude papers that do not mention ER+" asks for ER+. */
const TWICE =
  `(?:${TAKES_AWAY}|exclud(?:e|ing)|omit(?:ting)?|no|nothing|without|(?:${NOT}) (?:${WANTED}))` +
  "(?: (?:the|any|all|those|these|everything|anything|papers?|articles?|stud(?:y|ies)|trials?|patients?|people|that|which|who|are|is|were|was|do|does|did|have|has)){0,6} " +
  "(?:(?:not|never|without)(?! (?:only|just|all|both|every)(?![\\p{L}\\p{Nd}]))|non(?= randomi[sz]))";
/** Nor does an exclusion that is taken back, a comparison, what stays when everything else goes, and a "no" that answers. */
const LEAVES_NOTHING_OUT = [
  TWICE,
  `(?:${NOT}|${TAKES_AWAY}|stop|no|without)(?: (?:to|the|my|any|all|be|need|want|wish|mean|like|have|what|i|said|about|that|this|an)){0,5} (?:exclud(?:e|ing)|exclusions?(?: of)?|(?:leaving|taking|filtering) out|${TAKES_AWAY})`,
  `(?:${NOT})(?: \\p{L}+)? f(?:i|ou)nd|f(?:i|ou)nd nothing|(?:${NOT}) (?:without|both|all|every)`,
  "with(?: and| or| and/or|/) ?without|(?:vs\\.?|versus|or|compared (?:with|to)) (?:no(?= )|none)",
  `(?:${TAKES_AWAY}|clear|reset|exclud(?:e|ing)) (?:everything|anything|all(?: \\p{L}+)?) (?:but|except(?: for)?|other than|apart from)`,
  "no matter|nothing but|no(?= ?[,.:;!]| (?:i|it)(?![\\p{L}\\p{Nd}]))",
].join("|");
/** Here something begins that is asked for, whatever was left out before. */
const BEGINS =
  "but|aber|sondern|pero|sino|mais|\u05d0\u05d1\u05dc|(?:only|just|solely)(?! ?(?:$|[.,;:!?)\\n]|please))|now|(?:i|we) (?:want|need|prefer|would like)|i'd like|" +
  "(?<=(?:^|,|\\b(?:and|then|please)) ?)(?:find|show|search|look|give|get|list|include|add|keep|focus|restrict|limit|try|with|what|which|who|how|where|is there|are there|do i|(?:can|could) (?:you|i))";
const AND = /[,/&]|(?<![\p{L}\p{Nd}_])(?:and|or|nor|und|oder|et|ou|y)(?![\p{L}\p{Nd}_])/u;
const LINKS = / (?:in(?! (?:vitro|vivo|silico|situ) )|on|of|for|with|from|by|about|to|after|during|among|between|f\u00fcr|bei|mit|von|en|con|de|para|avec|chez|pour) /;
const AUXILIARY = "is|are|was|were|do|does|did|has|have|had|can|could|may|might|must|shall|should|will|would|need";

/** Words that may stand between a word that leaves out and what it leaves out. */
const PASSES = new Set([
  ...SMALL_WORDS,
  ...("i i'd i'm please about regarding concerning covering involving including containing contain contains describing investigating studying using mention mentions mentioning mentioned word words term terms which whose where every other another either even " +
    "involve involves cover covers address addresses discuss discusses describe describes investigate investigates examine examines deal deals dealing focus focuses focused focusing related relating look looks looking see " +
    "part parts topic topics thing things concept concepts first second following " +
    "being does there anything everything something ones need take taking leave leaving filter filtering keep paper papers article articles study studies publication publications report reports record records result results research literature data trial trials case cases " +
    "patient patients people person persons participant participants subject subjects individual individuals").split(" "),
]);
/** They may follow a term that is named as a whole: "drop appetite, since ...". */
const FOLLOWS = /^(?:since|because|again|instead|altogether|completely|entirely|now|search|filter)$/;
const areSmall = (text: string) => text.split(/[^\p{L}\p{Nd}_+'-]+/u).every((word) => word === "" || PASSES.has(word));

type LimitKind = OpenLimitKind | LocalLimitKind;
const NUMBERS = "\\d{1,2}(?:(?: to | and | ?- ?)\\d{1,2})?";
const OR_MORE = "(?: (?:and|or) (?:older|younger|over|above|under|below))";
/** An age, and no year of publication. "Papers older than 10 years" and "over 10 years ago" have one. */
const AGES =
  "(?:old|young)er (?:patients?|people|persons?|participants?|individuals?|subjects?|adults?|(?:wo)?men|children|age)|" +
  `(?:(?<!(?<![\\p{L}\\p{Nd}])(?:papers?|articles?|stud(?:y|ies)|publications?|trials?|reviews?|results?|(?:any|every|no)thing) )(?:old|young)er than|over|under|above|below|between|aged?) ${NUMBERS}(?! ?(?:papers|years? ago))(?: years?(?: old| of age)?)?${OR_MORE}?|` +
  `${NUMBERS} years?(?: old| of age|${OR_MORE})`;
/** The words in which a message speaks of a limit. Any of them will do for any change of it. */
const LIMIT_WORDS: Readonly<Record<LimitKind, string>> = {
  years: "(?:(?:before|after|since|until|from|between) )?(?:1[5-9]|20)\\d\\d|years?|decades?|century|dates?|dated|since|until|recent|latest|(?:old|new)(?:er|est)|(?:any|all) time|time (?:periods?|frames?|spans?|ranges?|limits?)",
  study_design: "trials?|rcts?|randomi[sz]\\p{L}+|reviews?|meta ?analys[ei]s|systematic|observational|case (?:reports?|series)|guidelines?|designs?|(?:study|publication) types?|(?:types?|kinds?) of (?:stud(?:y|ies)|papers?)",
  indexed_age: `ages?|aged|adults?|child(?:ren)?|pa?ediatric\\p{L}*|adolescen\\p{L}+|teen\\p{L}*|infants?|newborns?|neonat\\p{L}+|elderly|older|young\\p{L}*|kids?|minors?|seniors?|boys?|girls?|${AGES}`,
  notes: "notes?|annotat\\p{L}+",
  authors: "authors?|anyone|anybody|whoever",
  journals: "journals?",
  projects: "projects?",
  tags: "tags?",
  keywords: "keywords?",
  assigned_study_types: "types?",
  selection: "selection|selected|(?:all|other) papers|library",
};
const YEAR = "(?:1[5-9]|20)\\d\\d";
/** They ask for the years from one on, and up to one. */
const SINCE =
  `(?:since|after|from|(?:newer|later) than|starting (?:in|from|with)|seit|ab|nach|desde|despu[e\u00e9]s de|depuis|apr[e\u00e8]s|\u05de\u05d0\u05d6|\u05d0\u05d7\u05e8\u05d9) ${YEAR}|${YEAR} (?:on|onwards?|(?:and|or) (?:later|newer|after))|` +
  "(?:last|past) (?:(?:\\p{L}+|\\d+) )?(?:years?|decades?)";
const UNTIL = `(?:until|till|before|up to|through|prior to|(?:older|earlier) than|bis|vor|hasta|antes de|jusqu'en|avant|\u05e2\u05d3|\u05dc\u05e4\u05e0\u05d9) ${YEAR}|${YEAR} (?:and|or) (?:older|earlier|before)`;
/** The words for what a limit asks for. The first ones that a message has count. */
const DESIGN_WORDS: Readonly<Record<StudyDesign, readonly string[]>> = {
  randomized_controlled_trial: ["rcts?|randomi[sz]\\p{L}+(?: controlled)?(?: clinical)?(?: trials?)?", "trials?"],
  clinical_trial: ["clinical trials?", "trials?"],
  observational_study: ["observational"],
  systematic_review: ["systematic(?: reviews?)?", "reviews?"],
  meta_analysis: ["meta ?analys[ei]s"],
  review: ["(?<!systematic )reviews?", "reviews?"],
  case_report: ["case (?:reports?|series)"],
  practice_guideline: ["guidelines?"],
};
const CHILD = "child(?:ren)?|pa?ediatric\\p{L}*|kids?|minors?|infants?|newborns?|neonat\\p{L}+|adolescen\\p{L}+|teen\\p{L}*|boys?|girls?";
const ADULT = "adults?|elderly|seniors?|older (?:patients?|people|persons?|individuals?)";
/** All of them, but only where a word takes them away: "without any restriction", but not "dietary restriction". */
const LIMITS = "filters?|limits?|restrictions?|constraints?|criteria|criterion|conditions?";
const ANY_LIMIT = `(?:${TAKES_AWAY}|no|without|clear|reset|change|any|all|these|those|the|other)(?: \\p{L}+){0,2} (?:${LIMITS})|everything(?= ?(?:$|[.,;:!?)\\n]|again|please))`;

// ── Reading a message ──────────────────────────────────────────────────────

/** A mark in the text in place of such a word. None of them can be typed: the characters are taken out of the message first. */
const MARK = { out: "\ue000", away: "\ue001", not: "\ue002", may: "\ue003", in: "\ue004", isOut: "\ue005", mayBeOut: "\ue006", notOnly: "\ue007" } as const;
const ANY_MARK = /[\ue000-\ue007]/u;
/** With one of these, what stands behind is or may be left out. */
const DENIES: readonly string[] = [MARK.out, MARK.away, MARK.not, MARK.may];
const whole = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{Nd}_])(?:${pattern})(?![\\p{L}\\p{Nd}_])`, "gu");
/** Behind a word that leaves out, and before what it leaves out. */
const STILL = `(?<=[${MARK.out}${MARK.away}](?: (?:the|these|those|all|any|following|topics?|terms?|words?|papers?|articles?|stud(?:y|ies)|trials?|that|which|are|is|about|on|in|with|of|for)){0,5})`;
/** In this order: what one of them has replaced is no longer there for the next. */
const WORDS: readonly (readonly [RegExp, string])[] = [
  [whole(NOT_ONLY), MARK.notOnly],
  [whole(LEAVES_NOTHING_OUT), MARK.in],
  [whole(MAY_LEAVE_OUT), MARK.may],
  [whole(`(?:${NOT})(?: (?:to|be|really|any|me)){0,2} (?:${WANTED})`), MARK.out],
  [whole(IS_OUT), MARK.isOut],
  [whole(MAY_BE_OUT), MARK.mayBeOut],
  [whole(TAKES_AWAY), MARK.away],
  [whole(LEAVES_OUT), MARK.out],
  [whole(NOT), MARK.not],
];
const MARKED: typeof WORDS = [
  ...WORDS,
  // "Exclude only ER+", "no papers that are only on mice" and "exclude: ER+" go on. "No reviews only ER+" does not.
  [new RegExp(`${STILL} (?:only|just|solely)(?= )|${STILL} ?[:\\n]`, "gu"), ""],
  // "Exclude ER+, since 2020" begins something new.
  [new RegExp(`,(?= (?:${SINCE}|${UNTIL})(?![\\p{L}\\p{Nd}_]))`, "gu"), MARK.in],
  [whole(BEGINS), MARK.in],
  [/[;!?()\n]|[.:](?= |$)/gu, MARK.in],
];

/** What a message says right behind a term that it gives up, and right before one: "ER+ is too narrow", "HER2+ was a typo", "change ER+ to ER-", "ER+ -> ER-". */
const IS_WRONG = new RegExp(`^(?: \\p{L}+){0,2} (?:(?:is|are|was|were) )?(?:(?<=(?:is|are|was|were) )(?:too|wrong|an? (?:typo|mistake|error)|unnecessary)|${MARK.not} (?:what|right|correct|it)|->)(?![\\p{L}\\p{Nd}])`, "u");
const SWITCHED = /(?<![\p{L}\p{Nd}])(?:chang(?:e|ing)|replac(?:e|ing)|swap(?:ping)?|switch(?:ing)?|exchang(?:e|ing))(?: (?:the|from|topic|term|word))* $/u;
/** "ER+ tumours should not appear" says nothing clear of ER+, and "ER+ tumours that do not respond" speaks of something else. */
const IS_DENIED = new RegExp(`^((?: [^ ,]+){0,2}) (?:${AUXILIARY}) ${MARK.not}`, "u");
/** "Doesn't semaglutide help?" is a question. */
const ASKS = new RegExp(`(?:^|${MARK.in} ?|why )(?:${AUXILIARY}) $`, "u");

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A word in either number. */
const inAnyNumber = (word: string) => (/\p{L}{3}(?:y|ies)$/u.test(word) ? `${escaped(word.replace(/(?:y|ies)$/, ""))}(?:y|ies)` : `${escaped(word.replace(/(?<=\p{L}{2}[^su])s$/u, ""))}s?`);
/** "NO donors" are about nitric oxide, but not in a message that is all capitals. "Don't" is "do not", and the points of a list are parts of a sentence. */
const comparable = (text: string, isTerm = false) =>
  asComparable((isTerm || /\p{Ll}/u.test(text) ? text.replace(/(?<![\p{L}\p{Nd}])NO(?![\p{L}\p{Nd}])/gu, "nitricoxide") : text).replace(/(?<![\p{L}\p{Nd}])w\/o(?![\p{L}\p{Nd}])/giu, "without").replace(/ ?(?:->|\u2192) ?/g, " -> "))
    .replace(/\bcan(?:not|'?t)\b/g, "can not").replace(/\bwon'?t\b/g, "will not").replace(/\b(do|does|did|is|are|was|were|has|have|had|could|should|would|must|need)n'?t\b/g, "$1 not")
    .replace(/\s*\n\s*(?:[-*\u2022\u00b7]|\d{1,2}[.)]) +/g, ", ");

/** What a message says of a term: it asks for it, leaves it out, or nobody can tell from its words. */
type Side = "in" | "out" | "unclear";
/** What several places say together. */
function sideOfAll(sides: readonly Side[]): Side | null {
  if (sides.length === 0) return null;
  const isAskedFor = sides.includes("in");
  return isAskedFor === sides.includes("out") ? "unclear" : isAskedFor ? "in" : "out";
}
type Span = readonly [start: number, end: number];
/** One place where it names the term. */
interface Place {
  readonly side: Side;
  /** It speaks of taking the term out of the search, whatever it does there. */
  readonly isGivenUp: boolean;
  /** It is not the beginning of something longer: "exclude sleep apnea" does not leave out sleep. */
  readonly isWhole: boolean;
}

class Message {
  /** The message as it can be compared, the same without the terms of several words, and the same with the marks. */
  readonly text: string;
  private readonly apart: string;
  private readonly marked: string;
  /** Where it names a term of the search, and where it speaks of a limit. */
  private readonly terms: readonly Span[];
  private readonly limits: readonly Span[];

  /** A word that is part of a term leaves nothing out: "migraine without aura". */
  constructor(message: string, terms: readonly string[]) {
    let text = comparable(message.replace(/[\ue000-\ue007]/gu, " "));
    const anyWord = new RegExp(WORDS.map(([{ source }]) => source).join("|"), "u");
    const known = [...new Set(terms.map((term) => comparable(term, true)))].filter((term) => !SMALL_WORDS.has(term)).sort((a, b) => b.length - a.length);
    for (const term of known) if (anyWord.test(term)) text = text.replace(this.pattern(term), (found) => found.replace(/ /g, "_"));
    this.text = text;
    this.apart = known.reduce((rest, term) => (term.includes(" ") ? rest.replace(this.pattern(term), " ") : rest), text);
    this.marked = MARKED.reduce((marked, [pattern, mark]) => marked.replace(pattern, mark), text);
    this.terms = known.flatMap((term) => this.spans(this.pattern(term)));
    this.limits = this.spans(whole(`${Object.values(LIMIT_WORDS).join("|")}|${LIMITS}`)).filter(([start, end]) => !areSmall(this.marked.slice(start, end)));
  }

  private pattern = (term: string) => new RegExp(`(?<![\\p{L}\\p{Nd}_])${term.split(" ").map(inAnyNumber).join("[ _]")}(?![\\p{L}\\p{Nd}_]${/[+-]$/.test(term) ? "" : "|[+-](?![\\p{L}\\p{Nd}])"})`, "gu");
  private spans = (pattern: RegExp): Span[] => Array.from(this.marked.matchAll(pattern), ({ index, 0: found }) => [index, index + found.length] as const);

  /** Whether the message leaves something out, in a word that says nothing else. */
  get leavesOut(): boolean {
    return new RegExp(`[${MARK.out}${MARK.away}]|[\\p{L}\\p{Nd}][^${MARK.in}]*${MARK.isOut}`, "u").test(this.marked);
  }
  /** Whether it has any such word. */
  get denies(): boolean {
    return this.leavesOut || [MARK.not, MARK.may, MARK.mayBeOut].some((mark) => this.marked.includes(mark));
  }

  /** What one place says, from what stands before and behind it. */
  private read([at, end]: Span): Place {
    const [before, behind] = [this.marked.slice(0, at), this.marked.slice(end)];
    const next = /^[ -]([\p{L}\p{Nd}][^ ]*)/u.exec(behind)?.[1];
    const isWhole = next === undefined || PASSES.has(next) || FOLLOWS.test(next) || /[+-]$/.test(this.marked.slice(at, end));
    let last = before.length - 1;
    while (last >= 0 && !ANY_MARK.test(before[last])) last -= 1;
    const [mark, part] = [before[last] ?? MARK.in, before.slice(last + 1)];
    // "No mice, dogs instead" and "no reviews, trials only": the last part takes the place of what is left out.
    const takesThePlace = AND.test(part) && /^[^,\ue000-\ue007]*\b(?:instead|only|(?:is|are) (?:fine|ok|okay|welcome|allowed))\b/u.test(behind);
    if (DENIES.includes(mark) && !takesThePlace) {
      const object = this.objectOf(last, at);
      const side = this.sideBehind(mark, part, object && part.slice(object.end - last - 1), object?.isLimit ?? false, mark === MARK.not && ASKS.test(before.slice(0, last)));
      // "Don't leave ER+ out" says it twice.
      const isTwice = side === "out" && areSmall(part) && /^[^,\ue000-\ue007]*\ue005/u.test(behind);
      return { side: isTwice ? "unclear" : side, isGivenUp: mark === MARK.away && (side === "out" || object === null), isWhole };
    }
    const isGivenUp = (mark === MARK.notOnly && areSmall(part.split(AND).at(-1) ?? "")) || IS_WRONG.test(behind) || SWITCHED.test(before) || (/ from (?:the )?$/.test(` ${before}`) && /^(?: \p{L}+){0,2} to /u.test(behind));
    return { side: this.sideBefore(end, part, behind), isGivenUp, isWhole };
  }

  /** What a word that leaves out speaks of: the first thing behind it that the search or a limit knows, with only small words between. */
  private objectOf(word: number, until: number): { readonly end: number; readonly isLimit: boolean } | null {
    const first = (spans: readonly Span[]) => spans.filter(([start]) => start > word && start < until).sort((a, b) => a[0] - b[0] || b[1] - a[1])[0];
    const [term, limit] = [first(this.terms), first(this.limits)];
    const isLimit = term === undefined || (limit !== undefined && limit[0] < term[0]);
    const found = isLimit ? limit : term;
    return found !== undefined && found[1] <= until && areSmall(this.marked.slice(word + 1, found[0])) ? { end: found[1], isLimit } : null;
  }

  /**
   * The side of a term behind a word that leaves something out. `part` is what stands between,
   * and `rest` what of it stands behind the object of that word.
   */
  private sideBehind(mark: string, part: string, rest: string | null, isLimit: boolean, isQuestion: boolean): Side {
    if (areSmall(part)) return mark === MARK.may || (isQuestion && part.trim() === "") ? "unclear" : "out";
    // "Statins do not work, ER+ tumours" is over at the comma.
    if (rest === null && mark === MARK.not && part.includes(",")) return "in";
    const between = rest ?? part;
    const isListed = AND.test(between) && areSmall(between.split(AND).at(-1) ?? "");
    // "Without chemotherapy for ER+ cancer" leaves out the chemotherapy. "No benefit of surgery" and "no women with ER+ tumours" are not clear.
    if (!isListed) return rest === null || / with /.test(rest) ? "unclear" : "in";
    // "Nothing before 2018, sleep" is over as well.
    if (isLimit && between.includes(",") && /(?:\d{4}|(?:old|new)er)$/.test(part.slice(0, part.length - between.length).trimEnd())) return "in";
    // A list goes on: "no mice, rats or dogs", "no in vitro and animal studies". But "no reviews, sleep" can be read in two ways.
    const isOneList = / (?:and|or) /.test(between) || (rest !== null && !isLimit && mark !== MARK.not);
    return isOneList && !LINKS.test(between) && mark !== MARK.may && (rest !== null || mark !== MARK.not) ? "out" : "unclear";
  }

  /** The side of a term that no such word stands before. */
  private sideBefore(end: number, part: string, behind: string): Side {
    if (/^(?: (?:papers?|articles?|stud(?:y|ies)|ones))? out(?= ?(?:$|[,\ue000-\ue007]|please))/u.test(behind)) return areSmall(part.split(AND).at(-1) ?? "") ? "out" : "unclear";
    const [, until, mark] = /^([^\ue000-\ue007]*)([\ue005\ue006])/u.exec(behind) ?? [];
    if (until === undefined) {
      const between = IS_DENIED.exec(behind)?.[1];
      return between === undefined || between.split(" ").some((word) => SMALL_WORDS.has(word)) ? "in" : "unclear";
    }
    // "Breast cancer, ER+ excluded" leaves out the last part only, and "mice, rats and dogs excluded" the whole list.
    if (until.includes(",") && !/ (?:and|or) [^,]*$/.test(until)) return "in";
    const nearer = [...this.terms, ...this.limits].filter(([start, stop]) => start >= end && stop <= end + until.length && !areSmall(this.marked.slice(start, stop)));
    if (nearer.length > 0 && !AND.test(until)) return / with /.test(until) ? "in" : "unclear";
    return mark === MARK.mayBeOut || LINKS.test(until) || !areSmall(part.split(AND).at(-1)?.split(" with ").at(-1) ?? "") ? "unclear" : "out";
  }

  /** "AN" or "WHO" would be found in any sentence, and "sleep" in "sleep apnea" is not its own. */
  private placesOf(term: string): Place[] {
    if (SMALL_WORDS.has(term)) return [];
    const isInside = ([start, end]: Span) => !/[+-]$/.test(term) && this.terms.some(([from, to]) => from <= start && end <= to && to - from > end - start);
    return this.spans(this.pattern(term)).filter((span) => !isInside(span)).map((span) => this.read(span));
  }

  /** What the message says of a term, or null if it does not name it. Of a longer term, a name with a sign is enough. */
  sideOf(text: string): Side | null {
    const term = comparable(text, true);
    const places = this.placesOf(term);
    return sideOfAll((places.length > 0 ? places : term.split(" ").filter((word) => /[+-]$/.test(word)).flatMap((word) => this.placesOf(word))).map(({ side }) => side));
  }
  /** What it says in each place that has one of these words, and in all of them together. */
  sidesOf = (pattern: string): readonly Side[] => this.spans(whole(pattern)).map((span) => this.read(span).side);
  sideOfAny = (pattern: string): Side | null => sideOfAll(this.sidesOf(pattern));
  /** Whether it clearly leaves out this term and nothing longer. */
  leavesOutAll = (text: string): boolean => this.sideOf(text) === "out" && this.placesOf(comparable(text, true)).every(({ isWhole }) => isWhole);
  givesUp = (text: string): boolean => this.placesOf(comparable(text, true)).some(({ isGivenUp, isWhole }) => isGivenUp && isWhole);
  says = (pattern: string): boolean => whole(pattern).test(this.text);
  /** The same for words that say nothing as a part of a term, as in "heart conditions" and "type 2 diabetes", or of other words. */
  saysApart = (pattern: string, others?: string): boolean => whole(pattern).test(others === undefined ? this.apart : this.apart.replace(whole(others), " "));
  /** Whether it has no words but these and small ones. */
  saysOnly = (pattern: string): boolean => areSmall(this.text.replace(whole(pattern), " "));
  /** Whether any word of a text is in the message, apart from the small ones. */
  sharesAWordWith = (text: string): boolean => comparable(text, true).split(/[^\p{L}\p{Nd}+-]+/u).some((word) => word.length > 1 && !PASSES.has(word) && this.pattern(word).test(this.text));
}

// ── The search before and after ────────────────────────────────────────────

const termsOf = (concepts: readonly SearchConcept[], role: ConceptRole): readonly SearchTerm[] => concepts.flatMap((concept) => (concept.role === role ? concept.alternatives : []));
/** The terms of `some` that `others` do not have, as the search compares terms. */
function without(some: readonly SearchTerm[], others: readonly SearchTerm[]): SearchTerm[] {
  const known = new Set(others.map(termKey));
  return some.filter((term) => !known.has(termKey(term)));
}
const textsOf = (terms: readonly SearchTerm[]) => terms.map(({ text }) => text);
const read = (message: string, before: SearchState, after: SearchState) => new Message(message, [...before.plan.concepts, ...after.plan.concepts].flatMap(({ alternatives }) => textsOf(alternatives)));

/** A message that says nothing but these and small words is about the years alone. */
const ONLY_YEARS =
  "published|publication|dates?|after|before|between|onwards?|last|past|please|make|show|find|want|need|like|would|could|can|limit(?:ed)?|restrict(?:ed)?|filter|narrow|set|add|keep|give|nothing|just|than|later|earlier|newest|oldest|decade|" +
  "one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|\\d+";
/** The same for a wish that is noted as not applied, beside its own words. */
const WISH_WORDS: Readonly<Record<UnsupportedKind, string>> = {
  participant_condition: "participants?|patients?|people|populations?",
  sample_size: "sample|size|participants?|patients?",
  study_duration: "duration|long|weeks?|months?|years?",
  finding_or_effect: "findings?|results?|effects?",
  evidence_summary: "summar\\p{L}+|comparison|advice",
  date_precision: "dates?|months?|days?",
  full_text: "full ?texts?",
  other: "wish(?:es)?",
};
/** "Reset the year filter", "remove all reviews" and "add another topic" start nothing over. */
const EVERYTHING = "everything|all|it all|the (?:whole )?search";
const STARTS_OVER =
  "start(?:ing)? (?:over|again|afresh|anew|from scratch)|begin again|from scratch|" +
  `(?:reset|(?:reset|clear|forget|scrap|drop|delete|remove) (?:${EVERYTHING}))(?= ?(?:$|[.,;:!?)\\n]|(?:and|then|but|except|other than|apart from|please)(?![\\p{L}\\p{Nd}])))|` +
  "(?<!(?<![\\p{L}\\p{Nd}])(?:add|include|also|with|one|and)(?: an?| the)? )(?:new|another|different) (?:search|topic|question)";
/** Something takes the place of what was there, and the message need not say of what. */
const INSTEAD =
  "instead|rather(?!(?: \\p{L}+){0,2} (?:in|for|with|since)(?![\\p{L}\\p{Nd}]))|i (?:meant|mean)(?! (?:only|just|in|for|with|since)(?![\\p{L}\\p{Nd}]))|(?:change|switch|swap|replace|turn|move|go)(?: (?:it|that|this|them))? (?:to|into|with|by|for)|" +
  "make (?:it|that|this)(?! (?:only|just|in|for|with|since|about)(?![\\p{L}\\p{Nd}]))";
/** What is added takes no place. */
const ADDS = "also|as well|add|both|too(?= ?(?:$|[.,;:!?)\\n]))";
const WIDENS = "also|too|as well|or|plus|add|include|including|both|more|wid(?:er|en)|broad(?:er|en)|expand|extend|synonyms?|similar|related|other (?:names?|words?|terms?|forms?)|spellings?|variants?";
const LIFTS = `${ADDS}|${NOT_ONLY}|any|all|every(?:thing)?|regardless|irrespective|whatever|no matter|further|older|earlier|more|again|instead|matters?|fine|ok|okay|open|include|including|reset|clear`;
/** All exclusions are taken back. "The exclusion of insomnia" speaks of that one. */
const NO_EXCLUSIONS = `(?:${TAKES_AWAY}|clear|reset|no|without)(?: (?:the|my|any|all|these|those|other|more)){0,3} exclusions?(?! of(?![\\p{L}\\p{Nd}]))`;

const limitsOf = ({ plan, local }: SearchState) => [...plan.limits, ...local];
const namesOf = (limit: object | undefined): readonly string[] => (limit !== undefined && "names" in limit ? (limit.names as readonly string[]) : []);
/** A limit may be changed if the message speaks of it, or of limits without saying which. It may be lifted if the message does not only ask for it: "only trials on sleep" lifts no limit on designs. */
function isLimitAsked(message: Message, old: { readonly kind: LimitKind }, now: object | undefined): boolean {
  const apart = old.kind === "years" ? AGES : undefined;
  const isNamed = message.saysApart(LIMIT_WORDS[old.kind], apart) || [old, now].some((limit) => namesOf(limit).some((name) => message.sharesAWordWith(name)));
  if (isNamed && (now !== undefined || message.denies || message.saysApart(LIFTS, apart))) return true;
  return message.saysApart(ANY_LIMIT) && !Object.values(LIMIT_WORDS).some((words) => message.saysApart(words));
}
/** The limits that are another now, gone included. */
const changedLimits = (before: SearchState, after: SearchState) =>
  limitsOf(before).flatMap((old) => {
    const now = limitsOf(after).find(({ kind }) => kind === old.kind);
    return JSON.stringify(now) === JSON.stringify(old) ? [] : [{ old, now }];
  });
const droppedWishes = (before: SearchState, after: SearchState) => before.plan.not_applied.filter(({ ref }) => !after.plan.not_applied.some((other) => other.ref === ref));

/** Whether a term says the same as another and more, or the same of the other sign: "ER+ breast cancer" for "breast cancer", "ER-" for "ER+". */
function isFurther(term: string, old: string): boolean {
  const names = (text: string) => ` ${comparable(text, true).replace(/(?<=[\p{L}\p{Nd}])[+-]+(?![\p{L}\p{Nd}])/gu, "")} `;
  return names(term).includes(names(old));
}

const OTHER_SIDE: Readonly<Record<Side, Side>> = { in: "out", out: "in", unclear: "unclear" };
/** Left out, or nobody can tell. */
const isNotAskedFor = (side: Side | null): boolean => side === "out" || side === "unclear";

/** Whether a limit asks for what the message leaves out, or the reverse. The answer is a list of the names concerned, which is empty for a limit without names, or null. */
function turnedRound(said: Message, limit: OpenLimit | LocalLimit): readonly string[] | null {
  const isTurned = (): boolean => {
    switch (limit.kind) {
      case "years": {
        // "Nothing before 2018" begins in 2018. A limit with both ends fits either.
        const side = sideOfAll([...said.sidesOf(SINCE), ...said.sidesOf(UNTIL).map((other) => OTHER_SIDE[other])]);
        return side !== null && (limit.from === null || limit.to === null) && side !== (limit.from === null ? "out" : "in");
      }
      case "study_design":
        return limit.designs.some((design) => isNotAskedFor(DESIGN_WORDS[design].map(said.sideOfAny).find((side) => side !== null) ?? null));
      case "notes": {
        // "Papers I have not annotated" have none, though the same words could begin something else.
        const side = said.sideOfAny(LIMIT_WORDS.notes);
        return limit.present ? isNotAskedFor(side) : side === "in";
      }
      case "indexed_age": {
        const [child, adult] = [said.sideOfAny(CHILD), said.sideOfAny(ADULT)];
        if (limit.rule === "require_child") return child === null ? adult === "in" : child !== "in";
        if (limit.rule === "require_adult" || limit.rule === "require_adult_only") return adult === null ? child === "in" : adult !== "in";
        return child !== null && child !== "out" && !(limit.rule === "exclude_child_only" && adult === "in");
      }
      default:
        return false;
    }
  };
  const names = namesOf(limit).filter((name) => isNotAskedFor(said.sideOf(name)));
  return names.length > 0 || isTurned() ? names : null;
}

/**
 * The terms that a proposal puts on the other side than the message does, or of which the
 * message does not say clearly on which side they belong, or null. An empty list stands for
 * a limit, or says that the message leaves something out and nothing of the proposal does.
 * `isComplete` is false when the message also asked for something that is answered otherwise.
 */
export function againstTheMessage(message: string, before: SearchState, after: SearchState, isComplete = true): readonly string[] | null {
  const said = read(message, before, after);
  const fresh = (role: ConceptRole) => without(termsOf(after.plan.concepts, role), termsOf(before.plan.concepts, role));
  const [required, excluded] = [fresh("require"), fresh("exclude")];
  const isFresh = new Set(required);
  const against = [
    // Also one that was there before: "HER2+ rather than ER+" is not done while ER+ stays.
    ...termsOf(after.plan.concepts, "require").filter((term) => (isFresh.has(term) ? !["in", null].includes(said.sideOf(term.text)) : said.leavesOutAll(term.text))),
    ...excluded.filter(({ text }) => {
      const side = said.sideOf(text);
      return side === null ? !said.denies : side !== "out";
    }),
  ];
  const known = new Set(limitsOf(before).map((limit) => JSON.stringify(limit)));
  const limits = limitsOf(after).flatMap((limit) => (known.has(JSON.stringify(limit)) ? [] : [turnedRound(said, limit)])).filter((names) => names !== null);
  if (against.length + limits.length > 0) return [...textsOf(against), ...limits.flat()];
  if (!isComplete || !said.leavesOut || excluded.length > 0) return null;
  // The message leaves something out. That can also be done by taking something away, with a limit, or by the other sign of a name.
  const isDone =
    (["require", "exclude"] as const).some((role) => without(termsOf(before.plan.concepts, role), termsOf(after.plan.concepts, role)).length > 0) ||
    changedLimits(before, after).length + droppedWishes(before, after).length > 0 ||
    limitsOf(after).some(({ kind }) => said.sidesOf(LIMIT_WORDS[kind]).some((side) => side !== "in")) ||
    termsOf(after.plan.concepts, "exclude").some(({ text }) => !["in", null].includes(said.sideOf(text))) ||
    required.some(({ text }) => comparable(text, true).split(" ").some((word) => /[+-]$/.test(word) && said.sideOf(word.slice(0, -1) + (word.endsWith("+") ? "-" : "+")) === "out"));
  return isDone ? null : [];
}

/**
 * The terms that leave the search, widen it or narrow it although the message does not ask
 * for it, or null if it asks for everything that changes. An empty list stands for a limit
 * or a wish.
 */
export function unasked(message: string, before: SearchState, after: SearchState): readonly string[] | null {
  const said = read(message, before, after);
  const names = unspokenSigns(message, before, after);
  let isUnasked = names.length > 0;
  const report = (...texts: readonly string[]) => {
    names.push(...texts);
    isUnasked = true;
  };
  const required = termsOf(after.plan.concepts, "require");

  // Whoever starts again lets go of everything, but for what is asked for in the same breath: "clear everything except semaglutide".
  if (said.says(STARTS_OVER)) {
    const kept = without(termsOf(before.plan.concepts, "require"), required).filter(({ text }) => said.sideOf(text) === "in");
    if (kept.length > 0) report(...textsOf(kept));
    return isUnasked ? [...new Set(names)] : null;
  }

  const isOnlyTopic = before.plan.concepts.filter(({ role }) => role === "require").length === 1;
  const isAdded = said.says(ADDS);
  const wantsNoAnimals = asksToLeaveOutAnimals(message) !== null;
  for (const old of before.plan.concepts) {
    const now = termsOf(after.plan.concepts, old.role);
    const gone = without(old.alternatives, now);
    if (gone.length === 0) continue;
    // The words of the user have to be named one by one. Other names for them go with them.
    const isNamed = ({ text }: SearchTerm) => (old.role === "require" ? said.leavesOutAll(text) : said.sideOf(text) === "in") || said.givesUp(text);
    if (gone.some(isNamed) && gone.every((term) => term.relation !== "literal" || isNamed(term))) continue;
    if (!isAdded) {
      // "Only oral semaglutide" says more of the same.
      if (without(now, termsOf(before.plan.concepts, old.role)).some(({ text }) => said.sharesAWordWith(text) && gone.some((term) => isFurther(text, term.text)))) continue;
      // "Liraglutide instead" can mean one topic only if there is no other.
      if (old.role === "require" && isOnlyTopic && said.says(INSTEAD) && without(required, old.alternatives).some(({ text }) => said.sideOf(text) !== null)) continue;
      // "Only Ozempic" names what stays of a topic.
      if (old.role === "require" && without(old.alternatives, gone).some(({ text }) => said.sideOf(text) === "in")) continue;
    }
    // "Now the same in humans" takes the mice out.
    if (old.role === "require" && wantsNoAnimals && gone.every(({ text }) => animalIn(text) !== null)) continue;
    if (old.role === "exclude" && said.says(NO_EXCLUSIONS)) continue;
    report(...textsOf(gone));
  }

  // A further term makes a topic wider, and "only since 2020" brings no new one.
  const isAboutYears = said.says(LIMIT_WORDS.years) && !said.says(AGES) && said.saysOnly(`${LIMIT_WORDS.years}|${ONLY_YEARS}`);
  for (const { ref, role, alternatives } of after.plan.concepts) {
    const old = before.plan.concepts.find((concept) => concept.ref === ref);
    if (role !== "require") continue;
    if (old?.role !== role) {
      if (isAboutYears && without(alternatives, termsOf(before.plan.concepts, role)).length > 0) report(...textsOf(alternatives));
      continue;
    }
    const more = without(alternatives, old.alternatives);
    const stays = more.length < alternatives.length;
    if (stays && more.length > 0 && (isAboutYears || (!said.says(WIDENS) && !more.some(({ text }) => said.sideOf(text) !== null)))) report(...textsOf(more));
  }

  if (changedLimits(before, after).some(({ old, now }) => !isLimitAsked(said, old, now))) report();
  if (droppedWishes(before, after).some(({ kind, words }) => !(said.sharesAWordWith(words) || said.says(WISH_WORDS[kind]) || said.saysApart(ANY_LIMIT)))) report();
  return isUnasked ? [...new Set(names)] : null;
}
