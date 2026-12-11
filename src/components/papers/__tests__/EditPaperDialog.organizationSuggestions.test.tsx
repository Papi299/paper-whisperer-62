/**
 * Edit Paper's AI organization-suggestion experience —
 * AI-PROJECT-TAG-SUGGESTIONS-001B.
 *
 * The invariants under test are behavioural, not cosmetic:
 *
 *   - **Nothing happens without a click.** Opening the dialog, loading the
 *     abstract and saving all invoke zero suggestion requests.
 *   - **Accepting an existing suggestion is LOCAL.** It changes the dialog's
 *     selection and nothing else; `onSave` runs only when the user saves, and
 *     cancelling discards the acceptance entirely.
 *   - **A new entity is created only on its own explicit click**, through the
 *     existing Project/Tag mutations, reconciled against the taxonomy as it is
 *     at that moment — never the one the server saw.
 *   - **Quota is advisory on the client and authoritative on the server.**
 *
 * The Edge wrapper is mocked at the module boundary; no real network runs.
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { render, screen, waitFor, within, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaperWithTags, Project, Tag } from "@/types/database";
import type { AiQuotaStatus } from "@/hooks/useAiQuota";
import type { OrganizationSuggestions } from "@/lib/suggestPaperOrganizationEdge";

// ── Mocks ──────────────────────────────────────────────────────────────

const { mockSuggest, mockInvoke, mockToast, abstractQuery } = vi.hoisted(() => ({
  mockSuggest: vi.fn(),
  mockInvoke: vi.fn(),
  mockToast: vi.fn(),
  // Mutable so a test can drive the on-demand abstract fetch through its real
  // states: still loading, then resolved. Read fresh on every render.
  abstractQuery: { data: undefined as string | undefined, isLoading: false },
}));

vi.mock("@/lib/suggestPaperOrganizationEdge", async (importOriginal) => {
  // Keep the real error class, the real parser and the real empty-check — only
  // the network call is replaced, so classification stays under test elsewhere.
  const actual = await importOriginal<typeof import("@/lib/suggestPaperOrganizationEdge")>();
  return { ...actual, suggestPaperOrganization: mockSuggest };
});

vi.mock("@/hooks/useAttachments", () => ({
  useAttachments: () => ({
    attachments: [],
    loading: false,
    uploading: false,
    uploadAttachments: vi.fn(),
    deleteAttachment: vi.fn(),
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAbstract", () => ({
  // Default: quiet and already settled, so the on-demand fetch races nothing.
  // The hydration tests below drive `abstractQuery` themselves.
  useAbstract: () => ({ data: abstractQuery.data, isLoading: abstractQuery.isLoading }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: mockInvoke },
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
  toast: mockToast,
}));

import { EditPaperDialog } from "../EditPaperDialog";
import { SuggestOrganizationError } from "@/lib/suggestPaperOrganizationEdge";

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture = () => false;
  proto.setPointerCapture = () => {};
  proto.releasePointerCapture = () => {};
  proto.scrollIntoView = () => {};
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

// ── Fixtures ───────────────────────────────────────────────────────────

const PROJECT_A: Project = {
  id: "proj-a",
  user_id: "u1",
  name: "Sarcopenia",
  description: null,
  color: "#111111",
  created_at: "2026-01-01T00:00:00Z",
};
const TAG_A: Tag = {
  id: "tag-a",
  user_id: "u1",
  name: "RCT",
  color: "#222222",
  created_at: "2026-01-01T00:00:00Z",
};

function makePaper(over: Partial<PaperWithTags> = {}): PaperWithTags {
  return {
    id: "paper-1",
    user_id: "u1",
    title: "Resistance training in older adults",
    authors: ["Author A"],
    year: 2024,
    journal: "J Test",
    pmid: null,
    doi: null,
    has_abstract: true,
    abstract: "A randomised trial of resistance training.",
    study_type: null,
    raw_study_type: null,
    statistical_methods: null,
    keywords: ["sarcopenia"],
    raw_keywords: null,
    mesh_terms: [],
    substances: [],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    tldr: null,
    notes: null,
    insert_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    tags: [],
    projects: [],
    ...over,
  } as PaperWithTags;
}

/** A paper with a title and nothing else the server would accept as evidence. */
const TITLE_ONLY = makePaper({ abstract: null, keywords: [], study_type: null });

function suggestions(over: Partial<OrganizationSuggestions> = {}): OrganizationSuggestions {
  return {
    existingProjects: [],
    existingTags: [],
    newProjects: [],
    newTags: [],
    ...over,
  };
}

const FULL = suggestions({
  existingProjects: [{ id: PROJECT_A.id, name: PROJECT_A.name, reason: "Matches the cohort." }],
  existingTags: [{ id: TAG_A.id, name: TAG_A.name, reason: "Randomised design." }],
  newProjects: [
    { name: "Resistance Training", description: "Strength work.", reason: "Recurring theme." },
  ],
  newTags: [{ name: "older-adults", reason: "The cohort is 65+." }],
});

const EXEMPT_QUOTA: AiQuotaStatus = {
  allowed: true,
  reason: "quota_exempt",
  plan: "internal",
  planStatus: "active",
  periodType: "lifetime",
  used: 40,
  quota: 15,
  remaining: 0,
  resetAt: null,
  isExempt: true,
};

const ZERO_QUOTA: AiQuotaStatus = {
  allowed: false,
  reason: "quota_exceeded",
  plan: "free",
  planStatus: "active",
  periodType: "lifetime",
  used: 15,
  quota: 15,
  remaining: 0,
  resetAt: null,
  isExempt: false,
};

const HEALTHY_QUOTA: AiQuotaStatus = { ...ZERO_QUOTA, allowed: true, reason: "ok", used: 3, remaining: 12 };

interface RenderOptions {
  paper?: PaperWithTags | null;
  projects?: Project[];
  tags?: Tag[];
  quotaStatus?: AiQuotaStatus | null;
  onSave?: (p: unknown) => Promise<boolean>;
  onOpenChange?: (open: boolean) => void;
  onCreateProject?: (name: string, description?: string | null) => Promise<Project | null>;
  onCreateTag?: (name: string) => Promise<Tag | null>;
  onAiQuotaRefresh?: () => void;
}

function renderDialog(options: RenderOptions = {}) {
  const props = {
    paper: options.paper === undefined ? makePaper() : options.paper,
    projects: options.projects ?? [PROJECT_A],
    tags: options.tags ?? [TAG_A],
    onSave: options.onSave ?? vi.fn(async () => true),
    onOpenChange: options.onOpenChange ?? vi.fn(),
    onCreateProject: options.onCreateProject ?? vi.fn(async () => null),
    onCreateTag: options.onCreateTag ?? vi.fn(async () => null),
    aiQuotaStatus: options.quotaStatus === undefined ? HEALTHY_QUOTA : options.quotaStatus,
    onAiQuotaRefresh: options.onAiQuotaRefresh ?? vi.fn(),
  };

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <EditPaperDialog
        paper={props.paper}
        projects={props.projects}
        tags={props.tags}
        open
        onOpenChange={props.onOpenChange}
        onSave={props.onSave}
        userId="u1"
        aiQuotaStatus={props.aiQuotaStatus}
        onAiQuotaRefresh={props.onAiQuotaRefresh}
        onCreateProject={props.onCreateProject}
        onCreateTag={props.onCreateTag}
      />
    </QueryClientProvider>,
  );

  /**
   * Re-render with a different paper — or with the dialog closed — reusing the
   * same tree. `EditPaperDialog` stays mounted throughout, exactly as Dashboard
   * keeps it mounted while `editingPaper` changes; closing unmounts only the
   * suggestion surface inside it. That asymmetry is what the lifecycle-overlap
   * regressions depend on.
   */
  const rerenderWith = (next: Partial<RenderOptions> & { open?: boolean }) =>
    view.rerender(
      <QueryClientProvider client={client}>
        <EditPaperDialog
          paper={next.paper === undefined ? props.paper : next.paper}
          projects={next.projects ?? props.projects}
          tags={next.tags ?? props.tags}
          open={next.open ?? true}
          onOpenChange={props.onOpenChange}
          onSave={props.onSave}
          userId="u1"
          aiQuotaStatus={props.aiQuotaStatus}
          onAiQuotaRefresh={props.onAiQuotaRefresh}
          onCreateProject={props.onCreateProject}
          onCreateTag={props.onCreateTag}
        />
      </QueryClientProvider>,
    );

  return { ...view, ...props, rerenderWith };
}

