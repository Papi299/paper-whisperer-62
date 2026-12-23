import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaperWithTags } from "@/types/database";
import { exportToCSV } from "../exportUtils";
import { parseCSV } from "../importParsers";
import {
  BUILDS,
  minified,
  ordinary,
  PAPAPARSE_PACKAGE,
  paperlumeCsvOptions,
  routeParseCsvTo,
} from "./fixtures/papaparseBuilds";

/**
 * What CSV import does with a file, case by case, on both builds of PapaParse
 * that the installed package ships.
 *
 * `parseCSV` hands the file's text to PapaParse and passes no delimiter, so
 * the library guesses one from the first ten records. Encoding marks, line
 * endings, quoting, the delimiter guess, header handling and the wording of
 * most warnings are therefore PapaParse's behaviour, and can change with a
 * dependency upgrade without any change to this repository. The cases below
 * pin that behaviour where a user depends on it.
 *
 * Every case in the two blocks below runs twice: once on `papaparse.js`, the
 * build Vitest imports, and once with `parseCSV`'s call handed to
 * `papaparse.min.js`, the build the web bundle ships. A last block compares
 * what the two builds return directly.
 *
 * The second block is different in kind. It records what happens today to
 * files that are not regular, as a tripwire for the next upgrade. It does not
 * say that the outcome is right, and one of its cases is a known risk to the
 * integrity of an import: see "CSV import and PapaParse" in
 * docs/dependency-security.md.
 *
 * Every special character in the inputs is built from its code point, so none
 * of them depends on how this file is saved. All inputs are synthetic.
 */

const cp = (...codes: number[]) => String.fromCodePoint(...codes);
const BOM = cp(0xfeff);
const TAB = cp(0x9);
const E_ACUTE = cp(0xe9);
const U_UMLAUT = cp(0xfc);
const N_TILDE = cp(0xf1);
const CJK = cp(0x7814, 0x7a76, 0x8ad6, 0x6587);
const HEBREW = cp(0x5de, 0x5d7, 0x5e7, 0x5e8);
const ARABIC = cp(0x628, 0x62d, 0x62b);
const ASTRAL = cp(0x1f9ea);
const COMBINING = `e${cp(0x301)}`;

/** Rows joined with LF, with a final line break. */
const lines = (...rows: string[]) => `${rows.join("\n")}\n`;

const DELIMITER_GUESSED = "CSV row 2: Unable to auto-detect delimiting character; defaulted to ','";
const DUPLICATE_HEADERS = "Duplicate headers found and renamed.";

// ── Files ──
//
// Every text a case parses is listed here, so that the last block can also
// compare the two builds on each of them.

