// @vitest-environment node
import { describe, expect, it } from "vitest";
import { applySearchEdit, createSearch, type SearchState } from "../../_shared/librarySearch/state.ts";
import { lostSigns, signedNames, slowNamesIn, slowNamesInMessage, unclearSigns, type SignedName } from "../signs.ts";
import { words, type Row } from "./support.ts";

const written = (names: readonly SignedName[] = []) => names.map(({ name, sign }) => name + sign).join(" ");
const asked = (message: string) => written(unclearSigns(message)?.signs);
const readings = (message: string) => Object.fromEntries((unclearSigns(message)?.readings ?? []).map((reading) => [reading.meaning, reading.message]));

const need = (...texts: string[]): Row => ({ op: "add_concept", concept: { role: "require", alternatives: words(...texts) } });
const leaveOut = (...texts: string[]): Row => ({ op: "add_concept", concept: { role: "exclude", alternatives: words(...texts) } });
const years: Row = { op: "add_limit", limit: { kind: "years", from: 2020, to: null } };
function edited(state: SearchState, operations: readonly Row[]): SearchState {
  const outcome = applySearchEdit(state, { version: 1, base_revision: state.revision, operations, unsupported: [], questions: [] });
  if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
  return outcome.state;
}
const empty = createSearch();

/** Every form of a sign the module knows, with the one on a keyboard first. */
const DASHES = "-\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u207b\u208b\u02d7\u058a\u05be\u1400\u1806\u2053\u2e17\u2e1a\u2e3a\u2e3b\u2e40\u2e5d\u3030\u30a0\ufe31\ufe32\ufe58\ufe63\uff0d";
const PLUSES = "+\u207a\u208a\uff0b\ufe62\u02d6";
const BLANKS = "\t \u00a0\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000";
const FORMS = [...Array.from(DASHES, (form) => ["-", form]), ...Array.from(PLUSES, (form) => ["+", form])].map(([sign, form]) => [`U+${form.codePointAt(0)?.toString(16).padStart(4, "0")}`, sign, form] as const);

describe("a sign with a blank before it", () => {
  it.each([
    // message, signs, read as punctuation, read as a sign
    ["ER + breast cancer", "ER+", "ER and breast cancer", "ER+ breast cancer"],
    ["ER - breast cancer", "ER-", "ER, breast cancer", "ER- breast cancer"],
    ["ER +breast cancer", "ER+", "ER and breast cancer", "ER+ breast cancer"],
    ["ER  + tumours", "ER+", "ER and tumours", "ER+ tumours"],
    ["exclude HER2 + tumours", "HER2+", "exclude HER2 and tumours", "exclude HER2+ tumours"],
    ["and leave out HER2 - ones", "HER2-", "and leave out HER2, ones", "and leave out HER2- ones"],
    ["Find ER + PR + HER2 - tumours", "ER+ PR+ HER2-", "Find ER and PR and HER2, tumours", "Find ER+ PR+ HER2- tumours"],
    ["ER -, PR - and HER2 -.", "ER- PR- HER2-", "ER, PR and HER2.", "ER-, PR- and HER2-."],
    ["CD4+ and CD8 + T cells", "CD8+", "CD4+ and CD8 and T cells", "CD4+ and CD8+ T cells"],
    ["ER+ or HER2 -", "HER2-", "ER+ or HER2", "ER+ or HER2-"],
    ["(ER) + tumours", "ER+", "(ER) and tumours", "(ER)+ tumours"],
    ["er - tumours", "er-", "er, tumours", "er- tumours"],
    ["ApoE - mice", "ApoE-", "ApoE, mice", "ApoE- mice"],
    ["Sirt1 - mice", "Sirt1-", "Sirt1, mice", "Sirt1- mice"],
    ["\u03b1 - chains", "\u03b1-", "\u03b1, chains", "\u03b1- chains"],
    ["vitamin D + calcium", "D+", "vitamin D and calcium", "vitamin D+ calcium"],
    ["TNF-\u03b1 + IL-6", "TNF-\u03b1+", "TNF-\u03b1 and IL-6", "TNF-\u03b1+ IL-6"],
    // Right behind another sign, and before a slash or the end of a line.
    ["ER+PR + tumours", "PR+", "ER+PR and tumours", "ER+PR+ tumours"],
    ["CD4+CD25 + T cells", "CD25+", "CD4+CD25 and T cells", "CD4+CD25+ T cells"],
    ["ER +/PR + tumours", "ER+ PR+", "ER/PR and tumours", "ER+/PR+ tumours"],
    ["ER +\nPR -\nHER2 -\nbreast cancer", "ER+ PR- HER2-", "ER\nPR\nHER2\nbreast cancer", "ER+\nPR-\nHER2-\nbreast cancer"],
    ["ER +\r\nbreast cancer", "ER+", "ER\nbreast cancer", "ER+\nbreast cancer"],
    ["ER +\u2028PR +\u2029breast cancer", "ER+ PR+", "ER\nPR\nbreast cancer", "ER+\nPR+\nbreast cancer"],
    // The words "and" and "or" stand there already.
    ["ER + AND PR", "ER+", "ER AND PR", "ER+ AND PR"],
    ["ER + or PR", "ER+", "ER or PR", "ER+ or PR"],
    // A number before a name is no dose, and "IV" behind a name no range.
    ["HER2 ER + tumours", "ER+", "HER2 ER and tumours", "HER2 ER+ tumours"],
    ["3 pills + placebo", "pills+", "3 pills and placebo", "3 pills+ placebo"],
    ["ER + IV treatment", "ER+", "ER and IV treatment", "ER+ IV treatment"],
    ["HIV + and HCV + patients", "HIV+ HCV+", "HIV and HCV and patients", "HIV+ and HCV+ patients"],
    ["ER - or PR - tumours", "ER- PR-", "ER or PR, tumours", "ER- or PR- tumours"],
    // Without a "by", a name with one capital may be more than an author.
    ["Rh D - women", "D-", "Rh D, women", "Rh D- women"],
    ["Hepatitis B + patients", "B+", "Hepatitis B and patients", "Hepatitis B+ patients"],
    ["infection by Hepatitis B + strains", "B+", "infection by Hepatitis B and strains", "infection by Hepatitis B+ strains"],
    ["Smith A - since 2020", "A-", "Smith A, since 2020", "Smith A- since 2020"],
    // A plus with no blank behind it: a slip, or what is left of a raised plus.
    ["CD8+T cells in melanoma", "CD8+", "CD8 and T cells in melanoma", "CD8+ T cells in melanoma"],
    ["HER2+breast cancer", "HER2+", "HER2 and breast cancer", "HER2+ breast cancer"],
    ["ER+breast cancer or ER + ones", "ER+ ER+", "ER and breast cancer or ER and ones", "ER+ breast cancer or ER+ ones"],
    ["5-FU+leucovorin", "5-FU+", "5-FU and leucovorin", "5-FU+ leucovorin"],
    ["HIV+and HIV- women", "HIV+", "HIV and HIV- women", "HIV+ and HIV- women"],
    ["NYHA II - class IV", "II-", "NYHA II, class IV", "NYHA II- class IV"],
  ])("asks what is meant by %s", (message, signs, punctuation, sign) => {
    expect(asked(message)).toBe(signs);
    expect(readings(message)).toEqual({ punctuation, sign });
  });

  it("asks about a plus behind any word, because it can mean 'and', but not about a dash there", () => {
    expect(readings("semaglutide + exercise")).toEqual({ punctuation: "semaglutide and exercise", sign: "semaglutide+ exercise" });
    expect(unclearSigns("semaglutide - exercise")).toBeNull();
    expect(unclearSigns("semaglutide + exercise")?.readings.map(({ meaning }) => meaning)).toEqual(["punctuation", "sign"]);
  });

  it.each(FORMS)("knows %s as a form of %s", (_, sign, form) => {
    expect(readings(`ER ${form} tumours`)).toMatchObject({ sign: `ER${sign} tumours` });
    expect(written(signedNames(`ER${form} tumours`))).toBe(`ER${sign}`);
  });

  it("knows every kind of blank", () => {
    expect(Array.from(BLANKS).filter((blank) => asked(`ER${blank}+ tumours`) !== "ER+")).toEqual([]);
  });

  it("offers an author's initial no sign, but a name beside it", () => {
    expect(readings("papers by Smith A -")).toEqual({ punctuation: "papers by Smith A" });
    expect(readings("author: O'Neil B - since 2020")).toEqual({ punctuation: "author: O'Neil B, since 2020" });
    expect(readings("authors Larsen I, Smith A - since 2020")).toEqual({ punctuation: "authors Larsen I, Smith A, since 2020" });
    expect(readings("by Smith A - and ER + tumours")).toEqual({ punctuation: "by Smith A and ER and tumours", sign: "by Smith A- and ER+ tumours" });
  });

  it.each([
    ["an attached sign", ["ER+ breast cancer", "ER- breast cancer", "ER\u2212 breast cancer", "exclude HER2+ tumours", "ER (+) tumours", "HER2(-) disease"]],
    ["no sign", ["ER breast cancer", "GLP-1 receptor agonists", "HER2-low tumours"]],
    ["an ordinary word before a dash", ["diet - obesity", "Semaglutide - appetite"]],
    ["a sign in words", ["positive", "negative", "pos", "neg", "ve"].flatMap((word) => [`ER - ${word} tumours`, `ER -${word} tumours`]).concat("HIV+ve women", "ER - Negative tumours")],
    ["a hyphenated word", ["follow-up", "double-blind trials", "pre- and postoperative care", "short- and long-term outcomes"]],
    ["a range", ["NYHA II - IV heart failure", "stage II \u2013 III", "class I -III", "2 - 5 mg", "aged 18 - 65", "2020 - 2024", "5 mg - 10 mg", "50 Gy - 60 Gy", "200 IU - 400 IU", "30 kg/m2 - 35 kg/m2"]],
    ["a list", ["semaglutide\n- appetite\n- hunger", "HER2\n- appetite", "ER\n+ breast cancer"]],
    ["a dose", ["5 mg + 10 mg", "5 mL + 10 mL semaglutide", "5 \u00b5g + 10 \u00b5g", "5 \u03bcg + 10 \u03bcg", "500 kcal + 200 kcal", "5 mg + metformin", "10 mmol + insulin"]],
    ["a number", ["2 + 3 tablets", "HbA1c > 7%", "HbA1c -0.5%", "weight change of -5 kg", "65+ years"]],
    ["a plural", ["RCTs - only since 2020", "SSRIs - in adults"]],
    ["a plus between two names", ["TDF+FTC", "IL-2+IL-12 therapy", "Na+/K+-ATPase", "Ph+ALL"]],
    ["a plus between two words", ["semaglutide+exercise", "diet+B vitamins"]],
    ["a charge", ["Ca2+signalling", "K+channels"]],
    ["plus-minus", ["ER +/- PR", "ER +/ - PR", "10 +/- 2 mg", "trastuzumab +/- pertuzumab"]],
    ["another script", ["\u05e1\u05e8\u05d8\u05df \u05e9\u05d3 - \u05e8\u05e7 \u05de\u05d7\u05e7\u05e8\u05d9\u05dd", "\u05e1\u05e8\u05d8\u05df + \u05e9\u05d3"]],
  ])("does not ask about %s", (_, messages) => {
    expect(messages.filter((message) => unclearSigns(message) !== null)).toEqual([]);
  });

  it("puts three names together that are often written with a blank", () => {
    expect(readings("HER 2 + breast cancer")).toEqual({ punctuation: "HER2 and breast cancer", sign: "HER2+ breast cancer" });
    expect(["HER", "CD", "PD-L", "PDL", "IL", "Her"].map((name) => asked(`${name} 1 + cancer`))).toEqual(["HER1+", "CD1+", "PD-L1+", "PDL1+", "", ""]);
    for (const [word, sign] of [["+", "+"], [" (-)", "-"], [" positive", "+"], [" negative", "-"], [" pos", "+"], [" neg", "-"]]) {
      expect([word, written(lostSigns(`HER 2${word} cancer`, empty, edited(empty, [need("HER2"), need("cancer")]), []))]).toEqual([word, `HER2${sign}`]);
    }
  });

  it("does not take a short ordinary word for a name", () => {
    const small =
      "a an the and or nor but not no of in on at to by for as is are was be has had did do per via vs all any its our his her who how why now yet so if than then " +
      "am go up out off own too new old age men one two six ten few use can may due low non pre mid sub pro re un bi tri de ex co";
    expect(small.split(" ").filter((word) => unclearSigns(`papers ${word} - women`) !== null)).toEqual([]);
    expect(small.split(" ").filter((word) => word !== "a" && unclearSigns(`${word[0].toUpperCase()}${word.slice(1)} - women`) !== null)).toEqual([]);
  });
});