const suggestButton = () =>
  screen.getByRole("button", { name: /Suggest Projects & Tags|Suggest again|Suggesting/ });

// `@testing-library/user-event` is not a dependency of this repository — the
// established primitive in these suites is `fireEvent`.
function click(element: Element) {
  fireEvent.click(element);
}

/** Set a controlled input/textarea to an exact value. */
function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Append to a controlled field, the way typing would. */
function appendField(label: string, suffix: string) {
  const field = screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: field.value + suffix } });
}

async function generate() {
  click(suggestButton());
  await waitFor(() => expect(mockSuggest).toHaveBeenCalled());
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSuggest.mockResolvedValue(suggestions());
  abstractQuery.data = undefined;
  abstractQuery.isLoading = false;
});

// ── No automatic generation ────────────────────────────────────────────

describe("EditPaperDialog — suggestions are never automatic", () => {
  it("makes zero suggestion calls when the dialog opens", () => {
    renderDialog();
    expect(screen.getByTestId("ai-organization-suggestions")).toBeInTheDocument();
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it("makes zero suggestion calls when the user saves", async () => {
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });

    // Save calls `onSave` only when something changed (Q3-EDIT-BOUNDARY-INTEGRITY-001B).
    appendField("Notes", "edited");
    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it("makes zero suggestion calls while the user types", async () => {
    renderDialog();
    appendField("Title", "!");
    expect(mockSuggest).not.toHaveBeenCalled();
  });
});

// ── Eligibility ────────────────────────────────────────────────────────

describe("EditPaperDialog — eligibility", () => {
  it("disables the action and explains why for a title-only draft", () => {
    renderDialog({ paper: TITLE_ONLY });
    expect(suggestButton()).toBeDisabled();
    expect(
      screen.getByText("Add an abstract, keywords, or a study type to get useful suggestions."),
    ).toBeInTheDocument();
  });

  it("does not invoke for an ineligible draft", async () => {
    renderDialog({ paper: TITLE_ONLY });
    click(suggestButton());
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it("becomes eligible as soon as the user supplies a study type", async () => {
    renderDialog({ paper: TITLE_ONLY });
    expect(suggestButton()).toBeDisabled();

    appendField("Study Type", "RCT");
    await waitFor(() => expect(suggestButton()).toBeEnabled());
  });
});

// ── Abstract hydration: never spend a request on a half-loaded draft ───

describe("EditPaperDialog — a hydrating saved abstract blocks generation", () => {
  /**
   * The paper HAS a saved abstract that is still being fetched, and it also has
   * a keyword — so the eligibility rule alone is already satisfied and the
   * action would otherwise look perfectly available. Generating here would send
   * a draft with no abstract, and the arriving text would then change the
   * semantic fingerprint and invalidate the answer the user just paid for.
   */
  const hydratingPaper = () =>
    makePaper({ has_abstract: true, abstract: null, keywords: ["sarcopenia"] });

  it("refuses to invoke while a known saved abstract is still loading", () => {
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;

    renderDialog({ paper: hydratingPaper() });

    expect(suggestButton()).toBeDisabled();
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it("says the abstract is loading rather than telling the user to add one", () => {
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;

    renderDialog({ paper: hydratingPaper() });

    expect(screen.getByTestId("ai-organization-hydrating")).toHaveTextContent(
      "Loading the paper abstract before suggestions can be generated",
    );
    // The insufficient-evidence copy would be a lie: the paper has an abstract.
    expect(
      screen.queryByText(
        "Add an abstract, keywords, or a study type to get useful suggestions.",
      ),
    ).not.toBeInTheDocument();
  });

  it("cannot be invoked by clicking through the hydrating state", () => {
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;
    const onAiQuotaRefresh = vi.fn();

    renderDialog({ paper: hydratingPaper(), onAiQuotaRefresh });

    click(suggestButton());
    expect(mockSuggest).not.toHaveBeenCalled();
    // Refused before any request, so there is nothing to re-read either.
    expect(onAiQuotaRefresh).not.toHaveBeenCalled();
  });

  it("becomes available once the abstract lands, and sends the hydrated text", async () => {
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;

    const { rerenderWith } = renderDialog({ paper: hydratingPaper() });
    expect(suggestButton()).toBeDisabled();

    // The fetch resolves.
    abstractQuery.isLoading = false;
    abstractQuery.data = "Full saved abstract about resistance training.";
    rerenderWith({});

    // The draft receives it…
    await waitFor(() =>
      expect(screen.getByLabelText("Abstract")).toHaveValue(
        "Full saved abstract about resistance training.",
      ),
    );
    // …and only now is the action available.
    await waitFor(() => expect(suggestButton()).toBeEnabled());

    await generate();

    expect(mockSuggest).toHaveBeenCalledTimes(1);
    expect(mockSuggest).toHaveBeenCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({
          abstract: "Full saved abstract about resistance training.",
        }),
      }),
    );
  });

  it("does not gate a paper that has no saved abstract to wait for", async () => {
    // The query still runs for any open paper and reports loading briefly; a
    // paper with nothing to fetch must not be held by that.
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;

    renderDialog({
      paper: makePaper({ has_abstract: false, abstract: null, keywords: ["sarcopenia"] }),
    });

    expect(screen.queryByTestId("ai-organization-hydrating")).not.toBeInTheDocument();
    expect(suggestButton()).toBeEnabled();

    await generate();
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });

  it("does not gate a paper whose abstract is already in the draft", async () => {
    // `paper.abstract` seeded the draft, and the value still in flight is the
    // same column — there is nothing to wait for.
    abstractQuery.isLoading = true;
    abstractQuery.data = undefined;

    renderDialog({ paper: makePaper({ has_abstract: true }) });

    expect(screen.queryByTestId("ai-organization-hydrating")).not.toBeInTheDocument();
    expect(suggestButton()).toBeEnabled();

    await generate();
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });

  it("still refuses a genuinely ineligible draft with the insufficient-evidence copy", () => {
    renderDialog({ paper: TITLE_ONLY });

    expect(screen.queryByTestId("ai-organization-hydrating")).not.toBeInTheDocument();
    expect(
      screen.getByText("Add an abstract, keywords, or a study type to get useful suggestions."),
    ).toBeInTheDocument();
  });
});

// ── Invocation ─────────────────────────────────────────────────────────

describe("EditPaperDialog — invocation", () => {
  it("invokes exactly once for one eligible click", async () => {
    renderDialog();
    await generate();
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });

  it("cannot be invoked twice by double-clicking while a request is in flight", async () => {
    let release: (value: OrganizationSuggestions) => void = () => {};
    mockSuggest.mockReturnValue(
      new Promise<OrganizationSuggestions>((resolve) => {
        release = resolve;
      }),
    );

    renderDialog();
    const button = suggestButton();
    click(button);
    await waitFor(() => expect(suggestButton()).toBeDisabled());
    click(suggestButton());
    click(suggestButton());

    expect(mockSuggest).toHaveBeenCalledTimes(1);

    release(suggestions());
    await waitFor(() => expect(suggestButton()).toBeEnabled());
  });

  it("sends the UNSAVED current title, abstract, keywords and study type", async () => {
    renderDialog();

    setField("Title", "Edited title");
    setField("Abstract", "Edited abstract");
    setField("Keywords (comma-separated)", "alpha, beta");
    setField("Study Type", "Cohort");

    await generate();

    expect(mockSuggest).toHaveBeenCalledWith(
      expect.objectContaining({
        paperId: "paper-1",
        draft: {
          title: "Edited title",
          abstract: "Edited abstract",
          keywords: ["alpha", "beta"],
          studyType: "Cohort",
        },
      }),
    );
  });

  it("sends the current LOCAL Project/Tag selection ids", async () => {
    renderDialog({
      paper: makePaper({ projects: [PROJECT_A], tags: [TAG_A] }),
    });

    await generate();

    expect(mockSuggest).toHaveBeenCalledWith(
      expect.objectContaining({
        currentProjectIds: [PROJECT_A.id],
        currentTagIds: [TAG_A.id],
      }),
    );
  });

  it("sends no unrelated paper field", async () => {
    renderDialog({ paper: makePaper({ notes: "private", doi: "10.1/x", tldr: "summary" }) });
    await generate();

    const arg = mockSuggest.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(arg).sort()).toEqual(
      ["currentProjectIds", "currentTagIds", "draft", "paperId"].sort(),
    );
    expect(JSON.stringify(arg)).not.toContain("private");
    expect(JSON.stringify(arg)).not.toContain("10.1/x");
    expect(JSON.stringify(arg)).not.toContain("summary");
  });
});

// ── Rendering results ──────────────────────────────────────────────────

describe("EditPaperDialog — rendering results", () => {
  it("renders every category with its reason", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();
    await generate();

    await screen.findByText("Matches the cohort.");
    expect(screen.getByText("Randomised design.")).toBeInTheDocument();
    expect(screen.getByText("Recurring theme.")).toBeInTheDocument();
    expect(screen.getByText("The cohort is 65+.")).toBeInTheDocument();
    // The proposed Project's description is shown alongside its reason.
    expect(screen.getByText("Strength work.")).toBeInTheDocument();
  });

  it("renders an honest empty-success state for a valid all-empty response", async () => {
    mockSuggest.mockResolvedValue(suggestions());
    renderDialog();
    await generate();

    const empty = await screen.findByTestId("ai-organization-empty");
    expect(empty).toHaveTextContent("No strong Project or Tag suggestions for this paper.");
    // Not an error, and nothing claims a failure.
    expect(screen.queryByTestId("ai-organization-error")).not.toBeInTheDocument();
  });

  it("removes a dismissed suggestion from the current result set", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();
    await generate();

    await screen.findByText("Matches the cohort.");
    click(screen.getByRole("button", { name: 'Dismiss project suggestion "Sarcopenia"' }));
    await waitFor(() => expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument());
    // Purely local: nothing was persisted about the rejection.
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

// ── Accepting existing suggestions — LOCAL ONLY ────────────────────────

describe("EditPaperDialog — accepting an existing suggestion is local until Save", () => {
  it("accepting an existing Project changes only the local selection", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });
    await generate();

    click(await screen.findByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));

    // The selector now reports one selected project…
    await screen.findByText("1 project selected");
    // …and nothing has been persisted.
    expect(onSave).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("accepting an existing Tag changes only the local selection", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });
    await generate();

    click(await screen.findByRole("button", { name: 'Select tag "RCT" for this paper' }));

    await screen.findByText("1 tag selected");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the accepted item as Selected instead of offering Select again", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();
    await generate();

    click(await screen.findByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: 'Select project "Sarcopenia" for this paper' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText("Selected").length).toBeGreaterThan(0);
  });

  it("Save includes the accepted ids", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });
    await generate();

    click(await screen.findByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));
    click(screen.getByRole("button", { name: 'Select tag "RCT" for this paper' }));
    click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        projectIds: [PROJECT_A.id],
        tagIds: [TAG_A.id],
      }),
    );
  });

  it("cancelling without Save assigns nothing", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    const onOpenChange = vi.fn();
    renderDialog({ onSave, onOpenChange });
    await generate();

    click(await screen.findByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));
    click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not offer Select for a Project that has left the taxonomy since generation", async () => {
    mockSuggest.mockResolvedValue(FULL);
    // The suggestion names `proj-a`, but the current taxonomy no longer has it.
    renderDialog({ projects: [] });
    await generate();

    const button = await screen.findByRole("button", {
      name: 'Select project "Sarcopenia" for this paper',
    });
    expect(button).toBeDisabled();
    expect(screen.getByText("No longer in your library.")).toBeInTheDocument();
  });
});

