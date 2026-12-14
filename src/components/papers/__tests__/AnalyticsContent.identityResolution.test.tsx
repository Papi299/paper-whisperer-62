import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { AnalyticsContent } from "../AnalyticsContent";
import { useAnalyticsTargets } from "@/hooks/useAnalyticsTargets";
import { makeAuthorProvenance, type AuthorProvenance } from "@/lib/authorProvenance";
import type { AuthorIdentityDataset } from "@/lib/authorIdentity";
import type { Paper } from "@/types/database";

/**
 * AUTHOR-IDENTITY-RESOLUTION-001C — identity-aware Analytics, asserted where a
 * user would see it.
 *
 * The companion file `AnalyticsContent.provenanceDoesNotResolveIdentity.test.tsx`
 * proves the 001B half of the contract: a shared ORCID does NOT group two
 * mentions. This file proves the 001C half — that an explicit user decision
 * DOES, and that undoing it puts things back.
 *
 * Together they pin the boundary the whole feature turns on:
 *
 *     before an explicit action, same ORCID can still be two authors;
 *     after one, they can be one person;
 *     the user's action is the boundary, and nothing else moves it.
 *
 * Everything here goes through the real component and the real selector, not
 * through the pure utility, because the failure this guards against is the
 * grouping being right in `lib/` and wrong on screen.
 */

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
    BarChart: ({ data }: { data: Array<{ name: string; count: number }> }) => (
      <ul>
        {data.map((datum) => (
          <li key={datum.name}>{`${datum.name} = ${datum.count}`}</li>
        ))}
      </ul>
    ),
  };
});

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

const SHARED_ORCID = "0000-0002-1825-0097";

function provenanceFor(names: string[], orcid: string | null): AuthorProvenance[] {
  return names.map((name) =>
    makeAuthorProvenance({
      source: "pubmed_api",
      source_field: "Author",
      kind: "personal",
      source_name: name,
      identifiers: orcid ? [{ scheme: "ORCID", value: orcid }] : [],
    }),
  );
}

let paperSeq = 0;
function makePaper(authors: string[], provenance?: AuthorProvenance[] | null): Paper {
  paperSeq += 1;
  return {
    id: `paper-${paperSeq}`,
    user_id: "user-1",
    title: `Paper ${paperSeq}`,
    authors,
    author_provenance: provenance ?? null,
    year: 2020,
    journal: null,
    pmid: null,
    doi: null,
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
    insert_order: paperSeq,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
  };
}

function Harness({
  papers,
  identityDataset,
  identityReadState,
}: {
  papers: Paper[];
  identityDataset?: AuthorIdentityDataset | null;
  identityReadState?: "loading" | "unavailable" | "ready" | "failed" | "stale";
}) {
  const targets = useAnalyticsTargets();
  return (
    <AnalyticsContent
      papers={papers}
      isLoading={false}
      targets={targets}
      identityDataset={identityDataset}
      identityReadState={identityReadState}
    />
  );
}

const openAuthors = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Target Authors/ }));

const optionLabels = () =>
  screen
    .getAllByRole("checkbox")
    .map((box) => (box.closest("label") ?? box).textContent ?? "");

/** The "Authors" summary tile value. */
const authorTileCount = () =>
  screen.getByText("Authors").parentElement?.querySelector("p")?.textContent;

function link(identityId: string, paperId: string, authorIndex: number, snapshot: string) {
  return {
    id: `${paperId}:${authorIndex}`,
    identity_id: identityId,
    paper_id: paperId,
    author_index: authorIndex,
    author_name_snapshot: snapshot,
    resolution_basis: "manual" as const,
  };
}

function makeDataset(parts: Partial<AuthorIdentityDataset>): AuthorIdentityDataset {
  return {
    identities: parts.identities ?? [],
    aliases: parts.aliases ?? [],
    links: parts.links ?? [],
    merges: parts.merges ?? [],
  };
}

