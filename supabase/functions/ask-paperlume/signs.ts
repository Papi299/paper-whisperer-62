/**
 * ask-paperlume — a plus or a minus of a name must survive
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C).
 *
 * "ER+" and "ER-" are opposite groups of patients, and "ER" is both. The search tells
 * them apart when the sign stands right behind the name (docs/ask-paperlume-search.md
 * §4). A sign with a blank before it is punctuation to the search, so
 * "ER + breast cancer" would find ER- tumours as well. These checks prevent that:
 *
 *  1. {@link unclearSigns} reads the message BEFORE anything is sent. If a name has a
 *     sign with a blank before it, or a hyphen that may be a minus or wait for the end of
 *     the next word ("ER- and HER2-positive"), the user is asked which of the two they mean.
 *  2. {@link lostSigns} compares the message with the proposed search AFTERWARDS. If a
 *     sign the user typed is missing, turned round or given up in one of the terms,
 *     nothing is searched unless the user says so. Nor is it when a sign that nobody
 *     spoke of picks out a group ({@link unspokenSigns}).
 *
 * What a sign belongs to is read with the search's own `markedTerm`. No list of
 * receptors, viruses or markers is involved: a name is recognized by its form. Three
 * short lists are: the names whose sign says nothing of a patient, the words that say the
 * same as a sign ("HIV-infected", "EGFR mutation", "KRAS wild-type"), and the endings a
 * hyphen may wait for.
 */
import { markedTerm, TERM_SIGNS, termParts, type SearchConcept, type SearchTerm } from "../_shared/librarySearch/contract.ts";
import type { SearchState } from "../_shared/librarySearch/state.ts";

export type Sign = "+" | "-";
export interface SignedName {
  readonly name: string;
  readonly sign: Sign;
}

/** Every form of a dash and of a plus, as one sign: the search treats them alike. Only a line break stays apart from the other blanks. */
const DASHES = new RegExp(`[${TERM_SIGNS.dash}]`, "gu");
const PLUSES = new RegExp(`[${TERM_SIGNS.plus}]`, "gu");
/** "ER ( + )" is "ER (+)", and "HER 2+" or "CD 4 positive" is the name without its blank. Only these three names are put together. */
const inOnePiece = (text: string) => text.replace(/\( ?([+-]) ?\)/g, "($1)").replace(/\b(HER|CD|PD-?L) (\d{1,3})(?= ?\(?(?:[+-]|positiv|negativ|pos\b|neg\b))/g, "$1$2");
/** "HER2/neu" and "Her2 neu" are one name, and not two as "ER/PR" is. So are "BCR::ABL1" and "Rh(D)", and "wild type" is one word. In Hebrew, "and" or "in" is written onto the next word: it is no part of the name. */
const asOneName = (text: string) =>
  inOnePiece(text.replace(/\b(HER[- ]?2)[/ -]?neu\b/gi, "$1").replace(/(?<=[\p{L}\p{Nd}])::(?=[\p{L}\p{Nd}])/gu, "-").replace(/\bRh ?\(D\)/g, "RhD").replace(/\b(wild) (?=type\b)/gi, "$1-").replace(/(?<![\p{L}\p{Nd}])[\u05d0-\u05ea]{1,3}-?(?=[A-Za-z\u0370-\u03ff])/gu, ""));
const plain = (text: string) => inOnePiece(text.replace(DASHES, "-").replace(PLUSES, "+").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[^\S\n]/g, " "));

/** Small words that are no names, and beginnings of words that wait for the rest ("pre- and postoperative"). */
export const SMALL_WORDS: ReadonlySet<string> = new Set(
  ("a an the and or nor but not no of in on at to by for as is are was be has had did do per via vs all any its our his her who how why now yet so if than then " +
    "he him it she we us me my you they them this that these those with from into over only also both each some such same more most what when will been were have " +
    "am go up out off own too new old age men one two six ten few use can may due low non pre mid sub pro re un bi tri de ex co").split(" "),
);

/**
 * Whether a word looks like a name that a sign can say something of: it has a digit
 * (HER2), two capitals (ER, mTOR), or at most three letters (Rh, er, the A of "Smith A").
 * "RCTs" is a plural.
 */
function looksLikeName(word: string): boolean {
  if (!/[A-Za-z\u0370-\u03ff]/.test(word)) return false;
  if (/\p{Lu}s$/u.test(word)) return false;
  if (/\p{Nd}/u.test(word) || (word.match(/\p{Lu}/gu) ?? []).length >= 2) return true;
  return /^\p{Lu}$/u.test(word) || (word.length <= 3 && !SMALL_WORDS.has(word.toLowerCase()));
}

/** Here a sign is the charge of an ion, a part of the name, or an "or more" of a line, a grade or a stage, and says nothing of a patient: "potassium" may stand beside "K+", and "third line or later" beside "3L+". */
const NO_STATUS = /^(?:K|Na|H|Li|Cl|Br|F|I|NADP?|Ca2?|Mg2?|Zn2?|Cu2?|Mn2?|Fe[23]|Al3|Cd2|Co2|Cr[36]|Hg2|Ni2|Pb2|NH4|HCO3|NO[23]|CO32?|SO42?|PO43?|(?:2S)?LGBT\p{L}*|[1-5]L|[GF][1-5]|CIN[1-3]|I{2,3}|I?V|ASC-US)$/u;

const WORD = "[\\p{L}\\p{Nd}]+(?:[-/.:*][\\p{L}\\p{Nd}]+)*";
/** A sign with a blank before it, or a plus with none behind it, as in "CD8+T cells". Not "+/-", which means "with or without". */
const SPACED_SIGN = new RegExp(`(?<![\\p{L}\\p{Nd}])(${WORD})\\)?(?: +([+-])(?=[\\s,.;:!?)]|/(?! ?[+-])|$|\\p{L})|(\\+)(?=\\p{Ll}|\\p{Lu}[ -]))`, "gu");
const SAYS_IT = /^ ?(?:positive|negative|pos|neg|ve)\b/i;
const ROMAN = /^ ?[IVX]+(?![\p{L}\p{Nd}])/u;

/** Such a sign, and where it stands. */
interface Spaced extends SignedName {
  readonly start: number;
  readonly end: number;
  /** Of a hyphen that may wait for it, the end of the next word: the "positive" of "ER- and HER2-positive". */
  readonly ending?: string;
}

