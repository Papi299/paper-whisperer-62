import { describe, it, expect, beforeAll, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaperWithTags } from "@/types/database";
import { normalizeAuthorDisplay } from "@/lib/authorNames";

/**
 * The paper list's Authors cell shows each name through the one display reading
 * every author surface shares (`normalizeAuthorDisplay`), as React text.
 *
 * It used to run each name through a detached `<textarea>` instead — HTML's own
 * decoder, with different rules from the application's: every named reference
 * it knows (`&alpha;`), legacy references with no semicolon, invalid numeric
 * references turned into U+FFFD, a NBSP left as a NBSP. So the list could show
 * a name differently from Analytics and the identity manager. Expected text is
 * written by hand; every name is synthetic.
 */

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) }),
    }),
  },
}));

import { PaperList } from "../PaperList";

const C = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture = () => false;
  proto.setPointerCapture = () => {};
  proto.releasePointerCapture = () => {};
  proto.scrollIntoView = () => {};

  // jsdom reports every element as zero-sized, and the virtualizer would then
  // render no row at all — see PaperList.externalLinks.test.tsx.
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 1000 });
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    return { x: 0, y: 0, top: 0, left: 0, bottom: 52, right: 1000, width: 1000, height: 52, toJSON: () => ({}) } as DOMRect;
  };
  (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function makePaper(authors: string[]): PaperWithTags {
  return {
    id: "paper-1",
    user_id: "u1",
    title: "A synthetic study",
    authors,
    year: 2024,
    journal: "J Test",
    pmid: null,
    doi: null,
    has_abstract: false,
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
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    tags: [],
    projects: [],
  };
}

/** Renders one paper and returns the Authors cell's content element. */
function renderAuthorsCell(authors: string[]): HTMLElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <PaperList
        papers={[makePaper(authors)]}
        userId="u1"
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        findMatchingKeywords={() => []}
        visibleColumns={["title", "authors", "year"]}
        columnWidths={{ title: 200, authors: 200, year: 80 }}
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
        totalCount={1}
        isTotalCountAuthoritative={true}
        hasActiveFilters={false}
        onAddPapers={vi.fn()}
        onClearFilters={vi.fn()}
      />
    </QueryClientProvider>,
  );

  // Locate the column by its header, then take that cell of the paper's row, so
  // the assertion cannot silently read some other column.
  const headers = Array.from(view.container.querySelectorAll("thead th"));
  const column = headers.findIndex((header) => header.textContent?.includes("Authors"));
  expect(column).toBeGreaterThanOrEqual(0);
  const row = Array.from(view.container.querySelectorAll("tbody tr")).find((tr) =>
    tr.textContent?.includes("A synthetic study"),
  );
  expect(row).toBeDefined();
  const cell = row!.querySelectorAll("td")[column];
  const content = cell?.querySelector<HTMLElement>("div.truncate");
  expect(content).not.toBeNull();
  return content!;
}

describe("PaperList — Authors cell", () => {
  it("shows a name that kept a reference exactly as the other author surfaces do", () => {
    const cell = renderAuthorsCell(["A &amp;lt; B"]);
    expect(cell.textContent).toBe("A &lt; B");
    expect(cell.textContent).toBe(normalizeAuthorDisplay("A &amp;lt; B"));
  });

  it("reads each stored name once, with the application's decoder", () => {
    expect(renderAuthorsCell(["Garc&#xED;a, Ana"]).textContent).toBe(`Garc${C(0xed)}a, Ana`);
    expect(renderAuthorsCell(["O&apos;Brien &amp; Co"]).textContent).toBe("O'Brien & Co");
    expect(renderAuthorsCell(["A &lt; B"]).textContent).toBe("A < B");
    expect(renderAuthorsCell(["&#55349;&#56320; Group"]).textContent).toBe(`${C(0x1d400)} Group`);
    // Once: a second reading would turn the reference left here into `<`.
    expect(renderAuthorsCell(["A &amp;#60; B"]).textContent).toBe("A &#60; B");
  });

  it("keeps what the application's decoder keeps, instead of HTML's wider rules", () => {
    // Not one of the decoder's named references: text, as Analytics shows it.
    expect(renderAuthorsCell(["A &alpha; B"]).textContent).toBe("A &alpha; B");
    expect(renderAuthorsCell(["A &AMP; B"]).textContent).toBe("A &AMP; B");
    // No semicolon: not a reference.
    expect(renderAuthorsCell(["Smith &amp Jones"]).textContent).toBe("Smith &amp Jones");
    // A hexadecimal reference is written with a lowercase x in the decoder's grammar.
    expect(renderAuthorsCell(["A &#X41; B"]).textContent).toBe("A &#X41; B");
    // Invalid numeric references stay as written, never U+FFFD.
    expect(renderAuthorsCell(["A &#0; B &#x110000; C"]).textContent).toBe("A &#0; B &#x110000; C");
  });

  it("applies the shared formatting: NFC, one space per whitespace run, trimmed", () => {
    expect(renderAuthorsCell([`  Stuart${C(0xa0)}M.&nbsp;Phillips `]).textContent).toBe("Stuart M. Phillips");
    expect(renderAuthorsCell([`Stuart \t${C(0xa0)} M.   Phillips`]).textContent).toBe("Stuart M. Phillips");
    expect(renderAuthorsCell([`Jose${C(0x301)}`]).textContent).toBe(`Jos${C(0xe9)}`);
  });

  it("renders markup-looking names as text, never as elements", () => {
    const cell = renderAuthorsCell(["<b>Bold</b> Author", "A &lt;i&gt;x&lt;/i&gt; B"]);
    expect(cell.textContent).toBe("<b>Bold</b> Author, A <i>x</i> B");
    expect(cell.children).toHaveLength(0);
  });

  it("keeps the first three positions and the et al. rule", () => {
    expect(renderAuthorsCell(["One &amp; Co", "Two", "Three", "Four"]).textContent).toBe(
      "One & Co, Two, Three et al.",
    );
    expect(renderAuthorsCell(["One", "Two", "Three"]).textContent).toBe("One, Two, Three");
    // Blank slots keep their positions, the first three entries by index; a
    // whitespace-only name, read once, is empty.
    expect(renderAuthorsCell(["A", "", "  ", "B"]).textContent).toBe("A, ,  et al.");
    expect(renderAuthorsCell([]).textContent).toBe("");
  });
});
