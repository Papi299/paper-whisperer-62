// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ASK_LIMITS } from "../../_shared/askPaperLume/contract.ts";
import { applySearchEdit, createSearch, type SearchState } from "../../_shared/librarySearch/state.ts";
import { judgeAnswer } from "../judge.ts";
import { readProposal } from "../proposal.ts";
import { againstTheMessage, unasked, unclearTerms, unfulfilled } from "../scope.ts";
import { lostSigns } from "../signs.ts";
import { requires, words, type Row } from "./support.ts";

/** Alternatives are written with a bar between them. One with a ~ is another name for what the user said. */
const terms = (texts: string) => texts.split("|").map((text) => ({ ...words(text.replace("~", ""))[0], relation: text.startsWith("~") ? "synonym" : "literal" }));
const R = (texts: string) => ({ ...requires(), terms: terms(texts) });
const X = (texts: string) => ({ role: "exclude", terms: terms(texts) });

function apply(state: SearchState, answer: Row): SearchState {
  const read = readProposal(JSON.stringify(answer), state);
  const outcome = read.ok ? applySearchEdit(state, read.edit, { acceptUnsupported: true }) : null;
  if (outcome?.status !== "applied") throw new Error(JSON.stringify([read, outcome]));
  return outcome.state;
}
/** A search from topics and limits, one step each. */
const search = (...parts: Row[]) => parts.reduce((state: SearchState, part) => apply(state, "role" in part ? { add_concepts: [part] } : part), createSearch());

/** "The last five years" are 2023 to 2027. */
const THIS_YEAR = 2027;
const since = { set_years: [{ from: 2020, to: null }] };
const trials = { set_study_design: [{ designs: ["randomized_controlled_trial"], include_unconfirmed: false }] };
const nothing = createSearch();
/** c1: ER+, c3: breast cancer. */
const EB = search(R("ER+"), R("breast cancer"));
/** c1: semaglutide, c3: appetite or hunger (a4, a5). */
const SA = search(R("semaglutide"), R("appetite|~hunger"));
/** c1: semaglutide. */
const S = search(R("semaglutide"));
/** c1: breast cancer. */
const BC = search(R("breast cancer"));
/** c1: breast cancer, and without c3: ER+. */
const BX = search(R("breast cancer"), X("ER+"));
/** c1: semaglutide, since 2020, and the second one only trials. */
const SY = search(R("semaglutide"), since);
const SYD = search(R("semaglutide"), since, trials);

/** What a model could answer to a message, and the search it was given. */
type Case = readonly [message: string, state: SearchState, answer: Row];

/**
 * What becomes of each pair of a message and an answer. Only a `change` is searched by
 * itself. The lists are long because a rule about wording can fail in both directions:
 * every change to it has to keep the careful answers running and hold the careless ones.
 */