function spacedSigns(text: string): Spaced[] {
  return Array.from(text.matchAll(SPACED_SIGN)).flatMap((match): Spaced[] => {
    const [whole, name, spaced, joined] = match;
    const sign = spaced ?? joined;
    const start = match.index + whole.length - 1;
    const after = text.slice(start + 1);
    // "ER - negative" and "HIV +ve" say it in full.
    if (SAYS_IT.test(after)) return [];
    // Between two ordinary words a plus without blanks joins them, and behind an ion it is the charge.
    if (joined && (!looksLikeName(name) || NO_STATUS.test(name))) return [];
    // Behind a number stands a unit, and between two numbers a range: "5 mL + 10 mL", "50 Gy - 60 Gy", "NYHA II - IV".
    const unit = /^ ?\p{Nd}/u.test(after) || (/^[a-z\u00b5\u03bc]/.test(name) && name.length <= 4);
    if ((unit && /\p{Nd} ?$/u.test(text.slice(0, match.index))) || (ROMAN.test(name) && ROMAN.test(after))) return [];
    // A plus is asked about behind any word, because it can as well mean "and". Between ordinary words a dash is only a dash.
    if (sign === "+" ? !/[A-Za-z0-9\u0370-\u03ff]$/.test(name) || !/\p{L}/u.test(name) : !looksLikeName(name)) return [];
    return [{ name, sign: sign as Sign, start, end: start + 1 }];
  });
}

// A hyphen in a list. "ER- and PR- tumours" have two signs. In "BRCA1- and BRCA2-associated" the first hyphen waits for the end of
// the next word. "ER- and HER2-positive" may be either, and those are opposite groups.

const ITEM = "[\\p{L}\\p{Nd}][\\p{L}\\p{Nd}.:*-]*";
const LISTED_HYPHEN = new RegExp(`(?<![\\p{L}\\p{Nd}.:*-])(${ITEM})-(?=(?:, ?${ITEM}-)*(?: ?/ ?|,? (?:and|or|and/or|vs\\.?|versus|to|(und|oder|sowie|bzw\\.?)) )\\(?(${ITEM}\\+?)(?: (\\p{L}+))?)`, "giu");
/** Endings for which the word before only waits. Behind any other, as in "CD4- and CD8-expressing", the user is asked. */
const WAITED_FOR = /^(?:guided|based|targeted|targeting|directed|specific|induced|mediated|dependent|driven|derived|associated|related|inhibit(?:ors?|ion)|block(?:ade|ers?)|(?:ant)?agonists?|antibod(?:y|ies)|receptors?|therap(?:y|ies))$/i;

/** What the hyphen behind a name of a list is, and the ending it may wait for. */
function readListed(text: string, at: number, name: string, german: boolean, written: string, behind = ""): { readonly is: "minus" | "minus_in_words" | "waits" | "unclear"; readonly ending: string } {
  const next = written.replace(/[.:*]+$/, "");
  const minus = { is: "minus", ending: "" } as const;
  // In "HR+/HER2- and ..." and "ER- PR- and ..." it stands beside another sign.
  if (/[+-]$/.test(next) || /[\p{L}\p{Nd})(](?:\+\)?[\s,/]*|- ?)$/u.test(text.slice(0, at)) || saysOf(next) !== null) return minus;
  const parts = split(next);
  const cut = parts.length > 1 ? next.length - parts[parts.length - 1].length - 1 : next.lastIndexOf("-");
  // "MS- und Parkinsonpatienten": a German word takes its end without a hyphen. "MRI- and ultrasound guided" has a blank there.
  if (cut <= 0) return german || WAITED_FOR.test(behind) ? { is: "waits", ending: behind } : minus;
  const [other, ending] = [next.slice(0, cut), next.slice(cut + 1)];
  if (keyOf(other) === keyOf(name)) return minus;
  if (WAITED_FOR.test(ending)) return { is: "waits", ending };
  const says = /^ve$/i.test(ending) ? "-" : saysOf(ending);
  if (says === "-") return { is: "minus_in_words", ending };
  if (says === null && german) return { is: "waits", ending };
  // A name with a number is rather a marker than a method: "HER2- and early-stage".
  return says === "+" || looksLikeName(other) || !/\p{Nd}/u.test(name) ? { is: "unclear", ending } : minus;
}

/** Whether a word is a name also with a hyphen behind it. "Day- and night-time" has none. */
const isMarker = (word: string) => /\p{L}/u.test(word) && (/\p{Nd}/u.test(word) || (word.match(/\p{Lu}/gu) ?? []).length >= 2);

const unclearHyphens = (text: string): Spaced[] =>
  Array.from(text.matchAll(LISTED_HYPHEN)).flatMap((match): Spaced[] => {
    const [whole, name, german, next, behind] = match;
    const { is, ending } = readListed(text, match.index, name, german !== undefined, next, behind);
    const end = match.index + whole.length;
    return is === "unclear" && (isMarker(name) || (looksLikeName(name) && name.length > 1 && saysOf(ending) === "+")) ? [{ name, sign: "-", start: end - 1, end, ending }] : [];
  });

/** Whether a minus right behind a name would be read as a hyphen of a list, and not as a sign. */
const isHyphenOfAList = (name: string, rest: string): boolean => {
  const match = Array.from(`${name}-${rest}`.matchAll(LISTED_HYPHEN)).find(({ index }) => index === 0);
  return match !== undefined && readListed(match[0], 0, match[1], match[2] !== undefined, match[3], match[4]).is !== "minus";
};

/** A hyphen that waits, as a sign of its own. */
const WAITS = "\u203f";
/** A message in which the hyphens of its lists are told apart, so that each name can be read by itself. */
const withListedHyphens = (text: string) =>
  text.replace(LISTED_HYPHEN, (found: string, name: string, german: string | undefined, next: string, behind: string | undefined, at: number) => {
    if (!isMarker(name)) return found;
    const { is } = readListed(text, at, name, german !== undefined, next, behind);
    return name + (is === "minus" ? "\u229d" : is === "minus_in_words" ? "-negative" : WAITS);
  });

export interface UnclearSigns {
  readonly signs: readonly SignedName[];
  readonly readings: readonly { readonly meaning: "sign" | "punctuation"; readonly message: string }[];
}

/** Every sign in one reading. The blanks around it follow the reading. A hyphen that may wait gets its word, so that nothing is left to ask. */
function rewrite(text: string, signs: readonly Spaced[], meaning: "sign" | "punctuation"): string {
  let written = "";
  let from = 0;
  for (const { name, sign, start, end, ending } of signs) {
    const rest = text.slice(end);
    written += text.slice(from, start).trimEnd();
    if (ending !== undefined) {
      written += `-${meaning === "punctuation" ? ending : ending.includes("positiv") ? ending.replace("positiv", "negativ") : "negative"}`;
      from = end;
      continue;
    }
    // "HIV - and HCV-positive": right behind the name the minus would be a hyphen of the list.
    if (meaning === "sign") written += sign === "-" && isHyphenOfAList(name, rest) ? "-negative" : sign + (/^\p{L}/u.test(rest) ? " " : "");
    else if (/^ *(?:and|or)\b/i.test(rest)) written += " ";
    else if (!/^ *(?:[,.;:!?)/\n]|$)/.test(rest)) written += sign === "+" ? " and " : ", ";
    from = end;
    if (meaning === "punctuation") while (text[from] === " ") from += 1;
  }
  return (written + text.slice(from)).trim();
}

