import { test, expect, type Frame, type Page, type Request, type Response, type Route } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { waitForDashboard } from "./helpers";
import { assertLocalSupabaseUrl } from "./support/backend-guard";

/**
 * PAPERLUME-PAPER-DELETION-RELIABILITY-001C — what a deletion whose answer is
 * lost shows, in a real browser against the real local database.
 *
 * The real UI sends the real `delete_papers_with_attachment_cleanup` request.
 * Playwright either forwards it to the local API — which commits it — and then
 * fails its delivery to the page (`route.fetch()`, then `route.abort()`), or
 * fails it before it leaves (nothing committed). The page sees the same network
 * error both times, so only a re-read can tell them apart.
 *
 * Every case proves, separately:
 * - what the database holds, read from Node by a client of its own (signed in
 *   as the same test user, under RLS, never through the page);
 * - what the browser sent: exactly one deletion request, no direct `DELETE` on
 *   `papers` (the pre-migration fallback), and the app's own exact-ID re-read;
 * - that the page was never reloaded or navigated;
 * - what the user is told and shown.
 *
 * Mutating only within fixtures it owns: papers whose titles start with
 * `PDO-E2E`, without attachments, inserted from Node under the test user's RLS
 * and swept through `delete_papers_with_attachment_cleanup` before every test
 * and after the suite, so it is order-independent and leaves the seeded library
 * as it found it. No Study Record, Edge Function, Storage object or provider is
 * involved. Environment values are read lazily, inside the tests, and never
 * printed.
 */

const PREFIX = "PDO-E2E";
const DELETE_RPC_PATH = "/rest/v1/rpc/delete_papers_with_attachment_cleanup";
const PAPERS_PATH = "/rest/v1/papers";

const UNCONFIRMED = "Deletion could not be confirmed";
const SINGLE_ABSENT = "Your library has been refreshed, and this paper is no longer in it.";
const SINGLE_PRESENT = "Your library has been refreshed and still contains this paper.";
const BULK_ABSENT = "Your library has been refreshed, and the selected papers are no longer in it.";
const UNCHECKED = "Your library could not be checked. Reload the page before you try again.";

/** Every list column is an array, as every import path writes it. */
const EMPTY_LISTS = { authors: [], keywords: [], raw_keywords: [], mesh_terms: [], substances: [] };

// ── The independent database reader ─────────────────────────────────────────

let independent: { client: SupabaseClient; userId: string } | null = null;

