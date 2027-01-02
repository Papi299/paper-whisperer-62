// @vitest-environment node
import { describe, expect, it } from "vitest";
import { animalIn, animalsIn, asksAboutAnimalWords, asksAboutPresets, asksForPeopleOnly, asksToLeaveOutAnimals, standForPeople, standsForAnimals } from "../wishes.ts";

describe("a question about presets or about saving the search", () => {
  it.each([
    "Can I save this as a preset?",
    "save this search",
    "Save my search!",
    "Save it as a new preset",
    "save as preset",
    "save as a new preset",
    "Store as my new saved search",
    "save my current search",
    "turn this into a saved search",
    "could I keep this search as a preset",
    "Can I store the current search as preset?",
    "Which of my presets is close to this?",
    "Do I have a preset for this?",
    "is there a saved search like this",
    "  Save this\n as a preset.  ",
  ])("%s", (message) => {
    expect(asksAboutPresets(message)).toBe(true);
  });

  it.each([
    ["way to save", ["save", "store", "keep", "turn", "make", "convert"].map((verb) => `${verb} that into a preset`)],
    ["name for a preset", ["preset", "presets", "saved search", "saved searches", "saved filter", "saved filters"].flatMap((name) => [`save this as my ${name}`, `my ${name}, the closest and most similar`])],
    ["way to look for one", ["which", "what", "any", "have", "is there", "are there", "compare", "match", "matches", "matching", "similar", "like", "close", "closest"].map((word) => `${word} preset`)],
    ["comparison behind the name", ["match", "fit", "close", "similar", "like", "same", "compare"].map((word) => `my presets, ${word}`)],
    ["word for the search", ["this", "that", "my", "the", "current"].map((which) => `save ${which} search as preset`).concat("save it as preset")],
    ["small word before the name", ["as", "into", "to", "a", "an", "new", "my"].map((link) => `turn this ${link} preset`)],
    ["way to save without that", ["save", "store"].flatMap((verb) => [...["this", "my", "the", "current"].map((which) => `${verb} ${which} search`), ...["", "a ", "an ", "my "].map((which) => `${verb} as ${which}preset`)])],
    [
      "small word behind the name",
      (
        "a an the i do does is are was has have can could would for to of in on as from about with like and or that which this already here now too yet instead please " +
        "exist exists cover covers match matches fit fits close closest similar same compare compared called named"
      )
        .split(" ")
        .map((word) => `which preset ${word} x`),
    ],
  ])("knows every %s", (_, messages) => {
    expect(messages.filter((message) => !asksAboutPresets(message))).toEqual([]);
  });

  it.each([
    "papers about saved lives",
    "papers about preset dose limits",
    "Find papers about semaglutide and appetite.",
    "Only randomized trials published since 2020.",
    "save energy in cells",
    "make this search only about children",
    "compare semaglutide and tirzepatide",
    "save this search and add appetite",
    "What do we know about preset ventilation modes?",
    "preset pressure or volume, which is better",
    "any preset values",
    // Whoever keeps a search only leaves it as it is.
    "keep my current search",
    "keep this search and add appetite",
  ])("is not: %s", (message) => {
    expect(asksAboutPresets(message)).toBe(false);
  });

  it("is not a message that also asks for papers", () => {
    const asks = ["paper", "papers", "studies", "trial", "trials", "article", "articles"].flatMap((name) => ["about", "on", "of", "with", "since", "from", "in"].map((link) => `${name} ${link} obesity`));
    expect(asks.filter((wish) => asksAboutPresets(`which preset has ${wish}`))).toEqual([]);
    expect([asksAboutPresets("which preset has obesity"), asksAboutPresets("Papers about obesity, which preset")]).toEqual([true, false]);
  });

  it("is not a long message", () => {
    const long = (length: number) => "which preset has ".padEnd(length, "x");
    expect([asksAboutPresets(long(140)), asksAboutPresets(long(141))]).toEqual([true, false]);
  });
});

