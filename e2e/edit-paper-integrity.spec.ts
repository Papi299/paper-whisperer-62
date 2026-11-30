import { test, expect, type Page } from "@playwright/test";
import { waitForDashboard } from "./helpers";

/**
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B — an unrelated Edit Paper
 * Save leaves everything else on the paper exactly as stored, against the
 * real local database.
 *
 * The fixture is the case the old Save damaged: authors written "Last, First"
 * with a comma inside a collective name, structured provenance carrying an
 * ORCID, an author-identity link, a saved abstract, keywords with commas, and
 * one Tag and one Project. The old Save split every comma-holding name, so the
 * update replaced the provenance and the database trigger deleted the link.
 *
 * Only the Save under test goes through the UI. The fixture is written, and
 * the result read back, through the app's own browser client (the Vite module
 * `global-setup.ts` already imports), so everything runs with the signed-in
 * test user's own row-level-security authority — no service role.
 *
 * Mutating, but only within fixtures it owns, all named with the prefix below:
 * one paper, one person, one Tag and one Project. The sweep runs before and
 * after, tolerates finding nothing, and deletes the paper first so its links
 * and assignments cascade before the person and the taxonomy go.
 *
 * `editing a paper's authors clears its identity links atomically` in
 * `author-identity.spec.ts` still proves the opposite case: a genuine author
 * edit clears the links.
 *
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C adds the failed-Save
 * boundary: a Save whose `papers` UPDATE really commits in the local database,
 * after which the Tag (then the Project) setter fails. That one failure is a
 * scoped browser interception (`page.route`) answering with PostgREST's
 * statement-timeout error, so the setter request never reaches the database.
 * Everything else, the UPDATE, the trigger, the reconciliation read and the
 * retry, runs against the real local stack, and what is stored is read back
 * from it.
 */

test.describe.configure({ mode: "serial" });

const CLIENT_MODULE_PATH = "/src/integrations/supabase/client.ts";
const PROVENANCE_MODULE_PATH = "/src/lib/authorProvenance.ts";

const PREFIX = "E2E Edit Integrity";
const FIXTURE = {
  title: `${PREFIX} — comma names and an ORCID`,
  authors: ["Müller, Jan", "O'Brien, Kate", "ABC Consortium, Writing Group"],
  orcid: "0000-0002-1825-0097",
  abstract: "An abstract that a Notes-only Save must leave exactly as it is.",
  keywords: ["Neoplasms, Experimental", "Clinical Trial, Phase II"],
  person: `${PREFIX} Person`,
  tag: `${PREFIX} Tag`,
  project: `${PREFIX} Project`,
};
const NOTE = "Discussed at journal club (Q3-001B).";

type Seeded = {
  paperId: string;
  tagId: string;
  projectId: string;
  identityId: string;
  provenance: unknown[];
};

/** Delete everything this spec owns. Tolerates finding nothing. */
async function sweep(page: Page) {
  return page.evaluate(
    async ({ modPath, prefix }) => {
      const { supabase } = await import(modPath);
      const papers = await supabase.from("papers").select("id").like("title", `${prefix}%`);
      if (papers.error) throw new Error(`sweep papers: ${papers.error.message}`);
      const ids = (papers.data ?? []).map((row: { id: string }) => row.id);
      if (ids.length > 0) {
        const deleted = await supabase.rpc("delete_papers_with_attachment_cleanup", { p_paper_ids: ids });
        if (deleted.error) throw new Error(`sweep delete papers: ${deleted.error.message}`);
      }
      const people = await supabase.from("author_identities").select("id").like("preferred_name", `${prefix}%`);
      if (people.error) throw new Error(`sweep people: ${people.error.message}`);
      for (const person of people.data ?? []) {
        const removed = await supabase.rpc("delete_empty_author_identity", { p_identity_id: person.id });
        if (removed.error) throw new Error(`sweep delete person: ${removed.error.message}`);
      }
      const tags = await supabase.from("tags").delete().like("name", `${prefix}%`).select("id");
      if (tags.error) throw new Error(`sweep tags: ${tags.error.message}`);
      const projects = await supabase.from("projects").delete().like("name", `${prefix}%`).select("id");
      if (projects.error) throw new Error(`sweep projects: ${projects.error.message}`);
      return { papers: ids.length, people: (people.data ?? []).length, tags: tags.data?.length ?? 0, projects: projects.data?.length ?? 0 };
    },
    { modPath: CLIENT_MODULE_PATH, prefix: PREFIX },
  );
}

