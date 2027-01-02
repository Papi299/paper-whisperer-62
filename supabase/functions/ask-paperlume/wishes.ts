/**
 * ask-paperlume — two kinds of wish that code recognizes by itself
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure.
 *
 * Both lists are short on purpose. What they miss goes to the model, whose
 * instructions cover the same two cases.
 */

// ── Presets ────────────────────────────────────────────────────────────────

const PRESET = "(?:presets?|saved (?:search|filter)(?:e?s)?)";
/** "Can I save this as a preset?", "save as a new preset", "save this search". To "keep" a search is a wish to leave it as it is. */
const SAVE = new RegExp(`\\b(?:save|store|keep|turn|make|convert)\\b(?: \\w+){0,2} (?:this|that|it|my|the|current)\\b(?: \\w+){0,3} (?:as|into|to|a|an|new|my)\\b.*\\b${PRESET}|\\b(?:save|store)\\b(?: as (?:an? |my )?(?:new )?${PRESET}\\b|(?: \\w+){0,2} (?:this|my|the|current) (?:\\w+ )?search$)`, "i");
/** "Which of my presets is close to this?", "Do I have a preset for this?" But a "preset ventilation mode" is a topic, so only small words may follow. */
const PRESET_ITSELF = `${PRESET}\\b(?= ?$| ?[,;:]| (?:a|an|the|i|do|does|is|are|was|has|have|can|could|would|for|to|of|in|on|as|from|about|with|like|and|or|that|which|this|already|here|now|too|yet|instead|please|exists?|covers?|match(?:es)?|fits?|close(?:st)?|similar|same|compared?|called|named)\\b)`;
const FIND = new RegExp(`\\b(?:which|what|any|have|is there|are there|compare|match(?:es|ing)?|similar|like|close(?:st)?)\\b.*\\b${PRESET_ITSELF}|\\b${PRESET_ITSELF}.*\\b(?:match|fit|close|similar|like|same|compare)`, "i");

/**
 * Whether a message only asks about presets or about saving the search. That needs no
 * model: the browser works it out from the search itself. A long message, or one that
 * also asks for papers, is not taken for such a question.
 */
export function asksAboutPresets(message: string): boolean {
  const text = message.trim().replace(/\s+/g, " ").replace(/[?!. ]+$/, "");
  if (text.length > 140 || /\b(?:papers?|studies|trials?|articles?) (?:about|on|of|with|since|from|in)\b/i.test(text)) return false;
  return SAVE.test(text) || FIND.test(text);
}

// ── Animals ────────────────────────────────────────────────────────────────
//
// The search has no filter for species. Headings such as Animals and Humans exist only
// for some papers, and the search cannot ask for headings alone. Taking out every paper
// that mentions mice would lose human studies that mention them, and keep animal studies
// that do not.

const SEVERAL = "(?:(?:non-?human )?(?:animals|primates)|mice|rats|rodents|hamsters|ferrets|pigs|sheep|dogs|rabbits|monkeys|macaques|zebrafish)";
const ONE = "(?:(?:non-?human )?(?:animal|primate)|mouse|murine|rat|rodent|hamster|ferret|pig|porcine|dog|canine|rabbit|monkey(?! ?pox)|macaque)";
const STUDY = "(?:stud(?:y|ies)|models?|experiment(?:s|ation)?|trials?|research|papers?|work|data)";
const ANIMAL_STUDY = `(?:${SEVERAL}|${ONE}|non-?human)[ -]${STUDY}\\b`;
/** Not the beginning of something else, as in "heart rate", "animal-assisted therapy", "animal protein" and "dog bites". */
const ANIMALS = `(?:${ANIMAL_STUDY}|${SEVERAL}(?![\\p{L}\\p{Nd}-])|${ONE}(?=\\s*(?:$|[.,;:!?)/]|(?:and|or|but|please|either|too)\\b)|[ -]only\\b))`;
/** What may stand between "exclude" and the animals. Another word gives it another meaning: "found no effect in mice". */
const BETWEEN =
  "(?:[\\s,]+(?:any|all|anything|everything|the|other|those|ones|papers?|articles?|reports?|research|work|data|results|stud(?:y|ies)|experiments?|trials?|done|conducted|performed|that|which|are|were|is|was|only|purely|using|used?|about|on|in|with|of|from|pre-?clinical|laboratory|vitro|cell|and|or))*";
