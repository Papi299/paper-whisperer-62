/**
 * Timing of the structured library search on a large synthetic library
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B).
 *
 *   node scripts/library-search/benchmark.mjs [--samples <n>] [--numbers] [--plans <file>]
 *
 * One account owns 10,000 papers, two more own 10,000 and 3,000. The first
 * searches as PostgREST would: role `authenticated`, its own token, row-level
 * security on. Every total is compared with a count made here from the
 * generated records, without the search. Each search also runs before
 * PostgreSQL's statistics know the caller's papers, as right after an import,
 * and with statistics of link tables that had just lost nearly all their rows.
 * With --numbers, every abstract also holds 15 to 30 values, and one more search
 * asks for some of them.
 *
 * Needs an EMPTY local Supabase database with every migration applied, and Node
 * 22.18 or later. It refuses a database that holds an account, commits its rows so
 * that they can be vacuumed and analyzed like stored data, and deletes its
 * accounts, and with them every row, when it ends. Not part of CI: a shared
 * runner's timings say little. No time limit is in effect: psql takes the role
 * without the settings that a login or the Data API would give it.
 */

import { writeFileSync } from "node:fs";
import os from "node:os";

import { readSearchAnswer } from "../../supabase/functions/_shared/librarySearch/answer.ts";
import { percentile } from "../lib/retrieval-metrics.mjs";
import { jsonLiteral, literal, localDatabase } from "./local-database.mjs";

const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SAMPLES = Number(option("--samples", "20"));
const WARM_UP = 3;
const AFTER_IMPORT = 3;
const OWNERS = [["be000000-0000-4000-8000-000000000001", 10_000], ["be000000-0000-4000-8000-000000000002", 10_000], ["be000000-0000-4000-8000-000000000003", 3_000]];
const [SEARCHER, OTHER] = OWNERS.map(([id]) => id);
const OTHERS_PROJECT = "be0000d0-0000-4000-8000-000000000000";

// ── A repeatable library ───────────────────────────────────────────────────
let seed = 20261228;
/** mulberry32: small, and the same everywhere. */
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const below = (n) => Math.floor(random() * n);
const between = (low, high) => low + below(high - low + 1);
const pick = (list) => list[below(list.length)];
const sample = (list, n) => {
  const rest = [...list];
  return Array.from({ length: Math.min(n, rest.length) }, () => rest.splice(below(rest.length), 1)[0]);
};
const capital = (word) => word[0].toUpperCase() + word.slice(1);

/** Made-up words, used with the steep frequencies of real text. */
const VOCABULARY = [...new Set(Array.from({ length: 12_000 }, () =>
  Array.from({ length: between(2, 4) }, () => pick([..."bcdfgklmnprstvz"]) + pick(["a", "e", "i", "o", "u", "ar", "en", "ol"])).join("")))].slice(0, 9_000);
const cumulative = [];
VOCABULARY.reduce((sum, _, i) => (cumulative[i] = sum + 1 / (i + 5)), 0);
const word = () => {
  const target = random() * cumulative.at(-1);
  let [low, high] = [0, cumulative.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cumulative[middle] < target) low = middle + 1;
    else high = middle;
  }
  return VOCABULARY[low];
};
const COMMON = "the of and in to with a for was were that on by as at from is are after during using study patients results group significantly compared".split(" ");
/** How often a topic is planted in a paper. */
const TOPICS = Object.entries({
  semaglutide: 0.03, Ozempic: 0.004, Wegovy: 0.004, liraglutide: 0.02, "GLP-1": 0.05, "GLP-1 receptor agonists": 0.04, "GLP-1RA": 0.01,
  appetite: 0.08, hunger: 0.05, satiety: 0.04, "food intake": 0.06, "energy intake": 0.05, obesity: 0.35, overweight: 0.15, exercise: 0.2,
  "physical activity": 0.12, randomized: 0.2, insulin: 0.25, "type 2 diabetes": 0.2, "weight loss": 0.2, metformin: 0.05, ghrelin: 0.03,
});
/** Values for --numbers, with and without blanks and brackets, as abstracts print them. Each ends with a word, so that none runs into the next one. */
const VALUES = process.argv.includes("--numbers") ? [
  "2.5 mg", "5 mg", "2\u20135 mg", "10 mg", "(0.5 mg) dose", "500 kcal", "1,500 kcal", "HbA1c > 7% before", "HbA1c < 7% after", "BMI \u2265 30 kg", "30\u201335 kg", "p<0.05 for both",
  "p = 0.01 for one", "HR 2.1 (1.2\u20133.4) here", "10 \u00b1 3 points", "\u22122.3 points", "(n=120) adults", "65+ years", "18 years", "12 weeks", "1:2 ratio", "100 nM"] : [];