/** "papers by Smith A -": a dash behind an author's initial is no sign. Without the "by" it may be "Hepatitis B -". */
const BY_AN_AUTHOR = /\b(?:by|authors?):? (?:[\p{L}'\u2019-]+,? ){0,6}\p{Lu}[\p{L}'\u2019-]+ \p{Lu} *$/u;

const unclearIn = (text: string) => [...spacedSigns(text), ...unclearHyphens(text)].sort((a, b) => a.start - b.start);

/** The signs the user has to explain first, with the message written out for both readings. Null when every sign is clear. */
export function unclearSigns(message: string): UnclearSigns | null {
  const text = plain(message);
  const signs = unclearIn(text);
  if (signs.length === 0) return null;
  const readings = (["punctuation", "sign"] as const)
    .filter((meaning) => meaning === "punctuation" || !signs.every(({ sign, start }) => sign === "-" && BY_AN_AUTHOR.test(text.slice(0, start))))
    .map((meaning) => {
      let reading = rewrite(text, signs, meaning);
      // A sign that was put in its place can make a hyphen beside it unclear. Nobody is asked twice.
      for (let left = unclearIn(reading); left.length > 0; left = unclearIn(reading)) reading = rewrite(reading, left, meaning);
      return { meaning, message: reading };
    });
  return { signs: signs.map(({ name, sign }) => ({ name, sign })), readings };
}

/** A name, or any other word, as a text writes it, with the sign it has there. */
interface ReadName {
  readonly name: string;
  readonly key: string;
  /** The key together with the word before it: "HLA B27" is also written "HLA-B27". */
  readonly long: string | null;
  readonly sign: Sign | null;
  /** The sign stands there as a sign, not as the word "positive" or "negative". */
  readonly attached: boolean;
  /** The word is tied to it with a hyphen, as in "HIV-positive", and can belong to nothing else. */
  readonly tied: boolean;
  /** A plus stands right behind it that may as well join it to the next name: the Ph of "Ph+ALL". */
  readonly joined: boolean;
  /** Another name of a list follows, as behind the ER of "ER, PR and HER2-", of "ER/PR+" and of "ER- and PR-positive". */
  readonly listed: boolean;
  /** Or a word follows that may say more of it: the HIV of "HIV infection". */
  readonly leads: boolean;
  /** The sign this word itself says of a name beside it: "positive", "infected", "wild-type". */
  readonly says: Sign | null;
  /** Of "receptor", which is half a name, the word before: the "estrogen" of "estrogen receptor". */
  readonly before: string | null;
}

/** The N of a tumour stage, which stands for "node": "cN+" is "clinically node-positive". */
const NODES = /^(?:y?[cp])?N$/;
/** HIV is called VIH in Spanish, French and Portuguese, and a model writes its terms in English. */
const keyOf = (name: string) => (NODES.test(name) ? "node" : name.toLowerCase().replace(/[^\p{L}\p{Nd}]/gu, "").replace(/^vih(?=\p{Nd}?$)/u, "hiv"));
const HALF = /^(receptor|node)s?$/i;
/** What `markedTerm` writes for a sign that belongs to a name. */
const MARKS: Readonly<Record<string, Sign>> = { "\u2295": "+", "\u229e": "+", "\u2296": "-", "\u229d": "-", "\u229f": "-" };
/** A slash joins only numbers to a name: "BRCA1/2" is one, "ER/PR" are two. So do a point, a colon and a star: "CLDN18.2", "HLA-B*57:01". */
const NAMES = /([\p{L}\p{Nd}]+(?:-[\p{L}\p{Nd}]+|[.:*](?=\p{Nd})[\p{L}\p{Nd}]+)*(?:(?<=\p{Nd})\/\p{Nd}+(?![\p{L}\p{Nd}]))*)((?:\)?\^?\(?| \()([+\u2295\u229e\u2296\u229d\u229f]))?/gu;

/** The words for a sign in English, German, Spanish, French and Hebrew (hiyuvi and shlili, with their endings). */
const POSITIVE = "positiv(?:e[mnrs]?|[oa]s?)?|positifs?|\u05d7\u05d9\u05d5\u05d1\u05d9(?:\u05d5?\u05ea|\u05d9\u05dd)?";
const NEGATIVE = "negativ(?:e[mnrs]?|[oa]s?)?|n[\u00e9e]gati(?:fs?|ves?)|\u05e9\u05dc\u05d9\u05dc\u05d9(?:\u05d5?\u05ea|\u05d9\u05dd)?";
const EITHER_WORD = new RegExp(`${POSITIVE}|${NEGATIVE}|^(?:pos|neg)$`, "iu");
const SERO = "(?:s[e\u00e9]ro-?)?";
const NEXT_WORD = new RegExp(`^\\)?(?:[ -]*\\(?${SERO}(${POSITIVE}|pos|${NEGATIVE}|neg)| ?\\(?([+-] ?ve))(?![\\p{L}\\p{Nd}])`, "iu");
const wordSign = (word: string): Sign => (/^[p+\u05d7]/i.test(word) ? "+" : "-");
/** These have a "positive" or "negative" of their own, which is no sign of the name before it: "MRI negative predictive value", "PANSS positive and negative symptoms". */
const OWN_NOUN = /^(?: ?(?:and|or|&|\/) ?(?:positive|negative))? (?:predictive|likelihood|airway|pressures?|(?:end-?)?expiratory|inspiratory|feedback|affect(?:ivity)?|symptoms?|(?:sub)?scales?|scores?|effects?|impacts?|associations?|correlations?|attitudes?|emotions?|energy|nitrogen|charges?|reinforcement|regulat(?:ors?|ion)|selection)(?![\p{L}\p{Nd}])/iu;
/** Other words that say as much of a name beside them. A term with a word that is not listed here is refused, not guessed at. */
const PRESENT = new RegExp(`^(?:\\p{L}*(?:${POSITIVE}|positivity)|pos|infected|infiziert(?:e[mnrs]?)?|infectad[oa]s?|infect\u00e9e?s?|mutiert(?:e[mnrs]?)?|mutad[oa]s?|mut\u00e9e?s?|infections?|coloni[sz]ed|living|carriers?|mutants?|mutated|mutations?|amplified|amplification|overexpress(?:ed|ing|ion)|rearranged|rearrangements?|associated|related)$`, "iu");
const ABSENT = new RegExp(`^(?:\\p{L}*(?:${NEGATIVE}|negativity)|neg|uninfected|non-?infected|non-?carriers?|unmutated|wild(?:-?type)?|null|deficient|knock-?outs?)$`, "iu");
const saysOf = (word: string): Sign | null => (PRESENT.test(word) ? "+" : ABSENT.test(word) ? "-" : null);
const LIST_GOES_ON = /^\)?[-\u203f]?(?: ?[,;/&]| (?:and|or|und|oder)\b)/i;

/** "HIV-infected" and "estrogen-receptor-positive" are read like the same words with blanks between them. */
function split(name: string): readonly string[] {
  if (saysOf(name) !== null) return [name];
  for (let at = name.indexOf("-"); at > 0; at = name.indexOf("-", at + 1)) {
    const last = name.slice(at + 1);
    if (HALF.test(last) || /^ve$/i.test(last) || saysOf(last) !== null) return [...split(name.slice(0, at)), last];
  }
  return [name];
}

/** The words of a text again, each with the one before it where nothing stands between the two. */
const withBefore = (names: readonly ReadName[]): ReadName[] =>
  names.map((read, i) => {
    const previous = names[i - 1];
    if (!previous?.leads) return read;
    const isReceptor = /^receptors?$/i.test(read.name) && !SMALL_WORDS.has(previous.key);
    return { ...read, long: previous.key + read.key, ...(isReceptor ? { name: `${previous.name} ${read.name}`, before: previous.key } : {}) };
  });

/**
 * The names in a text, read as the search reads a term. A blank and "negative" say
 * something of a name like ER. Of any other word they do so only in a `term`:
 * "gram negative" is one, "schizophrenia negative symptoms" is a message.
 */
function namesIn(text: string, term = false): ReadName[] {
  const marked = markedTerm(asOneName(text));
  return withBefore(
    Array.from(marked.matchAll(NAMES)).flatMap((match): ReadName[] => {
      const [whole, written, , mark] = match;
      if (!/\p{L}/u.test(written)) return [];
      const parts = split(written);
      const behind = marked.slice(match.index + whole.length);
      const read = (name: string, sign: Sign | null, attached: boolean, rest: string, tied = false): ReadName => {
        const listed = LIST_GOES_ON.test(rest);
        return { name, key: keyOf(HALF.exec(name)?.[1] ?? name), long: null, sign, attached, tied, joined: mark === "+", listed, leads: !listed && sign === null && /^[ -]\p{L}/u.test(rest), says: EITHER_WORD.test(name) && OWN_NOUN.test(rest) ? null : saysOf(name), before: null };
      };
      const inWords = (name: string, rest: string): ReadName => {
        const next = NEXT_WORD.exec(rest);
        // "COPD positive-pressure ventilation" has a word of its own.
        const isOwn = next && (/^-\p{L}/u.test(rest.slice(next[0].length)) || OWN_NOUN.test(rest.slice(next[0].length)));
        const belongs = next && (rest.startsWith("-") || ((term || looksLikeName(name) || HALF.test(name)) && !isOwn));
        return belongs ? read(name, wordSign(next[1] ?? next[2]), false, behind, rest.startsWith("-")) : read(name, null, false, rest);
      };
      const one = (name: string): ReadName => {
        if (NO_STATUS.test(name)) return read(name, null, false, behind);
        if (mark && mark !== "+") return read(name, MARKS[mark], true, behind);
        // Behind a digit the search leaves a plus as it is. "IL-2+IL-12" joins two names, "CD4+CD8+" gives each its own.
        if (mark === "+" && /\p{Nd}$/u.test(name) && !/^\)?[\p{Ll}\p{Nd}]/u.test(behind) && !/^\)?\p{Lu}[\p{L}\p{Nd}-]*(?![\p{L}\p{Nd}-]|[+\u2295\u2296\u229d])/u.test(behind)) return read(name, "+", true, behind);
        return inWords(name, marked.slice(match.index + written.length));
      };
      let end = match.index - 1;
      return parts.map((part, i) => {
        end += part.length + 1;
        return i === parts.length - 1 ? one(part) : inWords(part, marked.slice(end));
      });
    }),
  );
}

