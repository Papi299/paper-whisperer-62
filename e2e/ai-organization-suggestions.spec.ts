import { test, expect, type Page, type Route } from "@playwright/test";
import {
  waitForDashboard,
  createProject,
  createTag,
  deleteProject,
  deleteTag,
  openEditPaperDialog,
} from "./helpers";

/**
 * AI-PROJECT-TAG-SUGGESTIONS-001B — the integrated Edit Paper experience,
 * end to end in a real browser against the local Supabase stack.
 *
 * ## No AI is called
 *
 * The browser's request to `/functions/v1/suggest-paper-organization` is
 * fulfilled by Playwright with deterministic contract data, so no Edge Function
 * runs, no Gemini request is made and no AI quota is spent — locally or
 * anywhere else. The spec also fails if the page reaches a Google host at all.
 *
 * ## What it proves that the unit tests cannot
 *
 *   - the **unsaved** draft really is what leaves the browser (asserted on the
 *     intercepted request body, not on a mocked function's arguments);
 *   - accepting an existing suggestion truly does not reach the database —
 *     proven by cancelling and reopening the dialog, which is the only way to
 *     see what was actually persisted;
 *   - an explicitly created Project/Tag really does survive that cancellation,
 *     because creation is immediate while the paper assignment is not;
 *   - Save Changes persists exactly the accepted assignments through the real
 *     `set_paper_projects` / `set_paper_tags` path;
 *   - with the assignment junctions SELECT-only for the browser (C48, replayed
 *     by the local stack), "Create & select" writes only the Project/Tag
 *     ENTITY, Save writes only through the setter RPCs, and no request ever
 *     writes `paper_projects` / `paper_tags` directly — asserted on the
 *     recorded Data API traffic.
 *
 * ## State
 *
 * Mutating, but only within fixtures it owns: two disposable Projects and three
 * disposable Tags (one Project and one Tag created through the management
 * modals, the rest created by the feature under test), all removed in
 * `afterAll`. Deleting them
 * cascades the junction rows away, so the paper's assignments are restored with
 * them. The one seeded paper it edits is the designated disposable
 * highest-order record, and the only field it touches — Study Type — is
 * reverted to its seeded empty value before the save. Order-independent.
 *
 * The large-library test (AI-ORGANIZATION-LIMITS-001A) also seeds 1,100 bulk
 * Tags with the user's own client and removes them, by name prefix, in a
 * `finally`; `afterAll` sweeps the same prefix again in case the test timed
 * out. That delete cascades the one assignment it saves.
 *
 * The output-capacity test (AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A)
 * works the same way under its own prefix: it seeds 5 Projects and 15 Tags,
 * creates one more of each through the feature, and removes all of them, with
 * the assignments it saves, in a `finally` that `afterAll` repeats.
 */

const SUGGEST_FUNCTION_PATH = "/functions/v1/suggest-paper-organization";

/** The designated disposable seed record: always the newest row, so always visible. */
const PAPER_TITLE = "E2E Primary Paper 120 — Disposable Highest-Order";

const STAMP = Date.now();
/** Pre-existing taxonomy the suggestions will recommend. */
const EXISTING_PROJECT = `_e2e_aiorg_proj_${STAMP}`;
const EXISTING_TAG = `_e2e_aiorg_tag_${STAMP}`;
/** Proposed-new taxonomy the user creates through the feature itself. */
const PROPOSED_TAG = `_e2e_aiorg_newtag_${STAMP}`;
const PROPOSED_PROJECT = `_e2e_aiorg_newproj_${STAMP}`;
/** A proposed-new Tag the Save test creates AND assigns (the one above is cancelled). */
const PROPOSED_SAVED_TAG = `_e2e_aiorg_newtag_saved_${STAMP}`;

/** An unsaved Study Type value that exists nowhere in the seed. */
const UNSAVED_STUDY_TYPE = `_e2e_unsaved_study_type_${STAMP}`;

/**
 * AI-ORGANIZATION-LIMITS-001A: a bulk Tag library large enough that its last
 * Tag sorts after row 1,000 of the name-ordered list whatever the seed holds —
 * 1,099 Tags with the same prefix and a lower number sort before it. The prefix
 * has no `_` or `%`, so the LIKE that removes them matches nothing else.
 */
const BULK_TAG_PREFIX = "e2e-aiorg-bulk-";
const BULK_TAG_COUNT = 1_100;
const bulkTagName = (i: number) => `${BULK_TAG_PREFIX}${STAMP}-${String(i).padStart(4, "0")}`;
const CLIENT_MODULE_PATH = "/src/integrations/supabase/client.ts";

/**
 * AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A: the Projects and Tags a
 * 28-item answer names, and the two the test creates through the feature. All
 * share this prefix, which has no `_` or `%`, so the LIKE that removes them
 * matches nothing else.
 */
const CAP_PREFIX = "e2e-aiorg-cap-";
const capProjectName = (n: number) => `${CAP_PREFIX}${STAMP}-project-${n}`;
const capTagName = (n: number) => `${CAP_PREFIX}${STAMP}-tag-${String(n).padStart(2, "0")}`;
const capNewProjectName = (n: number) => `${CAP_PREFIX}${STAMP}-new-project-${n}`;
const capNewTagName = (n: number) => `${CAP_PREFIX}${STAMP}-new-tag-${n}`;