const HEADINGS = ["Humans", "Male", "Female", "Adult", "Middle Aged", "Aged", "Child", "Adolescent", "Obesity", "Appetite", "Hunger", "Exercise",
  "Diabetes Mellitus, Type 2", "Glucagon-Like Peptide-1 Receptor Agonists", "Weight Loss", "Energy Intake", "Body Mass Index", "Treatment Outcome", "Blood Glucose"];
const RARE_HEADINGS = VOCABULARY.slice(2_000, 5_000).map(capital);
const SUBSTANCES = ["Semaglutide", "Liraglutide", "Insulin", "Blood Glucose", "Ghrelin", "Hypoglycemic Agents"];
const TYPES = [["Journal Article"], ["Journal Article"], ["Journal Article"], ["Journal Article", "Randomized Controlled Trial"], ["Journal Article", "Review"],
  ["Meta-Analysis", "Systematic Review", "Journal Article"], ["Journal Article", "Observational Study"], null];

function paper(owner, n) {
  const planted = TOPICS.filter(([, share]) => random() < share).map(([topic]) => topic);
  const words = (count) => Array.from({ length: count }, () => (random() < 0.28 ? pick(COMMON) : word()));
  // About 230 words on average, as in PubMed; six in a hundred have no abstract.
  const body = words(between(140, 320));
  for (const topic of planted) for (let i = between(1, 3); i > 0; i -= 1) body.splice(below(body.length), 0, topic);
  const values = Array.from({ length: VALUES.length && between(15, 30) }, () => pick(VALUES));
  for (const value of values) body.splice(below(body.length), 0, value);
  return {
    id: `be0000${OWNERS.findIndex(([id]) => id === owner) + 1}0-0000-4000-8000-${String(n).padStart(12, "0")}`,
    owner,
    pmid: 80_000_000 + n,
    title: capital([...words(between(6, 12)), ...planted.filter(() => random() < 0.35)].join(" ")),
    authors: Array.from({ length: between(2, 9) }, () => `${capital(word())} ${pick([..."ABCDEFGHJK"])}`),
    year: random() < 0.02 ? null : between(1990, 2026),
    journal: pick(["Obesity (Silver Spring, Md.)", "Appetite", "Nutrients", "Diabetes Care", "The Lancet"]),
    abstract: random() < 0.06 ? null : body.map((w, i) => (i % 18 === 17 ? `${w}.` : w)).join(" "),
    values,
    keywords: [...sample(planted, 4), ...sample(RARE_HEADINGS, 2)],
    mesh: random() < 0.15 ? [] : [...sample(HEADINGS, between(5, 9)), ...sample(RARE_HEADINGS, 4)],
    substances: sample(SUBSTANCES, below(4)),
    types: pick(TYPES),
    older: n % 5 === 0,
  };
}

// ── What each search must find, counted without it ─────────────────────────
const finds = (term) => new RegExp(`(?<![\\p{L}\\p{N}])${term.split(/[ -]/).join("[ -]?")}(?:s|es)?(?![\\p{L}\\p{N}])`, "iu");
const holds = (p, terms) => terms.some((term) => [p.title, p.abstract ?? "", ...p.keywords, ...p.mesh, ...p.substances].some((text) => finds(term).test(text)));
const has = (p, headings) => headings.some((heading) => p.mesh.includes(heading));
const childOnly = (p) => has(p, ["Child", "Adolescent"]) && !has(p, ["Adult", "Middle Aged", "Aged"]);
const holdsValue = (p, values) => p.abstract !== null && values.some((value) => p.values.includes(value));
/** One of the eight designs, recorded or only mentioned. No other planted word mentions one. */
const anyDesign = (p) => (p.types ?? []).some((type) => type !== "Journal Article") || /randomized/i.test(`${p.title} ${p.abstract ?? ""}`);

let ref = 0;
const concept = (terms, role = "require") =>
  ({ ref: `c${(ref += 1)}`, role, alternatives: terms.map((text) => ({ ref: `a${(ref += 1)}`, text, match: "words", relation: "literal" })) });