/**
 * The names of a whole message. A term has at most 80 characters, and the patterns of
 * the search are made for that, so the message is read word by word with the four words
 * behind it, which decide what a sign means: "PANSS positive and negative symptoms".
 */
function namesInMessage(message: string): ReadName[] {
  const words = withListedHyphens(asOneName(plain(message))).split(/\s+/).filter(Boolean).map((word) => word.slice(0, 100));
  return withBefore(
    words.flatMap((word, index) => {
      const count = namesIn(word).length;
      return namesIn(words.slice(index, index + 5).join(" ")).slice(0, count);
    }),
  );
}

const isWithoutNumber = ({ key }: ReadName, { name }: ReadName) => key.length > 2 && !SMALL_WORDS.has(key) && /-\p{Nd}+$/u.test(name) && keyOf(name.slice(0, name.lastIndexOf("-"))) === key;
/** One name in two ways of writing: "HLA B27" and "HLA-B27", "COVID" and "COVID-19". */
const isSame = (a: ReadName, b: ReadName): boolean => a.key === b.key || a.key === b.long || a.long === b.key || isWithoutNumber(a, b) || isWithoutNumber(b, a);

/** A sign that was typed as one. A hyphen behind an ordinary word is a slip of the pen or waits for its word. */
const isSigned = ({ name, sign, attached }: ReadName) => attached && (sign === "+" || looksLikeName(name));

/** The same for a sign in words, as in "HER2-positive". Of a word in small letters it may be said in many other ways, or the word is no name at all: "net-positive". */
const isSaidOfAName = ({ name, sign, attached }: ReadName) => !attached && sign !== null && looksLikeName(name) && /[\p{Lu}\p{Nd}]/u.test(name);

/** The names with a sign that a user typed, in the order they stand. */
export function signedNames(message: string): SignedName[] {
  const found = new Map<string, SignedName>();
  for (const read of namesInMessage(message)) if (isSigned(read) && read.sign) found.set(read.key + read.sign, { name: read.name, sign: read.sign });
  return [...found.values()];
}

/** Whether a term says a sign of any name. "Carriers" or "infected patients" alone do not. */
function saysASign(term: string): boolean {
  const names = namesIn(term);
  const said = names.filter(({ says }) => says !== null);
  return names.some(({ sign }) => sign !== null) || said.some(({ key }) => EITHER_WORD.test(key)) || (said.length > 0 && names.some(({ name }) => looksLikeName(name)));
}

/** The sign a name without one has from a later name of its list: "ER, PR and HER2-", "ER/PR+", "ER and PR positive". */
function sharedSign(typed: readonly ReadName[], index: number): Sign | null {
  if (!typed[index].listed) return null;
  let next = index + 1;
  while (["and", "or", "und", "oder"].includes(typed[next]?.key)) next += 1;
  if (typed[next + 1]?.before === typed[next]?.key) next += 1;
  const other = typed[next];
  if (other === undefined) return null;
  return other.sign ?? (looksLikeName(other.name) || other.before !== null ? sharedSign(typed, next) : null);
}

/** The sign that the next words of a message give a name: "HIV infected", "EGFR exon 19 mutation". It permits a sign in the search, and asks for none. */
function saidBehind(typed: readonly ReadName[], index: number): Sign | null {
  for (let next = index + 1; next <= index + 3 && typed[next - 1].leads && typed[next]; next += 1) {
    const { key, says, sign, before, name } = typed[next];
    if (says !== null || before !== null) return says ?? sign;
    if (looksLikeName(name) || ["vs", "versus", "but"].includes(key)) return null;
  }
  return null;
}

/** Whether a word such as "positive" or "wild-type" says something of the name right before it. */
const isOfTheLast = (typed: readonly ReadName[], at: number): boolean => typed[at - 1]?.leads && looksLikeName(typed[at - 1].name);

