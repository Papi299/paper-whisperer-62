import { test, expect, type Page, type Route } from "@playwright/test";
import { waitForDashboard } from "./helpers";

/**
 * PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001A — a file import whose
 * normalization Worker cannot load ends promptly with every record failed; a
 * second attempt in the same open dialog fails the same way instead of waiting
 * forever; and once the Worker script loads again, the next attempt imports
 * every record.
 *
 * Imports of more than ten records are normalized in a Web Worker, started on
 * first use. After a release that changes the Worker file, a tab opened before
 * it that has not started its Worker yet asks for the previous release's
 * Worker script, which is no longer served. The first test stands in for that
 * with one scoped browser interception (`page.route`) that answers the Worker
 * script request with 404, the way a missing asset is answered. Nothing else is
 * intercepted, in either test: the parser, the hook, the importer, the insert
 * and assignment RPCs and the database are the real ones.
 *
 * What the first test checks, against the real local stack, with every attempt
 * assigned to a disposable project in the dialog's assign-on-import section:
 *  - each failed attempt asks for the Worker script on a fresh Worker (never
 *    the failed one), ends with all eleven records failed and shows one
 *    "Normalization failed" notification; no monitored paper-insertion or
 *    assignment RPC request is sent and the library count is unchanged;
 *  - after the script is served again, the next attempt in the same dialog
 *    adds all eleven records and assigns each one to the project, and the
 *    stored `raw_keywords` keep a parsed file's decode-once representation
 *    (Q3-PR2);
 *  - the hook's console lines name no record content.
 *
 * PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001B — the second test serves a
 * synthetic stand-in in the Worker script's place, which throws an error
 * quoting a record's title. Unless the Worker's `error` event is cancelled, a
 * browser goes on to report such an error as one of the page's own: it
 * dispatches it at `window`, then reports it as an uncaught error, which
 * Playwright showed as a page error in Firefox and WebKit in the browser runs,
 * while in Chromium, with a hook that ends the Worker inside its handler, as
 * this one does, but does not cancel the event, the error went to Chromium's
 * own console (seen in its process log) and Playwright reported it neither as a
 * console message nor as a page error. The test
 * checks that the stand-in's error did quote a record, that no error event
 * carrying record text reached `window`, and that no page error or Playwright
 * console message carried it; in Chromium, the browser this config runs, the
 * `window` check is the one that fails when the event is not cancelled. It
 * also checks that the import failed with the fixed message, sent no monitored
 * paper-insertion or assignment RPC request, left the library count unchanged
 * and ended the Worker, and that the next attempt, on the real Worker, imports
 * every record. An error that reaches a Worker after it is retired is covered
 * by the hook's lifecycle unit tests, not here.
 *
 * Mutating, but only within fixtures it owns: one project and eleven papers
 * named with the prefix below, all under the test user's own row-level
 * security. The project is created and deleted through the client; the papers
 * are imported through the real Add Papers dialog and removed through
 * `delete_papers_with_attachment_cleanup`. The sweep runs before and after and
 * tolerates finding nothing, so the spec is order-independent and leaves the
 * seeded library as it found it within its own run. No Edge Function, provider
 * or AI request is made.
 */

const CLIENT_MODULE_PATH = "/src/integrations/supabase/client.ts";
/** The Worker script as the Vite dev server serves it (`?worker_file&type=module`). */
const WORKER_SCRIPT_PATH = "/src/workers/normalization.worker.ts";
/** Every request that assigns imported papers to projects or tags. */
const ASSIGNMENT_RPC = /\/rpc\/bulk_(set|add)_paper_(projects|tags)$/;
const PREFIX = "NWF-E2E";
const PROJECT_NAME = `${PREFIX} Project`;
/** Any of the records' titles, e.g. "NWF-E2E 01 normalization worker lifecycle". */
const RECORD_TITLE = new RegExp(`${PREFIX} \\d{2} `);
/** One more than the main-thread threshold, so the Worker normalizes the batch. */
const RECORDS = 11;
const COULD_NOT_COMPLETE =
  "Paper normalization could not complete. You can try the import again; if it keeps failing, refresh the page.";
