import { test, expect, type Page } from "@playwright/test";
import { getPaperCount, waitForDashboard } from "./helpers";

/**
 * PAPERLUME-PAPAPARSE-SECURITY-UPGRADE-001B — a CSV file chosen in Add Papers →
 * File is parsed, previewed, imported and stored as the file says.
 *
 * CSV is the one import format that a third-party library parses (PapaParse),
 * so a dependency upgrade can change what a file imports as without any change
 * to this repository. The unit suites (`csvImport.contract.test.ts`,
 * `csvImport.parsingCost.test.ts`) cover the parser case by case. This spec
 * covers the path around it once, in a real browser against the real local
 * stack: the file input, the browser's own decoding of the file, the preview,
 * the importer, the bulk-insert RPC and the stored rows.
 *
 * The file is small and synthetic: a byte-order mark, CRLF between records,
 * one row whose quoted cells hold a comma, doubled quotes and a line break,
 * one plain row, and one row with a title only. Nothing is intercepted. Large
 * or adversarial input never goes through this suite; the parsing-cost checks
 * are unit tests.
 *
 * Mutating, but only within fixtures it owns: three papers whose titles start
 * with the prefix below, under the test user's own row-level security. They are
 * imported through the real Add Papers dialog and removed through
 * `delete_papers_with_attachment_cleanup`. The sweep runs before and after and
 * tolerates finding nothing, so the spec is order-independent and leaves the
 * seeded library as it found it within its own run. No Edge Function, provider
 * or AI request is made.
 */

const CLIENT_MODULE_PATH = "/src/integrations/supabase/client.ts";
const PREFIX = "CSV-E2E";
const FILE_NAME = "csv-import-e2e.csv";

// Built from code points, so no character of the file depends on how this spec is saved.
const BOM = String.fromCodePoint(0xfeff);
const E_ACUTE = String.fromCodePoint(0xe9);
const I_ACUTE = String.fromCodePoint(0xed);
const U_UMLAUT = String.fromCodePoint(0xfc);
const CJK = String.fromCodePoint(0x7814, 0x7a76);
/** What the preview shows for a paper without a year or without authors. */
const NONE = String.fromCodePoint(0x2014);

/**
 * The file: a byte-order mark, CRLF between records, a line feed inside the
 * quoted abstract. The identifiers are a nine-digit PMID and reserved 10.5555
 * DOIs that no other spec uses, so they cannot collide with the seed.
 */
const CSV_TEXT =
  BOM +
  [
    "Title,Authors,Year,Journal,PMID,DOI,Keywords,Abstract",
    `"${PREFIX} 01 quoted title, with a comma and ""doubled"" quotes",Garc${I_ACUTE}a A; M${U_UMLAUT}ller J,2021,Journal of Synthetic Imports,900500001,10.5555/csv-e2e.1,csv e2e alpha; csv e2e beta,"Background: first line, caf${E_ACUTE}.\nMethods: second line; ""quoted"" words."`,
    `${PREFIX} 02 plain row,Solo B,1999,,,10.5555/csv-e2e.2,,`,
    `${PREFIX} 03 ${CJK} title only,,,,,,,`,
    "",
  ].join("\r\n");

/** What the file says, in title order, and so what the library must hold after the import. */
const EXPECTED = [
  {
    title: `${PREFIX} 01 quoted title, with a comma and "doubled" quotes`,
    authors: [`Garc${I_ACUTE}a A`, `M${U_UMLAUT}ller J`],
    year: 2021,
    journal: "Journal of Synthetic Imports",
    pmid: "900500001",
    doi: "10.5555/csv-e2e.1",
    abstract: `Background: first line, caf${E_ACUTE}.\nMethods: second line; "quoted" words.`,
    raw_keywords: ["csv e2e alpha", "csv e2e beta"],
  },
  {
    title: `${PREFIX} 02 plain row`,
    authors: ["Solo B"],
    year: 1999,
    journal: null,
    pmid: null,
    doi: "10.5555/csv-e2e.2",
    abstract: null,
    raw_keywords: [],
  },
  {
    title: `${PREFIX} 03 ${CJK} title only`,
    authors: [],
    year: null,
    journal: null,
    pmid: null,
    doi: null,
    abstract: null,
    raw_keywords: [],
  },
];