async function seed(page: Page): Promise<Seeded> {
  return page.evaluate(
    async ({ modPath, provPath, fixture }) => {
      const { supabase } = await import(modPath);
      const { makeAuthorProvenance } = await import(provPath);
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) throw new Error("seed: no signed-in user");

      // Shaped exactly like a native NBIB import: FAU names with an AUID ORCID, and a CN collective.
      const provenance = [
        makeAuthorProvenance({
          source: "nbib",
          source_field: "FAU",
          kind: "personal",
          source_name: fixture.authors[0],
          given_name: "Jan",
          family_name: "Müller",
          identifiers: [{ scheme: "ORCID", value: fixture.orcid }],
        }),
        makeAuthorProvenance({
          source: "nbib",
          source_field: "FAU",
          kind: "personal",
          source_name: fixture.authors[1],
          given_name: "Kate",
          family_name: "O'Brien",
        }),
        makeAuthorProvenance({
          source: "nbib",
          source_field: "CN",
          kind: "collective",
          source_name: fixture.authors[2],
          collective_name: fixture.authors[2],
        }),
      ];
      const paper = await supabase
        .from("papers")
        .insert({
          user_id: userId,
          title: fixture.title,
          authors: fixture.authors,
          author_provenance: provenance,
          year: 2021,
          journal: "Journal of E2E",
          abstract: fixture.abstract,
          keywords: fixture.keywords,
          raw_keywords: fixture.keywords,
          mesh_terms: [],
          substances: [],
        })
        .select("id")
        .single();
      if (paper.error) throw new Error(`seed paper: ${paper.error.message}`);
      const paperId = paper.data.id as string;

      const tag = await supabase.from("tags").insert({ user_id: userId, name: fixture.tag }).select("id").single();
      if (tag.error) throw new Error(`seed tag: ${tag.error.message}`);
      const project = await supabase.from("projects").insert({ user_id: userId, name: fixture.project }).select("id").single();
      if (project.error) throw new Error(`seed project: ${project.error.message}`);
      const tags = await supabase.rpc("set_paper_tags", { p_paper_id: paperId, p_tag_ids: [tag.data.id] });
      if (tags.error) throw new Error(`seed set_paper_tags: ${tags.error.message}`);
      const projects = await supabase.rpc("set_paper_projects", { p_paper_id: paperId, p_project_ids: [project.data.id] });
      if (projects.error) throw new Error(`seed set_paper_projects: ${projects.error.message}`);

      const identity = await supabase.rpc("create_author_identity_from_mention", {
        p_paper_id: paperId,
        p_author_index: 0,
        p_expected_author: fixture.authors[0],
        p_preferred_name: fixture.person,
      });
      if (identity.error) throw new Error(`seed identity: ${identity.error.message}`);
      const identityId = identity.data?.identity_id as string | undefined;
      if (!identityId) throw new Error("seed identity: no identity id returned");

      return { paperId, tagId: tag.data.id as string, projectId: project.data.id as string, identityId, provenance };
    },
    { modPath: CLIENT_MODULE_PATH, provPath: PROVENANCE_MODULE_PATH, fixture: FIXTURE },
  );
}