const CASES: Readonly<Record<"change" | "term_unclear" | "sign_changed" | "direction_unclear" | "scope_unclear", readonly Case[]>> = {
  change: [
    ["Find ER+ breast cancer papers", nothing, { add_concepts: [R("ER+"), R("breast cancer")] }],
    ["Exclude ER+ breast cancer", nothing, { add_concepts: [X("ER+ breast cancer")] }],
    ["Exclude ER+ breast cancer", nothing, { add_concepts: [X("ER+"), R("breast cancer")] }],
    ["only since 2020", EB, since],
    ["Change ER+ to ER-", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["make it ER-", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["Now only ER- tumours", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["papers about sleep and appetite", nothing, { add_concepts: [R("sleep"), R("appetite|hunger")] }],
    ["no HER2-positive tumours, breast cancer only", nothing, { add_concepts: [X("HER2+"), R("breast cancer")] }],
    ["ER+ breast cancer, exclude HER2+", nothing, { add_concepts: [R("ER+"), R("breast cancer"), X("HER2+")] }],
    ["ER+ breast cancer, not HER2+", nothing, { add_concepts: [R("ER+"), R("breast cancer"), X("HER2+")] }],
    ["ER+ breast cancer, not HER2+", nothing, { add_concepts: [R("ER+"), R("breast cancer"), R("HER2-")] }],
    ["exclude ER+ and HER2+ tumours", nothing, { add_concepts: [X("ER+"), X("HER2+")] }],
    ["breast cancer but leave ER+ out", nothing, { add_concepts: [R("breast cancer"), X("ER+")] }],
    ["breast cancer, ER+ excluded", nothing, { add_concepts: [R("breast cancer"), X("ER+")] }],
    ["breast cancer with ER+ excluded", nothing, { add_concepts: [R("breast cancer"), X("ER+")] }],
    ["ER+ tumours should be excluded", S, { add_concepts: [X("ER+")] }],
    ["I don't want ER+ papers", S, { add_concepts: [X("ER+")] }],
    ["I don\u2019t want ER+ papers", S, { add_concepts: [X("ER+")] }],
    ["I can't find papers on ER+ tumours", nothing, { add_concepts: [R("ER+")] }],
    ["papers on ER+ tumours except in men", nothing, { add_concepts: [R("ER+"), X("men|male")] }],
    ["exclude only ER+ tumours", S, { add_concepts: [X("ER+")] }],
    ["no reviews, only ER+ tumours", nothing, { add_concepts: [R("ER+"), X("review")] }],
    ["no reviews and find ER+ tumours", nothing, { add_concepts: [R("ER+"), X("review")] }],
    ["exclude chemotherapy", S, { add_concepts: [X("chemotherapy|chemoradiotherapy")] }],
    ["Exclude heart attack", S, { add_concepts: [X("myocardial infarction|heart attack")] }],
    ["treatment without chemotherapy for ER+ cancer", nothing, { add_concepts: [X("chemotherapy"), R("ER+"), R("cancer")] }],
    ["migraine without aura", nothing, { add_concepts: [R("migraine without aura")] }],
    ["migraine without aura and stroke", nothing, { add_concepts: [R("migraine without aura"), R("stroke")] }],
    ["non-small cell lung cancer", nothing, { add_concepts: [R("non-small cell lung cancer|NSCLC")] }],
    ["VATS lobectomy and chronic pain, exclude RATS", nothing, { add_concepts: [R("VATS lobectomy"), X("RATS|robotic lobectomy")] }],
    ["NO donors in hypertension", nothing, { add_concepts: [R("NO donors|nitric oxide donors"), R("hypertension")] }],
    ["NO synthase and sepsis", nothing, { add_concepts: [R("nitric oxide synthase"), R("sepsis")] }],
    ["No, only in rats", S, { add_concepts: [R("rats")] }],
    ["no papers with mice in the title", S, { add_concepts: [X("mice")] }],
    ["without the word \"mice\"", S, { add_concepts: [X("mice")] }],
    ["exclude papers that mention mice", S, { add_concepts: [X("mice")] }],
    ["no studies including children", S, { add_concepts: [X("children")] }],
    ["papers without ER+ about DCIS", nothing, { add_concepts: [X("ER+"), R("DCIS")] }],
    ["Brustkrebs ohne ER+ Tumoren", nothing, { add_concepts: [X("ER+"), R("breast cancer|Brustkrebs")] }],
    ["c\u00e1ncer de mama sin ER+", nothing, { add_concepts: [X("ER+"), R("breast cancer|c\u00e1ncer de mama")] }],
    ["\u05e1\u05e8\u05d8\u05df \u05e9\u05d3 \u05d1\u05dc\u05d9 ER+", nothing, { add_concepts: [X("ER+"), R("breast cancer|\u05e1\u05e8\u05d8\u05df \u05e9\u05d3")] }],
    ["exclude ER+ instead", EB, { replace_concepts: [{ ref: "c1", ...X("ER+") }] }],
    ["only ER+ please", BX, { replace_concepts: [{ ref: "c3", ...R("ER+") }] }],
    ["since 2022", SYD, { set_years: [{ from: 2022, to: null }] }],
    ["any year", SYD, { remove_limits: ["years"] }],
    ["not only trials", SYD, { remove_limits: ["study_design"] }],
    ["without any restriction on year", SYD, { remove_limits: ["years"] }],
    ["drop all filters", SYD, { remove_limits: ["years", "study_design"] }],
    ["start again with sleep", SA, { start_over: true, add_concepts: [R("sleep")] }],
    ["New search: sleep", SA, { start_over: true, add_concepts: [R("sleep")] }],
    ["drop ER+", EB, { remove_concepts: ["c1"] }],
    ["remove the ER+ part", EB, { remove_concepts: ["c1"] }],
    ["take ER+ out", EB, { remove_concepts: ["c1"] }],
    ["without the appetite part", SA, { remove_concepts: ["c3"] }],
    ["liraglutide instead of semaglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["liraglutide instead", S, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["switch from semaglutide to liraglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["replace semaglutide with liraglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["I meant liraglutide, semaglutide was a typo", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["semaglutide is too narrow, take all GLP-1 agonists", S, { replace_concepts: [{ ref: "c1", ...R("GLP-1 agonists") }] }],
    ["only hunger", SA, { remove_terms: [{ ref: "c3", terms: ["a4"] }] }],
    ["also Ozempic", S, { add_terms: [{ ref: "c1", terms: terms("Ozempic") }] }],
    ["or liraglutide", S, { add_terms: [{ ref: "c1", terms: terms("liraglutide") }] }],
    ["include synonyms", S, { add_terms: [{ ref: "c1", terms: terms("Ozempic|Wegovy") }] }],
    ["too few results, make it broader", S, { add_terms: [{ ref: "c1", terms: terms("Ozempic|Wegovy") }] }],
    ["only oral semaglutide", SA, { replace_concepts: [{ ref: "c1", ...R("oral semaglutide") }] }],
    ["ER+ breast cancer", search(R("breast cancer")), { replace_concepts: [{ ref: "c1", ...R("ER+ breast cancer") }] }],
    ["include ER+ again", BX, { remove_concepts: ["c3"] }],
    ["remove the exclusion of ER+", BX, { remove_concepts: ["c3"] }],
    ["remove all exclusions", BX, { remove_concepts: ["c3"] }],
    ["drop ER+ from what is left out", BX, { remove_concepts: ["c3"] }],
    ["Remove semaglutide and add tirzepatide", SA, { replace_concepts: [{ ref: "c1", ...R("tirzepatide") }] }],
    ["Forget semaglutide and look for tirzepatide", SA, { replace_concepts: [{ ref: "c1", ...R("tirzepatide") }] }],
    ["no mice, dogs instead", search(R("semaglutide"), R("mice|~rats")), { replace_concepts: [{ ref: "c3", ...R("dogs") }] }],
    ["exclude children only", S, { add_concepts: [X("children")] }],
    ["I'm looking for RCTs on semaglutide and weight loss", nothing, { add_concepts: [R("semaglutide"), R("weight loss|weight reduction")], ...trials }],
    ["Which of my papers deal with long COVID in children?", nothing, { add_concepts: [R("long COVID|post-COVID condition"), R("children|pediatric")] }],
    ["papers about depression, but no cell models", nothing, { add_concepts: [R("depression"), X("cell model")] }],
    ["GLP-1 agonists and the gut microbiome, excluding reviews", nothing, { add_concepts: [R("GLP-1 agonists"), R("gut microbiome"), X("review")] }],
    ["Excluding reviews, show me papers on ER+ breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer"), X("review")] }],
    ["Without reviews: ER+ breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer"), X("review")] }],
    ["I don't want reviews, just trials of semaglutide", nothing, { add_concepts: [R("semaglutide"), X("review")], ...trials }],
    ["I don't want reviews, I want trials of semaglutide", nothing, { add_concepts: [R("semaglutide"), X("review")], ...trials }],
    ["semaglutide, not in adolescents", nothing, { add_concepts: [R("semaglutide"), X("adolescents|adolescent")] }],
    ["semaglutide, not in adolescents", nothing, { add_concepts: [R("semaglutide")], set_indexed_age: [{ rule: "exclude_any_child" }] }],
    ["HIV-negative men", nothing, { add_concepts: [R("HIV-|HIV-negative"), R("men")] }],
    ["triple-negative breast cancer, no BRCA1 carriers", nothing, { add_concepts: [R("triple-negative breast cancer"), X("BRCA1")] }],
    ["HER2-low breast cancer without brain metastases", nothing, { add_concepts: [R("HER2-low"), R("breast cancer"), X("brain metastases|brain metastasis")] }],
    ["is there anything on vitamin D and falls?", nothing, { add_concepts: [R("vitamin D"), R("falls|fall")] }],
    ["What do I have on sleep apnoea except CPAP?", nothing, { add_concepts: [R("sleep apnea|sleep apnoea"), X("CPAP|continuous positive airway pressure")] }],
    ["sleep apnoea other than CPAP trials", nothing, { add_concepts: [R("sleep apnea|sleep apnoea"), X("CPAP")] }],
    ["Metformin. Not in pregnancy.", nothing, { add_concepts: [R("metformin"), X("pregnancy|pregnant")] }],
    ["metformin in non-diabetic patients", nothing, { add_concepts: [R("metformin"), R("non-diabetic|nondiabetic")] }],
    ["metformin in patients without diabetes", nothing, { add_concepts: [R("metformin"), X("diabetes")] }],
    ["statins for primary prevention, nothing about stroke", nothing, { add_concepts: [R("statins"), R("primary prevention"), X("stroke")] }],
    ["Papers by Larsen since 2019 that are not about obesity", nothing, { add_concepts: [X("obesity")], set_authors: [{ names: ["Larsen"] }], set_years: [{ from: 2019, to: null }] }],
    ["no-reflow phenomenon after PCI", nothing, { add_concepts: [R("no-reflow|no reflow phenomenon"), R("PCI")] }],
    ["never smokers with lung cancer", nothing, { add_concepts: [R("never smokers|never-smokers"), R("lung cancer")] }],
    ["lung cancer in people who never smoked", nothing, { add_concepts: [R("lung cancer"), R("never smokers")] }],
    ["foot drop after stroke", nothing, { add_concepts: [R("foot drop"), R("stroke")] }],
    ["skipping breakfast and obesity", nothing, { add_concepts: [R("skipping breakfast|breakfast skipping"), R("obesity")] }],
    ["how long after surgery can patients not drive?", nothing, { add_concepts: [R("surgery"), R("driving")] }],
    ["Only papers from the last five years", S, { set_years: [{ from: 2023, to: 2027 }] }],
    ["make that since 2018", SY, { set_years: [{ from: 2018, to: null }] }],
    ["older papers are fine too", SY, { remove_limits: ["years"] }],
    ["go back further, to 2010", SY, { set_years: [{ from: 2010, to: null }] }],
    ["reviews as well", SYD, { set_study_design: [{ designs: ["randomized_controlled_trial", "review"], include_unconfirmed: false }] }],
    ["and only in women", S, { add_concepts: [R("women|female")] }],
    ["how about adolescents?", S, { add_concepts: [R("adolescents|adolescent")] }],
    ["without hunger", SA, { remove_terms: [{ ref: "c3", terms: ["a5"] }] }],
    ["appetite is not needed", SA, { remove_concepts: ["c3"] }],
    ["ignore the appetite thing", SA, { remove_concepts: ["c3"] }],
    ["It doesn't have to be about appetite", SA, { remove_concepts: ["c3"] }],
    ["I no longer care about appetite", SA, { remove_concepts: ["c3"] }],
    ["no need for appetite", SA, { remove_concepts: ["c3"] }],
    ["any outcome, not just appetite", SA, { remove_concepts: ["c3"] }],
    ["drop the topic appetite but keep semaglutide", SA, { remove_concepts: ["c3"] }],
    ["HER2+ rather than ER+", EB, { replace_concepts: [{ ref: "c1", ...R("HER2+") }] }],
    ["not ER+ but HER2+", EB, { replace_concepts: [{ ref: "c1", ...R("HER2+") }] }],
    ["no, HER2+", EB, { add_concepts: [R("HER2+")] }],
    ["sorry, I meant ER-", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["exclude HER2+ too", BX, { add_terms: [{ ref: "c3", terms: terms("HER2+") }] }],
    ["allow ER+ after all", BX, { remove_concepts: ["c3"] }],
    ["ER+ is okay", BX, { remove_concepts: ["c3"] }],
    ["ER+ breast cancer since 2020 without reviews", nothing, { add_concepts: [R("ER+"), R("breast cancer"), X("review")], ...since }],
    ["no older than 2015", S, { set_years: [{ from: 2015, to: null }] }],
    ["only papers without my notes", S, { set_notes: [{ present: false }] }],
    ["no reviews of semaglutide", S, { add_concepts: [X("review")] }],
    ["still exclude ER+, since 2020", BX, since],
    ["found nothing on stroke, try cerebral infarction", nothing, { add_concepts: [R("cerebral infarction|ischemic stroke")] }],
    ["nothing but ER+ tumours", nothing, { add_concepts: [R("ER+")] }],
    ["ER+ -> ER-", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["semaglutide \u2192 liraglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["go from semaglutide to liraglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["change it to liraglutide", S, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["semaglutide isn't what I need, search for liraglutide", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["ER+ isn't right, it should be PR+", EB, { replace_concepts: [{ ref: "c1", ...R("PR+") }] }],
    ["drop the second part about appetite", SA, { remove_concepts: ["c3"] }],
    ["sleep since 2020", S, { add_concepts: [R("sleep")], ...since }],
    ["last 5 years", S, { set_years: [{ from: 2023, to: 2027 }] }],
    ["only since 2020", EB, { start_over: true, add_concepts: [R("ER+"), R("breast cancer")], ...since }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("breast cancer|ER+ breast cancer")] }],
    ["helper T cells in lupus", nothing, { add_concepts: [R("CD4+ T cells|helper T cells"), R("lupus")] }],
    ["calcium signalling in neurons", nothing, { add_concepts: [R("Ca2+ signaling|Ca2+ signalling"), R("neurons")] }],
    ["sodium potassium pump", nothing, { add_concepts: [R("Na+/K+ ATPase|Na+/K+-ATPase")] }],
    ["hormone receptor positive breast cancer", nothing, { add_concepts: [R("HR+|ER+|PR+"), R("breast cancer")] }],
    ["triple-negative breast cancer", nothing, { add_concepts: [R("triple-negative breast cancer|TNBC")] }],
    ["triple negative breast cancer", nothing, { add_concepts: [R("ER-"), R("PR-"), R("HER2-"), R("breast cancer")] }],
    ["ER-positive breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer")] }],
    ["estrogen receptor positive breast cancer", nothing, { add_concepts: [R("ER+|estrogen receptor positive"), R("breast cancer")] }],
    ["estrogen receptor positive breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer")] }],
    ["people living with HIV", nothing, { add_concepts: [R("HIV+|people living with HIV")] }],
    ["HIV-negative men", nothing, { add_concepts: [R("HIV-"), R("men")] }],
    ["seropositive rheumatoid arthritis", nothing, { add_concepts: [R("RF+|seropositive"), R("rheumatoid arthritis")] }],
    ["seropositive rheumatoid arthritis", nothing, { add_concepts: [R("RF+|anti-CCP+"), R("rheumatoid arthritis")] }],
    ["MRSA carriers", nothing, { add_concepts: [R("MRSA+|MRSA carriers")] }],
    ["ER+ tumours", nothing, { add_concepts: [R("ER+ tumours|ER+ tumors|ER+ breast cancer")] }],
    ["LGBTQ+ youth", nothing, { add_concepts: [R("LGBTQ+|LGBT"), R("youth")] }],
    ["proton pumps", nothing, { add_concepts: [R("H+/K+ ATPase|proton pump")] }],
    ["COVID-19 vaccines", nothing, { add_concepts: [R("COVID-19|SARS-CoV-2"), R("vaccine|vaccines")] }],
    ["stage IIIA lung cancer with EGFR mutations", nothing, { add_concepts: [R("EGFR+|EGFR mutation|EGFR-mutated"), R("lung cancer")] }],
    ["gram negative bacteria", nothing, { add_concepts: [R("gram-negative bacteria|gram negative")] }],
    ["false positive mammograms", nothing, { add_concepts: [R("false-positive|false positive"), R("mammogram|mammography")] }],
    ["parenting and wellbeing", nothing, { add_concepts: [R("positive parenting|parenting"), R("wellbeing|positive affect")] }],
    ["CPAP in sleep apnoea", nothing, { add_concepts: [R("continuous positive airway pressure|CPAP"), R("sleep apnea")] }],
    ["ventilation in ARDS", nothing, { add_concepts: [R("positive end-expiratory pressure"), R("ARDS")] }],
    ["wellbeing of nurses", nothing, { add_concepts: [R("positive affect"), R("nurses")] }],
    ["Brustkrebs, hormonrezeptorpositiv", nothing, { add_concepts: [R("HR+|ER+"), R("breast cancer")] }],
    ["schizophrenia symptoms", nothing, { add_concepts: [R("schizophrenia"), R("positive symptoms|negative symptoms")] }],
    // Nothing is started over here, and here it is.
    ["remove all reviews", EB, { add_concepts: [X("review")] }],
    ["add another topic: sleep", EB, { add_concepts: [R("sleep")] }],
    ["reset the year filter", SYD, { remove_limits: ["years"] }],
    ["reset the years", SYD, { remove_limits: ["years"] }],
    ["new topic: sleep", EB, { start_over: true, add_concepts: [R("sleep")] }],
    ["forget everything, now sleep", EB, { start_over: true, add_concepts: [R("sleep")] }],
    ["remove everything except semaglutide", SA, { remove_concepts: ["c3"] }],
    // More ways to leave something out, and lists.
    ["breast cancer with the exception of ER+", nothing, { add_concepts: [R("breast cancer"), X("ER+")] }],
    ["papers that do not involve surgery", BC, { add_concepts: [X("surgery")] }],
    ["papers not related to surgery", BC, { add_concepts: [X("surgery")] }],
    ["don't show surgery", BC, { add_concepts: [X("surgery")] }],
    ["dont show surgery", BC, { add_concepts: [X("surgery")] }],
    ["I do not want to see surgery", BC, { add_concepts: [X("surgery")] }],
    ["I want to exclude surgery", BC, { add_concepts: [X("surgery")] }],
    ["exclude: surgery", BC, { add_concepts: [X("surgery")] }],
    ["Exclude:\n- ER+\n- HER2+", BC, { add_concepts: [X("ER+"), X("HER2+")] }],
    ["Topics:\n- sleep\n- insomnia", nothing, { add_concepts: [R("sleep"), R("insomnia")] }],
    ["exclude in vitro and cell studies", BC, { add_concepts: [X("in vitro"), X("cell studies")] }],
    ["semaglutide and obesity, reviews excluded", nothing, { add_concepts: [R("semaglutide"), R("obesity"), X("review")] }],
    ["nothing before 2018, sleep and obesity", nothing, { add_concepts: [R("sleep"), R("obesity")], set_years: [{ from: 2018, to: null }] }],
    ["statins did not help, now ER+ tumours", nothing, { add_concepts: [R("ER+")] }],
    ["statins did not help, ER+ tumours", nothing, { add_concepts: [R("ER+")] }],
    ["ER+ tumours that do not grow", nothing, { add_concepts: [R("ER+")] }],
    // A comparison asks for both.
    ["heart failure in patients with and without diabetes", nothing, { add_concepts: [R("heart failure"), R("diabetes")] }],
    ["heart failure in patients with and without diabetes", nothing, { add_concepts: [R("heart failure")] }],
    ["surgery versus no surgery for back pain", nothing, { add_concepts: [R("surgery"), R("back pain")] }],
    ["surgery compared with none for back pain", nothing, { add_concepts: [R("surgery"), R("back pain")] }],
    // Something longer than the topic is left out.
    ["exclude sleep apnea", search(R("sleep")), { add_concepts: [X("sleep apnea")] }],
    ["exclude sleep apnea", search(R("sleep")), { add_concepts: [X("sleep apnoea|OSA")] }],
    ["no breast cancer in men", BC, { add_concepts: [X("male breast cancer|breast cancer in men")] }],
    // One part is named, or something is added.
    ["drop liraglutide", search(R("semaglutide|liraglutide")), { remove_terms: [{ ref: "c1", terms: ["a3"] }] }],
    ["also include ER-", EB, { add_terms: [{ ref: "c1", terms: terms("ER-") }] }],
    ["make it only in women", S, { add_concepts: [R("women|~female")] }],
    ["remove the exclusion of ER+", search(R("sleep"), X("ER+"), X("children")), { remove_concepts: ["c3"] }],
    // Ages are no years of publication.
    ["in older patients", S, { add_concepts: [R("older patients|~elderly")] }],
    ["papers about older people", nothing, { add_concepts: [R("older people|~elderly")] }],
    ["older than 65", S, { add_concepts: [R("aged 65|~elderly")] }],
    ["in patients older than 65 years", SY, { add_concepts: [R("older patients|~elderly")] }],
    ["adults aged 18 to 65 years", SY, { add_concepts: [R("adults")] }],
    ["patients 65 years and older", SY, { add_concepts: [R("patients 65 years and older|~elderly")] }],
    // And "older than" can also be said of papers.
    ["nothing older than 10 years", SY, { set_years: [{ from: 2017, to: null }] }],
    ["papers older than 7 years too", SY, { remove_limits: ["years"] }],
    ["also what was published over 7 years ago", SY, { remove_limits: ["years"] }],
    ["exclude patients under 18", S, { set_indexed_age: [{ rule: "exclude_any_child" }] }],
    ["show only papers since 2020", S, since],
  ],
  term_unclear: [
    ["Find studies about breast cancer", nothing, { add_concepts: [R("ER + breast cancer")] }],
    ["ER+ breast cancer", nothing, { add_concepts: [R("ER + breast cancer")] }],
  ],
  sign_changed: [
    ["ER- rather than ER+", nothing, { add_concepts: [R("ER-")] }],
    ["non-HER2+ breast cancer", nothing, { add_concepts: [R("HER2+"), R("breast cancer")] }],
    ["Any breast cancer, not just HER2+", nothing, { add_concepts: [R("breast cancer")] }],
    ["only since 2020", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }], ...since }],
    ["men with HIV", nothing, { add_concepts: [R("HIV-"), R("men")] }],
  ],
  direction_unclear: [
    ["Find ER+ breast cancer papers", nothing, { add_concepts: [X("ER+"), R("breast cancer")] }],
    ["Exclude ER+ breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer")] }],
    ["Find ER- breast cancer papers", nothing, { add_concepts: [X("ER-"), R("breast cancer")] }],
    ["Exclude ER- breast cancer", nothing, { add_concepts: [R("ER-"), R("breast cancer")] }],
    // The years from 2017 to 2019 would come along.
    ["papers older than 10 years too", SY, { remove_limits: ["years"] }],
    ["also what was published over 10 years ago", SY, { remove_limits: ["years"] }],
    ["ER-positive breast cancer", nothing, { add_concepts: [X("ER+"), R("breast cancer")] }],
    ["no HER2-positive tumours, breast cancer only", nothing, { add_concepts: [R("HER2+"), R("breast cancer")] }],
    ["ER+ breast cancer, exclude HER2+", nothing, { add_concepts: [X("ER+"), R("breast cancer"), R("HER2+")] }],
    ["ER+ breast cancer, exclude HER2+", nothing, { add_concepts: [R("ER+"), R("breast cancer"), R("HER2+")] }],
    ["ER+ breast cancer, not HER2+", nothing, { add_concepts: [R("ER+"), R("breast cancer"), R("HER2+")] }],
    ["exclude ER+ and HER2+ tumours", nothing, { add_concepts: [X("ER+"), R("HER2+")] }],
    ["Exclude ER+, HER2+ and PR+ tumours", nothing, { add_concepts: [X("ER+"), X("HER2+"), R("PR+")] }],
    ["breast cancer but leave out ER+", nothing, { add_concepts: [R("breast cancer"), R("ER+")] }],
    ["breast cancer but leave ER+ out", nothing, { add_concepts: [R("breast cancer"), R("ER+")] }],
    ["breast cancer, ER+ excluded", nothing, { add_concepts: [R("breast cancer"), R("ER+")] }],
    ["breast cancer with ER+ excluded", nothing, { add_concepts: [R("breast cancer"), R("ER+")] }],
    ["ER+ tumours should be excluded", S, { add_concepts: [R("ER+")] }],
    ["I don't want ER+ papers", S, { add_concepts: [R("ER+")] }],
    ["do not exclude ER+ tumours", S, { add_concepts: [X("ER+")] }],
    ["ER- rather than ER+", nothing, { add_concepts: [R("ER-"), R("ER+")] }],
    // Papers in dogs, or none of them?
    ["no papers with the word mice, in dogs", S, { add_concepts: [X("mice"), R("dogs")] }],
    ["no papers with the word mice, in dogs", S, { add_concepts: [X("mice")] }],
    ["papers about sleep", nothing, { add_concepts: [X("sleep")] }],
    ["exclude chemotherapy", S, { add_concepts: [R("chemotherapy")] }],
    ["Exclude heart attack", S, { add_concepts: [R("myocardial infarction")] }],
    ["breast cancer, no chemotherapy", nothing, { add_concepts: [R("breast cancer")] }],
    ["non-small cell lung cancer", nothing, { add_concepts: [R("small cell lung cancer")] }],
    ["papers without ER+ about DCIS", nothing, { add_concepts: [X("DCIS"), R("ER+")] }],
    ["no difference between ER+ and ER- tumours", nothing, { add_concepts: [R("ER+|ER-")] }],
    ["ER+ Brustkrebs", nothing, { add_concepts: [X("ER+"), R("breast cancer|Brustkrebs")] }],
    ["Brustkrebs ohne ER+ Tumoren", nothing, { add_concepts: [R("ER+"), R("breast cancer|Brustkrebs")] }],
    ["cancer du sein sans ER+", nothing, { add_concepts: [R("ER+"), R("breast cancer|cancer du sein")] }],
    ["\u05e1\u05e8\u05d8\u05df \u05e9\u05d3 \u05dc\u05dc\u05d0 ER+", nothing, { add_concepts: [R("ER+"), R("breast cancer|\u05e1\u05e8\u05d8\u05df \u05e9\u05d3")] }],
    ["\u05e1\u05e8\u05d8\u05df \u05e9\u05d3 ER+", nothing, { add_concepts: [X("ER+"), R("breast cancer|\u05e1\u05e8\u05d8\u05df \u05e9\u05d3")] }],
    ["only since 2020", EB, { replace_concepts: [{ ref: "c1", ...X("ER+") }], ...since }],
    ["exclude ER+ only", EB, { add_concepts: [R("PR+")], replace_concepts: [{ ref: "c1", ...R("ER+|estrogen receptor positive") }] }],
    ["metformin in patients without diabetes", nothing, { add_concepts: [R("metformin"), R("diabetes")] }],
    ["statins for primary prevention, nothing about stroke", nothing, { add_concepts: [R("statins"), R("primary prevention"), R("stroke")] }],
    ["What do I have on sleep apnoea except CPAP?", nothing, { add_concepts: [R("sleep apnea|sleep apnoea"), R("CPAP")] }],
    ["anything but mice", S, { add_concepts: [R("mice")] }],
    ["semaglutide, not in adolescents", nothing, { add_concepts: [R("semaglutide"), R("adolescents")] }],
    ["Which of my papers deal with long COVID in children?", nothing, { add_concepts: [R("long COVID"), X("children|pediatric")] }],
    ["metformin but only in women", nothing, { add_concepts: [R("metformin"), X("men|male")] }],
    ["HER2+ rather than ER+", EB, { add_concepts: [R("HER2+")] }],
    ["liraglutide instead of semaglutide", SA, { add_concepts: [R("liraglutide")] }],
    ["since 2020, drop semaglutide", SA, since],
    ["ER+ breast cancer since 2020 without chemotherapy", nothing, { add_concepts: [R("ER+"), R("breast cancer")], ...since }],
    ["ER+ tumours should not be included", BC, { add_concepts: [R("ER+")] }],
    ["ER+ isn't relevant", BC, { add_concepts: [R("ER+")] }],
    ["breast cancer with the exception of ER+", nothing, { add_concepts: [R("breast cancer"), R("ER+")] }],
    ["none on surgery", BC, { add_concepts: [R("surgery")] }],
    ["papers that do not involve surgery", BC, { add_concepts: [R("surgery")] }],
    ["exclude: surgery", BC, { add_concepts: [R("surgery")] }],
    ["Exclude:\n- ER+\n- HER2+", BC, { add_concepts: [X("ER+"), R("HER2+")] }],
    ["heart failure in patients with and without diabetes", nothing, { add_concepts: [R("heart failure"), X("diabetes")] }],
    ["surgery versus no surgery for back pain", nothing, { add_concepts: [R("back pain"), X("surgery")] }],
    ["remove everything except semaglutide", nothing, { add_concepts: [X("semaglutide")] }],
    ["semaglutide and obesity, reviews excluded", nothing, { add_concepts: [X("semaglutide"), R("obesity"), X("review")] }],
    ["exclude heart failure", search(R("heart failure"), R("sleep")), { add_concepts: [X("cardiac failure")] }],
  ],
  scope_unclear: [
    ["only since 2020", EB, { remove_concepts: ["c1"], ...since }],
    ["only since 2020", BX, { replace_concepts: [{ ref: "c3", ...R("ER+") }], ...since }],
    ["only since 2020", SA, { remove_concepts: ["c3"], ...since }],
    ["only since 2020", BX, { remove_concepts: ["c3"], ...since }],
    ["only since 2020", SA, { remove_terms: [{ ref: "c3", terms: ["a5"] }], ...since }],
    ["only since 2020", S, { add_terms: [{ ref: "c1", terms: terms("obesity") }], ...since }],
    ["only ER+ tumours", SY, { add_concepts: [R("ER+")], remove_limits: ["years"] }],
    ["only ER+ tumours", SY, { add_concepts: [R("ER+")], set_years: [{ from: 2000, to: null }] }],
    ["in adults", SYD, { set_indexed_age: [{ rule: "require_adult" }], remove_limits: ["study_design"] }],
    ["since 2022", SYD, { set_years: [{ from: 2022, to: null }], remove_limits: ["study_design"] }],
    ["what about sleep?", SA, { start_over: true, add_concepts: [R("sleep")] }],
    ["Now papers about sleep", SA, { start_over: true, add_concepts: [R("sleep")] }],
    ["liraglutide instead", SA, { replace_concepts: [{ ref: "c1", ...R("liraglutide") }] }],
    ["semaglutide since 2020", SA, { remove_concepts: ["c1"], ...since }],
    ["still exclude ER+, since 2020", BX, { remove_concepts: ["c3"], ...since }],
    ["Exclude them", BX, { add_concepts: [X("HER2+")] }],
    ["and only in women", SA, { replace_concepts: [{ ref: "c3", ...R("women|female") }] }],
    ["how about adolescents?", SA, { remove_concepts: ["c1"], add_concepts: [R("adolescents")] }],
    ["exclude reviews", EB, { remove_concepts: ["c1"], add_concepts: [X("review")] }],
    ["only since 2020", EB, { replace_concepts: [{ ref: "c3", ...R("breast cancer metastases") }], ...since }],
    ["papers on weight change since 2020", S, { remove_concepts: ["c1"], add_concepts: [R("weight change")], ...since }],
    ["weight change from baseline to week 52", S, { remove_concepts: ["c1"], add_concepts: [R("weight change")] }],
    ["no reviews of semaglutide", SA, { remove_concepts: ["c1"], add_concepts: [X("review")] }],
    ["semaglutide not liraglutide", SA, { remove_concepts: ["c1"], add_concepts: [X("liraglutide")] }],
    ["semaglutide, not liraglutide", SA, { remove_concepts: ["c1"], add_concepts: [X("liraglutide")] }],
    ["papers from Japan since 2020", search(R("Japan"), R("sleep")), { remove_concepts: ["c1"], ...since }],
    ["only since 2020", EB, { add_concepts: [R("obesity")], ...since }],
    ["published after 2019, please", S, { add_concepts: [R("obesity")], ...since }],
    ["only since 2020", EB, { start_over: true, add_concepts: [R("breast cancer")], ...since }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("ER+ breast cancer")] }],
    ["New search: breast cancer", SA, { start_over: true, add_concepts: [R("ER+ breast cancer")] }],
    ["now the same in humans", search(R("semaglutide"), R("mice|~rats")), { remove_concepts: ["c1"] }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("ER+"), R("breast cancer")] }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("HER2-negative breast cancer")] }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("triple-negative breast cancer")] }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("estrogen receptor positive breast cancer")] }],
    ["Find studies about breast cancer", nothing, { add_concepts: [R("ER+ breast cancer|HER2- breast cancer")] }],
    ["only since 2020", BC, { replace_concepts: [{ ref: "c1", ...R("ER+ breast cancer") }], ...since }],
    ["T cells in lupus", nothing, { add_concepts: [R("CD4+ T cells"), R("lupus")] }],
    ["remove all reviews", EB, { remove_concepts: ["c1"], add_concepts: [X("review")] }],
    ["reset the year filter", SYD, { remove_limits: ["years", "study_design"] }],
    // "Apnea" is no small word, so it is not sleep that goes.
    ["drop sleep apnea", search(R("sleep"), R("depression")), { remove_concepts: ["c1"] }],
    ["sleep apnea is too narrow", search(R("sleep"), R("depression")), { remove_concepts: ["c1"] }],
    ["add another topic: sleep", EB, { start_over: true, add_concepts: [R("sleep")] }],
    ["clear everything except semaglutide", SA, { start_over: true, add_concepts: [R("appetite")] }],
    ["exclude sleep apnea", search(R("sleep"), R("depression")), { remove_concepts: ["c1"], add_concepts: [X("sleep apnea")] }],
    ["exclude sleep apnea", search(R("sleep"), R("depression")), { remove_concepts: ["c1"] }],
    ["keep the exclusion of ER+, only since 2020", BX, { remove_concepts: ["c3"], ...since }],
    ["remove the exclusion of ER+", search(R("sleep"), X("ER+"), X("children")), { remove_concepts: ["c3", "c5"] }],
    ["also include ER-", EB, { replace_concepts: [{ ref: "c1", ...R("ER-") }] }],
    ["make it only in women", S, { replace_concepts: [{ ref: "c1", ...R("women|~female") }] }],
    ["I mean in women", S, { replace_concepts: [{ ref: "c1", ...R("women|~female") }] }],
    ["drop liraglutide", search(R("semaglutide|liraglutide"), R("appetite")), { remove_concepts: ["c1"] }],
    ["remove the year limit for semaglutide", search(R("semaglutide"), R("appetite"), since), { remove_concepts: ["c1"], remove_limits: ["years"] }],
    ["calorie restriction as well", SYD, { add_concepts: [R("calorie restriction")], remove_limits: ["years"] }],
    ["in people with heart conditions", SYD, { add_concepts: [R("heart conditions|~heart disease")], remove_limits: ["study_design"] }],
    ["with time-restricted eating", SYD, { add_concepts: [R("time-restricted eating")], remove_limits: ["years"] }],
    ["only randomised trials on sleep", SYD, { add_concepts: [R("sleep")], remove_limits: ["study_design"] }],
    ["in older patients", SYD, { add_concepts: [R("older patients|~elderly")], remove_limits: ["study_design"] }],
    ["in older patients", SYD, { add_concepts: [R("older patients|~elderly")], remove_limits: ["years"] }],
    ["in patients older than 65 years", SYD, { add_concepts: [R("older patients|~elderly")], remove_limits: ["years"] }],
    ["adults aged 18 to 65 years", SYD, { add_concepts: [R("adults")], remove_limits: ["years"] }],
    ["patients 65 years and older", SYD, { add_concepts: [R("aged 65|~elderly")], remove_limits: ["years"] }],
    ["nothing older than 10 years", SY, { set_years: [{ from: 2017, to: null }], add_concepts: [R("obesity")] }],
    // All other designs are not the same as no reviews: most papers have none on record.
    ["no reviews, only ER+ tumours", nothing, { add_concepts: [R("ER+")], set_study_design: [{ designs: ["randomized_controlled_trial", "clinical_trial", "observational_study"], include_unconfirmed: true }] }],
    ["GLP-1 agonists and the gut microbiome, excluding reviews", nothing, { add_concepts: [R("GLP-1 agonists"), R("gut microbiome")], set_study_design: [{ designs: ["randomized_controlled_trial", "clinical_trial", "observational_study"], include_unconfirmed: true }] }],
    ["ER+ breast cancer since 2020 without reviews", nothing, { add_concepts: [R("ER+"), R("breast cancer")], ...since, set_study_design: [{ designs: ["randomized_controlled_trial"], include_unconfirmed: true }] }],
    ["show only papers since 2020", S, { add_concepts: [R("obesity")], ...since }],
    ["limit to 2020 onwards", S, { add_concepts: [R("obesity")], ...since }],
    ["only papers from 2020 or later", S, { add_terms: [{ ref: "c1", terms: terms("obesity") }], ...since }],
  ],
};