// ── A large library — AI-ORGANIZATION-LIMITS-001A ──────────────────────

describe("EditPaperDialog — suggestions across a 2,000-Tag / 500-Project library", () => {
  // Names sort in index order, so index N is row N of the name-ordered list
  // `usePapers` reads; the dialog receives that whole list as props.
  const BIG_TAGS: Tag[] = Array.from({ length: 2_000 }, (_, i) => ({
    ...TAG_A,
    id: `tag-${i}`,
    name: `Tag ${String(i).padStart(4, "0")}`,
  }));
  const BIG_PROJECTS: Project[] = Array.from({ length: 500 }, (_, i) => ({
    ...PROJECT_A,
    id: `proj-${i}`,
    name: `Project ${String(i).padStart(3, "0")}`,
  }));
  const ALREADY_ON_PAPER = BIG_TAGS[1_200];
  const BEYOND_1000 = BIG_TAGS[1_500];
  const LAST_TAG = BIG_TAGS[1_999];
  const LAST_PROJECT = BIG_PROJECTS[499];
  const LARGE = suggestions({
    existingProjects: [{ id: LAST_PROJECT.id, name: LAST_PROJECT.name, reason: "Same cohort." }],
    existingTags: [
      { id: BEYOND_1000.id, name: BEYOND_1000.name, reason: "Same design." },
      { id: LAST_TAG.id, name: LAST_TAG.name, reason: "Same outcome." },
    ],
  });

  it("shows, selects and saves Tags past row 1,000 and the 500th Project, keeping the paper's own late Tag", async () => {
    mockSuggest.mockResolvedValue(LARGE);
    const onSave = vi.fn(async () => true);
    renderDialog({
      paper: makePaper({ tags: [ALREADY_ON_PAPER] }),
      tags: BIG_TAGS,
      projects: BIG_PROJECTS,
      onSave,
    });
    await generate();

    for (const name of [
      `Select tag "${BEYOND_1000.name}" for this paper`,
      `Select tag "${LAST_TAG.name}" for this paper`,
      `Select project "${LAST_PROJECT.name}" for this paper`,
    ]) {
      const button = await screen.findByRole("button", { name });
      expect(button).toBeEnabled();
      click(button);
    }
    expect(screen.queryByText("No longer in your library.")).not.toBeInTheDocument();
    await screen.findByText("3 tags selected");

    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = (onSave.mock.calls[0] as unknown as [{ tagIds: string[]; projectIds: string[] }])[0];
    expect([...saved.tagIds].sort()).toEqual([ALREADY_ON_PAPER.id, BEYOND_1000.id, LAST_TAG.id].sort());
    expect(saved.projectIds).toEqual([LAST_PROJECT.id]);
  });

  it("contrast: against the first 1,000 Tags only, the same suggestion is unselectable", async () => {
    // What the unpaged read produced: the first 1,000 rows by name, at
    // Supabase's default `max_rows`.
    mockSuggest.mockResolvedValue(LARGE);
    renderDialog({ tags: BIG_TAGS.slice(0, 1_000), projects: BIG_PROJECTS });
    await generate();

    const button = await screen.findByRole("button", {
      name: `Select tag "${BEYOND_1000.name}" for this paper`,
    });
    expect(button).toBeDisabled();
    expect(screen.getAllByText("No longer in your library.").length).toBeGreaterThan(0);
  });
});