describe("a wish to leave out animals", () => {
  it.each([
    ["Exclude animal studies.", "animal studies"],
    ["only RCTs since 2020 and exclude animal studies", "animal studies"],
    ["no mice", "mice"],
    ["No animals please", "animals"],
    ["exclude mouse", "mouse"],
    ["without rodent models", "rodent models"],
    ["studies in mice but not in rats", "rats"],
    ["exclude non-human primates", "non-human primates"],
    ["Exclude animal and in vitro studies", "animal"],
    ["excluding those done in mice", "mice"],
    ["exclude papers that only use animals", "animals"],
    ["exclude case reports, reviews and animal studies", "animal studies"],
    ["no reviews, letters or rat models", "rat models"],
    ["long-term effects of semaglutide, no animal studies", "animal studies"],
    ["papers containing glucose, but no mice", "mice"],
    ["exclude mice in the title and no animal studies", "animal studies"],
    ["humans only", "humans only"],
    ["only in humans", "only in humans"],
    ["Human studies only, please", "Human studies only"],
    ["only human studies with adults", "only human studies"],
    ["avoid animal studies", "animal studies"],
    ["leave animal studies out", "animal studies"],
    ["leaving the rat models out", "rat models"],
    ["Please keep mice out", "mice"],
    ["filter the mouse studies out", "mouse studies"],
    ["take all rats out", "rats"],
    ["do not include animal studies", "animal studies"],
    ["don't include mice", "mice"],
    ["I don\u2019t want any animal studies", "animal studies"],
    ["we do not need rat studies", "rat studies"],
    ["don't show mice", "mice"],
    ["semaglutide, not to include mice", "mice"],
    ["semaglutide, not including animal studies", "animal studies"],
    ["\"food noise\" in the title, no animal studies", "animal studies"],
    ["papers that mention hunger, without mice", "mice"],
    ["exclude anything done in mice", "mice"],
    ["ignore everything in rodents", "rodents"],
    ["exclude non-human studies", "non-human studies"],
    ["no nonhuman data", "nonhuman data"],
    ["no primates", "primates"],
    ["exclude sheep and cattle studies", "sheep"],
    ["limit to humans", "limit to humans"],
    ["Restrict the search to human studies", "Restrict the search to human studies"],
    ["restricted to the human data", "restricted to the human data"],
    ["just humans", "just humans"],
    ["only studies in humans", "only studies in humans"],
    ["I only want human data", "only want human data"],
    ["only clinical studies in people", "only clinical studies in people"],
    ["keep only the human ones", "only the human ones"],
    ["human-only", "human-only"],
    ["Human studies please", "Human studies"],
    ["since 2015, human trials", "human trials"],
    ["exclude animal experimentation", "animal experimentation"],
    ["exclude animal-only studies", "animal"],
    ["EXCLUDE RATS", "RATS"],
    // Trials of every kind, and the same wish without an "only".
    ["human RCTs only, time-restricted eating", "human RCTs only"],
    ["only human randomised controlled trials", "only human randomised controlled trials"],
    ["Humans only please: ghrelin and sleep", "Humans only"],
    ["only studies done in humans: rapamycin", "only studies done in humans"],
    ["effect of ketone esters on cognition in humans", "in humans"],
    ["now the same in healthy humans", "in healthy humans"],
    ["human studies of rapamycin and ageing", "human studies"],
    ["sleep in human data", "human data"],
  ])("%s", (message, words) => {
    expect(asksToLeaveOutAnimals(message)).toBe(words);
  });

  it.each([
    "papers about mice",
    "Exclude children",
    "obesity without diabetes",
    "animal-assisted therapy for dementia",
    "exclude animal-assisted therapy",
    "exclude animal protein diets",
    "without dog bites",
    "studies in humans and mice",
    "human milk",
    "only human milk",
    "limit to human papillomavirus",
    "restrict to humanized antibodies",
    "just people who exercise",
    "only studies in people with diabetes",
    "only trials that compare mice and humans",
    "monkey pox vaccines, no monkey pox cases",
    "only people with diabetes",
    "in older people only",
    // A group of people is a topic, also behind an "only".
    "only in older people",
    "just young people please",
    "only obese people",
    "only trials in healthy people",
    "only in Black people",
    "not only in older people",
    "not only humans",
    "sleep and hunger, only lean people, since 2015",
    "only homeless people and only tuberculosis",
    "weight loss in people only eating one meal a day",
    // Beside an animal it is a comparison, and "human" is also said of other things.
    "pharmacokinetics in humans and mice",
    "human studies and rat studies of sleep",
    "sleep in human infants",
    "in humanized antibodies",
    // Food, and an operation with a robot.
    "iron status on diets without animal products",
    "B12 in people who avoid animal products",
    "iron when eating no animal foods",
    "VATS lobectomy and pain, exclude RATS",
    "covid, no RAT please",
    // The beginning of another word.
    "exclude heart rate variability",
    "without rate control",
    "exclude pigmentation disorders",
    // What is not there is something else.
    "papers that found no effect in mice",
    "weight loss without calorie restriction in mice",
    "not only in mice",
    // The opposite.
    "do not exclude animal studies",
    "don't exclude mice",
    "don\u2019t leave out animal studies",
    "never exclude animal studies",
    "without excluding animal studies",
    "do not remove the animal studies",
    // An answer that begins with "no".
    "No, only in rats",
    "no, animal studies are fine",
    // An exclusion can take words out.
    "exclude papers that mention mice",
    "exclude the word mice",
    "exclude papers with mice in the title",
  ])("is not: %s", (message) => {
    expect(asksToLeaveOutAnimals(message)).toBeNull();
  });

  it("knows every way to say it", () => {
    const ways =
      "exclude|excludes|excluding|without|no|not|skip|omit|ignore|remove|drop|leave out|leaving out|filter out|get rid of|except|except for|but not|rather than|other than".split("|");
    expect(ways.filter((way) => asksToLeaveOutAnimals(`obesity, ${way} studies in mice`) !== "mice")).toEqual([]);
    const people = ["humans", "people"].flatMap((who) => ["in", "with", "on"].flatMap((place) => [`only ${place} ${who}`, `only ${who}`]).concat(`${who} only`, `${who}-only`, `just ${who}`, `limit it to ${who}`, `limited to the ${who}`, `restrict it to ${who}`));
    const taking = ["studies", "study", "trials", "trial", "RCTs", "RCT", "participants", "subjects", "research", "data"].flatMap((what) => [`human ${what} only`, `human ${what}-only`, `only human ${what}`]);
    expect([...people, ...taking].filter((wish) => asksToLeaveOutAnimals(`obesity, ${wish}`) !== wish || asksForPeopleOnly(wish) !== wish)).toEqual([]);
    expect(asksForPeopleOnly("no mice")).toBeNull();
  });

  it("knows the words that say more of the studies, and not of the people", () => {
    const between = ["clinical", "studies", "trials", "research", "work", "data", "papers", "articles", "done", "conducted", "performed", "in", "with", "on", "from", "about"];
    expect(between.filter((word) => asksForPeopleOnly(`sleep, only ${word} people`) !== `only ${word} people`)).toEqual([]);
    expect([asksForPeopleOnly("only clinical studies done in people"), asksForPeopleOnly("only clinical studies and trials done in people"), asksForPeopleOnly("only clinical research studies done in people")]).toEqual(["only clinical studies done in people", null, null]);
    const kinds = ["clinical", "randomized", "randomised", "controlled", "intervention", "interventional", "observational"].flatMap((kind) => ["study", "studies", "trial", "trials", "RCT", "RCTs"].map((what) => `human ${kind} ${what}`));
    expect(kinds.filter((kind) => asksForPeopleOnly(`${kind} of sleep`) !== kind || asksForPeopleOnly(`${kind} only`) !== `${kind} only`)).toEqual([]);
  });

  it("knows every small word that may stand between", () => {
    const between = (
      "any all the other those ones paper papers article articles report reports research work data results study studies experiment experiments trial trials done conducted performed " +
      "that which are were is was only purely using use used about on in with of from preclinical pre-clinical laboratory vitro cell and or anything everything"
    ).split(" ");
    expect(between.filter((word) => asksToLeaveOutAnimals(`exclude ${word} mice`) !== "mice")).toEqual([]);
  });

  it("knows what may stand behind the animals", () => {
    const behind = [...Array.from(".,;:!?)/"), " and x", " or x", " but x", " please", " either", " too"];
    expect(behind.filter((rest) => asksToLeaveOutAnimals(`exclude mouse${rest}`) !== "mouse")).toEqual([]);
    const fields = ["title", "titles", "abstract", "abstracts", "keyword", "keywords", "text", "texts"].flatMap((field) => ["", "the ", "their ", "its "].map((which) => `exclude mice in ${which}${field}`));
    expect([...fields, "exclude mice In The Title"].filter((wish) => asksToLeaveOutAnimals(wish) !== null)).toEqual([]);
  });

  it("knows the small words before them", () => {
    const links = [",", " and", " or", " nor"].flatMap((link) => ["", " any", " all"].map((which) => `no reviews${link}${which} rat studies`));
    const out = ["leave", "leaving", "keep", "filter", "take"].flatMap((verb) => ["", " any", " all", " the"].map((which) => `${verb}${which} rat studies out`));
    expect([...links, ...out].filter((wish) => asksToLeaveOutAnimals(wish) !== "rat studies")).toEqual([]);
  });

  it("is about people when nothing more is said of them", () => {
    const behind = [...Array.from(".,;:!?)"), " and x", " or x", " but x", " please", " since 2020"];
    expect(behind.filter((rest) => asksForPeopleOnly(`only people${rest}`) !== "only people")).toEqual([]);
    const before = ["", "obesity, ", "obesity; ", "obesity. ", "in ", "with ", "on "];
    expect(before.filter((start) => asksForPeopleOnly(`${start}people only`) !== "people only")).toEqual([]);
    for (const what of ["human studies", "human trials", "human data", "in humans", "in healthy humans"]) expect(["", "sleep, ", "sleep ", "sleep. "].flatMap((start) => ["", ".", " and appetite"].map((end) => asksForPeopleOnly(`${start}${what}${end}`)))).toEqual(Array(12).fill(what));
    // Not beside an animal, unless the user says "only".
    expect([asksForPeopleOnly("human studies or mice"), asksForPeopleOnly("only human studies, no mice")]).toEqual([null, "only human studies"]);
    expect([asksForPeopleOnly("human participants"), asksForPeopleOnly("nonhuman studies"), asksForPeopleOnly("non-human data")]).toEqual([null, null, null]);
  });

  it("names what was asked to be left out", () => {
    const kinds = ["studies", "study", "model", "models", "experiment", "experiments", "trial", "trials", "research", "paper", "papers", "work", "data"];
    expect(kinds.filter((kind) => asksToLeaveOutAnimals(`no mouse ${kind}`) !== `mouse ${kind}` || asksToLeaveOutAnimals(`no reviews or mouse ${kind}`) !== `mouse ${kind}`)).toEqual([]);
    expect(asksToLeaveOutAnimals("no mouse-models")).toBe("mouse-models");
  });

  it("belongs to one sentence, and to what stands close by", () => {
    expect(Array.from(".;?!").filter((end) => asksToLeaveOutAnimals(`No children${end} Papers, animal studies`) !== null)).toEqual([]);
    const apart = (length: number) => asksToLeaveOutAnimals(`exclude ${"x".repeat(length - 1)}, animal studies`);
    expect([apart(60), apart(61)]).toEqual(["animal studies", null]);
  });

  it("is not about words when the papers contain studies or data", () => {
    for (const what of ["animal experiments", "mouse data", "results of rat studies"]) expect([what, asksAboutAnimalWords(`exclude papers containing ${what}`)]).toEqual([what, false]);
    expect(asksAboutAnimalWords("exclude papers containing the words animal studies")).toBe(true);
  });

  it.each(["word", "words", "mention", "mentions", "mentioned", "mentioning", "title", "titles", "abstract", "abstracts", "contain", "contains", "containing", "the term", "this term", "these terms"])("may be about words: %s", (word) => {
    expect(asksAboutAnimalWords(`exclude papers with ${word} mice`)).toBe(true);
    expect(asksToLeaveOutAnimals(`exclude papers with ${word} mice`)).toBeNull();
  });
  it.each(["title", "titles", "abstract", "abstracts"])("may be about words: mice in the %s", (field) => {
    expect(asksAboutAnimalWords(`exclude papers with mice in the ${field}`)).toBe(true);
  });
  it.each(["\"mice\"", "\u201cmice\u201d", "\u201emice\u201c", "\u201emice\u201d", "\u00abmice\u00bb", "\"obese mice\""])("may be about words: %s", (quoted) => {
    expect([asksAboutAnimalWords(`exclude ${quoted}`), asksToLeaveOutAnimals(`exclude ${quoted}`)]).toEqual([true, null]);
  });
  it.each([
    "long-term effects in mice",
    "in terms of mice",
    "no mice",
    // Other words are quoted, mentioned or in the title.
    "\"food noise\", no mice",
    "\u201cbinge eating\u201d but no mice",
    "papers that mention hunger, no mice",
    "hunger in the title; no mice",
    "reviews that contain sleep. No mice",
  ])("is not about animal words: %s", (message) => {
    expect(asksAboutAnimalWords(message)).toBe(false);
  });
});