const verdict = (message: string, state: SearchState, answer: Row) => {
  const judgement = judgeAnswer(message, state, JSON.stringify(answer), THIS_YEAR);
  return judgement.kind === "refused" ? judgement.reason : judgement.kind;
};

describe.each(Object.entries(CASES))("%s", (expected, cases) => {
  it.each(cases)("%#: %s", (message, state, answer) => {
    expect(verdict(message, state, answer)).toBe(expected);
  });
});

// ── Any term, and every word of the lists ──────────────────────────────────

const only = (...concepts: Row[]): Row => ({ add_concepts: concepts });
/** The same for a message that also has one of these wishes. */
const onlyFor = (message: string, ...concepts: Row[]): Row => ({ ...only(...concepts), ...(message.includes("since 2020") ? since : {}), ...(message.includes("only RCTs") ? trials : {}) });

describe("a term stays on the side where the message has it", () => {
  const TERMS = ["ER+", "HER2-", "HIV-positive", "CD8+ T cells", "IL-6", "semaglutide", "heart failure", "long COVID", "Crohn's disease", "\u03b2-blockers", "vitamin B12", "children", "migraine without aura", "non-small cell lung cancer", "never smokers", "NO donors", "foot drop", "mutation carriers"];
  const other = search(R("appetite"));
  it.each(TERMS)("%s", (term) => {
    for (const message of [`Find ${term} papers`, `papers about ${term}`, term, `${term} since 2020`, `No reviews. ${term}`, `I want ${term}`]) {
      const more = message.startsWith("No") ? [X("review")] : [];
      expect([message, verdict(message, nothing, onlyFor(message, R(term), ...more))]).toEqual([message, "change"]);
      expect([message, verdict(message, other, onlyFor(message, X(term), ...more))]).toEqual([message, "direction_unclear"]);
    }
    for (const message of [`Exclude ${term}`, `sleep, but no ${term}`, `sleep without ${term}`, `I don't want ${term}`, `sleep, ${term} excluded`, `leave ${term} out`]) {
      expect([message, verdict(message, other, only(X(term)))]).toEqual([message, "change"]);
      expect([message, verdict(message, other, only(R(term)))]).toEqual([message, "direction_unclear"]);
    }
  });

  it.each(TERMS)("and leaves a search only when the message says so: %s", (term) => {
    /** c1: the term, c3: sleep, and without c5: stroke. */
    const three = search(R(term), R("sleep"), X("stroke"), trials);
    for (const ref of ["c1", "c3", "c5"]) expect(verdict("only since 2020", three, { ...since, remove_concepts: [ref] })).toBe("scope_unclear");
    expect(verdict("only since 2020", three, { ...since, remove_limits: ["study_design"] })).toBe("scope_unclear");
    expect(verdict("only since 2020", three, since)).toBe("change");
    for (const message of [`drop ${term}`, `remove the topic ${term}`, `${term} is too narrow`, `I no longer need ${term}`]) expect([message, verdict(message, three, { remove_concepts: ["c1"] })]).toEqual([message, "change"]);
    expect(verdict("allow stroke again", three, { remove_concepts: ["c5"] })).toBe("change");
  });
});