/** Delete every paper this spec owns. Tolerates finding nothing. */
async function sweep(page: Page): Promise<number> {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      const found = await supabase.from("papers").select("id").like("title", `${prefix}%`);
      if (found.error) throw new Error(`sweep papers: ${found.error.message}`);
      const ids = (found.data ?? []).map((row: { id: string }) => row.id);
      if (ids.length > 0) {
        const deleted = await supabase.rpc("delete_papers_with_attachment_cleanup", { p_paper_ids: ids });
        if (deleted.error) throw new Error(`sweep delete papers: ${deleted.error.message}`);
      }
      return ids.length;
    },
    { modPath: CLIENT_MODULE_PATH, prefix: PREFIX },
  );
}

/** The library's paper count and this spec's papers, as stored, in title order. */
async function readLibrary(page: Page) {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      const all = await supabase.from("papers").select("id", { count: "exact", head: true });
      if (all.error) throw new Error(`count papers: ${all.error.message}`);
      const mine = await supabase
        .from("papers")
        .select("title, authors, year, journal, pmid, doi, abstract, raw_keywords")
        .like("title", `${prefix}%`)
        .order("title");
      if (mine.error) throw new Error(`read papers: ${mine.error.message}`);
      return { total: all.count as number, papers: (mine.data ?? []) as Record<string, unknown>[] };
    },
    { modPath: CLIENT_MODULE_PATH, prefix: PREFIX },
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await waitForDashboard(page);
});

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: "e2e/.auth/user.json" });
  const page = await context.newPage();
  try {
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForDashboard(page);
    await sweep(page);
  } finally {
    await context.close();
  }
});

test("a CSV file chosen in Add Papers is previewed, imported and stored as the file says", async ({ page }) => {
  test.setTimeout(60_000);
  await sweep(page);
  const before = await readLibrary(page);
  expect(before.papers).toEqual([]);

  await page.getByRole("button", { name: /add papers/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: /file/i }).click();
  const panel = dialog.getByRole("tabpanel");

  // The file is chosen and parsed: its name, the count and no warning.
  await panel.locator("#file-import-input").setInputFiles({
    name: FILE_NAME,
    mimeType: "text/csv",
    buffer: Buffer.from(CSV_TEXT, "utf8"),
  });
  await expect(panel.getByText(FILE_NAME, { exact: true })).toBeVisible();
  await expect(panel.getByText(`Found ${EXPECTED.length} papers`, { exact: true })).toBeVisible();
  await expect(panel.getByText(/^\d+ warnings?$/)).toHaveCount(0);

  // The preview shows each paper's number, title, year and first author.
  const rows = panel.locator("table tbody tr");
  await expect(rows).toHaveCount(EXPECTED.length);
  await expect(rows.nth(0).locator("td")).toHaveText(["1", EXPECTED[0].title, "2021", `Garc${I_ACUTE}a A +1`]);
  await expect(rows.nth(1).locator("td")).toHaveText(["2", EXPECTED[1].title, "1999", "Solo B"]);
  await expect(rows.nth(2).locator("td")).toHaveText(["3", EXPECTED[2].title, NONE, NONE]);

  // The import adds every paper: none skipped, none failed.
  await panel.getByRole("button", { name: `Import ${EXPECTED.length} Papers`, exact: true }).click();
  await expect(panel.getByText("File Import Results", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText(`${EXPECTED.length} added`, { exact: true })).toBeVisible();
  await expect(panel.getByText(/^\d+ (skipped|failed)$/)).toHaveCount(0);

  // The library holds three more papers, and each is stored as the file says.
  const after = await readLibrary(page);
  expect(after.total).toBe(before.total + EXPECTED.length);
  expect(after.papers).toEqual(EXPECTED);

  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  // The dashboard counts them too.
  await expect.poll(() => getPaperCount(page), { timeout: 15_000 }).toBe(after.total);

  expect(await sweep(page)).toBe(EXPECTED.length);
  expect((await readLibrary(page)).total).toBe(before.total);
});