/** A Node-side client with a session of its own. Signs in once per worker. */
async function database() {
  if (independent) return independent;
  const url = assertLocalSupabaseUrl(process.env.VITE_SUPABASE_URL, "VITE_SUPABASE_URL");
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const email = process.env.TEST_USER_EMAIL;
  const password = process.env.TEST_USER_PASSWORD;
  if (!key || !email || !password) throw new Error("the local API key or test credentials are missing");
  const client = createClient(url.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error("the independent reader could not sign in");
  independent = { client, userId: data.user.id };
  return independent;
}

/** The requested ids the database still holds for the test user, sorted. */
async function storedIds(ids: readonly string[]): Promise<string[]> {
  const { client, userId } = await database();
  const { data, error } = await client.from("papers").select("id").eq("user_id", userId).in("id", [...ids]);
  if (error || !Array.isArray(data)) throw new Error(`independent read failed (${error?.code ?? "no rows array"})`);
  return data.map((row) => row.id as string).sort();
}

/** Remove every `PDO-E2E` paper. Tolerates finding none. */
async function sweep() {
  const { client } = await database();
  const { data, error } = await client.from("papers").select("id").ilike("title", `${PREFIX}%`);
  if (error || !Array.isArray(data)) throw new Error(`fixture sweep read failed (${error?.code ?? "no rows array"})`);
  if (data.length === 0) return;
  const { error: deleteError } = await client.rpc("delete_papers_with_attachment_cleanup", {
    p_paper_ids: data.map((row) => row.id as string),
  });
  if (deleteError) throw new Error(`fixture sweep failed (${deleteError.code})`);
}

/** Sweep, then insert one fixture paper per title. Returns title → id. */
async function createFixtures(titles: readonly string[]): Promise<Record<string, string>> {
  await sweep();
  const { client, userId } = await database();
  const { data, error } = await client
    .from("papers")
    .insert(titles.map((title) => ({ ...EMPTY_LISTS, user_id: userId, title, year: 1975, journal: "PDO-E2E Journal" })))
    .select("id, title");
  if (error || !Array.isArray(data) || data.length !== titles.length) {
    throw new Error(`fixture insert failed (${error?.code ?? "unexpected rows"})`);
  }
  const ids = Object.fromEntries(data.map((row) => [row.title as string, row.id as string]));
  expect(await storedIds(Object.values(ids))).toEqual(Object.values(ids).sort());
  return ids;
}

// ── The page ────────────────────────────────────────────────────────────────

function countLabel(page: Page) {
  return page.locator("p").filter({ hasText: /^\d+\s+papers?$/ });
}

function rowDelete(page: Page, title: string) {
  return page.getByRole("button", { name: `Delete ${title}`, exact: true });
}

/** Open a fresh Dashboard (a new query cache) with the fixtures in it; returns the total shown. */
async function openDashboard(page: Page, titles: readonly string[]): Promise<number> {
  await page.goto("/", { waitUntil: "networkidle" });
  await waitForDashboard(page);
  // Newest first: the fixtures are the top rows.
  for (const title of titles) await expect(rowDelete(page, title)).toBeVisible();
  const match = (await countLabel(page).textContent())?.match(/^(\d+)/);
  if (!match) throw new Error("no paper count on the Dashboard");
  // Set after the last navigation: a reload or navigation would lose it.
  await page.evaluate(() => {
    (window as unknown as { __pdoSamePage?: boolean }).__pdoSamePage = true;
  });
  return Number(match[1]);
}

async function stillTheSamePage(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __pdoSamePage?: boolean }).__pdoSamePage === true);
}

interface ExactIdRead {
  ids: string;
  status: number | null;
  body: unknown;
}

/** Everything the page sends that a deletion could be judged by. */
function watchDeletionTraffic(page: Page) {
  const seen = {
    deletionRequests: [] as unknown[],
    /** How each deletion request ended for the page: never with an answer here. */
    deletionFailures: [] as string[],
    directDeletes: 0,
    exactIdReads: [] as ExactIdRead[],
    navigations: 0,
  };
  const isExactIdRead = (url: URL) =>
    url.pathname === PAPERS_PATH && url.searchParams.get("select") === "id" && (url.searchParams.get("id") ?? "").startsWith("in.(");
  const onRequest = (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname === DELETE_RPC_PATH && request.method() === "POST") {
      seen.deletionRequests.push(JSON.parse(request.postData() ?? "null"));
    }
    if (url.pathname === PAPERS_PATH && request.method() === "DELETE") seen.directDeletes += 1;
    if (request.method() === "GET" && isExactIdRead(url)) {
      seen.exactIdReads.push({ ids: url.searchParams.get("id") ?? "", status: null, body: null });
    }
  };
  const onResponse = async (response: Response) => {
    const url = new URL(response.url());
    if (response.request().method() !== "GET" || !isExactIdRead(url)) return;
    const read = seen.exactIdReads.find((entry) => entry.ids === url.searchParams.get("id") && entry.status === null);
    if (!read) return;
    read.status = response.status();
    read.body = await response.json().catch(() => "unreadable");
  };
  const onNavigation = (frame: Frame) => {
    if (frame === page.mainFrame()) seen.navigations += 1;
  };
  const onRequestFailed = (request: Request) => {
    if (new URL(request.url()).pathname === DELETE_RPC_PATH) seen.deletionFailures.push(request.failure()?.errorText ?? "unknown");
  };
  page.on("request", onRequest);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);
  page.on("framenavigated", onNavigation);
  return seen;
}