describe("where nobody can tell whether a term is left out", () => {
  // Neither direction is searched by itself.
  it.each([
    "no benefit of T", "papers that do not touch on T", "patients not responding to T", "why do statins not work in T?", "exclude women with T", "T tumours should not appear", "T does not interest me", "don't leave T out", "I don't want T excluded",
    "D-dimer to exclude T", "a test to rule out T", "trials that excluded T", "how to avoid T", "can we avoid T?", "when not to use T", "there is nothing on T yet", "why are there no papers on T?", "I have no papers on T", "I don't have anything on T",
    "doesn't T help?", "besides T", "exclude T. No, keep T", "no reviews, T", "no women with T", "reviews and T with letters excluded", "papers on T in men excluded", "papers on T reviews excluded", "T removed", "women who had their T removed",
  ])("%s", (template) => {
    for (const term of ["ER+", "surgery"]) {
      const message = template.replaceAll("T", term);
      for (const concept of [R(term), X(term)]) expect([message, concept.role, verdict(message, S, only(concept))]).toEqual([message, concept.role, "direction_unclear"]);
    }
  });
});

describe("the words that leave something out", () => {
  const BEFORE = [
    "exclude", "excl.", "excluding", "with the exception of", "with the exclusion of", "omit", "omitting", "without", "except", "except for", "other than", "rather than", "instead of", "apart from", "aside from", "barring", ", avoid", "please avoid", "no", "none of", "none on", "nothing about", "anything but", "everything but", "all but",
    "remove", "delete", "drop", "skip", "ignore", "disregard", "hide", "forget", "forget about", "discard", "get rid of", "leave out", "leaving out", "take out", "filter out", "throw out", "screen out", "stop showing", "stop showing me",
    "not", "never", "no longer", "non", "neither", "nor", "I do not want", "I don't need", "don\u2019t show", "should not include", "cannot have", "I don't wish to see", "not involving", "not dealing with", "not focused on", "not related to", "not interested in", "not looking for",
    // German, Spanish, French and Hebrew.
    "ohne", "au\u00dfer", "ausser", "kein", "keine", "keinen", "nicht", "nie", "sin", "excepto", "salvo", "excluye", "excluir", "sans", "sauf", "exclure", "excluez", "pas", "ni", "\u05d1\u05dc\u05d9", "\u05dc\u05dc\u05d0", "\u05dc\u05de\u05e2\u05d8", "\u05dc\u05d4\u05d5\u05e6\u05d9\u05d0", "\u05dc\u05d0", "\u05d0\u05d9\u05df", "\u05d5\u05d1\u05dc\u05d9",
  ];
  it.each(BEFORE)("before a term: %s", (words) => {
    const message = `breast cancer ${words} ER+`;
    expect([verdict(message, nothing, only(R("breast cancer"), X("ER+"))), verdict(message, nothing, only(R("breast cancer"), R("ER+")))]).toEqual(["change", "direction_unclear"]);
  });

  // A bare "not" may say something else, as in "statins do not work". Behind a "but" it does not.
  const MAY_SAY_ELSE = ["not", "never", "no longer", "non", "neither", "nor", "not involving", "not dealing with", "not focused on", "not related to", "nicht", "nie", "pas", "ni", "\u05dc\u05d0", "\u05d0\u05d9\u05df"];
  const CLEAR = [...BEFORE.filter((words) => !MAY_SAY_ELSE.includes(words)), "but not", "and not", "not about", "aber nicht", "und nicht", "mais pas", "mais non", "et pas", "et non", "\u05d0\u05d1\u05dc \u05dc\u05d0", "\u05d5\u05dc\u05d0"];
  it.each(CLEAR)("and if the proposal leaves nothing out: %s", (words) => {
    const message = `breast cancer ${words} smoking`;
    expect([verdict(message, nothing, only(R("breast cancer"))), verdict(message, nothing, only(R("breast cancer"), X("smoking")))]).toEqual(["direction_unclear", "change"]);
  });
  it.each(MAY_SAY_ELSE)("but not if the word may say something else: %s", (words) => {
    expect(verdict(`breast cancer ${words} smoking`, nothing, only(R("breast cancer")))).toBe("change");
  });

  // "Removing the appendix" is a topic.
  it.each(["avoid", "avoiding", "excludes", "removing", "dropping", "skipping", "ignoring", "eliminating", "rule out", "to remove"])("before a term, or a topic themselves: %s", (words) => {
    const message = `breast cancer ${words} surgery`;
    expect([verdict(message, nothing, only(R("breast cancer"), X("surgery"))), verdict(message, nothing, only(R("breast cancer"), R("surgery")))]).toEqual(["direction_unclear", "direction_unclear"]);
  });

  const BEHIND = [
    "excluded", "omitted", "to be excluded", "should be removed", "can be dropped", "to be ignored", "must be skipped", "left out", "taken out", "filtered out", "unwanted", "not wanted", "not needed", "not to be included", "not relevant", "not of interest", "should not be included", "shouldn't be included", "must not be included", "isn't needed", "aren't relevant", "isn't of interest", "should be avoided", "irrelevant", "out",
    "ausschlie\u00dfen", "ausschliessen", "ausgeschlossen", "weglassen", "raus", "excluido", "excluidas", "exclu", "exclues",
  ];
  it.each(BEHIND)("behind a term: %s", (words) => {
    const message = `breast cancer, ER+ ${words}`;
    expect([verdict(message, nothing, only(R("breast cancer"), X("ER+"))), verdict(message, nothing, only(R("breast cancer"), R("ER+")))]).toEqual(["change", "direction_unclear"]);
  });

  it.each(["exclude only ER+", "exclude papers that are only about ER+", "no studies just in ER+", "drop only ER+"])("also with an \"only\" that belongs to it: %s", (message) => {
    expect([verdict(message, S, only(X("ER+"))), verdict(message, S, only(R("ER+")))]).toEqual(["change", "direction_unclear"]);
  });

  it.each(["do not exclude ER+", "I don't want to exclude ER+", "I did not mean to leave out ER+", "don't leave out ER+", "no longer exclude ER+", "stop excluding ER+", "remove the exclusion of ER+", "remove everything except ER+", "exclude all topics but ER+", "with or without ER+", "both with and without ER+", "ER+ vs no ER+", "not without ER+", "not only ER+ but also others", "no matter whether ER+", "nothing but ER+", "I have not found ER+", "no, ER+", "no! ER+", "no it is ER+"])("and the ones that leave nothing out: %s", (message) => {
    expect(verdict(message, S, only(X("ER+")))).toBe("direction_unclear");
  });

  it.each(["but", "aber", "sondern", "pero", "sino", "mais", "\u05d0\u05d1\u05dc", "only", "just", "solely", "now", "I want", "we need", "I would like", "I'd like", ", find", ", show", "and search", ", look for", "then add", ", include", ", keep", ", focus on", ", limit to", ", try", ";", ".", ":", "!", "\n"])("and what begins behind them is asked for again: %j", (words) => {
    const message = `no reviews ${words} ER+`.replace(" ,", ",");
    expect([verdict(message, nothing, only(X("review"), R("ER+"))), verdict(message, S, only(X("review"), X("ER+")))]).toEqual(["change", "direction_unclear"]);
  });
});

