/**
 * AI-ORGANIZATION-LIMITS-001A — deterministic synthetic academic libraries.
 *
 * Test data only: this module is not imported by the function, so it is outside
 * the deployable closure. Every value is synthetic. Names are assembled from a
 * fixed vocabulary with a seeded PRNG, so the same call always yields the same
 * library, and the abstract was written for these tests (it reproduces no
 * published abstract).
 *
 * The shapes are the ones a heavy academic library really has: short single
 * concepts, compound "concept — population" / "concept: outcome" labels,
 * workflow labels, Projects named after theses, reviews and grants, and about
 * 70% of Projects carrying an ordinary one-sentence description. At 2,000 Tags
 * and 500 Projects, Tag names average ~29 characters and descriptions ~104.
 */

import type { OwnedProject, OwnedTag, PaperDraft } from "../../contract.ts";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOPICS = [
  "Insulin resistance", "Type 2 diabetes", "Type 1 diabetes", "Gut microbiome", "Sarcopenia",
  "Resistance training", "Protein supplementation", "Hypertension", "Atrial fibrillation",
  "Heart failure", "Chronic kidney disease", "Fatty liver disease", "Obesity", "Bariatric surgery",
  "Intermittent fasting", "Ketogenic diet", "Mediterranean diet", "Vitamin D", "Omega-3 fatty acids",
  "Creatine", "Caffeine", "Sleep deprivation", "Circadian rhythm", "Depression", "Anxiety disorders",
  "Cognitive decline", "Alzheimer's disease", "Parkinson's disease", "Stroke rehabilitation",
  "Breast cancer", "Colorectal cancer", "Prostate cancer", "Lung cancer", "Immunotherapy",
  "CAR-T therapy", "Sepsis", "COVID-19", "Long COVID", "Influenza vaccination",
  "Antimicrobial resistance", "Asthma", "COPD", "Osteoporosis", "Osteoarthritis", "Low back pain",
  "ACL reconstruction", "Concussion", "Gestational diabetes", "Preterm birth", "Breastfeeding",
  "Childhood obesity", "Adolescent mental health", "Physical activity", "Sedentary behaviour",
  "VO2max", "High-intensity interval training", "Endurance training", "Muscle protein synthesis",
  "Mitochondrial function", "Systemic inflammation", "Oxidative stress", "Telomere length",
  "Epigenetics", "Genome-wide association", "Polygenic risk scores", "Machine learning",
  "Natural language processing", "Wearable sensors", "Digital health", "Telemedicine",
  "Health economics", "Cost-effectiveness", "Health policy", "Health equity",
  "Social determinants of health", "Food insecurity", "Ultra-processed foods", "Sugar-sweetened beverages",
  "Dietary fibre", "Plant-based diets", "Red meat intake", "Alcohol consumption", "Smoking cessation",
  "E-cigarettes", "Air pollution", "Heat exposure", "Climate change and health", "Urban green space",
  "Shift work", "Occupational stress", "Burnout", "Loneliness", "Social isolation", "Frailty",
  "Polypharmacy", "Deprescribing", "Statins", "SGLT2 inhibitors", "GLP-1 receptor agonists",
  "Metformin", "Aspirin", "Anticoagulation", "Beta blockers", "Antidepressants", "Psilocybin",
  "Cannabis", "Opioid use disorder", "Chronic pain", "Fibromyalgia", "Migraine", "Epilepsy",
  "Multiple sclerosis", "Rheumatoid arthritis", "Lupus", "Psoriasis", "Atopic dermatitis",
  "Inflammatory bowel disease", "Coeliac disease", "Irritable bowel syndrome", "Helicobacter pylori",
  "Hepatitis C", "HIV prevention", "Tuberculosis", "Malaria", "Dengue", "Vaccine hesitancy",
  "Antibiotic stewardship", "Hospital-acquired infection", "Surgical site infection",
  "Perioperative care", "Anaesthesia", "Enhanced recovery after surgery", "Intensive care",
  "Mechanical ventilation", "Delirium", "Palliative care", "Advance care planning",
  "Patient-reported outcomes", "Shared decision-making", "Health literacy", "Medication adherence",
  "Implementation science", "Quality improvement", "Clinical decision support",
  "Electronic health records", "Diagnostic imaging", "Point-of-care ultrasound", "Biomarkers",
  "Continuous glucose monitoring", "Blood lipids", "Uric acid", "Iron deficiency", "Anaemia",
  "Thyroid function", "Testosterone", "Menopause", "Polycystic ovary syndrome", "Fertility",
];