/**
 * CORS headers for the stand-in response. The app (loopback Vite) and the local
 * Supabase API are different origins, so a fulfilled cross-origin response
 * still has to satisfy the browser's CORS check. Local test scaffolding, not a
 * copy of a production policy.
 */
const STAND_IN_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Hosts the browser must never reach during this spec. */
const PROVIDER_HOSTS = ["generativelanguage.googleapis.com", "googleapis.com", "google.com"];

/** One recorded invocation of the suggestion endpoint. */
interface SuggestInvocation {
  bodyKeys: string[];
  draftKeys: string[];
  paperId: string;
  title: string;
  abstract: string | null;
  keywords: string[];
  studyType: string | null;
  currentProjectIds: string[];
  currentTagIds: string[];
  /** Only the SHAPE of the credential is recorded — never the token value. */
  authorizationIsBearer: boolean;
  /** The raw body, so forbidden-field assertions can look at everything sent. */
  rawBody: string;
}

interface Recorder {
  invocations: SuggestInvocation[];
  providerRequests: string[];
  /** Real taxonomy ids, read from the app's own PostgREST reads. */
  projectIds: Map<string, string>;
  tagIds: Map<string, string>;
  /** Every Data API write the page sent, as `METHOD /rest/v1/<path>`. */
  dataApiWrites: string[];
}

function newRecorder(): Recorder {
  return {
    invocations: [],
    providerRequests: [],
    projectIds: new Map(),
    tagIds: new Map(),
    dataApiWrites: [],
  };
}

async function openDashboard(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  await waitForDashboard(page);
}

/**
 * Learn the real `projects.id` / `tags.id` values by reading the app's own
 * metadata queries as they fly past.
 *
 * The alternative — querying PostgREST directly from the test — would need the
 * anon key and the user's token handled outside the browser. Observing the
 * reads the app already performs needs neither, and it keeps the spec honest:
 * these are exactly the ids the UI is holding.
 */
function watchTaxonomyIds(page: Page, recorder: Recorder) {
  page.on("response", (response) => {
    const url = response.url();
    const isProjects = url.includes("/rest/v1/projects");
    const isTags = url.includes("/rest/v1/tags");
    if (!isProjects && !isTags) return;
    if (!response.ok()) return;

    void response
      .json()
      .then((body: unknown) => {
        if (!Array.isArray(body)) return;
        const target = isProjects ? recorder.projectIds : recorder.tagIds;
        for (const row of body) {
          if (
            row &&
            typeof row === "object" &&
            typeof (row as { id?: unknown }).id === "string" &&
            typeof (row as { name?: unknown }).name === "string"
          ) {
            target.set((row as { name: string }).name, (row as { id: string }).id);
          }
        }
      })
      .catch(() => {
        /* A body that is not JSON is not a taxonomy read. */
      });
  });
}

/**
 * Record every Data API write the page sends (DB-JUNCTION-DML-GRANT-HARDENING-001,
 * C48). The local stack replays every migration, so the assignment junctions
 * are SELECT-only for the browser here exactly as they are meant to be in
 * Production: a direct junction write would be refused. Recording the writes
 * lets the spec say more than "it worked" — that the entity was created in
 * `projects` / `tags`, the assignment went through the setter RPCs, and no
 * junction write was ever attempted.
 */
function watchDataApiWrites(page: Page, recorder: Recorder) {
  page.on("request", (request) => {
    const method = request.method();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    let pathname: string;
    try {
      pathname = new URL(request.url()).pathname;
    } catch {
      return;
    }
    if (pathname.startsWith("/rest/v1/")) recorder.dataApiWrites.push(`${method} ${pathname}`);
  });
}

const JUNCTION_WRITE = /^(POST|PATCH|PUT|DELETE) \/rest\/v1\/paper_(projects|tags)(\/|$)/;

function watchProviderHosts(page: Page, recorder: Recorder) {
  page.on("request", (request) => {
    let hostname: string;
    try {
      hostname = new URL(request.url()).hostname;
    } catch {
      return; // data:/blob: carry no host to check
    }
    if (PROVIDER_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))) {
      recorder.providerRequests.push(request.url());
    }
  });
}

/** What the stand-in endpoint should answer with for one test. */
interface StandInSuggestions {
  existingProjects?: Array<{ id: string; name: string; reason: string }>;
  existingTags?: Array<{ id: string; name: string; reason: string }>;
  newProjects?: Array<{ name: string; description: string | null; reason: string }>;
  newTags?: Array<{ name: string; reason: string }>;
}

/**
 * Fulfil `suggest-paper-organization` deterministically.
 *
 * `build` is called per request so a test can answer using values it only
 * learns from the request itself.
 */
