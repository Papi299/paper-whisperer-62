/**
 * ask-paperlume — does a proposal do what the user asked, and nothing else?
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C1 and 001C2). Pure.
 *
 * A proposal can be valid in every part and still do the opposite of the message, or more
 * than the message asked for, or only half of it. Four checks compare the search before and
 * after, and the words of the message, before anything is searched:
 *
 *  1. {@link unclearTerms}: a term has a sign that can be read in two ways, such as
 *     "ER + breast cancer". Nobody can say what it would find, so it is neither searched
 *     nor offered.
 *  2. {@link againstTheMessage}: a term is required although the message leaves it out, or
 *     left out although the message asks for it, or leaves nothing out at all. Or the
 *     message says "no" or "not" near a new term, and its words do not show of what. The
 *     same holds for a limit: "not by Larsen" asks for no paper of Larsen, and "since 2020"
 *     for no first year but 2020 (`years.ts`).
 *  3. {@link unasked}: something leaves the search, comes into it, changes it or makes it
 *     wider, or a sign picks out a group, and the message does not speak of it. "Only since
 *     2020" takes no topic away and brings no author, and "breast cancer" is not "ER+
 *     breast cancer".
 *  4. {@link unfulfilled}: the message names years, a study design, an age, an author or a
 *     journal, leaves something out, or takes back all exclusions, and the search does not
 *     do it. What is missing is told in the user's words, because what a proposal does
 *     cannot show what it does not do.
 *
 * What fails 2., 3. or 4. may still be meant, in words that are not known here. So it is not
 * run by itself: the user sees what would be searched, left out, taken away and not done,
 * and decides. These are the conditions that can be compared. Whether every topic of the
 * message is there, nobody checks: it may have another name in the search.
 *
 * No topic, marker or disease is named in this file. It knows the small words that leave
 * something out, those for years and study designs, and looks where the message names a
 * term. They are closed lists, in the languages in which `signs.ts` reads a sign. In any
 * other, an exclusion is shown first.
 */
import { termKey, type ConceptRole, type LocalLimit, type LocalLimitKind, type OpenLimit, type OpenLimitKind, type SearchConcept, type SearchTerm, type StudyDesign, type UnsupportedKind } from "../_shared/librarySearch/contract.ts";
import type { SearchState } from "../_shared/librarySearch/state.ts";
import { asComparable, SMALL_WORDS, unclearSigns, unspokenSigns } from "./signs.ts";
import { animalIn, asksToLeaveOutAnimals } from "./wishes.ts";
import { BEGINS_YEARS, COUNT, IS_OF_YEARS, IS_ONE_END, NEW, NOT_DENIED, OLD, OPENS, readYears, whole, type AskedYears, type Side, type Span, type YearEnd } from "./years.ts";

/** The terms of a search with a sign that can be read in two ways. */
export const unclearTerms = (state: SearchState): string[] => state.plan.concepts.flatMap(({ alternatives }) => alternatives.map(({ text }) => text).filter((text) => unclearSigns(text) !== null));

// ── Small talk ─────────────────────────────────────────────────────────────

/** What the user works on. "For our elderly patients" is a condition. */
const OWN_WORK = "(?:phd |doctoral |master'?s? |own |next )?(?:(?:(?:systematic|scoping|literature) )?review|paper|chapter|manuscript|report|thesis|dissertation|assignment|essay|talk|lecture|class|course|seminar|presentation|poster|meeting|journal club|grant|project|protocol|study)";
/** What people say at the end of a phrase, and not of any paper. In capitals, PLS is a disease. */
const SAYS_NOTHING =
  "pl[sz]|though|tho|(?:many )?thanks|thank you|thx|cheers|actually|(?:right|for) now|this time|at the moment|if you can|if (?:(?:that|it)(?:'s| is) |at all )?(?:possible|ok|okay)|(?<!(?<![\\p{L}\\p{Nd}])(?:is|are|was|were|be) )(?:ok|okay)|" +
  "anyway|btw|by the way|sorry|obviously|of course|for sure|ideally|preferably|maybe|perhaps|here|i (?:think|guess|suppose)|(?:as|like) i said|(?:and )?that(?:'s| is) (?:all|it)|" +
  `(?<!(?<![\\p{L}\\p{Nd}])(?:look|search|ask|hunt)(?:ing)? )for (?:my|our|an?|the) (?:${OWN_WORK})|(?:from|in) (?:the|my|this|these) (?:list|search|results?)`;