// ── Output capacity — AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A ─────

describe("EditPaperDialog — a 28-item answer (5 + 15 + 3 + 5)", () => {
  const CAP_PROJECTS: Project[] = Array.from({ length: 8 }, (_, i) => ({
    ...PROJECT_A,
    id: `cap-proj-${i + 1}`,
    name: `Capacity project ${i + 1}`,
  }));
  const CAP_TAGS: Tag[] = Array.from({ length: 20 }, (_, i) => ({
    ...TAG_A,
    id: `cap-tag-${i + 1}`,
    name: `Capacity tag ${String(i + 1).padStart(2, "0")}`,
  }));
  const MAXIMAL = suggestions({
    existingProjects: CAP_PROJECTS.slice(0, 5).map((p, i) => ({
      id: p.id,
      name: p.name,
      reason: `Project reason ${i + 1}.`,
    })),
    existingTags: CAP_TAGS.slice(0, 15).map((t, i) => ({
      id: t.id,
      name: t.name,
      reason: `Tag reason ${i + 1}.`,
    })),
    newProjects: Array.from({ length: 3 }, (_, i) => ({
      name: `Proposed project ${i + 1}`,
      description: null,
      reason: `New project reason ${i + 1}.`,
    })),
    newTags: Array.from({ length: 5 }, (_, i) => ({
      name: `proposed-tag-${i + 1}`,
      reason: `New tag reason ${i + 1}.`,
    })),
  });

  it("renders all 28 suggestions, each with its own reason and its own actions, from one request", async () => {
    mockSuggest.mockResolvedValue(MAXIMAL);
    const onSave = vi.fn(async () => true);
    const onCreateProject = vi.fn(async () => null);
    const onCreateTag = vi.fn(async () => null);
    renderDialog({ projects: CAP_PROJECTS, tags: CAP_TAGS, onSave, onCreateProject, onCreateTag });
    await generate();
    await screen.findByText("Tag reason 15.");
    expect(mockSuggest).toHaveBeenCalledTimes(1);

    // One row per suggestion, in the answer's order, each with its own name,
    // reason and actions. The checks are scoped to each row: with every query
    // run over the whole document, this test took about 3.4 s locally and ran
    // past Vitest's 5 s limit on CI.
    const upTo = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
    const expected = [
      ...upTo(5).map((n) => ({
        name: `Capacity project ${n}`,
        reason: `Project reason ${n}.`,
        action: `Select project "Capacity project ${n}" for this paper`,
        dismiss: `Dismiss project suggestion "Capacity project ${n}"`,
      })),
      ...upTo(15).map((n) => {
        const name = `Capacity tag ${String(n).padStart(2, "0")}`;
        return {
          name,
          reason: `Tag reason ${n}.`,
          action: `Select tag "${name}" for this paper`,
          dismiss: `Dismiss tag suggestion "${name}"`,
        };
      }),
      ...upTo(3).map((n) => ({
        name: `Proposed project ${n}`,
        reason: `New project reason ${n}.`,
        action: `Create project "Proposed project ${n}" and select it for this paper`,
        dismiss: `Dismiss new project suggestion "Proposed project ${n}"`,
      })),
      ...upTo(5).map((n) => ({
        name: `proposed-tag-${n}`,
        reason: `New tag reason ${n}.`,
        action: `Create tag "proposed-tag-${n}" and select it for this paper`,
        dismiss: `Dismiss new tag suggestion "proposed-tag-${n}"`,
      })),
    ];
    const rows = within(screen.getByTestId("ai-organization-suggestions")).getAllByRole("listitem");
    expect(rows).toHaveLength(28);
    rows.forEach((row, i) => {
      const inRow = within(row);
      expect(inRow.getByText(expected[i].name)).toBeInTheDocument();
      expect(inRow.getByText(expected[i].reason)).toBeInTheDocument();
      expect(inRow.getByRole("button", { name: expected[i].action })).toBeEnabled();
      expect(inRow.getByRole("button", { name: expected[i].dismiss })).toBeEnabled();
    });

    // Rendering 28 suggestions accepted, created and saved nothing.
    expect(onCreateProject).not.toHaveBeenCalled();
    expect(onCreateTag).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("accepts Tags 6 and 15 and Projects 4 and 5, creates new Project 3 and new Tag 5, and saves only those", async () => {
    mockSuggest.mockResolvedValue(MAXIMAL);
    const onSave = vi.fn(async () => true);
    const createdProject: Project = { ...PROJECT_A, id: "created-proj-3", name: "Proposed project 3" };
    const createdTag: Tag = { ...TAG_A, id: "created-tag-5", name: "proposed-tag-5" };
    const onCreateProject = vi.fn(async () => createdProject);
    const onCreateTag = vi.fn(async () => createdTag);
    renderDialog({ projects: CAP_PROJECTS, tags: CAP_TAGS, onSave, onCreateProject, onCreateTag });
    await generate();

    click(await screen.findByRole("button", { name: 'Select tag "Capacity tag 06" for this paper' }));
    click(screen.getByRole("button", { name: 'Select tag "Capacity tag 15" for this paper' }));
    click(screen.getByRole("button", { name: 'Select project "Capacity project 4" for this paper' }));
    click(screen.getByRole("button", { name: 'Select project "Capacity project 5" for this paper' }));

    // Each creation is awaited before the next click: a pending creation holds
    // the surface's interlock. The notice renders twice (live region and
    // visible line), hence findAll.
    click(screen.getByRole("button", { name: 'Create project "Proposed project 3" and select it for this paper' }));
    await screen.findAllByText('Created project "Proposed project 3" and selected it for this paper. Save to assign it.');
    click(screen.getByRole("button", { name: 'Create tag "proposed-tag-5" and select it for this paper' }));
    await screen.findAllByText('Created tag "proposed-tag-5" and selected it for this paper. Save to assign it.');

    expect(onCreateProject).toHaveBeenCalledTimes(1);
    expect(onCreateProject).toHaveBeenCalledWith("Proposed project 3", null);
    expect(onCreateTag).toHaveBeenCalledTimes(1);
    expect(onCreateTag).toHaveBeenCalledWith("proposed-tag-5");
    await screen.findByText("3 tags selected");
    await screen.findByText("3 projects selected");
    // Accepting is local: nothing is assigned until Save.
    expect(onSave).not.toHaveBeenCalled();

    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = (onSave.mock.calls[0] as unknown as [{ tagIds: string[]; projectIds: string[] }])[0];
    expect([...saved.tagIds].sort()).toEqual(["cap-tag-15", "cap-tag-6", "created-tag-5"]);
    expect([...saved.projectIds].sort()).toEqual(["cap-proj-4", "cap-proj-5", "created-proj-3"]);
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });
});

// ── New entities — explicit creation ───────────────────────────────────

describe("EditPaperDialog — Create & select", () => {
  it("calls the existing Project mutation only after the explicit click, with the description", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const created: Project = { ...PROJECT_A, id: "proj-new", name: "Resistance Training" };
    const onCreateProject = vi.fn(async () => created);
    renderDialog({ onCreateProject });
    await generate();

    // Rendering the proposal must not have created anything.
    await screen.findByText("Recurring theme.");
    expect(onCreateProject).not.toHaveBeenCalled();

    click(screen.getByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }));

    await waitFor(() => expect(onCreateProject).toHaveBeenCalledTimes(1));
    expect(onCreateProject).toHaveBeenCalledWith("Resistance Training", "Strength work.");
  });

  it("selects the returned id locally after a successful creation", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const created: Project = { ...PROJECT_A, id: "proj-new", name: "Resistance Training" };
    const onSave = vi.fn(async () => true);
    renderDialog({ onCreateProject: vi.fn(async () => created), onSave });
    await generate();

    click(await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }));

    await screen.findByText("1 project selected");
    // Still not persisted — the assignment waits for Save.
    expect(onSave).not.toHaveBeenCalled();

    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ projectIds: ["proj-new"] })),
    );
  });

  it("cannot start a second creation while one is pending", async () => {
    mockSuggest.mockResolvedValue(FULL);
    let release: (value: Project | null) => void = () => {};
    const onCreateProject = vi.fn(
      () =>
        new Promise<Project | null>((resolve) => {
          release = resolve;
        }),
    );
    renderDialog({ onCreateProject });
    await generate();

    const button = await screen.findByRole("button", {
      name: 'Create project "Resistance Training" and select it for this paper',
    });
    click(button);
    click(button);
    click(button);

    expect(onCreateProject).toHaveBeenCalledTimes(1);

    await act(async () => {
      release({ ...PROJECT_A, id: "proj-new", name: "Resistance Training" });
      await Promise.resolve();
    });
  });

  it("selects nothing when creation fails", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    const { onOpenChange } = renderDialog({ onCreateProject: vi.fn(async () => null), onSave });
    await generate();

    click(await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }));

    await waitFor(() => expect(screen.queryByText("1 project selected")).not.toBeInTheDocument());
    click(screen.getByRole("button", { name: "Save Changes" }));
    // Nothing was selected, so Save has nothing to write: no assignment is
    // sent and the dialog just closes (Q3-EDIT-BOUNDARY-INTEGRITY-001B).
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("uses the existing Tag mutation for a proposed new Tag", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const createdTag: Tag = { ...TAG_A, id: "tag-new", name: "older-adults" };
    const onCreateTag = vi.fn(async () => createdTag);
    renderDialog({ onCreateTag });
    await generate();

    click(await screen.findByRole("button", {
        name: 'Create tag "older-adults" and select it for this paper',
      }));

    await waitFor(() => expect(onCreateTag).toHaveBeenCalledWith("older-adults"));
    await screen.findByText("1 tag selected");
  });

  it("selects the existing row instead of creating a duplicate on a unique current collision", async () => {
    mockSuggest.mockResolvedValue(FULL);
    // The user created " resistance training " themselves after generation.
    const collided: Project = { ...PROJECT_A, id: "proj-collide", name: " resistance training " };
    const onCreateProject = vi.fn(async () => null);
    const onSave = vi.fn(async () => true);
    renderDialog({ projects: [PROJECT_A, collided], onCreateProject, onSave });
    await generate();

    click(await screen.findByRole("button", {
        name: 'Select existing project " resistance training " for this paper',
      }));

    await waitFor(() => expect(screen.getByText("1 project selected")).toBeInTheDocument());
    expect(onCreateProject).not.toHaveBeenCalled();

    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ projectIds: ["proj-collide"] }),
      ),
    );
  });

  it("creates nothing and selects nothing on an AMBIGUOUS current collision", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const a: Project = { ...PROJECT_A, id: "collide-1", name: "Resistance Training" };
    const b: Project = { ...PROJECT_A, id: "collide-2", name: " resistance training " };
    const onCreateProject = vi.fn(async () => null);
    const onSave = vi.fn(async () => true);
    const { onOpenChange } = renderDialog({ projects: [a, b], onCreateProject, onSave });
    await generate();

    click(await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }));

    // No creation, no arbitrary tie-break, and the user is told why.
    expect(onCreateProject).not.toHaveBeenCalled();
    // Rendered twice on purpose: once in the sr-only live region and once
    // visibly (aria-hidden), so a screen reader hears it exactly once.
    const notices = await screen.findAllByText(/Several projects are already named/);
    expect(notices.length).toBeGreaterThan(0);

    click(screen.getByRole("button", { name: "Save Changes" }));
    // Nothing was selected, so nothing is written (Q3-EDIT-BOUNDARY-INTEGRITY-001B).
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("states that creation is immediate while assignment waits for Save", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();
    await generate();

    await screen.findByText(
      "Creating adds it to your library now; this paper is assigned only when you save.",
    );
  });
});