describe("Analytics collapses authors only after an explicit decision", () => {
  it("keeps two spellings apart while they are unresolved, ORCID or not", () => {
    const papers = [
      makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
      makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
    ];

    render(<Harness papers={papers} identityDataset={makeDataset({})} />);
    expect(authorTileCount()).toBe("2");

    openAuthors();
    expect(optionLabels().sort()).toEqual(["S M Phillips", "Stuart M Phillips"]);
  });

  it("collapses them into one person once both mentions are linked", () => {
    const papers = [
      makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
      makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
    ];
    const [first, second] = papers;

    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [
            link("phillips", first.id, 0, "Stuart M Phillips"),
            link("phillips", second.id, 0, "S M Phillips"),
          ],
        })}
      />,
    );

    expect(authorTileCount()).toBe("1");
    openAuthors();
    expect(optionLabels()).toEqual(["Stuart M Phillips"]);
  });

  it("counts both papers when the resolved identity is selected", () => {
    const papers = [
      makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
      makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
    ];
    const [first, second] = papers;

    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [
            link("phillips", first.id, 0, "Stuart M Phillips"),
            link("phillips", second.id, 0, "S M Phillips"),
          ],
        })}
      />,
    );

    openAuthors();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByText("Stuart M Phillips = 2")).toBeInTheDocument();
  });

  it("splits them again when one mention is unlinked", () => {
    const papers = [
      makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
      makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
    ];
    const [first] = papers;

    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [link("phillips", first.id, 0, "Stuart M Phillips")],
        })}
      />,
    );

    expect(authorTileCount()).toBe("2");
    openAuthors();
    expect(optionLabels().sort()).toEqual(["S M Phillips", "Stuart M Phillips"]);
  });

  it("counts a paper once when two of its mentions resolve to one person", () => {
    const paper = makePaper(["Stuart M Phillips", "S M Phillips"]);

    render(
      <Harness
        papers={[paper]}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [
            link("phillips", paper.id, 0, "Stuart M Phillips"),
            link("phillips", paper.id, 1, "S M Phillips"),
          ],
        })}
      />,
    );

    openAuthors();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByText("Stuart M Phillips = 1")).toBeInTheDocument();
  });
});

describe("Analytics follows the merge graph", () => {
  const papers = [makePaper(["A One"]), makePaper(["B Two"])];
  const identities = [
    { id: "a", preferred_name: "A One" },
    { id: "b", preferred_name: "B Two" },
  ];
  const links = [
    link("a", papers[0].id, 0, "A One"),
    link("b", papers[1].id, 0, "B Two"),
  ];

  it("collapses a merged pair onto the target root", () => {
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities,
          links,
          merges: [{ source_identity_id: "a", target_identity_id: "b" }],
        })}
      />,
    );

    expect(authorTileCount()).toBe("1");
    openAuthors();
    expect(optionLabels()).toEqual(["B Two"]);
  });

  it("separates them again once the merge is undone", () => {
    render(<Harness papers={papers} identityDataset={makeDataset({ identities, links })} />);

    expect(authorTileCount()).toBe("2");
    openAuthors();
    expect(optionLabels().sort()).toEqual(["A One", "B Two"]);
  });
});

describe("Target Authors selection survives an identity rename", () => {
  it("keeps the selection and shows the new label", () => {
    const papers = [makePaper(["Stuart M Phillips"])];
    const links = [link("phillips", papers[0].id, 0, "Stuart M Phillips")];

    const { rerender } = render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links,
        })}
      />,
    );

    openAuthors();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByText("Stuart M Phillips = 1")).toBeInTheDocument();

    // Renaming changes only the display name. The selection is held by identity
    // key, so it must survive — losing it would silently drop the person out of
    // the comparison the user was building.
    rerender(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "S. M. Phillips (lab)" }],
          links,
        })}
      />,
    );

    expect(screen.getByText("S. M. Phillips (lab) = 1")).toBeInTheDocument();
  });
});