const SCRIPT_DID_NOT_LOAD =
  "[NormalizationWorker] the Worker script did not load or could not start; the Worker was stopped and 1 pending request(s) were rejected.";
const RAISED_AN_ERROR =
  "[NormalizationWorker] the Worker raised an uncaught error; the Worker was stopped and 1 pending request(s) were rejected.";
/** Where the stand-in Worker below tells this spec, and nothing else, what it throws. */
const WITNESS_CHANNEL = "nwf-e2e-thrown";
/**
 * A synthetic stand-in for a normalizer that fails on a record: for every
 * request it throws an error quoting the first record's title. It sends the
 * same text on WITNESS_CHANNEL first, so the test can tell that the error it
 * threw carried record text without relying on the browser's own reports.
 */
const THROWING_WORKER_SCRIPT = `
const witness = new BroadcastChannel(${JSON.stringify(WITNESS_CHANNEL)});
self.onmessage = (event) => {
  const text = "could not normalize " + JSON.stringify(event.data.papers[0].title);
  witness.postMessage(text);
  throw new Error(text);
};
`;

type Recorded = { windowErrors: string[]; thrown: string[] };

/**
 * From the next navigation on, record the text of every `error` event that
 * reaches `window` (in the capture phase, so before any other listener) and
 * whatever the stand-in Worker says it threw.
 */
async function recordErrors(page: Page) {
  await page.addInitScript((channel) => {
    const recorded: Recorded = { windowErrors: [], thrown: [] };
    Object.defineProperty(window, "__nwfRecorded", { value: recorded });
    window.addEventListener(
      "error",
      (event) => recorded.windowErrors.push(`${event.message ?? ""} ${event.filename ?? ""}`),
      true,
    );
    new BroadcastChannel(channel).onmessage = (event) => recorded.thrown.push(String(event.data));
  }, WITNESS_CHANNEL);
}

async function readRecorded(page: Page): Promise<Recorded> {
  return page.evaluate(() => (window as unknown as { __nwfRecorded: Recorded }).__nwfRecorded);
}

/** Eleven RIS records; the first carries an entity-encoded keyword. */
function risFile() {
  const records = Array.from({ length: RECORDS }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return [
      "TY  - JOUR",
      `TI  - ${PREFIX} ${n} normalization worker lifecycle`,
      "AU  - Lifecycle, Ada",
      "PY  - 2024",
      "JO  - Journal of Worker Lifecycles",
      ...(i === 0 ? ["KW  - R&amp;amp;D", "KW  - heart attack"] : []),
      "ER  - ",
    ].join("\n");
  });
  return {
    name: "normalization-worker-failure.ris",
    mimeType: "application/x-research-info-systems",
    buffer: Buffer.from(`${records.join("\n\n")}\n`),
  };
}

/** Delete every paper this spec owns, then its project. Tolerates finding nothing. */
async function sweep(page: Page): Promise<{ papers: number; projects: number }> {
  return page.evaluate(
    async ({ modPath, prefix, projectName }) => {
      const { supabase } = await import(modPath);
      const found = await supabase.from("papers").select("id").like("title", `${prefix}%`);
      if (found.error) throw new Error(`sweep papers: ${found.error.message}`);
      const ids = (found.data ?? []).map((row: { id: string }) => row.id);
      if (ids.length > 0) {
        const deleted = await supabase.rpc("delete_papers_with_attachment_cleanup", { p_paper_ids: ids });
        if (deleted.error) throw new Error(`sweep delete papers: ${deleted.error.message}`);
      }
      const projects = await supabase.from("projects").delete().eq("name", projectName).select("id");
      if (projects.error) throw new Error(`sweep delete project: ${projects.error.message}`);
      return { papers: ids.length, projects: (projects.data ?? []).length };
    },
    { modPath: CLIENT_MODULE_PATH, prefix: PREFIX, projectName: PROJECT_NAME },
  );
}

