/**
 * Retrieval evaluation of the structured library search
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B).
 *
 *   node scripts/library-search/evaluate.mjs [--json <file>]
 *
 * Loads a small synthetic library, runs one written plan per question through
 * the real contract and the real database function as a signed-in tester, and
 * compares the answers with relevance labels written without knowledge of the
 * implementation. data/LABELS.md says who wrote what. No model is called.
 *
 * Needs a local Supabase database with every migration applied and Node 22.18
 * or later. Everything happens in one transaction that is rolled back, so no
 * row stays behind. Not part of CI; scripts/lib/__tests__ checks the arithmetic
 * and that every plan is still a valid plan.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readSearchAnswer } from "../../supabase/functions/_shared/librarySearch/answer.ts";
import { applySearchEdit, createSearch, setLocalLimit, toSearchRequest } from "../../supabase/functions/_shared/librarySearch/state.ts";
import { average, cohensKappa, orderAt10, questionMetrics, RELEVANT_FROM } from "../lib/retrieval-metrics.mjs";
import { actAs, jsonLiteral, literal, localDatabase } from "./local-database.mjs";

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const read = (name) => JSON.parse(readFileSync(path.join(DATA, name), "utf-8"));
const [records, questions, plans, secondJudge] = ["records.json", "questions.json", "plans.json", "second-judge.json"].map(read);

// ── Identities ─────────────────────────────────────────────────────────────
const OWNER = "e7a10000-0000-4000-8000-000000000001";
const id = (kind, n) => `e7a10000-0000-4000-8${kind}00-${String(n).padStart(12, "0")}`;
const names = (field) => [...new Set(records.flatMap((record) => record[field]))].sort();
const idsOf = (kind, values) => new Map(values.map((value, index) => [value, id(kind, index + 1)]));
const papers = idsOf("a", records.map((record) => record.key));
const projects = idsOf("b", names("projects"));
const tags = idsOf("c", names("tags"));
const keyOf = new Map([...papers].map(([key, uuid]) => [uuid, key]));

// ── The limits, read from the records without the search ───────────────────
const DESIGN_TYPES = {
  randomized_controlled_trial: ["Randomized Controlled Trial", "Randomized Controlled Trial, Veterinary", "Pragmatic Clinical Trial"],
  systematic_review: ["Systematic Review"],
  meta_analysis: ["Meta-Analysis", "Network Meta-Analysis"],
  review: ["Review", "Systematic Review", "Scoping Review"],
  case_report: ["Case Reports"],
  practice_guideline: ["Practice Guideline"],
  observational_study: ["Observational Study"],
};
const CHILD = ["Infant, Newborn", "Infant", "Child, Preschool", "Child", "Adolescent"];
const ADULT = ["Young Adult", "Adult", "Middle Aged", "Aged", "Aged, 80 and over"];

/** Whether a record meets a question's limits, by the definitions the judges were given. */
function meetsLimits(record, limits) {
  const has = (wanted, stored) => wanted.some((value) => stored.some((entry) => entry.toLowerCase() === value.toLowerCase()));
  if (limits.year_from !== null && !(record.year !== null && record.year >= limits.year_from)) return false;
  if (limits.year_to !== null && !(record.year !== null && record.year <= limits.year_to)) return false;
  if (limits.design !== null) {
    // An older import has the joined text only; "Randomized Controlled Trial, Veterinary" holds a comma of its own.
    const types = record.raw_publication_types ?? (record.raw_study_type ?? "").replaceAll("Trial, Veterinary", "Trial; Veterinary").split(", ").map((t) => t.replaceAll("; ", ", "));
    if (!DESIGN_TYPES[limits.design]) throw new Error(`no definition for the design ${limits.design}`);
    if (!has(DESIGN_TYPES[limits.design], types)) return false;
  }
  if (limits.age !== null) {
    const headings = record.mesh_terms.map((heading) => heading.split("/")[0]);
    const [child, adult] = [has(CHILD, headings), has(ADULT, headings)];
    const rules = {
      exclude_child_only: !child || adult, exclude_any_child: !child,
      require_adult: adult, require_adult_only: adult && !child, require_child: child,
    };
    if (!rules[limits.age]) return false;
  }
  if (limits.projects !== null && !has(limits.projects, record.projects)) return false;
  if (limits.tags !== null && !has(limits.tags, record.tags)) return false;
  if (limits.keywords !== null && !has(limits.keywords, [...record.keywords, ...record.mesh_terms, ...record.substances])) return false;
  return true;
}