describe("a hyphen in a list", () => {
  it.each([
    // message, signs, read as waiting for the next word, read as a minus
    ["ER- and HER2-positive breast cancer", "ER-", "ER-positive and HER2-positive breast cancer", "ER-negative and HER2-positive breast cancer"],
    ["ER-, PR- and HER2-positive disease", "ER- PR-", "ER-positive, PR-positive and HER2-positive disease", "ER-negative, PR-negative and HER2-positive disease"],
    ["ER-/HER2-positive disease", "ER-", "ER-positive/HER2-positive disease", "ER-negative/HER2-positive disease"],
    ["ER- and (HER2-positive) disease", "ER-", "ER-positive and (HER2-positive) disease", "ER-negative and (HER2-positive) disease"],
    ["er- and her2-positive disease", "er-", "er-positive and her2-positive disease", "er-negative and her2-positive disease"],
    ["HER2- and node-positive cancer", "HER2-", "HER2-positive and node-positive cancer", "HER2-negative and node-positive cancer"],
    ["ER- and HER2-low cancer", "ER-", "ER-low and HER2-low cancer", "ER-negative and HER2-low cancer"],
    ["HIV- and treatment-naive adults", "HIV-", "HIV-naive and treatment-naive adults", "HIV-negative and treatment-naive adults"],
    ["CD4- and CD8-expressing T cells", "CD4-", "CD4-expressing and CD8-expressing T cells", "CD4-negative and CD8-expressing T cells"],
    ["HER2- and PIK3CA-mutated cancer", "HER2-", "HER2-mutated and PIK3CA-mutated cancer", "HER2-negative and PIK3CA-mutated cancer"],
    ["HIV- und HCV-positive Patienten", "HIV-", "HIV-positive und HCV-positive Patienten", "HIV-negative und HCV-positive Patienten"],
    ["HIV- and EGFR exon-positive cancer, HER2- and ER-positive cancer", "HER2-", "HIV- and EGFR exon-positive cancer, HER2-positive and ER-positive cancer", "HIV- and EGFR exon-positive cancer, HER2-negative and ER-positive cancer"],
    ["ER- and HER2-Positive cancer", "ER-", "ER-Positive and HER2-Positive cancer", "ER-negative and HER2-Positive cancer"],
    ["HIV- und HCV-positiver Patient", "HIV-", "HIV-positiver und HCV-positiver Patient", "HIV-negativer und HCV-positiver Patient"],
    ["EBV- and T-cell lymphoma", "EBV-", "EBV-cell and T-cell lymphoma", "EBV-negative and T-cell lymphoma"],
    ["p53- and CD8-low tumours", "p53-", "p53-low and CD8-low tumours", "p53-negative and CD8-low tumours"],
    // Beside a sign with a blank, and where a minus in its place would be such a hyphen again.
    ["MRI - and ultrasound guided biopsy", "MRI-", "MRI and ultrasound guided biopsy", "MRI-negative and ultrasound guided biopsy"],
    ["glioma + HIV- or HCV-positive men", "glioma+ HIV-", "glioma and HIV-positive or HCV-positive men", "glioma+ HIV-negative or HCV-positive men"],
    ["HIV - and HCV-positive men", "HIV-", "HIV and HCV-positive men", "HIV-negative and HCV-positive men"],
    ["HIV - and HCV-associated disease", "HIV-", "HIV and HCV-associated disease", "HIV-negative and HCV-associated disease"],
    ["HIV -, HCV- and EBV-positive men", "HIV- HCV-", "HIV, HCV-positive and EBV-positive men", "HIV-negative, HCV-negative and EBV-positive men"],
    ["HER2 +, ER- or PR-low cancer", "HER2+ ER-", "HER2, ER-low or PR-low cancer", "HER2+, ER-negative or PR-low cancer"],
  ])("is asked about where it may be a minus: %s", (message, signs, punctuation, sign) => {
    expect(asked(message)).toBe(signs);
    expect(readings(message)).toEqual({ punctuation, sign });
  });

  it.each(["/", " / ", "/ ", " /", " and ", ", and ", " or ", " and/or ", " vs ", " vs. ", " versus ", " to ", " und ", " oder ", " sowie ", " bzw ", " bzw. "])("is asked about behind \"%s\"", (link) => {
    expect(readings(`ER-${link}PR-positive cancer`)).toEqual({ punctuation: `ER-positive${link}PR-positive cancer`, sign: `ER-negative${link}PR-positive cancer` });
  });

  it("leads to no second question", () => {
    const names = ["ER", "HIV", "HER2", "PD-L1", "node"];
    const messages = names.flatMap((name) => ["-", " -", " +"].flatMap((sign) => ["", ", PR-", ", PR -", " + PR-"].flatMap((more) => [" and ", "/", " oder "].flatMap((link) => ["CD8-positive", "CD8-low", "EBV-associated", "EBV"].map((last) => `${name}${sign}${more}${link}${last} cancer`)))));
    const again = messages.flatMap((message) => (unclearSigns(message)?.readings ?? []).filter((reading) => unclearSigns(reading.message) !== null));
    expect(again).toEqual([]);
    expect(messages.filter((message) => unclearSigns(message) !== null).length).toBeGreaterThan(300);
  });

  const lost = (message: string, ...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms), need("cancer")]), []));
  it.each<[where: string, message: string, others: string[]]>([
    ["before another sign", "ER- and PR- cancer", ["PR-"]],
    ["before another sign", "ER- or HER2+ cancer", ["HER2+"]],
    ["before a word for one", "ER- and PR-negative cancer", ["PR-negative"]],
    ["before a word for one", "ER- and PR-ve cancer", ["PR-negative"]],
    ["before a word for one", "ER- and PR-Ve cancer", ["PR-negative"]],
    ["before a word for one", "ER- and uninfected cancer", []],
    ["before a word for one", "ER- and wild-type cancer", []],
    ["before a word for one", "ER- and HCV-non-infected cancer", ["HCV-uninfected"]],
    ["behind another sign", "HR+/ER- and PIK3CA-mutated cancer", ["HR+"]],
    ["behind another sign", "HR(+), ER- and PIK3CA-mutated cancer", ["HR+"]],
    ["behind another sign", "PR- ER- and HER2-positive cancer", ["PR-", "HER2-positive"]],
    ["before a word without a hyphen", "ER- and hormonal cancer", []],
    ["before a word without a hyphen", "ER- and PR positive cancer", ["PR-positive"]],
    ["behind a comma alone", "ER-, HER2-positive cancer", ["HER2-positive"]],
    ["before the same name", "ER- and ER-low cancer", []],
  ])("is a minus %s: %s", (_, message, others) => {
    const without = (...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms), ...others.map((term) => need(term)), need("cancer")]), []));
    expect(unclearSigns(message)).toBeNull();
    expect([without("ER-", "ER-negative"), without("ER-positive"), without("estrogen")]).toEqual(["", "ER-", "ER-"]);
  });
  it("is a minus behind a name with a number before an ordinary word", () => {
    expect([unclearSigns("HER2- and early-stage cancer"), lost("HER2- and early-stage cancer", "HER2-"), lost("HER2- and early-stage cancer", "HER2")]).toEqual([null, "", "HER2-"]);
  });

  it.each([
    "guided", "based", "targeted", "targeting", "directed", "specific", "induced", "mediated", "dependent", "driven", "derived", "associated", "related", "inhibitor", "inhibitors", "inhibition", "Guided",
    "blockade", "blocker", "blockers", "agonist", "agonists", "antagonist", "antagonists", "antibody", "antibodies", "receptor", "receptors", "therapy", "therapies",
  ])("waits before \"%s\"", (ending) => {
    for (const message of [`PD-1- and PD-L1-${ending} cancer`, `PD-1-, CTLA-4- and PD-L1-${ending} cancer`, `PD-1- or laser ${ending} cancer`]) {
      expect([message, unclearSigns(message), lost(message, "PD-1"), lost(message, "PD-1-negative")]).toEqual([message, null, "", "PD-1-"]);
    }
  });
  it.each(["MS- und Parkinsonpatienten", "MS- oder MRT-Befunde", "MS- sowie Asthmapatienten", "MS- bzw. Parkinsonpatienten"])("waits in German: %s", (message) => {
    expect([unclearSigns(message), lost(message, "MS", "multiple sclerosis"), lost(message, "MS-negative")]).toEqual([null, "", "MS-"]);
  });
  it("is not asked about behind a word that may be no name, or a number", () => {
    const messages = ["6- and HER2-positive", "B- and HER2-positive", "Night- and HER2-low", "Smear- and culture-positive", "er- and her2-low", "obesity- and HER2-positive"].map((words) => `${words} disease`);
    expect(messages.filter((message) => unclearSigns(message) !== null)).toEqual([]);
  });
  it.each(["T- and B-cell receptors", "pre- and postoperative care", "short- and long-term outcomes", "day- and night-time sleep", "6- and 12-month outcomes", "low- and middle-income countries", "leg- and arm pain"])("says nothing of a name in: %s", (message) => {
    expect([unclearSigns(message), signedNames(message)]).toEqual([null, []]);
  });
});

describe("a name in two ways of writing", () => {
  const lost = (message: string, ...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms)]), []));
  it.each<[message: string, kept: string[], plain: string, lost: string]>([
    ["HLA B27 positive patients", ["HLA-B27-positive", "HLA-B27+"], "HLA-B27", "B27+"],
    ["HLA-B27-positive patients", ["HLA B27 positive", "HLA B27-positive"], "HLA B27", "HLA-B27+"],
    ["PD L1 positive cancer", ["PD-L1-positive", "PD-L1+"], "PD-L1", "L1+"],
    ["isolated anti HBc positive donors", ["anti-HBc-positive"], "anti-HBc", "HBc+"],
    ["anti CCP+ arthralgia", ["anti-CCP+", "anti-CCP-positive"], "anti-CCP", "CCP+"],
    ["Hepatitis-B-positive mothers", ["hepatitis B-positive"], "hepatitis B", "Hepatitis-B+"],
    ["COVID positive women", ["COVID-19-positive"], "COVID-19", "COVID+"],
    ["COVID-19+ women", ["COVID-19+", "COVID-positive"], "COVID", "COVID-19+"],
    ["HER2 neu positive cancer", ["HER2-positive", "HER2/neu-positive"], "HER2", "HER2+"],
    ["Her2-neu positive cancer", ["HER2+"], "HER2", "Her2+"],
    ["HER2neu+ cancer", ["HER2+"], "HER2/neu", "HER2+"],
    ["HER 2/neu positive cancer", ["HER2+"], "HER2", "HER2+"],
    ["HER2 Neu negative cancer", ["HER2-negative"], "HER2 neu", "HER2-"],
    ["BCR::ABL1+ leukaemia", ["BCR-ABL1+"], "BCR-ABL1", "BCR-ABL1+"],
    ["BCR-ABL1+ leukaemia", ["BCR::ABL1+"], "BCR::ABL1", "BCR-ABL1+"],
    ["Rh(D) negative mothers", ["RhD-negative"], "RhD", "RhD-"],
    ["Rh (D) negative mothers", ["RhD-negative"], "Rh(D)", "RhD-"],
    ["\u05e1\u05e8\u05d8\u05df ER+ \u05d5-HER2-", ["HER2-"], "HER2", "HER2-"],
    ["\u05e1\u05e8\u05d8\u05df ER+ \u05d5HER2-", ["HER2-"], "HER2", "HER2-"],
    ["\u05d8\u05d9\u05e4\u05d5\u05dc \u05d5\u05e9\u05d1-PD-L1+", ["PD-L1+"], "PD-L1", "PD-L1+"],
  ])("%s", (message, kept, plain, sign) => {
    const withER = (...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms), need("ER+")]), []));
    expect([withER(...kept), withER(plain), lost(plain, kept[0])]).toEqual(["", sign, expect.stringMatching(/[+-]$/)]);
  });
  it("may have the number of its kind in one of them only", () => {
    expect([lost("HHV+ women", "HHV-8+"), lost("HHV-8+ women", "HHV+"), lost("HHV+ women", "HHV-8")]).toEqual(["", "", "HHV+"]);
    // The plain name of one is no second way to write the sign of the other.
    expect(written(lostSigns("COVID+ women, exclude COVID-19 vaccines", empty, edited(empty, [need("COVID-19+", "COVID-positive"), leaveOut("COVID-19 vaccines")]), []))).toBe("");
  });
  it("is not another name that begins like it", () => {
    // BRCA2 is not BRCA, a pronoun is no HER-2, and two letters are not enough.
    expect(lost("BRCA-positive women", "BRCA-positive", "BRCA1 or BRCA2 mutation")).toBe("");
    expect(lost("COVID+ women", "COVID-19a+")).toBe("COVID+");
    expect(lost("IL+ women", "IL-6+")).toBe("IL+");
    expect(lost("what her status means", "HER-2+")).toBe("");
    // Four letters before a name are a word, and no prefix.
    expect(lost("\u05e1\u05e8\u05d8\u05df-HER2-", "HER2-")).not.toBe("");
  });
  it("may be a single letter or the N of a stage, and then its sign may be in words", () => {
    expect(lost("O+ blood in trauma", "O-positive blood")).toBe("");
    expect(lost("O+ blood in trauma", "O-negative blood")).toBe("O+");
    for (const stage of ["N", "cN", "pN", "ycN", "ypN"]) {
      expect([stage, lost(`${stage}+ cancer`, "clinically node-positive"), lost(`${stage}+ cancer`, "node-negative"), lost(`${stage}+ cancer`, "lymph nodes")]).toEqual([stage, "", `${stage}+`, `${stage}+`]);
    }
    expect(written(lostSigns("lymph node dissection in cN+ cancer", empty, edited(empty, [need("lymph node dissection"), need("cN+", "clinically node-positive")]), []))).toBe("");
    // PN is nutrition, and "n" a number.
    expect([lost("PN+ patients", "node-positive"), lost("n+ patients", "node-positive")]).toEqual(["PN+", "n+"]);
  });
});