const request = (concepts, { limits = {}, size = 25, facets = false, ids = 0 } = {}) =>
  ({ version: 1, scope: { kind: "library" }, concepts, limits, page: { limit: size, offset: 0 }, include: { facets, ordered_ids: ids } });
const DRUG = ["semaglutide", "Ozempic", "Wegovy"];
const HUNGER = ["appetite", "hunger", "satiety", "food intake"];
const FREQUENT = ["obesity", "insulin", "exercise", "weight loss", "type 2 diabetes", "randomized", "overweight", "physical activity", "appetite", "food intake", "hunger", "energy intake"];
const project = (n) => `be0000b0-0000-4000-8000-${String(n).padStart(12, "0")}`;
const everyProject = Array.from({ length: 40 }, (_, i) => project(i + 1));
const DESIGNS = ["randomized_controlled_trial", "clinical_trial", "observational_study", "systematic_review", "meta_analysis", "review", "case_report", "practice_guideline"];
/** Six parts and forty terms: the most the contract admits. */
const forty = (term) => [7, 7, 7, 7, 6, 6].map((size, i) => concept(Array.from({ length: size }, (_, k) => term(i, k))));
const frequent = (i, k) => FREQUENT[(i * 2 + k) % 12];
const holdsFrequent = (p) => [7, 7, 7, 7, 6, 6].every((size, i) => holds(p, Array.from({ length: size }, (_, k) => frequent(i, k))));
const LONG = [...COMMON, ...VOCABULARY].filter((w) => w.length > 5).slice(0, 12);
/**
 * Letters that stand in no text: with the characters of LONG and the comma as many
 * different ones as a request may use. Cherokee capitals, because letters with two
 * cases above U+07FF take longest.
 */
const RARE = Array.from({ length: 100 - new Set([...LONG, ","].join("")).size }, (_, i) => String.fromCodePoint(0x13a0 + i));
/**
 * The slowest permitted terms found: 40 of 25 characters. Each begins with a word
 * that most papers contain, goes on with single letters behind commas and is never
 * found, so every text is read to its end once for each part. All parts are
 * excluded, so every paper that meets the limits is also counted.
 */
let used = 0;
const never = (start, end, letters) => {
  const rest = 25 - start.length - end.length;
  return start + Array.from({ length: rest }, (_, i) => (i % 2 === 0 && i < rest - 1 ? "," : letters[(used += 1) % letters.length])).join("") + end;
};
const slowest = (end, letters, first = []) => [12, 12, 12, 4].map((size) => concept(LONG.slice(0, size).map((start, i) => first[i] ?? never(start, end, letters)), "exclude"));
const SLOWEST = slowest("", RARE);
/**
 * The same with a number, because what stands around a number is checked. With
 * --numbers each part begins with terms that stand in most texts, but only inside other
 * values: 05, 01, 35 kg, 3.4 and 2.3, or the first four where a part has no more. Every
 * new character takes the place of a letter.
 */
const INSIDE_OTHERS = VALUES.length ? ["05", "01", "35 kg", "3.4", "2.3"] : [];
const SLOWEST_NUMBER = slowest(",5", RARE.slice(new Set([...INSIDE_OTHERS.join(""), "5"].filter((c) => !LONG.join("").includes(c))).size), INSIDE_OTHERS);
/** 100 stored keywords to have and 100 not to have. Most are as long as they may be and in no paper. */
const nowhere = (from, count) => Array.from({ length: count }, (_, i) => `${from + i} `.padEnd(300, "nowhere "));
const KNOWN = [...new Set([...HEADINGS, ...SUBSTANCES])];
const KEYWORDS = { include: [...KNOWN, ...nowhere(100, 100 - KNOWN.length)], match: "any", exclude: nowhere(0, 100) };
const SIX_LIMITS = {
  years: { from: 1000, to: 2100 }, indexed_age: { rule: "exclude_child_only" }, notes: { present: false },
  study_design: { designs: DESIGNS, include_unconfirmed: true }, keywords: KEYWORDS, projects: { include: everyProject, match: "any", exclude: [] } };
const holdsKnown = (p) => [...p.keywords, ...p.mesh, ...p.substances].some((entry) => KNOWN.some((keyword) => keyword.toLowerCase() === entry.toLowerCase()));
const meetsSixLimits = (p) => holdsKnown(p) && p.year !== null && !childOnly(p) && anyDesign(p);