/** Create this spec's project as the signed-in user; returns its id. */
async function createProject(page: Page): Promise<string> {
  return page.evaluate(
    async ({ modPath, name }) => {
      const { supabase } = await import(modPath);
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw new Error("create project: no signed-in user");
      const created = await supabase.from("projects").insert({ name, user_id: data.user.id }).select("id").single();
      if (created.error) throw new Error(`create project: ${created.error.message}`);
      return created.data.id as string;
    },
    { modPath: CLIENT_MODULE_PATH, name: PROJECT_NAME },
  );
}

/** The library's paper count and this spec's papers, as stored. */
async function readLibrary(page: Page) {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      const all = await supabase.from("papers").select("id", { count: "exact", head: true });
      if (all.error) throw new Error(`count papers: ${all.error.message}`);
      const mine = await supabase
        .from("papers")
        .select("title, raw_keywords")
        .like("title", `${prefix}%`)
        .order("title");
      if (mine.error) throw new Error(`read papers: ${mine.error.message}`);
      return {
        total: all.count as number,
        papers: (mine.data ?? []) as { title: string; raw_keywords: string[] }[],
      };
    },
    { modPath: CLIENT_MODULE_PATH, prefix: PREFIX },
  );
}

/** The titles of the papers stored as assigned to the project, sorted. */
async function readAssigned(page: Page, projectId: string): Promise<string[]> {
  return page.evaluate(
    async ({ modPath, projectId }) => {
      const { supabase } = await import(modPath);
      const rows = await supabase.from("paper_projects").select("papers(title)").eq("project_id", projectId);
      if (rows.error) throw new Error(`read assignments: ${rows.error.message}`);
      return ((rows.data ?? []) as { papers: { title: string } }[]).map((row) => row.papers.title).sort();
    },
    { modPath: CLIENT_MODULE_PATH, projectId },
  );
}

/** Choose the file; returns once it is parsed and the assign section is shown. */
async function chooseFile(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.locator("#file-import-input").setInputFiles(risFile());
  await expect(dialog.getByText(`Found ${RECORDS} papers`, { exact: true })).toBeVisible();
}

/** Tick the project in the assign section's desktop popover. */
async function assignProject(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Projects", exact: true }).click();
  // The popover is modal, so while it is open it is the only dialog in the
  // accessibility tree: the option is looked up on the page.
  await page.getByRole("option", { name: PROJECT_NAME, exact: true }).click();
  // One Escape closes the popover, not the Add Papers dialog.
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "1 project", exact: true })).toBeVisible();
}

/**
 * The one "Normalization failed" notification a failed attempt shows, closed by
 * hand with its own button, as a user would. Left open it sits over the
 * dialog's bottom-right buttons, and a pointer over it pauses its timer. The
 * dialog ignores presses inside the toaster, so closing it keeps the dialog.
 */
async function closeFailureNotification(page: Page) {
  const item = page
    .getByRole("region", { name: /^Notifications\b/ })
    .getByRole("listitem")
    .filter({ has: page.getByText("Normalization failed", { exact: true }) });
  await expect(item).toBeVisible();
  await expect(item.getByText(COULD_NOT_COMPLETE, { exact: true })).toBeVisible();
  await item.hover();
  await item.getByRole("button", { name: "Close toast" }).click();
  await expect(item).toBeHidden({ timeout: 5_000 });
}