// ── Save must not outrun an explicit creation ──────────────────────────

describe("EditPaperDialog — Save is serialized behind Create & select", () => {
  /**
   * "Create & select" cannot add the new id to the local selection until the
   * insert resolves with a real row. If Save were allowed to run inside that
   * window it would capture the selection as it was *before* the creation and
   * persist a paper that is not assigned to the Project the user just made —
   * with both clicks having happened in the order the user intended. Network
   * timing must not change what those actions meant.
   */
  const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
  const cancelButton = () => screen.getByRole("button", { name: "Cancel" });

  /** A creation the test settles by hand, so the in-flight window is explicit. */
  function deferred<T>() {
    let release: (value: T) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise<T>((resolve, rej) => {
      release = resolve;
      reject = rej;
    });
    return {
      promise,
      release: (value: T) => release(value),
      reject: (reason: unknown) => reject(reason),
    };
  }

  it("holds Save while a Project creation is in flight, then includes the new id", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creation = deferred<Project | null>();
    const onCreateProject = vi.fn(() => creation.promise);
    const onSave = vi.fn(async () => true);
    renderDialog({ onCreateProject, onSave });
    await generate();

    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );

    expect(onCreateProject).toHaveBeenCalledTimes(1);

    // ── The window the race lived in ──
    await waitFor(() => expect(saveButton()).toBeDisabled());
    click(saveButton());
    expect(onSave).not.toHaveBeenCalled();

    // ── The insert resolves ──
    await act(async () => {
      creation.release({ ...PROJECT_A, id: "proj-new", name: "Resistance Training" });
      await Promise.resolve();
    });

    // The id is in the selection BEFORE Save becomes clickable again.
    await screen.findByText("1 project selected");
    await waitFor(() => expect(saveButton()).toBeEnabled());

    click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ projectIds: ["proj-new"] }),
    );
  });

  it("holds Save while a Tag creation is in flight, then includes the new id", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creation = deferred<Tag | null>();
    const onCreateTag = vi.fn(() => creation.promise);
    const onSave = vi.fn(async () => true);
    renderDialog({ onCreateTag, onSave });
    await generate();

    click(
      await screen.findByRole("button", {
        name: 'Create tag "older-adults" and select it for this paper',
      }),
    );

    expect(onCreateTag).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saveButton()).toBeDisabled());
    click(saveButton());
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      creation.release({ ...TAG_A, id: "tag-new", name: "older-adults" });
      await Promise.resolve();
    });

    await screen.findByText("1 tag selected");
    await waitFor(() => expect(saveButton()).toBeEnabled());

    click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ tagIds: ["tag-new"] }));
  });

  it("re-enables Save after a failed creation, without inventing an id", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creation = deferred<Project | null>();
    const onCreateProject = vi.fn(() => creation.promise);
    const onSave = vi.fn(async () => true);
    const { onOpenChange } = renderDialog({ onCreateProject, onSave });
    await generate();

    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());

    // The mutation failed; it has already shown its own destructive toast.
    await act(async () => {
      creation.release(null);
      await Promise.resolve();
    });

    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.queryByText("1 project selected")).not.toBeInTheDocument();

    // No id was invented, so the selection is unchanged and Save writes
    // nothing (Q3-EDIT-BOUNDARY-INTEGRITY-001B).
    click(saveButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("lets the user Cancel during a creation, and persists nothing when it lands", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creation = deferred<Project | null>();
    const onCreateProject = vi.fn(() => creation.promise);
    const onSave = vi.fn(async () => true);
    const onOpenChange = vi.fn();
    renderDialog({ onCreateProject, onSave, onOpenChange });
    await generate();

    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());

    // Cancel stays available on purpose: the creation is an explicit mutation
    // the user already committed to, and trapping them until the network
    // returns would be worse than letting them leave.
    expect(cancelButton()).toBeEnabled();
    click(cancelButton());
    expect(onOpenChange).toHaveBeenCalledWith(false);

    // The insert completes afterwards. The entity exists — that is the agreed
    // contract — but no paper assignment may be persisted by its landing.
    await act(async () => {
      creation.release({ ...PROJECT_A, id: "proj-new", name: "Resistance Training" });
      await Promise.resolve();
    });

    expect(onSave).not.toHaveBeenCalled();
  });

  /**
   * The lifecycle-overlap regressions.
   *
   * `EditPaperDialog` outlives the suggestion surface: Dashboard keeps the
   * dialog mounted and drives `editingPaper`, so closing unmounts the surface
   * while the dialog — and its single `creatingTaxonomy` boolean — survives. A
   * creation started for paper A can therefore settle long after paper B has
   * been opened and started its own, and an unconditional release would hand
   * Save back while B's insert is still in flight.
   *
   * The decisive assertion in each is the state **after old A settles but
   * before B settles** — the intermediate unsafe window. Asserting the button
   * only after every promise has completed would pass against the defect.
   */
  it("a stale Project creation from a closed paper cannot release the new paper's Save", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creationA = deferred<Project | null>();
    const creationB = deferred<Project | null>();
    const onCreateProject = vi
      .fn<(name: string, description?: string | null) => Promise<Project | null>>()
      .mockReturnValueOnce(creationA.promise)
      .mockReturnValueOnce(creationB.promise);
    const onSave = vi.fn(async () => true);

    const view = renderDialog({ onCreateProject, onSave });

    // ── A: start a creation on paper A and leave it unresolved ──
    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(onCreateProject).toHaveBeenCalledTimes(1);

    // ── B: close Edit Paper. The surface unmounts; the dialog does not. ──
    view.rerenderWith({ open: false });
    await waitFor(() =>
      expect(screen.queryByTestId("ai-organization-suggestions")).not.toBeInTheDocument(),
    );

    // ── C: reopen on a DIFFERENT paper and start its own creation ──
    view.rerenderWith({ open: true, paper: makePaper({ id: "paper-2", title: "Second paper" }) });
    await screen.findByTestId("ai-organization-suggestions");
    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(onCreateProject).toHaveBeenCalledTimes(2);

    // ── D: the OLD creation settles. THE DECISIVE WINDOW. ──
    await act(async () => {
      creationA.release({ ...PROJECT_A, id: "proj-A", name: "Resistance Training" });
      await Promise.resolve();
    });

    // B is still in flight, so Save must still be held — by B, not by A.
    expect(saveButton()).toBeDisabled();
    click(saveButton());
    expect(onSave).not.toHaveBeenCalled();
    // And A's id must never reach paper B's selection.
    expect(screen.queryByText("1 project selected")).not.toBeInTheDocument();

    // ── E: now B settles, and only now does Save come back ──
    await act(async () => {
      creationB.release({ ...PROJECT_A, id: "proj-B", name: "Resistance Training" });
      await Promise.resolve();
    });

    await screen.findByText("1 project selected");
    await waitFor(() => expect(saveButton()).toBeEnabled());

    click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ projectIds: ["proj-B"] }));
  });

  it("a stale Tag creation from a closed paper cannot release the new paper's Save", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const creationA = deferred<Tag | null>();
    const creationB = deferred<Tag | null>();
    const onCreateTag = vi
      .fn<(name: string) => Promise<Tag | null>>()
      .mockReturnValueOnce(creationA.promise)
      .mockReturnValueOnce(creationB.promise);
    const onSave = vi.fn(async () => true);

    const view = renderDialog({ onCreateTag, onSave });

    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create tag "older-adults" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());

    view.rerenderWith({ open: false });
    await waitFor(() =>
      expect(screen.queryByTestId("ai-organization-suggestions")).not.toBeInTheDocument(),
    );

    view.rerenderWith({ open: true, paper: makePaper({ id: "paper-2", title: "Second paper" }) });
    await screen.findByTestId("ai-organization-suggestions");
    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create tag "older-adults" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(onCreateTag).toHaveBeenCalledTimes(2);

    // THE DECISIVE WINDOW.
    await act(async () => {
      creationA.release({ ...TAG_A, id: "tag-A", name: "older-adults" });
      await Promise.resolve();
    });

    expect(saveButton()).toBeDisabled();
    click(saveButton());
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByText("1 tag selected")).not.toBeInTheDocument();

    await act(async () => {
      creationB.release({ ...TAG_A, id: "tag-B", name: "older-adults" });
      await Promise.resolve();
    });

    await screen.findByText("1 tag selected");
    await waitFor(() => expect(saveButton()).toBeEnabled());

    click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ tagIds: ["tag-B"] }));
  });

  it.each([
    ["a null result", null],
    ["a thrown rejection", "throw" as const],
  ])("a stale creation ending in %s still cannot release the new paper's Save", async (_label, outcome) => {
    mockSuggest.mockResolvedValue(FULL);
    const creationA = deferred<Project | null>();
    const creationB = deferred<Project | null>();
    const onCreateProject = vi
      .fn<(name: string, description?: string | null) => Promise<Project | null>>()
      .mockReturnValueOnce(creationA.promise)
      .mockReturnValueOnce(creationB.promise);
    const onSave = vi.fn(async () => true);

    const view = renderDialog({ onCreateProject, onSave });

    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());

    view.rerenderWith({ open: false });
    await waitFor(() =>
      expect(screen.queryByTestId("ai-organization-suggestions")).not.toBeInTheDocument(),
    );

    view.rerenderWith({ open: true, paper: makePaper({ id: "paper-2", title: "Second paper" }) });
    await screen.findByTestId("ai-organization-suggestions");
    await generate();
    click(
      await screen.findByRole("button", {
        name: 'Create project "Resistance Training" and select it for this paper',
      }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());

    // The old creation fails rather than succeeding. Ownership must apply to
    // every exit path, not only the happy one.
    await act(async () => {
      if (outcome === "throw") {
        creationA.reject(new Error("stale insert exploded"));
        await creationA.promise.catch(() => undefined);
      } else {
        creationA.release(null);
      }
      await Promise.resolve();
    });

    expect(saveButton()).toBeDisabled();
    click(saveButton());
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      creationB.release({ ...PROJECT_A, id: "proj-B", name: "Resistance Training" });
      await Promise.resolve();
    });

    await waitFor(() => expect(saveButton()).toBeEnabled());
    click(saveButton());
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ projectIds: ["proj-B"] })),
    );
  });

  it("does not hold Save when no creation was ever started", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });
    await generate();

    await screen.findByText("Matches the cohort.");
    expect(saveButton()).toBeEnabled();

    // An edit, so Save has something to write (Q3-EDIT-BOUNDARY-INTEGRITY-001B).
    appendField("Notes", "edited");
    click(saveButton());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });
});