const QUERIES = [
  ...(VALUES.length ? [{ name: "doses and comparisons: 3 parts, 7 terms", ask: request([concept(DRUG), concept(["5 mg", "10 mg"]), concept(["HbA1c > 7%", "BMI \u2265 30"])]),
    want: (p) => holds(p, DRUG) && holdsValue(p, ["5 mg", "10 mg"]) && holdsValue(p, ["HbA1c > 7% before", "BMI \u2265 30 kg"]) }] : []),
  { name: "no match", ask: request([concept(["zzzquux"])]), want: () => false },
  { name: "selective: 2 parts, 7 terms, from 2020", ask: request([concept(DRUG), concept(HUNGER)], { limits: { years: { from: 2020, to: null } } }),
    want: (p) => holds(p, DRUG) && holds(p, HUNGER) && p.year !== null && p.year >= 2020 },
  { name: "broad: 1 part, with counts", ask: request([concept(["obesity", "overweight"])], { facets: true }), want: (p) => holds(p, ["obesity", "overweight"]) },
  { name: "complex: 3 parts and an exclusion, 3 limits, counts, 500 ids",
    ask: request([concept(["obesity", "overweight"]), concept(HUNGER), concept(["insulin", "metformin", "ghrelin"]), concept(["liraglutide"], "exclude")], {
      limits: { years: { from: 2000, to: 2024 }, study_design: { designs: ["randomized_controlled_trial", "review"], include_unconfirmed: false }, indexed_age: { rule: "exclude_child_only" } },
      facets: true, ids: 500 }),
    want: (p) => holds(p, ["obesity", "overweight"]) && holds(p, HUNGER) && holds(p, ["insulin", "metformin", "ghrelin"]) && !holds(p, ["liraglutide"]) &&
      p.year !== null && p.year >= 2000 && p.year <= 2024 && (p.types ?? []).some((t) => ["Randomized Controlled Trial", "Review", "Systematic Review"].includes(t)) &&
      !childOnly(p) },
  { name: "limits only: a stored keyword", ask: request([], { limits: { keywords: { include: ["Obesity"], match: "any", exclude: [] } } }),
    want: (p) => [...p.keywords, ...p.mesh, ...p.substances].some((entry) => entry.toLowerCase() === "obesity") },
  { name: "largest: 40 terms, 12 different frequent ones, 5 limits, 100 cards, counts, 500 ids", heavy: true,
    ask: request(forty(frequent), {
      limits: {
        years: { from: 1000, to: 2100 }, indexed_age: { rule: "exclude_child_only" }, notes: { present: false },
        study_design: { designs: DESIGNS, include_unconfirmed: true },
        projects: { include: everyProject, match: "any", exclude: [] } },
      size: 100, facets: true, ids: 500 }),
    want: (p) => holdsFrequent(p) && p.year !== null && !childOnly(p) && anyDesign(p) },
  { name: "largest: the same 40 terms, no limit, 100 cards, counts, 500 ids", heavy: true, ask: request(forty(frequent), { size: 100, facets: true, ids: 500 }), want: holdsFrequent },
  { name: "slowest found: 40 terms with 1,000 characters, 100 of them different, 6 limits with 200 stored keywords, 100 cards, counts, 500 ids", heavy: true,
    ask: request(SLOWEST, { limits: SIX_LIMITS, size: 100, facets: true, ids: 500 }), want: meetsSixLimits },
  { name: `slowest found with numbers: the same, with a 5 at the end of each term${VALUES.length ? ", and up to five in each part that stand only inside other values" : ""}`, heavy: true,
    ask: request(SLOWEST_NUMBER, { limits: SIX_LIMITS, size: 100, facets: true, ids: 500 }), want: meetsSixLimits },
];