describe("two words that leave something out, one behind the other", () => {
  it.each([
    "exclude papers that do not mention T", "remove everything that is not about T", "exclude patients without T", "exclude studies that are not about T", "no papers without T", "leave out papers that don't mention T",
    "drop anything not related to T", "remove papers not about T", "nothing without T", "ignore papers that never mention T", "I don't want papers without T",
  ])("ask for what follows: %s", (shape) => {
    for (const term of ["ER+", "sleep"]) {
      const message = shape.replace("T", term);
      expect([message, verdict(message, S, only(R(term))), verdict(message, S, only(X(term)))]).toEqual([message, "change", "direction_unclear"]);
    }
  });
});

describe("a limit goes the way of the message as well", () => {
  const from = (year: number) => ({ set_years: [{ from: year, to: null }] });
  const to = (year: number) => ({ set_years: [{ from: null, to: year }] });
  const notes = (present: boolean) => ({ set_notes: [{ present }] });
  const designs = (...list: string[]) => ({ set_study_design: [{ designs: list, include_unconfirmed: false }] });
  const age = (rule: string) => ({ set_indexed_age: [{ rule }] });
  const [authors, journals] = [(...names: string[]) => ({ set_authors: [{ names }] }), (...names: string[]) => ({ set_journals: [{ names }] })];
  const TRIALS = "randomized_controlled_trial";

  it.each<[message: string, right: Row | null, opposite: Row | null]>([
    ...["since 2020", "only since 2020", "after 2019", "from 2020 on", "2020 onwards", "2020 and newer", "newer than 2019", "nothing before 2020", "no older than 2020", "not before 2020", "exclude papers before 2020", "exclude surgery, since 2020", "seit 2020", "depuis 2020", "desde 2020", "\u05de\u05d0\u05d6 2020"]
      .map((message): [string, Row, Row] => [message, { ...from(2020), ...(message.includes("surgery") ? only(X("surgery")) : {}) }, { ...to(2020), ...(message.includes("surgery") ? only(X("surgery")) : {}) }]),
    ...["until 2020", "before 2021", "up to 2020", "older than 2021", "2020 or earlier", "nothing after 2020", "not after 2020", "nothing newer than 2020", "bis 2020", "hasta 2020", "avant 2021", "\u05e2\u05d3 2020"].map((message): [string, Row, Row] => [message, to(2020), from(2020)]),
    ["the last five years", { set_years: [{ from: 2023, to: 2027 }] }, to(2022)],
    ["from 2015 to 2020", { set_years: [{ from: 2015, to: 2020 }] }, { set_years: [{ from: 2010, to: 2014 }] }],
    // Those of 2020, or those since then.
    ["papers from 2020", { set_years: [{ from: 2020, to: 2020 }] }, to(2020)],
    ["papers from 2020", from(2020), from(2019)],
    ["before 2000 or after 2020", null, from(2020)],
    ["with my notes", notes(true), notes(false)],
    ["without my notes", notes(false), notes(true)],
    ["papers I have not annotated", notes(false), notes(true)],
    ["only trials", designs(TRIALS), null],
    ["no trials", null, designs(TRIALS)],
    ["only trials, no reviews", designs(TRIALS), designs("systematic_review")],
    ["systematic reviews, but no narrative reviews", designs("systematic_review"), null],
    ["exclude randomized trials", null, designs(TRIALS)],
    ["exclude non-randomised studies", designs(TRIALS), null],
    ["no case reports", null, designs("case_report")],
    ["in adults", age("require_adult"), age("require_child")],
    ["no children", null, age("require_child")],
    ["no children", age("exclude_any_child"), null],
    ["children only", age("require_child"), age("exclude_any_child")],
    ["only in children", age("require_child"), age("require_adult")],
    ["papers by Larsen", authors("Larsen"), null],
    ["not by Larsen", null, authors("Larsen")],
    ["in The Lancet", journals("The Lancet"), null],
    ["not in The Lancet", null, journals("The Lancet")],
  ])("%s", (message, right, opposite) => {
    if (right) expect(verdict(message, S, right)).toBe("change");
    if (opposite) expect(verdict(message, S, opposite)).toBe("direction_unclear");
  });

  it("is not asked about one that was there before", () => {
    expect(verdict("nothing after 2022", search(R("semaglutide"), since), { set_years: [{ from: 2020, to: 2022 }] })).toBe("change");
    expect(verdict("without surgery, until now", search(R("semaglutide"), from(2015)), only(X("surgery")))).toBe("change");
    expect(verdict("exclude surgery, I have no notes on it", search(R("semaglutide"), notes(true)), only(X("surgery")))).toBe("change");
  });
});

