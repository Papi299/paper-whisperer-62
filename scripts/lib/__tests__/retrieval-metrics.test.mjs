// @vitest-environment node
/**
 * The measures behind the library search evaluation (001B), checked against
 * values worked out by hand.
 */
import { describe, expect, it } from "vitest";

import { average, cohensKappa, orderAt10, percentile, questionMetrics } from "../retrieval-metrics.mjs";

describe("questionMetrics", () => {
  it("measures a partial, imperfectly ranked answer", () => {
    // Relevant: a, b, c. Marginal: d. The answer misses c and ranks x first.
    const m = questionMetrics(["x", "a", "d", "b"], { a: 3, b: 2, c: 2, d: 1 });
    expect(m).toMatchObject({ relevant: 3, returned: 4, missed: ["c"], precisionAt10: null });
    expect(m.recall).toBeCloseTo(2 / 3);
    expect(m.recallAt50).toBeCloseTo(2 / 3);
    // Marginal papers are not relevant: 2 of 4.
    expect(m.precision).toBe(0.5);
    // R = 3: of x, a, d only a is relevant.
    expect(m.precisionAtR).toBeCloseTo(1 / 3);
    const got = 7 / Math.log2(3) + 1 / Math.log2(4) + 3 / Math.log2(5);
    const ideal = 7 + 3 / Math.log2(3) + 3 / Math.log2(4) + 1 / Math.log2(5);
    expect(m.ndcgAt10).toBeCloseTo(got / ideal);
  });

  it("gives a perfect answer 1 everywhere, precision at 10 only from ten relevant papers", () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const labels = Object.fromEntries(ids.map((id) => [id, 2]));
    expect(questionMetrics(ids, labels)).toMatchObject({ recall: 1, recallAt50: 1, precision: 1, precisionAt10: 1, precisionAtR: 1, ndcgAt10: 1 });
    expect(questionMetrics(["p0"], { p0: 3 })).toMatchObject({ recall: 1, precisionAt10: null, precisionAtR: 1, ndcgAt10: 1 });
  });

  it("counts an empty answer to an answerable question as a failure, not as undefined", () => {
    expect(questionMetrics([], { a: 2 })).toMatchObject({ recall: 0, recallAt50: 0, precision: 0, precisionAtR: 0, ndcgAt10: 0, missed: ["a"] });
  });

  it("defines nothing when no paper is relevant, and still reports what was shown", () => {
    expect(questionMetrics(["x"], { x: 1 })).toEqual({
      relevant: 0, returned: 1, missed: [], recall: null, recallAt50: null, precision: null, precisionAt10: null, precisionAtR: null, ndcgAt10: null,
    });
  });

  it("looks at the first fifty results only for recall at 50", () => {
    const ids = Array.from({ length: 80 }, (_, i) => `p${i}`);
    const labels = Object.fromEntries(ids.map((id) => [id, 2]));
    expect(questionMetrics(ids.slice(0, 60), labels)).toMatchObject({ recall: 0.75, recallAt50: 0.625 });
  });

  it("refuses a result that lists a paper twice", () => {
    expect(() => questionMetrics(["a", "a"], { a: 2 })).toThrow("twice");
  });
});

describe("orderAt10", () => {
  it("compares an order with the best one of the same papers, and with chance", () => {
    // Gains 1, 7, 0 as given; 7, 1, 0 at best; 8 / 3 at every place on average. The missed paper c does not count.
    const { order, chance } = orderAt10(["d", "a", "x"], { a: 3, c: 3, d: 1 });
    const best = 7 + 1 / Math.log2(3);
    expect(order).toBeCloseTo((1 + 7 / Math.log2(3)) / best);
    expect(chance).toBeCloseTo(((8 / 3) * (1 + 1 / Math.log2(3) + 1 / 2)) / best);
    expect(orderAt10(["a", "d", "x"], { a: 3, c: 3, d: 1 }).order).toBe(1);
  });

  it("says nothing where the order makes no difference", () => {
    expect(orderAt10([], { a: 3 })).toBeNull();
    expect(orderAt10(["a", "b"], { a: 2, b: 2 })).toBeNull();
    expect(orderAt10(["x", "y"], { a: 2 })).toBeNull();
  });
});

describe("average", () => {
  it("leaves undefined measures out and says how many remain", () => {
    expect(average([{ m: 1 }, { m: null }, { m: 0 }], "m")).toEqual({ n: 2, mean: 0.5 });
    expect(average([{ m: null }], "m")).toEqual({ n: 0, mean: null });
  });
});

describe("cohensKappa", () => {
  it("is 1 for full agreement, 0 at chance and undefined when nothing varies", () => {
    expect(cohensKappa([[true, true], [false, false]])).toBe(1);
    expect(cohensKappa([[true, true], [true, false], [false, true], [false, false]])).toBe(0);
    expect(cohensKappa([[false, false]])).toBeNull();
    expect(cohensKappa([])).toBeNull();
  });
});

describe("percentile", () => {
  it("returns a measured value by nearest rank", () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBeNull();
  });
});