const FILES = {
  bom: BOM + lines("Title,Year", "With a byte-order mark,2020"),
  bomQuotedHeader: BOM + lines('"Title","Year"', '"With a quoted header",2020'),
  bomTwice: BOM + BOM + lines("Title,Year", "With two marks,2020"),
  bomBeforeLaterHeader: lines(`Year,${BOM}Title`, "2020,Mark before the second header"),
  nonAscii: lines(
    "Title,Authors,Keywords",
    `Caf${E_ACUTE} study,M${U_UMLAUT}ller A; Pe${N_TILDE}a B,${ARABIC}; ${ASTRAL}`,
    `${CJK},${HEBREW},${COMBINING}`,
  ),
  crlf: ["Title,Year,Abstract", 'First,2020,"Line one\r\nline two"', "Second,2021,Plain", ""].join("\r\n"),
  quoting: lines(
    "Title,Authors,Abstract",
    `"Commas, semicolons; pipes | and a tab${TAB}inside","Doe, Jane; Roe, Rick","He said ""yes"", twice"`,
    '"""Quoted from start to end""",Solo A,"Line one\nline two"',
  ),
  commaDelimited: lines("Title,Authors,Year", "First paper,A B,2020", "Second paper,C D,2021"),
  semicolonDelimited: lines("Title;Authors;Year", "First paper;A B;2020", "Second paper;C D;2021"),
  tabDelimited: lines(`Title${TAB}Authors${TAB}Year`, `First paper${TAB}A B${TAB}2020`, `Second paper${TAB}C D${TAB}2021`),
  pipeDelimited: lines("Title|Authors|Year", "First paper|A B|2020", "Second paper|C D|2021"),
  semicolonWithCommasInText: lines(
    "Title;Authors;Year",
    "Effects of A, B, and C;Smith J, Doe A;2020",
    "A second, shorter title;Lee K;2021",
    "Third: one, two, three, four;Park S, Kim T, Cho U;2022",
  ),
  singleColumn: lines("Title", "Only one column", "Still one column"),
  twoTitleColumns: lines("Title,Title,Year", "First,Second,2020"),
  emptyHeaderCells: lines("Title,,Year,", "Kept,x,2020,y"),
  paddedHeaders: lines(" TITLE , Authors ,  yEaR", "Padded paper,Someone A,2001"),
  blankLinesThenHeader: "\n\nTitle,Year\nAfter blank lines,2020\n",
  blankLineThenPaddedHeaders: "\n Title , Year \nAfter a blank line,2020\n",
  blankCrlfLinesThenPaddedHeaders: "\r\n\r\n Title , Year \r\nAfter blank CRLF lines,2020\r\n",
  bomBlankLineThenPaddedHeaders: `${BOM}\n Title , Year \nAfter a mark and a blank line,2020\n`,
  blankLineThenPaddedAliasHeaders: `\n  article_title ,${TAB}Author(s)${TAB}, YEAR \nAliased,A B,2020\n`,
  empty: "",
  headerOnly: "Title,Authors,Year\n",
  noTitleColumn: lines("Name,Year", "Something,2020"),
  blankTitleCells: lines("Title,Year", "   ,2020", "Has a title,2021", ",2022"),
  unterminatedQuote: lines("Title,Year", '"Never closed,2020', "Next,2021"),
  tooManyFields: lines("Title,Year", "T,2020,extra,more", "U,2021"),
  tooFewFields: lines("Title,Authors,Year", "Only title", "T,A", "U,B,2020"),
  manyStrayQuotes: `Title\n"x${'"y'.repeat(50)}${" ".repeat(100)}\n`,
  notCsvPdf: "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n",
  notCsvJson: '{"title": "Not CSV", "year": 2020}\n',
  notCsvHtml: "<html><body><table><tr><td>Title</td></tr></table></body></html>\n",
  notCsvLoneQuote: '"',
  notCsvOnlyDelimiters: lines(",,,", ",,,", ",,,"),
  formulaCells: lines("Title,Authors,Abstract", "=SUM(A1:A2),+Plus A,-Minus text", "@handle title,=cmd,ok"),
  formulaCellsAsExported: lines("Title,Authors", `"${TAB}=SUM(A1:A2)","${TAB}+Plus A"`, `"${TAB}-1 degrees","${TAB}@x"`),
  // Irregular files, for the characterization block.
  raggedCommaRegularSemicolons: lines(
    "Title,Authors,Year",
    "Effects of A, B, and C,One A; Two B; Three C,2020",
    "Plain title,Four D; Five E; Six F,2021",
    "Another, with commas, here,Seven G; Eight H; Nine I,2022",
  ),
  shortRowsRegularSemicolons: lines(
    "Title,Authors,Year,Journal",
    "Paper one,Smith J; Doe A; Roe R,2020,Nature",
    "Paper two,Lee K; Park S; Kim T,2021",
    "Paper three,Cho U; Han V; Jin W,2022,Cell",
    "Paper four,Ahn X; Bae Y; Cha Z,2023",
  ),
  raggedCommaRegularPipes: lines("Title|code,Year", "Effects of A, B|x1,2020", "Plain|x2,2021", "C, D, E, F|x3,2022"),
  blankLineThenPaddedDuplicateTitles: "\n Title ,Title,Year\nA,B,2020\n",
  blankLineThenDuplicateTitles: "\nTitle,Title,Year\nA,B,2020\n",
} as const;