describe("the signs a message has", () => {
  it.each([
    ["ER+ breast cancer", "ER+"],
    ["ER-", "ER-"],
    ["exclude HER2+ tumours", "HER2+"],
    ["ER+/PR+/HER2- tumours", "ER+ PR+ HER2-"],
    ["ER (+), HER2(-) and CD4^+ cells", "ER+ HER2- CD4+"],
    ["CD4+CD25+ T cells", "CD4+ CD25+"],
    ["HER2- and HER2+ tumours", "HER2- HER2+"],
    ["ER+ tumours, always ER+", "ER+"],
    ["amyloid+ patients", "amyloid+"],
    ["Lep-/- and Lep+/+ mice", "Lep- Lep+"],
    ["CD3+/CD4+/CD25+/CD127-/FOXP3+/CTLA4+ cells", "CD3+ CD4+ CD25+ CD127- FOXP3+ CTLA4+"],
    // One name of 65 characters.
    ["CD3+CD4+CD8-/CD25+CD127-/FoxP3+CD45RA+CCR7+CD62L+CXCR5-/ICOS+PD-1+", "CD3+ CD4+ CD8- CD25+ CD127- FoxP3+ CD45RA+ CCR7+ CD62L+ CXCR5- ICOS+ PD-1+"],
    ["BRCA1/2- carriers and HPV16/18+ women", "BRCA1/2- HPV16/18+"],
    ["CLDN18.2+ cancer, HLA-DQ2.5- and HLA-B*57:01+ patients", "CLDN18.2+ HLA-DQ2.5- HLA-B*57:01+"],
    ["HER 2+ cancer, CD 4- cells, PD-L 1+ and PDL 1- tumours", "HER2+ CD4- PD-L1+ PDL1-"],
    ["ER ( + ), HER2 ( - ), CD 20 (+) and PR ( -) tumours", "ER+ HER2- CD20+ PR-"],
  ])("%s", (message, signs) => {
    expect(written(signedNames(message))).toBe(signs);
  });

  it.each([
    "ER breast cancer",
    "ER + breast cancer",
    "ER positive and HER2-negative tumours",
    "HIV -ve and HER2+ve patients",
    "TDF+FTC",
    "TDF+FTC+EFV therapy",
    "IL-2+IL-12 therapy",
    "Na+/K+-ATPase",
    "the role of T- and B-cell receptors",
    "pre- and postoperative follow-up",
    "obesity- diabetes",
    "2-5 mg in people aged 65+",
    "aged 2.5+, a ratio of 3:1+, and CD 4 weeks after 2+ doses",
    // The sign is a charge, or a part of the name.
    "K+, Na+, H+, Li+, Cl-, Br-, F- and I-",
    "Ca2+, Ca+, Mg2+, Zn2+, Cu2+, Mn2+, Fe2+, Fe3+, Al3+, Cd2+, Co2+, Cr3+, Cr6+, Hg2+, Ni2+ and Pb2+",
    "HCO3-, NO2-, NO3-, CO3-, SO4-, PO4- and NH4+",
    "NAD+ and NADP+",
    // The plus says "or later", "or higher" or "or worse".
    "1L+, 2L+, 3L+, 4L+ and 5L+ treatment",
    "G1+, G2+, G3+, G4+ and G5+ toxicity",
    "F1+, F2+, F3+, F4+ and F5+ fibrosis",
    "CIN1+, CIN2+ and CIN3+ lesions, ASC-US+ cytology",
    "NYHA II+, III+, IV+ and stage V+",
    "LGBTQ+ youth, LGBT+ and 2SLGBTQIA+ people",
  ])("none in: %s", (message) => {
    expect(signedNames(message)).toEqual([]);
  });
});