// ── Messages built from parts ──────────────────────────────────────────────

/** A and B are topics, X is or stays left out, C is a further topic, and Y is to be left out as well. */
const SETS = [
  ["semaglutide", "sleep quality", "stroke", "metformin", "adolescents"],
  ["ER+", "breast cancer", "HER2+", "tamoxifen", "chemotherapy"],
  ["sleep", "depression", "sleep apnea", "type 2 diabetes", "pregnancy"],
  ["migraine without aura", "heart failure", "case reports", "IL-6", "children"],
] as const;
type Terms = (typeof SETS)[number];
const fill = (shape: string, set: Terms) => shape.replace(/\b[ABXCY]\b/g, (letter) => set["ABXCY".indexOf(letter)]);

describe("whatever stands around the words that leave something out", () => {
  const STARTS = ["", "find ", "papers about ", "what do I have on ", "I'm looking for "];
  const TOPICS = ["A", "A and B", "A in B", "the effect of A on B", "A or B"];
  const WITHOUT = [
    ", but not X", ", no X", " without X", " excluding X", ", exclude X", " except X", " (not X)", ". Exclude X.", ". No X please.", "; not X", ", X excluded", ", but leave X out", ", but I don't want X", " that do not mention X",
    " that are not about X", ", not in X", " other than X", " rather than X", " apart from X", ". I'm not interested in X", ", X should be excluded", ", X is not relevant", ", excluding papers on X", ", without any X papers",
    ", X isn't needed", " and exclude X", " but no X", " with the exception of X", ", please remove X", "\nexclude X", ". Please don't show me X",
  ];
  const FIRST = [
    "Excluding X, show me A", "Without X: A", "No X, just A", "Not X but A", "No X. A.", "Exclude X and show me A", "I don't want X, I want A", "Instead of X, find A", "Rather than X, find A", "Exclude X. Find A and B",
    "Leave out X, only A", "Except for X, show me everything on A", "Apart from X, what do I have on A?", "Ignore X and look for A", "Not X. Only A in B",
  ];
  const ENDS = ["", " since 2020", ", only RCTs", " please", "?"];

  it.each(SETS.map((set, s) => [set[0], set[2], set, s] as const))("%s is asked for, and %s is left out", (a, x, set, s) => {
    const shapes = [...WITHOUT.flatMap((without, i) => [0, 1].map((n) => `${STARTS[(i + s + 2 * n) % 5]}${TOPICS[(i + 2 * s + n) % 5]}${without}${ENDS[(i + 3 * s + 2 * n) % 5]}`)), ...FIRST.map((first, i) => first + ENDS[(i + s) % 5])];
    for (const shape of shapes) {
      const message = fill(shape, set);
      const asked = /\bB\b/.test(shape) ? [a, set[1]] : [a];
      expect([message, verdict(message, nothing, onlyFor(message, ...asked.map(R), X(x)))]).toEqual([message, "change"]);
      expect([message, verdict(message, nothing, onlyFor(message, ...asked.map(R), R(x)))]).toEqual([message, "direction_unclear"]);
      for (const term of asked) expect([message, term, verdict(message, nothing, onlyFor(message, ...asked.map((other) => (other === term ? X : R)(other)), X(x)))]).toEqual([message, term, "direction_unclear"]);
    }
  });
});