describe("Target Authors search reaches a resolved identity by any of its names", () => {
  const papers = [makePaper(["Stuart M Phillips"]), makePaper(["S M Phillips"])];
  const dataset = makeDataset({
    identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
    aliases: [{ id: "a1", identity_id: "phillips", alias: "Phillips SM" }],
    links: [
      link("phillips", papers[0].id, 0, "Stuart M Phillips"),
      link("phillips", papers[1].id, 0, "S M Phillips"),
    ],
  });

  it.each([
    ["its preferred name", "Stuart M. Phillips"],
    ["a manual alias", "Phillips SM"],
    ["a linked source spelling", "S M Phillips"],
  ])("finds it by %s", (_label, query) => {
    render(<Harness papers={papers} identityDataset={dataset} />);
    openAuthors();

    fireEvent.change(screen.getByLabelText("Search target authors"), {
      target: { value: query },
    });
    expect(optionLabels()).toEqual(["Stuart M Phillips"]);
  });

  it("shows no match for an unrelated name", () => {
    render(<Harness papers={papers} identityDataset={dataset} />);
    openAuthors();

    fireEvent.change(screen.getByLabelText("Search target authors"), {
      target: { value: "Jane Roe" },
    });
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});

describe("Analytics degrades safely when the identity subsystem is unavailable", () => {
  it("groups authors exactly as 001A does when the dataset is null", () => {
    // The Vercel Preview case: a database that predates the 001C migration.
    const papers = [
      makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
      makePaper(["Stuart M. Phillips"], provenanceFor(["Stuart M. Phillips"], SHARED_ORCID)),
      makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
    ];

    render(<Harness papers={papers} identityDataset={null} />);

    // Two entities: the formatting-equivalent pair groups, the initialled
    // spelling stays separate, and the shared ORCID changes neither.
    expect(authorTileCount()).toBe("2");
    openAuthors();
    expect(optionLabels().sort()).toEqual(["S M Phillips", "Stuart M Phillips"]);
  });

  it("offers no identity manager when no identity API is supplied", () => {
    render(<Harness papers={[makePaper(["Stuart M Phillips"])]} identityDataset={null} />);
    expect(
      screen.queryByRole("button", { name: /Manage author identities/ }),
    ).not.toBeInTheDocument();
  });
});

describe("Mixed resolved and unresolved authors", () => {
  it("reports stable counts and options for both kinds at once", () => {
    const papers = [
      makePaper(["Stuart M Phillips", "Jane Roe"]),
      makePaper(["S M Phillips", "Jane Roe"]),
    ];

    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [
            link("phillips", papers[0].id, 0, "Stuart M Phillips"),
            link("phillips", papers[1].id, 0, "S M Phillips"),
          ],
        })}
      />,
    );

    expect(authorTileCount()).toBe("2");
    openAuthors();
    expect(optionLabels().sort()).toEqual(["Jane Roe", "Stuart M Phillips"]);

    const boxes = screen.getAllByRole("checkbox");
    boxes.forEach((box) => fireEvent.click(box));

    const chart = screen.getByText(/Jane Roe = /).closest("ul")!;
    expect(within(chart).getByText("Jane Roe = 2")).toBeInTheDocument();
    expect(within(chart).getByText("Stuart M Phillips = 2")).toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * A failed identity read must not look like an absent one
 *
 * `identityDataset === null` reaches this component for two opposite reasons:
 * the 001C subsystem is not installed here (benign — 001A grouping IS the right
 * answer), or the user's saved decisions could not be read.
 *
 * The second, rendered as the first, is the worst outcome the feature can
 * produce: someone who resolved two spellings into one person watches them split
 * back apart, is told nothing, and has no reason to doubt what they are seeing.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("Analytics reports a failed identity read instead of hiding it", () => {
  const papers = [
    makePaper(["Stuart M Phillips"], provenanceFor(["Stuart M Phillips"], SHARED_ORCID)),
    makePaper(["S M Phillips"], provenanceFor(["S M Phillips"], SHARED_ORCID)),
  ];

  it("says the identities could not be loaded", () => {
    render(<Harness papers={papers} identityDataset={null} identityReadState="failed" />);

    expect(screen.getByText(/Author identities could not be loaded/i)).toBeInTheDocument();
    expect(
      screen.getByText(/someone you resolved may appear more than once/i),
    ).toBeInTheDocument();
  });

  it("keeps the analytics that never depended on identities", () => {
    // Suppressing the whole screen would punish the user for a failure that has
    // nothing to do with keywords, years or study types.
    render(<Harness papers={papers} identityDataset={null} identityReadState="failed" />);

    expect(screen.getByText("Publication Year Distribution")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Target Keywords/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Target Authors/ })).toBeInTheDocument();
  });

  it("still groups authors by 001A, but never silently", () => {
    render(<Harness papers={papers} identityDataset={null} identityReadState="failed" />);

    // Two textual mentions, as 001A has always produced — and a warning above
    // them saying why a resolved person may be showing up twice.
    openAuthors();
    expect(optionLabels().sort()).toEqual(["S M Phillips", "Stuart M Phillips"]);
    expect(screen.getByText(/Author identities could not be loaded/i)).toBeInTheDocument();
  });

  it("marks a last-known graph as stale rather than presenting it as current", () => {
    const [first] = papers;
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [link("phillips", first.id, 0, "Stuart M Phillips")],
        })}
        identityReadState="stale"
      />,
    );

    expect(
      screen.getByText(/last author identities that loaded successfully/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/may be out of date/i)).toBeInTheDocument();
  });

  it("says nothing at all when the subsystem is simply not installed here", () => {
    // The expected compatibility case. Error language here would alarm a user
    // about something that is working exactly as designed.
    render(<Harness papers={papers} identityDataset={null} identityReadState="unavailable" />);

    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/out of date/i)).not.toBeInTheDocument();
    openAuthors();
    expect(optionLabels().sort()).toEqual(["S M Phillips", "Stuart M Phillips"]);
  });

  it("says nothing when the read was healthy", () => {
    render(<Harness papers={papers} identityDataset={makeDataset({})} />);

    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/out of date/i)).not.toBeInTheDocument();
  });
});