type Delivery = "commit-then-lose" | "lose-before-commit" | "commit-then-lose-everything";

/**
 * Intercept the next deletion request. What the server answered, when it was
 * asked at all, is recorded; the page never receives it.
 */
async function loseNextDeletionAnswer(page: Page, delivery: Delivery) {
  const forwarded: { status: number; body: unknown }[] = [];
  await page.route(
    (url) => url.pathname === DELETE_RPC_PATH,
    async (route: Route) => {
      if (delivery !== "lose-before-commit") {
        const response = await route.fetch();
        forwarded.push({ status: response.status(), body: await response.json() });
      }
      if (delivery === "commit-then-lose-everything") {
        // The connection stays down: every read of `papers` after the lost
        // answer fails too, the app's exact-ID re-read and the library re-read
        // alike. In place before the page learns of the failure.
        await page.route(
          (url) => url.pathname === PAPERS_PATH,
          (read: Route) => {
            const method = read.request().method();
            return method === "GET" || method === "HEAD" ? read.abort("failed") : read.continue();
          },
        );
      }
      await route.abort("failed");
    },
    { times: 1 },
  );
  return forwarded;
}

/**
 * Wait until the deletion has settled: some outcome is shown, whichever. The
 * state checks then run before the wording checks, so a wrong outcome fails at
 * what the user is shown, not only at what they are told.
 */
async function waitForAnOutcome(page: Page) {
  await expect(
    page.getByText(/^(Deletion could not be confirmed|Paper deleted|Deleted \d+ paper\(s\)|Error deleting papers?|Papers? not deleted)$/).first(),
  ).toBeVisible();
}

/**
 * One line of evidence per case, printed before the checks so a failure keeps
 * it too: what the server answered, what the page received, what the database
 * holds, and what the page sent. Synthetic ids and statuses only.
 */
function recordEvidence(name: string, facts: Record<string, unknown>) {
  console.log(`[PDO-E2E evidence] ${JSON.stringify({ case: name, ...facts })}`);
}

async function expectNoOtherOutcome(page: Page) {
  for (const text of ["Paper deleted", "Error deleting paper", "Error deleting papers", "Paper not deleted", "Papers not deleted"]) {
    await expect(page.getByText(text, { exact: true }), `no "${text}" toast`).toHaveCount(0);
  }
  await expect(page.getByText(/^Deleted \d+ paper/), "no success toast").toHaveCount(0);
}

async function confirmRowDelete(page: Page, title: string) {
  await rowDelete(page, title).click();
  const confirm = page.getByRole("alertdialog");
  const button = confirm.getByRole("button", { name: "Delete", exact: true });
  // The dialog checks for study records before it enables Delete.
  await expect(button).toBeEnabled();
  await button.click();
}

// ── The cases ───────────────────────────────────────────────────────────────