const TAKE_OUT = "(?:exclud(?:e|es|ing)|skip|omit|ignore|remove|drop|avoid|leave out|leaving out|filter out|get rid of)";
const LEAVE_OUT = new RegExp(
  // "Do not exclude animal studies" is the opposite.
  `(?:(?<!(?:\\bnot|n['\\u2019]t|\\bnever|\\bwithout)\\s+)\\b${TAKE_OUT}|\\b(?:without|no(?!,)|not(?! only)|except(?: for)?|rather than|other than)(?!\\s+${TAKE_OUT})|(?:\\bnot|n['\\u2019]t) (?:to )?(?:includ(?:e|ing)|want|need|show))\\b` +
    // Behind other things to leave out only whole words such as "animal studies" are clear: "no reviews, letters or animal studies".
    `(?:${BETWEEN}\\s+(${ANIMALS})|[^.;?!]{0,60}?(?:,|\\b(?:and|or|nor))\\s+(?:any |all )?(${ANIMAL_STUDY}))|\\b(?:leave|leaving|keep|filter|take)\\s+(?:any |all |the )?(${ANIMAL_STUDY}|${SEVERAL})\\s+out\\b`,
  "giu",
);
const IN_A_FIELD = /^\s+in (?:the |their |its )?(?:titles?|abstracts?|keywords?|texts?)\b/i;
/** "people" alone also begins "only people with diabetes", which is about something else. */
const ENDS = "(?=\\s*(?:$|[.,;:!?)]|(?:and|or|but|please|since)\\b))";
const TRIALS = "(?:(?:clinical|randomi[sz]ed|controlled|intervention(?:al)?|observational) ){0,2}(?:stud(?:y|ies)|trials?|RCTs?)";
const HUMANS = `(?:humans\\b|human (?:${TRIALS}|participants|subjects|research|data|ones)\\b)`;
/** What may stand between "only" and "people". Another word names a group, as in "only in older people". */
const OF_STUDIES = "(?: (?:clinical|studies|trials|research|work|data|papers|articles|done|conducted|performed|in|with|on|from|about)){0,4}";
const HUMANS_ONLY = new RegExp(
  `(?<!\\bnot )\\b(?:only|just)(?:(?: \\p{L}+){0,3}? ${HUMANS}|${OF_STUDIES} people${ENDS})|\\b(?:limit|restrict)(?:ed)?(?: \\p{L}+){0,3}? to (?:the )?(?:${HUMANS}|people${ENDS})` +
    `|\\bhumans?(?: (?:${TRIALS}|participants|subjects|research|data))?[ -]only\\b|(?<=^|[,;.]\\s*|\\b(?:in|with|on)\\s+)people[ -]only${ENDS}`,
  "iu",
);
/** The same wish without an "only". Beside an animal it is a comparison: "pharmacokinetics in humans and mice". */
const IN_HUMANS = new RegExp(`\\bin (?:healthy )?humans\\b|(?<![\\p{L}-])human (?:${TRIALS}|data)\\b`, "iu");
const ANY_ANIMAL = new RegExp(`\\b(?:${SEVERAL}|${ONE})\\b`, "iu");
/** The user asks for the words, and an exclusion can take words out. In "papers on "binge eating", but no mice" the quoted words are others. */
const QUOTED = /"[^"]*"|\u201c[^\u201d]*\u201d|\u201e[^\u201c\u201d]*[\u201c\u201d]|\u00ab[^\u00bb]*\u00bb/g;
const FIELDS = "\\b(?:titles?|abstracts?)\\b";
const MENTIONED = new RegExp(`(?:\\b(?:words?|mention(?:s|ed|ing)?|contain(?:s|ing)?(?![^.,;]*${ANIMAL_STUDY})|(?:the|this|these) terms?)\\b|${FIELDS})[^.,;]*${ANY_ANIMAL.source}|${ANY_ANIMAL.source}[^.,;]*${FIELDS}`, "iu");
/** "Do not exclude animal studies", "also in mice", "animals are fine". */
const WELCOME = new RegExp(`(?:\\bnot|n['\\u2019]t|\\bnever|\\bwithout)\\s+(?:to\\s+)?${TAKE_OUT}\\b|\\b(?:includ(?:e|es|ing)|also|even|add)\\s+(?:\\p{L}+\\s+){0,2}?${ANY_ANIMAL.source}|${ANY_ANIMAL.source}[^.;?!]{0,30}\\b(?:fine|ok(?:ay)?|welcome|allowed|too|as well)\\b`, "iu");
const ANIMAL_TERM = new RegExp(`^(?:[\\p{L}\\p{Nd}-]+,? ){0,3}(?:${ANIMAL_STUDY}|${SEVERAL}|${ONE})$`, "iu");