describe("the animals in a message", () => {
  it.each([
    ["semaglutide in mice", "mice"],
    ["too many mouse studies in here", "mouse studies"],
    ["nothing in Rodents please", "Rodents"],
    ["nonhuman data", "nonhuman data"],
    ["a mouse, or two", "mouse"],
    ["nothing mice-based", "mice"],
    ["semaglutide and appetite", null],
    // A rapid antigen test, a virus, and other words.
    ["RAT sensitivity, two RATs", null],
    ["RATS vs VATS lobectomy", null],
    ["RATS VS MICE", "RATS"],
    ["rats and RATS", "rats"],
    // Food names no animals.
    ["avoid animal products", null],
    ["eating no animal foods", null],
    ["animal protein or dog food", "dog"],
    ["nothing animal-only", "animal"],
    ["cell or animal work", "animal work"],
    ["monkey pox and monkeypox", null],
    ["heart rate in primary care", null],
  ])("%s: %s", (message, animals) => {
    expect(animalsIn(message)).toBe(animals);
  });
  it("may be welcome", () => {
    const verbs = ["exclude", "excluding", "skip", "omit", "ignore", "remove", "drop", "avoid", "leave out", "leaving out", "filter out", "get rid of"];
    const opposite = ["do not", "don't", "don\u2019t", "never", "not to", "without"].flatMap((not) => verbs.map((verb) => `${not} ${verb} animal studies`));
    const more = ["include", "includes", "including", "also", "even", "add"].flatMap((word) => [`${word} mice`, `${word} studies in mice`]);
    const fine = ["fine", "ok", "okay", "welcome", "allowed", "too", "as well"].map((word) => `animal studies are ${word}`);
    expect([...opposite, ...more, ...fine].filter((message) => animalsIn(message) !== null)).toEqual([]);
    // Too far away, or in another sentence.
    expect([animalsIn("also all those papers in mice"), animalsIn("mice. That is fine"), animalsIn(`mice ${"x".repeat(40)} fine`)]).toEqual(["mice", "mice", "mice"]);
  });
});