/** Whether it says something of the name right behind it, as in "positive ANA" and "wild-type KRAS", and so of no other. In "smear positive and negative TB" it does not. */
function isOfTheNext(typed: readonly ReadName[], at: number): boolean {
  const [word, next] = [typed[at], typed[at + 1]];
  const isSecond = ["and", "or"].includes(typed[at - 1]?.key) && EITHER_WORD.test(typed[at - 2]?.key ?? "");
  return word.leads && !isSecond && !isOfTheLast(typed, at) && next !== undefined && looksLikeName(next.name) && /[\p{Lu}\p{Nd}]/u.test(next.name);
}

/** The sign that the words on either side of a name give it. */
const saidBeside = (typed: readonly ReadName[], index: number): Sign | null => saidBehind(typed, index) ?? (index > 0 && isOfTheNext(typed, index - 1) ? typed[index - 1].says : null);

/** The second sign of "HIV-positive and -negative women" and of "HIV+ or negative". */
function secondSign(typed: readonly ReadName[], index: number): Sign | null {
  let next = index + 1;
  if (typed[next]?.says === typed[index].sign) next += 1;
  if (["and", "or", "vs", "versus"].includes(typed[next]?.key)) next += 1;
  // In "HER2+ negative nodes" it is the word of the nodes, and the "carriers" of "HIV-negative carriers" say nothing more.
  return next > index + 1 && EITHER_WORD.test(typed[next]?.key ?? "") ? typed[next].says : null;
}

const NEGATED = new Set(["no", "not", "non", "without", "never", "free"]);
const LINKS = new Set(["with", "for", "of", "in", "by"]);

/**
 * The sign that the other words of a term give a name: "HER2/neu-positive", "HIV seropositive", "people living with HIV".
 * Another name the user typed with a sign ends the way there, and a term with a "not" says nothing for certain.
 */
function saidAround(names: readonly ReadName[], at: number, typed: readonly ReadName[]): Sign | null {
  if (names.some(({ key }) => NEGATED.has(key))) return null;
  for (const next of names.slice(at + 1)) {
    if (!isSame(next, names[at]) && typed.some((name) => isSame(name, next) && name.sign !== null)) break;
    const sign = next.sign ?? next.says;
    if (sign !== null) return sign;
  }
  // Before it a word counts unless it belongs to the name before that, as in "HER2-positive ER".
  const word = names.slice(0, at).findLast(({ says }, i) => says !== null && (LINKS.has(names[i + 1].key) || i === 0 || !looksLikeName(names[i - 1].name)));
  return word?.says ?? null;
}

/** Where a text has the name `read`. A GLP-1 receptor is no estrogen receptor, but either may be meant by "receptor" alone. */
function placesOf(read: ReadName, list: readonly ReadName[]): readonly ReadName[] {
  const places = list.filter((other) => isSame(other, read));
  const same = places.filter(({ before }) => before === read.before);
  if (same.length > 0) return same;
  return read.before === null ? places : places.filter(({ before }) => before === null);
}

const signIsIn = (list: readonly ReadName[], read: ReadName) => list.some((other) => isSame(other, read) && other.sign === read.sign);
/** The sign of a name in a term, as a sign or in words. */
const signInTerm = (names: readonly ReadName[], at: number, typed: readonly ReadName[]) => names[at].sign ?? saidAround(names, at, typed);