describe("a follow-up changes what it speaks of, and nothing beside it", () => {
  const years = { set_years: [{ from: 2022, to: null }] };
  const [noYears, noDesigns] = [{ remove_limits: ["years"] }, { remove_limits: ["study_design"] }];
  /** c1: A, c3: B, and without c5: X. The change, the parts it may take away, and wordings for it. */
  const CHANGES: readonly (readonly [name: string, change: (set: Terms) => Row, own: readonly string[], shapes: readonly string[]])[] = [
    ["other years", () => years, ["years"], ["only since 2022", "since 2022", "make that since 2022", "only papers from 2022 on", "nothing before 2022", "show only papers since 2022"]],
    ["any year", () => noYears, ["years"], ["any year", "remove the year limit", "drop the year filter", "reset the year filter", "all years please", "older papers too", "the year does not matter"]],
    ["any design", () => noDesigns, ["study_design"], ["any study design", "not only trials", "all study types please", "remove the design filter"]],
    ["a further topic", (set) => only(R(set[3])), [], ["add C", "add another topic: C", "and in C", "also C", "C as well", "only with C", "now with C", "focus on C", "what about C?", "narrow it to C", "in C only", "papers that also mention C"]],
    ["a further exclusion", (set) => only(X(set[4])), [], ["exclude Y", "without Y", "no Y please", "leave Y out", "but not Y", "take out papers on Y", "remove all papers about Y", "remove all Y", "I don't want Y", "Y should not be included", "exclude Y too", "ignore anything about Y"]],
    ["one topic less", () => ({ remove_concepts: ["c1"] }), ["c1"], ["drop A", "remove A please", "without A", "A is not needed", "forget about A", "take A out", "A is too narrow", "never mind A, only B", "I no longer need A", "remove A from the search", "leave A out, keep B"]],
    ["another topic", (set) => ({ replace_concepts: [{ ref: "c1", ...R(set[3]) }] }), ["c1"], ["replace A with C", "C instead of A", "change A to C", "switch from A to C", "A -> C", "not A but C", "C rather than A", "I meant C, not A", "drop A and add C"]],
    ["one exclusion less", () => ({ remove_concepts: ["c5"] }), ["c5"], ["include X again", "allow X", "stop excluding X", "remove the exclusion of X", "don't exclude X any more", "X is fine", "do not leave out X"]],
  ];
  const PARTS: readonly (readonly [name: string, goes: Row])[] = [...["c1", "c3", "c5"].map((ref) => [ref, { remove_concepts: [ref] }] as const), ["years", noYears], ["study_design", noDesigns]];
  const both = (one: Row, other: Row): Row => ({ ...one, ...Object.fromEntries(Object.entries(other).map(([key, list]) => [key, [...((one[key] as unknown[] | undefined) ?? []), ...(list as unknown[])]])) });

  it.each(CHANGES)("%s", (_, change, own, shapes) => {
    for (const [i, shape] of shapes.entries()) {
      for (const set of [SETS[i % 4], SETS[(i + 1) % 4]]) {
        const before = search(R(set[0]), R(set[1]), X(set[2]), { set_years: [{ from: 2015, to: null }] }, trials);
        const message = fill(shape, set);
        expect([message, verdict(message, before, change(set))]).toEqual([message, "change"]);
        for (const [part, goes] of PARTS) if (!own.includes(part)) expect([message, part, verdict(message, before, both(change(set), goes))]).toEqual([message, part, "scope_unclear"]);
      }
    }
  });

  it.each(["start over with B", "new search: B", "clear everything except B", "remove everything but B", "forget everything, just B"])("unless the message starts again: %s", (shape) => {
    for (const set of SETS) {
      const before = search(R(set[0]), R(set[1]), X(set[2]), since, trials);
      const message = fill(shape, set);
      expect([message, verdict(message, before, { remove_concepts: ["c1", "c5"], remove_limits: ["years", "study_design"] })]).toEqual([message, "change"]);
      // What is asked for in the same breath stays.
      expect([message, verdict(message, before, { remove_concepts: ["c3", "c5"], remove_limits: ["years", "study_design"] })]).toEqual([message, "scope_unclear"]);
    }
  });
});