/** More texts for the comparison of the two builds only. */
const COMPARED_ONLY = {
  mixedLineEndings: "Title,Year\r\nT,2020\nU,2021\rV,2022\r\n",
  crOnlyLineEndings: "Title,Year\rT,2020\rU,2021\r",
  manyTrailingLineBreaks: "Title,Year\nT,2020\n\n\n\n",
  whitespaceLines: lines("Title,Year", "T,2020", "   ", TAB, "U,2021"),
  spaceAfterClosingQuote: lines("Title,Year", '"Spaced" ,2020', '"Spaced again"   ,2021'),
  quoteInsideUnquotedCell: lines("Title,Year", 'Five" nails,2020', 'ab"cd"ef,2021'),
  onlyEscapedQuotes: lines("Title,Year", '"""",2020', '"""""",2021'),
  quotedHeaderWithComma: lines('"Title, full","Year"', "x,2020"),
  lineSeparatorsInCells: lines("Title,Abstract", `A${cp(0x2028)}B,C${cp(0x2029)}D`, `E${cp(0x85)}F,G`),
  controlCharacters: lines("Title,Abstract", `A${cp(0)}B,C${cp(1)}D${cp(0x7f)}`, `E${cp(0x1b)}F,G`),
  loneSurrogate: lines("Title,Year", `Broken ${cp(0xd83d)} pair,2020`),
  objectPrototypeNames: lines("__proto__,constructor,toString,hasOwnProperty,Title", "a,b,c,d,T"),
  renameCollidesWithExistingName: lines("a,a_1,a,Title", "1,2,3,T"),
  delimiterAppearsAfterTenRows: lines("Title", ...Array.from({ length: 12 }, (_, i) => `Row ${i}`), "Late row,2020"),
  commaAndTabBothRegular: lines(`a${TAB}b,c${TAB}d`, `1${TAB}2,3${TAB}4`, `5${TAB}6,7${TAB}8`),
  bothCandidatesRagged: lines("a,b,c;d", "1,2;3;4", "5;6,7,8,9", "x,y;z"),
  wideRow: lines(
    [...Array.from({ length: 300 }, (_, i) => `c${i}`), "Title"].join(","),
    [...Array.from({ length: 300 }, (_, i) => `v${i}`), "Wide row"].join(","),
  ),
} as const;

// ── Capturing an export ──

function paper(overrides: Partial<PaperWithTags>): PaperWithTags {
  return {
    id: "paper-1",
    user_id: "user-1",
    title: "Untitled",
    authors: [],
    year: null,
    journal: null,
    pmid: null,
    doi: null,
    abstract: null,
    study_type: null,
    raw_study_type: null,
    statistical_methods: null,
    keywords: [],
    raw_keywords: null,
    mesh_terms: [],
    substances: [],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    tldr: null,
    notes: null,
    insert_order: 1,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    tags: [],
    projects: [],
    ...overrides,
  };
}

const EXPORTED_PAPERS: PaperWithTags[] = [
  paper({
    title: `Caf${E_ACUTE}, "quoted"; and | piped`,
    authors: ["Doe, Jane", `M${U_UMLAUT}ller A`],
    year: 2021,
    journal: "Journal of Synthetic Results",
    pmid: "12345678",
    doi: "10.1000/example.1",
    abstract: "Background: one.\nMethods: two, three.",
    study_type: "Randomized Controlled Trial",
    keywords: ["first keyword", "second, with a comma"],
    mesh_terms: ["Term A", "Term B"],
    substances: ["Substance X"],
  }),
  paper({ title: "=SUM(A1:A2)", authors: ["+Plus A"], year: 1999, abstract: "-0.42 (95% CI -0.61 to -0.23)" }),
  paper({ title: `${CJK} ${ASTRAL}`, authors: [HEBREW], keywords: [ARABIC] }),
];

/**
 * The bibliographic fields compared after an export and a re-import. The export
 * also writes tags, projects and a URL column; `exportRoundTrip.test.ts` covers
 * identifiers and URLs.
 */