/** A RAT is a test and RATS is an operation with a robot, unless everything is in capitals. */
const withoutRATS = (message: string) => (/\p{Ll}{3}/u.test(message) ? message.replace(/\bRAT[Ss]?\b/g, "") : message);

/** The words with which a message asks for papers about people only, or null. */
export function asksToLeaveOutAnimals(message: string): string | null {
  const text = withoutRATS(message);
  for (const found of text.matchAll(LEAVE_OUT)) {
    if (!IN_A_FIELD.test(text.slice(found.index + found[0].length))) return found[1] ?? found[2] ?? found[3];
  }
  return asksForPeopleOnly(message);
}
/** The same, said the other way round: "humans only", "in humans". */
export const asksForPeopleOnly = (message: string): string | null => HUMANS_ONLY.exec(message)?.[0] ?? (animalIn(message) === null ? (IN_HUMANS.exec(message)?.[0] ?? null) : null);

/** Whether a message is about animal words in a paper, and not about studies in animals: "exclude papers that mention mice". */
export const asksAboutAnimalWords = (message: string): boolean => MENTIONED.test(message) || (message.match(QUOTED) ?? []).some((part) => ANY_ANIMAL.test(part));

/** "Animal products" and "animal foods" name no animals. */
const ANIMALS_OR_STUDY = new RegExp(`\\b(?:${ANIMAL_STUDY}|${SEVERAL}\\b|(?!animal\\b)${ONE}\\b|${ANIMALS})`, "iu");
/** The animals a message names, to search for them or to leave them out in words that are not listed above. Null where it only welcomes them. */
export const animalsIn = (message: string): string | null => (WELCOME.test(message) ? null : (ANIMALS_OR_STUDY.exec(withoutRATS(message))?.[0] ?? null));

const HUMAN = new RegExp(`^(?:homo sapiens|humans?(?: (?:${TRIALS}|participants|subjects|research|data))?|people|persons|participants|subjects)$`, "i");
/** Whether the terms of a topic only say that somebody is a human. "Patients" does so beside "humans", and by itself it is a topic. */
export const standForPeople = (terms: readonly string[]): boolean => terms.some((term) => HUMAN.test(term.trim())) && terms.every((term) => HUMAN.test(term.trim()) || /^(?:patients|individuals|volunteers|men|women|adults)$/i.test(term.trim()));

/** The first animal a text names, or null. */
export const animalIn = (text: string): string | null => ANY_ANIMAL.exec(text)?.[0] ?? null;

/** Whether a term stands for animals as such, like "obese mice", and not for a topic like "animal protein". */
export const standsForAnimals = (term: string): boolean => !/\bRATS\b/.test(term) && ANIMAL_TERM.test(term.trim());