describe("Analytics finds a person by the names it shows for them", () => {
  it("matches each name on its own key, never on a second reading of it", () => {
    const papers = [makePaper(["A &amp;lt; B"]), makePaper(["A < B"])];
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "x", preferred_name: "Person X" }],
          aliases: [{ id: "al", identity_id: "x", alias: "C &amp;lt; D" }],
          links: [link("x", papers[0].id, 0, "A &amp;lt; B")],
        })}
      />,
    );
    openAuthors();
    expect(optionLabels()).toEqual(["A < B", "Person X"]);
    const search = screen.getByRole("textbox", { name: "Search target authors" });

    // The alias, as the identity manager shows it: `C &lt; D`.
    fireEvent.change(search, { target: { value: "C &lt; D" } });
    expect(optionLabels()).toEqual(["Person X"]);

    // Only a second reading of that alias would produce `C < D`.
    fireEvent.change(search, { target: { value: "C < D" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();

    // The linked spelling is shown as `A &lt; B`; `A < B` is a different name.
    fireEvent.change(search, { target: { value: "A < B" } });
    expect(optionLabels()).toEqual(["A < B"]);
  });
});

describe("Analytics finds a person by their preferred name as it is shown", () => {
  // PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003B. A preferred name is a
  // literal label: compared exactly as the option shows it, never read again.
  const DESKTOP_WIDTH = 1024;
  const MOBILE_WIDTH = 390;
  afterEach(() => {
    window.innerWidth = DESKTOP_WIDTH;
  });

  async function openAt(width: number) {
    openAuthors();
    await screen.findByRole("dialog");
    // Only the mobile sheet has a Done button: proof of which surface is open.
    const done = screen.queryByRole("button", { name: "Done" });
    if (width === MOBILE_WIDTH) expect(done).toBeInTheDocument();
    else expect(done).not.toBeInTheDocument();
    return screen.getByRole("textbox", { name: "Search target authors" });
  }

  it.each([
    ["desktop", DESKTOP_WIDTH],
    ["mobile", MOBILE_WIDTH],
  ])("keeps a person named with the Create form's default apart from the plain spelling (%s)", async (_label, width) => {
    window.innerWidth = width;
    const papers = [makePaper(["A &amp;lt; B"]), makePaper(["A < B"])];
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          // Created from the first paper with the default name, its display text.
          identities: [{ id: "z", preferred_name: "A &lt; B" }],
          links: [link("z", papers[0].id, 0, "A &amp;lt; B")],
        })}
      />,
    );
    const search = await openAt(width);
    expect(optionLabels()).toEqual(["A &lt; B", "A < B"]);

    // Only a second reading of the person's name would give `A < B`.
    fireEvent.change(search, { target: { value: "A < B" } });
    expect(optionLabels()).toEqual(["A < B"]);

    // Literally the person's name; read once, the plain spelling.
    fireEvent.change(search, { target: { value: "A &lt; B" } });
    expect(optionLabels()).toEqual(["A &lt; B", "A < B"]);

    // Read once, the stored spelling is the person's name.
    fireEvent.change(search, { target: { value: "A &amp;lt; B" } });
    expect(optionLabels()).toEqual(["A &lt; B"]);
  });

  it.each([
    ["desktop", DESKTOP_WIDTH],
    ["mobile", MOBILE_WIDTH],
  ])("matches a preferred name that is the only evidence for a query (%s)", async (_label, width) => {
    window.innerWidth = width;
    // The one mention linked to y is `Someone Else`, so `Q &lt; R` is known to
    // the selector through the preferred name alone.
    const papers = [makePaper(["Someone Else"]), makePaper(["Q < R"])];
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "y", preferred_name: "Q &lt; R" }],
          links: [link("y", papers[0].id, 0, "Someone Else")],
        })}
      />,
    );
    const search = await openAt(width);
    expect(optionLabels()).toEqual(["Q &lt; R", "Q < R"]);

    fireEvent.change(search, { target: { value: "Q < R" } });
    expect(optionLabels()).toEqual(["Q < R"]);

    fireEvent.change(search, { target: { value: "Q &amp;lt; R" } });
    expect(optionLabels()).toEqual(["Q &lt; R"]);

    fireEvent.change(search, { target: { value: "someone" } });
    expect(optionLabels()).toEqual(["Q &lt; R"]);
  });

  it("charts the person under the name shown, apart from the plain spelling", () => {
    const papers = [makePaper(["A &amp;lt; B"]), makePaper(["A &amp;lt; B"]), makePaper(["A < B"])];
    render(
      <Harness
        papers={papers}
        identityDataset={makeDataset({
          identities: [{ id: "z", preferred_name: "A &lt; B" }],
          links: [
            link("z", papers[0].id, 0, "A &amp;lt; B"),
            link("z", papers[1].id, 0, "A &amp;lt; B"),
          ],
        })}
      />,
    );
    openAuthors();
    fireEvent.click(screen.getByRole("checkbox", { name: "A &lt; B" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "A < B" }));
    expect(screen.getByText("A &lt; B = 2")).toBeInTheDocument();
    expect(screen.getByText("A < B = 1")).toBeInTheDocument();
  });
});
