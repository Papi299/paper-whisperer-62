/**
 * Retrieval and ranking measures for the library search evaluation
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B). Pure, so the arithmetic is unit
 * tested in ordinary CI while the evaluation itself needs a local database.
 *
 * Labels grade a paper for one question: 3 highly relevant, 2 relevant, 1
 * marginal, absent otherwise. A paper counts as relevant from grade 2. Marginal
 * papers count in nDCG, with their small gain, and nowhere else.
 */

export const RELEVANT_FROM = 2;

const gain = (grade) => 2 ** grade - 1;
const dcg = (grades) => grades.reduce((sum, grade, index) => sum + gain(grade) / Math.log2(index + 2), 0);

/**
 * One question. `ranked` is the complete result in order.
 *
 * With no relevant paper no ratio is defined, so every measure is null and only
 * `returned` says whether the search rightly stayed empty. `precisionAt10` is
 * null below ten relevant papers, where even a perfect answer cannot reach 1;
 * `precisionAtR`, the share of relevant papers among the first R results for R
 * relevant papers, can, and is given for every question.
 *
 * @param {readonly string[]} ranked
 * @param {Readonly<Record<string, number>>} labels
 */
export function questionMetrics(ranked, labels) {
  if (new Set(ranked).size !== ranked.length) throw new Error("a paper appears twice in one result");
  const grade = (id) => labels[id] ?? 0;
  const isRelevant = (id) => grade(id) >= RELEVANT_FROM;
  const relevant = Object.keys(labels).filter(isRelevant);
  const hits = (ids) => ids.filter(isRelevant).length;
  const base = { relevant: relevant.length, returned: ranked.length, missed: relevant.filter((id) => !ranked.includes(id)) };
  if (relevant.length === 0) {
    return { ...base, recall: null, recallAt50: null, precision: null, precisionAt10: null, precisionAtR: null, ndcgAt10: null };
  }
  const ideal = Object.values(labels).sort((a, b) => b - a).slice(0, 10);
  return {
    ...base,
    recall: hits(ranked) / relevant.length,
    recallAt50: hits(ranked.slice(0, 50)) / relevant.length,
    precision: ranked.length === 0 ? 0 : hits(ranked) / ranked.length,
    precisionAt10: relevant.length < 10 ? null : hits(ranked.slice(0, 10)) / 10,
    precisionAtR: hits(ranked.slice(0, relevant.length)) / relevant.length,
    ndcgAt10: dcg(ranked.slice(0, 10).map(grade)) / dcg(ideal),
  };
}

/**
 * How well an answer sorts the papers it holds, whatever it missed: its DCG at
 * 10 over that of the best order of the same papers. `chance` is what a random
 * order reaches on average. Null where every order is equally good.
 *
 * @param {readonly string[]} ranked
 * @param {Readonly<Record<string, number>>} labels
 */
export function orderAt10(ranked, labels) {
  const grades = ranked.map((id) => labels[id] ?? 0);
  const best = [...grades].sort((a, b) => b - a);
  if (best.length === 0 || best[0] === best.at(-1)) return null;
  const ideal = dcg(best.slice(0, 10));
  const meanGain = grades.reduce((sum, grade) => sum + gain(grade), 0) / grades.length;
  return { order: dcg(grades.slice(0, 10)) / ideal, chance: (meanGain * dcg(grades.slice(0, 10).map(() => 1))) / ideal };
}

/** The mean of the questions for which `measure` is defined, and how many those are. */
export function average(rows, measure) {
  const values = rows.map((row) => row[measure]).filter((value) => value !== null);
  return { n: values.length, mean: values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length };
}

/**
 * Cohen's kappa for two judges who each said relevant or not for the same
 * question-paper pairs: agreement beyond what their own rates give by chance.
 *
 * @param {ReadonlyArray<readonly [boolean, boolean]>} pairs
 */
export function cohensKappa(pairs) {
  if (pairs.length === 0) return null;
  const share = (test) => pairs.filter(test).length / pairs.length;
  const observed = share(([a, b]) => a === b);
  const first = share(([a]) => a);
  const second = share(([, b]) => b);
  const expected = first * second + (1 - first) * (1 - second);
  return expected === 1 ? null : (observed - expected) / (1 - expected);
}

/** The nearest-rank percentile, so a p95 is always a time that was measured. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