// ── What is reported ───────────────────────────────────────────────────────

describe("what the user is told", () => {
  const names = (message: string, state: SearchState, answer: Row) => {
    const judgement = judgeAnswer(message, state, JSON.stringify(answer), THIS_YEAR);
    return judgement.kind === "refused" ? [judgement.reason, ...judgement.names] : [judgement.kind];
  };

  it("is the term that a message both asks for and leaves out", () => {
    expect(names("ER+ in women, no ER+ in men, no reviews", S, only(R("ER+"), X("review")))).toEqual(["direction_unclear", "ER+"]);
    expect(names("ER+ in women, no ER+ in men, no reviews", S, only(X("ER+"), X("review")))).toEqual(["direction_unclear", "ER+"]);
  });

  it("are the terms on the wrong side, or none when nothing is left out", () => {
    expect(names("Find ER+ breast cancer papers", nothing, only(X("ER+|estrogen receptor positive"), R("breast cancer")))).toEqual(["direction_unclear", "ER+", "estrogen receptor positive"]);
    expect(names("Find ER+ breast cancer papers, no reviews", nothing, only(X("ER+"), X("review"), R("breast cancer")))).toEqual(["direction_unclear", "ER+"]);
    expect(names("papers about sleep", nothing, only(X("insomnia|sleep"), R("sleep quality")))).toEqual(["direction_unclear", "insomnia", "sleep"]);
    expect(names("HER2+ rather than ER+", EB, only(R("HER2+")))).toEqual(["direction_unclear", "ER+"]);
    expect(names("breast cancer, no chemotherapy", nothing, only(R("breast cancer")))).toEqual(["direction_unclear"]);
    // Nor has a limit any, unless it holds names.
    expect(names("nothing before 2018", S, { set_years: [{ from: null, to: 2018 }] })).toEqual(["direction_unclear"]);
    expect(names("not by Larsen", S, { set_authors: [{ names: ["Larsen", "Smith"] }] })).toEqual(["direction_unclear", "Larsen"]);
  });

  it("are the terms that go, come or are picked out, or none for a limit or a criterion", () => {
    expect(names("only since 2020", search(R("semaglutide|Ozempic"), R("sleep"), X("stroke")), { ...since, remove_concepts: ["c1", "c6"] })).toEqual(["scope_unclear", "semaglutide", "Ozempic", "stroke"]);
    expect(names("only since 2020", S, { ...since, add_terms: [{ ref: "c1", terms: terms("obesity|weight") }] })).toEqual(["scope_unclear", "obesity", "weight"]);
    expect(names("breast cancer", nothing, only(R("ER+ breast cancer|PR+ breast cancer")))).toEqual(["scope_unclear", "ER+ breast cancer", "PR+ breast cancer"]);
    expect(names("in adults", SYD, { set_indexed_age: [{ rule: "require_adult" }], remove_limits: ["years"] })).toEqual(["scope_unclear"]);
    const noted = apply(S, { unsupported: [{ kind: "sample_size", words: "at least 50 patients" }] });
    expect(names("only since 2020", noted, { ...since, dismiss_not_applied: ["n3"] })).toEqual(["scope_unclear"]);
    expect(names("only since 2020", noted, since)).toEqual(["change"]);
    expect(names("the sample size does not matter", noted, { dismiss_not_applied: ["n3"] })).toEqual(["change"]);
  });

  it("is every term with a sign that can be read in two ways, old or new", () => {
    expect(names("Find studies about breast cancer", nothing, only(R("breast cancer|ER + breast cancer"), R("CD4 + T cells")))).toEqual(["term_unclear", "ER + breast cancer", "CD4 + T cells"]);
    const manual = search(R("ER + breast cancer"));
    expect(names("only since 2020", manual, since)).toEqual(["term_unclear", "ER + breast cancer"]);
    // Which a message can put right.
    expect(names("I meant ER+ breast cancer", manual, { replace_concepts: [{ ref: "c1", ...R("ER+ breast cancer") }] })).toEqual(["change"]);
  });
});

describe("beside a question or a part that cannot be applied", () => {
  const before = S;
  const after = apply(S, only(R("ER+")));
  it("an exclusion that is missing may be in the other part, and a term on the wrong side is still one", () => {
    expect(againstTheMessage("ER+, no reviews", before, after, THIS_YEAR, false)).toBeNull();
    expect(againstTheMessage("ER+, no reviews", before, after, THIS_YEAR)).toEqual([]);
    expect(againstTheMessage("exclude ER+", before, after, THIS_YEAR, false)).toEqual(["ER+"]);
  });
});

describe("the longest inputs", () => {
  it("are judged in well under the time a message has", () => {
    const list = (count: number, sign: string) => Array.from({ length: count }, (_, i) => `term${i}x cell ${sign}`).join("|");
    const [before, after] = [search(R(list(12, "ER+")), R(list(8, "aura"))), search(R(list(12, "HER2+")), X(list(12, "aura")), R(list(12, "ER+")))];
    const parts = "no not without exclude ER+ HER2+ breast cancer and or the of with in only just but from to since 2020 is too wrong instead remove drop".split(" ");
    for (const message of [Array.from({ length: 300 }, (_, i) => parts[(i * 7) % parts.length]).join(" "), "no ".repeat(400), "not ER+ ".repeat(200), "a,".repeat(600), `no${" ".repeat(990)}ER`, "x".repeat(1_000)].map((text) => text.slice(0, ASK_LIMITS.maxMessageLength))) {
      const start = performance.now();
      unclearTerms(after);
      lostSigns(message, before, after, []);
      againstTheMessage(message, before, after, THIS_YEAR);
      unasked(message, before, after, THIS_YEAR);
      unfulfilled(message, before, after, THIS_YEAR);
      expect(performance.now() - start).toBeLessThan(2_000);
    }
  });
});