// ── Run ────────────────────────────────────────────────────────────────────
const { run } = localDatabase();
if (run("SELECT count(*) FROM auth.users;").lines[0] !== "0") {
  throw new Error("this database holds an account. The benchmark commits rows, so it only runs on an empty one: `supabase db reset --local`.");
}
const papers = OWNERS.flatMap(([owner, count]) => Array.from({ length: count }, (_, i) => paper(owner, i + 1)));
const mine = papers.filter((p) => p.owner === SEARCHER);
const csv = (value) => (value === null ? "" : `"${String(value).replaceAll('"', '""')}"`);
const everyone = OWNERS.map(([id]) => `'${id}'`).join(", ");
const asSearcher = `SET ROLE authenticated;\nSELECT set_config('request.jwt.claims', ${literal(JSON.stringify({ sub: SEARCHER, role: "authenticated" }))}, false) IS NULL;`;
const call = (query) => `SELECT 'ANSWER' || public.search_library_structured(${jsonLiteral(query.ask)}::jsonb)::text;`;
const load = (list) => [
  "COPY public.papers (id, user_id, pmid, title, authors, year, journal, abstract, keywords, mesh_terms, substances, raw_publication_types, raw_study_type) FROM STDIN WITH (FORMAT csv);",
  // Every fifth is an older import, which kept its types as one joined string only.
  ...list.map((p) => [p.id, p.owner, p.pmid, p.title, JSON.stringify(p.authors), p.year, p.journal, p.abstract, JSON.stringify(p.keywords), JSON.stringify(p.mesh),
    JSON.stringify(p.substances), p.types && !p.older ? JSON.stringify(p.types) : null, p.types && p.types.join(", ")].map(csv).join(",")),
  "\\."];
/** The answers and the times of a script that ran with `\\timing on`. */
const measuredIn = (lines, count) => {
  const answers = lines.filter((line) => line.startsWith("ANSWER"));
  const times = lines.filter((line) => line.startsWith("Time: ")).map((line) => Number(line.split(" ")[1])).slice(-count);
  if (answers.length !== count || times.length !== count) throw new Error(`${answers.length} answers and ${times.length} times instead of ${count}`);
  return { answers, times };
};