// ── Quota ──────────────────────────────────────────────────────────────

describe("EditPaperDialog — suggestion quota semantics", () => {
  it("intercepts a known-zero non-exempt click before any request", async () => {
    const onAiQuotaRefresh = vi.fn();
    renderDialog({ quotaStatus: ZERO_QUOTA, onAiQuotaRefresh });

    click(suggestButton());

    expect(mockSuggest).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "AI requests used up", variant: "destructive" }),
    );
    // Nothing was spent, so nothing needs re-reading.
    expect(onAiQuotaRefresh).not.toHaveBeenCalled();
  });

  it("never blocks an exempt user whose commercial remaining reads zero", async () => {
    renderDialog({ quotaStatus: EXEMPT_QUOTA });

    await generate();
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });

  it("does not block when the quota status is unknown", async () => {
    renderDialog({ quotaStatus: null });

    await generate();
    expect(mockSuggest).toHaveBeenCalledTimes(1);
  });

  it("shows the AI-request allowance message for an authoritative 402", async () => {
    mockSuggest.mockRejectedValue(
      new SuggestOrganizationError("quota_exceeded", "AI quota exceeded.", {
        plan: "free",
        periodType: "lifetime",
        used: 15,
        quota: 15,
        remaining: 0,
        resetAt: null,
        message: "AI quota exceeded.",
      }),
    );
    renderDialog();
    await generate();

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "AI requests used up" }),
      ),
    );
    const description = (mockToast.mock.calls.at(-1)?.[0] as { description?: string }).description;
    expect(description).toContain("AI requests");
    expect(description).not.toContain("AI analyses");
  });

  it("shows neutral wording for a provider failure — never a plan wall", async () => {
    mockSuggest.mockRejectedValue(
      new SuggestOrganizationError(
        "provider_failure",
        "Suggestions are temporarily unavailable. Please try again later.",
      ),
    );
    renderDialog();
    await generate();

    const error = await screen.findByTestId("ai-organization-error");
    expect(error).toHaveTextContent("Suggestions are temporarily unavailable.");
    expect(error).not.toHaveTextContent(/used up|quota|allowance/i);
    // Emphatically not the quota toast.
    const titles = mockToast.mock.calls.map((c) => (c[0] as { title?: string }).title);
    expect(titles).not.toContain("AI requests used up");
  });

  it("refreshes the shared quota after an actual attempt (success)", async () => {
    const onAiQuotaRefresh = vi.fn();
    mockSuggest.mockResolvedValue(FULL);
    renderDialog({ onAiQuotaRefresh });
    await generate();

    await waitFor(() => expect(onAiQuotaRefresh).toHaveBeenCalledTimes(1));
  });

  it("refreshes the shared quota after a provider failure too (a refund may have happened)", async () => {
    const onAiQuotaRefresh = vi.fn();
    mockSuggest.mockRejectedValue(
      new SuggestOrganizationError("provider_failure", "Suggestions are temporarily unavailable."),
    );
    renderDialog({ onAiQuotaRefresh });
    await generate();

    await waitFor(() => expect(onAiQuotaRefresh).toHaveBeenCalledTimes(1));
  });

  it("does not refresh when the click was intercepted for ineligibility", async () => {
    const onAiQuotaRefresh = vi.fn();
    renderDialog({ paper: TITLE_ONLY, onAiQuotaRefresh });

    click(suggestButton());
    expect(mockSuggest).not.toHaveBeenCalled();
    expect(onAiQuotaRefresh).not.toHaveBeenCalled();
  });
});