// ── From a plan to a request, as the application will do it ────────────────
/** Every required part with its first term alone. */
const firstTerms = (edit) => ({ ...edit, operations: edit.operations.map((operation) => (operation.op === "add_concept" && operation.concept.role === "require"
  ? { ...operation, concept: { ...operation.concept, alternatives: operation.concept.alternatives.slice(0, 1) } } : operation)) });

function requestFor(question, edit) {
  // The user answers the questions by picking from their own lists, and agrees
  // to search without what no record can answer.
  const accepted = applySearchEdit(createSearch(), { ...edit, questions: [] }, { acceptUnsupported: true });
  let state = accepted.status === "applied" ? accepted.state : createSearch();
  const pick = (limit) => {
    const outcome = setLocalLimit(state, state.revision, limit);
    if (outcome.status !== "applied") throw new Error(`${question.id}: ${JSON.stringify(outcome.issues)}`);
    state = outcome.state;
  };
  const { projects: p, tags: t, keywords: k } = question.limits;
  if (p) pick({ kind: "projects", include: p.map((name) => projects.get(name)), match: "any", exclude: [] });
  if (t) pick({ kind: "tags", include: t.map((name) => tags.get(name)), match: "any", exclude: [] });
  if (k) pick({ kind: "keywords", include: k, match: "any", exclude: [] });
  const request = toSearchRequest(state, { limit: 1, orderedIds: 500 });
  return { state, request: request.status === "ready" ? request.request : null };
}

function prepare(question) {
  const { edit } = plans.find((plan) => plan.id === question.id);
  const asWritten = applySearchEdit(createSearch(), edit);
  if (asWritten.status === "rejected") throw new Error(`${question.id}: the contract rejects its plan (${JSON.stringify(asWritten.issues)})`);
  const { state, request } = requestFor(question, edit);
  // What a practised user would type into today's search box: the same first terms.
  const typed = state.plan.concepts.filter((concept) => concept.role === "require").map((concept) => concept.alternatives[0].text).join(" ");
  return { question, edit, asWritten: asWritten.status, request, bare: requestFor(question, firstTerms(edit)).request, typed };
}

function library() {
  const list = (value) => jsonLiteral(value);
  const text = (value) => (value === null ? "NULL" : literal(value));
  return [
    `INSERT INTO auth.users (id, email) VALUES ('${OWNER}', 'library-search-evaluation@example.test');`,
    `INSERT INTO public.assistant_pilot_members (user_id) VALUES ('${OWNER}');`,
    ...[...projects].map(([name, uuid]) => `INSERT INTO public.projects (id, user_id, name) VALUES ('${uuid}', '${OWNER}', ${literal(name)});`),
    ...[...tags].map(([name, uuid]) => `INSERT INTO public.tags (id, user_id, name) VALUES ('${uuid}', '${OWNER}', ${literal(name)});`),
    // The records name no PMID. Each gets a made-up one, because the search takes an
    // older record's joined types for PubMed's only on a paper that has one.
    ...records.map((r, index) =>
      "INSERT INTO public.papers (id, user_id, pmid, title, abstract, authors, year, journal, keywords, mesh_terms, substances, raw_publication_types, raw_study_type, study_type, notes) VALUES (" +
      [`'${papers.get(r.key)}'`, `'${OWNER}'`, `'${90_000_001 + index}'`, literal(r.title), text(r.abstract), list(r.authors), r.year ?? "NULL", text(r.journal), list(r.keywords),
        list(r.mesh_terms), list(r.substances), list(r.raw_publication_types), text(r.raw_study_type), text(r.study_type), text(r.notes)].join(", ") + ");"),
    ...records.flatMap((r) => [
      ...r.projects.map((name) => `INSERT INTO public.paper_projects (paper_id, project_id) VALUES ('${papers.get(r.key)}', '${projects.get(name)}');`),
      ...r.tags.map((name) => `INSERT INTO public.paper_tags (paper_id, tag_id) VALUES ('${papers.get(r.key)}', '${tags.get(name)}');`),
    ]),
  ].join("\n");
}