async function routeSuggestions(
  page: Page,
  recorder: Recorder,
  build: (invocation: SuggestInvocation) => StandInSuggestions,
) {
  await page.route(
    (url) => url.pathname === SUGGEST_FUNCTION_PATH,
    async (route: Route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: STAND_IN_CORS_HEADERS, body: "" });
        return;
      }

      const raw = request.postData() ?? "{}";
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      const draft = (body.draft ?? {}) as Record<string, unknown>;

      const invocation: SuggestInvocation = {
        bodyKeys: Object.keys(body).sort(),
        draftKeys: Object.keys(draft).sort(),
        paperId: String(body.paperId ?? ""),
        title: String(draft.title ?? ""),
        abstract: typeof draft.abstract === "string" ? draft.abstract : null,
        keywords: Array.isArray(draft.keywords) ? (draft.keywords as string[]) : [],
        studyType: typeof draft.studyType === "string" ? draft.studyType : null,
        currentProjectIds: Array.isArray(body.currentProjectIds)
          ? (body.currentProjectIds as string[])
          : [],
        currentTagIds: Array.isArray(body.currentTagIds) ? (body.currentTagIds as string[]) : [],
        authorizationIsBearer: /^Bearer \S+$/.test(request.headers()["authorization"] ?? ""),
        rawBody: raw,
      };
      recorder.invocations.push(invocation);

      const answer = build(invocation);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: STAND_IN_CORS_HEADERS,
        body: JSON.stringify({
          existingProjects: answer.existingProjects ?? [],
          existingTags: answer.existingTags ?? [],
          newProjects: answer.newProjects ?? [],
          newTags: answer.newTags ?? [],
        }),
      });
    },
  );
}

const suggestionSection = (page: Page) => page.getByTestId("ai-organization-suggestions");

/** Set a controlled field to an exact value. */
async function setField(page: Page, label: string, value: string) {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).fill(value);
}

/**
 * Wait for the on-demand abstract to reach the draft.
 *
 * The suggestion action is deliberately held while a saved abstract this paper
 * is known to have is still loading — generating first would spend an AI
 * request on a draft the arriving text is about to invalidate. Asserting the
 * gate opens against the real query proves the guard releases rather than
 * deadlocking, which a mocked unit test cannot show.
 */
async function waitForDraftHydrated(page: Page) {
  await expect(page.getByRole("dialog").getByLabel("Abstract", { exact: true })).toHaveValue(
    /Deterministic abstract/,
  );
  await expect(page.getByTestId("ai-organization-hydrating")).toBeHidden();
  await expect(
    suggestionSection(page).getByRole("button", {
      name: /Suggest Projects & Tags|Suggest again/,
    }),
  ).toBeEnabled();
}

async function generateSuggestions(page: Page, recorder: Recorder) {
  const before = recorder.invocations.length;
  await suggestionSection(page)
    .getByRole("button", { name: /Suggest Projects & Tags|Suggest again/ })
    .click();
  await expect
    .poll(() => recorder.invocations.length, { timeout: 15_000 })
    .toBeGreaterThan(before);
}

/** The Projects selector's summary text ("2 projects selected" / "Select projects..."). */
const projectsTrigger = (page: Page) =>
  page.getByRole("dialog").getByRole("button", { name: /projects? selected|Select projects/ });
const tagsTrigger = (page: Page) =>
  page.getByRole("dialog").getByRole("button", { name: /tags? selected|Select tags/ });

async function closeDialogWithCancel(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

async function saveDialog(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
}

/** Insert the bulk Tags with the signed-in user's own client; returns the row count. */
async function seedBulkTags(page: Page): Promise<number> {
  const names = Array.from({ length: BULK_TAG_COUNT }, (_, i) => bulkTagName(i));
  return page.evaluate(
    async ({ modPath, names }) => {
      const { supabase } = await import(modPath);
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) throw new Error("seed: no signed-in user");
      const { error, count } = await supabase
        .from("tags")
        .insert(
          names.map((name: string) => ({ user_id: userId, name })),
          { count: "exact" },
        );
      if (error) throw new Error(`seed bulk tags: ${error.message}`);
      return (count as number | null) ?? -1;
    },
    { modPath: CLIENT_MODULE_PATH, names },
  );
}

/** Insert 5 Projects and 15 Tags with the signed-in user's own client; returns both row counts. */
async function seedCapacityTaxonomy(page: Page): Promise<[number, number]> {
  const projects = Array.from({ length: 5 }, (_, i) => capProjectName(i + 1));
  const tags = Array.from({ length: 15 }, (_, i) => capTagName(i + 1));
  return page.evaluate(
    async ({ modPath, projects, tags }) => {
      const { supabase } = await import(modPath);
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) throw new Error("seed: no signed-in user");
      const p = await supabase
        .from("projects")
        .insert(
          projects.map((name: string) => ({ user_id: userId, name })),
          { count: "exact" },
        );
      if (p.error) throw new Error(`seed capacity projects: ${p.error.message}`);
      const t = await supabase
        .from("tags")
        .insert(
          tags.map((name: string) => ({ user_id: userId, name })),
          { count: "exact" },
        );
      if (t.error) throw new Error(`seed capacity tags: ${t.error.message}`);
      return [(p.count as number | null) ?? -1, (t.count as number | null) ?? -1] as [number, number];
    },
    { modPath: CLIENT_MODULE_PATH, projects, tags },
  );
}