// ── Staleness and concurrency ──────────────────────────────────────────

describe("EditPaperDialog — staleness and concurrency", () => {
  it("ignores a response that arrives after the paper changed", async () => {
    let release: (value: OrganizationSuggestions) => void = () => {};
    mockSuggest.mockReturnValue(
      new Promise<OrganizationSuggestions>((resolve) => {
        release = resolve;
      }),
    );

    const { rerenderWith } = renderDialog();
    click(suggestButton());
    await waitFor(() => expect(mockSuggest).toHaveBeenCalled());

    // A different paper is opened before the response lands.
    rerenderWith({ paper: makePaper({ id: "paper-2", title: "Another paper" }) });
    release(FULL);

    await waitFor(() => expect(screen.getByTestId("ai-organization-suggestions")).toBeInTheDocument());
    expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument();
  });

  it("ignores a response that arrives after the dialog was closed", async () => {
    let release: (value: OrganizationSuggestions) => void = () => {};
    mockSuggest.mockReturnValue(
      new Promise<OrganizationSuggestions>((resolve) => {
        release = resolve;
      }),
    );

    const { unmount } = renderDialog();
    click(suggestButton());
    await waitFor(() => expect(mockSuggest).toHaveBeenCalled());

    // Closing Edit Paper unmounts the surface (Radix removes closed content).
    unmount();
    await act(async () => {
      release(FULL);
      await Promise.resolve();
    });

    // Nothing rendered, and no state update on an unmounted tree.
    expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ai-organization-suggestions")).not.toBeInTheDocument();
  });

  it("resets suggestion state when the dialog switches papers", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const { rerenderWith } = renderDialog();
    await generate();
    await screen.findByText("Matches the cohort.");

    rerenderWith({ paper: makePaper({ id: "paper-2", title: "Another paper" }) });

    await waitFor(() => expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument());
    // Back to the un-generated state, not an error state.
    expect(screen.getByRole("button", { name: /Suggest Projects & Tags/ })).toBeInTheDocument();
    expect(screen.queryByTestId("ai-organization-error")).not.toBeInTheDocument();
  });

  it("does not render a response generated for a since-edited draft", async () => {
    let release: (value: OrganizationSuggestions) => void = () => {};
    mockSuggest.mockReturnValue(
      new Promise<OrganizationSuggestions>((resolve) => {
        release = resolve;
      }),
    );

    renderDialog();
    click(suggestButton());
    await waitFor(() => expect(mockSuggest).toHaveBeenCalled());

    // The user keeps editing while Gemini thinks.
    appendField("Title", " — revised");
    release(FULL);

    await waitFor(() => expect(suggestButton()).toBeEnabled());
    expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument();
  });

  it("marks an on-screen result set stale when the draft changes afterwards", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();
    await generate();
    await screen.findByText("Matches the cohort.");

    appendField("Study Type", "Cohort");

    const stale = await screen.findByTestId("ai-organization-stale");
    expect(stale).toBeInTheDocument();
    // Nothing further may be accepted until the user regenerates.
    expect(
      screen.getByRole("button", { name: 'Select project "Sarcopenia" for this paper' }),
    ).toBeDisabled();
    // But regenerating is still offered.
    expect(suggestButton()).toBeEnabled();
  });

  it("keeps an already-accepted selection when the result set goes stale", async () => {
    mockSuggest.mockResolvedValue(FULL);
    const onSave = vi.fn(async () => true);
    renderDialog({ onSave });
    await generate();

    click(await screen.findByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));
    appendField("Study Type", "Cohort");
    await screen.findByTestId("ai-organization-stale");

    click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ projectIds: [PROJECT_A.id] }),
      ),
    );
  });

  it("lets only the newest of two overlapping generations commit", async () => {
    const releases: Array<(value: OrganizationSuggestions) => void> = [];
    mockSuggest.mockImplementation(
      () => new Promise<OrganizationSuggestions>((resolve) => releases.push(resolve)),
    );

    renderDialog();
    click(suggestButton());
    await waitFor(() => expect(mockSuggest).toHaveBeenCalledTimes(1));

    // Editing the draft frees the button (the in-flight request is now for an
    // older draft) — start a second generation.
    appendField("Study Type", "Cohort");
    // The first request is still in flight, so the button stays disabled until
    // it settles; release it first and prove its result is discarded.
    releases[0](FULL);
    await waitFor(() => expect(suggestButton()).toBeEnabled());
    expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument();

    click(suggestButton());
    await waitFor(() => expect(mockSuggest).toHaveBeenCalledTimes(2));
    releases[1](
      suggestions({
        existingTags: [{ id: TAG_A.id, name: TAG_A.name, reason: "The newer answer." }],
      }),
    );

    await screen.findByText("The newer answer.");
    expect(screen.queryByText("Matches the cohort.")).not.toBeInTheDocument();
  });
});