/** Import the parsed file, still assigned to the project; returns once the run has ended. */
async function runImport(page: Page) {
  const dialog = page.getByRole("dialog");
  // The selection outlives "Import Another File", so every attempt carries it.
  await expect(dialog.getByRole("button", { name: "1 project", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: `Import ${RECORDS} Papers`, exact: true }).click();
  // The product's own end state, never a sleep. A run that waited on a dead
  // Worker would never show it, so a short bound keeps that failure cheap.
  // The results appear only after the importer's assignment step has finished.
  await expect(dialog.getByText("File Import Results", { exact: true })).toBeVisible({ timeout: 15_000 });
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

test("a file import whose normalization Worker cannot load fails promptly, twice, then succeeds once the Worker loads", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await sweep(page);
  const projectId = await createProject(page);
  // Reload so the Add Papers dialog lists the new project.
  await page.reload({ waitUntil: "networkidle" });
  await waitForDashboard(page);
  const before = await readLibrary(page);
  expect(before.papers).toEqual([]);

  const workerScriptRequests: string[] = [];
  const insertRequests: string[] = [];
  const assignmentRequests: string[] = [];
  const consoleLines: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === WORKER_SCRIPT_PATH) workerScriptRequests.push(url.pathname);
    if (request.method() !== "POST") return;
    if (url.pathname.endsWith("/rpc/safe_bulk_insert_papers")) insertRequests.push(url.pathname);
    if (ASSIGNMENT_RPC.test(url.pathname)) assignmentRequests.push(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
  });
  page.on("console", (message) => consoleLines.push(message.text()));

  let refused = 0;
  const isWorkerScript = (url: URL) => url.pathname === WORKER_SCRIPT_PATH;
  const missingScript = (route: Route) => {
    refused += 1;
    return route.fulfill({ status: 404, contentType: "text/plain; charset=utf-8", body: "NOT_FOUND" });
  };
  await page.route(isWorkerScript, missingScript);

  await page.getByRole("button", { name: /add papers/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: /file/i }).click();

  // Attempt 1: the Worker script is missing.
  await chooseFile(page);
  await assignProject(page);
  await runImport(page);
  await expect(dialog.getByText(`${RECORDS} failed`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^\d+ added$/)).toHaveCount(0);
  await closeFailureNotification(page);
  expect(refused).toBe(1);

  // Attempt 2, same open dialog: a fresh Worker asks for the script again and
  // fails the same way. The failed Worker is never reused, so nothing waits.
  await dialog.getByRole("button", { name: "Import Another File", exact: true }).click();
  await chooseFile(page);
  await runImport(page);
  await expect(dialog.getByText(`${RECORDS} failed`, { exact: true })).toBeVisible();
  await closeFailureNotification(page);
  expect(refused).toBe(2);
  // Neither failed attempt wrote anything: no paper and no assignment, by
  // request and as stored.
  expect(insertRequests).toEqual([]);
  expect(assignmentRequests).toEqual([]);
  expect((await readLibrary(page)).total).toBe(before.total);
  expect(await readAssigned(page, projectId)).toEqual([]);

  // Attempt 3: the script is served again; the next attempt imports everything.
  await page.unroute(isWorkerScript, missingScript);
  await dialog.getByRole("button", { name: "Import Another File", exact: true }).click();
  await chooseFile(page);
  await runImport(page);
  await expect(dialog.getByText(`${RECORDS} added`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^\d+ failed$/)).toHaveCount(0);
  expect(workerScriptRequests).toHaveLength(3);
  expect(insertRequests.length).toBeGreaterThan(0);
  expect(assignmentRequests).toEqual(["bulk_set_paper_projects"]);

  const after = await readLibrary(page);
  expect(after.total).toBe(before.total + RECORDS);
  expect(after.papers).toHaveLength(RECORDS);
  // Every imported paper carries the project chosen before the failed attempts.
  expect(await readAssigned(page, projectId)).toEqual(after.papers.map((paper) => paper.title).sort());
  // A parsed file's keywords are decoded exactly once on the way in (Q3-PR2):
  // "R&amp;amp;D" is stored as "R&amp;D", neither undecoded nor decoded twice.
  expect(after.papers[0]).toEqual({
    title: `${PREFIX} 01 normalization worker lifecycle`,
    raw_keywords: ["R&amp;D", "heart attack"],
  });

  // The hook said why, once per failed Worker, and named no record.
  expect(consoleLines.filter((line) => line.startsWith("[NormalizationWorker]"))).toEqual([
    SCRIPT_DID_NOT_LOAD,
    SCRIPT_DID_NOT_LOAD,
  ]);
  expect(consoleLines.filter((line) => RECORD_TITLE.test(line))).toEqual([]);

  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  expect(await sweep(page)).toEqual({ papers: RECORDS, projects: 1 });
  expect((await readLibrary(page)).total).toBe(before.total);
});