// ── Run ────────────────────────────────────────────────────────────────────
const prepared = questions.map(prepare);
const search = (request) => (request === null ? "NULL" : `public.search_library_structured(${jsonLiteral(request)}::jsonb)`);
/**
 * Today's search in the order of its ranks. It leaves the order of equal ranks open, so those come newest first, to give the
 * same result on every run. With an empty box the dashboard searches nothing and lists every paper.
 */
const today = (query) => (query === "" ? `(SELECT json_agg(id ORDER BY insert_order DESC) FROM public.papers WHERE user_id = '${OWNER}')`
  : `(SELECT COALESCE(json_agg(s.paper_id ORDER BY s.rank DESC, p.insert_order DESC), '[]') FROM public.search_papers('${OWNER}', ${literal(query)}) s JOIN public.papers p ON p.id = s.paper_id)`);
const { lines } = localDatabase().run([
  "BEGIN;",
  library(),
  actAs(OWNER),
  ...prepared.map(({ question, request, bare, typed }) =>
    `SELECT json_build_object('id', '${question.id}', 'answer', ${search(request)}, 'bare', ${search(bare)}, ` +
    `'asked', ${today(question.question)}, 'typed', ${today(typed)});`),
  "ROLLBACK;",
].join("\n"));
const answers = new Map(lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)).map((answer) => [answer.id, answer]));

const rows = prepared.map(({ question, edit, asWritten, request, typed }) => {
  const raw = answers.get(question.id);
  if (!raw) throw new Error(`${question.id}: the database gave no answer`);
  const keys = (ids) => ids.map((uuid) => keyOf.get(uuid));
  /** The papers of an answer, read as the application reads it. */
  const papersOf = (value) => {
    if (value === null) return [];
    const answer = readSearchAnswer(value);
    if (answer?.status !== "ok") throw new Error(`${question.id}: ${answer === null ? "the answer does not fit the contract" : `the search answered ${answer.status}`}`);
    if (answer.ordered_ids?.omitted !== 0) throw new Error(`${question.id}: the list of papers is not complete`);
    return keys(answer.ordered_ids.ids);
  };
  const ranked = papersOf(raw.answer);
  const limited = (ids) => keys(ids).filter((key) => meetsLimits(records.find((record) => record.key === key), question.limits));
  return {
    id: question.id, category: question.category, question: question.question, asWritten, typed,
    asksFor: edit.questions.map(({ kind }) => kind), unsupported: edit.unsupported.map(({ kind }) => kind),
    ...questionMetrics(ranked, question.labels), ranked, sorted: orderAt10(ranked, question.labels),
    bare: questionMetrics(papersOf(raw.bare), question.labels),
    outsideLimits: ranked.filter((key) => !meetsLimits(records.find((record) => record.key === key), question.limits)),
    notRelevant: ranked.filter((key) => (question.labels[key] ?? 0) < 1),
    // Today's search has no such limits as a design or an age heading, so its results are given the limits for free.
    asked: questionMetrics(limited(raw.asked), question.labels),
    keywords: questionMetrics(limited(raw.typed), question.labels),
  };
});