/** A hyphen inside a name says no more than a blank: "HER2-low" is "HER2 low". */
const loose = (text: string) => asOneName(plain(text)).toLowerCase().replace(/(?<=[\p{L}\p{Nd}])-(?=[\p{L}\p{Nd}])/gu, " ");
const exactly = (text: string) => loose(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether whole words of a text match. Here and in the functions below, `message` is the message as `loose` writes it. */
const isIn = (message: string, pattern: string) => new RegExp(`(?<![\\p{L}\\p{Nd}])${pattern}(?![\\p{L}\\p{Nd}])`, "u").test(message);

const inAnyNumber = (text: string) => `${exactly(text).replace(/s$/, "")}s?`;

/** Whether the user wrote the name with another word that sets it apart from the one with a sign: "HER2-low". */
const isTypedWithMore = (message: string, term: string, name: string) => loose(term).startsWith(`${loose(name)} `) && isIn(message, exactly(term));

/** Whether a term is such a kind, or another name for one in the same concept: "low HER2 expression" and "HER2-low-expressing" beside "HER2-low". */
const isThatKind = (message: string, concept: SearchConcept, term: string, name: string) =>
  concept.alternatives.some(({ text }) => isTypedWithMore(message, text, name) && isIn(loose(term), exactly(text).slice(exactly(name).length + 1)));

/** A sign as it is written behind a name, in a text where hyphens are blanks: "her2+", "her2 positive", "her2 ve". */
const WRITTEN: Readonly<Record<Sign, string>> = { "+": ` ?(?:\\+(?: ?ve)?|${SERO}(?:${POSITIVE}|pos))`, "-": ` ?(?:-(?: ?ve)?|ve|${SERO}(?:${NEGATIVE}|neg))` };
const signed = ({ name, sign }: SignedName) => `${exactly(name)}${WRITTEN[sign]}`;
/** A sign in words behind a name, in such a text. */
const IN_WORDS = ([["+", ` ?\\+ ?ve| ${SERO}(?:${POSITIVE}|pos)`], ["-", ` ?- ?ve| ve| ${SERO}(?:${NEGATIVE}|neg)`]] as const).map(
  ([sign, written]) => [new RegExp(`(?<=[\\p{L}\\p{Nd}])(?:${written})(?![\\p{L}\\p{Nd}])`, "gu"), sign] as const,
);
/** A text in which every name is written in one way, so that two texts can be compared: no capitals, quotes or hyphens inside a name, and "HER2-positive" and "HER2 (+)" as "her2+". */
export const asComparable = (text: string): string =>
  IN_WORDS.reduce((written, [words, sign]) => written.replace(words, sign), loose(text.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/["\u201c-\u201f\u00ab\u00bb]/g, "")).replace(/ ?\(([+-])\)/g, "$1").replace(/ {2,}/g, " ")).trim();
/** "HIV+ men or women" are all HIV+. "HIV+ patients or transplant recipients" are not. */
const PEOPLE = /^(?:(?:wo)?men|(?:fe)?males?|(?:grand)?(?:child(?:ren)?|parents?|mothers?|fathers?)|girls?|boys?|infants?|newborns?|adolescents?|teenagers?|youths?|(?:older |young )?(?:adults?|people)|elderly|persons?|individuals?|patients?|participants?|survivors?|carriers?)$/i;
/** People of any kind, and people of one sex or age, of whom a sign may be said before an "or". */
const ANYONE = "patients|people|persons|individuals|participants|subjects|carriers|cases";
const GROUP = "(?:wo)?men|(?:fe)?males|children|adults|adolescents|infants|girls|boys|mothers";
const OF_A_GROUP = new RegExp(`(?:${GROUP})$`, "i");

/**
 * Whether the message itself offers a term without a sign as the other choice: "glioma or HER2+ breast cancer", "HER2-low and HER2+".
 * `others` are patterns for what has the sign: the name, and the terms of the search beside this one. In "HER2+ gastric or breast
 * cancer" the sign holds for both, and so "breast cancer" is no other choice to "HER2+".
 */
function asksForEither(message: string, term: string, name: string, others: readonly string[], choices: readonly string[]): boolean {
  const bare = inAnyNumber(term);
  const isKind = isTypedWithMore(message, term, name);
  const or = isKind ? " (?:and|(?:and/)?or|vs\\.?|versus) " : " (?:and/)?or ";
  if (others.some((other) => isIn(message, `${bare}${or}${other}`))) return true;
  // "PD-L1+, MSI-H or TMB-high", "HIV+ or otherwise immunocompromised": a list of several choices, in any order.
  const people = ` (?:${OF_A_GROUP.test(term) ? ANYONE : `${ANYONE}|${GROUP}`})`;
  const between = `(?:${isKind ? " ?[,/] ?(?:(?:and|or) )?" : " ?[,/] ?(?:or )?"}|${or})`;
  const choice = (pattern: string) => `(?:(?:other|otherwise|any|in|with|for|those|people|patients) ){0,3}(?:${pattern})`;
  // "HER2+ patients and HER2 testing" names no second kind of patients.
  const one = `${choice([...others, ...choices].sort((a, b) => b.length - a.length).join("|"))}(?:${people}(?= (?:and/)?or ))?`;
  const list = new RegExp(`(?<![\\p{L}\\p{Nd}])${one}(?:${between}${one})+(?![\\p{L}\\p{Nd}])`, "gu");
  const isOne = (found: string, pattern: string) => found.split(new RegExp(between, "u")).some((part) => new RegExp(`^${choice(pattern)}(?:${people})?$`, "u").test(part));
  return Array.from(message.matchAll(list)).some(([found]) => (isKind || /\bor\b/.test(found)) && isOne(found, bare) && others.some((other) => isOne(found, other)));
}

/**
 * Whether new terms without a sign would let in again what the signed names beside them keep out. Each of them that the user typed
 * has to be offered as the other choice. Another name for it may then stand beside it, as "glioblastoma" beside "glioma", but not
 * one beside "HER2-low".
 */
function letsOthersIn(message: string, concept: SearchConcept, unsigned: readonly SearchTerm[], own: readonly ReadName[]): boolean {
  const others = [...own.map(({ name, sign }) => signed({ name, sign: sign as Sign })), ...concept.alternatives.filter(({ text }) => saysASign(text)).map(({ text }) => exactly(text))];
  const chosen = unsigned.filter(({ text }) => isIn(message, inAnyNumber(text)));
  const choices = chosen.filter(({ text }) => !PEOPLE.test(text)).map(({ text }) => inAnyNumber(text));
  if (!chosen.every(({ text }) => own.some(({ name }) => asksForEither(message, text, name, others, choices)))) return true;
  const isCovered = unsigned.every((term) => own.some(({ name }) => isThatKind(message, concept, term.text, name))) || chosen.some(({ text }) => !own.some(({ name }) => isTypedWithMore(message, text, name)));
  // A sign in words has more words that say the same, as "nonlesional" does of "MRI-negative".
  return !isCovered && own.some(isSigned);
}

/** Words that take the next name out of a search, and words behind a name that do: "switch from HER2+ to HER2-", "HER2+ is too narrow". */
const TAKES_OUT = "(?:remove|delete|drop|omit|skip|forget|ignore|exclud(?:e|ing)|without|not|no longer|instead of|rather than|replac(?:e|ing)|swap|switch|change|widen|broaden|undo|leave out|take out|get rid of|\\p{L}+n['\u2019]t)";
const isTakenOut = (message: string, { name, sign }: ReadName): boolean => {
  const written = sign && signed({ name, sign });
  return written !== null && (isIn(message, `${TAKES_OUT}(?: [\\p{L}\\p{Nd}]+){0,3} ${written}`) || isIn(message, `${written} (?:is|was|are|were)(?:n['\u2019]t| (?:too|not|no))`));
};
/** The same in more words, for a topic that was there and goes: "from ER+ to PR+", "no more ER+", "take ER+ out", "HER2+ was a typo". */
const isGivenUp = (message: string, read: ReadName): boolean => {
  const written = read.sign && signed({ name: read.name, sign: read.sign });
  if (isTakenOut(message, read)) return true;
  return written !== null && [`(?:no|no more|from|in place of|scrap|ditch|(?:substitute|exchange) .{1,40} for|i said|i wrote)(?: the)? ${written}`, `${written} (?:out|(?:is|was) (?:a typo|a mistake|wrong))`, `${written}(?= ?(?:->|\u2192))`].some((pattern) => isIn(message, pattern));
};
/** Before the opposite sign may be searched nothing but small words stands between: "omit surgery in HER2+" is no "not HER2+". */
const DENIES = /(?:no|not|non|without|exclud(?:e|ing)|other than|except(?: for)?|\p{L}+n['\u2019]t)/u;
const isDenied = (message: string, { name, sign }: ReadName): boolean =>
  sign !== null && DENIES.test(message) && isIn(message, `${DENIES.source}(?: (?:the|any|those|these|just|only|in|with|for|who|are|is|want|need|a|an)){0,3} ${signed({ name, sign })}`);
/** "HIV+ or HIV-", "PR+/-": then the name alone finds both. */
const isEither = (message: string, { name }: ReadName): boolean => {
  const [plus, minus] = [signed({ name, sign: "+" }), signed({ name, sign: "-" })];
  return [`${plus}(?: ?/ ?| (?:and/)?or )${minus}`, `${minus}(?: ?/ ?| (?:and/)?or )${plus}`, `${exactly(name)}\\(?\\+ ?/ ?-`].some((pattern) => isIn(message, pattern));
};
/** "Any breast cancer, not just HER2+" gives the sign up. */
const NOT_ALL = /(?:not|\p{L}+n['\u2019]t) (?:just|only|necessarily|(?:be )?(?:limited|restricted) to)/u;
const isNotAll = (message: string, { name, sign }: ReadName): boolean => sign !== null && isIn(message, `${NOT_ALL.source}(?: (?:the|in|for|to|those|with)){0,2} ${signed({ name, sign })}`);
/** Words that say of people that they do not have what others have: "HIV+ men and uninfected controls". */
const WITHOUT_IT = /^(?:uninfected|non-?infected|non-?carriers?|unmutated|wild(?:-?type)?)$/;
/** Words that put one thing in the place of another, and words that keep both. */
const REPLACES = /\b(?:instead|swap|switch|replace|change|meant)\b/;
const KEEPS_BOTH = /\b(?:also|both|too|as well|include|add)\b/;
const WIDENS = /\b(?:widen|broaden|expand|extend)\b/;

interface Search {
  readonly concepts: readonly SearchConcept[];
}

/** The terms an edit put into a search, each with the concept it now stands in. */
function addedTerms(before: Search, after: Search): { readonly term: SearchTerm; readonly concept: SearchConcept }[] {
  const known = new Set(before.concepts.flatMap(({ alternatives }) => alternatives.map(({ ref }) => ref)));
  return after.concepts.flatMap((concept) => concept.alternatives.filter(({ ref }) => !known.has(ref)).map((term) => ({ term, concept })));
}

/**
 * The signs a proposal did not keep, as `name` and `sign`. Empty when it kept them all.
 *
 * `setAside` holds the words of the parts that cannot be applied and of the questions:
 * a sign that is named there was not lost silently.
 */
export function lostSigns(message: string, before: SearchState, after: SearchState, setAside: readonly string[]): SignedName[] {
  const text = loose(message);
  // In "ECG negative T waves" the word belongs to the next one where a term of the search says so.
  const begins = (words: string) => after.plan.concepts.some(({ alternatives }) => alternatives.some((term) => `${loose(term.text)} `.startsWith(`${loose(words)} `)));
  const typed = namesInMessage(message).map((read, i, all): ReadName => {
    const isOfAnother = read.sign !== null && !read.attached && !read.tied && all[i + 1]?.leads && all[i + 2] !== undefined && begins(`${all[i + 1].name} ${all[i + 2].name}`);
    return isOfAnother ? { ...read, sign: null, leads: false } : read;
  });
  // The word may stand before the name, as in "positive for HER2". Right beside another name it belongs to that one.
  const isFree = (i: number) => !(i > 0 && typed[i - 1].sign !== null && !typed[i - 1].attached) && !isOfTheNext(typed, i);
  const isSaid = (sign: Sign) => typed.some(({ key, says }, i) => says === sign && EITHER_WORD.test(key) && isFree(i));
  const others = typed.some(({ key }, i) => WITHOUT_IT.test(key) && !isOfTheLast(typed, i) && !isOfTheNext(typed, i));
  const said: Readonly<Record<Sign, boolean>> = { "+": isSaid("+"), "-": isSaid("-") || others };
  const terms = (concepts: readonly SearchConcept[]) => concepts.flatMap(({ alternatives }) => alternatives.flatMap(({ text }) => namesIn(text)));
  // Each term is read once, however many names the message has.
  const known = new Map<string, readonly ReadName[]>();
  const readTerm = (text: string): readonly ReadName[] => {
    const names = known.get(text) ?? namesIn(text, true);
    known.set(text, names);
    return names;
  };
  const [had, has] = [terms(before.plan.concepts), terms(after.plan.concepts)];
  const required = after.plan.concepts.filter(({ role }) => role === "require");
  const inRequired = terms(required);
  const authors = after.plan.limits.flatMap((limit) => (limit.kind === "authors" ? limit.names : [])).flatMap((name) => termParts(name).map(keyOf));
  const added = addedTerms(before.plan, after.plan);
  const lost = new Map<string, SignedName>();
  const lose = ({ name, sign }: ReadName) => {
    if (sign) lost.set(keyOf(name) + sign, { name, sign });
  };
  const turned = (read: ReadName): ReadName => ({ ...read, sign: read.sign === "+" ? "-" : "+" });
  /** Each question is asked once for a name and its sign, because a pattern is slow to build. */
  const once = (ask: (message: string, read: ReadName) => boolean) => {
    const answers = new Map<string, boolean>();
    return (read: ReadName): boolean => {
      const answer = answers.get(read.name + read.sign) ?? ask(text, read);
      answers.set(read.name + read.sign, answer);
      return answer;
    };
  };
  const denied = once(isDenied);
  const givenUp = once(isGivenUp);
  const either = once(isEither);
  const isBoth = (read: ReadName) => (/\+ ?\/ ?-/.test(text) || (["+", "-"] as const).every((sign) => signIsIn(typed, { ...read, sign }))) && either(read);
  const notAll = NOT_ALL.test(text) ? typed.filter((read) => isNotAll(text, read)) : [];
  /** Whether a term says the sign of a name, as a sign or in words. */
  const isSaidIn = (concepts: readonly SearchConcept[], read: ReadName) =>
    concepts.some(({ alternatives }) => alternatives.some(({ text }) => readTerm(text).some((name, at, names) => isSame(name, read) && signInTerm(names, at, typed) === read.sign)));

  // 1. Every sign the user typed is somewhere: in the search, in what was set aside, or in what the user took out.
  const elsewhere = setAside.flatMap((words) => namesIn(words));
  const fresh = added.flatMap(({ term }) => namesIn(term.text));
  for (const read of typed) {
    const inWords = isSaidOfAName(read);
    if (!inWords && !isSigned(read)) continue;
    const isInThese = (list: readonly ReadName[]) => (inWords ? list.some((other) => isSame(other, read)) : signIsIn(list, read));
    // Of a sign in words behind a blank the name is enough in a new term, because 2. looks at its sign.
    // A single letter cannot be searched by itself, so its sign may be in words: "O+ blood", "N+ disease".
    const isSearched = inWords
      ? isSaidIn(after.plan.concepts, read) || (!read.tied && isInThese(fresh))
      : isInThese(read.name.length === 1 || NODES.test(read.name) ? has : has.filter(({ attached }) => attached));
    if (isSearched || isInThese(elsewhere)) continue;
    // "Smith A-" is an author.
    if (read.sign === "-" && authors.includes(read.key)) continue;
    if (isBoth(read) && has.some((other) => isSame(other, read) && other.sign === null)) continue;
    // Without any new term the message can only have asked to take it out, or it still stands there in words. Beside one it has to say so.
    const wasThere = inWords ? isSaidIn(before.plan.concepts, read) : isInThese(had);
    const isOut = isInThese(had) && !isInThese(has);
    if ((wasThere || isOut) && added.length === 0) continue;
    const isGone = isOut || (wasThere && read.tied);
    if ((isGone && givenUp(read)) || (signIsIn(inRequired, turned(read)) && denied(read))) continue;
    lose(read);
  }

  // "HER2-low", but not "CD3-CD56+" and "HIV-exposed uninfected".
  const withAWord = typed.filter(({ name }, i) => /-\p{Ll}+$/u.test(name) && saidBehind(typed, i) !== "-").map(({ name }) => loose(name));
  for (const { term, concept } of added) {
    const inTerm = readTerm(term.text);
    const hasPlain = (read: ReadName) => concept.alternatives.some(({ text }) => namesIn(text).some((name) => isSame(name, read) && name.sign === null));
    for (const [at, read] of inTerm.entries()) {
      // "Mutation-positive" says no more than "mutation".
      if (read.says !== null) continue;
      const mentions = placesOf(read, typed);
      // What decides is what the user wrote now, or else what the search already said.
      const deciding = mentions.length > 0 ? mentions : placesOf(read, had);
      const wanted = deciding.filter(({ sign }) => sign !== null);
      if (wanted.length > 0) {
        // 2. No new term has the name without its sign or with the other one, unless it was written that way too.
        const sign = signInTerm(inTerm, at, typed);
        if (deciding.some((place) => place.sign === sign) || (sign === null && (isThatKind(text, concept, term.text, read.name) || isBoth(read)))) continue;
        if (sign !== null && mentions.some((place) => secondSign(typed, typed.indexOf(place)) === sign)) continue;
        if (sign === "-" && others) continue;
        // "Not HER2+" may be searched as HER2-.
        if (sign !== null && concept.role === "require" && wanted.every((place) => denied(place) || (signIsIn(had, place) && givenUp(place)))) continue;
        // Without any sign it lets nobody in where another topic has the sign: "HIV stigma" beside "HIV+ adults".
        const beside = required.filter((other) => other !== concept).flatMap(({ alternatives }) => alternatives.flatMap(({ text }) => readTerm(text)));
        if (sign === null && concept.role === "require" && wanted.some((place) => signIsIn(beside, place))) continue;
        lose(wanted[0]);
      } else if (mentions.length > 0) {
        // 3. No sign appears that nobody typed, unless the plain name is searched beside it, and none against the words beside the name: "KRAS wild-type", "positive ANA".
        const sign = signInTerm(inTerm, at, typed);
        if (sign === null || said[sign]) continue;
        const places = mentions.map((place) => typed.indexOf(place));
        const beside = places.map((place) => saidBeside(typed, place));
        if (beside.includes(sign) || places.some((place) => (typed[place].joined && sign === "+") || sharedSign(typed, place) === sign) || isBoth(read)) continue;
        const isDoubtful = places.some((place) => typed.slice(Math.max(0, place - 3), place).some(({ key }) => NEGATED.has(key)));
        const against = /[\p{Lu}\p{Nd}]/u.test(read.name) ? beside.findIndex((word) => word !== null) : -1;
        const conceptSays = (wanted: Sign | null) => isSaidIn([concept], { ...read, sign: wanted });
        if (against >= 0 && concept.role === "require" && !isDoubtful && !conceptSays(beside[against]) && !conceptSays(null)) lose({ ...typed[places[against]], sign: beside[against] });
        else if (!hasPlain(read)) lose(read);
      } else if (read.sign === "-" && !said["-"] && withAWord.some((name) => name.startsWith(`${loose(read.name)} `)) && !hasPlain(read)) {
        // The hyphen of "HER2-low" is no minus.
        lose(read);
      }
    }
  }

  // 4. Where one term of a concept has a sign, a term without any would let the others in again.
  const keepsBoth = KEEPS_BOTH.test(text);
  const narrows = /(?<!\bnot )\b(?:only|just|limit|restrict|narrow|focus)/.test(text) || (!keepsBoth && /\bones\b/.test(text));
  for (const concept of new Set(added.map((entry) => entry.concept))) {
    const isNew = (term: SearchTerm) => added.some((entry) => entry.term === term);
    const signIn = (list: readonly ReadName[], among = concept.alternatives) => list.filter((name) => among.some((term) => signIsIn(readTerm(term.text), name)));
    const bare = concept.alternatives.filter(({ text }) => !saysASign(text));
    const own = signIn(typed.filter((name) => (isSigned(name) || isSaidOfAName(name)) && !notAll.includes(name)));
    if (own.length > 0 && letsOthersIn(text, concept, bare.filter(isNew), own)) lose(own[0]);
    // "only ER+ tumours" is not done by adding them to a concept that has "breast cancer" already.
    const narrowed = narrows && concept.role === "require" && !bare.every(isNew) ? signIn(typed.filter(({ sign }) => sign !== null), concept.alternatives.filter(isNew)) : [];
    // A sign from an earlier message holds as well, unless the user asks for the new term in its own words.
    const isTyped = (term: SearchTerm) => isIn(text, inAnyNumber(term.text));
    const inOwnWords = (term: SearchTerm) => isTyped(term) || namesIn(term.text).every((name) => typed.some((other) => isSame(name, other)));
    // "Also NK cells" may bring "natural killer cells", but not the "T cells" of "CD8+ T cells".
    const widens = (keepsBoth || WIDENS.test(text) || notAll.length > 0) && concept.alternatives.some((term) => isNew(term) && isTyped(term));
    const isRest = (term: SearchTerm) => concept.alternatives.some((other) => loose(other.text).endsWith(` ${loose(term.text)}`));
    const earlier = bare.some((term) => isNew(term) && !inOwnWords(term) && !(widens && !isRest(term))) ? signIn(had.filter(isSigned)) : [];
    for (const [first] of [narrowed, earlier]) if (first) lose(first);
  }

  // 5. "HER2- instead" is not done while HER2+ stays where it was.
  if (!keepsBoth) {
    const isReplaced = ({ name, sign }: ReadName) => REPLACES.test(text) || (sign !== null && isIn(text, `from(?: the)? ${signed({ name, sign })} to`));
    for (const read of typed) if (read.sign !== null && isReplaced(turned(read)) && !signIsIn(had, read) && signIsIn(had, turned(read)) && signIsIn(has, turned(read))) lose(read);
  }
  return [...lost.values()];
}

/**
 * The terms that pick out a group by a sign nobody spoke of: "ER+ breast cancer" for a message about "breast cancer". Beside
 * a term without such a sign they pick nothing out. A message that says "positive" or "mutated" has spoken of any plus.
 */
export function unspokenSigns(message: string, before: SearchState, after: SearchState): string[] {
  const spoken = [...namesInMessage(message), ...before.plan.concepts.flatMap(({ alternatives }) => alternatives.flatMap(({ text }) => namesIn(text, true)))];
  const isUnspoken = ({ text }: SearchTerm) =>
    namesIn(text, true).some((read) => (isSigned(read) || isSaidOfAName(read) || read.before !== null || read.tied) && read.sign !== null && !spoken.some((other) => other.says === read.sign || isSame(other, read)));
  const concepts = new Set(addedTerms(before.plan, after.plan).map(({ concept }) => concept));
  return [...concepts].flatMap(({ alternatives }) => (alternatives.every(isUnspoken) ? alternatives.map(({ text }) => text) : []));
}

/** What makes a search slow: a minus right behind a name that ends in a number, such as HER2- (§11 of the search document). */
const SLOW_NAME = /([\p{L}\p{Nd}/.:*-]*)(?:\)?\(?| \()\u2296/gu;

/** Such names in the terms of a search, each as often as it stands there. Several can stand in one term: "CD3- CD19-". */
export const slowNamesIn = (state: SearchState): string[] => state.plan.concepts.flatMap(({ alternatives }) => alternatives.flatMap(({ text }) => Array.from(markedTerm(text).matchAll(SLOW_NAME), ([, name]) => `${name}-`)));

/** The same for a message, to say so before a model is called. */
export const slowNamesInMessage = (message: string): string[] => signedNames(message).flatMap(({ name, sign }) => (sign === "-" && /\p{Nd}\p{L}*$/u.test(name) ? [name + sign] : []));
