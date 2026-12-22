import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCSV, type FileParseResult } from "../importParsers";
import { BUILDS, paperlumeCsvOptions, routeParseCsvTo } from "./fixtures/papaparseBuilds";

/**
 * Parsing cost of CSV import: the work PapaParse does must grow no faster than
 * the file.
 *
 * Three input shapes made earlier PapaParse releases do work that grows with
 * the square of the input, which blocks the browser tab while `parseCSV` runs:
 *
 *  - quoted cells with no delimiter after them, or with no line break after
 *    them: GHSA-2m3w-6mh6-8j3w (CVE-2026-127056), fixed in 5.7.1;
 *  - quotes that close nothing, followed by a long run of spaces: fixed in
 *    5.7.2 (upstream #1194 and #1198), with no advisory of its own;
 *  - a header row whose repeated name collides with suffixes the same row
 *    already uses: fixed in 5.7.2 (upstream #1195), with no advisory of its
 *    own.
 *
 * Nothing here is timed. For the duration of one parse, the built-ins the
 * parser's loops call are wrapped and what they were asked to do is added up:
 * the characters between where an `indexOf` search starts and where it stops,
 * the whitespace a `trim` or `trimStart` call strips (plus one per call), and
 * the number of `Set.prototype.has` calls. Each shape is parsed at a size `n`
 * and at `2n`, and the larger parse may count at most 2.5 times the smaller
 * one. Linear work doubles; quadratic work quadruples.
 *
 * The counts depend only on the input and on the library's code, so they are
 * the same on every machine and in every run. They are a proxy for the work
 * requested from the JavaScript engine. They are not CPU instructions, and
 * they say nothing about how many milliseconds a parse takes.
 *
 * Every case runs four ways: through `parseCSV` on each of the two files the
 * package ships, and on each file directly with `parseCSV`'s options. Before
 * the growth is compared, each case checks what the parse returned and that
 * the counter saw at least one unit of work per row, cell, quote or header, so
 * a case cannot pass because the parser skipped the code it is about.
 *
 * Inputs are synthetic, built from `n`, and at most about 52,000 characters.
 */

// ── Counting ──

interface Work {
  indexOfChars: number;
  trimChars: number;
  setHasCalls: number;
}

const NATIVE = Object.freeze({
  indexOf: String.prototype.indexOf,
  trim: String.prototype.trim,
  trimStart: String.prototype.trimStart,
  has: Set.prototype.has,
});

function restoreBuiltIns() {
  String.prototype.indexOf = NATIVE.indexOf;
  String.prototype.trim = NATIVE.trim;
  String.prototype.trimStart = NATIVE.trimStart;
  Set.prototype.has = NATIVE.has;
}

const builtInsAreNative = () =>
  String.prototype.indexOf === NATIVE.indexOf &&
  String.prototype.trim === NATIVE.trim &&
  String.prototype.trimStart === NATIVE.trimStart &&
  Set.prototype.has === NATIVE.has;

/** Runs `run` with the four built-ins wrapped, and always puts the originals back. */
function countWork<T>(run: () => T): { result: T; work: Work } {
  const work: Work = { indexOfChars: 0, trimChars: 0, setHasCalls: 0 };
  String.prototype.indexOf = function (this: string, needle: string, from?: number): number {
    const found = NATIVE.indexOf.call(this, needle, from);
    const start = Math.min(Math.max(Math.trunc(from ?? 0) || 0, 0), this.length);
    work.indexOfChars += found === -1 ? this.length - start : found - start + String(needle).length;
    return found;
  };
  String.prototype.trim = function (this: string): string {
    const trimmed = NATIVE.trim.call(this);
    work.trimChars += 1 + this.length - trimmed.length;
    return trimmed;
  };
  String.prototype.trimStart = function (this: string): string {
    const trimmed = NATIVE.trimStart.call(this);
    work.trimChars += 1 + this.length - trimmed.length;
    return trimmed;
  };
  Set.prototype.has = function (this: Set<unknown>, value: unknown): boolean {
    work.setHasCalls += 1;
    return NATIVE.has.call(this, value);
  };
  try {
    return { result: run(), work };
  } finally {
    restoreBuiltIns();
  }
}

/** Twice the input may cost at most this many times the work. */
const GROWTH_LIMIT = 2.5;

/** Fails unless `large`, measured on twice the input of `small`, stays within the limit. */
function expectLinearGrowth(small: number, large: number) {
  expect(large).toBeLessThanOrEqual(GROWTH_LIMIT * small);
}

// ── The shapes ──

/** What PapaParse returns for `parseCSV`'s options, as far as these cases read it. */
interface LibraryResult {
  data: Array<Record<string, unknown>>;
  errors: Array<{ code: string }>;
  meta: { fields?: string[] };
}

interface Shape {
  name: string;
  /** The smaller size; the case also parses twice this. */
  size: number;
  build: (n: number) => string;
  counter: keyof Work;
  /** The least the counter can show if the parse went through the code under test. */
  floor: (n: number, text: string) => number;
  /** What the library logs through `console.warn` for one parse. */
  logged: string[];
  expectImport: (result: FileParseResult, n: number) => void;
  expectParse: (result: LibraryResult, n: number) => void;
}