/** The same behind a comma. Elsewhere these may say something: "include reviews again". */
const SAYS_NOTHING_MORE = "again|right|yeah|yes|no|will you|much appreciated";
/** "No reviews, thank you very much" and "nothing before 2018 for my thesis" leave out the reviews and the old papers, and no thanks and no thesis. */
const SMALL_TALK = new RegExp(`(?:,? (?:${SAYS_NOTHING})(?: (?:a lot|(?:so|very) much|in advance))*|, (?:${SAYS_NOTHING_MORE}))+(?= ?(?:$|[.,;:!?)\\n]))`, "gu");
/** The same at the beginning: "ok", "I think", and "hi" before a comma. "Hi-C" and "OK-432" are names. */
const OPENERS = /(?<=(?:^|[.,;:!?(\n]) ?)(?:no )?(?:(?:ok|okay|actually|sorry|maybe|perhaps|ideally|obviously|btw|by the way|i (?:think|guess|suppose)(?: that)?)(?![\p{L}\p{Nd}-]| \d{1,3}(?!\d))|(?:hi|hello|hey|so|well|right|thanks|thank you|wait|hang on|hold on)(?= ?[,!])) ?,? ?/gu;

// ── The words that leave something out ─────────────────────────────────────

/** They leave out what stands behind them. */
const LEAVES_OUT =
  "exclud(?:e|ing)|excl\\.?|(?:exclusion|exception) of|omit(?:ting)?|without|minus(?! ?(?!(?:19|20)\\d\\d(?!\\d))\\d)|except(?: for)?|barring|(?:other|rather) than|instead of|(?:apart|aside) from|no(?! longer)|none|nothing|(?:any|every)thing but|all but|(?:but|and) not|not about|avoid|" +
  "(?<=(?:papers?|articles?|stud(?:y|ies)|trials?|publications?|literature|(?:any|every)thing)(?: (?:that|which) (?:is|are|was|were))? )not(?= (?:on|in|with|using|involving|concerning|covering|of)(?![\\p{L}]))|" +
  // "That are not editorials" is a kind of paper, "that are not contagious" a quality, and "patients that are not smokers" are people.
  "(?<=(?<![\\p{L}\\p{Nd}])(?<!(?:patients|people|persons|participants|individuals|subjects|adults|children|men|women) )(?:that|which|they) (?:(?:are|were) |(?:should|must) (?=not be )))not(?= (?:be )?(?:[\\p{L}\\p{Nd}]+ ){0,2}\\p{L}{3,}(?<!ou|s|u|i)s(?= ?(?:$|[.,;:!?)\\n])))|" +
  // "Papers that do not involve CPAP" are about something else. "Patients that do not use CPAP" are people.
  "(?<=(?:papers?|articles?|stud(?:y|ies)|trials?|publications?|literature|(?:any|every)thing) (?:that|which) (?:do|does|did) )not (?:involve|use|cover|discuss|address|investigate|examine|study|describe|concern|deal with|focus on|look at|talk about)|" +
  "(?:aber|und) nicht|(?:mais|et) (?:pas|non)|\u05d0\u05d1\u05dc \u05dc\u05d0|\u05d5\u05dc\u05d0|ohne|ausser|au\u00dfer|kein\\p{L}{0,2}|sin|excepto|salvo|excluy\\p{L}+|excluir|sans|sauf|exclu(?:ez|re|ant)|\u05d5?(?:\u05d1\u05dc\u05d9|\u05dc\u05dc\u05d0|\u05dc\u05de\u05e2\u05d8|\u05dc\u05d4\u05d5\u05e6\u05d9\u05d0)";
/** They take it out of the search as it stands, be it a topic or an exclusion. */
const TAKES_AWAY =
  "remove|delete|never mind|drop(?! (?:in(?! (?:vitro|vivo|silico|situ)(?!\\p{L}))|out)(?![\\p{L}\\p{Nd}]))|skip|ignore|disregard|hide|forget(?: about)?|discard|undo|cancel|lift|get rid of|(?<=(?:^|[,.;:!?\\n]|(?<![\\p{L}\\p{Nd}])(?:please|and|then|just|now)) ?)cut(?= (?:out|everything|anything|all|the|those|these)(?![\\p{L}\\p{Nd}]))|(?:leave|leaving|keep|keeping|take|filter|throw|screen) out|stop (?:showing|giving|listing|including)(?: (?:me|us))?";
/** Of these, none takes an exclusion away: "leave out yoga" leaves it out again. */
const KEEPS_OUT = "hide|skip|ignore|disregard|(?:leave|leaving|keep|keeping|filter|throw|screen) out|stop (?:showing|giving|listing|including)(?: (?:me|us))?";
/** They may say something else than that it is left out: "statins do not work". */
const NOT = "not|never|no longer|non|neither|nor|nicht|nie|pas|ni|\u05d5?(?:\u05dc\u05d0|\u05d0\u05d9\u05df|\u05d0\u05dc)";
/** But not with one of these: "I do not want", "should not include". */
const WANTED = "want|need|wish|show|see|include|have|list|give|bring|return|contain|mention|care about|(?:look|search)(?:ing)? for|interested in";
/** They may also name a topic, or say what the library has: "D-dimer to exclude embolism", "how to avoid surgery", "removing the appendix", "there is nothing on it yet". In "ER minus" it may be a sign. */
const MAY_LEAVE_OUT =
  "(?<=(?:^|[^\\p{L}\\p{Nd}])(?!(?:19|20)\\d\\d )(?:\\p{L}{1,3}|\\p{L}*\\p{Nd}[\\p{L}\\p{Nd}]*) )minus|" +
  "(?:there (?:is|are|was|were)|(?:is|are|was|were) there|(?:i|we) (?:have|had|see|got))(?: (?!(?:but|and|or|yet|with) )\\p{L}+)? (?:no|nothing|none|not)|(?:i|we) (?:do|did|have|had|can|could) not (?:have|had|got|see|seen)|" +
  `(?<!(?<![\\p{L}\\p{Nd}])(?:want|wants|like|love|need|wish|prefer|sure|try|trying|remember|have|going)(?: you)? )to (?:exclude|omit|avoid|rule out|${TAKES_AWAY})|(?:that|which|who) (?:ha(?:ve|s|d) )?(?:excluded|omitted)|excludes|omits|` +
  "(?<!(?:^|[,.;:!?\\n]|(?<![\\p{L}\\p{Nd}])(?:and|but|please|should|must)) ?)avoid|avoid(?:s|ing)|(?:when|how|why|whether|if) not|rul(?:e|es|ed|ing) out|eliminat(?:e|es|ed|ing)|besides|(?:remov|delet|dropp|skipp|ignor|forgett|discard|cancel|lift)ing|(?:taking|filtering) out";
/** They stand behind what they leave out: "ER+ should be excluded", "take ER+ out". A bare "out" does so only right behind it: "patients who drop out". */
const IS_OUT =
  "(?:(?:to )?be )?(?:excluded|omitted|(?:left|taken|filtered|thrown|screened|kept) out)|(?:to )?be (?:removed|dropped|ignored|skipped|avoided)|unwanted|(?<!(?:limit|bound|end|year|date) is )irrelevant|(?<!(?:may|might|could) )not (?:(?:to )?be )?(?:wanted|needed|necessary|required|included|relevant|interesting|of (?:any )?interest)|of no interest|can go(?! )|" +
  "(?:stays?|remains?) out|(?<=(?<![\\p{L}\\p{Nd}])(?:leave|leaving|keep|keeping|take|taking|filter|throw|screen) (?!out )[^,;.!?\\n\ue000-\ue009]{1,80} )(?:(?<!(?:drop|dropped|burn|burned|carry|carried|find|turn|work|rule|ruled|leave|leaving|take|taking|filter|throw|screen) )out|off (?:the|my|this|that) (?:\\p{L}+ ){0,2}(?:list|search|filters?|selection)|(?<=(?:filter|limit|restriction) )off(?= ?(?:$|[.,;!?]|please)))|ausschlie(?:\u00df|ss)en|ausgeschlossen|weglassen|raus|excluid[oa]s?|exclue?s?";

/** So begins an order that leaves out what stands behind it: "papers on stroke, and please leave children out". "Maternity leave" is none. */
const LEAVE_IT = /(?:^|[^\p{L}\p{Nd} ]|(?<![\p{L}\p{Nd}])(?:and|or|then|please|just|to|you|i|we|let's|can|could|would|should|rather)) ?(?:leave|leaving|keep|keeping|take|taking|filter|throw|screen) /gu;
/** Whether it stands between a term and a word behind it. Right behind the term it is a noun: "the RCT filter can be left out". */
const leavesAnother = (between: string) => `x${between}`.search(LEAVE_IT) >= 0;
/** The end of a text behind its last comma or mark. */
const lastClause = (text: string) => text.split(/[,\ue000-\ue008]/u).at(-1)!;
/** The same, or what a study did: "women who had their ovaries removed". */
const MAY_BE_OUT = "removed|dropped|ignored|skipped|avoided";

/** Right behind a comma or at the beginning it leaves something out: "type 1 diabetes, not type 2". "Not sure" and "nor does it help" do not. */
const PLAINLY_NOT =
  "(?<=(?:^|[,;.:(\\[\\n]| [-\u2013\u2014]|(?<![\\p{L}\\p{Nd}])(?:just|instead)) ?)(?:not|nor)(?= (?:the |any |those |these )?[\\p{L}\\p{Nd}])(?! (?:the |any )?(?:sure|certain|yet|too|very|really|so|that|this|it|what|much|many|all|every|both|enough|quite|even|if|when|because|as|like|possible|clear|available|necessarily|only|just|merely|" +
  "limited|restricted|interested|looking|now|here|there|today|again|once|always|often|usually|exactly|particularly|especially|specifically|important|urgent|bad|good|great|right|correct|is|are|was|were|do|does|did|has|have|had|can|could|will|would|should)(?![\\p{L}\\p{Nd}]))";

/** "Not just ER+", "do not limit it to ER+" and "it need not be ER+" leave nothing out, and give ER+ up. */
const NOT_ONLY = `(?:${NOT}|no need to)(?: (?:${WANTED})(?: me)?(?: to)?)? (?:only|just|necessarily|merely|(?:limit|restrict)(?:ed)?(?: (?:it|this|that|them|(?:the|my) (?:search|results?|list)))? to)|(?:(?:${NOT})(?: all)?(?: of (?:them|these|those))? (?:have|need)(?: (?:it|them|these|those))? to|no need for (?:it|them|these|those) to|(?<=need )not) be(?! (?:exclud|omit|left|taken|filter|thrown|kept|screen|remov|dropp|ignor|skipp|avoid|includ|mention|present|shown|listed|there|part))`;
/** "Exclude papers that do not mention ER+" asks for ER+. */
const TWICE =
  `(?:${TAKES_AWAY}|exclud(?:e|ing)|omit(?:ting)?|no|nothing|without|(?:${NOT}) (?:${WANTED}))` +
  "(?: (?:the|any|all|those|these|everything|anything|papers?|articles?|stud(?:y|ies)|trials?|patients?|people|that|which|who|are|is|were|was|do|does|did|have|has)){0,6} " +
  "(?:(?:not|never|without)(?! (?:only|just|all|both|every)(?![\\p{L}\\p{Nd}]))|non(?= randomi[sz]))";
/** "Do not exclude reviews" permits them, and that is all: it does not ask for a paper to be one. */
const PERMITS = `(?:${NOT}|${TAKES_AWAY}|stop|no|without)(?: (?:to|the|my|any|all|be|need|want|wish|mean|like|have|what|i|said|about|that|this|an)){0,5} (?:exclud(?:e|ing)|exclusions?(?: of)?|(?:leaving|taking|filtering) out|${TAKES_AWAY})`;
/** The same behind them: "reviews should not be excluded", "reviews are fine, no need to leave them out". */
const IS_NOT_OUT = `(?:${NOT}) (?:(?:(?:have|need) )?to )?be (?:excluded|omitted|(?:left|taken|filtered|thrown|screened|kept) out|removed|dropped|ignored|skipped)|(?:${NOT}|stop|no|without)(?: (?:to|be|need|want|wish|have)){0,3} (?:leav(?:e|ing)|tak(?:e|ing)|filter(?:ing)?|throw) (?:it|them|those|these|any|anything) out`;
/** A comparison, what stays when everything else goes, and a "no" that answers leave nothing out either. */
const LEAVES_NOTHING_OUT = [
  TWICE,
  `(?:${NOT}) (?:forget(?: about)?|ignore|disregard|skip)`,
  `(?:${NOT})(?: \\p{L}+)? f(?:i|ou)nd|f(?:i|ou)nd nothing|(?:${NOT}) (?:without|both|all|every)`,
  "with(?: and| or| and/or|/) ?without|(?:vs\\.?|versus|or|compared (?:with|to)) (?:no(?= )|none)",
  `(?:${TAKES_AWAY}|clear|reset|exclud(?:e|ing)) (?:everything|anything|all(?: \\p{L}+)?) (?:but|except(?: for)?|other than|apart from)`,
  "no matter|no (?:problem|preference|worries|rush|hurry|idea|clue|doubt|luck)(?= ?(?:$|[.,;:!?)\\n]|(?:and|but|then|so|just|only|with|on|for|about|as|if|i|we|here|there|at all)(?![\\p{L}\\p{Nd}])))|nothing (?:but|else|more)|no (?:other|further|more) (?:(?:study|publication) )?(?:types?|kinds?|designs?|ones)|no(?= ?[,.:;!]| (?:i|it|no|sorry|thanks|thank you|actually|ok|okay|(?:wait|hang on|hold on)(?= ?(?:$|[,.:;!])))(?![\\p{L}\\p{Nd}]))",
].join("|");
/** So begins a reason, which leaves out nothing more. "Since" and "as" can also be another word. */
const REASON =
  "because|(?:since|as) (?:i|we|they|it|there|those|these)|" +
  "(?:since|as)(?= (?:the|my|our|this|that)(?! (?:first|last|start|end|upper|lower|earliest|latest|final)(?!\\p{L}))(?: \\p{L}+){1,2} (?:is|are|was|were|has|have|will|would|can|says?)(?![\\p{L}\\p{Nd}]))";
/** Here something begins that is asked for, whatever was left out before. */
const BEGINS =
  `but|${REASON}|` +
  "aber|sondern|pero|sino|mais|\u05d0\u05d1\u05dc|as long as|provided (?:that|they|it)|(?<=, ?)(?:i|we|they|(?:it|this|that|these|those)(?='s| (?:is|are|was|were|has|have|does|do|would|should|can|gives?|makes?|seems?)(?![\\p{L}\\p{Nd}]))|everybody|everyone|nobody|there|so|which|(?:al)?though|otherwise)|(?<!(?<![\\p{L}\\p{Nd}])(?:to|until|till|through|between [^,;.]+ and) )now|(?:i|we) (?:want|need|prefer|would like)|i'd like|" +
  "(?<=(?:^|,|\\b(?:and|then|please)) ?)(?:find|show|search|look|give|get|list|include|add|keep|focus|restrict|limit|try|with|what|which|who|how|where|is there|are there|do i|(?:can|could) (?:you|i))";
/** The same. It also shows that "only 2020" means the year of publication. */
const ONLY = "(?:only|just|solely)(?! ?(?:$|[.,;:!?)\\n\ue000-\ue009]|please))";
const AND = /[,/&]| \+ |(?<![\p{L}\p{Nd}_])(?:and|or|nor|plus|und|oder|et|ou|y)(?![\p{L}\p{Nd}_])/u;
const LINKS = / (?:in(?! (?:vitro|vivo|silico|situ) )|on|of|for|with|from|by|about|to|after|during|among|between|f\u00fcr|bei|mit|von|en|con|de|para|avec|chez|pour) /;
const AUXILIARY = "is|are|was|were|do|does|did|has|have|had|can|could|may|might|must|shall|should|will|would|needs?";
/** "Pain, and fraud should be excluded" says it of the last part. A list has more commas: "mice, rats, and dogs should be excluded". */
const IS_ANEW = new RegExp(`^[^,]*, (?:and|or) [^,]*(?<![\\p{L}\\p{Nd}])(?:${AUXILIARY}) $`, "u");

/** Words that may stand between a word that leaves out and what it leaves out. */
const PASSES = new Set([
  ...SMALL_WORDS,
  ...("i i'd i'm i've we've please about regarding concerning covering involving including containing contain contains describing investigating studying using mention mentions mentioning mentioned word words term terms which whose where every other another either even " +
    "involve involves cover covers address addresses discuss discusses describe describes investigate investigates examine examines deal deals dealing focus focuses focused focusing related relating look looks looking see " +
    "part parts topic topics thing things concept concepts first second following " +
    "being does there anything everything something stuff ones need take taking leave leaving filter filtering keep paper papers article articles study studies publication publications report reports record records result results research literature data trial trials case cases " +
    "patient patients people person persons participant participants subject subjects individual individuals published dated written appeared").split(" "),
]);
/** They may follow a term that is named as a whole: "drop appetite, since ...". */
const FOLLOWS = /^(?:since|because|again|instead|altogether|completely|entirely|now|search|filter)$/;
/** The words of a text that say something of their own. */
const wordsOf = (text: string): string[] => comparable(text, true).split(/[^\p{L}\p{Nd}+-]+/u).filter((word) => word.length > 1 && !PASSES.has(word));
const sharesAWord = (one: string, other: string): boolean => wordsOf(one).some((word) => wordsOf(other).includes(word));
const areSmall = (text: string) => text.split(/[^\p{L}\p{Nd}_+'-]+/u).every((word) => word === "" || PASSES.has(word));

/** They say what to do with a search, and no topic. */
const ORDERS =
  "published|publication|dates?|after|before|between|onwards?|last|past|please|make|show|find|want|need|like|would|could|can|limit(?:ed)?|restrict(?:ed)?|filter|narrow|set|add|keep|give|nothing|just|than|later|earlier|newest|oldest|decade|" +
  "back|further|extend(?:ed)?|widen|stretch|move|change|switch|start|end|range|period|instead|also|too|well|'s|thanks?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|\\d+|" +
  "is|are|was|were|do|does|did|has|have|had|may|might|must|shall|should|will";

type LimitKind = OpenLimitKind | LocalLimitKind;
const NUMBERS = "\\d{1,2}(?:(?: to | and | ?- ?)\\d{1,2})?";
const OR_MORE = "(?: (?:and|or) (?:older|younger|over|above|under|below))";
/** An age, and no year of publication. "Papers older than 10 years" and "over 10 years ago" have one. */
const AGES =
  "(?:old|young)er (?:patients?|people|persons?|participants?|individuals?|subjects?|adults?|(?:wo)?men|children|age)|" +
  `(?:(?<!(?<![\\p{L}\\p{Nd}])(?:papers?|articles?|stud(?:y|ies)|publications?|trials?|reviews?|results?|(?:any|every|no)thing)(?: (?:that|which) (?:is|are|was|were))? )(?:old|young)er than|over|under|above|below|between|aged?) ${NUMBERS}(?! ?(?:papers|years? ago))(?: years?(?: old| of age)?)?${OR_MORE}?|` +
  `${NUMBERS} years?(?: old| of age|${OR_MORE})`;
const PEOPLE = "(?:(?:patients?|people|persons?|participants?|individuals?|subjects?|(?:wo)?men|(?:fe)?males?|anyone|those) (?:(?:who|that) (?:are|were) )?)";
const AGE_LIMIT = "(?:(?:old|young)er than|over|under|above|below|between|from|at least) ";
/** An age that can only be one of people. "Obesity between 18 and 65 years" can be anything. */
const AGE_OF_PEOPLE = `(?:${PEOPLE}(?:aged? )?${AGE_LIMIT}|${PEOPLE}?aged? (?:${AGE_LIMIT})?)${NUMBERS}(?: years?(?: old| of age)?)?|${NUMBERS} years? (?:old|of age)`;
/**
 * The words for a study design, the designs they can mean, and if need be those of which one
 * has to be there: systematic reviews alone are fewer than "reviews". In this order:
 * "systematic reviews" are no longer there for "reviews".
 */
const DESIGNS: readonly (readonly [words: string, designs: readonly StudyDesign[], needed?: readonly StudyDesign[]])[] = [
  ["rcts?|(?:randomi[sz](?!ation)\\p{L}+|placebo controlled)(?: controlled)?(?: clinical)?(?: (?:trials?|stud(?:y|ies)))?", ["randomized_controlled_trial"]],
  ["systematic(?: reviews?)?", ["systematic_review"]],
  ["meta ?analys[ei]s", ["meta_analysis"]],
  ["case (?:reports?|series|stud(?:y|ies))", ["case_report"]],
  ["(?:observational|cohort|case control|cross sectional|longitudinal|prospective|retrospective)(?: stud(?:y|ies))?|cohorts", ["observational_study"]],
  ["clinical trials?", ["clinical_trial", "randomized_controlled_trial"], ["clinical_trial"]],
  ["(?:(?:clinical|treatment) )?(?:practice )?guidelines?", ["practice_guideline"]],
  ["(?:narrative|scoping|literature) reviews?|review (?:articles?|papers?)", ["review"]],
  ["reviews?", ["review", "systematic_review"], ["review"]],
  ["trials?", ["randomized_controlled_trial", "clinical_trial"]],
];
const ANY_DESIGN = DESIGNS.map(([words]) => words).join("|");
/** A clinical trial may be randomized, and a review systematic: a limit to the one finds the other as well. */
const FOUND_WITH: Partial<Record<StudyDesign, StudyDesign>> = { randomized_controlled_trial: "clinical_trial", systematic_review: "review" };
/** Where a text names a design. */
function designsIn(text: string): (Pick<NamedDesign, "words" | "designs" | "needed"> & { readonly index: number })[] {
  let rest = text;
  return DESIGNS.flatMap(([pattern, designs, needed = designs]) => {
    const found = Array.from(rest.matchAll(whole(pattern)), ({ index, 0: words }) => ({ index, words, designs, needed }));
    rest = rest.replace(whole(pattern), (words) => "_".repeat(words.length));
    return found;
  });
}
/** These say by themselves that papers of this design are wanted. "Reviews" and "trials" may also be a word on the way, as in "peer reviews". */
const SAYS_DESIGN = /^(?:rcts?|randomi[sz]\p{L}+.*|systematic reviews?|meta ?analys[ei]s|case .*|observational.*|.* stud(?:y|ies)|clinical trials?)$/u;
/** Words for years. A "since" alone may say why: "since I have those". */
const YEAR_WORDS = "(?:(?:before|after|since|until|from|between) )?(?:1[5-9]|20)\\d\\ds?|years?|decades?|century|dates?|dated|recent|latest|(?:old|new)(?:er|est)|(?:any|all) time|time (?:periods?|frames?|spans?|ranges?|limits?)";
/** The words in which a message speaks of a limit. Any of them will do for any change of it. */
const LIMIT_WORDS: Readonly<Record<LimitKind, string>> = {
  years: `${YEAR_WORDS}|since|until`,
  study_design: `${ANY_DESIGN}|designs?|(?:study|publication) types?|(?:types?|kinds?) of (?:stud(?:y|ies)|papers?)`,
  indexed_age: `ages?|aged|adults?|child(?:ren)?|pa?ediatric\\p{L}*|adolescen\\p{L}+|teen\\p{L}*|infants?|newborns?|neonat\\p{L}+|elderly|older(?! (?:than|papers?|articles?|stud(?:y|ies)|publications?|literature|research|stuff|work)(?!\\p{L}))|young\\p{L}*|kids?|minors?|seniors?|boys?|girls?|${AGES}`,
  notes: "notes?|annotat\\p{L}+",
  authors: "authors?|anyone|anybody|whoever",
  journals: "journals?",
  projects: "projects?",
  tags: "tags?",
  keywords: "keywords?",
  assigned_study_types: "types?",
  selection: "selection|selected|(?:all|other) papers|library",
};
const CHILD = "child(?:ren)?|pa?ediatric\\p{L}*|kids?|minors?|infants?|newborns?|neonat\\p{L}+|adolescen\\p{L}+|teen\\p{L}*|boys?|girls?";
const ADULT = "(?:older |young )?adults?|elderly|seniors?|older (?:patients?|people|persons?|individuals?)";
/** Groups of ages and the notes. Each of them can be in the search as a limit or as a topic, and an age in numbers in any word for an age. */
const GROUPS: readonly (readonly [kind: LimitKind, words: string, topics?: string])[] = [["indexed_age", CHILD], ["indexed_age", ADULT], ["indexed_age", AGE_OF_PEOPLE, `${CHILD}|${ADULT}|ag(?:e|ed|ing)|geriatric\\p{L}*|${AGES}`], ["notes", LIMIT_WORDS.notes]];
/** "By Larsen or Smith", "by Dr Jens van der Berg", "by Smith JE", "published in Gut". A name begins with a capital. */
const NAME = "(?:(?:\\p{Lu}[\\p{L}'\u2019-]*\\.?|van|von|de|den|der|di|da|del|la|le|el|al|bin|ibn|ten|ter) ){0,4}\\p{Lu}[\\p{L}'\u2019-]*\\p{Ll}[\\p{L}'\u2019-]*(?: \\p{Lu}{1,3}(?![\\p{L}\\p{Nd}]))?";
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\p{L}*\\.?";
const TITLES = /^(?:(?:Dr|Prof|Professor|Mr|Mrs|Ms|Sir)\.? )+/;
/** The words of a name, also if they are small ones elsewhere: May, Case, Ng. */
const wordsOfName = (name: string) => comparable(name, true).split(/[^\p{L}\p{Nd}'-]+/u).filter((word) => word.length > 1);
const sharesAName = (one: string, other: string) => wordsOfName(one).some((word) => wordsOfName(other).includes(word));
const SOURCES = new RegExp(`(?<![\\p{L}\\p{Nd}])(?:[Bb]y (?!${MONTH} \\d)(?:the )?(${NAME}(?:(?:,|,? and|,? or| &) ${NAME})*)|(?:published|papers|articles|trials|reviews) in (?:the )?(\\p{Lu}[\\p{L}-]+))(?![\\p{L}\\p{Nd}])`, "gu");
/** A limit of one kind, with that word: "the year limit", "the restriction to trials". */
const FILTERS = "filters?|limits?|restrictions?|constraints?";
/** "The upper limit" is one of the years. */
const NOT_OF_AN_END = "(?<!(?:upper|lower|top|bottom) )";
const filterOf = (kind: LimitKind) => `(?:${LIMIT_WORDS[kind]})(?: (?!(?:but|keep|leave|same|do|not) )[^ ,.;:!?\ue000-\ue009]+){0,5}? ${NOT_OF_AN_END}(?:${FILTERS}|ranges?)|(?:${FILTERS}) (?:on|for|of|to) (?:the )?(?:${LIMIT_WORDS[kind]})`;
const CRITERIA = "criteria|criterion|conditions?";
const LIMITS = `${FILTERS}|${CRITERIA}`;
/** All of them: "without any restriction", "the filters". Not "any dietary restriction", "the criteria for sepsis" or "drop the Smith filter". */
const OF_ALL = "(?: (?:the|my|our|any|all|both|other|these|those|this|that|of|more|further|extra|additional|old|previous|existing|current|remaining|search)){0,3}";
const ANY_LIMIT = `(?:${TAKES_AWAY}|no|without|clear|reset|change|other)${OF_ALL} (?:${NOT_OF_AN_END}(?:${LIMITS}))|(?:any|all|these|those|the)${OF_ALL} (?:${NOT_OF_AN_END}(?:${FILTERS}))|everything(?= ?(?:$|[.,;:!?)\\n]|again|please))`;

// ── Reading a message ──────────────────────────────────────────────────────

/** A mark in the text in place of such a word. None of them can be typed: the characters are taken out of the message first. */
const MARK = { out: "\ue000", away: "\ue001", not: "\ue002", may: "\ue003", in: "\ue004", isOut: "\ue005", mayBeOut: "\ue006", notOnly: "\ue007", permits: "\ue008", only: "\ue009" } as const;
const ANY_MARK = /[\ue000-\ue009]/u;
/** With one of these, what stands behind is or may be left out. */
const DENIES: readonly string[] = [MARK.out, MARK.away, MARK.not, MARK.may];
/** Behind a word that leaves out, and before what it leaves out. */
const STILL = `(?<=[${MARK.out}${MARK.away}](?: (?:the|these|those|all|any|following|topics?|terms?|words?|papers?|articles?|stud(?:y|ies)|trials?|that|which|are|is|about|on|in|with|of|for)){0,5})`;
/** In this order: what one of them has replaced is no longer there for the next. */
const WORDS: readonly (readonly [RegExp, string])[] = [
  [whole(NOT_ONLY), MARK.notOnly],
  [whole(LEAVES_NOTHING_OUT), MARK.in],
  [whole(IS_NOT_OUT), MARK.permits + MARK.in],
  [whole(PERMITS), MARK.permits],
  [whole(MAY_LEAVE_OUT), MARK.may],
  [whole(`(?:${NOT})(?: (?:to|be|really|any|me)){0,2} (?:${WANTED})`), MARK.out],
  [whole(IS_OUT), MARK.isOut],
  [whole(MAY_BE_OUT), MARK.mayBeOut],
  [whole(TAKES_AWAY), MARK.away],
  [whole(LEAVES_OUT), MARK.out],
  [whole(PLAINLY_NOT), MARK.out],
  [whole(NOT), MARK.not],
];
const THAT_IS = "(?:i\\.?e\\.?|e\\.?g\\.?|that is|namely|meaning),?";
const BEHIND_OUT = `(?<=[${MARK.out}${MARK.away}][^\ue000-\ue009]*)`;
const MARKED: typeof WORDS = [
  ...WORDS,
  // "Exclude older papers (before 2018)", or "older papers, i.e. before 2018", says which ones, and "exclude editorials (and letters)" goes on.
  [new RegExp(`${BEHIND_OUT}(?:,? ?\\( ?(?:${THAT_IS} ?)?|,? ${THAT_IS} |(?<=(?<![\\p{L}\\p{Nd}])(?:${OLD}|${NEW})(?:(?: [^ ,]+){0,2} (?:papers?|articles?|stud(?:y|ies)|publications?|literature|research|stuff|ones|${ANY_DESIGN}))?), ?)(?=(?:${IS_OF_YEARS})(?![\\p{L}\\p{Nd}_]))`, "gu"), " "],
  [new RegExp(`${BEHIND_OUT} ?\\( ?(?:${THAT_IS} ?|(?:such as|like) |(?=(?:and|or|plus|also|including) ))`, "gu"), ", "],
  // "Exclude only ER+", "no papers that are only on mice" and "exclude: ER+" go on. "No reviews only ER+" does not.
  [new RegExp(`${STILL} (?:only|just|solely)(?= )|${STILL} ?[:\\n]`, "gu"), ""],
  // "Exclude ER+, since 2020" begins something new, and so do "drop the author and let it run to 2026" and "no letters, our librarian has those".
  [new RegExp(`,(?= ${BEGINS_YEARS}(?![\\p{L}\\p{Nd}_]))`, "gu"), MARK.in],
  [/(?<=, )(?=(?:my|our) )|(?<=(?:^|, |(?<![\p{L}\p{Nd}])(?:and|then|please) ))(?=(?:(?:let|make) (?:it|them|this|that)|go (?:back|up|down|on|from)|(?:set|extend|expand|widen|stretch|move|push|raise|lower|shift) (?:it|them|this|that|the|my)) )/gu, `${MARK.in} `],
  [whole(BEGINS), MARK.in],
  [whole(ONLY), MARK.only],
  [/[;!?()\n]|[.:](?= |$)/gu, MARK.in],
];

/** What may turn round a wish for years. */
const TURNS = WORDS.map(([{ source }]) => source).join("|");
/** Between two things that are left out. In "BRCA1/2" the stroke is part of the name. */
const PARTS = /,|&| \+ (?=\p{L})|(?<=\p{L}{3}) ?\/ ?(?=\p{L}{3})|(?<![\p{L}\p{Nd}_])(?:and|or|nor|plus|und|oder|et|ou|y)(?![\p{L}\p{Nd}_])/u;
/** They say nothing of what is left out: "no other types", "without mice, still only trials", "the rest stays out". */
const NO_THING = "(?:study |publication )?(?:types?|kinds?|sorts?)|else|still|already|anymore|either|rest|others";
/** A part without the small words around it, and nothing if there is no other word: "any papers on surgery please" is "surgery", and "type 1 please" is "type 1". */
function withoutSmall(part: string): string {
  const words = [...part.matchAll(/[\p{L}\p{Nd}_+'-]+/gu)].filter(([word]) => whole(LIMITS).test(word) || (/\p{L}/u.test(word) && !PASSES.has(word) && !whole(ORDERS).test(word)));
  const kept = [...words, ...part.matchAll(whole(ANY_DESIGN))].map(({ index, 0: word }) => [index, index + word.length] as const);
  const end = Math.max(0, ...kept.map(([, stop]) => stop));
  const number = /^(?: \d+)*/.exec(part.slice(end))![0];
  // "Older adults" are one thing, and "older papers" speak of years.
  const saysNothing = (pattern: string) => kept.every(([start, stop]) => whole(pattern).test(part.slice(start, stop)));
  if (saysNothing(`${LIMIT_WORDS.years}|${OLD}|${NEW}`) || (number === "" && saysNothing(`${LIMIT_WORDS.years}|${NO_THING}`))) return "";
  return part.slice(Math.min(...kept.map(([start]) => start)), end) + number;
}
/** One spelling for both sides of the Atlantic: "apnoea" and "apnea", "anaemia" and "anemia", "tumour" and "tumor". And without accents: "Ménière". */
const spelled = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[ao]e(?=[a-z])/g, "e").replace(/(?<=\p{L}{2})our(?=s?(?![\p{L}]))/gu, "or");

/** The words of a text that say something, sorted and in the singular: "surgery for obesity" and "obesity surgery". */
const inAnyOrder = (text: string) =>
  spelled(text).split(/[^\p{L}\p{Nd}+-]+/u).filter((word) => /\p{Nd}/u.test(word) || (word.length > 1 && !PASSES.has(word))).map((word) => word.replace(/(?<=\p{L}{3})ies$/u, "y").replace(/(?<=\p{L}{2}[^su])s$/u, "")).sort().join(" ");

/** What a message says right behind a term that it gives up, and right before one: "ER+ is too narrow", "HER2+ was a typo", "change ER+ to ER-", "ER+ -> ER-". */
const IS_WRONG = new RegExp(`^(?: \\p{L}+){0,2} (?:(?:is|are|was|were) )?(?:(?<=(?:is|are|was|were) )(?:too|wrong|an? (?:typo|mistake|error)|unnecessary)|${MARK.not} (?:what|right|correct|it)|->)(?![\\p{L}\\p{Nd}])`, "u");
const SWITCHED = /(?<![\p{L}\p{Nd}])(?:chang(?:e|ing)|replac(?:e|ing)|swap(?:ping)?|switch(?:ing)?|exchang(?:e|ing))(?: (?:the|from|topic|term|word))* $/u;
/** Said as an order, and not "patients who switch from warfarin". */
const REPLACED = /(?:^|[,\ue000-\ue009]|(?<![\p{L}\p{Nd}])(?:please|and|then|now|just|you|let's|(?:want|like) to)) ?(?:to )?(?:change|replace|swap|switch|exchange)(?: (?:the|from|topic|term|word))* $/u;
/** What was left out may come back, and no paper has to have it: "stroke papers can stay", "you can include vaping again". */
const FINE = "(?:also )?(?:fine|ok|okay|allowed|welcome|alright)";
const MAY_BE = "(?:can|may|could|might) (?:also )?(?:stay|remain|come|appear|be (?:included|in|there|here|back|kept|shown|listed))";
/** And that is all: "semaglutide can be used in type 1 diabetes" and "coffee is ok in pregnancy" go on, and permit nothing. */
const AND_NO_MORE = "(?: (?:in|there|here|back|too|also|again|as well|after all|then|now|really|(?:with|by|for) (?:me|us)|to (?:include|have|see|keep)))*(?= ?(?:$|[.,;:!?)\\n\ue000-\ue009]|(?:and|or|if|when|unless|as|since|because|please|while|alongside|besides?|next to)(?![\\p{L}\\p{Nd}])))";
/** In front of what nothing else may stand beside: "only RCTs", and "limit it to RCTs". In "children only and RCTs are fine" it is said of the children. */
const ONLY_THIS = /(\ue009(?! (?:and|or|but) )|(?<!\p{L})exclusively)([^,\ue000-\ue009]*)$/u;
const LIMITED_TO = `(?<!(?<![\\p{L}\\p{Nd}])(?:${NOT}|no need)(?: [^ ,]+){0,3} )(?:limit|restrict|narrow)(?:ed|ing)?(?: [^ ,]+){0,3} to (?:the )?`;
/** So something stays as it is: "the trials should stay", "leave the years as they are". A "length of stay" does not. */
const AS_IT_IS = "(?:(?:can|may|should|must) )?(?<!(?<![\\p{L}\\p{Nd}])(?:of|an?|hospital|icu|inpatient|long|longer|short|shorter|prolonged|overnight) )(?:stays?|remains?)(?! (?:out|open))|unchanged|untouched|(?<=leave (?:[^ ,]+ ){1,5})alone|as (?:(?:it|they) (?:is|are|was|were)|is|before)(?= ?(?:$|[.,;:!?)\\n]|(?:and|but|please|because|since|as)(?![\\p{L}\\p{Nd}])))";
const STAYS = `${AS_IT_IS}|(?:is|are) ${FINE}`;
/** In "only ER+ and surgery is fine" that is said of the surgery. */
const IS_FINE = new RegExp(`^(?! (?:exclusions?|filters?|limits?) )(?:(?: (?!(?:that|which|who) )\\p{L}+){0,2} (?:${MAY_BE}|are ${FINE})|(?: (?!(?:that|which|who|and|or|but|plus) )\\p{L}+){0,2} is ${FINE})(?![\\p{L}\\p{Nd}])${AND_NO_MORE}`, "u");
const COMES_BACK = /^(?: \p{L}+){0,2} (?:again|back)(?![\p{L}\p{Nd}])/u;
const PERMITTED = /(?<![\p{L}\p{Nd}])(?:can|may|could|allow|permit|bring back|put back)(?: \p{L}+){0,3} $/u;
/** A review or trial of the user's own: "I'm updating a systematic review", "this is for a review". */
const OF_THE_USER = /(?<![\p{L}\p{Nd}])(?:my|our|(?<!(?:\ue004|(?:look|search|ask|hunt)(?:ing)?) )for (?:an?|the)|(?!(?:look|search|ask|hunt|br|add|includ)ing )\p{L}+ing(?: \p{L}{2,3})? (?:an?|the|this))(?: \p{L}+)? $/u;
/** Papers that the user has, or how many there are: "I have enough reviews", "we already have the surgery papers", "too few trials". "Do I have any trials" and "what I have on surgery" ask for them. A mark may stand for the "I" behind a comma. */
const IS_AT_HAND = /(?<![\p{L}\p{Nd}])(?:(?<!(?<!\p{L})(?:if|whether|do|did|what|which|that|all|(?:any|every)thing|papers|studies|articles|ones|those) )(?:i|we|\ue004)(?:'ve|(?: (?:already|also|now))* have)(?: (?:already|now|got|had|read|seen|all|most|many|lots|a lot|of|on|the|these|those|my|our))*|enough|plenty of|(?:too|\ue002|so|very) many|few|(?:hardly|barely|scarcely) any)(?: (?!any )\p{L}+)? $/u;
/** "ER+ tumours should not appear" says nothing clear of ER+, and "ER+ tumours that do not respond" speaks of something else. */
const IS_DENIED = new RegExp(`^((?: [^ ,\ue000-\ue009]+){0,2}) (?:${AUXILIARY}) ${MARK.not}`, "u");
/** "We have already excluded surgery" tells what was done. */
const TELLS = /(?<![\p{L}\p{Nd}])(?:i|we|they|you)(?:'ve| have| had)?(?: (?:already|also|now|just|only))* $/u;
/** "Doesn't semaglutide help?" is a question. */
const ASKS = new RegExp(`(?:^|[${MARK.in}${MARK.only}] ?|why )(?:${AUXILIARY}) $`, "u");

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A word in either number. */
const inAnyNumber = (word: string) => (/\p{L}{3}(?:y|ies)$/u.test(word) ? `${escaped(word.replace(/(?:y|ies)$/, ""))}(?:y|ies)` : `${escaped(word.replace(/(?<=\p{L}{2}[^su])s$/u, ""))}s?`);
/** "NO donors" are about nitric oxide, and "asthma NOT COPD" leaves out COPD, but not in a message that is all capitals. */
const inCapitals = (text: string) => text.replace(/(?<![\p{L}\p{Nd}])NO(?![\p{L}\p{Nd}])/gu, "nnoo").replace(new RegExp(`(?<=[\\p{L}\\p{Nd})] )(?<!(?<![\\p{L}\\p{Nd}])(?:${AUXILIARY}|but|and|or|if|just|why) )NOT(?= (?!only|just))`, "giu"), (not) => (not === "NOT" ? "and not" : not));
/** "Don't" is "do not", what is "no problem" is fine, and the points of a list are parts of a sentence. */
const comparable = (text: string, isTerm = false) =>
  asComparable((isTerm || /\p{Ll}/u.test(text) ? inCapitals(text) : text).replace(/(?<![\p{L}\p{Nd}])w\/o(?![\p{L}\p{Nd}])/giu, "without").replace(/ ?(?:->|\u2192) ?/g, " -> ").replace(/(?<=\d{4}) ?[-\u2013] ?(?=(?:now|today|present)(?![\p{L}]))/giu, " to "))
    .replace(/\bcan(?:not|'?t)\b/g, "can not").replace(/\bwon'?t\b/g, "will not").replace(/\b(do|does|did|is|are|was|were|has|have|had|could|should|would|must|need)n'?t\b/g, "$1 not")
    .replace(/\b(is|are) no problem\b/g, "$1 fine").replace(/\b(?:as well as|along with|together with|in addition to)\b/g, "and").replace(/\s*\n\s*(?:[-*\u2022\u00b7]|\d{1,2}[.)]) +/g, ", ");

/** What several places say together. */
function sideOfAll(sides: readonly Side[]): Side | null {
  const [isAskedFor, isLeftOut, isPermitted] = (["in", "out", "allowed"] as const).map((side) => sides.includes(side));
  if (sides.length === 0) return null;
  if (isAskedFor === isLeftOut) return !isAskedFor && isPermitted && !sides.includes("unclear") ? "allowed" : "unclear";
  return isAskedFor ? "in" : isPermitted ? "unclear" : "out";
}
/** One place where it names the term. */
interface Place {
  readonly side: Side;
  /** It speaks of taking the term out of the search, whatever it does there. */
  readonly isGivenUp: boolean;
  /** Something else takes its place. */
  readonly isReplaced: boolean;
  /** It is not the beginning of something longer: "exclude sleep apnea" does not leave out sleep. */
  readonly isWhole: boolean;
}
/** A study design in a message. */
interface NamedDesign {
  readonly words: string;
  /** What the words can mean, and the designs of which one has to be there. */
  readonly designs: readonly StudyDesign[];
  readonly needed: readonly StudyDesign[];
  readonly side: Side;
  /** The message asks for papers of this design, and does not only mention it. */
  readonly isAsked: boolean;
  /** "Too few trials" and "I have enough reviews" ask for none. */
  readonly isAtHand: boolean;
  /** The words that want no other design beside it, if there are any: "only RCTs", "RCTs only". */
  readonly only: string | null;
  /** "Not just trials" wants them and more, and "also reviews" wants them beside what is there. */
  readonly isKept: boolean;
  readonly isAdded: boolean;
  /** "Do not exclude reviews" and "reviews are fine": they may be there, and nothing else has to go. */
  readonly isPermitted: boolean;
}

class Message {
  /** The message as it can be compared, the same without the terms of several words, and the same with the marks. */
  readonly text: string;
  private readonly apart: string;
  readonly marked: string;
  /** And without the wishes for years, which can have words for something else: "no older than 2020". */
  private readonly besideYears: string;
  /** Where it says years, and of what, if that is only a part of the papers: "no trials before 2018". */
  private readonly wishes: readonly Span[] = [];
  private readonly partly: readonly Span[] = [];
  /** Where it names a term of the search, and where it speaks of a limit. */
  private readonly terms: readonly Span[];
  private readonly limits: readonly Span[];
  /** The terms of the search, the longest first. */
  private readonly known: readonly string[];
  /** As the user wrote it, and the words in capitals. */
  private readonly message: string;
  private readonly capitals: ReadonlySet<string>;

  /** A word that is part of a term leaves nothing out: "migraine without aura". */
  constructor(message: string, terms: readonly string[]) {
    this.message = message;
    this.capitals = new Set((message.match(/(?<![\p{L}\p{Nd}])\p{Lu}[\p{Lu}\p{Nd}]+(?![\p{L}\p{Nd}])/gu) ?? []).map((word) => word.toLowerCase()));
    const isDisease = this.capitals.has("pls") && /\p{Ll}/u.test(message);
    let text = comparable(message.replace(/[\ue000-\ue009]/gu, " ")).replace(SMALL_TALK, (found) => (isDisease && found.includes("pls") ? found : "")).replace(OPENERS, "");
    const anyWord = new RegExp(WORDS.map(([{ source }]) => source).join("|"), "u");
    const known = [...new Set(terms.map((term) => comparable(term, true)))].filter((term) => !SMALL_WORDS.has(term)).sort((a, b) => b.length - a.length);
    for (const term of known) if (anyWord.test(term)) text = text.replace(this.pattern(term), (found) => found.replace(/ /g, "_"));
    this.text = text;
    this.known = known;
    this.apart = known.reduce((rest, term) => (term.includes(" ") ? rest.replace(this.pattern(term), " ") : rest), text);
    this.marked = MARKED.reduce((marked, [pattern, mark]) => marked.replace(pattern, mark), text);
    this.terms = known.flatMap((term) => this.spans(this.pattern(term)));
    // "Older adults" are one thing, before "older" is a word for years.
    this.limits = this.spans(whole(`${ADULT}|${Object.values(LIMIT_WORDS).join("|")}|${LIMITS}`)).filter(([start, end]) => !areSmall(this.marked.slice(start, end)));
    const { asked } = this.years(0);
    this.besideYears = asked.reduceRight((rest, { at: [start, end], of }) => `${rest.slice(0, of?.[0] ?? start)} ${rest.slice(end).replace(/^ instead(?!\p{L})/u, "")}`, this.marked);
    this.wishes = asked.map(({ at }) => at);
    this.partly = asked.flatMap(({ of }) => (of ? [of] : []));
  }

  private pattern = (term: string) => new RegExp(`(?<![\\p{L}\\p{Nd}_])${term.split(" ").map(inAnyNumber).join("[ _]")}(?![\\p{L}\\p{Nd}_]${/[+-]$/.test(term) ? "" : "|[+-](?![\\p{L}\\p{Nd}])"})`, "gu");
  private spans = (pattern: RegExp): Span[] => Array.from(this.marked.matchAll(pattern), ({ index, 0: found }) => [index, index + found.length] as const);

  /** Whether the message leaves something out, in a word that says nothing else. */
  get leavesOut(): boolean {
    return new RegExp(`[${MARK.out}${MARK.away}]|[\\p{L}\\p{Nd}][^${MARK.in}${MARK.only}]*${MARK.isOut}`, "u").test(this.marked);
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
    // "No trials before 2018" leaves out some of them, and nobody can tell on which side the others belong.
    if (this.partly.some(([start, stop]) => start <= at && end <= stop)) return { side: "unclear", isGivenUp: false, isReplaced: false, isWhole };
    let last = before.length - 1;
    while (last >= 0 && !ANY_MARK.test(before[last])) last -= 1;
    const [mark, part] = [before[last] ?? MARK.in, before.slice(last + 1)];
    if ((DENIES.includes(mark) || mark === MARK.permits) && !this.takesThePlace(part, behind)) {
      const object = this.objectOf(last, at);
      const isOutBehind = /^[^,\ue000-\ue009]*\ue005/u.test(behind) && !leavesAnother(/^[^\ue005]*/u.exec(behind)![0]);
      const said = this.sideBehind(mark, part, object && part.slice(object.end - last - 1), object?.isLimit ?? false, mark === MARK.not && ASKS.test(before.slice(0, last)));
      // "Nothing before 2018, and surgery should be excluded", "do not exclude reviews, and letters should be excluded".
      const isOver = isOutBehind && AND.test(part) && (said !== "out" || mark === MARK.permits);
      const side = isOver ? this.sideBefore(end, part, behind) : said;
      if (isOver) return { side, isGivenUp: false, isReplaced: false, isWhole };
      // "Don't leave ER+ out" says it twice.
      const isTwice = side === "out" && areSmall(part) && !AND.test(part) && isOutBehind;
      if (mark === MARK.permits) return { side: side === "out" ? "allowed" : side, isGivenUp: false, isReplaced: false, isWhole };
      return { side: isTwice ? "unclear" : side, isGivenUp: mark === MARK.away && (side === "out" || object === null), isReplaced: false, isWhole };
    }
    if ((mark === MARK.isOut || mark === MARK.mayBeOut) && areSmall(part) && TELLS.test(before.slice(0, last))) return { side: "unclear", isGivenUp: false, isReplaced: false, isWhole };
    const isGivenUp = (mark === MARK.notOnly && areSmall(part.split(AND).at(-1) ?? "")) || IS_WRONG.test(behind) || SWITCHED.test(before) || (/ from (?:the )?$/.test(` ${before}`) && /^(?: (?!up )\p{L}+){0,2} to /u.test(behind));
    return { side: this.sideBefore(end, part, behind), isGivenUp, isReplaced: REPLACED.test(before), isWhole };
  }

  /** "No mice, dogs instead" and "no reviews, trials only": the last part takes the place of what is left out. */
  private takesThePlace = (part: string, behind: string): boolean => AND.test(part) && new RegExp(`^[^,\ue000-\ue009]*(?<![\\p{L}\\p{Nd}])(?:instead|only|${STAYS})(?![\\p{L}\\p{Nd}])`, "u").test(behind);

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
    const isOneList = / (?:and|or|plus|\+) /.test(between) || (rest !== null && !isLimit && mark !== MARK.not);
    return isOneList && !LINKS.test(between) && mark !== MARK.may && (rest !== null || mark !== MARK.not) ? "out" : "unclear";
  }

  /** The side of a term that no such word stands before. */
  private sideBefore(end: number, part: string, behind: string): Side {
    if (/^(?: (?:papers?|articles?|stud(?:y|ies)|ones))? out(?= ?(?:$|[,\ue000-\ue009]|please))/u.test(behind)) return areSmall(part.split(AND).at(-1) ?? "") ? "out" : "unclear";
    if (/^[^,\ue000-\ue009]*\ue008\ue004/u.test(behind)) return "allowed";
    // "Surgery is fine and letters should be excluded", and "the surgery exclusion can stay".
    if (IS_FINE.test(behind)) return "in";
    if (/^ exclusions?(?![\p{L}\p{Nd}])/u.test(behind)) return "unclear";
    const [, until, mark] = /^([^\ue000-\ue009]*)([\ue005\ue006])/u.exec(behind) ?? [];
    if (until === undefined) {
      const between = IS_DENIED.exec(behind)?.[1];
      return between === undefined || between.split(" ").some((word) => SMALL_WORDS.has(word) || word === "which") ? "in" : "unclear";
    }
    if (leavesAnother(until)) return "in";
    // "Breast cancer, ER+ excluded" leaves out the last part only, and "mice, rats and dogs excluded" the whole list.
    if (until.includes(",") && (!/ (?:and|or) [^,]*$/.test(until) || (!/\p{L}.*,/u.test(part) && IS_ANEW.test(until)))) return "in";
    const nearer = [...this.terms, ...this.limits].filter(([start, stop]) => start >= end && stop <= end + until.length && !areSmall(this.marked.slice(start, stop)));
    if (nearer.length > 0 && !AND.test(until)) return / with /.test(until) ? "in" : "unclear";
    return mark === MARK.mayBeOut || LINKS.test(until) || !areSmall(part.split(LEAVE_IT).at(-1)!.split(AND).at(-1)!.split(" with ").at(-1)!) ? "unclear" : "out";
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
  /** The words with which it asks for one of them, and those with which it leaves one out. */
  placesIn = (pattern: string, side: Side = "in"): readonly string[] =>
    this.spans(whole(pattern)).filter((span) => this.sideAt(span) === side && !this.wishes.some(([start, end]) => start < span[1] && span[0] < end)).map(([start, end]) => this.marked.slice(start, end));
  /** The words that match, if there are any. */
  find = (pattern: string): readonly string[] => whole(pattern).exec(this.text)?.slice(0, 1) ?? [];
  /** Whether it has the words of a term, also if they are small: "depression in men". */
  names = (text: string): boolean => this.sideOf(text) !== null || this.pattern(comparable(text, true)).test(this.text);
  /** Whether it names a term only inside a longer one of the search: "sleep" beside "sleep apnea". The next word alone does not show that something else is meant: "BRCA1 carriers". */
  isPartOfMore(text: string): boolean {
    const spans = /[+-]$/.test(text) ? [] : this.spans(this.pattern(comparable(text, true)));
    const isInside = ([start, end]: Span) => this.terms.some(([from, to]) => from <= start && end <= to && !(areSmall(this.marked.slice(from, start)) && areSmall(this.marked.slice(end, to))));
    return spans.length > 0 && spans.every(isInside);
  }
  /** Whether it clearly leaves out this term and nothing longer. */
  leavesOutAll = (text: string): boolean => this.sideOf(text) === "out" && this.placesOf(comparable(text, true)).every(({ isWhole }) => isWhole);
  givesUp = (text: string): boolean => this.placesOf(comparable(text, true)).some(({ isGivenUp, isWhole }) => isGivenUp && isWhole);
  /** Whether an exclusion of it is to stay, although such a word can also take something away. */
  keepsOut = (text: string): boolean => new RegExp(`(?<![\\p{L}\\p{Nd}])(?:${KEEPS_OUT})(?: [^ ,]+){0,3}? ${this.pattern(comparable(text, true)).source}`, "u").test(this.text);
  /** Whether something else is to take its place: "swap warfarin for apixaban". */
  replaces = (text: string): boolean => this.placesOf(comparable(text, true)).some(({ isReplaced, isWhole }) => isReplaced && isWhole);
  /** Whether it is no longer to be left out: "exclude surgery instead of stroke". */
  takesBack = (text: string): boolean => new RegExp(`(?:exclud(?:e|ing)|omit|leave out|leave|without|no) [^,.;]*(?:instead of|rather than) (?:the )?${this.pattern(comparable(text, true)).source}`, "u").test(this.text);
  /** Whether what was left out may come back, and need not be there: "reviews are fine", "include stroke again". */
  onlyPermits = (text: string): boolean => this.spans(this.pattern(comparable(text, true))).some((at) => this.isFineAt(at) || COMES_BACK.test(this.marked.slice(at[1])) || PERMITTED.test(this.marked.slice(0, at[0])) || this.adds(at));
  /** Whether it says no more of something than that it is welcome. Then it may be there, and need not. */
  isFine(text: string): boolean {
    const places = this.spans(this.pattern(comparable(text, true)));
    return places.length > 0 && places.every((at) => this.isFineAt(at));
  }
  /** "Only trials and reviews are allowed" asks for both, and "whether coffee is ok" permits nothing. In "only vaping and reviews are fine" the reviews are welcome. */
  private isFineAt([start, end]: Span): boolean {
    const [found] = IS_FINE.exec(this.marked.slice(end)) ?? [];
    if (found === undefined) return false;
    const clause = lastClause(this.marked.slice(0, start));
    const own = found.includes(" is ") ? clause.split(AND).at(-1)! : clause;
    const [, only] = /\ue009(?! (?:and|or) )([^\ue009]*)$/u.exec(own) ?? [];
    const isDesign = (text: string) => whole(ANY_DESIGN).test(text);
    const isOnly = only !== undefined && (!AND.test(only) || isDesign(only) === isDesign(this.marked.slice(start, end)));
    return !isOnly && !/(?<!\p{L})(?:if|whether|how|when|where|why)(?!\p{L})/u.test(own);
  }
  /** Whether what was left out may be in the search again. "For my review" and "I have enough reviews" only name it. With `isToBe`, whether it has to: "I want the surgery papers", but not "I work in surgery" or "surgery is out now". */
  bringsBack(text: string, isToBe = false): boolean {
    const places = this.spans(this.pattern(comparable(text, true))).filter(([start, end]) => {
      const [before, words] = [this.marked.slice(0, start), this.marked.slice(start, end)];
      return !IS_AT_HAND.test(before) && !(OF_THE_USER.test(before) && whole(ANY_DESIGN).test(words) && !/s$/.test(words));
    });
    const isBack = ["in", "allowed"].includes(this.sideOf(text) ?? "") && (isToBe ? this.onlyPermits(text) || places.some((at) => this.isWish(at)) : places.length > 0);
    return this.takesBack(text) || (isToBe && this.isFine(text)) || isBack;
  }
  /** Whether the words around a place ask for it: there is an order, or nothing but small words. */
  private isWish([start, end]: Span): boolean {
    const clause = `${lastClause(this.marked.slice(0, start)).split(AND).at(-1)} ${/^[^,\ue000-\ue009]*/u.exec(this.marked.slice(end))![0].split(AND)[0]}`;
    return /\ue009|(?<!\p{L})(?:want|need|prefer|interested|show|see|find|give|include|add|again|back|instead)(?!\p{L})/u.test(clause) || (!whole(AUXILIARY).test(clause) && this.explains(Object.values(LIMIT_WORDS).join("|"), clause));
  }
  says = (pattern: string): boolean => whole(pattern).test(this.text);
  /** Whether it tells to leave something as it is. */
  keeps = (pattern: string): boolean => this.says(`(?:${KEEPS})(?: (?:${ITS}))* (?:${pattern})(?! (?:out|open|off|away)(?![\\p{L}\\p{Nd}]))|(?:${pattern})(?: (?:${FILTERS}|ranges?))? (?:${AS_IT_IS})`);
  /** The same for words that say nothing as a part of a term, as in "heart conditions" and "type 2 diabetes", or of other words. */
  saysApart = (pattern: string, others?: string, text = this.apart): boolean => whole(pattern).test(others === undefined ? text : text.replace(whole(others), " "));
  /** Whether it says a word of this thing: beside it (or `near`) in the same part of a sentence, or in a part that has nothing else, as in "too few trials, show me everything". In "also papers on stroke, same years" the "also" says nothing of the years, and "everything, trials only" asks for trials. */
  saysOf(thing: string, word: string, others?: string, near = thing): boolean {
    const parts = this.apart.split(/[,.;:!?\n]| (?:and|but|then) /);
    const isAsked = (part: string) => this.saysApart(thing, others, part) && !/(?<!\p{L})(?:few|enough|hardly|barely|not)(?!\p{L})/u.test(part);
    const isAlone = (part: string, n: number) => areSmall(part.replace(whole(`${word}|else|others?|show|give|find|get|want|need|like|love|let`), " ")) && !parts.slice(n + 1).some(isAsked);
    return this.saysApart(thing, others) && parts.some((part, n) => this.saysApart(word, others, part) && (this.saysApart(near, others, part) || isAlone(part, n)));
  }
  /** And for words that say nothing in a wish for years: "extend the years to 2025". */
  saysBesideYears = (pattern: string): boolean => whole(pattern).test(this.withoutTerms(this.besideYears));
  private withoutTerms = (text: string) => this.known.reduce((rest, term) => rest.replace(this.pattern(term), " "), text);
  /** Whether a text has no words but the terms of the search, those for years and designs, orders, small ones, and `others`. */
  explains = (others = "", text = this.besideYears): boolean => areSmall(this.withoutTerms(text).replace(whole(`${ORDERS}|${LIMIT_WORDS.years}|${LIMIT_WORDS.study_design}${others && `|${others}`}`), " "));

  /** "Only since 2020": it has no word for anything but years. Ages have the same words. */
  get isAboutYears(): boolean {
    return this.says(LIMIT_WORDS.years) && !this.says(AGES) && areSmall(this.besideYears.replace(whole(`${LIMIT_WORDS.years}|${ORDERS}`), " "));
  }
  /** What it says at one place of a limit. "Not only trials" and "not just since 2020" ask for neither. */
  private sideAt(at: Span): Side {
    const { side, isGivenUp } = this.read(at);
    return side === "in" && isGivenUp ? "allowed" : side;
  }
  /**
   * The same for years, and what they are said of if that is only a part of the papers. "No
   * case reports, before 2018" and "no case reports since 2020" leave out the case reports
   * only, "exclude reviews and anything before 2018" the old papers as well, and "no trials
   * before 2018" the old trials.
   */
  private sideOfYears(at: Span, isLastYear: boolean): { readonly side: Side; readonly of: Span | null } {
    // "Change the start to 2012" gives up no start, and "start in 2012 and surgery should be excluded" does not leave it out.
    const [, mark, clause] = /([\ue000-\ue009]?)([^\ue000-\ue009]*)$/u.exec(this.marked.slice(0, at[0]))!;
    const side = !IS_ONE_END.test(this.marked.slice(...at)) ? this.sideAt(at) : DENIES.includes(mark) ? this.read(at).side : "in";
    const until = /^([^,\ue000-\ue009]*)\ue005/u.exec(this.marked.slice(at[1]))?.[1];
    const isOutBehind = until !== undefined && areSmall(until.replace(whole(AUXILIARY), " "));
    const as = (said: Side, of: Span | null = null) => ({ side: said, of });
    const own = clause.split(AND).at(-1)!;
    // "Do not exclude reviews, and start in 2015."
    if (mark === MARK.permits && own.trim() === "" && own !== clause) return as("in");
    if (mark !== MARK.out && mark !== MARK.away && !isOutBehind) return as(side);
    const names = (text: string) => whole(ANY_DESIGN).test(text) || this.withoutTerms(text) !== text;
    // But "2018 excluded" and "no reviews or 2018" leave it out.
    const isLeftOutToo = isOutBehind || (/^\d+s?$/.test(this.marked.slice(...at)) && /(?<!\p{L})(?:and|or|nor) $/u.test(clause));
    if (own.trim() === "" && own !== clause) return as(names(clause) && !isLeftOutToo ? "in" : side);
    if (names(own) || !areSmall(own.replace(whole(`${LIMIT_WORDS.years}|${OLD}|${NEW}`), " "))) return isLastYear || isOutBehind ? as("out", [at[0] - own.length, at[0]]) : as(names(clause) ? "in" : side);
    // "Exclude older papers (since 2018)" says which ones stay.
    if (whole(OLD).test(own)) return as(isLastYear ? "out" : "in");
    if (whole(NEW).test(own)) return as(isLastYear ? "in" : "out");
    // "No reviews, papers since 2020" asks for those papers.
    const isJoined = own === clause || whole("(?:any|every)thing|all|those|ones|stuff").test(own) || (isLastYear && /(?:and|or|nor|plus)$/.test(clause.slice(0, clause.length - own.length)));
    return as(isJoined || isOutBehind ? "out" : "in");
  }
  /** The years it asks for. */
  years = (thisYear: number) => readYears(this.marked, (at, isLastYear) => this.sideOfYears(at, isLastYear), areSmall, (word) => this.capitals.has(word), thisYear);
  /** Whether it adds years or designs to those that are there: "also 2015 to 2018" does, and "2018 to 2022, and also reviews" adds the reviews. */
  adds = (at: Span): boolean => addsIn(this.clauseAround(at)) && !whole("only|just").test(this.text.replace(whole(NOT_ONLY), " "));
  /** The same for years. "2023, too", "only RCTs, and also 2023", "just add 2023" and "expand it to the last five years" add some, and "also only 2023" wants that year alone. "And 2023" adds one if it lies outside the others. */
  addsYears(at: Span, isOutside: boolean): boolean {
    const clause = this.clauseAround(at, true).replace(whole(`${NOT_ONLY}|(?:that|which|who) also`), " ").replace(/ (?:the|my) (?:years?|range|dates?|search|results?)(?!\p{L})/gu, "");
    const isOneMore = isOutside && (new RegExp(`^ *(?:[&+]|(?:and|${ONE_MORE})(?!\\p{L}))`, "u").test(this.text) || whole(ONE_MORE).test(clause)) && !this.says("now|instead");
    // "Also change it to 2024" is an order, and "also papers on climate change to 2024" has a topic.
    const isSet = whole(SETS_YEARS).test(clause) || Array.from(clause.matchAll(whole(`${INSTEAD}|set(?: (?:it|this|that|them))? to`))).some(({ index }) => areSmall(clause.slice(0, index)));
    return whole(`${STRETCHES}|stretch`).test(clause) || ((isOneMore || addsIn(clause)) && !isSet) || this.isOrderedBefore(at);
  }
  /** Whether an order for more years stands in front of these, apart from them: "add another period, 2023 to 2025", but not "add apnea, 2023 to 2025". */
  private isOrderedBefore([start, end]: Span): boolean {
    const [before] = this.text.split(this.marked.slice(start, end).replace(/[\ue000-\ue009]/gu, "").trim(), 1);
    const orders = this.withoutTerms(before).split(/[,.;:!?\n]/).slice(0, -1);
    return orders.some((order) => whole(MORE_YEARS).test(order) && addsIn(order) && !whole(ADDS_NONE).test(order)) && !this.says(GIVES_UP_YEARS);
  }
  /** The part of a sentence that a place stands in. With `isWide` an "also" counts as well that only a comma keeps apart, and a line break stands for the place. */
  private clauseAround([start, end]: Span, isWide = false): string {
    const words = this.marked.slice(start, end).replace(/[\ue000-\ue009]/gu, "").trim();
    const [before, behind = [""]] = this.text.split(words, 2).map((text) => text.split(/[,.;:!?\n]| (?:and|but) /));
    const adding = whole(`${ADDS}|include|including|plus|${ONE_MORE}`);
    // "Since 2015, also trials" adds the trials.
    const onlyAdds = (part = "") => {
      const rest = part.replace(adding, " ").replace(whole(`years?|${OLD}|${NEW}`), " ");
      return isWide && part.search(adding) >= 0 && areSmall(rest) && !whole(OTHER_LIMITS).test(rest);
    };
    const ahead = before.slice(0, -1).filter((part) => part.trim() !== "").at(-1);
    return `${onlyAdds(ahead) ? ahead : ""}${before.at(-1)}${isWide ? "\n" : " "}${behind[0]}${onlyAdds(behind[1]) ? behind[1] : ""}`;
  }
  /** The words that want nothing else beside what stands here, or null: "only RCTs", "Smith only". "Only three RCTs" counts them, and "just add RCTs" keeps the others. */
  private onlyAt([start, end]: Span): string | null {
    const [words, behind] = [this.marked.slice(start, end), this.marked.slice(end)];
    const [, order, between = ""] = ONLY_THIS.exec(this.marked.slice(0, start)) ?? [];
    if (whole(ADDS).test(`${between} ${/^[^,.;:!?\n\ue000-\ue009]*/u.exec(behind)![0].split(AND)[0]}`)) return null;
    if (/^ (?:only(?![\p{L}\p{Nd}])|\ue009)/u.test(behind)) return `${words} only`;
    return order !== undefined && this.explains("", between) && !whole(COUNT).test(between) ? `${order} ${words}` : (this.find(LIMITED_TO + escaped(words))[0] ?? null);
  }
  /** The same for an author or a journal. */
  onlyOf = (name: string): string | null => wordsOf(name).flatMap((word) => this.spans(this.pattern(word)).map((at) => this.onlyAt(at))).find((only) => only !== null) ?? null;
  /** Whether a topic or a limit may become wider. */
  get widens(): boolean {
    return this.says(WIDENS) || this.saysBesideYears(STRETCHES);
  }

  /** The study designs it names. */
  get designs(): readonly NamedDesign[] {
    return designsIn(this.marked).map(({ index, words, designs, needed }) => {
      const [before, behind] = [this.marked.slice(0, index), this.marked.slice(index + words.length)];
      // "Reviews of trials" asks for the reviews, and "other than CPAP trials" for none. In "adherence to guidelines" and "the trials registry" it is a word on the way.
      const isOfAnother = (/ of (?:the |all )?$/.test(before) && whole(ANY_DESIGN).test(before)) || (new RegExp(`[${DENIES.join("")}][^,\ue000-\ue009]*$`, "u").test(before) && !this.takesThePlace(/[^\ue000-\ue009]*$/u.exec(before)![0], behind));
      const next = /^ ?([^ ]*)/.exec(behind)![1];
      const isAlone = /^ (?:only(?![\p{L}\p{Nd}])|\ue009)/u.test(behind) || ((/s$/.test(words) || /(?:^| )(?:an?|any) (?:[^ ]+ )?$/.test(before)) && this.explains("", /[^,.;:\ue000-\ue009]*$/u.exec(before)![0]) && (/^(?:\p{L}{3,}(?:ed|ing)|done|run)$/u.test(next) || this.explains("", next)));
      const { side: said, isReplaced } = this.read([index, index + words.length]);
      // "My systematic review" and "a guideline update" ask for none.
      const isOther = !/s$/.test(words) && (OF_THE_USER.test(before) || (!SAYS_DESIGN.test(words) && !this.explains("", next)));
      const side = said !== "in" ? said : isReplaced ? "out" : isOther ? "unclear" : this.sideAt([index, index + words.length]);
      const isKept = side === "allowed" && new RegExp(`${MARK.notOnly} (?:the |on |an? )?$`, "u").test(before);
      const isAtHand = IS_AT_HAND.test(before);
      const only = this.onlyAt([index, index + words.length]);
      return { words, designs, needed, side, isAtHand, only, isKept, isPermitted: said === "allowed" || this.isFine(words), isAdded: side === "in" && this.adds([index, index + words.length]), isAsked: side === "in" && !isOfAnother && !isAtHand && (SAYS_DESIGN.test(words) || isAlone) };
    });
  }

  /** The names behind "by" and "published in", with a capital as the user wrote them: authors and journals, or something else that has to be in the search. */
  get namedSources(): readonly { readonly name: string; readonly isJournal: boolean }[] {
    const found = Array.from(this.message.matchAll(SOURCES), ([, by, where]) => (by ?? where).split(/,| and | or | & /).map((name) => ({ name: name.trim().replace(TITLES, "").replace(/['\u2019]s$/, ""), isJournal: by === undefined }))).flat();
    const byName = new Map(found.filter(({ name }) => name !== "").map((source) => [source.name, source]));
    // The last word that is no initial stands for the name.
    const isAskedFor = ({ name }: { readonly name: string }) => sideOfAll(this.spans(this.pattern(comparable(name.match(/[^ ]*\p{Ll}[^ ]*/gu)?.at(-1) ?? name, true))).map((span) => this.sideAt(span))) === "in";
    return [...byName.values()].filter(isAskedFor);
  }

  /** What it leaves out, part by part: "no reviews or case reports" has two. What it says of years stands in `years`. With all of `DENIES`, also what it may leave out. */
  leftOut(marks = MARK.out + MARK.away): readonly string[] {
    const text = this.known.reduce((rest, term) => rest.replace(this.pattern(term), (found) => found.replace(/ /g, "_")), this.besideYears);
    // "Sleep, reviews excluded" leaves out the last part only, and "reviews, letters and case reports excluded" all of them.
    const listed = (before: string) => (/,(?!.* (?:and|or) [^,]*$)/.test(before) || IS_ANEW.test(before) ? before.slice(before.lastIndexOf(",")) : before);
    const found = Array.from(text.matchAll(new RegExp(`[${marks}]([^\ue000-\ue009]*)|([^\ue000-\ue009]*)${MARK.isOut}`, "gu")), ([, behind, before = ""]) => behind ?? listed(before.split(LEAVE_IT).at(-1)!));
    return found.flatMap((part) => part.split(PARTS).filter((one, n) => !whole(n > 0 ? `${STAYS}|only|instead` : STAYS).test(one))).map(withoutSmall).filter((part) => part !== "");
  }

  /** Whether such a part names a term, in either number, in British or American spelling, and in any order: "surgery for obesity". A word of the term may stand elsewhere, as in "type 2 diabetes, not type 1", or be known from the search before. */
  isIn(part: string, text: string, isKnown = false): boolean {
    const term = comparable(text, true);
    const has = (one: string, other: string) => this.pattern(spelled(other)).test(spelled(one));
    return (inAnyOrder(part) !== "" && inAnyOrder(part) === inAnyOrder(term)) || has(part, term) || (has(term, part) && (isKnown || wordsOf(text).every((word) => this.pattern(word).test(this.text))));
  }
  /** Whether it names all of the part: "sleep" is not "sleep apnea". */
  isAllOf(part: string, text: string): boolean {
    const words = inAnyOrder(comparable(text, true)).split(" ");
    return this.isIn(part, text) && (/[+-]$/.test(comparable(text, true)) || inAnyOrder(part).split(" ").every((word) => words.includes(word)));
  }

  /** Words of `text` as the user wrote them. Words for years may have stood between them. */
  quoted(words: string): string {
    const parts = words.replace(/\ue009 ?/gu, "only ").replace(/(?<![\p{L}\p{Nd}])nnoo(?![\p{L}\p{Nd}])/gu, "NO").split(/[^\p{L}\p{Nd}+-]+/u).filter((word) => word !== "");
    const typed = (word: string) => (word === "not" ? "(?:\\p{L}+n['\u2019]?t|not)" : word === "only" ? "(?:only|just|solely)" : escaped(word));
    const find = (pattern: string) => new RegExp(pattern, "iu").exec(this.message)?.[0];
    return find(parts.map(typed).join("[^\\p{L}\\p{Nd}]{1,3}")) ?? (parts.length > 1 ? find(`${typed(parts[0])}[^,;.!?\\n]{1,${words.length + 30}}?${typed(parts.at(-1)!)}`) : undefined) ?? parts.join(" ");
  }
  /** What these years are said of if that is only a part of the papers. */
  partOf = ({ of }: AskedYears): string | null => of && this.marked.slice(...of);
  /** The words for a wish for years, with the one that turns it round: "nothing before 2018", "2018 should be excluded". */
  wordsFor({ at: [start, end], isLeftOut }: AskedYears): string {
    const words = this.marked.slice(start, end);
    const turned = isLeftOut ? new RegExp(`(?:${TURNS})(?:(?! (?:${TURNS})) [^ ]+){0,4}? ${escaped(words)}|${escaped(words)}(?: [^ ,]+){0,3}? (?:${IS_OUT}|${MAY_BE_OUT})(?!\\p{L})`, "u").exec(this.text)?.[0] : undefined;
    return this.quoted(turned ?? words);
  }

  /** Whether any word of a text is in the message, apart from the small ones. */
  sharesAWordWith = (text: string): boolean => wordsOf(text).some((word) => this.pattern(word).test(this.text));
  /** The same for an author, whose name is no part of a topic: "Lynch syndrome" names nobody. */
  namesSomeone = (name: string): boolean => wordsOf(name).some((word) => this.pattern(word).test(this.withoutTerms(this.text))) || this.namedSources.some((source) => !source.isJournal && sharesAName(source.name, name));
  /** The same for a journal, which the user writes with a capital or behind "published in": "sleep apnea and stroke" names none. */
  namesJournal = (name: string): boolean => {
    const capitals = comparable((this.message.match(/(?<!(?:^|[.!?:\n])[ "'(]*)(?<![\p{L}\p{Nd}])\p{Lu}[\p{L}\p{Nd}'-]*/gu) ?? []).join(" , "), true);
    const isNamed = (word: string) => this.pattern(word).test(capitals) || this.says(`(?:published|papers|articles|trials|reviews) in (?:the )?${this.pattern(word).source}`);
    return this.abbreviates(name) || wordsOf(name).some(isNamed) || (this.says("journals?") && this.sharesAWordWith(name));
  };
  /** Whether it has the initials of a journal, or the long form of a short one: "NEJM" and "N Engl J Med", "New England Journal" and "N Engl J Med". */
  private abbreviates(name: string): boolean {
    const words = comparable(name, true).split(/[^\p{L}]+/u).filter((word) => word !== "" && !/^(?:the|of|and|for|in)$/.test(word));
    const initials = words.map((word) => word[0]).join("");
    return (initials.length > 2 && this.says(initials)) || words.some((word) => word.length > 2 && !PASSES.has(word) && this.says(`${word}\\p{L}+`));
  }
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

/** The words for a wish that is noted as not applied, beside its own. */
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
const NOT_ONE_MORE = "(?<!(?<![\\p{L}\\p{Nd}])(?:add|include|also|with|one|and)(?: an?| the)? )";
/** Nothing of the old search is wanted. */
const NEW_SEARCH =
  "start(?:ing)? (?:over|again|afresh|anew|from scratch)|begin again|from scratch|" +
  `(?:reset|(?:reset|clear|forget|scrap|drop|delete|remove) (?:${EVERYTHING}))(?= ?(?:$|[.,;:!?)\\n]|(?:and|then|but|except|other than|apart from|please)(?![\\p{L}\\p{Nd}])))|` +
  `${NOT_ONE_MORE}(?:new|different) (?:search|topic)`;
/** It may go. "Another question" can also go on with what is there. */
const STARTS_OVER = `${NEW_SEARCH}|${NOT_ONE_MORE}(?:new|another|different) (?:search|topic|question)`;
/** Something takes the place of what was there, and the message need not say of what. */
const INSTEAD =
  "instead|rather(?!(?: \\p{L}+){0,2} (?:in|for|with|since)(?![\\p{L}\\p{Nd}]))|i (?:meant|mean)(?! (?:only|just|in|for|with|since)(?![\\p{L}\\p{Nd}]))|(?:change|switch|swap|replace|turn|move|go)(?: (?:it|that|this|them))? (?:to|into|with|by|for)|" +
  "make (?:it|that|this)(?! (?:only|just|in|for|with|since|about)(?![\\p{L}\\p{Nd}]))";
/** What is added takes no place. */
const ADDS = "also|as well|add|both|too(?= ?(?:$|[.,;:!?)\\n]|(?:please|and|but)(?!\\p{L})))";
/** What else a search can be limited to. */
const OTHER_LIMITS = Object.entries(LIMIT_WORDS).filter(([kind]) => kind !== "years").map(([, words]) => words).join("|");
const ONE_MORE = "additionally|in addition|furthermore|moreover|on top of (?:that|this|these|those)";
/** More years, as an order calls them: "another period", "three more years". "A date filter" may take the place of the old one. */
const PERIODS = "(?:(?:time|year|date|publication) ?)*(?:period|range|frame|span|window|interval)s?";
const MORE_YEARS = `(?:another|more|second|third|additional|extra|further|separate|${OLD}|${NEW}|${COUNT}) (?:\\p{L}+ of )?(?:years|dates|${PERIODS})`;
/** It adds none: "I don't want to add another period", "why did you add another period?" */
const ADDS_NONE = "not(?! forget)|never|no|did|use";
/** Nor does it if the old years go: "forget the old period, add a new one". */
const GIVES_UP_YEARS = `instead|rather|replac\\p{L}+|(?:change|switch)(?: \\p{L}+)? to|not \\d{4}|(?:${TAKES_AWAY}|clear|reset|scrap)(?: \\p{L}+){0,2} (?:years?|dates?|ones?|\\d{4}|${PERIODS})`;
const addsIn = (clause: string) => whole(`${ADDS}|include|including`).test(clause) || /^ *plus /.test(clause);
/** These years are all that is wanted: "only include 2015 to 2018", "also limit it to them", "and change it to them". "Just add 2023" wants the others too. */
const SETS_YEARS = `(?:only|solely)(?!.* (?:also|add(?! on ))(?!\\p{L}))|just(?![^]* (?:${ADDS})(?!\\p{L}))|(?:limit|restrict|narrow)(?:ed)?(?: (?:it|this|that|them|down))* to`;
const WIDENS = "also|too|as well|or|plus|add|include|including|both|more|synonyms?|similar|related|other (?:names?|words?|terms?|forms?)|spellings?|variants?";
/** The same, but "extend it to 2025" widens the years only. */
const STRETCHES = "wid(?:er|en)|broad(?:er|en)|expand|extend";
const LIFTS = `${ADDS}|${NOT_ONLY}|any|all|every(?:thing)?|regardless|irrespective|whatever|no matter|no preference|irrelevant|unimportant|further|older|earlier|more(?! recent)|again|instead|matters?|open|include|including|reset|clear`;
/** All exclusions are taken back. "The exclusion of insomnia" speaks of that one. */
const NO_EXCLUSIONS = `${NOT_DENIED}(?:${TAKES_AWAY}|clear|reset|no|without)(?: (?:the|my|any|all|these|those|other|more)){0,3} exclusions?(?! of(?![\\p{L}\\p{Nd}]))`;
/** "Forget the years", but not "skip the years before 2018". */
const NO_YEARS = `${NOT_DENIED}(?:${TAKES_AWAY}|clear|reset)(?: (?:the|my|any|all|these|those)){0,2} (?:years?|dates?)(?= ?(?:$|[.,;:!?)\\n]|(?:and|but|then|please|${REASON})(?![\\p{L}\\p{Nd}])))`;

/** The reverse, and what may stand between: "keep the years", "for the same years", "don't change the limit to trials". */
const KEEPS = `(?<!(?:${NOT}|no)(?: (?!(?:but|and) )\\p{L}+){0,3} )(?:keep(?:ing)?|retain|preserve)|same|(?:${NOT}|no need to) (?:change|touch|alter|modify|lose|${TAKES_AWAY})|(?:in|from|for|within|during) (?:these|those|that)`;
const ITS = `the|my|our|all|other|both|these|those|this|that|same|current|old|previous|existing|original|publication|year|study|${FILTERS}|ranges?|to|on|for|of`;
const THE_YEARS = "years?|dates?|periods?|time (?:periods?|frames?|spans?|ranges?)";

const limitsOf = ({ plan, local }: SearchState) => [...plan.limits, ...local];
const namesOf = (limit: object | undefined): readonly string[] => (limit !== undefined && "names" in limit ? (limit.names as readonly string[]) : []);
/** The designs of a limit in a message, and the words for any of them. */
const ownDesigns = (message: Message, old: OpenLimit | LocalLimit) => (old.kind === "study_design" ? message.designs.filter(({ designs }) => designs.some((design) => old.designs.includes(design))) : []);
const ANY_TYPE = "designs?|types?|kinds?";
/** Whether these are all designs of a limit: "no reviews" says nothing of the trials in one to both. */
const areAllOf = (old: OpenLimit | LocalLimit, named: readonly NamedDesign[]) => old.kind === "study_design" && old.designs.every((design) => named.some(({ designs }) => designs.includes(design)));
/** "Keep the year limit" keeps the years. "Same filters, but any year" keeps those of which the message says nothing else. */
function isToStay(message: Message, old: OpenLimit | LocalLimit, words: string): boolean {
  const own = ownDesigns(message, old);
  const isNamed = own.some(({ isKept }) => isKept) || areAllOf(old, own) || message.saysApart(old.kind === "study_design" ? ANY_TYPE : LIMIT_WORDS[old.kind], old.kind === "years" ? AGES : undefined) || namesOf(old).some((name) => message.sharesAWordWith(name));
  return message.keeps(words) || (message.keeps(LIMITS) && !isNamed);
}
/** A limit may be changed if the message speaks of it, or of limits without saying which. It may be lifted if the message does not only ask for it: "only trials on sleep" lifts no limit on designs. */
function isLimitAsked(message: Message, old: OpenLimit | LocalLimit, now: object | undefined): boolean {
  const apart = old.kind === "years" ? AGES : undefined;
  const own = ownDesigns(message, old);
  const ownWords = old.kind === "years" ? YEAR_WORDS : LIMIT_WORDS[old.kind];
  const isNamed = message.saysApart(ownWords, apart) || [old, now].some((limit) => namesOf(limit).some((name) => message.sharesAWordWith(name)));
  const words = [ownWords, ...namesOf(old).flatMap((name) => wordsOf(name).map(escaped))].join("|");
  // "Also reviews" and "reviews are fine" do not lift a limit to trials, nor does "exclude reviews". "Any design is fine", "not only trials" and "no trials" do.
  const general = old.kind === "study_design" ? ANY_TYPE : ownWords;
  // "The years are fine, but no trials" keeps the years, and "only Smith, no reviews" the author.
  const isLeftOut = areAllOf(old, own.filter(({ side }) => isNotAskedFor(side))) || [old.kind === "study_design" ? `${general}|${NOT_OF_AN_END}(?:${LIMITS})` : words, filterOf(old.kind)].some((pattern) => message.sidesOf(pattern).some((side) => side !== "in"));
  const isNotOnly = own.some(({ isKept }) => isKept) || (old.kind !== "study_design" && message.saysOf(words, NOT_ONLY, apart));
  const isOpened = message.saysOf(words, LIFTS, apart, general) || (old.kind !== "years" && message.saysOf(general, "fine|ok|okay"));
  if (isNamed && (now !== undefined || isLeftOut || isNotOnly || isOpened)) return true;
  return message.saysApart(ANY_LIMIT) && !Object.values(LIMIT_WORDS).some((words) => message.saysApart(words));
}
/** The same for a limit whose parts stand in another order. */
const inOrder = (limit: object) => JSON.stringify(limit, (_, value: unknown) => (Array.isArray(value) ? [...value].sort() : value));
/** Whether a limit that is to stay has gone, or has changed although the message names nothing in it, or has lost one of its names: "keep the trials", "the same authors", "also papers by Jones". */
function isLost(message: Message, old: OpenLimit | LocalLimit, now: object | undefined): boolean {
  const words = (names: readonly string[]) => names.flatMap((name) => wordsOf(name).map(escaped)).join("|");
  const without = (some: readonly string[], others: readonly string[]) => some.filter((name) => !others.some((other) => sharesAName(name, other)));
  // "Keep the authors, but not Jones" names what changes.
  const isNamed = old.kind === "study_design" ? message.designs.length > 0 : old.kind === "indexed_age" ? message.says(`${CHILD}|${ADULT}|${AGES}`) : [old, now].some((limit) => namesOf(limit).some((name) => message.sharesAWordWith(name)));
  if ((now === undefined || (!isNamed && inOrder(now) !== inOrder(old))) && isToStay(message, old, LIMIT_WORDS[old.kind])) return true;
  const [gone, fresh] = [without(namesOf(old), namesOf(now)), without(namesOf(now), namesOf(old))];
  const isAdded = fresh.length > 0 && message.saysOf(words(fresh), ADDS);
  return gone.some((name) => message.keeps(words([name])) || (isAdded && message.sideOf(name) !== "out"));
}
const droppedWishes = (before: SearchState, after: SearchState) => before.plan.not_applied.filter(({ ref }) => !after.plan.not_applied.some((other) => other.ref === ref));

/** Whether a term says the same as another and more, or the same of the other sign: "ER+ breast cancer" for "breast cancer", "ER-" for "ER+". */
function isFurther(term: string, old: string): boolean {
  const names = (text: string) => ` ${comparable(text, true).replace(/(?<=[\p{L}\p{Nd}])[+-]+(?![\p{L}\p{Nd}])/gu, "")} `;
  return names(term).includes(names(old));
}

/** Left out, or nobody can tell. */
const isNotAskedFor = (side: Side | null): boolean => side === "out" || side === "unclear";
const limitIn = (state: SearchState, kind: LimitKind) => limitsOf(state).find((limit) => limit.kind === kind);
const isSameLimit = (one: object | undefined, other: object | undefined) => JSON.stringify(one) === JSON.stringify(other);
/** The limits of a search that were not there before, or were others. */
const newLimits = (before: SearchState, after: SearchState) => limitsOf(after).filter((limit) => !isSameLimit(limit, limitIn(before, limit.kind)));

/** The limits that are another now, gone included. */
const changedLimits = (before: SearchState, after: SearchState) =>
  limitsOf(before).flatMap((old) => {
    const now = limitIn(after, old.kind);
    return isSameLimit(now, old) ? [] : [{ old, now }];
  });

const designLimit = ({ plan }: SearchState): readonly StudyDesign[] => plan.limits.flatMap((limit) => (limit.kind === "study_design" ? limit.designs : []));
/** Whether the search before left out papers of a design by its words. */
const wasLeftOut = (before: SearchState, design: StudyDesign) => termsOf(before.plan.concepts, "exclude").some(({ text }) => designsIn(comparable(text, true)).some(({ designs }) => designs.includes(design)));

const yearsIn = ({ plan }: SearchState) => plan.limits.find((limit) => limit.kind === "years") ?? { from: null, to: null };
const ENDS = ["from", "to"] as const;
type End = (typeof ENDS)[number];
const OTHER_END = { from: "to", to: "from" } as const;
/** Whether all papers of a search are what a text names: "semaglutide trials" needs the topic and the design. Only then can years that are said of them hold for the whole search. */
function hasOnly(said: Message, state: SearchState, what: string): boolean {
  const [designs, named] = [designLimit(state), designsIn(what).flatMap(({ designs }) => designs)];
  const required = textsOf(termsOf(state.plan.concepts, "require"));
  const topic = what.replace(whole(`${ANY_DESIGN}|${OLD}|${NEW}`), " ");
  const isLimited = named.length === 0 || (designs.length > 0 && designs.every((design) => named.includes(design))) || required.some((text) => whole(ANY_DESIGN).test(comparable(text, true)) && said.isIn(what, text));
  return isLimited && (areSmall(topic) || required.some((text) => said.isIn(topic, text)));
}
/**
 * The wishes for years that a search does not fulfil, and whether it has an end that the
 * message does not ask for. An end that is not spoken of stays as it was. It goes only when
 * the years are replaced, or when it does not go with the other end: "since 2020" ends a
 * limit to 2015-2018.
 *
 * A limit is one range without a gap. So years are added only if they overlap the ones that
 * were there or follow on them, and years are left out only at an end: "2015 to 2020, except
 * 2020" can be 2015-2019. All else stays unfulfilled, and the user decides.
 */
function compareYears(said: Message, before: SearchState, after: SearchState, thisYear: number): { readonly unfulfilled: readonly AskedYears[]; readonly isInvented: boolean } {
  const years = said.years(thisYear);
  const [old, now, limit] = [yearsIn(before), yearsIn(after), limitIn(before, "years")];
  const isYear = (year: YearEnd[number] | undefined): year is number => typeof year === "number";
  const textOf = ({ at }: AskedYears) => said.marked.slice(...at);
  const isOneEnd = (some: AskedYears) => IS_ONE_END.test(textOf(some));
  const isOneYear = ({ said: { from, to } }: AskedYears) => isYear(from[0]) && from[0] === to[0];

  // "Also 2015 to 2018" and "2023 as well" add them to the years that were there, and "and 2015 to 2018" does if they are not among them. "Also nothing before 2015" does not.
  const isMore = ({ from: [start], to: [end] }: AskedYears) =>
    isYear(start) && isYear(end) ? start < (old.from ?? start) || end > (old.to ?? end) : (isYear(start) && start > (old.to ?? start)) || (isYear(end) && end < (old.from ?? end));
  // "Also papers starting in 2023" are more papers. "Also stop at 2019" and "also go back to 2005" move one end.
  const movesOneEnd = (some: AskedYears) => {
    const [, isBack, isSince, isUntil] = /^(?:((?:as far )?back)|(starting|beginning)|(ending|stopping))(?!\p{L})/u.exec(textOf(some)) ?? [];
    return isBack ? some.from.some((year) => isYear(year) && year < (old.from ?? year)) : isOneEnd(some) && !isSince && !(isUntil && isMore(some));
  };
  const added = new Set([...years.asked, ...years.bare].filter((some) => limit !== undefined && !some.isLeftOut && !movesOneEnd(some) && (some.isAdded || said.addsYears(some.at, isMore(some)))));

  // What was there is given up in "2015 to 2020 instead of 2010 to 2020", "not stop at 2019" and "start in 2005, not 2008". "Nothing from the last five years" leaves them out, which one limit can do, and "except 2020" a year that was there.
  const turned = new Map(years.asked.filter(({ isLeftOut }) => isLeftOut).map((some) => [some, /^(?:not|instead of|rather than)(?= )/i.exec(said.wordsFor(some))?.[0].toLowerCase()]));
  const isReplaced = (some: AskedYears) => ![undefined, "not"].includes(turned.get(some));
  const isNamed = (end: End) => [...years.asked, ...years.bare].some((some) => !some.isLeftOut && !added.has(some) && (isOneYear(some) || some.from.includes("same") || some.to.includes("same")) && some[end].includes(now[end]));
  const isGivenUp = (some: AskedYears) => {
    const ends = ENDS.filter((end) => !some.said[end].includes("same"));
    const wasThere = (end: End) => some.said[end].includes(old[end]);
    if (isOneYear(some)) return isReplaced(some) || (turned.get(some) === "not" && ends.some((end) => wasThere(end) && now[end] !== old[end] && isNamed(end)));
    return (isOneEnd(some) || isReplaced(some) || (turned.get(some) === "not" && ends.length > 1)) && ends.every(wasThere) && ends.some((end) => !some.said[end].includes(now[end]));
  };

  // "2015 to 2022, save 2018" and "2015 to 2018, 2020 too": nobody can tell what a year is for that stands alone beside the others. "Larsen 2018" is a paper, and "we changed the dose in 2018" a story.
  const isLoose = ({ at, from: [year] }: AskedYears) => {
    const isNoEnd = isYear(year) && (now.from !== null || now.to !== null) && ![now.from, now.to, old.from, old.to].includes(year);
    if (!isNoEnd || !years.vague.some(([start]) => start === at[0])) return false;
    const own = said.marked.slice(0, at[0]).split(/[,\ue000-\ue009]/u).at(-1)!.split(" ").filter((word) => !/\d/.test(word) && !areSmall(word));
    return own.length < 2 && !own.some((word) => /^\p{Lu}/u.test(said.quoted(word)));
  };
  const asked = [...years.asked.filter((some) => !some.isLeftOut || !isGivenUp(some)), ...years.bare.filter((some) => added.has(some) || isLoose(some))];

  // "Except 2020" leaves the years on one side of it, and ends 2015-2020 in 2019. Of years that are counted from now, nobody can tell whether they are fewer then or others.
  const isGap = (some: AskedYears) => some.isLeftOut && some.from.length === 0 && !isReplaced(some);
  const isOutside = ({ said: { from, to } }: AskedYears) => {
    const [start, end] = [from[0], to.at(-1)];
    return (isYear(start) && now.to !== null && now.to < start) || (isYear(end) && now.from !== null && now.from > end);
  };
  const gaps = asked.filter((some) => some.isExact && isGap(some));
  const cutsOff = ({ said: { from: [start], to: [stop] } }: AskedYears, end: End, year: YearEnd[number]) => isYear(year) && isYear(start) && isYear(stop) && start <= year && year <= stop && now[end] === (end === "from" ? stop + 1 : start - 1);
  const isInDigits = (some: AskedYears) => /\d{4}/.test(textOf(some));
  const isOnlyYear = ({ at: [start, end] }: AskedYears) => !/\d{4}/.test(said.marked.slice(0, start) + said.marked.slice(end));

  // To leave out years that are not there brings no others: "nothing from the last five years" and "no papers until 2005" keep 2010–2020. But "nothing after 2022" and "nothing older than 20 years" say where it has to end and to begin.
  const isElsewhere = (some: AskedYears, end: End, year: YearEnd[number]) => {
    if (!some.isLeftOut || asked.length > 1 || !isYear(year) || old[end] === null || textOf(some).includes(String(year))) return false;
    return end === "to" ? year > old[end] : year < old[end] && isInDigits(some);
  };

  const wider = (end: End, year: number | null) => (year === null || old[end] === null ? null : Math[end === "from" ? "min" : "max"](year, old[end]));
  const isOneOf = (some: AskedYears, end: End) =>
    some[end].some((year) => {
      if (!added.has(some)) return now[end] === (isElsewhere(some, end, year) ? old[end] : year) || (!some.isLeftOut && gaps.some((gap) => cutsOff(gap, end, year)) && isInDigits(some));
      if (year !== "same") return now[end] === wider(end, year);
      // Beside "since 2010", "also until 2022" may bring more papers, or the end that is missing.
      const other = OTHER_END[end];
      if (old[other] === null && some[other].some((one) => isYear(one) && (end === "from" ? one > (old.from ?? one) : one < (old.to ?? one)))) return false;
      // "Also since 2005" and "also since 2015" bring all the years behind 2010–2020. "Also until 2025" and "also until today" only move the end, and nothing shows what "also before 2025" does with the first year.
      if (end === "to" || now.to === old.to || old.from === null) return now[end] === null;
      return now.from === old.from && (some.to.includes(null) || textOf(some).includes(String(now.to)));
    });
  // "Make it 2015" changes the only end there is, and nothing shows which of two it means.
  const isOnlyEnd = (end: End) => old[end] !== null && (old.from === null || old.to === null);
  const isGone = now.from === null && now.to === null;
  // "Drop the upper limit" leaves the first year as it is, and so does "end in 2020 instead".
  const opened = ENDS.filter((end) => said.says(OPENS[end]));
  const isOfOneEnd = asked.some(isOneEnd);
  const isKept = limit !== undefined && isToStay(said, limit, THE_YEARS);
  const goesWithTheOther = { from: now.to === null || old.from === null || old.from <= now.to, to: now.from === null || old.to === null || old.to >= now.from };
  const isExplained = (end: End) =>
    now[end] === old[end] ||
    (now[OTHER_END[end]] === old[OTHER_END[end]] && gaps.some((gap) => cutsOff(gap, end, old[end]) && isOnlyYear(gap))) ||
    asked.some((years) => isOneOf(years, end)) ||
    (now[end] === null && opened.includes(end)) ||
    (!isKept && now[end] === null ? !goesWithTheOther[end] || said.says(STARTS_OVER) || (!isOfOneEnd && said.saysOf(LIMIT_WORDS.years, `${INSTEAD}|make (?:it|that|this)`, AGES)) || (isGone && opened.length !== 1 && limit !== undefined && isLimitAsked(said, limit, undefined)) : isOnlyEnd(end) && said.isAboutYears && years.bare.some((some) => some[end].includes(now[end])));
  const isInvented = !ENDS.every(isExplained);

  // "Also 2023 to 2027" has a gap to 2010–2020, and a limit that reaches from the one to the other brings years for which nobody asked. "Extend it to 2024" asks for them.
  const isJoined = (some: AskedYears) => (some.isAdded && isOneYear(some)) || (some.from.every((year) => !isYear(year) || year <= (old.to ?? year) + 1) && some.to.every((year) => !isYear(year) || year >= (old.from ?? year) - 1));
  // "No trials before 2018" can be done in a search for trials, and in no other.
  const isSaidOfAll = (some: AskedYears) => some.of === null || hasOnly(said, after, said.partOf(some)!);
  const isMet = (some: AskedYears) => {
    if (isGap(some)) return !isInvented && isOutside(some);
    if (added.has(some)) return isJoined(some) && ENDS.every((end) => isOneOf(some, end));
    return ENDS.every((end) => some[end].includes("same") || isOneOf(some, end));
  };
  return { unfulfilled: asked.filter((some) => !isMet(some) || !isSaidOfAll(some)), isInvented };
}

/** "Over 65" are adults, "under 12" are children, and "under 40" can be both. */
function ageGroup(words: string): "child" | "adult" | null {
  const ages = words.match(/\d+/g)!.map(Number);
  if (Math.min(...ages) >= 18 && !/young|under|below/.test(words)) return "adult";
  return Math.max(...ages) <= 18 && !/old|over|above|at least/.test(words.replace(/ old$/, "")) ? "child" : null;
}

/** Whether a limit asks for what the message leaves out, or the reverse. The answer is a list of the names concerned, which is empty for a limit without names, or null. */
function turnedRound(said: Message, limit: OpenLimit | LocalLimit, before: SearchState): readonly string[] | null {
  const isTurned = (): boolean => {
    switch (limit.kind) {
      case "study_design":
        return limit.designs.some((design) => {
          const named = said.designs.filter(({ designs }) => designs.includes(design));
          const side = sideOfAll(named.map(({ side }) => side));
          // "Do not exclude reviews" may add them to a limit, and makes none. Nor does "include reviews" when they were left out.
          const isPermitted = side === "allowed" || (named.length > 0 && named.every(({ isPermitted }) => isPermitted)) || (wasLeftOut(before, design) && named.some(({ words }) => said.onlyPermits(words)));
          return isNotAskedFor(side) || (isPermitted && limitIn(before, "study_design") === undefined);
        });
      case "notes": {
        // "Papers I have not annotated" have none, though the same words could begin something else. "Remove the notes filter" asks for none without a note.
        const side = said.sideOfAny(LIMIT_WORDS.notes);
        const isDenied = new RegExp(`[${MARK.out}${MARK.not}${MARK.may}][^\ue000-\ue009]*(?:${LIMIT_WORDS.notes})`, "u").test(said.marked);
        return limit.present ? isNotAskedFor(side) : side === "in" || (limitIn(before, "notes") !== undefined && !isDenied);
      }
      case "indexed_age": {
        const inNumbers = said.placesIn(AGE_OF_PEOPLE).map(ageGroup);
        const [child, adult] = ([[CHILD, "child"], [ADULT, "adult"]] as const).map(([words, group]) => said.sideOfAny(words) ?? (inNumbers.includes(group) ? "in" : null));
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

/** What a new limit asks for and the message does not speak of: names, or an empty list for a limit without names. Null if it is all there. */
function inventedBy(said: Message, limit: OpenLimit | LocalLimit, old: OpenLimit | LocalLimit | undefined): readonly string[] | null {
  switch (limit.kind) {
    case "study_design": {
      const was = old?.kind === "study_design" ? old : undefined;
      const named = said.designs.flatMap(({ side, isAtHand, designs }) => ((side === "in" && !isAtHand) || side === "allowed" ? designs : []));
      // "Only reviews" and "reviews instead" keep no other design either.
      const isOnly = (said.says("only|just|solely|exclusively|(?:limit|restrict|narrow)(?:ed)?(?: (?:it|this|that|them|down))* to|nothing (?:else|more)|no other") || said.saysBesideYears(INSTEAD)) && !said.says(ADDS);
      const isWider = isOnly && limit.include_unconfirmed && !was?.include_unconfirmed;
      // "Also reviews" and "reviews are fine" give up none of the others.
      const isLost = said.designs.some(({ isAdded, isPermitted }) => isAdded || isPermitted) && was?.designs.some((design) => !limit.designs.includes(design) && !said.designs.some(({ side, designs }) => side === "out" && designs.includes(design)));
      return isWider || isLost || limit.designs.some((design) => (isOnly || !was?.designs.includes(design)) && !named.includes(design)) ? [] : null;
    }
    case "indexed_age":
    case "notes":
      return said.saysBesideYears(LIMIT_WORDS[limit.kind]) ? null : [];
    case "authors":
    case "journals": {
      const isNamed = limit.kind === "journals" ? said.namesJournal : said.namesSomeone;
      const names = limit.names.filter((name) => !namesOf(old).includes(name) && !isNamed(name));
      return names.length > 0 ? names : null;
    }
    // The years are compared, and a proposal brings no filter of PaperLume.
    default:
      return null;
  }
}

/**
 * The terms that a proposal puts on the other side than the message does, or of which the
 * message does not say clearly on which side they belong, or null. An empty list stands for
 * a limit, or says that the message leaves something out and nothing of the proposal does.
 * `isComplete` is false when the message also asked for something that is answered otherwise.
 */
export function againstTheMessage(message: string, before: SearchState, after: SearchState, thisYear: number, isComplete = true): readonly string[] | null {
  const said = read(message, before, after);
  const fresh = (role: ConceptRole) => without(termsOf(after.plan.concepts, role), termsOf(before.plan.concepts, role));
  const [required, excluded] = [fresh("require"), fresh("exclude")];
  const isFresh = new Set(required);
  const wasExcluded = new Set(termsOf(before.plan.concepts, "exclude").map(termKey));
  const parts = said.leftOut(MARK.out + MARK.away + MARK.not);
  const isOnTheWrongSide = (term: SearchTerm): boolean => {
    const side = said.sideOf(term.text);
    // In "type 1 diabetes, not type 2" nothing but the "type 2" names the second one.
    return side === null ? parts.some((part) => said.isIn(part, term.text)) : side !== "in" || said.isFine(term.text) || (wasExcluded.has(termKey(term)) && said.onlyPermits(term.text));
  };
  const against = [
    // Also one that was there before: "HER2+ rather than ER+" and "swap ER+ for HER2+" are not done while ER+ stays.
    ...termsOf(after.plan.concepts, "require").filter((term) => (isFresh.has(term) ? isOnTheWrongSide(term) : said.leavesOutAll(term.text) || said.replaces(term.text))),
    ...excluded.filter(({ text }) => {
      const side = said.sideOf(text);
      return side === null ? !said.denies : side !== "out";
    }),
    // What is asked for, or may come back, is no longer left out.
    ...termsOf(after.plan.concepts, "exclude").filter((term) => wasExcluded.has(termKey(term)) && said.bringsBack(term.text, true)),
  ];
  const limits = newLimits(before, after)
    .map((limit) => (limit.kind === "years" ? (compareYears(said, before, after, thisYear).unfulfilled.length > 0 ? [] : null) : turnedRound(said, limit, before)))
    .filter((names) => names !== null);
  if (against.length + limits.length > 0) return [...textsOf(against), ...limits.flat()];
  if (!isComplete || !said.leavesOut || excluded.length > 0) return null;
  // The message leaves something out. That can also be done by taking something away, with a limit, or by the other sign of a name.
  const isDone =
    (["require", "exclude"] as const).some((role) => without(termsOf(before.plan.concepts, role), termsOf(after.plan.concepts, role)).length > 0) ||
    changedLimits(before, after).length + droppedWishes(before, after).length > 0 ||
    limitsOf(after).some(({ kind }) => said.sidesOf(LIMIT_WORDS[kind]).some((side) => side !== "in") || (kind === "years" && said.years(thisYear).asked.some(({ isLeftOut }) => isLeftOut))) ||
    termsOf(after.plan.concepts, "exclude").some(({ text }) => !["in", null].includes(said.sideOf(text))) ||
    required.some(({ text }) => comparable(text, true).split(" ").some((word) => /[+-]$/.test(word) && said.sideOf(word.slice(0, -1) + (word.endsWith("+") ? "-" : "+")) === "out"));
  return isDone ? null : [];
}

/**
 * The terms that leave the search, come into it, widen it or narrow it although the message
 * does not ask for it, or null if it asks for everything that changes. Names of authors and
 * journals are among them. An empty list stands for another limit or a wish.
 */
export function unasked(message: string, before: SearchState, after: SearchState, thisYear: number): readonly string[] | null {
  const said = read(message, before, after);
  const names = unspokenSigns(message, before, after);
  let isUnasked = names.length > 0;
  const report = (...texts: readonly string[]) => {
    names.push(...texts);
    isUnasked = true;
  };
  const required = termsOf(after.plan.concepts, "require");

  // Limits that come or change. What the message does not say must not be in them.
  const limits = newLimits(before, after);
  for (const limit of limits) {
    const invented = inventedBy(said, limit, limitIn(before, limit.kind));
    if (invented) report(...invented);
  }
  if (compareYears(said, before, after, thisYear).isInvented) report();

  // Topics and exclusions that come. One may have another name in the message, or come from another language, if there is a word that it can stand for.
  const isExplained = said.explains(limits.map(({ kind }) => LIMIT_WORDS[kind]).join("|")) && !(said.says(AGES) && !limits.some(({ kind }) => kind === "indexed_age"));
  const isNamed = ({ text }: SearchTerm) => said.names(text);
  const denied = said.leftOut(DENIES.join(""));
  const isDenied = (text: string, isKnown = false) => denied.some((part) => said.isIn(part, text, isKnown));
  const shape = ({ role, alternatives }: SearchConcept) => [role, ...alternatives.map(termKey).sort()].join("\n");
  const shapes = new Set(before.plan.concepts.map(shape));
  for (const concept of after.plan.concepts) {
    const { ref, role, alternatives } = concept;
    if (shapes.has(shape(concept))) continue;
    if (role === "exclude") {
      const more = without(alternatives, termsOf(before.plan.concepts, role));
      if (more.length > 0 && said.denies && !more.some(({ text }) => said.names(text) || isDenied(text))) report(...textsOf(more));
      // "Exclude sleep apnea" leaves out no other sleep. A shorter name beside the whole one is a synonym: "Alzheimer" for "Alzheimer's disease".
      if (more.length > 0 && more.every(({ text }) => said.isPartOfMore(text))) report(...textsOf(more));
      continue;
    }
    const old = before.plan.concepts.find((other) => other.ref === ref && other.role === role);
    const more = without(alternatives, old?.alternatives ?? []);
    if (more.length === 0) continue;
    // A further term makes a topic wider, and "only since 2020" brings no new one.
    const isWider = old !== undefined && more.length < alternatives.length && !said.widens;
    if (said.isAboutYears || ((isWider || isExplained) && !more.some(isNamed))) report(...textsOf(more));
  }

  // What is to stay may not go, in a new search either.
  if (changedLimits(before, after).some(({ old, now }) => old.kind !== "years" && isLost(said, old, now))) report();

  // What goes. Whoever starts again lets go of everything, but for what is asked for in the same breath: "clear everything except semaglutide".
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
    const isLetGo = ({ text }: SearchTerm) => (old.role === "require" ? said.leavesOutAll(text) || (said.sideOf(text) === null && isDenied(text, true)) : said.bringsBack(text)) || (said.givesUp(text) && !(old.role === "exclude" && said.keepsOut(text)));
    if (gone.some(isLetGo) && gone.every((term) => term.relation !== "literal" || isLetGo(term))) continue;
    if (!isAdded) {
      // "Only oral semaglutide" says more of the same.
      if (without(now, termsOf(before.plan.concepts, old.role)).some(({ text }) => said.sharesAWordWith(text) && gone.some((term) => isFurther(text, term.text)))) continue;
      // "Liraglutide instead" can mean one topic only if there is no other.
      if (old.role === "require" && isOnlyTopic && said.says(INSTEAD) && without(required, old.alternatives).some(isNamed)) continue;
      // "Only Ozempic" names what stays of a topic.
      if (old.role === "require" && without(old.alternatives, gone).some(({ text }) => said.sideOf(text) === "in")) continue;
    }
    // "Now the same in humans" takes the mice out.
    if (old.role === "require" && wantsNoAnimals && gone.every(({ text }) => animalIn(text) !== null)) continue;
    if (old.role === "exclude" && said.says(NO_EXCLUSIONS)) continue;
    report(...textsOf(gone));
  }
  if (changedLimits(before, after).some(({ old, now }) => old.kind !== "years" && !isLimitAsked(said, old, now))) report();
  if (droppedWishes(before, after).some(({ kind, words }) => !(said.sharesAWordWith(words) || said.says(WISH_WORDS[kind]) || said.saysApart(ANY_LIMIT)))) report();
  return isUnasked ? [...new Set(names)] : null;
}

/**
 * What the message clearly asks for and the search does not do, in the words of the user:
 * years, study designs, and each thing that is to be left out. `others` are the words of the
 * parts that are answered in another way, as a question or as a wish that cannot be applied.
 */
export function unfulfilled(message: string, before: SearchState, after: SearchState, thisYear: number, others: readonly string[] = []): readonly string[] {
  const said = read(message, before, after);
  // Nothing shows that a month is not applied, unless it stands among the others.
  const years = [...said.years(thisYear).asked.filter(({ isExact }) => !isExact), ...compareYears(said, before, after, thisYear).unfulfilled].sort((a, b) => a.at[0] - b.at[0]);

  const [required, excluded] = (["require", "exclude"] as const).map((role) => termsOf(after.plan.concepts, role));
  const [designs, named] = [designLimit(after), said.designs];
  // A topic can have the words instead: "randomized trials" does for "RCTs", and "trials" does not.
  const inTerms = required.flatMap(({ text }) => designsIn(comparable(text, true)).map((found) => found.designs));
  // "Reviews and everything else too" lifts the limit.
  const isForAll = designs.length === 0 && limitIn(before, "study_design") !== undefined && said.says("everything");
  // "Include reviews" is done when nothing leaves them out any more.
  const isTakenBack = ({ needed }: NamedDesign) => needed.some((design) => wasLeftOut(before, design) && !wasLeftOut(after, design));
  const isBack = (one: NamedDesign) => designs.length === 0 && said.onlyPermits(one.words) && isTakenBack(one);
  const missing = named.filter(
    (one) => (one.isPermitted || (one.isKept && !said.says("instead")) ? designs.length > 0 && !(one.isPermitted && isTakenBack(one)) : one.isAsked && !isForAll && !isBack(one)) && !one.needed.some((design) => designs.includes(design)) && !inTerms.some((some) => some.every((design) => one.designs.includes(design))),
  );

  // "Only RCTs" is not done while systematic reviews may stay beside them, and "only Smith" neither while there is Jones, or no Smith.
  const isNotAlone = (one: NamedDesign) => one.only !== null && one.isAsked && !one.isPermitted && !missing.includes(one) && designs.some((design) => !named.some((other) => other.designs.includes(design)));
  const notAlone = (["authors", "journals"] as const).flatMap((kind) => {
    const [had, has] = [before, after].map((state) => namesOf(limitIn(state, kind)));
    const isSaid = kind === "journals" ? said.namesJournal : said.namesSomeone;
    const isDone = (name: string) => has.some((other) => sharesAName(other, name)) && has.every(isSaid);
    return [...had, ...has].filter((name) => isSaid(name) && !isDone(name)).map(said.onlyOf).filter((only) => only !== null).slice(0, 1);
  });
  notAlone.push(...named.filter(isNotAlone).slice(-1).map(({ only }) => only!));

  // Something is left out by an exclusion, by taking it out of the search, by a limit, or by the other sign of a name.
  const gone = (["require", "exclude"] as const).flatMap((role) => without(termsOf(before.plan.concepts, role), termsOf(after.plan.concepts, role)));
  const turned = required.flatMap(({ text }) => comparable(text, true).split(" ").filter((word) => /[+-]$/.test(word)).map((word) => word.slice(0, -1) + (word.endsWith("+") ? "-" : "+")));
  const changed = changedLimits(before, after).map(({ old }) => old);
  const done = [...textsOf(excluded), ...turned, ...changed.flatMap(namesOf)];
  const fresh = new Set(without(required, termsOf(before.plan.concepts, "require")));
  // "Forget the trials" is done when the limit to them is gone. "No trials" is not: the search still finds them. And "drop the author" is not while the limit is as it was.
  const taken = said.leftOut(MARK.away);
  const unchanged = limitsOf(before).filter((old) => isSameLimit(old, limitIn(after, old.kind)));
  const isFound = (design: StudyDesign) => [design, FOUND_WITH[design]].some((some) => some !== undefined && designs.includes(some));
  const isDone = (part: string) =>
    done.some((text) => said.isIn(part, text)) ||
    gone.some(({ text }) => said.isIn(part, text, true)) ||
    // A term that is required all the same is on the wrong side, and that is found elsewhere. Of an old one, only if the message has its name.
    required.some((term) => said.isAllOf(part.split(LINKS)[0], term.text) && (fresh.has(term) || said.sideOf(term.text) !== null)) ||
    droppedWishes(before, after).length > 0 ||
    whole(LIMITS).test(part) ||
    // "Drop the lower bound."
    ENDS.some((end) => yearsIn(after)[end] === null && said.find(OPENS[end]).some((order) => order.includes(part))) ||
    (Object.keys(LIMIT_WORDS) as LimitKind[]).some((kind) => {
      if (!whole(LIMIT_WORDS[kind]).test(part) || (taken.includes(part) && unchanged.some((old) => old.kind === kind && namesOf(old).length > 0))) return false;
      // "Exclude the covid years" is not done by any other years.
      if (kind === "years" && whole("years?").test(part) && !areSmall(part.replace(whole(`${LIMIT_WORDS.years}|${OLD}|${NEW}|upper|lower|top|bottom|fixed|start|end`), " ").replace(/\d+s?/g, " "))) return false;
      const isLifted = changed.some((old) => old.kind === kind) && (taken.includes(part) || !["study_design", "indexed_age"].includes(kind));
      return (limitIn(after, kind) !== undefined || isLifted) && !(kind === "study_design" && designsIn(part).some((named) => named.designs.some(isFound)));
    });

  // "Not insomnia or apnea" says something else, or it leaves out both. "Papers that are not reviews" leaves out the reviews.
  const maybe = said.leftOut(MARK.not);
  const isMeant = maybe.some((part) => excluded.some(({ text }) => said.isIn(part, text)));
  const parts = [...said.leftOut(), ...maybe.filter((part) => isMeant || designsIn(part).some(({ index }) => index === 0))];

  // Years without a number, ages, notes and names may be there in another way, but something has to be there.
  const texts = [...textsOf([...required, ...excluded]), ...limitsOf(after).flatMap(namesOf)];
  const has = (kind: LimitKind, words: string) => limitIn(after, kind) !== undefined || texts.some((text) => whole(words).test(comparable(text, true)));
  const vague = said.years(thisYear).vague.map(([start, end]) => said.marked.slice(start, end)).filter((words) => !has("years", words));
  const groups = GROUPS.flatMap(([kind, words, topics = words]) => (has(kind, topics) ? [] : said.placesIn(words).filter((text) => !said.isFine(text))));
  const names = said.namedSources.filter(({ name, isJournal }) => !texts.some((text) => sharesAName(text, name)) && !(isJournal && limitIn(after, "journals") !== undefined)).map(({ name }) => name);

  // An order to take something away, while it is still there.
  const stays = (role: ConceptRole) => {
    const now = termsOf(after.plan.concepts, role);
    return before.plan.concepts.some((old) => old.role === role && without(old.alternatives, now).length < old.alternatives.length && !old.alternatives.some(({ text }) => said.names(text)));
  };
  // The filters of PaperLume were set by hand, and the user sees them.
  const isOldLimitLeft = unchanged.some((old) => before.plan.limits.some(({ kind }) => kind === old.kind) && !said.says(LIMIT_WORDS[old.kind]));
  const orders = [
    ...(stays("require") || stays("exclude") || isOldLimitLeft ? said.find(NEW_SEARCH) : []),
    ...(stays("exclude") ? said.find(NO_EXCLUSIONS) : []),
    ...(unchanged.some(({ kind }) => kind === "years") ? said.find(NO_YEARS) : []),
    ...ENDS.flatMap((end) => (yearsIn(after)[end] === null ? [] : said.find(OPENS[end]))),
    ...unchanged.flatMap(({ kind }) => [...said.placesIn(filterOf(kind), "out"), ...said.find(`(?<=(?:clear|reset) (?:(?:the|my|any|all|both) )*)(?:${filterOf(kind)})`)]),
  ];

  const isTold = (words: string) => others.some((other) => sharesAWord(other, words));
  const all = [...years.map((asked) => said.wordsFor(asked)), ...[...vague, ...missing.map(({ words }) => words), ...notAlone, ...groups, ...names, ...parts.filter((part) => !isDone(part)), ...orders].map((words) => said.quoted(words))];
  return [...new Set(all)].filter((words) => !isTold(words));
}