// ── The Analyze path keeps working, with coherent quota UX ─────────────

describe("EditPaperDialog — AI Analyze coherence (§11)", () => {
  it("still smart-merges: a specific PubMed study type survives a generic AI guess", async () => {
    mockInvoke.mockResolvedValue({
      data: {
        studyType: "Study",
        statisticalMethods: "ANOVA",
        tldr: "Short summary.",
      },
      error: null,
    });
    renderDialog({ paper: makePaper({ study_type: "Randomized Controlled Trial" }) });

    click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());

    await waitFor(() =>
      expect(screen.getByLabelText("Study Type")).toHaveValue("Randomized Controlled Trial"),
    );
    expect(screen.getByLabelText("Statistical Methods")).toHaveValue("ANOVA");
    expect(screen.getByLabelText("TL;DR")).toHaveValue("Short summary.");
  });

  it("intercepts a known-zero non-exempt Analyze click before invoking", async () => {
    const onAiQuotaRefresh = vi.fn();
    renderDialog({ quotaStatus: ZERO_QUOTA, onAiQuotaRefresh });

    click(screen.getByRole("button", { name: /AI Analyze/ }));

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "AI requests used up" }),
    );
    expect(onAiQuotaRefresh).not.toHaveBeenCalled();
  });

  it("does not intercept an exempt user's Analyze click", async () => {
    mockInvoke.mockResolvedValue({ data: { tldr: "x" }, error: null });
    renderDialog({ quotaStatus: EXEMPT_QUOTA });

    click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
  });

  it("parses an authoritative 402 from Analyze into the AI-request wall", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: Object.assign(new Error("Edge Function returned a non-2xx status code"), {
        context: new Response(
          JSON.stringify({
            error: "quota_exceeded",
            message: "AI quota exceeded.",
            details: {
              plan: "free",
              period_type: "lifetime",
              used: 15,
              quota: 15,
              remaining: 0,
              reset_at: null,
            },
          }),
          { status: 402 },
        ),
      }),
    });
    renderDialog();

    click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "AI requests used up" }),
      ),
    );
  });

  it("keeps an Analyze provider failure distinct from quota exhaustion", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: Object.assign(new Error("Edge Function returned a non-2xx status code"), {
        context: new Response(
          JSON.stringify({
            error: "analysis_unavailable",
            code: "provider_rate_limit",
            message: "AI analysis is temporarily unavailable. Please try again later.",
          }),
          { status: 500 },
        ),
      }),
    });
    renderDialog();

    click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "AI analysis unavailable" }),
      ),
    );
    const titles = mockToast.mock.calls.map((c) => (c[0] as { title?: string }).title);
    expect(titles).not.toContain("AI requests used up");
  });

  it("refreshes the shared quota after an actual Analyze invocation", async () => {
    const onAiQuotaRefresh = vi.fn();
    mockInvoke.mockResolvedValue({ data: { tldr: "x" }, error: null });
    renderDialog({ onAiQuotaRefresh });

    click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() => expect(onAiQuotaRefresh).toHaveBeenCalledTimes(1));
  });

  it("organization suggestions never overwrite study type, methods, TLDR, abstract or keywords", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog({
      paper: makePaper({
        study_type: "Randomized Controlled Trial",
        statistical_methods: "ANOVA",
        tldr: "Existing summary",
      }),
    });

    const before = {
      studyType: (screen.getByLabelText("Study Type") as HTMLInputElement).value,
      methods: (screen.getByLabelText("Statistical Methods") as HTMLInputElement).value,
      tldr: (screen.getByLabelText("TL;DR") as HTMLInputElement).value,
      abstract: (screen.getByLabelText("Abstract") as HTMLTextAreaElement).value,
      keywords: (screen.getByLabelText("Keywords (comma-separated)") as HTMLInputElement).value,
    };

    await generate();
    await screen.findByText("Matches the cohort.");
    click(screen.getByRole("button", { name: 'Select project "Sarcopenia" for this paper' }));

    expect((screen.getByLabelText("Study Type") as HTMLInputElement).value).toBe(before.studyType);
    expect((screen.getByLabelText("Statistical Methods") as HTMLInputElement).value).toBe(before.methods);
    expect((screen.getByLabelText("TL;DR") as HTMLInputElement).value).toBe(before.tldr);
    expect((screen.getByLabelText("Abstract") as HTMLTextAreaElement).value).toBe(before.abstract);
    expect((screen.getByLabelText("Keywords (comma-separated)") as HTMLInputElement).value).toBe(
      before.keywords,
    );
  });
});

// ── Placement and accessibility ────────────────────────────────────────

describe("EditPaperDialog — placement and accessibility", () => {
  it("lives inside the dialog's single scroll owner and adds no second one", () => {
    renderDialog();
    const scroller = screen.getByTestId("edit-paper-scroll");
    const section = screen.getByTestId("ai-organization-suggestions");

    expect(scroller).toContainElement(section);
    expect(section.className).not.toMatch(/overflow-y-auto|overflow-auto|max-h-/);
  });

  it("exposes a live region and real buttons with meaningful names", async () => {
    mockSuggest.mockResolvedValue(FULL);
    renderDialog();

    const section = screen.getByTestId("ai-organization-suggestions");
    expect(within(section).getByRole("status")).toBeInTheDocument();

    await generate();
    const select = await screen.findByRole("button", {
      name: 'Select project "Sarcopenia" for this paper',
    });
    expect(select.tagName).toBe("BUTTON");
    expect(select).toHaveAttribute("type", "button");
  });

  it("announces the outcome without relying on color alone", async () => {
    mockSuggest.mockResolvedValue(suggestions());
    renderDialog();
    await generate();

    const status = within(screen.getByTestId("ai-organization-suggestions")).getByRole("status");
    await waitFor(() =>
      expect(status).toHaveTextContent("No strong Project or Tag suggestions for this paper."),
    );
  });

  it("states the cost and the staging semantics up front", () => {
    renderDialog();
    expect(
      screen.getByText(
        "Uses 1 AI request. Suggestions are optional and nothing is assigned until you save.",
      ),
    ).toBeInTheDocument();
  });
});