const serial = (i: number) => String(i).padStart(7, "0");
const DELIMITER_GUESSED = "CSV row 2: Unable to auto-detect delimiting character; defaulted to ','";
const strayQuoteTitle = (n: number) => `x${'"y'.repeat(n)}`;

const SHAPES: Shape[] = [
  {
    // The advisory's own shape: one quoted column, so no delimiter anywhere.
    name: "quoted cells with no delimiter after them (GHSA-2m3w-6mh6-8j3w, fixed in 5.7.1)",
    size: 1000,
    build: (n) => `${['"Title"', ...Array.from({ length: n }, (_, i) => `"Synthetic title ${serial(i)}"`)].join("\n")}\n`,
    counter: "indexOfChars",
    floor: (_n, text) => text.length,
    logged: [],
    expectImport: ({ papers, warnings }, n) => {
      expect(papers).toHaveLength(n);
      expect(papers[0].title).toBe(`Synthetic title ${serial(0)}`);
      expect(papers[n - 1].title).toBe(`Synthetic title ${serial(n - 1)}`);
      expect(warnings).toEqual([DELIMITER_GUESSED]);
    },
    expectParse: ({ data, errors, meta }, n) => {
      expect(meta.fields).toEqual(["Title"]);
      expect(data).toHaveLength(n);
      expect(data[n - 1]).toEqual({ Title: `Synthetic title ${serial(n - 1)}` });
      expect(errors.map((e) => e.code)).toEqual(["UndetectableDelimiter"]);
    },
  },
  {
    // The other half of the same fix: a delimiter after every cell, but no
    // line break after the header line.
    name: "quoted cells with no line break after them (GHSA-2m3w-6mh6-8j3w, fixed in 5.7.1)",
    size: 1000,
    build: (n) => `Title\n${Array.from({ length: n }, (_, i) => `"c${serial(i)}"`).join(",")}`,
    counter: "indexOfChars",
    floor: (_n, text) => text.length,
    logged: [],
    expectImport: ({ papers, warnings }, n) => {
      expect(papers.map((p) => p.title)).toEqual([`c${serial(0)}`]);
      expect(warnings).toEqual([`CSV row 2: Too many fields: expected 1 fields but parsed ${n}`]);
    },
    expectParse: ({ data, errors, meta }, n) => {
      expect(meta.fields).toEqual(["Title"]);
      expect(data).toHaveLength(1);
      expect(data[0].Title).toBe(`c${serial(0)}`);
      const overflow = data[0].__parsed_extra as string[];
      expect(overflow).toHaveLength(n - 1);
      expect(overflow[n - 2]).toBe(`c${serial(n - 1)}`);
      expect(errors.map((e) => e.code)).toEqual(["TooManyFields"]);
    },
  },
  {
    name: "quotes that close nothing, before a run of spaces (fixed in 5.7.2)",
    size: 1000,
    build: (n) => `Title\n"x${'"y'.repeat(n)}${" ".repeat(2 * n)}\n`,
    counter: "trimChars",
    floor: (n) => n,
    logged: [],
    expectImport: ({ papers, warnings }, n) => {
      expect(papers).toHaveLength(1);
      expect(papers[0].title).toBe(strayQuoteTitle(n));
      // `parseCSV` shows the first five of the library's errors.
      expect(warnings).toEqual(Array.from({ length: 5 }, () => "CSV row 3: Trailing quote on quoted field is malformed"));
    },
    expectParse: ({ data, errors, meta }, n) => {
      expect(meta.fields).toEqual(["Title"]);
      expect(data).toEqual([{ Title: `${strayQuoteTitle(n)}${" ".repeat(2 * n)}\n` }]);
      // One error for every quote that closes nothing.
      expect(errors.filter((e) => e.code === "InvalidQuotes")).toHaveLength(n);
    },
  },
  {
    // `a_1 … a_n`, then `a` n + 1 times: each repeat has to be renamed to a
    // suffix that the row does not already use.
    name: "a repeated header name that collides with existing suffixes (fixed in 5.7.2)",
    size: 500,
    build: (n) =>
      `${["Title", ...Array.from({ length: n }, (_, i) => `a_${i + 1}`), ...Array.from({ length: n + 1 }, () => "a")].join(",")}\n` +
      `${["Duplicate header probe", ...Array.from({ length: 2 * n + 1 }, () => "v")].join(",")}\n`,
    counter: "setHasCalls",
    floor: (n) => n,
    logged: ["Duplicate headers found and renamed."],
    expectImport: ({ papers, warnings }) => {
      expect(papers.map((p) => p.title)).toEqual(["Duplicate header probe"]);
      expect(warnings).toEqual([]);
    },
    expectParse: ({ data, errors, meta }, n) => {
      const fields = meta.fields ?? [];
      expect(fields).toHaveLength(2 * n + 2);
      // Every name is distinct, and the last repeat took the suffix after the n it had to skip.
      expect(new Set(fields).size).toBe(fields.length);
      expect(fields[fields.length - 1]).toBe(`a_${2 * n}`);
      expect(data).toHaveLength(1);
      expect(data[0].Title).toBe("Duplicate header probe");
      expect(errors).toEqual([]);
    },
  },
];