/** Remove every capacity Project and Tag (this run's and any residue); deleting cascades their assignments. */
async function removeCapacityTaxonomy(page: Page): Promise<number> {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      let removed = 0;
      for (const table of ["projects", "tags"]) {
        const { error, count } = await supabase
          .from(table)
          .delete({ count: "exact" })
          .like("name", `${prefix}%`);
        if (error) throw new Error(`remove capacity ${table}: ${error.message}`);
        removed += (count as number | null) ?? 0;
      }
      return removed;
    },
    { modPath: CLIENT_MODULE_PATH, prefix: CAP_PREFIX },
  );
}

/** Remove every bulk Tag (this run's and any residue); deleting cascades their assignments. */
async function removeBulkTags(page: Page): Promise<number> {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      const { error, count } = await supabase
        .from("tags")
        .delete({ count: "exact" })
        .like("name", `${prefix}%`);
      if (error) throw new Error(`remove bulk tags: ${error.message}`);
      return (count as number | null) ?? -1;
    },
    { modPath: CLIENT_MODULE_PATH, prefix: BULK_TAG_PREFIX },
  );
}

// ══════════════════════════════════════════════════════════════════════════

test.describe("AI organization suggestions in Edit Paper", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({ storageState: "e2e/.auth/user.json" });
    const page = await context.newPage();
    try {
      await openDashboard(page);
      // Tolerate residue from a previous `E2E_KEEP_LOCAL_STACK=1` debug run.
      await deleteProject(page, EXISTING_PROJECT);
      await deleteProject(page, PROPOSED_PROJECT);
      await deleteTag(page, EXISTING_TAG);
      await deleteTag(page, PROPOSED_TAG);
      await deleteTag(page, PROPOSED_SAVED_TAG);
      await createProject(page, EXISTING_PROJECT);
      await createTag(page, EXISTING_TAG);
    } finally {
      await context.close();
    }
  });

  test.afterAll(async ({ browser }) => {
    const context = await browser.newContext({ storageState: "e2e/.auth/user.json" });
    const page = await context.newPage();
    try {
      await openDashboard(page);
      // Deleting the taxonomy cascades `paper_projects` / `paper_tags` away, so
      // the seeded paper's assignments are restored along with it.
      await deleteProject(page, EXISTING_PROJECT);
      await deleteProject(page, PROPOSED_PROJECT);
      await deleteTag(page, EXISTING_TAG);
      await deleteTag(page, PROPOSED_TAG);
      await deleteTag(page, PROPOSED_SAVED_TAG);
      // The large-library test removes its bulk Tags in its own `finally`, but
      // that runs on the test's page, which is already closed if the test hit
      // its timeout. Sweep the prefix again from this fresh page — last, so a
      // failure here cannot skip the named-fixture deletions above. Normally
      // it deletes nothing. The output-capacity fixtures get the same sweep.
      await removeBulkTags(page);
      await removeCapacityTaxonomy(page);
    } finally {
      await context.close();
    }
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  });

  test("sends the unsaved draft, stages acceptance locally, and keeps an explicitly created Tag on cancel", async ({
    page,
  }) => {
    const recorder = newRecorder();
    watchTaxonomyIds(page, recorder);
    watchProviderHosts(page, recorder);
    watchDataApiWrites(page, recorder);

    await openDashboard(page);
    await expect
      .poll(() => recorder.projectIds.get(EXISTING_PROJECT), { timeout: 20_000 })
      .toBeTruthy();
    await expect.poll(() => recorder.tagIds.get(EXISTING_TAG), { timeout: 20_000 }).toBeTruthy();

    const projectId = recorder.projectIds.get(EXISTING_PROJECT)!;
    const tagId = recorder.tagIds.get(EXISTING_TAG)!;

    await routeSuggestions(page, recorder, () => ({
      existingProjects: [
        { id: projectId, name: EXISTING_PROJECT, reason: "Matches the fixture cohort." },
      ],
      existingTags: [{ id: tagId, name: EXISTING_TAG, reason: "Matches the fixture design." }],
      newTags: [{ name: PROPOSED_TAG, reason: "A concept the library does not cover yet." }],
    }));

    await openEditPaperDialog(page, PAPER_TITLE);
    await expect(suggestionSection(page)).toBeVisible();
    await waitForDraftHydrated(page);

    // ── The draft is changed but NOT saved ──────────────────────────────
    await setField(page, "Study Type", UNSAVED_STUDY_TYPE);

    await generateSuggestions(page, recorder);

    // ── The intercepted request carries the unsaved values ──────────────
    expect(recorder.invocations).toHaveLength(1);
    const invocation = recorder.invocations[0];
    expect(invocation.studyType).toBe(UNSAVED_STUDY_TYPE);
    expect(invocation.title).toBe(PAPER_TITLE);
    expect(invocation.abstract ?? "").toContain("Deterministic abstract");
    expect(invocation.keywords.length).toBeGreaterThan(0);
    expect(invocation.authorizationIsBearer).toBe(true);

    // ── …and nothing else ───────────────────────────────────────────────
    expect(invocation.bodyKeys).toEqual([
      "currentProjectIds",
      "currentTagIds",
      "draft",
      "paperId",
    ]);
    expect(invocation.draftKeys).toEqual(["abstract", "keywords", "studyType", "title"]);
    for (const forbidden of [
      "authors",
      "journal",
      "notes",
      "tldr",
      "statisticalMethods",
      "pmid",
      "doi",
      "pubmedUrl",
      "driveUrl",
      "user_id",
      "userId",
      "email",
      "quota",
    ]) {
      expect(invocation.rawBody).not.toContain(`"${forbidden}"`);
    }
    // The seeded note text must not have travelled inside any field either.
    expect(invocation.rawBody).not.toContain("Deterministic note");

    // ── Results render with their reasons ───────────────────────────────
    const section = suggestionSection(page);
    await expect(section.getByText("Matches the fixture cohort.")).toBeVisible();
    await expect(section.getByText("Matches the fixture design.")).toBeVisible();
    await expect(section.getByText("A concept the library does not cover yet.")).toBeVisible();

    // ── Accept an existing Project (local only) ─────────────────────────
    await expect(projectsTrigger(page)).toHaveText(/Select projects/);
    await section
      .getByRole("button", { name: `Select project "${EXISTING_PROJECT}" for this paper` })
      .click();
    await expect(projectsTrigger(page)).toHaveText(/1 project selected/);

    // ── Explicitly create a proposed new Tag (immediate creation) ───────
    await section
      .getByRole("button", { name: `Create tag "${PROPOSED_TAG}" and select it for this paper` })
      .click();
    await expect(tagsTrigger(page)).toHaveText(/1 tag selected/);

    // ── Cancel: the paper must be left exactly as it was ────────────────
    await closeDialogWithCancel(page);

    await openEditPaperDialog(page, PAPER_TITLE);
    // The accepted Project was never assigned…
    await expect(projectsTrigger(page)).toHaveText(/Select projects/);
    // …nor was the created Tag attached to this paper…
    await expect(tagsTrigger(page)).toHaveText(/Select tags/);
    // …and the unsaved Study Type is gone, because it was never saved.
    await expect(
      page.getByRole("dialog").getByLabel("Study Type", { exact: true }),
    ).not.toHaveValue(UNSAVED_STUDY_TYPE);

    // …but the Tag the user explicitly created is still in the library.
    await tagsTrigger(page).click();
    await expect(page.getByRole("option", { name: PROPOSED_TAG })).toBeVisible();
    await page.keyboard.press("Escape");

    await closeDialogWithCancel(page);

    // ── The Tag was created as an ENTITY; nothing was assigned ──────────
    expect(recorder.dataApiWrites).toContain("POST /rest/v1/tags");
    expect(recorder.dataApiWrites.filter((w) => w.includes("/rest/v1/rpc/set_paper_"))).toEqual([]);
    expect(recorder.dataApiWrites.filter((w) => JUNCTION_WRITE.test(w))).toEqual([]);

    expect(recorder.providerRequests).toEqual([]);
  });

  test("Save Changes persists exactly the accepted assignments", async ({ page }) => {
    const recorder = newRecorder();
    watchTaxonomyIds(page, recorder);
    watchProviderHosts(page, recorder);
    watchDataApiWrites(page, recorder);

    await openDashboard(page);
    await expect
      .poll(() => recorder.projectIds.get(EXISTING_PROJECT), { timeout: 20_000 })
      .toBeTruthy();
    await expect.poll(() => recorder.tagIds.get(EXISTING_TAG), { timeout: 20_000 }).toBeTruthy();

    const projectId = recorder.projectIds.get(EXISTING_PROJECT)!;
    const tagId = recorder.tagIds.get(EXISTING_TAG)!;

    await routeSuggestions(page, recorder, () => ({
      existingProjects: [
        { id: projectId, name: EXISTING_PROJECT, reason: "Matches the fixture cohort." },
      ],
      existingTags: [{ id: tagId, name: EXISTING_TAG, reason: "Matches the fixture design." }],
      newProjects: [
        {
          name: PROPOSED_PROJECT,
          description: "Created by the E2E acceptance flow.",
          reason: "A theme the library does not cover yet.",
        },
      ],
      newTags: [{ name: PROPOSED_SAVED_TAG, reason: "A label the library does not have yet." }],
    }));

    await openEditPaperDialog(page, PAPER_TITLE);
    const section = suggestionSection(page);
    await waitForDraftHydrated(page);

    // Change the draft first, so the request is provably about unsaved text.
    await setField(page, "Study Type", UNSAVED_STUDY_TYPE);
    await generateSuggestions(page, recorder);
    expect(recorder.invocations[0].studyType).toBe(UNSAVED_STUDY_TYPE);

    // Accept one existing Project and Tag, and create one Project and one Tag.
    await section
      .getByRole("button", { name: `Select project "${EXISTING_PROJECT}" for this paper` })
      .click();
    await section
      .getByRole("button", { name: `Select tag "${EXISTING_TAG}" for this paper` })
      .click();
    await section
      .getByRole("button", {
        name: `Create project "${PROPOSED_PROJECT}" and select it for this paper`,
      })
      .click();
    await expect(projectsTrigger(page)).toHaveText(/2 projects selected/);
    await section
      .getByRole("button", {
        name: `Create tag "${PROPOSED_SAVED_TAG}" and select it for this paper`,
      })
      .click();

    await expect(projectsTrigger(page)).toHaveText(/2 projects selected/);
    await expect(tagsTrigger(page)).toHaveText(/2 tags selected/);

    // Creation is immediate and writes the ENTITIES; nothing is assigned yet.
    expect(recorder.dataApiWrites).toContain("POST /rest/v1/projects");
    expect(recorder.dataApiWrites).toContain("POST /rest/v1/tags");
    expect(recorder.dataApiWrites.filter((w) => w.includes("/rest/v1/rpc/set_paper_"))).toEqual([]);

    // Revert Study Type to its seeded (empty) value before saving, so the only
    // durable change this spec makes is the taxonomy it cleans up. Editing the
    // draft after a result is on screen marks the suggestions stale — and the
    // already-accepted selections must survive that.
    await setField(page, "Study Type", "");
    await expect(page.getByTestId("ai-organization-stale")).toBeVisible();
    await expect(projectsTrigger(page)).toHaveText(/2 projects selected/);
    await expect(tagsTrigger(page)).toHaveText(/2 tags selected/);

    await saveDialog(page);

    // ── The assignment went through the setter RPCs, never a junction ───
    expect(recorder.dataApiWrites).toContain("POST /rest/v1/rpc/set_paper_projects");
    expect(recorder.dataApiWrites).toContain("POST /rest/v1/rpc/set_paper_tags");
    expect(recorder.dataApiWrites.filter((w) => JUNCTION_WRITE.test(w))).toEqual([]);

    // ── Reopen: the assignments are on the row, the Study Type is not ───
    await openEditPaperDialog(page, PAPER_TITLE);
    await expect(projectsTrigger(page)).toHaveText(/2 projects selected/);
    await expect(tagsTrigger(page)).toHaveText(/2 tags selected/);
    await expect(page.getByRole("dialog").getByLabel("Study Type", { exact: true })).toHaveValue("");

    // The saved selection is exactly the two Projects and the two Tags accepted.
    await expect(page.getByRole("dialog").getByText(EXISTING_PROJECT)).toBeVisible();
    await expect(page.getByRole("dialog").getByText(PROPOSED_PROJECT)).toBeVisible();
    await expect(page.getByRole("dialog").getByText(EXISTING_TAG)).toBeVisible();
    await expect(page.getByRole("dialog").getByText(PROPOSED_SAVED_TAG)).toBeVisible();

    await closeDialogWithCancel(page);

    expect(recorder.providerRequests).toEqual([]);
  });

  test("makes no request without an explicit click, and refuses an ineligible draft", async ({
    page,
  }) => {
    const recorder = newRecorder();
    watchProviderHosts(page, recorder);
    await routeSuggestions(page, recorder, () => ({}));

    await openDashboard(page);
    await openEditPaperDialog(page, PAPER_TITLE);

    const section = suggestionSection(page);
    await expect(section).toBeVisible();
    // Opening the dialog, and letting the abstract load, calls nothing.
    await expect(page.getByRole("dialog").getByLabel("Abstract", { exact: true })).toHaveValue(
      /Deterministic abstract/,
    );
    expect(recorder.invocations).toHaveLength(0);

    // Strip every supporting signal: a title alone is not enough evidence, and
    // the client says so instead of spending an AI request to find out.
    await setField(page, "Abstract", "");
    await setField(page, "Keywords (comma-separated)", "");
    await setField(page, "Study Type", "");

    const suggestButton = section.getByRole("button", {
      name: /Suggest Projects & Tags|Suggest again/,
    });
    await expect(suggestButton).toBeDisabled();
    await expect(
      section.getByText("Add an abstract, keywords, or a study type to get useful suggestions."),
    ).toBeVisible();

    // Cancel — none of those field edits may reach the database.
    await closeDialogWithCancel(page);

    await openEditPaperDialog(page, PAPER_TITLE);
    await expect(page.getByRole("dialog").getByLabel("Abstract", { exact: true })).toHaveValue(
      /Deterministic abstract/,
    );
    await closeDialogWithCancel(page);

    expect(recorder.invocations).toHaveLength(0);
    expect(recorder.providerRequests).toEqual([]);
  });

  test("a Tag past row 1,000 of the library is shown, selected and persisted (AI-ORGANIZATION-LIMITS-001A)", async ({
    page,
  }) => {
    const recorder = newRecorder();
    watchTaxonomyIds(page, recorder);
    watchProviderHosts(page, recorder);
    watchDataApiWrites(page, recorder);
    // The query string of every Tag read, to see the list being paged.
    const tagReads: string[] = [];
    // The body of the Save's `set_paper_tags` call.
    const saved: { tagIds: string[] | null } = { tagIds: null };
    page.on("request", (request) => {
      let url: URL;
      try {
        url = new URL(request.url());
      } catch {
        return;
      }
      if (request.method() === "GET" && url.pathname === "/rest/v1/tags") tagReads.push(url.search);
      if (request.method() === "POST" && url.pathname === "/rest/v1/rpc/set_paper_tags") {
        const body = (request.postDataJSON() ?? {}) as { p_tag_ids?: unknown };
        saved.tagIds = Array.isArray(body.p_tag_ids) ? (body.p_tag_ids as string[]) : [];
      }
    });

    await openDashboard(page);
    await removeBulkTags(page); // residue from an `E2E_KEEP_LOCAL_STACK=1` debug run
    const target = bulkTagName(BULK_TAG_COUNT - 1);
    try {
      expect(await seedBulkTags(page)).toBe(BULK_TAG_COUNT);

      // Reload so the Tag list is read afresh. It now spans more than one
      // 1,000-row page, and the target sorts after row 1,000.
      tagReads.length = 0;
      await openDashboard(page);
      await expect.poll(() => recorder.tagIds.get(target), { timeout: 30_000 }).toBeTruthy();
      expect(tagReads.some((search) => /[?&]offset=1000(&|$)/.test(search))).toBe(true);
      const targetId = recorder.tagIds.get(target)!;

      await routeSuggestions(page, recorder, () => ({
        existingTags: [{ id: targetId, name: target, reason: "Matches the fixture design." }],
      }));

      await openEditPaperDialog(page, PAPER_TITLE);
      await waitForDraftHydrated(page);
      await generateSuggestions(page, recorder);
      const previousTagIds = recorder.invocations.at(-1)!.currentTagIds;

      const section = suggestionSection(page);
      const select = section.getByRole("button", { name: `Select tag "${target}" for this paper` });
      await expect(select).toBeEnabled();
      await expect(section.getByText("No longer in your library.")).toHaveCount(0);
      await select.click();
      await saveDialog(page);

      // Save sent the target together with every Tag the paper already had,
      // through the setter RPC and never a junction write.
      await expect.poll(() => saved.tagIds).not.toBeNull();
      expect([...(saved.tagIds ?? [])].sort()).toEqual([...previousTagIds, targetId].sort());
      expect(recorder.dataApiWrites.filter((w) => JUNCTION_WRITE.test(w))).toEqual([]);

      // Reopen: the Tag is on the row.
      await openEditPaperDialog(page, PAPER_TITLE);
      await expect(page.getByRole("dialog").getByText(target, { exact: true })).toBeVisible();
      await closeDialogWithCancel(page);

      expect(recorder.providerRequests).toEqual([]);
    } finally {
      // Deleting the Tags cascades the paper's new assignment away with them.
      await removeBulkTags(page);
    }
  });

  test("a 28-item answer renders whole, and picks past the former caps persist (AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A)", async ({
    page,
  }) => {
    const recorder = newRecorder();
    watchTaxonomyIds(page, recorder);
    watchProviderHosts(page, recorder);
    watchDataApiWrites(page, recorder);
    // The bodies of the Save's two setter calls.
    const saved: { projectIds: string[] | null; tagIds: string[] | null } = {
      projectIds: null,
      tagIds: null,
    };
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      let pathname: string;
      try {
        pathname = new URL(request.url()).pathname;
      } catch {
        return;
      }
      if (pathname === "/rest/v1/rpc/set_paper_projects") {
        const body = (request.postDataJSON() ?? {}) as { p_project_ids?: unknown };
        saved.projectIds = Array.isArray(body.p_project_ids) ? (body.p_project_ids as string[]) : [];
      }
      if (pathname === "/rest/v1/rpc/set_paper_tags") {
        const body = (request.postDataJSON() ?? {}) as { p_tag_ids?: unknown };
        saved.tagIds = Array.isArray(body.p_tag_ids) ? (body.p_tag_ids as string[]) : [];
      }
    });
    // The ids of the Project and Tag this test creates. `createProject` and
    // `createTag` insert with `.select().single()` and add the row to the
    // cache themselves, so no list read carries it: read the insert's answer.
    const created = new Map<string, string>();
    page.on("response", (response) => {
      if (response.request().method() !== "POST" || !response.ok()) return;
      let pathname: string;
      try {
        pathname = new URL(response.url()).pathname;
      } catch {
        return;
      }
      if (pathname !== "/rest/v1/projects" && pathname !== "/rest/v1/tags") return;
      void response
        .json()
        .then((body: unknown) => {
          const row = body as { id?: unknown; name?: unknown } | null;
          if (row && typeof row.id === "string" && typeof row.name === "string") {
            created.set(row.name, row.id);
          }
        })
        .catch(() => {
          /* A body that is not one row is not an insert's answer. */
        });
    });

    await openDashboard(page);
    await removeCapacityTaxonomy(page); // residue from an `E2E_KEEP_LOCAL_STACK=1` debug run
    try {
      expect(await seedCapacityTaxonomy(page)).toEqual([5, 15]);

      // Reload so the new rows are read afresh, and learn their real ids.
      await openDashboard(page);
      for (let n = 1; n <= 5; n += 1) {
        await expect.poll(() => recorder.projectIds.get(capProjectName(n)), { timeout: 30_000 }).toBeTruthy();
      }
      for (let n = 1; n <= 15; n += 1) {
        await expect.poll(() => recorder.tagIds.get(capTagName(n)), { timeout: 30_000 }).toBeTruthy();
      }
      const projectId = (n: number) => recorder.projectIds.get(capProjectName(n))!;
      const tagId = (n: number) => recorder.tagIds.get(capTagName(n))!;
      // From here on, record only what the feature itself writes.
      recorder.dataApiWrites.length = 0;

      await routeSuggestions(page, recorder, () => ({
        existingProjects: Array.from({ length: 5 }, (_, i) => ({
          id: projectId(i + 1),
          name: capProjectName(i + 1),
          reason: `Project reason ${i + 1}.`,
        })),
        existingTags: Array.from({ length: 15 }, (_, i) => ({
          id: tagId(i + 1),
          name: capTagName(i + 1),
          reason: `Tag reason ${i + 1}.`,
        })),
        newProjects: Array.from({ length: 3 }, (_, i) => ({
          name: capNewProjectName(i + 1),
          description: null,
          reason: `New project reason ${i + 1}.`,
        })),
        newTags: Array.from({ length: 5 }, (_, i) => ({
          name: capNewTagName(i + 1),
          reason: `New tag reason ${i + 1}.`,
        })),
      }));

      await openEditPaperDialog(page, PAPER_TITLE);
      await waitForDraftHydrated(page);
      await generateSuggestions(page, recorder);
      const previous = recorder.invocations.at(-1)!;

      // All 28 are on screen, each with its own actions.
      const section = suggestionSection(page);
      await expect(section.getByText("Tag reason 15.", { exact: true })).toBeVisible();
      await expect(section.getByRole("button", { name: /^Select project ".+" for this paper$/ })).toHaveCount(5);
      await expect(section.getByRole("button", { name: /^Select tag ".+" for this paper$/ })).toHaveCount(15);
      await expect(
        section.getByRole("button", { name: /^Create project ".+" and select it for this paper$/ }),
      ).toHaveCount(3);
      await expect(
        section.getByRole("button", { name: /^Create tag ".+" and select it for this paper$/ }),
      ).toHaveCount(5);
      await expect(section.getByRole("button", { name: /^Dismiss (new )?(project|tag) suggestion / })).toHaveCount(28);
      await expect(section.getByText("No longer in your library.")).toHaveCount(0);

      // Accept Tags 6 and 15 and Projects 4 and 5: each sits past the former cap.
      for (const name of [
        `Select tag "${capTagName(6)}" for this paper`,
        `Select tag "${capTagName(15)}" for this paper`,
        `Select project "${capProjectName(4)}" for this paper`,
        `Select project "${capProjectName(5)}" for this paper`,
      ]) {
        await section.getByRole("button", { name }).click();
      }
      // Create new Project 3 and new Tag 5, one at a time: a pending creation
      // holds the surface's interlock.
      await section
        .getByRole("button", { name: `Create project "${capNewProjectName(3)}" and select it for this paper` })
        .click();
      await expect(projectsTrigger(page)).toHaveText(
        new RegExp(`${previous.currentProjectIds.length + 3} projects selected`),
      );
      await section
        .getByRole("button", { name: `Create tag "${capNewTagName(5)}" and select it for this paper` })
        .click();
      await expect(tagsTrigger(page)).toHaveText(new RegExp(`${previous.currentTagIds.length + 3} tags selected`));

      await saveDialog(page);
      await expect.poll(() => saved.projectIds).not.toBeNull();
      await expect.poll(() => saved.tagIds).not.toBeNull();
      await expect.poll(() => created.get(capNewProjectName(3))).toBeTruthy();
      await expect.poll(() => created.get(capNewTagName(5))).toBeTruthy();
      const createdProjectId = created.get(capNewProjectName(3))!;
      const createdTagId = created.get(capNewTagName(5))!;
      expect([...(saved.projectIds ?? [])].sort()).toEqual(
        [...previous.currentProjectIds, projectId(4), projectId(5), createdProjectId].sort(),
      );
      expect([...(saved.tagIds ?? [])].sort()).toEqual(
        [...previous.currentTagIds, tagId(6), tagId(15), createdTagId].sort(),
      );
      // One entity created per click, the assignment through the setters, no junction write.
      expect(recorder.dataApiWrites.filter((w) => w === "POST /rest/v1/projects")).toHaveLength(1);
      expect(recorder.dataApiWrites.filter((w) => w === "POST /rest/v1/tags")).toHaveLength(1);
      expect(recorder.dataApiWrites).toContain("POST /rest/v1/rpc/set_paper_projects");
      expect(recorder.dataApiWrites).toContain("POST /rest/v1/rpc/set_paper_tags");
      expect(recorder.dataApiWrites.filter((w) => JUNCTION_WRITE.test(w))).toEqual([]);

      // Reopen: exactly the picks are on the paper, and nothing only suggested.
      await openEditPaperDialog(page, PAPER_TITLE);
      const dialog = page.getByRole("dialog");
      for (const name of [capProjectName(4), capProjectName(5), capNewProjectName(3)]) {
        await expect(dialog.getByRole("button", { name: `Remove project "${name}"` })).toBeVisible();
      }
      for (const name of [capTagName(6), capTagName(15), capNewTagName(5)]) {
        await expect(dialog.getByRole("button", { name: `Remove tag "${name}"` })).toBeVisible();
      }
      await expect(dialog.getByRole("button", { name: `Remove project "${capProjectName(1)}"` })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: `Remove tag "${capTagName(14)}"` })).toHaveCount(0);
      await closeDialogWithCancel(page);

      // One generation answered all of it, and no provider host was reached.
      expect(recorder.invocations).toHaveLength(1);
      expect(recorder.providerRequests).toEqual([]);
    } finally {
      // Deleting the Projects and Tags cascades the saved assignments away.
      await removeCapacityTaxonomy(page);
    }
  });
});