/** The stored row, links and assignments, read back with the user's own client. */
async function readBack(page: Page, paperId: string) {
  return page.evaluate(
    async ({ modPath, paperId }) => {
      const { supabase } = await import(modPath);
      const paper = await supabase
        .from("papers")
        .select("authors, author_provenance, abstract, keywords, raw_keywords, notes, journal, year")
        .eq("id", paperId)
        .single();
      if (paper.error) throw new Error(`read paper: ${paper.error.message}`);
      const links = await supabase
        .from("author_identity_links")
        .select("identity_id, author_index, author_name_snapshot")
        .eq("paper_id", paperId);
      if (links.error) throw new Error(`read links: ${links.error.message}`);
      const tags = await supabase.from("paper_tags").select("tag_id").eq("paper_id", paperId);
      if (tags.error) throw new Error(`read tags: ${tags.error.message}`);
      const projects = await supabase.from("paper_projects").select("project_id").eq("paper_id", paperId);
      if (projects.error) throw new Error(`read projects: ${projects.error.message}`);
      return {
        paper: paper.data,
        links: links.data,
        tagIds: (tags.data ?? []).map((row: { tag_id: string }) => row.tag_id),
        projectIds: (projects.data ?? []).map((row: { project_id: string }) => row.project_id),
      };
    },
    { modPath: CLIENT_MODULE_PATH, paperId },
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

test("a Notes-only Save leaves comma names, ORCID provenance, the identity link, the abstract, keywords, Tags and Projects untouched", async ({
  page,
}) => {
  await sweep(page);
  const seeded = await seed(page);
  const before = await readBack(page, seeded.paperId);
  expect(before.links).toEqual([
    { identity_id: seeded.identityId, author_index: 0, author_name_snapshot: FIXTURE.authors[0] },
  ]);

  // Reach the paper the way a user does (a fresh load, so the list includes it).
  await page.reload({ waitUntil: "networkidle" });
  await waitForDashboard(page);
  await page.getByLabel("Search papers", { exact: true }).fill(FIXTURE.title);
  const row = page.locator("tbody tr").filter({ hasText: FIXTURE.title }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole("button", { name: `Edit ${FIXTURE.title}`, exact: true }).click();

  const dialog = page.getByRole("dialog").first();
  const abstractField = dialog.getByLabel(/^Abstract$/i);
  await expect(abstractField).toBeEnabled({ timeout: 15_000 });
  await expect(abstractField).toHaveValue(FIXTURE.abstract);
  // The editor still shows one ambiguous comma-joined string; that is exactly
  // why an untouched list must never be re-split from it.
  await expect(dialog.getByLabel(/Authors \(comma-separated\)/i)).toHaveValue(FIXTURE.authors.join(", "));

  const writes: Array<{ method: string; path: string; body: string | null }> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const isPaperWrite = url.pathname === "/rest/v1/papers" && request.method() !== "GET" && request.method() !== "HEAD";
    const isAssignment = /^\/rest\/v1\/rpc\/set_paper_(tags|projects)$/.test(url.pathname);
    if (isPaperWrite || isAssignment) writes.push({ method: request.method(), path: url.pathname, body: request.postData() });
  });

  await dialog.getByLabel(/^Notes$/i).fill(NOTE);
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // What was sent: one papers UPDATE carrying Notes alone, and no assignment RPC.
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].method).toBe("PATCH");
  expect(writes[0].path).toBe("/rest/v1/papers");
  expect(JSON.parse(writes[0].body ?? "null")).toEqual({ notes: NOTE });

  // What is stored: everything else exactly as before, the link included.
  const after = await readBack(page, seeded.paperId);
  expect(after.paper.authors).toEqual(FIXTURE.authors);
  expect(after.paper.author_provenance).toEqual(seeded.provenance);
  expect((after.paper.author_provenance as Array<{ orcid: string | null }>)[0].orcid).toBe(FIXTURE.orcid);
  expect(after.paper.abstract).toBe(FIXTURE.abstract);
  expect(after.paper.keywords).toEqual(FIXTURE.keywords);
  expect(after.paper.raw_keywords).toEqual(FIXTURE.keywords);
  expect(after.paper.notes).toBe(NOTE);
  expect(after.paper).toEqual({ ...before.paper, notes: NOTE });
  expect(after.links).toEqual(before.links);
  expect(after.tagIds).toEqual([seeded.tagId]);
  expect(after.projectIds).toEqual([seeded.projectId]);

  await page.getByLabel("Search papers", { exact: true }).fill("");
  const swept = await sweep(page);
  expect(swept).toEqual({ papers: 1, people: 1, tags: 1, projects: 1 });
});