test("a Worker error quoting a record fails the import without exposing the title in monitored page diagnostics, and the next attempt succeeds", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await sweep(page);
  const projectId = await createProject(page);
  await recordErrors(page);
  // Reload so the Add Papers dialog lists the new project, with the recorder in place.
  await page.reload({ waitUntil: "networkidle" });
  await waitForDashboard(page);
  const before = await readLibrary(page);
  expect(before.papers).toEqual([]);

  const workerScriptRequests: string[] = [];
  const insertRequests: string[] = [];
  const assignmentRequests: string[] = [];
  const consoleLines: string[] = [];
  const pageErrors: string[] = [];
  const workers: { path: string; closed: boolean }[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === WORKER_SCRIPT_PATH) workerScriptRequests.push(url.pathname);
    if (request.method() !== "POST") return;
    if (url.pathname.endsWith("/rpc/safe_bulk_insert_papers")) insertRequests.push(url.pathname);
    if (ASSIGNMENT_RPC.test(url.pathname)) assignmentRequests.push(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
  });
  page.on("console", (message) => consoleLines.push(message.text()));
  page.on("pageerror", (error) => pageErrors.push(`${error.message}\n${error.stack ?? ""}`));
  page.on("worker", (worker) => {
    const entry = { path: new URL(worker.url()).pathname, closed: false };
    workers.push(entry);
    worker.on("close", () => {
      entry.closed = true;
    });
  });

  let served = 0;
  const isWorkerScript = (url: URL) => url.pathname === WORKER_SCRIPT_PATH;
  const throwingScript = (route: Route) => {
    served += 1;
    return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: THROWING_WORKER_SCRIPT });
  };
  await page.route(isWorkerScript, throwingScript);

  await page.getByRole("button", { name: /add papers/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: /file/i }).click();

  // Attempt 1: the stand-in throws on the batch.
  await chooseFile(page);
  await assignProject(page);
  await runImport(page);
  await expect(dialog.getByText(`${RECORDS} failed`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^\d+ added$/)).toHaveCount(0);
  await closeFailureNotification(page);
  expect(served).toBe(1);
  expect(insertRequests).toEqual([]);
  expect(assignmentRequests).toEqual([]);
  expect((await readLibrary(page)).total).toBe(before.total);
  // The Worker that threw was ended, not kept for the next attempt.
  await expect.poll(() => workers).toEqual([{ path: WORKER_SCRIPT_PATH, closed: true }]);

  // The error the stand-in threw quoted a record...
  await expect.poll(async () => (await readRecorded(page)).thrown).toEqual([expect.stringMatching(RECORD_TITLE)]);
  // ...yet none of it reached `window` as an error event: in Chromium, the
  // browser this config runs, this is the check that fails when the event is
  // not cancelled. The page-error check would also fail in Firefox and WebKit.
  // The only `[NormalizationWorker]` console line is the hook's own fixed one.
  expect((await readRecorded(page)).windowErrors.filter((text) => RECORD_TITLE.test(text))).toEqual([]);
  expect(pageErrors.filter((text) => RECORD_TITLE.test(text))).toEqual([]);
  expect(consoleLines.filter((line) => RECORD_TITLE.test(line))).toEqual([]);
  expect(consoleLines.filter((line) => line.startsWith("[NormalizationWorker]"))).toEqual([RAISED_AN_ERROR]);

  // Attempt 2: the real Worker script; a fresh Worker imports every record.
  await page.unroute(isWorkerScript, throwingScript);
  await dialog.getByRole("button", { name: "Import Another File", exact: true }).click();
  await chooseFile(page);
  await runImport(page);
  await expect(dialog.getByText(`${RECORDS} added`, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^\d+ failed$/)).toHaveCount(0);
  expect(workerScriptRequests).toHaveLength(2);
  expect(assignmentRequests).toEqual(["bulk_set_paper_projects"]);
  const after = await readLibrary(page);
  expect(after.total).toBe(before.total + RECORDS);
  expect(await readAssigned(page, projectId)).toEqual(after.papers.map((paper) => paper.title).sort());

  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  expect(await sweep(page)).toEqual({ papers: RECORDS, projects: 1 });
  expect((await readLibrary(page)).total).toBe(before.total);
});