// ── The cases ──

// Rows for `each`, so that the test names carry the full file and shape names.
const BUILD_ROWS = BUILDS.map(({ file, role, build }) => [file, role, build] as const);
const SHAPE_ROWS = SHAPES.map((shape) => [shape.name, shape] as const);

let logged: string[] = [];

beforeEach(() => {
  logged = [];
  // The library reports renamed headers on the console; kept out of the test output, and checked.
  vi.spyOn(console, "warn").mockImplementation((message?: unknown) => {
    logged.push(String(message));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  const native = builtInsAreNative();
  restoreBuiltIns();
  expect(native, "a test left a wrapped built-in in place").toBe(true);
});

describe.each(BUILD_ROWS)("parsing cost through parseCSV, on %s (%s)", (_file, _role, build) => {
  it.each(SHAPE_ROWS)("%s: twice the input, at most 2.5 times the work", (_name, shape) => {
    const route = routeParseCsvTo(build);
    const measure = (n: number) => {
      const text = shape.build(n);
      const { result, work } = countWork(() => parseCSV(text));
      return { text, result, units: work[shape.counter] };
    };
    const small = measure(shape.size);
    const large = measure(2 * shape.size);

    // The import ran, on the build named above, and returned what each input means.
    route.expectRouted();
    expect(route.calls()).toBe(2);
    shape.expectImport(small.result, shape.size);
    shape.expectImport(large.result, 2 * shape.size);
    expect(logged).toEqual([...shape.logged, ...shape.logged]);

    // The counter saw the code this case is about.
    expect(small.units).toBeGreaterThanOrEqual(shape.floor(shape.size, small.text));
    expect(large.units).toBeGreaterThanOrEqual(shape.floor(2 * shape.size, large.text));

    expectLinearGrowth(small.units, large.units);
  });
});

describe.each(BUILD_ROWS)("parsing cost of %s called directly (%s)", (_file, _role, build) => {
  it.each(SHAPE_ROWS)("%s: twice the input, at most 2.5 times the work", (_name, shape) => {
    const measure = (n: number) => {
      const text = shape.build(n);
      const { result, work } = countWork(() => build.parse(text, paperlumeCsvOptions()) as unknown as LibraryResult);
      return { text, result, units: work[shape.counter] };
    };
    const small = measure(shape.size);
    const large = measure(2 * shape.size);

    shape.expectParse(small.result, shape.size);
    shape.expectParse(large.result, 2 * shape.size);
    expect(logged).toEqual([...shape.logged, ...shape.logged]);

    expect(small.units).toBeGreaterThanOrEqual(shape.floor(shape.size, small.text));
    expect(large.units).toBeGreaterThanOrEqual(shape.floor(2 * shape.size, large.text));

    expectLinearGrowth(small.units, large.units);
  });
});

describe("the counting itself", () => {
  it("counts what each wrapped built-in was asked to do", () => {
    const { result, work } = countWork(() => [
      "abcabc".indexOf("c"), // examines a, b, c
      "abcabc".indexOf("c", 3), // examines a, b, c again, from the fourth character
      "abcabc".indexOf("x", 4), // examines the last two characters and finds nothing
      "  padded  ".trim(), // one call, four spaces stripped
      "  padded  ".trimStart(), // one call, two spaces stripped
      new Set(["a"]).has("a"),
      new Set(["a"]).has("b"),
    ]);
    expect(result).toEqual([2, 5, -1, "padded", "padded  ", true, false]);
    expect(work).toEqual({ indexOfChars: 3 + 3 + 2, trimChars: 1 + 4 + 1 + 2, setHasCalls: 2 });
  });

  it("puts the built-ins back, also when the measured code throws", () => {
    expect(() =>
      countWork(() => {
        expect(builtInsAreNative()).toBe(false);
        throw new Error("the measured code failed");
      }),
    ).toThrow("the measured code failed");
    expect(builtInsAreNative()).toBe(true);
  });

  it("rejects a scan that starts over from every row, and accepts one that does not", () => {
    // Stand-ins for the two ways a parser can look for the next delimiter in a
    // file that has none: search to the end of the text again for every row,
    // or remember that the last search found nothing.
    const rows = (n: number) => "row\n".repeat(n);
    const searchingAgainForEveryRow = (text: string) => {
      for (let at = 0; at < text.length; at = text.indexOf("\n", at) + 1) text.indexOf(",", at);
    };
    const searchingOnce = (text: string) => {
      let next = text.indexOf(",");
      for (let at = 0; at < text.length; at = text.indexOf("\n", at) + 1) {
        if (next !== -1 && next < at) next = text.indexOf(",", at);
      }
    };
    const cost = (scan: (text: string) => void, n: number) => countWork(() => scan(rows(n))).work.indexOfChars;

    expect(() => expectLinearGrowth(cost(searchingAgainForEveryRow, 200), cost(searchingAgainForEveryRow, 400))).toThrow();
    expectLinearGrowth(cost(searchingOnce, 200), cost(searchingOnce, 400));
  });
});