describe("a sign in the first search", () => {
  it.each<[message: string, operations: Row[]]>([
    ["ER+ breast cancer", [need("ER+", "ER-positive"), need("breast cancer")]],
    ["ER+ breast cancer", [need("ER+ breast cancer", "estrogen receptor-positive breast cancer")]],
    ["ER+ breast cancer", [need("ER+", "estrogen positive"), need("breast cancer")]],
    ["ER\u2212 breast cancer", [need("ER- breast cancer")]],
    ["er+ breast cancer", [need("ER+"), need("breast cancer")]],
    ["ER breast cancer", [need("ER"), need("breast cancer")]],
    ["ER breast cancer", [need("ER", "ER+"), need("breast cancer")]],
    ["ER positive breast cancer", [need("ER+", "ER-positive"), need("breast cancer")]],
    ["ER and PR negative tumours", [need("ER-", "ER-negative"), need("PR-", "PR-negative")]],
    ["estrogen receptor positive cancer", [need("ER+", "estrogen receptor-positive"), need("cancer")]],
    ["leave out ER- tumours", [need("glioma"), leaveOut("ER- tumours", "ER-negative")]],
    ["HIV -ve women", [need("HIV-", "HIV-negative"), need("women")]],
    ["triple negative breast cancer", [need("triple-negative breast cancer", "TNBC", "ER- PR- HER2-")]],
    ["HER2- and HER2+ tumours", [need("HER2-", "HER2+")]],
    ["HER2 (-) tumours", [need("HER2-")]],
    ["Rh(D)- mothers", [need("Rh(D)- mothers", "RhD-negative mothers")]],
    ["CD4+ T cells", [need("CD4+ T cells", "CD4-positive T cells", "CD4-Positive T-Lymphocytes")]],
    ["CD4+CD25+ T cells", [need("CD4+CD25+ T cells", "CD4+ CD25+ T cells")]],
    ["PD-L1+ tumours", [need("PD-L1+", "PD-L1-positive", "PDL1-positive")]],
    ["PD-L1+ tumours", [need("PDL1+ tumours")]],
    ["pre- and postoperative pain", [need("preoperative"), need("postoperative"), need("pain")]],
    ["papers by Smith A- since 2020", [{ op: "add_limit", limit: { kind: "authors", names: ["Smith A"] } }]],
    ["GLP-1 agonists 2-5 mg", [need("GLP-1 agonists", "GLP-1 receptor agonists"), need("2-5 mg")]],
    ["Na+/K+-ATPase", [need("Na+/K+-ATPase", "sodium pump")]],
    ["schizophrenia negative symptoms", [need("negative symptoms"), need("schizophrenia")]],
    ["Gram-negative bacteria", [need("Gram-negative bacteria", "gram negative")]],
    ["pos for ER", [need("ER+", "ER-positive")]],
    ["neg for HER2", [need("HER2-", "HER2-negative")]],
    // One sign for a whole list, and a word before the name.
    ["ER und PR positiv", [need("ER+"), need("PR+")]],
    ["ER oder PR positiv", [need("ER+", "PR+")]],
    ["ER/PR+ tumours", [need("ER+"), need("PR+")]],
    ["ER, PR and HER2- tumours", [need("ER-"), need("PR-"), need("HER2-")]],
    ["estrogen receptor and progesterone receptor positive cancer", [need("estrogen receptor-positive"), need("progesterone receptor-positive")]],
    ["positive for ER or PR", [need("ER+", "PR+", "ER-positive")]],
    ["negative for HER2", [need("HER2-", "HER2-negative")]],
    // A sign that is a charge.
    ["Ca2+ signalling", [need("Ca2+ signalling", "calcium signalling")]],
    ["Ca2+ signalling", [need("calcium signalling")]],
    ["K channels", [need("K+ channels")]],
    ["serum HCO3- in CKD", [need("HCO3-", "bicarbonate")]],
    ["LGBTQ+ youth", [need("LGBTQ+", "LGBTQ", "sexual minority"), need("youth")]],
    ["K+ channels and NAD+", [need("K+ channels", "potassium channels"), need("NAD+", "nicotinamide adenine dinucleotide")]],
    ["BRCA1/2+ carriers", [need("BRCA1/2+ carriers", "BRCA1+ carriers", "BRCA2+ carriers")]],
    ["CDK4/6 inhibitors", [need("CDK4/6 inhibitors", "palbociclib")]],
    // A term may say the sign elsewhere than right behind the name.
    ["HER2-positive cancer", [need("HER2-positive", "HER2/neu-positive")]],
    ["EGFR+ NSCLC", [need("EGFR+", "EGFR mutation-positive", "positive for EGFR"), need("NSCLC")]],
    ["Rh-negative women", [need("Rh-negative", "Rh(D)-negative")]],
    ["ANA-positive patients", [need("ANA-positive", "positive ANA")]],
    ["HIV+ men and HCV", [need("HIV+", "HIV-seropositive MSM"), need("HCV", "hepatitis C")]],
    ["HIV+ women", [need("HIV+", "HIV-infected", "HIV infection", "women living with HIV", "HIV-positive women")]],
    ["HIV+ women", [need("HIV+", "HIV care in HIV-positive women")]],
    ["HIV+ men", [need("HIV+", "MSM living with HIV", "MSM infected with HIV")]],
    ["HIV- partners", [need("HIV-", "HIV-uninfected", "HIV-non-infected", "HIV seronegative")]],
    // Or a sign with more behind it, and one name for all of it.
    ["Ph+ALL", [need("Ph+ ALL", "Ph-positive ALL")]],
    ["HER2/neu-positive cancer", [need("HER2+", "HER2-positive", "HER2/neu-positive")]],
    ["HIV infected women", [need("HIV+", "HIV-positive"), need("women")]],
    ["HIV-infected women", [need("HIV+", "HIV-positive"), need("women")]],
    ["EGFR exon 19 mutation", [need("EGFR mutation-positive", "EGFR+")]],
    ["PD-L1 expression positive", [need("PD-L1+")]],
    // A name without its sign narrows a topic beside it.
    ["stigma in HIV-positive adults", [need("stigma", "HIV stigma"), need("HIV-positive", "HIV+")]],
    ["osimertinib in EGFR+ NSCLC", [need("osimertinib", "EGFR tyrosine kinase inhibitor"), need("EGFR+"), need("NSCLC")]],
    // Each receptor is another one.
    ["hormone receptor-positive cancer and semaglutide", [need("hormone receptor-positive"), need("semaglutide", "GLP-1 receptor agonist")]],
    ["estrogen receptor-positive, PR-negative cancer", [need("estrogen receptor-positive"), need("PR-negative", "progesterone receptor-negative")]],
    ["estrogen receptor positive cancer", [need("estrogen receptor-positive", "estrogen-positive"), need("cancer")]],
    // Lists, and words before and behind a name.
    ["ER or PR+ tumours", [need("ER+", "PR+")]],
    ["ER OR PR+ tumours", [need("ER+", "PR+")]],
    ["ER, PR or HER2+ tumours", [need("ER+", "PR+", "HER2+")]],
    ["ER, estrogen receptor and PR+ tumours", [need("ER+"), need("PR+")]],
    ["EGFR exon twenty mutation", [need("EGFR+")]],
    ["cancer positive for ER", [need("cancer"), need("ER+")]],
    ["HIV+ MSM", [need("HIV+", "HIV MSM infected")]],
    ["HIV+ patients", [need("HIV+", "newly infected HIV patients")]],
    ["HIV+ MSM", [need("HIV+", ...["with", "for", "of", "in", "by"].map((link) => `MSM infected ${link} HIV`))]],
    ["only ER-positive tumours or glioma", [need("ER-positive tumours", "glioma")]],
    // The user asks for either.
    ["HER2-low and HER2+ cancer", [need("HER2-low", "HER2 low", "HER2+", "HER2-positive")]],
    ["glioma or HER2+ breast cancer", [need("glioma", "glioblastoma", "HER2+ breast cancer")]],
    ["HER2+ breast cancer or gliomas", [need("HER2+ breast cancer", "glioma")]],
    ["HER2+ and/or glioma", [need("HER2+", "glioma")]],
    ["HER2-low or HER2-positive cancer", [need("HER2-low", "HER2+", "HER2-positive")]],
    ["pregnant women or HIV+ men", [need("pregnant women", "HIV+ men")]],
    ["glioma or HIV-positive lymphoma", [need("gliomas", "glioblastoma", "HIV-positive lymphoma")]],
    // Notations of a few names, and VIH.
    ["CMV-seropositive recipients", [need("CMV-seropositive", "CMV+", "CMV-positive")]],
    ["HER2-ve cancer", [need("HER2-", "HER2-negative")]],
    ["HIV-ve partners of HIV+ve men", [need("HIV-", "HIV-negative"), need("HIV+", "HIV-positive")]],
    ["CLDN18.2-positive cancer", [need("CLDN18.2-positive", "CLDN18.2+", "claudin 18.2-positive")]],
    ["HER2 (+ve) cancer", [need("HER2+", "HER2-positive")]],
    ["HER 2 positive cancer", [need("HER2+", "HER2-positive", "HER 2 positive")]],
    ["depresi\u00f3n en personas VIH+", [need("depression"), need("HIV+", "HIV-positive")]],
    ["pacientes VIH positivos", [need("HIV-positive", "VIH positivos")]],
    // Another word may say what a sign in words says.
    ["surgery for MRI-negative epilepsy", [need("surgery"), need("MRI-negative", "nonlesional"), need("epilepsy")]],
    ["HER2-positive breast cancer", [need("HER2 amplification", "HER2 overexpression"), need("breast cancer")]],
    ["estrogen receptor positive cancer", [need("ER+", "estrogen-positive"), need("cancer")]],
    ["smear-negative tuberculosis", [need("paucibacillary"), need("tuberculosis")]],
    ["Smear-negative tuberculosis", [need("paucibacillary"), need("tuberculosis")]],
    ["ER+ positive nodes", [need("ER+"), need("node-positive")]],
    // A word in small letters is often not the name that is meant, or none at all.
    ["HER2/neu-positive breast cancer", [need("HER2-positive", "HER2+"), need("breast cancer")]],
    ["HER2/neu positive breast cancer", [need("HER2/neu-positive", "HER2+"), need("breast cancer")]],
    ["HER-2/NEU+ breast cancer", [need("HER2/neu+", "HER2+"), need("breast cancer")]],
    ["children who get positive results", [need("children"), need("test results")]],
    ["net-positive impact of screening", [need("screening")]],
    // The other group is meant.
    ["cancer, but not HER2+", [need("cancer"), need("HER2-", "HER2-negative")]],
    ["papers by Smith A- on HIV+ men", [need("HIV+"), { op: "add_limit", limit: { kind: "authors", names: ["Smith A"] } }]],
    // "neg" and "pos" behind an ordinary word.
    ["triple neg breast cancer", [need("triple-negative breast cancer", "TNBC")]],
    ["gram pos bacteraemia", [need("gram-positive bacteraemia", "Gram-Positive Bacterial Infections")]],
    // The word belongs to the next one where a term says so.
    ["ECG negative T waves in embolism", [need("ECG"), need("negative T waves", "T wave inversion"), need("embolism")]],
    ["embolism with ECG negative T-waves", [need("embolism"), need("ECG"), need("negative T-waves")]],
    ["CRC positive family history", [need("CRC", "colorectal cancer"), need("positive family history")]],
    // Others have no infection or no mutation.
    ["HIV+ men vs uninfected controls", [need("HIV+", "HIV-positive"), need("uninfected controls", "HIV-uninfected", "HIV-negative")]],
    ["APOE4 carriers versus noncarriers", [need("APOE4 carriers", "APOE4-positive"), need("noncarriers", "APOE4-negative")]],
    ["HIV+ men and uninfected msm", [need("HIV+"), need("HIV-negative")]],
    ["HIV-exposed uninfected infants", [need("HIV-exposed", "HIV-negative infants")]],
    // Each word counts for the name it stands at.
    ["positive HBsAg and negative HBeAg in pregnancy", [need("HBsAg-positive", "HBsAg+"), need("HBeAg-negative"), need("pregnancy")]],
    ["smear positive and negative TB", [need("smear-positive"), need("smear-negative"), need("TB")]],
    ["smear positive or negative TB", [need("smear-positive"), need("smear-negative"), need("TB")]],
    ["KRAS wild type rectal cancer", [need("KRAS wild-type", "KRAS-negative"), need("rectal cancer")]],
    ["KRAS wild type rectal cancer", [need("KRAS wild-type", "KRAS mutation"), need("rectal cancer")]],
    ["KRAS wild type rectal cancer", [need("KRAS", "KRAS mutation"), need("rectal cancer")]],
    ["KRAS wild type rectal cancer", [need("rectal cancer"), leaveOut("KRAS mutation", "KRAS-mutant")]],
    ["cancer with no KRAS mutation", [need("cancer"), need("KRAS wild-type")]],
    ["cancer with no clearly proven KRAS mutation", [need("cancer"), need("KRAS wild-type")]],
    ["No KRAS mutation, cancer", [need("KRAS wild-type"), need("cancer")]],
    // Both signs, said once.
    ["HIV-positive and -negative women", [need("HIV-positive", "HIV+"), need("HIV-negative"), need("women")]],
    ["HIV-positive versus negative women", [need("HIV-positive", "HIV-negative"), need("women")]],
    ["HIV+ vs negative women", [need("HIV+", "HIV-"), need("women")]],
    ["HER2 positive or negative cancer", [need("HER2-positive", "HER2-negative"), need("cancer")]],
    ["adherence, HIV+ or HIV- does not matter", [need("adherence"), need("HIV")]],
    ["HIV- and/or HIV+ couples", [need("HIV", "people living with HIV")]],
    ["HIV-/HIV+ couples", [need("HIV")]],
    ["HER2 positive or negative TNBC", [need("HER2-positive", "HER2-negative"), need("TNBC")]],
    // "Wild-type" belongs to the name beside it, on either side.
    ["wild-type KRAS cancer", [need("KRAS wild-type", "wild-type KRAS"), need("cancer")]],
    ["wild type KRAS cancer", [need("KRAS wild type", "KRAS-negative"), need("cancer")]],
    ["HIV+/HIV- couples", [need("HIV")]],
    ["PR+/- tumours", [need("PR", "progesterone receptor")]],
    ["PR(+/-) tumours", [need("PR")]],
    ["PR+/- tumours", [need("PR+", "PR-")]],
    ["HIV positive/negative women", [need("HIV-positive", "HIV-negative"), need("women")]],
    // A word that stands freely may be said of any name (§13 of the document), and one behind a name permits the sign.
    ["HIV and a positive Coombs test", [need("HIV+"), need("Coombs test")]],
    ["HER2-low cancer with negative nodes", [need("HER2-low", "HER2-negative"), need("negative nodes")]],
    ["HIV infection control", [need("HIV+"), need("infection control")]],
    // Another name for a kind the user named.
    ["HER2-low and HER2+ cancer", [need("HER2-low", "low HER2 expression", "HER2-low-expressing", "HER2+")]],
    ["ER+ cancer but exclude ER-low tumours", [need("ER+", "ER-positive"), leaveOut("ER-low", "low ER expression")]],
    ["HER2-low cancer", [need("HER2-low", "HER2 1+"), need("cancer")]],
    ["HER2-low or negative breast cancer", [need("HER2-low breast cancer", "HER2-negative breast cancer")]],
    ["HER2-low cancer", [need("HER2", "HER2-negative"), need("cancer")]],
    ["HER2-low cancer", [need("HER2-low", "HER2-positive IHC 1+"), need("cancer")]],
    ["CD3-CD56+ NK cells", [need("CD3-CD56+", "CD3- CD56+", "CD3-negative CD56-positive")]],
    // The sign is given up, or only one of several groups.
    ["any breast cancer, not just HER2+", [need("breast cancer", "HER2+ breast cancer")]],
  ])("is kept: %s", (message, operations) => {
    expect(written(lostSigns(message, empty, edited(empty, operations), []))).toBe("");
  });

  it.each([
    ["+", "HIV-seropositive|HIV positivity|HIV seropositivity|HIV-infected|HIV infection|HIV infections|HIV-colonised|HIV-colonized|living with HIV|HIV carrier|HIV carriers|HIV mutant|HIV mutants|HIV mutated|HIV mutation|HIV mutations|HIV-amplified|HIV amplification|HIV-overexpressed|HIV-overexpressing|HIV overexpression|HIV-rearranged|HIV rearrangement|HIV rearrangements|HIV-associated|HIV-related|HIV pos|HIV-infiziert|HIV-infizierte|HIV-infizierten|HIV-infizierter|HIV-infiziertes|HIV-infiziertem|HIV-infectado|HIV-infectada|HIV-infectados|HIV-infectadas|HIV-infect\u00e9|HIV-infect\u00e9s|HIV-infect\u00e9e|HIV-infect\u00e9es|HIV-mutiert|HIV-mutierte|HIV-mutierten|HIV-mutierter|HIV-mutiertes|HIV-mutiertem|HIV-mutado|HIV-mutada|HIV-mutados|HIV-mutadas|HIV-mut\u00e9|HIV-mut\u00e9s|HIV-mut\u00e9e|HIV-mut\u00e9es"],
    ["-", "HIV-seronegative|HIV negativity|HIV-uninfected|HIV-noninfected|HIV-non-infected|HIV noncarriers|HIV non-carriers|HIV non-carrier|HIV-unmutated|HIV wild-type|HIV wildtype|HIV wild type|HIV-null|HIV-deficient|HIV knockout|HIV knock-out|HIV knockouts|HIV neg"],
  ])("may be said with other words, as %s", (sign, all) => {
    const lost = (typed: string, term: string) => written(lostSigns(`HIV${typed} mice`, empty, edited(empty, [need(`HIV${typed}`, term), need("mice")]), []));
    for (const term of all.split("|")) expect([term, lost(sign, term), lost(sign === "+" ? "-" : "+", term)]).toEqual([term, "", `HIV${sign === "+" ? "-" : "+"}`]);
  });

  it.each([
    ["French", ["positif", "positifs", "positive", "positives"], ["n\u00e9gatif", "n\u00e9gatifs", "n\u00e9gative", "n\u00e9gatives", "negatif"]],
    ["Spanish", ["positivo", "positiva", "positivos", "positivas"], ["negativo", "negativa", "negativos", "negativas"]],
    ["German", ["positiv", "positive", "positivem", "positiven", "positiver", "positives"], ["negativ", "negative", "negativem", "negativen", "negativer", "negatives"]],
    ["Hebrew", ["\u05d7\u05d9\u05d5\u05d1\u05d9", "\u05d7\u05d9\u05d5\u05d1\u05d9\u05ea", "\u05d7\u05d9\u05d5\u05d1\u05d9\u05d9\u05dd", "\u05d7\u05d9\u05d5\u05d1\u05d9\u05d5\u05ea"], ["\u05e9\u05dc\u05d9\u05dc\u05d9", "\u05e9\u05dc\u05d9\u05dc\u05d9\u05ea", "\u05e9\u05dc\u05d9\u05dc\u05d9\u05d9\u05dd", "\u05e9\u05dc\u05d9\u05dc\u05d9\u05d5\u05ea"]],
  ])("may be a word in %s", (_, positive, negative) => {
    for (const [words, sign, other] of [[positive, "+", "-"], [negative, "-", "+"]] as const) {
      for (const word of words) {
        const lost = (...terms: string[]) => written(lostSigns(`cancer HER2 ${word}`, empty, edited(empty, [need("cancer"), need(...terms)]), []));
        expect([word, lost(`HER2${sign}`, `HER2 ${word}`), lost("HER2"), lost(`HER2${other}`)]).toEqual([word, "", `HER2${sign}`, `HER2${sign}`]);
      }
    }
  });

  it.each<[how: string, message: string, operations: Row[], lost: string]>([
    ["dropped", "ER+ breast cancer", [need("ER"), need("breast cancer")], "ER+"],
    ["dropped in a longer term", "ER+ breast cancer", [need("ER breast cancer")], "ER+"],
    ["dropped with its name", "ER+ breast cancer", [need("breast cancer")], "ER+"],
    ["turned round", "ER+ breast cancer", [need("ER-"), need("breast cancer")], "ER+"],
    ["turned round", "ER- breast cancer", [need("ER+ breast cancer")], "ER-"],
    ["turned round", "Lep-/- mice", [need("Lep+/+ mice")], "Lep-"],
    ["turned round behind a bracket", "Rh(D)- mothers", [need("Rh(D)+ mothers")], "RhD-"],
    ["given a blank", "ER+ breast cancer", [need("ER + breast cancer")], "ER+"],
    ["only said in words", "ER+ breast cancer", [need("ER-positive"), need("breast cancer")], "ER+"],
    ["dropped in one synonym", "ER+ breast cancer", [need("ER+", "ER"), need("breast cancer")], "ER+"],
    ["dropped in one long name", "ER+ breast cancer", [need("ER+", "estrogen receptor"), need("breast cancer")], "ER+"],
    ["turned round in one synonym", "ER+ breast cancer", [need("ER+", "ER-negative"), need("breast cancer")], "ER+"],
    ["dropped in an exclusion", "leave out ER- tumours", [need("glioma"), leaveOut("ER tumours")], "ER-"],
    ["turned round in an exclusion", "leave out ER- tumours", [need("glioma"), leaveOut("ER+ tumours")], "ER-"],
    ["dropped in one of two topics", "ER+ and HER2- tumours", [need("ER+"), need("HER2")], "HER2-"],
    ["added", "ER breast cancer", [need("ER+"), need("breast cancer")], "ER+"],
    ["added", "ER breast cancer", [need("ER-negative"), need("breast cancer")], "ER-"],
    ["added in an exclusion", "leave out HER2 tumours", [need("glioma"), leaveOut("HER2-")], "HER2-"],
    ["typed in words and dropped", "ER positive breast cancer", [need("ER breast cancer")], "ER+"],
    ["typed as -ve and dropped", "HIV -ve women", [need("HIV"), need("women")], "HIV-"],
    ["typed as +ve and dropped", "HIV+ve women", [need("HIV"), need("women")], "HIV+"],
    ["typed as +ve and dropped", "HER2+ve women", [need("HER2"), need("women")], "HER2+"],
    ["added to a name beside another", "HER2 expression in ER+ breast cancer", [need("HER2+"), need("ER+ breast cancer")], "HER2+"],
    ["added to a name beside another in words", "HER2 expression in ER-positive cancer", [need("HER2+"), need("ER-positive cancer")], "HER2+"],
    ["turned round against the word before it", "negative for ER", [need("ER+")], "ER+"],
    ["dropped behind two numbers", "BRCA1/2+ carriers", [need("BRCA1/2 carriers")], "BRCA1/2+"],
    ["turned round behind two numbers", "HPV16/18+ women", [need("HPV16/18- women")], "HPV16/18+"],
    // One sign for a whole list counts for each name.
    ["turned round for one name of a list", "ER/PR+ cancer", [need("ER-"), need("PR+")], "ER-"],
    ["turned round for one name of a list", "ER and PR positive cancer", [need("ER-negative"), need("PR-positive")], "ER-"],
    ["turned round for one name of a list", "ER und PR positiv", [need("ER-negative"), need("PR-positive")], "ER-"],
    ["turned round for one name of a list", "ER oder PR positiv", [need("ER-negative", "PR-positive")], "ER-"],
    ["turned round for one name of a list", "estrogen receptor and progesterone receptor positive cancer", [need("estrogen receptor-negative"), need("progesterone receptor-positive")], "estrogen receptor-"],
    // The words around a name say the other sign, or belong to another name.
    ["turned round in other words", "EGFR+ NSCLC", [need("EGFR+", "EGFR wild-type")], "EGFR+"],
    ["turned round in other words", "HIV- partners", [need("HIV-", "people living with HIV")], "HIV-"],
    ["said with a not", "HIV+ women", [need("HIV+", "women without HIV infection")], "HIV+"],
    ["said of another name", "HER2+ and ER+ cancer", [need("HER2+", "HER2 in ER-positive cancer"), need("ER+")], "HER2+"],
    ["said of another name", "HCV+ and HIV+ men", [need("HCV+", "HIV-infected HCV patients"), need("HIV+")], "HCV+"],
    ["given up for carriers in general", "HIV+ women", [need("HIV+", "carriers")], "HIV+"],
    ["given up for infected people in general", "HIV+ women", [need("HIV+", "infected women")], "HIV+"],
    ["kept only in an exclusion", "HIV+ women", [need("HIV women"), leaveOut("HIV+")], "HIV+"],
    ["dropped in an exclusion beside it", "HIV+ women, no HIV+ men", [need("HIV+"), leaveOut("HIV men")], "HIV+"],
    ["added for a word behind another name", "HER2 in EGFR mutated cancer", [need("HER2+"), need("EGFR mutation")], "HER2+"],
    ["added for a word of the other side", "HER2 vs infected controls", [need("HER2+")], "HER2+"],
    ["added for a word of the other side", "HER2 versus infected controls", [need("HER2+")], "HER2+"],
    ["added for a word of the other side", "HER2 but infected controls", [need("HER2+")], "HER2+"],
    ["added for a word far behind", "HER2 and its many roles with any mutation", [need("HER2+")], "HER2+"],
    ["added where a plus joins", "TDF+FTC", [need("TDF-")], "TDF-"],
    // A receptor that is not named may be any.
    ["dropped from a receptor", "hormone receptor-positive cancer", [need("hormone receptor")], "hormone receptor+"],
    ["dropped from a receptor", "receptor-positive cancer", [need("estrogen receptor")], "receptor+"],
    ["dropped from a receptor", "estrogen receptor-positive cancer", [need("receptor status")], "estrogen receptor+"],
    ["turned round for one of two receptors", "estrogen receptor-positive, progesterone receptor-negative", [need("estrogen receptor-negative"), need("progesterone receptor-negative")], "estrogen receptor+"],
    ["dropped from a receptor", "the receptor positive cancer", [need("receptor status")], "receptor+"],
    ["dropped from a receptor in capitals", "Estrogen Receptor Positive Cancer", [need("estrogen receptor")], "Estrogen Receptor+"],
    ["dropped from a receptor in capitals", "Hormone Receptors-Positive Cancer", [need("hormone receptor")], "Hormone Receptors+"],
    ["dropped from one letter", "O-negative donors", [need("O donors")], "O-"],
    ["dropped from a word in capitals", "HER2-Pos tumours", [need("HER2 tumours")], "HER2+"],
    ["turned round behind an ordinary word", "Gram-negative bacteria", [need("Gram-positive bacteria")], "Gram-"],
    ["turned round in a topic beside it", "stigma in HIV+ adults", [need("HIV-negative stigma"), need("HIV+")], "HIV+"],
    // What is not said of the name itself.
    ["added beside another name", "ER PR+ tumours", [need("ER+"), need("PR+")], "ER+"],
    ["added at the end of a list", "cancer with PR and ER,", [need("ER+")], "ER+"],
    ["added across an ordinary word of a list", "ER, obesity and PR+", [need("ER+"), need("PR+")], "ER+"],
    ["added for a word of the next sentence", "HIV. Infection control", [need("HIV+")], "HIV+"],
    ["added for a word four words behind", "EGFR exon twenty insertion mutation", [need("EGFR+")], "EGFR+"],
    ["added for a word of another name", "ER positive, PR status", [need("ER+"), need("PR+")], "PR+"],
    ["turned round for nodes", "node-negative cancer", [need("lymph node-positive")], "node-"],
    // The user asks for both, or for either of two other things.
    ["widened by a topic beside it", "glioma and HER2+ breast cancer", [need("glioma", "HER2+ breast cancer")], "HER2+"],
    ["widened by a topic beside it", "ER+ or PR+ breast cancer", [need("ER+", "PR+", "breast cancer")], "ER+"],
    ["widened by a topic far away", "HER2+ cancer in women under the age of forty or glioma", [need("HER2+", "glioma")], "HER2+"],
    ["widened by the plain name", "HER2-low and HER2+ cancer", [need("HER2-low", "HER2+", "HER2")], "HER2+"],
    ["widened by a topic that begins with the name", "HIV testing of partners of HIV+ men", [need("HIV+", "HIV testing")], "HIV+"],
    ["widened by a topic that begins with the name", "HIV stigma among HIV-positive youth", [need("HIV-positive", "HIV stigma")], "HIV+"],
    ["widened by the plain name", "HER2 low or HER2+ cancer", [need("HER2 low", "HER2+", "HER2")], "HER2+"],
    ["widened beside another group of its name", "HER2-low and HER2+ disease", [need("HER2-low", "HER2+", "metastatic cancer")], "HER2+"],
    ["widened by a further condition", "PD-L1+ or MSI-H, and TMB-high cancer", [need("PD-L1+", "MSI-H", "TMB-high")], "PD-L1+"],
    ["widened by two others that are a choice of their own", "glioma or lymphoma, and HER2+ breast cancer", [need("glioma", "lymphoma", "HER2+ breast cancer")], "HER2+"],
    ["widened by half of what it says", "HER2+ gastric or breast cancer", [need("HER2+", "breast cancer")], "HER2+"],
    ["widened by half of what it says", "HER2+ gastric or breast cancer", [need("HER2+ gastric cancer", "breast cancer")], "HER2+"],
    ["widened by the rest of the words", "HER2-positive gastric cancer", [need("HER2-positive", "gastric cancer")], "HER2+"],
    ["widened by one of two others", "glioma or HER2+ breast cancer", [need("glioma", "breast cancer", "HER2+ breast cancer")], "HER2+"],
    ["dropped with its name, in words", "HER2-positive gastric cancer", [need("gastric cancer")], "HER2+"],
    ["dropped with its name, in words", "CD19 negative relapse", [need("relapse")], "CD19-"],
    ["dropped as VIH", "pacientes VIH positivos", [need("HIV")], "VIH+"],
    ["turned round as VIH", "personas VIH+", [need("HIV-")], "VIH+"],
    ["dropped from -seropositive", "CMV-seropositive recipients", [need("CMV")], "CMV+"],
    ["turned round from -seronegative", "CMV seronegative recipients", [need("CMV-seropositive")], "CMV-"],
    ["turned round from s\u00e9ro-", "VIH-s\u00e9ropositif", [need("HIV-")], "VIH+"],
    ["dropped from -ve without a blank", "HER2-ve cancer", [need("HER2"), need("cancer")], "HER2-"],
    ["dropped from -ve without a blank", "HER2-VE cancer", [need("HER2"), need("cancer")], "HER2-"],
    ["turned round from -ve without a blank", "HER2-ve cancer", [need("HER2+"), need("cancer")], "HER2-"],
    ["dropped from (+ve)", "HER2 (+ve) cancer", [need("HER2"), need("cancer")], "HER2+"],
    ["dropped behind a point", "CLDN18.2-positive cancer", [need("CLDN18.2"), need("cancer")], "CLDN18.2+"],
    ["dropped behind a colon", "HLA-B*57:01-negative patients", [need("HLA-B*57:01"), need("patients")], "HLA-B*57:01-"],
    ["dropped from a name with a blank", "HER 2+ cancer", [need("HER2"), need("cancer")], "HER2+"],
    ["dropped for a journal of that name", "HIV+ adults, in HIV Medicine", [need("adults"), { op: "add_limit", limit: { kind: "journals", names: ["HIV Medicine"] } }], "HIV+"],
    ["dropped for an author of that name", "HIV- adults by Hiv", [need("adults"), { op: "add_limit", limit: { kind: "journals", names: ["Hiv"] } }], "HIV-"],
    ["a plus behind an author", "papers by Smith A+", [{ op: "add_limit", limit: { kind: "authors", names: ["Smith A"] } }], "A+"],
    ["dropped where only the other one is meant", "HER2+, not HER2- cancer", [need("HER2-"), need("cancer")], "HER2+"],
    ["dropped from a marker that is written like an ion", "CD2+ cells", [need("CD2+ cells", "lymphocytes")], "CD2+"],
    ["dropped from a name with a slash", "HER2/neu-positive breast cancer", [need("HER2"), need("breast cancer")], "HER2+"],
    ["dropped from a name with a slash in the search", "HER2-positive breast cancer", [need("HER2-positive", "HER2/neu"), need("breast cancer")], "HER2+"],
    ["dropped from a name in small letters", "hiv-positive adults", [need("HIV"), need("adults")], "hiv+"],
    ["dropped from a name with one capital", "Rh-negative mothers", [need("mothers")], "Rh-"],
    ["turned beside the right one", "HER2+ breast cancer", [need("HER2+", "HER2-"), need("breast cancer")], "HER2+"],
    ["turned beside the right one", "HER2+ with negative nodes", [need("HER2+", "HER2-"), need("nodes")], "HER2+"],
    ["turned beside the right one", "HER2+ negative nodes", [need("HER2+", "HER2-"), need("nodes")], "HER2+"],
    ["turned beside the right one", "HIV-negative carriers", [need("HIV-negative", "HIV+"), need("carriers")], "HIV-"],
    ["turned beside the right one", "HIV- men and uninfected controls", [need("HIV-", "HIV+")], "HIV-"],
    ["turned in another name for a kind", "HER2-low and HER2+ cancer", [need("HER2-low", "HER2-low (HER2-negative)", "HER2+")], "HER2+"],
    ["dropped together with its exclusion", "breast cancer without HER2+", [need("breast cancer")], "HER2+"],
    ["dropped where the other group is meant", "breast cancer, not HER2+", [need("breast cancer"), need("HER2")], "HER2+"],
    ["turned in an exclusion", "cancer, exclude HER2+", [need("cancer"), leaveOut("HER2-")], "HER2+"],
    ["turned beside the right one in an exclusion", "cancer, exclude HER2+", [need("cancer"), leaveOut("HER2+", "HER2-")], "HER2+"],
    ["dropped from a topic beside the right exclusion", "cancer, not HER2+", [need("cancer"), need("HER2"), leaveOut("HER2+")], "HER2+"],
    ["made up from the next thing in a list", "HIV and infected wounds", [need("HIV+"), need("wounds")], "HIV+"],
    ["made up from the hyphen of a longer name", "HER2-low cancer", [need("HER2-negative"), need("cancer")], "HER2-"],
    ["made up from the hyphen of a longer name", "HER2-low negative nodes", [need("HER2-low"), need("HER2-"), need("nodes")], "HER2-low- HER2-"],
    ["made up from the hyphen of a longer name", "HIV-exposed infants", [need("HIV-exposed", "HIV-"), need("infants")], "HIV-"],
    ["turned round behind \"neg\"", "gram neg sepsis", [need("gram-positive sepsis")], "gram+"],
    ["dropped where the word belongs to it", "ECG negative patients with T waves", [need("ECG"), need("T waves")], "ECG-"],
    ["dropped where a comma ends it", "ECG negative, T waves inverted", [need("ECG"), need("negative T waves")], "ECG-"],
    ["dropped where a hyphen ties it", "ECG-negative T waves", [need("ECG"), need("negative T waves")], "ECG-"],
    ["added where the word belongs to the next one", "ECG negative T waves", [need("negative T waves"), need("ECG-negative")], "ECG-"],
    ["dropped from a word in brackets", "HER2 (positive) cancer", [need("HER2"), need("cancer")], "HER2+"],
    ["turned round from a word in brackets", "HER2 (negative) and ER (positive) cancer", [need("HER2-positive"), need("ER-negative")], "HER2- ER+"],
    // Beside a name that has none, and with a hyphen it can belong to nothing else.
    ["dropped beside the plain name", "HIV testing for partners of HIV-positive men", [need("HIV testing"), need("partners"), need("men")], "HIV+"],
    ["dropped beside the plain name", "HER2-negative cancer: HER2 testing", [need("HER2 testing"), need("cancer")], "HER2-"],
    ["dropped beside the other one", "HIV-positive versus HIV-negative recipients", [need("HIV-positive"), need("recipients")], "HIV-"],
    ["dropped where either is asked for", "HIV+ or HIV- couples", [need("HIV-"), need("couples")], "HIV+"],
    ["dropped with its name where either is asked for", "HIV+ or HIV- couples", [need("couples")], "HIV+ HIV-"],
    ["dropped where both are asked for, and not either", "HIV+ and HIV- women", [need("HIV"), need("women")], "HIV+ HIV-"],
    ["made up from a \"with or without\"", "FOLFOX +/- bevacizumab", [need("FOLFOX-"), need("bevacizumab")], "FOLFOX-"],
    // The words beside a name say the other one.
    ["turned round against its words", "panitumumab in KRAS wild type cancer", [need("panitumumab"), need("KRAS-mutant", "KRAS mutation")], "KRAS-"],
    ["turned round against its words", "PrEP in HIV-uninfected women", [need("PrEP"), need("HIV-infected", "women living with HIV")], "HIV-"],
    ["turned round against its words", "EGFR-mutant NSCLC", [need("EGFR wild-type"), need("NSCLC")], "EGFR+"],
    ["turned round against its words", "BRCA1 noncarriers", [need("BRCA1 carriers")], "BRCA1-"],
    ["turned round against its words", "HIV-infected children", [need("HIV-uninfected children")], "HIV+"],
    ["turned round against its words", "HIV-infected children", [need("HIV-")], "HIV+"],
    ["turned round against the word before it", "positive HBsAg and negative HBeAg", [need("HBsAg-negative"), need("HBeAg-positive")], "HBsAg+ HBeAg-"],
    ["turned round against the word before it", "positive ANA but negative ENA", [need("ANA-negative"), need("ENA")], "ANA+"],
    ["turned round against the word before it", "ENA-negative but positive ANA", [need("ENA-negative"), need("ANA-negative")], "ANA+"],
    ["turned round against the word before it", "wild-type KRAS cancer", [need("KRAS mutation"), need("cancer")], "KRAS-"],
    ["turned round against the word before it", "Wild type KRAS cancer", [need("KRAS mutation"), need("cancer")], "KRAS-"],
    ["added for a wild type of something else", "KRAS wild-type EGFR cancer", [need("KRAS wild-type"), need("EGFR-negative")], "EGFR-"],
    ["added for a wild type of something else", "HIV+ men with wild-type KRAS", [need("HIV+"), need("HIV-negative"), need("KRAS wild-type")], "HIV+"],
    ["turned round behind a \"no\" that is far away", "cancer with no clear and proven KRAS mutation", [need("cancer"), need("KRAS wild-type")], "KRAS+"],
    ["added for others beside another name", "HIV-uninfected women and HCV", [need("HIV-uninfected"), need("HCV-negative")], "HCV-"],
    // A "not" or "omit" for something else turns no sign.
    ["turned round behind something else", "can we omit surgery in HER2+ cancer", [need("omission of surgery"), need("HER2-", "HER2-negative")], "HER2+"],
    ["turned round behind something else", "treatment without chemotherapy for ER+ cancer", [need("treatment"), need("ER-")], "ER+"],
    ["turned round behind something else", "why does immunotherapy not work in EGFR+ cancer", [need("immunotherapy"), need("EGFR-")], "EGFR+"],
    ["turned round behind something else", "PD-1 inhibitors do not help PD-L1- tumours?", [need("PD-1 inhibitors"), need("PD-L1+")], "PD-L1-"],
    ["turned round behind something else", "skip radiotherapy in HPV-positive cancer", [need("radiotherapy"), need("HPV-negative")], "HPV+"],
    ["turned round behind something else", "switch to dolutegravir in HIV+ women", [need("dolutegravir"), need("HIV-")], "HIV+"],
    ["turned round behind something else", "HER2+ is not curable once it reaches the brain?", [need("HER2-"), need("brain")], "HER2+"],
    // Another word for a kind that is not the kind.
    ["widened beside another group of its name", "HER2-low and HER2+ cancer", [need("HER2-low", "HER2 expression", "HER2+")], "HER2+"],
    ["widened by what has the sign", "PD-L1+, MSI-H or TMB-high cancer", [need("PD-L1+", "MSI-H", "TMB-high", "cancer")], "PD-L1+"],
    ["widened by a second thing of the same people", "HER2+ patients and HER2 testing", [need("HER2+", "HER2 testing")], "HER2+"],
    ["given up in a first search", "any breast cancer, not just HER2+", [need("breast cancer")], "HER2+"],
    ["widened where something else is not all", "not just trials, also cohort studies in HER2+ breast cancer", [need("HER2+ breast cancer", "breast cancer"), need("cohort studies")], "HER2+"],
    ["to be left out and nobody does it", "men, but not HIV-positive ones", [need("men")], "HIV+"],
  ])("is lost when it is %s: %s", (_, message, operations, lost) => {
    expect(written(lostSigns(message, empty, edited(empty, operations), []))).toBe(lost);
  });

  it.each(["no", "not", "non", "without", "never", "free"])("is not said by a term with a \"%s\"", (word) => {
    expect(written(lostSigns("HIV+ women", empty, edited(empty, [need("HIV+", `${word} HIV infected women`)]), []))).toBe("HIV+");
  });

  it("is shared by all the people that are named together", () => {
    const people = (
      "men women males females male female child children grandchild grandchildren parent parents grandparents mother mothers grandmothers father fathers girl girls boy boys infant infants newborn newborns " +
      "adolescent adolescents teenager teenagers youth youths adult adults people elderly person persons individual individuals patient patients participant participants survivor survivors carrier carriers"
    ).split(" ").concat("older adults", "young people");
    const lost = (message: string, ...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms)]), []));
    expect(people.filter((others) => lost(`HIV+ men or ${others}`, "HIV+ men", others) !== "HIV+")).toEqual([]);
    expect(lost("HIV+ men or women", "HIV+ men", "Women")).toBe("HIV+");
    // Before the sign they are others.
    expect(people.filter((others) => lost(`${others} or HIV+ men`, "HIV+ men", others) !== "")).toEqual([]);
    expect(lost("HIV+ men or lymphoma", "HIV+ men", "lymphoma")).toBe("");
  });

  it.each([" and ", " or ", " and/or ", ", ", ",", "/", " / ", " vs ", " vs. ", " versus "])("may stand beside another group of its name, behind \"%s\"", (link) => {
    const lost = (message: string, ...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms)]), []));
    expect(lost(`HER2-low${link}HER2+ cancer`, "HER2-low", "HER2+")).toBe("");
    expect(lost(`HER2+${link}HER2-low cancer`, "HER2-low", "HER2+")).toBe("");
    // Of two different things only an "or" makes a choice.
    expect(lost(`glioma${link}HER2+ cancer`, "glioma", "HER2+ cancer")).toBe(link.includes("or") ? "" : "HER2+");
  });

  it.each(["HER2+", "HER2 +ve", "HER2 pos", "HER2 positive", "HER2-positive", "HER2-", "HER2 -ve", "HER2-ve", "HER2 neg", "HER2 negative", "HER2-seronegative"])("may be the other choice as it is written in \"%s\"", (signed) => {
    const lost = (message: string) => written(lostSigns(message, empty, edited(empty, [need("glioma", /[+p]/.test(signed) ? "HER2+" : "HER2-")]), []));
    const sign = /[+p]/.test(signed) ? "+" : "-";
    expect([lost(`glioma or ${signed} cancer`), lost(`glioma, ${signed} cancer`)]).toEqual(["", `HER2${sign}`]);
  });

  const choice = (message: string, ...terms: string[]) => written(lostSigns(message, empty, edited(empty, [need(...terms)]), []));
  it.each(["patients", "people", "persons", "individuals", "participants", "subjects", "carriers", "cases"])("may be said of %s before the other choice", (people) => {
    expect(choice(`HIV+ ${people} or transplant recipients`, "HIV+", "HIV-positive", "transplant recipients")).toBe("");
    expect(choice(`HIV+ ${people} or pregnant women`, "HIV+", "pregnant women")).toBe("");
    expect(choice(`HIV+ ${people} and/or transplant recipients`, "HIV+", "transplant recipients")).toBe("");
    expect(choice(`HIV+ ${people} and transplant recipients`, "HIV+", "transplant recipients")).toBe("HIV+");
  });
  it.each(["men", "women", "males", "females", "children", "adults", "adolescents", "infants", "girls", "boys", "mothers"])("may be said of %s before a choice that is no such group", (people) => {
    expect(choice(`HIV+ ${people} or transplant recipients`, "HIV+", "transplant recipients")).toBe("");
    // "HIV+ men or pregnant women" may all be HIV+.
    expect(choice(`HIV+ men or pregnant ${people}`, "HIV+", `pregnant ${people}`)).toBe("HIV+");
    expect(choice(`HIV+ patients or pregnant ${people}`, "HIV+", `pregnant ${people}`)).toBe("");
  });
  it.each(["other", "otherwise", "any", "in", "with", "for", "those", "people", "patients"])("may be one of two choices with a \"%s\" between them", (word) => {
    expect(choice(`HIV+ or ${word} immunocompromised adults`, "HIV+", "immunocompromised")).toBe("");
    // Up to three such words, and no others.
    expect(choice(`HIV+ or in those ${word} immunocompromised adults`, "HIV+", "immunocompromised")).toBe("");
    expect(choice(`HIV+ or in those with ${word} immunocompromised adults`, "HIV+", "immunocompromised")).toBe("HIV+");
    expect(choice(`HIV+ or maybe ${word} immunocompromised adults`, "HIV+", "immunocompromised")).toBe("HIV+");
  });
  it("may be one of several choices, wherever it stands", () => {
    const all = ["PD-L1+", "MSI-H", "TMB-high"];
    const orders = [[0, 1, 2], [1, 0, 2], [1, 2, 0]].map((order) => order.map((at) => all[at]));
    for (const [first, second, third] of orders) {
      const lists = [", |, or ", ", | or ", "/| or ", " or | or ", ",|, or ", " and/or | and/or "].map((links) => links.split("|")).map(([one, two]) => `${first}${one}${second}${two}${third} tumours`);
      expect(lists.filter((message) => choice(message, ...all) !== "")).toEqual([]);
      // Of different things only an "or" makes a choice.
      expect([choice(`${first}, ${second} and ${third} tumours`, ...all), choice(`${first}, ${second}, ${third} tumours`, ...all)]).toEqual(["PD-L1+", "PD-L1+"]);
    }
    // Kinds of one name are always choices.
    const kinds = ["HER2+", "HER2-low", "HER2-ultralow"];
    expect(["HER2+, HER2-low and HER2-ultralow", "HER2-low, HER2+, HER2-ultralow", "HER2-ultralow, HER2-low, and HER2+", "HER2-low, HER2-ultralow, or HER2+", "HER2+/HER2-low/HER2-ultralow"].filter((message) => choice(`${message} cancer`, ...kinds) !== "")).toEqual([]);
    expect(choice("HIV+, diabetic or malnourished TB patients", "HIV+", "diabetic", "diabetes", "malnourished")).toBe("");
  });

  it("is denied by a \"not\" right before it, and then the other one may be searched", () => {
    const other = (message: string) => written(lostSigns(message, empty, edited(empty, [need("glioma"), need("ER-", "ER-negative")]), []));
    const denials = ["no", "not", "non", "without", "exclude", "excluding", "other than", "except", "except for", "don't want", "isn\u2019t"];
    expect(denials.filter((words) => other(`glioma, ${words} ER+`) !== "" || other(`glioma, ${words} ER-positive`) !== "")).toEqual([]);
    const small = ["the", "any", "those", "these", "just", "only", "in", "with", "for", "who", "are", "is", "want", "need", "a", "an"];
    expect(small.filter((word) => other(`glioma, not ${word} ER+`) !== "")).toEqual([]);
    expect([other("glioma, not in those with ER+"), other("glioma, not in those who are ER+"), other("glioma, not surgery ER+"), other("glioma, nothing ER+"), other("glioma, ER+")]).toEqual(["", "ER+", "ER+", "ER+", "ER+"]);
    // For what takes a topic out of a search it is not enough.
    expect(["skip", "omit", "switch", "replace", "remove", "ignore", "drop"].filter((word) => other(`glioma, ${word} ER+`) !== "ER+")).toEqual([]);
  });
  it.each(["uninfected", "noninfected", "non-infected", "noncarrier", "noncarriers", "non-carrier", "non-carriers", "unmutated", "wild-type", "wildtype", "wild type"])("may be absent in others: %s", (word) => {
    const found = (message: string) => written(lostSigns(message, empty, edited(empty, [need("HIV+"), need("HIV-negative")]), []));
    expect([found(`HIV+ men and ${word} controls`), found("HIV+ men and other controls")]).toEqual(["", "HIV+"]);
  });

  it("is not what a word behind it is called", () => {
    const own = (
      "predictive airway pressure pressures expiratory end-expiratory endexpiratory inspiratory feedback affect affectivity symptom symptoms scale scales subscale subscales effect effects impact impacts " +
      "association associations correlation correlations attitude attitudes emotion emotions energy nitrogen charge charges reinforcement regulator regulators regulation selection likelihood score scores"
    ).split(" ");
    for (const word of ["positive", "negative"]) {
      const lost = (rest: string, ...terms: string[]) => written(lostSigns(`MRI ${word} ${rest} of cancer`, empty, edited(empty, [need("cancer"), need(...terms)]), []));
      expect(own.filter((noun) => lost(noun, "MRI", `${word} ${noun}`, `MRI ${word} ${noun}`) !== "")).toEqual([]);
      // Nor is it a sign for the model to add, and behind a hyphen it is one.
      const sign = word === "positive" ? "+" : "-";
      expect(own.filter((noun) => lost(noun, `MRI-${word}`) !== `MRI${sign}`)).toEqual([]);
      expect([lost("findings", "MRI"), lost("predictivex", "MRI")]).toEqual([`MRI${sign}`, `MRI${sign}`]);
      expect(written(lostSigns(`MRI-${word} symptoms`, empty, edited(empty, [need("MRI symptoms")]), []))).toBe(`MRI${sign}`);
      expect(written(lostSigns(`MRI ${word} Predictive Value`, empty, edited(empty, [need("MRI")]), []))).toBe("");
    }
    // Both words may stand before it, or a hyphen.
    for (const [both, other] of ["positive and negative", "negative and positive", "positive or negative", "positive & negative", "positive/negative", "positive / negative"].map((words) => [words, words.startsWith("p") ? "+" : "-"])) {
      const lost = (rest: string, ...terms: string[]) => written(lostSigns(`MRI ${both} ${rest} in cancer`, empty, edited(empty, [need("cancer"), need(...terms)]), []));
      expect([both, lost("predictive value", "MRI"), lost("symptoms", "MRI"), lost("findings", "MRI")]).toEqual([both, "", "", `MRI${other}`]);
      expect([both, lost("predictive value", `MRI-${other === "+" ? "positive" : "negative"}`)]).toEqual([both, `MRI${other}`]);
    }
    expect(written(lostSigns("COPD positive-pressure ventilation", empty, edited(empty, [need("COPD"), need("ventilation")]), []))).toBe("");
    // "Mutation effects" still says that there is a mutation.
    expect(written(lostSigns("EGFR mutation effects", empty, edited(empty, [need("EGFR+")]), []))).toBe("");
  });

  it.each([["positive", "+"], ["negative", "-"], ["pos", "+"], ["neg", "-"]])("may be the word %s", (word, sign) => {
    for (const typed of [`ER ${word} cancer`, `ER-${word} cancer`]) {
      expect(written(lostSigns(typed, empty, edited(empty, [need(`ER-${word}`, `ER ${word}`), need("cancer")]), []))).toBe("");
      expect(written(lostSigns(typed, empty, edited(empty, [need("ER"), need("cancer")]), []))).toBe(`ER${sign}`);
    }
  });

  it("may be called by either form of a receptor", () => {
    for (const [typed, term] of [["hormone receptor", "hormone receptors"], ["hormone-receptor", "hormone receptor"], ["hormone receptor", "hormone-receptor"]]) {
      expect(written(lostSigns(`${typed}-positive cancer`, empty, edited(empty, [need(term)]), []))).toBe("hormone receptor+");
      expect(written(lostSigns(`${typed}-positive cancer`, empty, edited(empty, [need(`${term}-positive`)]), []))).toBe("");
    }
  });

  it.each(["receptor", "receptors", "node", "nodes"])("belongs to %s too, when it is written in words", (name) => {
    const search = (term: string) => edited(empty, [need(term), need("cancer")]);
    expect(written(lostSigns(`${name} positive cancer`, empty, search(`${name}-positive`), []))).toBe("");
    expect(written(lostSigns(`${name} positive cancer`, empty, search(`${name} status`), []))).toBe(`${name}+`);
  });
});