test.describe("PAPER-DELETION-RELIABILITY-001C — a deletion whose answer is lost", () => {
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await sweep();
  });

  test.afterAll(async () => {
    if (!independent) return;
    await sweep();
    // Ends only this Node-side session; the browser's own session is untouched.
    await independent.client.auth.signOut({ scope: "local" });
    independent = null;
  });

  test("single · committed, answer lost: one request, an exact-ID re-read, the paper shown gone, no reload", async ({ page }) => {
    const title = `${PREFIX} single committed`;
    const ids = await createFixtures([title]);
    const id = ids[title];
    const total = await openDashboard(page, [title]);
    const traffic = watchDeletionTraffic(page);
    const forwarded = await loseNextDeletionAnswer(page, "commit-then-lose");

    await confirmRowDelete(page, title);
    await waitForAnOutcome(page);
    const storedAfter = await storedIds([id]);
    recordEvidence("single committed, answer lost", { requested: [id], storedBefore: [id], forwarded, ...traffic, storedAfter, samePage: await stillTheSamePage(page) });

    // The server committed it; only the answer was lost.
    expect(forwarded).toEqual([{ status: 200, body: [{ deleted_count: 1, queued_count: 0 }] }]);
    expect(traffic.deletionFailures).toEqual(["net::ERR_FAILED"]);
    expect(storedAfter).toEqual([]);
    // Shown as the database holds it, not as the snapshot from before.
    await expect(rowDelete(page, title)).toHaveCount(0);
    await expect(countLabel(page)).toHaveText(`${total - 1} papers`);
    // Told that it could not be confirmed, and what the re-read found.
    await expect(page.getByText(UNCONFIRMED, { exact: true })).toBeVisible();
    await expect(page.getByText(SINGLE_ABSENT, { exact: true })).toBeVisible();
    await expectNoOtherOutcome(page);
    // One request, never repeated, no fallback; the app re-read by exact id.
    expect(traffic.deletionRequests).toEqual([{ p_paper_ids: [id] }]);
    expect(traffic.directDeletes).toBe(0);
    expect(traffic.exactIdReads.length).toBeGreaterThanOrEqual(1);
    expect(traffic.exactIdReads.every((read) => read.ids.includes(id))).toBe(true);
    expect(traffic.exactIdReads.some((read) => read.status === 200 && Array.isArray(read.body) && read.body.length === 0)).toBe(true);
    expect(traffic.navigations).toBe(0);
    expect(await stillTheSamePage(page)).toBe(true);
  });

  test("bulk · committed, answer lost: the selected papers shown gone, the unselected one kept, one request", async ({ page }) => {
    const titles = [`${PREFIX} bulk committed A`, `${PREFIX} bulk committed B`, `${PREFIX} bulk committed C`];
    const ids = await createFixtures(titles);
    const selected = [ids[titles[0]], ids[titles[1]]];
    const total = await openDashboard(page, titles);

    for (const title of titles.slice(0, 2)) {
      await page.getByRole("checkbox", { name: `Select ${title}`, exact: true }).check();
    }
    await expect(page.getByText(/^2 selected$/)).toBeVisible();
    const traffic = watchDeletionTraffic(page);
    const forwarded = await loseNextDeletionAnswer(page, "commit-then-lose");

    await page.getByRole("region", { name: "Bulk actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Delete 2 papers?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await waitForAnOutcome(page);
    const storedAfter = await storedIds(Object.values(ids));
    recordEvidence("bulk committed, answer lost", { requested: selected, kept: [ids[titles[2]]], storedBefore: Object.values(ids).sort(), forwarded, ...traffic, storedAfter, samePage: await stillTheSamePage(page) });

    expect(forwarded).toEqual([{ status: 200, body: [{ deleted_count: 2, queued_count: 0 }] }]);
    expect(traffic.deletionFailures).toEqual(["net::ERR_FAILED"]);
    expect(storedAfter).toEqual([ids[titles[2]]]);
    await expect(rowDelete(page, titles[0])).toHaveCount(0);
    await expect(rowDelete(page, titles[1])).toHaveCount(0);
    await expect(rowDelete(page, titles[2])).toBeVisible();
    await expect(countLabel(page)).toHaveText(`${total - 2} papers`);
    await expect(page.getByRole("region", { name: "Bulk actions" })).toHaveCount(0);
    await expect(page.getByText(UNCONFIRMED, { exact: true })).toBeVisible();
    await expect(page.getByText(BULK_ABSENT, { exact: true })).toBeVisible();
    await expectNoOtherOutcome(page);
    expect(traffic.deletionRequests).toHaveLength(1);
    expect([...(traffic.deletionRequests[0] as { p_paper_ids: string[] }).p_paper_ids].sort()).toEqual([...selected].sort());
    expect(traffic.directDeletes).toBe(0);
    expect(traffic.exactIdReads.some((read) => read.status === 200 && Array.isArray(read.body) && read.body.length === 0)).toBe(true);
    expect(traffic.navigations).toBe(0);
    expect(await stillTheSamePage(page)).toBe(true);
  });

  test("single · lost before it reached the database: the paper comes back, one request, no claim either way", async ({ page }) => {
    const title = `${PREFIX} single uncommitted`;
    const ids = await createFixtures([title]);
    const id = ids[title];
    const total = await openDashboard(page, [title]);
    const traffic = watchDeletionTraffic(page);
    const forwarded = await loseNextDeletionAnswer(page, "lose-before-commit");

    await confirmRowDelete(page, title);
    await waitForAnOutcome(page);
    const storedAfter = await storedIds([id]);
    recordEvidence("single, lost before the database", { requested: [id], storedBefore: [id], forwarded, ...traffic, storedAfter, samePage: await stillTheSamePage(page) });

    expect(forwarded).toEqual([]);
    expect(traffic.deletionFailures).toEqual(["net::ERR_FAILED"]);
    expect(storedAfter).toEqual([id]);
    await expect(rowDelete(page, title)).toBeVisible();
    await expect(countLabel(page)).toHaveText(`${total} papers`);
    await expect(page.getByText(UNCONFIRMED, { exact: true })).toBeVisible();
    await expect(page.getByText(SINGLE_PRESENT, { exact: true })).toBeVisible();
    await expectNoOtherOutcome(page);
    expect(traffic.deletionRequests).toEqual([{ p_paper_ids: [id] }]);
    expect(traffic.directDeletes).toBe(0);
    expect(traffic.exactIdReads.some((read) => read.status === 200 && Array.isArray(read.body) && read.body.length === 1)).toBe(true);
    expect(traffic.navigations).toBe(0);
    expect(await stillTheSamePage(page)).toBe(true);
  });

  test("single · committed, then the re-read fails too: says it could not check, claims no refresh, invents no count", async ({ page }) => {
    const title = `${PREFIX} single unchecked`;
    const ids = await createFixtures([title]);
    const id = ids[title];
    const total = await openDashboard(page, [title]);
    const traffic = watchDeletionTraffic(page);
    const forwarded = await loseNextDeletionAnswer(page, "commit-then-lose-everything");

    await confirmRowDelete(page, title);
    await waitForAnOutcome(page);
    const storedAfter = await storedIds([id]);
    recordEvidence("single committed, re-read failed", { requested: [id], storedBefore: [id], forwarded, ...traffic, storedAfter, samePage: await stillTheSamePage(page) });

    // The database did delete it — which the page could not find out.
    expect(forwarded).toEqual([{ status: 200, body: [{ deleted_count: 1, queued_count: 0 }] }]);
    expect(traffic.deletionFailures).toEqual(["net::ERR_FAILED"]);
    expect(storedAfter).toEqual([]);
    // Nothing is known, so the last confirmed view stays: no row is removed on
    // a guess and the total is not lowered on one.
    await expect(rowDelete(page, title)).toBeVisible();
    await expect(countLabel(page)).toHaveText(`${total} papers`);
    await expect(page.getByText(UNCONFIRMED, { exact: true })).toBeVisible();
    await expect(page.getByText(UNCHECKED, { exact: true })).toBeVisible();
    await expect(page.getByText(/has been refreshed/)).toHaveCount(0);
    await expectNoOtherOutcome(page);
    expect(traffic.deletionRequests).toEqual([{ p_paper_ids: [id] }]);
    expect(traffic.directDeletes).toBe(0);
    expect(traffic.exactIdReads.length).toBeGreaterThanOrEqual(1);
    expect(traffic.exactIdReads.every((read) => read.status === null)).toBe(true);
    expect(traffic.navigations).toBe(0);
    expect(await stillTheSamePage(page)).toBe(true);
  });
});