try {
  run([
    "BEGIN;",
    ...OWNERS.map(([id], i) => `INSERT INTO auth.users (id, email) VALUES ('${id}', 'library-search-benchmark-${i}@example.test');`),
    `INSERT INTO public.assistant_pilot_members (user_id) VALUES ('${SEARCHER}');`,
    ...load(papers.filter((p) => p.owner !== SEARCHER)),
    // 50,000 links of another account, and then only the last paper's. PostgreSQL now
    // knows large tables with next to nothing in them, and may take a read of the
    // whole table for cheaper than one by index.
    `INSERT INTO public.projects (id, user_id, name) VALUES ('${OTHERS_PROJECT}', '${OTHER}', 'Project');`,
    `INSERT INTO public.tags (id, user_id, name) SELECT ('be0000d0-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${OTHER}', 'Tag ' || g FROM generate_series(1, 4) g;`,
    `INSERT INTO public.paper_projects (paper_id, project_id) SELECT id, '${OTHERS_PROJECT}' FROM public.papers WHERE user_id = '${OTHER}' ORDER BY id;`,
    `INSERT INTO public.paper_tags (paper_id, tag_id) SELECT p.id, t.id FROM public.papers p, public.tags t WHERE p.user_id = '${OTHER}' ORDER BY p.id;`,
    "COMMIT;",
    ...["paper_projects", "paper_tags"].map((links) => `DELETE FROM public.${links} WHERE paper_id <> '${papers.filter((p) => p.owner === OTHER).at(-1).id}';`),
    "VACUUM (ANALYZE) public.papers, public.paper_projects, public.paper_tags;",
  ].join("\n"));
  // The caller's papers arrive in one transaction, and the first searches run
  // before it ends, so no statistics can know them yet.
  const imported = measuredIn(run([
    "BEGIN;",
    ...load(mine),
    // Two Projects and four Tags a paper on average.
    `INSERT INTO public.projects (id, user_id, name) SELECT ('be0000b0-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${SEARCHER}', 'Project ' || g FROM generate_series(1, 40) g;`,
    `INSERT INTO public.tags (id, user_id, name) SELECT ('be0000c0-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${SEARCHER}', 'Tag ' || g FROM generate_series(1, 150) g;`,
    "INSERT INTO public.paper_projects (paper_id, project_id) SELECT p.id, ('be0000b0-0000-4000-8000-' || lpad((1 + (n * 7 + k * 13) % 40)::text, 12, '0'))::uuid " +
      `FROM (SELECT id, right(id::text, 12)::int AS n FROM public.papers WHERE user_id = '${SEARCHER}') p, generate_series(0, n % 3) k;`,
    "INSERT INTO public.paper_tags (paper_id, tag_id) SELECT p.id, ('be0000c0-0000-4000-8000-' || lpad((1 + (n * 11 + k * 17) % 150)::text, 12, '0'))::uuid " +
      `FROM (SELECT id, right(id::text, 12)::int AS n FROM public.papers WHERE user_id = '${SEARCHER}') p, generate_series(0, 1 + n % 5) k;`,
    asSearcher,
    "\\timing on",
    ...QUERIES.flatMap((query) => Array(AFTER_IMPORT).fill(call(query))),
    "\\timing off",
    "RESET ROLE;",
    "COMMIT;",
    "VACUUM (ANALYZE) public.papers, public.paper_projects, public.paper_tags, public.projects, public.tags;",
  ].join("\n")).lines, QUERIES.length * AFTER_IMPORT);

  const [version, abstract, joins] = run("SELECT split_part(version(), ' on ', 1);\n" +
    `SELECT round(avg(length(abstract))) || ' (longest ' || max(length(abstract)) || ')' FROM public.papers WHERE user_id = '${SEARCHER}';\n` +
    "SELECT (SELECT count(*) FROM public.paper_projects) || ' and ' || (SELECT count(*) FROM public.paper_tags);").lines;
  console.log(`${version}; ${os.cpus()[0].model}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 2 ** 30)} GB; ${papers.length} papers, ${mine.length} of them the caller's; ` +
    `mean abstract ${abstract} characters; ${joins} Project and Tag links. ${WARM_UP} warm-up calls, then ${SAMPLES} samples (half for the largest); ` +
    `"after import" is the slowest of ${AFTER_IMPORT} calls without statistics.\n`);
  console.log("| Search | Matches | Counted here | First call | Median | p95 | Slowest | After import | Answer |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |");

  let wrong = 0;
  const plans = [];
  for (const [position, query] of QUERIES.entries()) {
    const samples = query.heavy ? Math.ceil(SAMPLES / 2) : SAMPLES;
    const { answers, times } = measuredIn(run([asSearcher, "\\timing on", ...Array(WARM_UP + samples).fill(call(query))].join("\n")).lines, WARM_UP + samples);
    const early = { from: position * AFTER_IMPORT, to: (position + 1) * AFTER_IMPORT };
    const answer = readSearchAnswer(JSON.parse(answers[0].slice(6)));
    const different = new Set([...answers, ...imported.answers.slice(early.from, early.to)]).size;
    if (answer?.status !== "ok" || different !== 1) throw new Error(`${query.name}: ${answer === null ? "the answer does not fit the contract" : `status ${answer.status}`}, ${different} different answers`);
    const expected = mine.filter(query.want).length;
    if (expected !== answer.total) wrong += 1;
    const measured = times.slice(WARM_UP);
    const ms = (value) => `${Math.round(value)} ms`;
    console.log(`| ${[query.name, answer.total, expected, ms(times[0]), ms(percentile(measured, 50)), ms(percentile(measured, 95)), ms(Math.max(...measured)), ms(Math.max(...imported.times.slice(early.from, early.to))), `${(Buffer.byteLength(answers[0]) / 1024).toFixed(1)} KB`].join(" | ")} |`);
    if (process.argv.includes("--plans")) {
      const explained = run(["LOAD 'auto_explain';", "SET auto_explain.log_min_duration = 0;", "SET auto_explain.log_analyze = on;", "SET auto_explain.log_buffers = on;",
        "SET auto_explain.log_nested_statements = on;", "SET client_min_messages = log;", asSearcher, call(query)].join("\n"), "supabase_admin");
      plans.push(`## ${query.name}\n\n${explained.notices}`);
    }
  }
  if (plans.length > 0) writeFileSync(option("--plans"), plans.join("\n\n"));
  console.log(`\n${wrong === 0 ? "Every total agrees." : `${wrong} total(s) DISAGREE.`}`);
  if (wrong > 0) process.exitCode = 1;
} finally {
  run(`DELETE FROM auth.users WHERE id IN (${everyone});`);
  const left = run("SELECT (SELECT count(*) FROM auth.users) + (SELECT count(*) FROM public.papers) + (SELECT count(*) FROM public.paper_tags) + (SELECT count(*) FROM public.assistant_pilot_members);").lines[0];
  console.log(left === "0" ? "The synthetic accounts and all their rows are deleted." : `${left} rows are LEFT; run \`supabase db reset --local\`.`);
}