describe("a sign in a follow-up", () => {
  const before = edited(empty, [need("ER+", "ER-positive"), need("breast cancer")]);
  const more = (...texts: string[]): Row => ({ op: "add_alternatives", ref: "c1", alternatives: words(...texts) });
  const instead = (...texts: string[]): Row => ({ op: "replace_concept", ref: "c1", concept: { role: "require", alternatives: words(...texts) } });
  const lost = (message: string, operations: readonly Row[], setAside: readonly string[] = []) => written(lostSigns(message, before, edited(before, operations), setAside));

  it.each<[rule: string, message: string, operations: Row[], lost: string]>([
    ["nothing said about it", "only since 2020", [years], ""],
    ["a further term with it", "more synonyms please", [more("ER+ carcinoma")], ""],
    ["a further term without it", "more synonyms please", [more("ER")], "ER+"],
    ["a further term with the other one", "more synonyms please", [more("ER-")], "ER+"],
    ["a further long name without it", "more synonyms please", [more("estrogen receptor")], "ER+"],
    ["a further long name that was asked for", "also estrogen receptor", [more("estrogen receptor")], ""],
    ["a further long name of which half was asked for", "more names of this receptor", [more("estrogen receptor")], "ER+"],
    ["a further term asked for in another number", "or glioma", [more("gliomas")], ""],
    ["an ordinary further term elsewhere", "more synonyms please", [{ op: "add_alternatives", ref: "c4", alternatives: words("breast carcinoma") }], ""],
    ["the plain name asked for", "not only ER+, all ER tumours", [instead("ER")], ""],
    ["the topic taken out", "drop ER+", [{ op: "remove_concept", ref: "c1" }], ""],
    ["the topic taken out in words that code does not know", "ER+ raus, bitte", [{ op: "remove_concept", ref: "c1" }], ""],
    ["the other one allowed", "or ER- tumours", [more("ER-")], ""],
    ["the other one asked for", "make it ER-", [instead("ER-", "ER-negative")], ""],
    ["the other one asked for, and nothing done", "make it ER-", [years], "ER-"],
    ["the other one asked for as well", "also ER- tumours", [more("ER-")], ""],
    ["repeated, and there already", "also ER+ since 2020", [years], ""],
    ["repeated, and then only in words", "again ER+ cancer", [instead("ER-positive")], "ER+"],
    ["a further long name asked for in another order", "also the receptor status of estrogen", [more("estrogen receptor status")], ""],
    ["a new one kept", "and HER2- ones", [need("HER2-")], ""],
    ["a new one dropped", "and HER2- ones", [need("HER2")], "HER2-"],
    ["a new one dropped in an exclusion", "leave out HER2+", [leaveOut("HER2")], "HER2+"],
    ["another group of the same name asked for", "also ER-low tumours", [more("ER-low", "ER low")], ""],
    ["another group of the same name not asked for", "more synonyms please", [more("ER-low")], "ER+"],
    ["the plain name in another topic", "and response to treatment", [need("treatment response", "ER down-regulation")], ""],
    ["the plain name in an exclusion", "and leave out reviews", [leaveOut("ER review")], "ER+"],
  ])("%s: %s", (_, message, operations, expected) => {
    expect(lost(message, operations)).toBe(expected);
  });

  describe("when something else goes or comes", () => {
    const gone: Row = { op: "remove_concept", ref: "c1" };
    it("stands there in words already", () => {
      const said = edited(empty, [need("ER-positive")]);
      const lostIn = (message: string, ...operations: Row[]) => written(lostSigns(message, said, edited(said, operations), []));
      expect(lostIn("only ER+ since 2020", years)).toBe("");
      // Something else was done instead.
      expect(lostIn("remove ER+, add glioma", need("glioma"))).toBe("ER+");
    });
    it("is not given up by a new search that asks for it", () => {
      expect(lost("New search: ER+ glioma", [{ op: "reset" }, need("glioma")])).toBe("ER+");
      expect(lost("New search: ER+ glioma", [{ op: "reset" }, need("ER+"), need("glioma")])).toBe("");
      expect(lost("keep ER+ but replace breast cancer with glioma", [gone, { op: "replace_concept", ref: "c4", concept: { role: "require", alternatives: words("glioma") } }])).toBe("ER+");
      expect(lost("ER-positive glioma now", [gone, need("glioma")])).toBe("ER+");
    });
    it.each(["remove", "delete", "drop", "omit", "skip", "forget", "ignore", "exclude", "excluding", "without", "not", "no longer", "instead of", "rather than", "replace", "replacing", "swap", "switch", "change", "widen", "broaden", "undo", "leave out", "take out", "get rid of", "I don't", "we can\u2019t"])("goes when the message says so: %s", (word) => {
      for (const between of ["", "the ", "this old topic "]) expect([between, lost(`glioma, ${word} ${between}ER+ cancer`, [gone, need("glioma")])]).toEqual([between, ""]);
      expect(lost(`glioma, ${word} this very old topic ER+`, [gone, need("glioma")])).toBe("ER+");
      expect(lost(`glioma, ${word} ER-positive cancer`, [gone, need("glioma")])).toBe("");
    });
    it.each([
      "PR+, no ER+", "PR+, no the ER+", "no more ER+, PR+ now", "move on from ER+ to PR+", "from the ER+ to PR+ please", "PR+ in place of ER+", "scrap ER+ and use PR+", "ditch ER+ for PR+",
      "substitute PR+ for ER+", "exchange PR+ for the ER+", "I said ER+ but PR+ is right", "i wrote ER+, it is PR+", "ER+ out, PR+ in", "take ER+ out and put PR+ in", "ER+ is a typo, PR+", "ER+ was a typo, PR+",
      "ER+ was a mistake, PR+", "ER+ is wrong, PR+", "ER+ -> PR+", "ER+->PR+", "ER+ \u2192 PR+", "ER+\u2192PR+", "PR+, not just ER+", "PR+, not limited to ER+",
    ])("goes in other words: %s", (message) => {
      expect(lost(message, [instead("PR+", "PR-positive")])).toBe("");
      // In a first search it was never there, and the other one of its own name is another matter.
      expect(written(lostSigns(message, empty, edited(empty, [need("PR+")]), []))).toBe("ER+");
    });
    it("goes for the other one of its name, if it was there", () => {
      const message = "ER+ was a typo, negative please";
      expect(lost(message, [instead("ER-", "ER-negative")])).toBe("");
      expect(written(lostSigns(message, empty, edited(empty, [need("ER-", "ER-negative")]), []))).toBe("ER+");
      expect(written(lostSigns(message, empty, edited(empty, [need("ER+", "ER-")]), []))).toBe("ER+");
    });
    it("stays when they say something else", () => {
      for (const message of ["PR+ and ER+", "ER+ in, PR+ too", "nothing new on ER+, PR+ too", "ER+ is a marker, PR+", "I like ER+, PR+"]) expect([message, lost(message, [instead("PR+")])]).toEqual([message, "ER+"]);
    });
    it("goes when the message says so behind it", () => {
      const behind = ["is", "was", "are", "were"].flatMap((verb) => [`${verb} too narrow`, `${verb} not needed`, `${verb} no help`, `${verb}n't needed`, `${verb}n\u2019t needed`]);
      expect(behind.filter((words) => lost(`ER+ ${words}, add glioma`, [gone, need("glioma")]) !== "")).toEqual([]);
      expect(lost("ER+ is my topic, add glioma", [gone, need("glioma")])).toBe("ER+");
    });
    it.each(["instead", "swap", "switch", "replace", "change", "meant"])("does not stay beside the other one: %s", (word) => {
      for (const operations of [[more("ER-")], [need("ER-")]]) expect(lost(`ER- tumours, ${word}`, operations)).toBe("ER-");
      expect(lost(`ER- tumours, ${word}`, [instead("ER-", "ER-negative")])).toBe("");
      expect(lost(`ER-negative tumours, ${word}`, [more("ER-negative")])).toBe("ER-");
      expect(lost(`${word[0].toUpperCase()}${word.slice(1)}: ER- tumours`, [more("ER-")])).toBe("ER-");
      // Two that are both new do not take each other's place.
      expect(lost(`PR+ and PR- tumours, ${word}`, [need("PR+", "PR-")])).toBe("");
    });
    it.each(["also", "both", "too", "as well", "include", "add"])("stays beside the other one when both are asked for: %s", (word) => {
      for (const written of [word, `${word[0].toUpperCase()}${word.slice(1)}`]) expect(lost(`change it: ${written} ER- tumours`, [more("ER-")])).toBe("");
    });
    it("does not stay beside the other one in a change from one to the other", () => {
      for (const message of ["from ER+ to ER-", "go from the ER+ to ER- tumours"]) expect([lost(message, [more("ER-")]), lost(message, [instead("ER-", "ER-negative")])]).toEqual(["ER-", ""]);
    });
    it("is not repeated in vain", () => {
      const both = edited(before, [more("ER-")]);
      expect(written(lostSigns("ER- instead", both, edited(both, [years]), []))).toBe("");
    });
  });

  describe("when the search has the plain name already", () => {
    const plain = edited(empty, [need("HIV"), need("women")]);
    const signed = edited(empty, [need("HIV-positive", "HIV+"), need("women")]);
    const lostIn = (state: SearchState, message: string, ...operations: Row[]) => written(lostSigns(message, state, edited(state, operations), []));
    const into = (...texts: string[]): Row => ({ op: "replace_concept", ref: "c1", concept: { role: "require", alternatives: words(...texts) } });
    it.each(["HIV+", "HIV-positive", "HIV positive", "HIV (positive)", "HIV+ve"])("is not dropped beside another change: %s", (typed) => {
      expect(lostIn(plain, `only ${typed} ones since 2020`, years)).toBe("HIV+");
      expect(lostIn(plain, `only ${typed} ones with depression`, need("depression"))).toBe("HIV+");
      expect(lostIn(plain, `only ${typed} ones since 2020`, into("HIV-positive", "HIV+"), years)).toBe("");
      // It is there already, as a sign and in words.
      expect(lostIn(signed, `the ${typed} ones since 2020`, years)).toBe("");
      expect(lostIn(signed, `the ${typed} ones with depression`, need("depression"))).toBe("");
    });
    it("goes with its name", () => {
      const gone: Row = { op: "remove_concept", ref: "c1" };
      for (const state of [plain, signed]) {
        // Without a new term nothing has to say so.
        expect([lostIn(state, "HIV-positiv raus bitte", gone), lostIn(state, "HIV positiv raus bitte", gone)]).toEqual(["", ""]);
        expect([lostIn(state, "depression instead of HIV-positive", into("depression")), lostIn(state, "depression instead of HIV positive", into("depression"))]).toEqual(["", ""]);
        expect([lostIn(state, "depression in HIV-positive", into("depression")), lostIn(state, "depression in HIV positive", into("depression"))]).toEqual(["HIV+", "HIV+"]);
      }
    });
    it("goes while the plain name stays", () => {
      const both = edited(empty, [need("HIV-positive"), need("HIV testing")]);
      expect(lostIn(both, "depression instead of HIV-positive", into("depression"))).toBe("");
      expect(lostIn(both, "depression in HIV-positive", into("depression"))).toBe("HIV+");
    });
    it("is not replaced by nothing", () => {
      const other = edited(empty, [need("er-"), need("women")]);
      expect([lostIn(other, "er positive instead", years), lostIn(other, "er positive instead", into("er+"))]).toEqual(["er+", ""]);
    });
  });
  it("is read in a term as in words when it is written with a blank", () => {
    const sepsis = edited(empty, [need("Gram+ sepsis")]);
    const into = (...texts: string[]) => edited(sepsis, [{ op: "replace_concept", ref: "c1", concept: { role: "require", alternatives: words(...texts) } }]);
    expect(written(lostSigns("other words for it, please", sepsis, into("gram positive sepsis", "sepsis"), []))).toBe("Gram+");
    expect(written(lostSigns("other words for it, please", sepsis, into("gram positive sepsis", "gram positive bacteraemia"), []))).toBe("");
  });

  it("narrows nothing in a concept that already has a plain term", () => {
    const plain = edited(empty, [need("breast cancer"), leaveOut("reviews")]);
    const into = (ref: string, message: string) => written(lostSigns(message, plain, edited(plain, [{ op: "add_alternatives", ref, alternatives: words("ER+ breast cancer") }]), []));
    for (const sign of ["+", "-positive", " positive"]) expect(["only", "Only", "just", "limit it to", "restricted to", "narrow it down to", "focus on", "the ones with", "The ONES with"].map((wish) => into("c1", `${wish} ER${sign} breast cancer`))).toEqual(Array(9).fill("ER+"));
    // The words of a term may be an ordinary one and a sign.
    const nodes = written(lostSigns("only node-positive breast cancer", plain, edited(plain, [{ op: "add_alternatives", ref: "c1", alternatives: words("node positive") }]), []));
    expect(nodes).toBe("node+");
    // To add them, or to leave them out as well, it is right.
    expect([into("c1", "or ER+ breast cancer"), into("c1", "or ER-positive breast cancer"), into("c3", "only leave out ER+ breast cancer"), into("c1", "also the ones with ER+ breast cancer")]).toEqual(["", "", "", ""]);
  });

  it.each(["also", "both", "too", "as well", "include", "add", "widen", "broaden", "expand", "extend"])("lets in what the user asks for with its other names: %s", (wish) => {
    const cells = edited(empty, [need("CD8+ T cells", "CD8-positive T cells"), need("melanoma")]);
    const add = (message: string, ...texts: string[]) => written(lostSigns(message, cells, edited(cells, [{ op: "add_alternatives", ref: "c1", alternatives: words(...texts) }]), []));
    expect(add(`${wish}: NK cells`, "NK cells", "natural killer cells")).toBe("");
    // But not the rest of what has the sign, and nothing without the words of the user.
    expect(add(`${wish}: NK cells`, "NK cells", "T cells")).toBe("CD8+");
    expect(add(`${wish}: more of them`, "natural killer cells")).toBe("CD8+");
    expect(add("NK cells", "NK cells", "natural killer cells")).toBe("CD8+");
  });
  it("lets in the other names of what is asked for beside it", () => {
    const cells = edited(empty, [need("CD8+ T cells", "CD8-positive T cells"), need("melanoma")]);
    const add = (...texts: string[]) => written(lostSigns("NK cells, not just CD8+ T cells", cells, edited(cells, [{ op: "add_alternatives", ref: "c1", alternatives: words(...texts) }]), []));
    // "Not just CD8+ T cells" are T cells of any kind.
    expect([add("NK cells", "natural killer cells"), add("NK cells", "T cells"), add("natural killer cells")]).toEqual(["", "", "CD8+"]);
  });
  it("is no wish to narrow in a \"not only\"", () => {
    const lupus = edited(empty, [need("lupus")]);
    const add = (message: string) => written(lostSigns(message, lupus, edited(lupus, [{ op: "add_alternatives", ref: "c1", alternatives: words("ANCA+ vasculitis", "ANCA-positive vasculitis") }]), []));
    expect([add("not only lupus, ANCA+ vasculitis"), add("not just lupus, ANCA+ vasculitis"), add("only ANCA+ vasculitis"), add("just ANCA+ vasculitis")]).toEqual(["", "", "ANCA+", "ANCA+"]);
  });
  it.each(["not just", "not only", "not necessarily", "not limited to", "not restricted to", "needn't be limited to", "needn\u2019t be restricted to"])("is given up by \"%s\"", (words) => {
    for (const small of ["", "the ", "in ", "for ", "to ", "those ", "with ", "in those "]) {
      const message = `any breast cancer, ${words} ${small}ER+`;
      expect([message, lost(message, [{ op: "remove_concept", ref: "c1" }]), lost(message, [instead("breast cancer", "ER+ breast cancer")])]).toEqual([message, "", ""]);
    }
    expect(lost(`any breast cancer, ${words} surgery and then drugs for ER+`, [instead("glioma")])).toBe("ER+");
  });

  it("is about what the change adds", () => {
    const mixed = edited(empty, [need("glioma", "ER-positive")]);
    const add = (text: string) => written(lostSigns("only since 2020, also ER-positive gliomas", mixed, edited(mixed, [{ op: "add_alternatives", ref: "c1", alternatives: words(text) }]), []));
    expect([add("glioblastoma"), add("ER-positive glioma")]).toEqual(["", "ER+"]);
    const signed = edited(empty, [need("glioma", "ER+")]);
    expect(written(lostSigns("more synonyms please", signed, edited(signed, [{ op: "add_alternatives", ref: "c1", alternatives: words("ER+ gliomas") }]), []))).toBe("");
  });

  it.each([0, 1])("is not lost when it was set aside or asked about, at position %i", (position) => {
    const aside = (words: string) => (position === 0 ? [words, "the first authors"] : ["the first authors", words]);
    expect(lost("how many are PR+?", [years], aside("PR+ share"))).toBe("");
    expect(lost("how many are PR+?", [years], aside("Do you mean PR-positive tumours?"))).toBe("");
    expect(lost("how many are PR+?", [years], aside("PR- share"))).toBe("PR+");
    expect(lost("how many are PR+?", [years], aside("PR share"))).toBe("PR+");
  });

  it("reads what was set aside in the same way at every position", () => {
    // The position was once passed on as an option, and only names that do not look like one show it.
    const [first, second] = [["amyloid positive patients", "x"], ["x", "amyloid positive patients"]].map((aside) => lost("amyloid+ patients", [years], aside));
    expect(second).toBe(first);
  });
});