const ROUND_TRIP_FIELDS = [
  "title",
  "authors",
  "year",
  "journal",
  "pmid",
  "doi",
  "abstract",
  "study_type",
  "keywords",
  "mesh_terms",
  "substances",
] as const;

const roundTripFields = (p: Partial<Record<(typeof ROUND_TRIP_FIELDS)[number], unknown>>) =>
  Object.fromEntries(ROUND_TRIP_FIELDS.map((field) => [field, p[field]]));

/** The text `exportToCSV` would download, read as the import dropzone reads a file. */
async function exportedCsv(papers: PaperWithTags[]): Promise<string> {
  const blobs: Blob[] = [];
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  // jsdom has no object URLs: the download is stubbed and the Blob kept.
  URL.createObjectURL = ((blob: Blob) => {
    blobs.push(blob);
    return "blob:captured";
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  try {
    exportToCSV(papers);
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    click.mockRestore();
  }
  expect(blobs).toHaveLength(1);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blobs[0]);
  });
}

// ── Shared set-up ──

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
});

const BUILD_ROWS = BUILDS.map(({ file, role, build }) => [file, role, build] as const);

describe.each(BUILD_ROWS)("CSV import through parseCSV, on %s (%s)", (_file, _role, build) => {
  let route: ReturnType<typeof routeParseCsvTo>;
  /** What the library is expected to log during the case; none unless the case says so. */
  let expectedLog: string[];

  beforeEach(() => {
    expectedLog = [];
    route = routeParseCsvTo(build);
  });

  afterEach(() => {
    // Each case parsed on the build named above, and logged what it said it would.
    route.expectRouted();
    expect(logged).toEqual(expectedLog);
  });

  const titles = (text: string) => parseCSV(text).papers.map((p) => p.title);

  describe("supported files", () => {
    it("ignores a byte-order mark at the start, once or twice, and before a later header", () => {
      for (const [text, title] of [
        [FILES.bom, "With a byte-order mark"],
        [FILES.bomQuotedHeader, "With a quoted header"],
        [FILES.bomTwice, "With two marks"],
        [FILES.bomBeforeLaterHeader, "Mark before the second header"],
      ]) {
        const { papers, warnings } = parseCSV(text);
        expect(warnings).toEqual([]);
        expect(papers.map((p) => [p.title, p.year])).toEqual([[title, 2020]]);
      }
    });

    it("returns non-ASCII text unchanged", () => {
      const { papers, warnings } = parseCSV(FILES.nonAscii);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.authors, p.keywords])).toEqual([
        [`Caf${E_ACUTE} study`, [`M${U_UMLAUT}ller A`, `Pe${N_TILDE}a B`], [ARABIC, ASTRAL]],
        [CJK, [HEBREW], [COMBINING]],
      ]);
    });

    it("reads CRLF line endings and keeps a CRLF inside a quoted cell", () => {
      const { papers, warnings } = parseCSV(FILES.crlf);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.year, p.abstract])).toEqual([
        ["First", 2020, "Line one\r\nline two"],
        ["Second", 2021, "Plain"],
      ]);
    });

    it("keeps separators, doubled quotes and line breaks that are inside quotes", () => {
      const { papers, warnings } = parseCSV(FILES.quoting);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.authors, p.abstract])).toEqual([
        [`Commas, semicolons; pipes | and a tab${TAB}inside`, ["Doe, Jane", "Roe, Rick"], 'He said "yes", twice'],
        ['"Quoted from start to end"', ["Solo A"], "Line one\nline two"],
      ]);
    });

    it.each([
      ["comma", FILES.commaDelimited],
      ["semicolon", FILES.semicolonDelimited],
      ["tab", FILES.tabDelimited],
      ["pipe", FILES.pipeDelimited],
    ])("reads a well-formed %s-delimited file", (_name, text) => {
      const { papers, warnings } = parseCSV(text);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.authors, p.year])).toEqual([
        ["First paper", ["A B"], 2020],
        ["Second paper", ["C D"], 2021],
      ]);
    });

    it("reads a well-formed semicolon-delimited file whose text contains commas", () => {
      const { papers, warnings } = parseCSV(FILES.semicolonWithCommasInText);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.authors, p.year])).toEqual([
        ["Effects of A, B, and C", ["Smith J, Doe A"], 2020],
        ["A second, shorter title", ["Lee K"], 2021],
        ["Third: one, two, three, four", ["Park S, Kim T, Cho U"], 2022],
      ]);
    });

    it("imports a single-column file and says the delimiter was a default", () => {
      expect(parseCSV(FILES.singleColumn)).toMatchObject({
        papers: [{ title: "Only one column" }, { title: "Still one column" }],
        warnings: [DELIMITER_GUESSED],
      });
    });

    it("uses the first of two Title columns, skips empty header cells and trims padded header names", () => {
      // The library renames a repeated header name, also an empty one, and says so on the console.
      expectedLog = [DUPLICATE_HEADERS, DUPLICATE_HEADERS];
      expect(parseCSV(FILES.twoTitleColumns)).toMatchObject({ papers: [{ title: "First", year: 2020 }], warnings: [] });
      expect(parseCSV(FILES.emptyHeaderCells)).toMatchObject({ papers: [{ title: "Kept", year: 2020 }], warnings: [] });
      expect(parseCSV(FILES.paddedHeaders)).toMatchObject({
        papers: [{ title: "Padded paper", authors: ["Someone A"], year: 2001 }],
        warnings: [],
      });
    });

    it("finds the header row after blank records, also when its names are padded", () => {
      for (const [text, title] of [
        [FILES.blankLinesThenHeader, "After blank lines"],
        [FILES.blankLineThenPaddedHeaders, "After a blank line"],
        [FILES.blankCrlfLinesThenPaddedHeaders, "After blank CRLF lines"],
        [FILES.bomBlankLineThenPaddedHeaders, "After a mark and a blank line"],
      ]) {
        const { papers, warnings } = parseCSV(text);
        expect(warnings).toEqual([]);
        expect(papers.map((p) => [p.title, p.year])).toEqual([[title, 2020]]);
      }
      expect(parseCSV(FILES.blankLineThenPaddedAliasHeaders)).toMatchObject({
        papers: [{ title: "Aliased", authors: ["A B"], year: 2020 }],
        warnings: [],
      });
    });

    it("imports nothing from an empty or header-only file, and says so", () => {
      expect(parseCSV(FILES.empty)).toEqual({ papers: [], warnings: [DELIMITER_GUESSED, "No data rows found in CSV."] });
      expect(parseCSV(FILES.headerOnly)).toEqual({ papers: [], warnings: ["No data rows found in CSV."] });
    });

    it("skips, with a warning that names the row, every row that has no title", () => {
      expect(parseCSV(FILES.noTitleColumn)).toEqual({ papers: [], warnings: ["CSV row 2: missing title, skipped"] });
      const blankCells = parseCSV(FILES.blankTitleCells);
      expect(blankCells.papers.map((p) => [p.title, p.year])).toEqual([["Has a title", 2021]]);
      expect(blankCells.warnings).toEqual(["CSV row 2: missing title, skipped", "CSV row 4: missing title, skipped"]);
    });

    it("reports an unterminated quote and rows with too many or too few cells", () => {
      const open = parseCSV(FILES.unterminatedQuote);
      expect(open.papers.map((p) => p.title)).toEqual(["Never closed,2020\nNext,2021"]);
      expect(open.warnings).toEqual([
        "CSV row 3: Quoted field unterminated",
        DELIMITER_GUESSED,
        "CSV row 2: Too few fields: expected 2 fields but parsed 1",
      ]);

      expect(parseCSV(FILES.tooManyFields)).toMatchObject({
        papers: [{ title: "T", year: 2020 }, { title: "U", year: 2021 }],
        warnings: ["CSV row 2: Too many fields: expected 2 fields but parsed 4"],
      });

      const few = parseCSV(FILES.tooFewFields);
      expect(few.papers.map((p) => [p.title, p.authors, p.year])).toEqual([
        ["Only title", [], null],
        ["T", ["A"], null],
        ["U", ["B"], 2020],
      ]);
      expect(few.warnings).toEqual([
        "CSV row 2: Too few fields: expected 3 fields but parsed 1",
        "CSV row 3: Too few fields: expected 3 fields but parsed 2",
      ]);
    });

    it("shows the first five of the library's errors and no more", () => {
      const { papers, warnings } = parseCSV(FILES.manyStrayQuotes);
      expect(papers.map((p) => p.title)).toEqual([`x${'"y'.repeat(50)}`]);
      expect(warnings).toEqual(Array.from({ length: 5 }, () => "CSV row 3: Trailing quote on quoted field is malformed"));
    });

    it("imports nothing from text that is not CSV, and gives a warning each time", () => {
      // A first row of nothing but commas is a header row of four empty names, which the library renames.
      expectedLog = [DUPLICATE_HEADERS];
      for (const text of [FILES.notCsvPdf, FILES.notCsvJson, FILES.notCsvHtml, FILES.notCsvLoneQuote, FILES.notCsvOnlyDelimiters]) {
        const { papers, warnings } = parseCSV(text);
        expect(papers).toEqual([]);
        expect(warnings.length).toBeGreaterThan(0);
      }
    });

    it("imports cells that start like a formula as plain text, and drops the TAB the export adds", () => {
      expect(parseCSV(FILES.formulaCells).papers.map((p) => [p.title, p.authors, p.abstract])).toEqual([
        ["=SUM(A1:A2)", ["+Plus A"], "-Minus text"],
        ["@handle title", ["=cmd"], "ok"],
      ]);
      expect(parseCSV(FILES.formulaCellsAsExported).papers.map((p) => [p.title, p.authors])).toEqual([
        ["=SUM(A1:A2)", ["+Plus A"]],
        ["-1 degrees", ["@x"]],
      ]);
    });

    it("re-imports its own export with title, authors, year, journal, identifiers, abstract, study type and term lists unchanged", async () => {
      const { papers, warnings } = parseCSV(await exportedCsv(EXPORTED_PAPERS));
      expect(warnings).toEqual([]);
      expect(papers.map(roundTripFields)).toEqual(EXPORTED_PAPERS.map(roundTripFields));
    });
  });

  /**
   * Characterization: what happens today, not what should happen.
   *
   * A file is irregular here when its rows do not all have the same number of
   * cells under the delimiter it was written with, or when its header row
   * names a column twice. PapaParse 5.5.5 changed which delimiter it guesses
   * for such files, and 5.6.1 changed how it treats the header row after a
   * blank first record; every case below except the last came out differently
   * on PapaParse 5.5.3. These cases exist so that the next change is noticed.
   * None of them is a statement that the result is correct.
   */
  describe("irregular files: current behaviour, recorded and not endorsed", () => {
    it("a comma file with unquoted commas in its titles and two semicolons in every row imports nothing", () => {
      // Its rows have 5, 3 and 5 cells as comma-separated text and 3 each as
      // semicolon-separated text, so the semicolon is guessed and the header
      // row becomes one cell.
      expect(parseCSV(FILES.raggedCommaRegularSemicolons)).toEqual({
        papers: [],
        warnings: [
          "CSV row 2: Too many fields: expected 1 fields but parsed 3",
          "CSV row 3: Too many fields: expected 1 fields but parsed 3",
          "CSV row 4: Too many fields: expected 1 fields but parsed 3",
          "CSV row 2: missing title, skipped",
          "CSV row 3: missing title, skipped",
          "CSV row 4: missing title, skipped",
        ],
      });
    });

    it("a comma file in which two rows leave out their last cell and every row holds two semicolons imports nothing", () => {
      // No cell needs quoting here. Its rows have 4, 3, 4 and 3 cells as
      // comma-separated text and 3 each as semicolon-separated text, so the
      // semicolon is guessed, as above. PapaParse 5.5.3 kept the comma and
      // imported all four papers, with a warning for each short row.
      expect(parseCSV(FILES.shortRowsRegularSemicolons)).toEqual({
        papers: [],
        warnings: [
          "CSV row 2: Too many fields: expected 1 fields but parsed 3",
          "CSV row 3: Too many fields: expected 1 fields but parsed 3",
          "CSV row 4: Too many fields: expected 1 fields but parsed 3",
          "CSV row 5: Too many fields: expected 1 fields but parsed 3",
          "CSV row 2: missing title, skipped",
          "CSV row 3: missing title, skipped",
          "CSV row 4: missing title, skipped",
          "CSV row 5: missing title, skipped",
        ],
      });
    });

    it("KNOWN INTEGRITY RISK: a file that is regular only under another delimiter is imported under it, without a warning", () => {
      // Written as comma-separated text with a first column named "Title|code",
      // and unquoted commas in two of its titles. Every row holds one pipe, so
      // the pipe is guessed: three papers are imported with no warning, each
      // title is the text before the pipe, and the year column is lost. This
      // is the outcome to design away, not to rely on.
      const { papers, warnings } = parseCSV(FILES.raggedCommaRegularPipes);
      expect(warnings).toEqual([]);
      expect(papers.map((p) => [p.title, p.year])).toEqual([
        ["Effects of A, B", null],
        ["Plain", null],
        ["C, D, E, F", null],
      ]);
    });

    it("after a blank first line, the first of a padded and an unpadded Title column supplies the title", () => {
      expect(titles(FILES.blankLineThenPaddedDuplicateTitles)).toEqual(["A"]);
    });

    it("after a blank first line, the last of two identical Title columns supplies the title", () => {
      // Without the blank line the first one does (see the supported files above).
      expect(titles(FILES.blankLineThenDuplicateTitles)).toEqual(["B"]);
    });
  });
});