const METHODS = [
  "Randomized controlled trial", "Systematic review", "Meta-analysis", "Cohort study",
  "Case-control study", "Cross-sectional study", "Qualitative study", "Mixed methods",
  "Narrative review", "Scoping review", "Umbrella review", "Network meta-analysis", "Pilot study",
  "Feasibility study", "Animal model", "In vitro study", "Mendelian randomization",
  "Secondary analysis", "Study protocol", "Clinical guideline", "Consensus statement",
  "Case report", "Diagnostic accuracy", "Prognostic model", "Economic evaluation",
];

const POPULATIONS = [
  "Older adults", "Athletes", "Children", "Adolescents", "Postmenopausal women", "Pregnant women",
  "Veterans", "ICU patients", "Primary care", "Low-income countries", "Military personnel",
  "Nursing home residents", "Healthy volunteers", "Elite cyclists", "Recreational runners",
  "People with HIV", "Students", "Shift workers", "Rural communities", "Indigenous populations",
  "Cancer survivors", "Dialysis patients", "Transplant recipients", "Infants", "Twins",
];

const OUTCOMES = [
  "Mortality", "HbA1c", "Body composition", "Lean mass", "Blood pressure", "Quality of life",
  "Hospital readmission", "Falls", "Grip strength", "Cognitive function", "Insulin sensitivity",
  "Weight loss", "Recurrence", "Adverse events", "Length of stay", "Return to sport",
  "Pain intensity", "Sleep quality", "Adherence", "Healthcare costs",
];

const WORKFLOW = [
  "To read", "Read", "Key paper", "Cite in thesis", "Chapter 1", "Chapter 2", "Chapter 3",
  "Chapter 4", "Reviewer 2 asked", "Methods reference", "Needs full text", "Supplementary data",
  "Contradictory findings", "Grant 2026", "Journal club", "Teaching", "Preprint", "Retracted",
  "Follow up", "Supervisor recommended", "High risk of bias", "Low risk of bias", "Excluded",
  "Included", "Screening round 1", "Screening round 2", "Data extracted", "Figure idea",
  "Background reading", "Discussion section",
];

const DATASETS = ["NHANES", "UK Biobank", "PREDIMED", "WHI", "ARIC", "Framingham", "MESA", "EPIC"];

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)];
}

/** `count` unique Tag names, unique case-insensitively as the database requires. */
export function academicTagNames(count: number, seed = 1): string[] {
  const rng = mulberry32(seed);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const key = name.toLowerCase();
    if (seen.has(key) || out.length >= count) return;
    seen.add(key);
    out.push(name);
  };
  for (const list of [WORKFLOW, METHODS, TOPICS, POPULATIONS, OUTCOMES]) {
    for (const name of list) add(name);
  }
  let guard = 0;
  while (out.length < count) {
    if (++guard > count * 200) throw new Error("tag vocabulary exhausted");
    const roll = rng();
    if (roll < 0.35) add(`${pick(rng, TOPICS)} — ${pick(rng, POPULATIONS)}`);
    else if (roll < 0.65) add(`${pick(rng, TOPICS)}: ${pick(rng, OUTCOMES)}`);
    else if (roll < 0.85) add(`${pick(rng, METHODS)} — ${pick(rng, TOPICS)}`);
    else add(`${pick(rng, DATASETS)} ${pick(rng, TOPICS).toLowerCase()}`);
  }
  return out;
}

const PROJECT_FORMS: Array<(r: () => number) => string> = [
  (r) => `PhD thesis — ${pick(r, TOPICS)}`,
  (r) => `${pick(r, TOPICS)} systematic review`,
  (r) => `Grant: ${pick(r, TOPICS)} in ${pick(r, POPULATIONS).toLowerCase()}`,
  (r) => `${pick(r, TOPICS)} and ${pick(r, TOPICS).toLowerCase()}`,
  (r) => `Lab meeting ${2019 + Math.floor(r() * 8)} — ${pick(r, TOPICS)}`,
  (r) => `${pick(r, POPULATIONS)}: ${pick(r, TOPICS).toLowerCase()}`,
  (r) => `Course reading — ${pick(r, METHODS).toLowerCase()}`,
];