describe("names that make a search slow", () => {
  it.each([
    ["HER2-", 1],
    ["HER2- breast cancer", 1],
    ["CD45RA- T cells", 1],
    ["PD-L1-", 1],
    ["CD3- CD19-", 2],
    ["HER2 (-) tumours", 1],
    ["BRCA1/2-", 1],
    ["ER-", 0],
    ["HER2+", 0],
    ["HER2", 0],
    ["HER2-negative", 0],
  ])("%s has %i, in a message as in a search", (text, count) => {
    expect(slowNamesIn(edited(empty, [need(text)]))).toHaveLength(count);
    expect(slowNamesInMessage(text)).toHaveLength(count);
  });

  it("are named, in every term of every concept, excluded ones too", () => {
    expect(slowNamesIn(edited(empty, [need("HER2-", "PD-L1- tumour", "CD8 (-)"), leaveOut("BRCA1/2-", "ER-", "CD3- CD19(-)")]))).toEqual(["HER2-", "PD-L1-", "CD8-", "BRCA1/2-", "CD3-", "CD19-"]);
    expect(slowNamesInMessage("HER2- or PD-L1- tumours, ER- ones and BRCA1/2- women")).toEqual(["HER2-", "PD-L1-", "BRCA1/2-"]);
    expect(slowNamesIn(empty)).toEqual([]);
  });
});

it.each(["A1-, ", "HER2- und ", "HER2+ patients or ", "HER2- and CD8-low ", "no HER2+ ", "not just HER2+ ", "HER2+/HER2- ", "not ER+ ", "ER+ or ", "HER2-low, ", "HER 2 ( + ) ", "HLA-B*57:01", "1.2.3:4*5", "MRI negative predictive ", "ER - ", "ER- and ", "ER, ", "CD4-,PR(", "HER2-(", "A-/", "a-", "a.", "A", "1/", "by A ", "ve ", "+", "\u2295", "x, ", "(", " ", "\n"])("a long message stays fast: %s, again and again", (unit) => {
  const message = `${unit.repeat(1_000)}`.slice(0, 1_000);
  const start = performance.now();
  unclearSigns(message);
  signedNames(message);
  lostSigns(message, empty, empty, [message.slice(0, 200)]);
  // It takes less than 10 ms. The bound only has to tell that from work that grows with the square of the length or worse.
  expect(performance.now() - start).toBeLessThan(250);
});