describe("the two PapaParse builds", () => {
  it("are the package's main and browser entries, and are two different modules", () => {
    expect(PAPAPARSE_PACKAGE.main).toBe("papaparse.js");
    expect(PAPAPARSE_PACKAGE.browser).toBe("papaparse.min.js");
    expect(minified).not.toBe(ordinary);
    expect(typeof ordinary.parse).toBe("function");
    expect(typeof minified.parse).toBe("function");
  });

  it("are reached by parseCSV through the ordinary build, with the options the direct calls in these suites use", () => {
    // The library adds its own defaults to the object it is given, so the options are copied as they arrive.
    const received: Record<string, unknown>[] = [];
    const parse = ordinary.parse as (input: unknown, config?: unknown) => unknown;
    vi.spyOn(ordinary, "parse").mockImplementation(((input: unknown, config?: Record<string, unknown>) => {
      received.push({ ...config });
      return parse(input, config);
    }) as unknown as (typeof ordinary)["parse"]);

    expect(parseCSV(FILES.commaDelimited).papers).toHaveLength(2);
    expect(received).toHaveLength(1);

    const [passed] = received;
    const used = paperlumeCsvOptions();
    expect(Object.keys(passed).sort()).toEqual(Object.keys(used).sort());
    expect(passed.header).toBe(used.header);
    expect(passed.skipEmptyLines).toBe(used.skipEmptyLines);
    for (const header of ["  Title ", `${TAB}Year`, `${BOM}Title`, "plain"]) {
      expect((passed.transformHeader as (h: string) => string)(header)).toBe(used.transformHeader(header));
    }
  });

  it("return the same data, errors and metadata for every file in this suite", () => {
    const texts = Object.entries({ ...FILES, ...COMPARED_ONLY });
    expect(texts.length).toBeGreaterThan(50);
    for (const [name, text] of texts) {
      const fromMain = ordinary.parse(text, paperlumeCsvOptions());
      const fromBrowser = minified.parse(text, paperlumeCsvOptions());
      expect(fromBrowser, name).toEqual(fromMain);
      expect(JSON.stringify(fromBrowser), name).toBe(JSON.stringify(fromMain));
    }
  });
});