const DESCRIPTION_FORMS: Array<(r: () => number) => string> = [
  (r) =>
    `Papers on ${pick(r, TOPICS).toLowerCase()} in ${pick(r, POPULATIONS).toLowerCase()}, with a focus on ${pick(r, OUTCOMES).toLowerCase()}.`,
  (r) =>
    `Evidence base for the ${pick(r, METHODS).toLowerCase()} on ${pick(r, TOPICS).toLowerCase()}. Includes trials, cohorts and key reviews.`,
  (r) =>
    `Background reading for chapter ${1 + Math.floor(r() * 6)}: ${pick(r, TOPICS).toLowerCase()} and ${pick(r, TOPICS).toLowerCase()}, mainly ${pick(r, OUTCOMES).toLowerCase()} outcomes.`,
  (r) =>
    `Collaboration with the ${pick(r, TOPICS).toLowerCase()} group. Mechanistic and clinical papers relevant to ${pick(r, OUTCOMES).toLowerCase()} in ${pick(r, POPULATIONS).toLowerCase()}.`,
  (r) =>
    `Grant preparation (${2025 + Math.floor(r() * 3)}): prior work on ${pick(r, TOPICS).toLowerCase()}, effect sizes for ${pick(r, OUTCOMES).toLowerCase()}, and methods we may reuse.`,
];

/** `count` unique Projects; `describedShare` of them carry a description. */
export function academicProjects(
  count: number,
  seed = 2,
  describedShare = 0.7,
): Array<{ name: string; description: string | null }> {
  const rng = mulberry32(seed);
  const out: Array<{ name: string; description: string | null }> = [];
  const seen = new Set<string>();
  let guard = 0;
  while (out.length < count) {
    if (++guard > count * 500) throw new Error("project vocabulary exhausted");
    const name = pick(rng, PROJECT_FORMS)(rng);
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description = rng() < describedShare ? pick(rng, DESCRIPTION_FORMS)(rng) : null;
    out.push({ name, description });
  }
  return out;
}

/**
 * Deterministic lowercase RFC 4122 v4-shaped ids. Ids sort in `index` order,
 * so "row N of the database's id order" is simply `index N`.
 */
export function fixtureUuid(prefix: number, index: number): string {
  return `${prefix.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

export const TAG_ID_PREFIX = 0x7a6;
export const PROJECT_ID_PREFIX = 0x9e0;

/** A full owned taxonomy, ids in generation order. */
export function academicLibrary(
  tagCount: number,
  projectCount: number,
  options: { describedShare?: number } = {},
): { tags: OwnedTag[]; projects: OwnedProject[] } {
  const tags = academicTagNames(tagCount).map((name, i) => ({ id: fixtureUuid(TAG_ID_PREFIX, i), name }));
  const projects = academicProjects(projectCount, 2, options.describedShare ?? 0.7).map((p, i) => ({
    id: fixtureUuid(PROJECT_ID_PREFIX, i),
    name: p.name,
    description: p.description,
  }));
  return { tags, projects };
}

/** A realistic synthetic structured abstract (~2,000 characters). */
export const ACADEMIC_ABSTRACT =
  "Background: Older adults lose skeletal muscle mass and strength at a rate that accelerates after " +
  "the seventh decade, and the contribution of dietary protein distribution to this decline remains " +
  "uncertain. We tested whether evenly distributing daily protein intake across three meals, compared " +
  "with a habitual skewed pattern, augments the response to progressive resistance training.\n" +
  "Methods: In this 24-week, parallel-group randomized controlled trial, 142 community-dwelling adults " +
  "aged 65 to 85 years were allocated to an even distribution (0.4 g/kg per meal) or a skewed " +
  "distribution with the same total intake (1.2 g/kg per day), and all participants completed " +
  "supervised resistance training twice weekly. The primary outcome was change in appendicular lean " +
  "mass measured by dual-energy X-ray absorptiometry. Secondary outcomes included knee-extension " +
  "strength, grip strength, gait speed, the Short Physical Performance Battery, and fasting insulin " +
  "sensitivity. Analyses followed the intention-to-treat principle with linear mixed models.\n" +
  "Results: 131 participants (92%) completed the trial. Appendicular lean mass increased in both groups, " +
  "with a between-group difference of 0.21 kg (95% CI 0.04 to 0.38) favouring the even distribution. " +
  "Knee-extension strength improved by 18% and 14% respectively (difference 4%, 95% CI -1% to 9%). " +
  "Changes in grip strength, gait speed and insulin sensitivity did not differ between groups. " +
  "Gastrointestinal complaints were infrequent and similar across arms, and no serious adverse events " +
  "were attributed to the intervention.\n" +
  "Conclusions: Distributing protein evenly across meals modestly enhanced lean-mass gains from " +
  "resistance training in older adults without improving physical function over 24 weeks. Longer trials " +
  "powered for functional outcomes, and trials in frail or hospitalized populations, are warranted.";

export const ACADEMIC_DRAFT: PaperDraft = {
  title:
    "Even versus skewed daily protein distribution combined with resistance training in older adults: a randomized controlled trial",
  abstract: ACADEMIC_ABSTRACT,
  keywords: ["protein distribution", "resistance training", "sarcopenia", "older adults", "lean mass", "DXA"],
  studyType: "Randomized Controlled Trial",
};