// ── Report ─────────────────────────────────────────────────────────────────
const pct = ({ n, mean }) => (mean === null ? "–" : `${mean.toFixed(2)} (${n})`);
const table = (head, body) => console.log([head, head.map(() => "---"), ...body].map((cells) => `| ${cells.join(" | ")} |`).join("\n") + "\n");
const MEASURES = [["recall", "Recall"], ["recallAt50", "Recall at 50"], ["precision", "Precision"], ["ndcgAt10", "nDCG at 10"], ["precisionAt10", "P at 10"], ["precisionAtR", "P at R"]];

console.log(`${records.length} records, ${questions.length} questions. Relevant means grade ${RELEVANT_FROM} or 3. The number of questions a mean covers is in brackets.\n`);
const categories = [...new Set(rows.map((row) => row.category))];
table(["Category", "Questions", ...MEASURES.map(([, label]) => label)], [
  ...categories.map((category) => {
    const of = rows.filter((row) => row.category === category);
    return [category, of.length, ...MEASURES.map(([measure]) => pct(average(of, measure)))];
  }),
  ["**All**", rows.length, ...MEASURES.map(([measure]) => pct(average(rows, measure)))],
]);
table(["Search", ...MEASURES.map(([, label]) => label)], [
  ["Structured search", rows],
  ["Structured search, only the first term of each part", rows.map((row) => row.bare)],
  ["Today's search, the same first terms typed", rows.map((row) => row.keywords)],
  ["Today's search, question typed", rows.map((row) => row.asked)],
].map(([label, of]) => [label, ...MEASURES.map(([measure]) => pct(average(of, measure)))]));

const sorted = rows.map((row) => row.sorted).filter(Boolean);
console.log(`Order alone, whatever was missed: nDCG at 10 of the papers returned against their own best order ${pct(average(sorted, "order"))}, in random order ${pct(average(sorted, "chance"))}.`);
const none = rows.filter((row) => row.relevant === 0);
console.log(`No relevant paper: ${none.length} questions, ${none.filter((row) => row.returned === 0).length} answered with nothing; the others showed ` +
  `${none.filter((row) => row.returned > 0).map((row) => `${row.id}: ${row.ranked.join(", ")}`).join("; ") || "nothing"}.`);
console.log(`Papers returned outside a question's limits: ${rows.flatMap((row) => row.outsideLimits.map((key) => `${row.id} ${key}`)).join(", ") || "none"}.`);
console.log(`Asked first: ${rows.filter((row) => row.asksFor.length).map((row) => `${row.id} (${row.asksFor.join(", ")})`).join(", ") || "none"}.`);
console.log(`Named as unsupported: ${rows.filter((row) => row.unsupported.length).map((row) => `${row.id} (${row.unsupported.join(", ")})`).join(", ") || "none"}.`);

// Two judges, the same questions, every paper: how far do they agree, and does the result depend on whose labels are used?
const again = rows.filter((row) => secondJudge[row.id]);
const relevantTo = (labels, key) => (labels[key] ?? 0) >= RELEVANT_FROM;
const pairs = again.flatMap((row) => records.map(({ key }) => [relevantTo(questions.find((q) => q.id === row.id).labels, key), relevantTo(secondJudge[row.id], key)]));
const rejudged = again.map((row) => questionMetrics(row.ranked, secondJudge[row.id]));
console.log(`\nSecond judge: ${again.length} questions, kappa ${cohensKappa(pairs)?.toFixed(2)} (relevant or not), both relevant ${pairs.filter(([a, b]) => a && b).length}, ` +
  `only the first ${pairs.filter(([a, b]) => a && !b).length}, only the second ${pairs.filter(([a, b]) => !a && b).length}.`);
table(["The same questions, labels of", ...MEASURES.map(([, label]) => label)], [["the first judge", again], ["the second judge", rejudged]]
  .map(([label, of]) => [label, ...MEASURES.map(([measure]) => pct(average(of, measure)))]));

const out = process.argv.indexOf("--json");
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(rows, null, 1));