describe("words for people", () => {
  const ONLY = ["human", "humans", "Homo sapiens", "people", "persons", "participants", "subjects", " Humans ", ...["study", "studies", "trial", "trials", "RCTs", "participants", "subjects", "research", "data"].flatMap((what) => [`human ${what}`, `humans ${what}`])];
  const BESIDE = ["patients", "individuals", "volunteers", "men", "women", "adults", " Adults "];
  it("say nothing but that", () => {
    expect(ONLY.filter((term) => !standForPeople([term]) || !standForPeople([term, "humans"]))).toEqual([]);
    expect(["human milk", "older people", "children", "humanized", "pregnant women", ...BESIDE].filter((term) => standForPeople([term]))).toEqual([]);
  });
  it("are a topic by themselves, and none beside \"humans\"", () => {
    expect(BESIDE.filter((term) => !standForPeople(["humans", term]) || !standForPeople([term, "human"]))).toEqual([]);
    expect([standForPeople([]), standForPeople(BESIDE), standForPeople(["humans", "children"]), standForPeople(["humans", "men with diabetes"]), standForPeople(["humans", "patients", "adults"])]).toEqual([false, false, false, false, true]);
  });
});

describe("an animal", () => {
  const ANIMALS = [
    ...["animal", "animals", "mice", "mouse", "murine", "rat", "rats", "rodent", "rodents", "hamster", "hamsters", "ferret", "ferrets", "pig", "pigs", "porcine", "dog", "dogs", "canine"],
    ...["rabbit", "rabbits", "monkey", "monkeys", "macaque", "macaques", "zebrafish", "sheep", "primate", "primates"],
    ...["non-human animal", "nonhuman animals", "non-human primate", "nonhuman primates"],
  ];
  it("is known by every name", () => {
    expect(ANIMALS.filter((name) => !standsForAnimals(`${name} model`) || (name !== "rats" && !standsForAnimals(name.toUpperCase())) || animalIn(`cells of ${name} origin`) !== name || asksToLeaveOutAnimals(`no ${name}`) !== name)).toEqual([]);
  });
  it.each(["obese mice", "studies in mice", "guinea pigs", "Sprague-Dawley rats", "small randomized controlled mouse trials", "Disease Models, Animal", "Animal Experimentation"])("is what a term stands for: %s", (term) => {
    expect(standsForAnimals(term)).toBe(true);
  });
  it.each(["animal protein", "dog bites", "animal-assisted therapy", "mice fed a diet", "one two three four mice", "animal products"])("is only a part of: %s", (term) => {
    expect([standsForAnimals(term), animalIn(term) !== null]).toEqual([false, true]);
  });
  it.each(["human", "children", "primary care", "pigmentation", "rational design", "heart rate", "dogma", "in vitro"])("is not in: %s", (term) => {
    expect([standsForAnimals(term), animalIn(term)]).toEqual([false, null]);
  });
  it("is no operation with a robot", () => {
    expect(["RATS", "RATS lobectomy", "robotic surgery (RATS)", "exclude RATS"].filter(standsForAnimals)).toEqual([]);
  });
});

it.each(["limit to ", "only the ", "human ", "human studies, ", "containing ", "also mice ", "mice fine ", "no ", "no and ", "not in ", "exclude, ", "in humans ", "human clinical ", "only studies ", "do not exclude ", "leave animal ", "no mice in ", "title ", "word ", "\"", "only ", "people ", "only people ", "which preset ", "save this as ", "or animal ", ", ", " "])("a long message stays fast: %s, again and again", (unit) => {
  const message = unit.repeat(1_000).slice(0, 1_000);
  const start = performance.now();
  asksToLeaveOutAnimals(message);
  asksAboutAnimalWords(message);
  asksAboutPresets(message.slice(0, 140));
  animalsIn(message);
  standsForAnimals(message.slice(0, 80));
  standForPeople([message.slice(0, 80)]);
  expect(performance.now() - start).toBeLessThan(250);
});