/**
 * A notification, closed by hand with its own button, as a user would. Left alone it can sit
 * over the dialog's Save button, and a pointer over it pauses its timer. The dialog ignores
 * clicks inside the toaster, so closing one keeps the editing session.
 */
async function closeToast(page: Page, title: string) {
  const item = page
    .getByRole("region", { name: /^Notifications\b/ })
    .getByRole("listitem")
    .filter({ has: page.getByText(title, { exact: true }) });
  await expect(item).toBeVisible({ timeout: 15_000 });
  await item.hover();
  await item.getByRole("button", { name: "Close toast" }).click();
  await expect(item).toBeHidden({ timeout: 5_000 });
}

/** PostgREST's answer for a cancelled statement: the setter's transaction rolled back. */
const STATEMENT_TIMEOUT = {
  status: 500,
  contentType: "application/json",
  body: JSON.stringify({ code: "57014", details: null, hint: null, message: "canceling statement due to statement timeout" }),
};

test("a Save that fails after its UPDATE committed is recovered honestly: the restored authors go back as stored with matching provenance, and the reopened paper shows what is stored", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await sweep(page);
  const seeded = await seed(page);
  const userId = await page.evaluate(async (modPath) => {
    const { supabase } = await import(modPath);
    const { data } = await supabase.auth.getUser();
    return data.user?.id as string;
  }, CLIENT_MODULE_PATH);

  await page.reload({ waitUntil: "networkidle" });
  await waitForDashboard(page);
  await page.getByLabel("Search papers", { exact: true }).fill(FIXTURE.title);
  const row = page.locator("tbody tr").filter({ hasText: FIXTURE.title }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const openEditor = async () => {
    await row.getByRole("button", { name: `Edit ${FIXTURE.title}`, exact: true }).click();
    const dialog = page.getByRole("dialog").first();
    await expect(dialog.getByLabel(/^Abstract$/i)).toBeEnabled({ timeout: 15_000 });
    return dialog;
  };

  const traffic: Array<{ method: string; url: URL; body: string | null }> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/rest/v1/papers" || /^\/rest\/v1\/rpc\/set_paper_(tags|projects)$/.test(url.pathname)) {
      traffic.push({ method: request.method(), url, body: request.postData() });
    }
  });

  // ── 1. Authors changed, then set_paper_tags fails after the UPDATE committed ──
  let dialog = await openEditor();
  const authorsField = dialog.getByLabel(/Authors \(comma-separated\)/i);
  const opening = FIXTURE.authors.join(", ");
  await expect(authorsField).toHaveValue(opening);

  let interceptedTags = 0;
  await page.route("**/rest/v1/rpc/set_paper_tags", async (route) => {
    interceptedTags += 1;
    await route.fulfill(STATEMENT_TIMEOUT);
  });
  // A genuine edit is still split at every comma: the editor is unchanged.
  const edited = `${opening}, Lee K`;
  await authorsField.fill(edited);
  await dialog.getByRole("button", { name: `Remove tag "${FIXTURE.tag}"` }).click();
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await closeToast(page, "Error updating tags");
  await expect(dialog).toBeVisible();
  expect(interceptedTags).toBe(1);
  await page.unroute("**/rest/v1/rpc/set_paper_tags");

  // Real database: the UPDATE committed (split names, manual provenance, the link cleared by the trigger); the Tag set did not change.
  const partial = await readBack(page, seeded.paperId);
  expect(partial.paper.authors).toEqual(edited.split(",").map((name) => name.trim()));
  expect(partial.links).toEqual([]);
  expect(partial.tagIds).toEqual([seeded.tagId]);

  // ── 2. The opening text restored and saved again ──
  traffic.length = 0;
  await authorsField.fill(opening);
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await closeToast(page, "Paper updated");

  // Real database: the exact opening array, honest provenance aligned with it, no ORCID or collective claim
  // recovered, the cleared link not recovered either, and the rest as the form showed it.
  const restored = await readBack(page, seeded.paperId);
  expect(restored.paper.authors).toEqual(FIXTURE.authors);
  const provenance = restored.paper.author_provenance as Array<{ source: string; kind: string; source_name: string; orcid: string | null }>;
  expect(provenance.map((entry) => entry.source_name)).toEqual(FIXTURE.authors);
  for (const entry of provenance) expect(entry).toMatchObject({ source: "manual", kind: "unknown", orcid: null });
  expect(restored.links).toEqual([]);
  expect(restored.tagIds).toEqual([]);
  expect(restored.projectIds).toEqual([seeded.projectId]);
  expect(restored.paper.abstract).toBe(FIXTURE.abstract);
  expect(restored.paper.keywords).toEqual(FIXTURE.keywords);

  // What was sent: one read of the stored authors under the owner filter, then the opening ARRAY with
  // provenance rebuilt in the same UPDATE, then the Tag set the form shows.
  const reads = traffic.filter((t) => t.method === "GET" && t.url.searchParams.get("select") === "authors");
  expect(reads).toHaveLength(1);
  expect(reads[0].url.searchParams.get("id")).toBe(`eq.${seeded.paperId}`);
  expect(reads[0].url.searchParams.get("user_id")).toBe(`eq.${userId}`);
  const updates = traffic.filter((t) => t.method === "PATCH");
  expect(updates).toHaveLength(1);
  const sent = JSON.parse(updates[0].body ?? "null") as { authors: string[]; author_provenance: Array<{ source_name: string }> };
  expect(sent.authors).toEqual(FIXTURE.authors);
  expect(sent.author_provenance.map((entry) => entry.source_name)).toEqual(FIXTURE.authors);
  const tagCalls = traffic.filter((t) => t.url.pathname === "/rest/v1/rpc/set_paper_tags");
  expect(tagCalls.map((t) => JSON.parse(t.body ?? "null"))).toEqual([{ p_paper_id: seeded.paperId, p_tag_ids: [] }]);

  // ── 3. Abstract changed, then set_paper_projects fails; the reopened paper shows what is stored ──
  dialog = await openEditor();
  const abstractField = dialog.getByLabel(/^Abstract$/i);
  await expect(abstractField).toHaveValue(FIXTURE.abstract);
  await page.route("**/rest/v1/rpc/set_paper_projects", (route) => route.fulfill(STATEMENT_TIMEOUT));
  const committedAbstract = "An abstract a failed Save's UPDATE committed (Q3-001C).";
  await abstractField.fill(committedAbstract);
  await dialog.getByRole("button", { name: `Remove project "${FIXTURE.project}"` }).click();
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await closeToast(page, "Error updating projects");
  await expect(dialog).toBeVisible();
  await page.unroute("**/rest/v1/rpc/set_paper_projects");

  const partialAbstract = await readBack(page, seeded.paperId);
  expect(partialAbstract.paper.abstract).toBe(committedAbstract);
  expect(partialAbstract.projectIds).toEqual([seeded.projectId]);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  dialog = await openEditor();
  // Not the abstract cached before the failure: the stored one. And the Project the failed setter never removed.
  await expect(dialog.getByLabel(/^Abstract$/i)).toHaveValue(committedAbstract);
  await expect(dialog.getByRole("button", { name: /1 project selected/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await page.getByLabel("Search papers", { exact: true }).fill("");
  const swept = await sweep(page);
  expect(swept).toEqual({ papers: 1, people: 1, tags: 1, projects: 1 });
});
