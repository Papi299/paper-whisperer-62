import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaperWithTags } from "@/types/database";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) }),
    }),
  },
}));

import { PaperList } from "../PaperList";

/**
 * PAPERLUME-PAPER-DELETION-RELIABILITY-001C. Deletion lowers the total count
 * only once the database confirms it. Deleting the last paper therefore shows
 * the "has papers" empty state first — its heading takes the post-delete focus
 * handoff — and then first-run onboarding, whose heading is a different
 * element. Focus must follow the heading it was on instead of falling to
 * `<body>`, and must not be moved in any other situation.
 */

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const PAPER = {
  id: "p1",
  user_id: "u1",
  title: "A paper",
  authors: [],
  keywords: [],
  mesh_terms: [],
  substances: [],
  tags: [],
  projects: [],
} as unknown as PaperWithTags;

function list(papers: PaperWithTags[], totalCount: number) {
  return (
    <QueryClientProvider client={client}>
      <button type="button">elsewhere</button>
      <PaperList
        papers={papers}
        userId="u1"
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        findMatchingKeywords={() => []}
        visibleColumns={["title"]}
        columnWidths={{ title: 200 }}
        onColumnResize={vi.fn()}
        normalizeKeyword={(k) => k}
        excludedKeywords={new Set()}
        excludedStudyTypes={new Set()}
        onExcludeStudyType={vi.fn(async () => true)}
        onExcludeKeyword={vi.fn(async () => true)}
        onUpdateDriveUrl={vi.fn(async () => {})}
        selectedPaperIds={new Set()}
        onToggleSelect={vi.fn()}
        onToggleSelectAll={vi.fn()}
        totalCount={totalCount}
        isTotalCountAuthoritative
        hasActiveFilters={false}
        onAddPapers={vi.fn()}
        onClearFilters={vi.fn()}
      />
    </QueryClientProvider>
  );
}

describe("PaperList empty-state heading focus", () => {
  it("moves focus to the onboarding heading when the focused 'has papers' heading is replaced", () => {
    const { rerender } = render(list([], 1));
    const interim = screen.getByRole("heading", { name: "No papers to display" });
    interim.focus();
    expect(document.activeElement).toBe(interim);

    // The deletion is confirmed: the count reaches a real zero.
    rerender(list([], 0));

    const onboarding = screen.getByRole("heading", { name: /build your research library/i });
    expect(onboarding).not.toBe(interim);
    expect(document.activeElement).toBe(onboarding);
  });

  it("leaves focus alone when the replaced heading did not hold it", () => {
    const { rerender } = render(list([], 1));
    const elsewhere = screen.getByRole("button", { name: "elsewhere" });
    elsewhere.focus();

    rerender(list([], 0));

    expect(document.activeElement).toBe(elsewhere);
  });

  it("drops the carry when rows come back instead, so a later empty state does not take focus", () => {
    const { rerender } = render(list([], 1));
    screen.getByRole("heading", { name: "No papers to display" }).focus();

    // The deletion was refused: the paper is shown again, and focus falls to
    // <body> with the heading. (Restoring it is the row handoff's business.)
    rerender(list([PAPER], 1));
    expect(screen.queryByRole("heading")).toBeNull();
    expect(document.activeElement).toBe(document.body);

    // Much later the view empties for another reason, with focus still on
    // <body>: only the dropped carry stops this heading from taking it.
    rerender(list([], 0));

    expect(screen.getByRole("heading", { name: /build your research library/i })).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });
});
