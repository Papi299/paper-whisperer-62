import { describe, it, expect, beforeAll, vi } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { AuthorIdentityManager } from "../AuthorIdentityManager";
import type { useAuthorIdentities } from "@/hooks/useAuthorIdentities";
import { makeAuthorProvenance, type AuthorProvenance } from "@/lib/authorProvenance";
import type { AuthorIdentityDataset, AuthorIdentityPaper } from "@/lib/authorIdentity";

/**
 * The author identity management surface.
 *
 * The tests are organized around what the surface is allowed to CLAIM, because
 * that is what the feature can most easily get wrong. A suggestion must read as
 * a suggestion, an ORCID must be described as evidence rather than verification,
 * and no rendering path may resolve an author on the user's behalf. The
 * behavioural tests (create, link, unlink, rename, alias, merge, undo) then check
 * that pressing a button asks the server for exactly that one thing.
 *
 * Nothing here touches the network: the identity API is a plain stub, which is
 * also how the "not installed in this environment" state is exercised.
 */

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

const ORCID_X = "0000-0002-1825-0097";
const ORCID_Y = "0000-0003-0945-2970";

type IdentitiesApi = ReturnType<typeof useAuthorIdentities>;

function personal(name: string, orcid: string | null): AuthorProvenance {
  return makeAuthorProvenance({
    source: "pubmed_api",
    source_field: "Author",
    kind: "personal",
    source_name: name,
    identifiers: orcid ? [{ scheme: "ORCID", value: orcid }] : [],
  });
}

function collective(name: string): AuthorProvenance {
  return makeAuthorProvenance({
    source: "pubmed_api",
    source_field: "CollectiveName",
    kind: "collective",
    source_name: name,
    collective_name: name,
  });
}

function paper(
  id: string,
  title: string,
  authors: string[],
  provenance?: AuthorProvenance[] | null,
): AuthorIdentityPaper {
  return { id, title, authors, author_provenance: provenance ?? null, year: 2024, journal: "J Test" };
}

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

/** A stub identity API that records what the surface asked the server to do. */
function stubIdentities(overrides: Partial<IdentitiesApi> = {}): IdentitiesApi {
  return {
    dataset: makeDataset({}),
    // Evidence defaults to empty; a test that needs user-wide evidence beyond
    // the papers it renders supplies it explicitly.
    linkedPapers: [],
    // The healthy state by default. The read-state tests below override it —
    // and the whole point of those is that "unavailable" and "failed" must not
    // be allowed to look alike.
    readState: "ready" as const,
    canMutate: true,
    retry: vi.fn(),
    isLoading: false,
    isUnavailable: false,
    error: null,
    refresh: vi.fn(),
    createIdentityFromMention: vi.fn().mockResolvedValue("new-identity"),
    linkMention: vi.fn().mockResolvedValue(undefined),
    unlinkMention: vi.fn().mockResolvedValue(undefined),
    renameIdentity: vi.fn().mockResolvedValue(undefined),
    addAlias: vi.fn().mockResolvedValue(undefined),
    removeAlias: vi.fn().mockResolvedValue(undefined),
    mergeIdentities: vi.fn().mockResolvedValue(undefined),
    unmergeIdentity: vi.fn().mockResolvedValue(undefined),
    deleteIdentity: vi.fn().mockResolvedValue(undefined),
    isMutating: false,
    ...overrides,
  };
}

function open(
  papers: AuthorIdentityPaper[],
  identities: IdentitiesApi,
) {
  return render(
    <AuthorIdentityManager
      papers={papers}
      identities={identities}
      open
      onOpenChange={vi.fn()}
    />,
  );
}

/**
 * Switch tabs.
 *
 * Radix's `TabsTrigger` activates on `mousedown`, not on a synthesized `click`,
 * so a plain click leaves the first panel mounted and every assertion below it
 * looks for content that was never rendered.
 */
const tab = (name: RegExp) => {
  const trigger = screen.getByRole("tab", { name });
  fireEvent.mouseDown(trigger);
  fireEvent.click(trigger);
};

/**
 * Open one person's management panel in the People tab.
 *
 * The list is compact by default: a person's mentions, aliases, merge control
 * and actions are not in the document at all until their row is opened. So
 * every test about what a person can be managed with opens the row first —
 * which is also, incidentally, the assertion that the whole header row is the
 * control rather than a chevron at the end of it.
 *
 * Matched on the name prefix because the header's accessible name is its whole
 * content: the person, then the counts that summarise them.
 */
function openPerson(name: RegExp) {
  const header = screen.getByRole("button", { name, expanded: false });
  fireEvent.click(header);
  return header;
}

describe("AuthorIdentityManager — availability", () => {
  it("reports the subsystem as unavailable without offering any action", () => {
    open(
      [paper("p1", "P1", ["Stuart M Phillips"])],
      stubIdentities({
        dataset: null,
        readState: "unavailable",
        canMutate: false,
        isUnavailable: true,
      }),
    );

    expect(screen.getByText(/not available in this environment yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Unresolved/ })).not.toBeInTheDocument();
    // The message must reassure rather than alarm: nothing else is broken.
    expect(screen.getByText(/Everything\s+else on this page works normally/i)).toBeInTheDocument();
  });

  it("shows a loading state without claiming there is nothing to resolve", () => {
    open(
      [paper("p1", "P1", ["Stuart M Phillips"])],
      stubIdentities({ readState: "loading", canMutate: false, isLoading: true }),
    );
    expect(screen.getByText(/Loading author identities/i)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("describes itself as suggesting rather than deciding", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], stubIdentities());
    expect(screen.getByText(/never links anyone for you/i)).toBeInTheDocument();
  });
});

describe("AuthorIdentityManager — unresolved mentions", () => {
  it("lists an unresolved mention with the context needed to decide", () => {
    open(
      [paper("p1", "Muscle protein synthesis", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)])],
      stubIdentities(),
    );

    expect(screen.getByText("Stuart M Phillips")).toBeInTheDocument();
    expect(screen.getByText(/Muscle protein synthesis/)).toBeInTheDocument();
    expect(screen.getByText(`ORCID ${ORCID_X}`)).toBeInTheDocument();
  });

  it("omits an explicitly collective author, which cannot become a person", () => {
    open(
      [
        paper(
          "p1",
          "P1",
          ["Stuart M Phillips", "The GRADE Working Group"],
          [personal("Stuart M Phillips", null), collective("The GRADE Working Group")],
        ),
      ],
      stubIdentities(),
    );

    expect(screen.getByText("Stuart M Phillips")).toBeInTheDocument();
    expect(screen.queryByText("The GRADE Working Group")).not.toBeInTheDocument();
  });

  it("offers a Same ORCID suggestion without applying it", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["S M Phillips"], [personal("S M Phillips", ORCID_X)]),
      ],
      identities,
    );

    const button = screen.getByRole("button", { name: /Link to Stuart M Phillips/ });
    expect(within(button).getByText("Same ORCID")).toBeInTheDocument();
    // Rendering a suggestion must never be a mutation.
    expect(identities.linkMention).not.toHaveBeenCalled();
  });

  it("labels a weaker match as a name match, not a verified one", () => {
    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"]),
        paper("p2", "P2", ["Stuart M. Phillips"]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [link("phillips", "p1", 0, "Stuart M Phillips")],
        }),
      }),
    );

    expect(screen.getByText("Same normalized name")).toBeInTheDocument();
    expect(screen.queryByText(/verified/i)).not.toBeInTheDocument();
  });

  it("offers no suggestion when the ORCIDs contradict the matching name", () => {
    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_Y)]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [link("phillips", "p1", 0, "Stuart M Phillips")],
        }),
      }),
    );

    expect(screen.queryByRole("button", { name: /Link to/ })).not.toBeInTheDocument();
  });

  it("warns when several people match the same evidence", () => {
    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["Stu Phillips"], [personal("Stu Phillips", ORCID_X)]),
        paper("p3", "P3", ["S M Phillips"], [personal("S M Phillips", ORCID_X)]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [
            { id: "one", preferred_name: "Stuart M Phillips" },
            { id: "two", preferred_name: "Stu Phillips" },
          ],
          links: [link("one", "p1", 0, "Stuart M Phillips"), link("two", "p2", 0, "Stu Phillips")],
        }),
      }),
    );

    expect(screen.getByText(/More than one person matches this evidence/i)).toBeInTheDocument();
  });

  it("links a mention with the basis that matches the evidence shown", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["S M Phillips"], [personal("S M Phillips", ORCID_X)]),
      ],
      identities,
    );

    fireEvent.click(screen.getByRole("button", { name: /Link to Stuart M Phillips/ }));

    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "S M Phillips",
      identityId: "phillips",
      resolutionBasis: "orcid_candidate",
      // No surviving row for this position, so nothing is being displaced.
      replaceExisting: false,
    });
  });

  it("creates a person from a mention with an editable default name", () => {
    const identities = stubIdentities();
    open([paper("p1", "P1", ["Stuart M Phillips"])], identities);

    fireEvent.click(screen.getByRole("button", { name: /Create a new person/ }));
    const field = screen.getByLabelText("Name for this person");
    expect(field).toHaveValue("Stuart M Phillips");

    fireEvent.change(field, { target: { value: "Stuart Phillips (McMaster)" } });
    fireEvent.click(screen.getByRole("button", { name: /^Create person$/ }));

    expect(identities.createIdentityFromMention).toHaveBeenCalledWith({
      paperId: "p1",
      authorIndex: 0,
      // The exact stored string, so the server's stale-mention guard can compare it.
      expectedAuthor: "Stuart M Phillips",
      preferredName: "Stuart Phillips (McMaster)",
      // Nothing stale at this position, so nothing is being displaced.
      replaceStaleExisting: false,
    });
  });

  it("sends the raw stored spelling, not the display-normalized one", () => {
    const identities = stubIdentities();
    open([paper("p1", "P1", ["  Stuart   M Phillips "])], identities);

    fireEvent.click(screen.getByRole("button", { name: /Create a new person/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Create person$/ }));

    expect(identities.createIdentityFromMention).toHaveBeenCalledWith(
      expect.objectContaining({ expectedAuthor: "  Stuart   M Phillips " }),
    );
  });
});

describe("AuthorIdentityManager — people", () => {
  const papers = [paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)])];
  const dataset = makeDataset({
    identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
    aliases: [{ id: "a1", identity_id: "phillips", alias: "Phillips SM" }],
    links: [link("phillips", "p1", 0, "Stuart M Phillips")],
  });

  it("shows the person's names, links and identifier evidence", () => {
    open(papers, stubIdentities({ dataset }));
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    expect(screen.getByLabelText("Name for Stuart M Phillips")).toHaveValue("Stuart M Phillips");
    expect(screen.getByText("Phillips SM")).toBeInTheDocument();
    expect(screen.getByText(`ORCID ${ORCID_X}`)).toBeInTheDocument();
    expect(screen.getByText(/Linked mentions \(1\)/)).toBeInTheDocument();
  });

  it("never calls a person verified", () => {
    open(papers, stubIdentities({ dataset }));
    tab(/People/);
    expect(screen.queryByText(/verified/i)).not.toBeInTheDocument();
    openPerson(/^Stuart M Phillips/);
    expect(screen.queryByText(/verified/i)).not.toBeInTheDocument();
  });

  it("renames on blur without touching anything else", () => {
    const identities = stubIdentities({ dataset });
    open(papers, identities);
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    const field = screen.getByLabelText("Name for Stuart M Phillips");
    fireEvent.change(field, { target: { value: "S. M. Phillips" } });
    fireEvent.blur(field);

    expect(identities.renameIdentity).toHaveBeenCalledWith("phillips", "S. M. Phillips");
    expect(identities.linkMention).not.toHaveBeenCalled();
    expect(identities.unlinkMention).not.toHaveBeenCalled();
  });

  it("adds and removes an alias", () => {
    const identities = stubIdentities({ dataset });
    open(papers, identities);
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    fireEvent.change(screen.getByLabelText("Add another name for Stuart M Phillips"), {
      target: { value: "Phillips, S M" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
    expect(identities.addAlias).toHaveBeenCalledWith("phillips", "Phillips, S M");

    fireEvent.click(screen.getByRole("button", { name: "Remove alias Phillips SM" }));
    // The alias ROW id, not the text: removing an alias deletes a row, and the
    // words are not a key — two rows may carry the same name.
    expect(identities.removeAlias).toHaveBeenCalledWith("a1");
  });

  it("unlinks a mention", () => {
    const identities = stubIdentities({ dataset });
    open(papers, identities);
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    fireEvent.click(screen.getByRole("button", { name: /^Unlink$/ }));
    expect(identities.unlinkMention).toHaveBeenCalledWith("p1", 0);
  });

  it("offers delete only for a person carrying nothing", () => {
    open(papers, stubIdentities({ dataset }));
    tab(/People/);
    openPerson(/^Stuart M Phillips/);
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
  });

  it("offers delete once the person is empty", () => {
    const identities = stubIdentities({
      dataset: makeDataset({ identities: [{ id: "empty", preferred_name: "Nobody" }] }),
    });
    open(papers, identities);
    tab(/People/);
    openPerson(/^Nobody/);

    fireEvent.click(screen.getByRole("button", { name: /^Delete / }));
    expect(identities.deleteIdentity).toHaveBeenCalledWith("empty");
  });

  it("reports conflicting identifier evidence without resolving it", () => {
    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_Y)]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
          links: [link("phillips", "p1", 0, "Stuart M Phillips"), link("phillips", "p2", 0, "Stuart M Phillips")],
        }),
      }),
    );
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    expect(screen.getByText(/Linked papers state different ORCIDs/i)).toBeInTheDocument();
  });

  it("undoes a merge from the merged person's card", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "a", preferred_name: "A One" },
          { id: "b", preferred_name: "B Two" },
        ],
        links: [link("a", "p1", 0, "Stuart M Phillips")],
        merges: [{ source_identity_id: "a", target_identity_id: "b" }],
      }),
    });
    open(papers, identities);
    tab(/People/);
    // The count is part of the collapsed row, so it is legible without opening
    // anything — that is the point of the compact list.
    expect(
      screen.getByRole("button", { name: /^B Two.*1 merged/, expanded: false }),
    ).toBeInTheDocument();
    openPerson(/^B Two/);

    // The control names the member and the target, not "one merge": a cluster
    // can hold several merged members and the user is choosing between edges.
    fireEvent.click(
      screen.getByRole("button", { name: "Undo merge of A One into B Two" }),
    );
    expect(identities.unmergeIdentity).toHaveBeenCalledWith("a");
  });
});

describe("AuthorIdentityManager — duplicates", () => {
  it("explains what a merge does and offers both directions", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "aaa", preferred_name: "Stuart M Phillips" },
          { id: "bbb", preferred_name: "Stu Phillips" },
        ],
        links: [link("aaa", "p1", 0, "Stuart M Phillips"), link("bbb", "p2", 0, "Stu Phillips")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["Stu Phillips"], [personal("Stu Phillips", ORCID_X)]),
      ],
      identities,
    );
    tab(/Duplicates/);

    expect(screen.getByText(/Merging keeps both records/i)).toBeInTheDocument();
    // The accessible name now states BOTH ends, because direction is the whole
    // decision and the visible "Merge into X" says only half of it.
    fireEvent.click(
      screen.getByRole("button", { name: "Merge Stuart M Phillips into Stu Phillips" }),
    );
    expect(identities.mergeIdentities).toHaveBeenCalledWith("aaa", "bbb");
  });

  it("says so plainly when there is nothing to review", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], stubIdentities());
    tab(/Duplicates/);
    expect(screen.getByText(/No possible duplicates found/i)).toBeInTheDocument();
  });
});

describe("AuthorIdentityManager — failures", () => {
  it("surfaces a failure without retrying and without changing anything", async () => {
    const linkMention = vi.fn().mockRejectedValue(new Error("conflict"));
    const identities = stubIdentities({
      linkMention,
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["S M Phillips"], [personal("S M Phillips", ORCID_X)]),
      ],
      identities,
    );

    fireEvent.click(screen.getByRole("button", { name: /Link to Stuart M Phillips/ }));
    await Promise.resolve();

    // Exactly one attempt: a conflict here means another tab already decided,
    // and retrying would overwrite that decision.
    expect(linkMention).toHaveBeenCalledTimes(1);
    // The mention is still listed, so nothing was optimistically resolved.
    expect(screen.getByText("S M Phillips")).toBeInTheDocument();
  });

  it("disables actions while a mutation is in flight", () => {
    open(
      [paper("p1", "P1", ["Stuart M Phillips"])],
      stubIdentities({ isMutating: true }),
    );
    expect(screen.getByRole("button", { name: /Create a new person/ })).toBeDisabled();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * Manual decisions — the user overriding the algorithm, deliberately
 *
 * Deterministic candidate generation is conservative on purpose: it withholds a
 * name match whenever ORCID evidence contradicts it. That conservatism is
 * ADVICE. Without a manual path it silently becomes policy — the algorithm
 * deciding which of the user's own people the user is permitted to pick — and
 * there are real cases on the other side of it: a source states the wrong iD, a
 * person changed iDs, two records for one human disagree. The user can see
 * that; the application cannot.
 * ══════════════════════════════════════════════════════════════════════════ */

/** Open the manual person chooser on the first unresolved mention. */
function openPicker(mentionName: string) {
  fireEvent.click(
    screen.getByRole("button", { name: `Link ${mentionName} to an existing person` }),
  );
}

/**
 * Select a person by pressing the ROW that names them, not a control inside it.
 *
 * Deliberately not `fireEvent.click(radio)`. The defect this surface was rebuilt
 * for was an affordance the DOM could reach and a person could not, so the test
 * presses what the user presses — the row body — and relies on the row being a
 * real `<label>` for a real radio to turn that into a selection.
 */
function selectPerson(name: RegExp | string): HTMLInputElement {
  const radio = screen.getByRole("radio", { name }) as HTMLInputElement;
  const row = radio.closest("label");
  expect(row).not.toBeNull();
  fireEvent.click(row!);
  return radio;
}

describe("AuthorIdentityManager — manual link to an existing person", () => {
  it("links a mention that produced no suggestion at all", () => {
    // Nothing about `Jane Roe` resembles `Stuart M Phillips`, so no candidate
    // exists — and that is exactly when a user most needs to say so themselves.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [paper("p1", "P1", ["Stuart M Phillips"]), paper("p2", "P2", ["Jane Roe"])],
      identities,
    );

    expect(
      screen.queryByRole("button", { name: /^Link to Stuart M Phillips/ }),
    ).not.toBeInTheDocument();

    openPicker("Jane Roe");
    fireEvent.change(screen.getByLabelText("Search people to link Jane Roe to"), {
      target: { value: "Stuart" },
    });
    selectPerson(/^Stuart M Phillips/);

    // Choosing does not commit. The decision is still one deliberate step away.
    expect(identities.linkMention).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Link Jane Roe to Stuart M Phillips" }),
    );

    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "Jane Roe",
      identityId: "phillips",
      // Chosen by hand, recorded as such — not dressed up as a followed suggestion.
      resolutionBasis: "manual",
      replaceExisting: false,
    });
  });

  it("offers no suggestion but still finds the person when ORCIDs contradict", () => {
    // The paired test the suppression rule needs. Same exact name, conflicting
    // iDs: the automatic candidate is withheld, and the person stays reachable.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "mercer", preferred_name: "Alex R Mercer" }],
        links: [link("mercer", "p1", 0, "Alex R Mercer")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Alex R Mercer"], [personal("Alex R Mercer", ORCID_Y)]),
        paper("p2", "P2", ["Alex R Mercer"], [personal("Alex R Mercer", ORCID_X)]),
      ],
      identities,
    );

    expect(
      screen.queryByRole("button", { name: /^Link to Alex R Mercer/ }),
    ).not.toBeInTheDocument();

    openPicker("Alex R Mercer");
    expect(screen.getByRole("radio", { name: /^Alex R Mercer/ })).toBeInTheDocument();
  });

  it("shows the contradiction before confirming, and calls neither iD wrong", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "mercer", preferred_name: "Alex R Mercer" }],
        links: [link("mercer", "p1", 0, "Alex R Mercer")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Alex R Mercer"], [personal("Alex R Mercer", ORCID_Y)]),
        paper("p2", "P2", ["Alex R Mercer"], [personal("Alex R Mercer", ORCID_X)]),
      ],
      identities,
    );

    openPicker("Alex R Mercer");
    selectPerson(/^Alex R Mercer/);

    // Both values are stated so the user can check them; neither is judged.
    const warning = screen.getByText(new RegExp(`This mention states ORCID ${ORCID_X}`));
    expect(warning).toHaveTextContent(ORCID_Y);
    expect(warning).toHaveTextContent(/Paperlume did not suggest this match/i);
    expect(warning).toHaveTextContent(/Continuing is your decision/i);
    expect(document.body.textContent).not.toMatch(/incorrect|wrong ORCID|invalid ORCID/i);

    fireEvent.click(
      screen.getByRole("button", { name: "Link Alex R Mercer to Alex R Mercer" }),
    );
    expect(identities.linkMention).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: "mercer", resolutionBasis: "manual" }),
    );
  });

  it("writes nothing when the confirmation is cancelled", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [paper("p1", "P1", ["Stuart M Phillips"]), paper("p2", "P2", ["Jane Roe"])],
      identities,
    );

    openPicker("Jane Roe");
    selectPerson(/^Stuart M Phillips/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(identities.linkMention).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Link Jane Roe to Stuart M Phillips" }),
    ).not.toBeInTheDocument();
  });

  it("distinguishes two people who share a preferred name", () => {
    // Preferred names are deliberately not unique. The choice is annotated with
    // the user's own evidence — and never with a UUID, which nobody can read.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "smith-a", preferred_name: "John Smith" },
          { id: "smith-b", preferred_name: "John Smith" },
        ],
        aliases: [{ id: "al", identity_id: "smith-a", alias: "Jack Smith" }],
        links: [
          link("smith-a", "p1", 0, "John Smith"),
          link("smith-b", "p2", 0, "J Smith"),
        ],
      }),
    });

    open(
      [
        paper("p1", "P1", ["John Smith"], [personal("John Smith", ORCID_X)]),
        paper("p2", "P2", ["J Smith"], [personal("J Smith", ORCID_Y)]),
        paper("p3", "P3", ["Jane Roe"]),
      ],
      identities,
    );

    openPicker("Jane Roe");
    // The accessible name of each option is the row's own text: the preferred
    // name plus the evidence that tells two people of that name apart.
    const choices = screen
      .getAllByRole("radio", { name: /^John Smith/ })
      .map((radio) => radio.closest("label")?.textContent ?? "");

    expect(choices).toHaveLength(2);
    expect(new Set(choices).size).toBe(2);
    expect(choices.some((label) => label.includes("Jack Smith"))).toBe(true);
    expect(choices.some((label) => label.includes(ORCID_X))).toBe(true);
    expect(choices.some((label) => label.includes(ORCID_Y))).toBe(true);
    for (const label of choices) {
      expect(label).not.toContain("smith-a");
      expect(label).not.toContain("smith-b");
    }
  });

  it("offers no manual link when the user has no people yet", () => {
    const identities = stubIdentities({ dataset: makeDataset({}) });
    open([paper("p1", "P1", ["Jane Roe"])], identities);

    expect(
      screen.queryByRole("button", { name: /Link Jane Roe to an existing person/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create a new person" })).toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * Choosing an existing person is a usable interaction
 *
 * AUTHOR-IDENTITY-PICKER-USABILITY-001. The owner opened this chooser in
 * Production, saw the three people they had created, and could not select any of
 * them. Nothing was broken in the DOM: every option existed, carried an
 * accessible name, and answered a programmatic click. It was the LAYOUT that was
 * wrong — selection lived in a small button at the end of a `nowrap` row, and a
 * nowrap row inside a Radix scroll viewport is not clipped by it but widens it,
 * carrying whatever sits at the end of the row outside the visible area, on an
 * axis with no scrollbar. Automation reached it by setting `scrollLeft` itself;
 * a person had no way to.
 *
 * These tests hold the interaction contract that came out of that: the row IS
 * the affordance, selection and confirmation are separate, and nothing reaches
 * the server until the second step. The GEOMETRY half of the contract — that no
 * affordance can leave the visible picker — needs a real layout engine and lives
 * in `e2e/author-identity.spec.ts`.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — the existing-person chooser is usable", () => {
  const THREE = [
    { id: "schoenfeld", preferred_name: "Brad J Schoenfeld" },
    { id: "burke", preferred_name: "Louise M Burke" },
    { id: "phillips", preferred_name: "Stuart M Phillips" },
  ];

  /** The owner's shape: three people already created, one mention undecided. */
  function threePeople() {
    return stubIdentities({
      dataset: makeDataset({
        identities: THREE,
        links: [
          link("schoenfeld", "p1", 0, "Brad J Schoenfeld"),
          link("burke", "p2", 0, "Louise M Burke"),
          link("phillips", "p3", 0, "Stuart M Phillips"),
        ],
      }),
    });
  }

  const threePapers = [
    paper("p1", "P1", ["Brad J Schoenfeld"]),
    paper("p2", "P2", ["Louise M Burke"]),
    paper("p3", "P3", ["Stuart M Phillips"]),
    paper("p4", "P4", ["Stuart Phillips"]),
  ];

  it("asks who the mention is, and says nothing will change yet", () => {
    open(threePapers, threePeople());
    openPicker("Stuart Phillips");

    // The question names the mention being resolved, not a generic prompt.
    const group = screen.getByRole("radiogroup", { name: "Who is Stuart Phillips?" });
    expect(group).toBeInTheDocument();
    expect(
      screen.getByText(/Select an existing person below\. Nothing will be changed until you confirm\./),
    ).toBeInTheDocument();
  });

  it("offers every existing person as a selectable option", () => {
    open(threePapers, threePeople());
    openPicker("Stuart Phillips");

    const options = screen.getAllByRole("radio");
    expect(options).toHaveLength(3);

    for (const name of ["Brad J Schoenfeld", "Louise M Burke", "Stuart M Phillips"]) {
      const option = screen.getByRole("radio", { name: new RegExp(`^${name}`) });
      expect(option).not.toBeDisabled();
      expect(option).not.toBeChecked();
      // The pressable region is the row that carries the name, so an affordance
      // can only become unreachable by taking the person's name with it.
      expect(option.closest("label")).toHaveTextContent(name);
    }
  });

  it("selects the person whose row was pressed, and asks the server nothing", () => {
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");

    const chosen = selectPerson(/^Stuart M Phillips/);

    expect(chosen).toBeChecked();
    expect(screen.getByRole("radio", { name: /^Brad J Schoenfeld/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^Louise M Burke/ })).not.toBeChecked();
    // Selecting is not deciding.
    expect(identities.linkMention).not.toHaveBeenCalled();
  });

  it("names both sides of the decision on the button that commits it", () => {
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");
    selectPerson(/^Stuart M Phillips/);

    expect(
      screen.getByRole("button", { name: "Link Stuart Phillips to Stuart M Phillips" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Stuart Phillips on this paper will be recorded as Stuart M Phillips."),
    ).toBeInTheDocument();
    expect(identities.linkMention).not.toHaveBeenCalled();
  });

  it("links exactly once, and only on the confirmation", () => {
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");
    selectPerson(/^Stuart M Phillips/);

    fireEvent.click(
      screen.getByRole("button", { name: "Link Stuart Phillips to Stuart M Phillips" }),
    );

    expect(identities.linkMention).toHaveBeenCalledTimes(1);
    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p4",
      authorIndex: 0,
      expectedAuthor: "Stuart Phillips",
      identityId: "phillips",
      resolutionBasis: "manual",
      replaceExisting: false,
    });
  });

  it("writes nothing when a selected chooser is cancelled", () => {
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");
    selectPerson(/^Stuart M Phillips/);

    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);

    expect(identities.linkMention).not.toHaveBeenCalled();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("links the person selected last, having written nothing on the way there", () => {
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");

    selectPerson(/^Brad J Schoenfeld/);
    expect(identities.linkMention).not.toHaveBeenCalled();

    // Changing your mind is free, and does not close the chooser.
    selectPerson(/^Louise M Burke/);
    expect(identities.linkMention).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: /^Brad J Schoenfeld/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^Louise M Burke/ })).toBeChecked();

    fireEvent.click(
      screen.getByRole("button", { name: "Link Stuart Phillips to Louise M Burke" }),
    );

    expect(identities.linkMention).toHaveBeenCalledTimes(1);
    expect(identities.linkMention).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: "burke" }),
    );
    // The person passed over is not linked, and never was.
    expect(identities.linkMention).not.toHaveBeenCalledWith(
      expect.objectContaining({ identityId: "schoenfeld" }),
    );
  });

  it("keeps long evidence in the row rather than on one unwrappable line", () => {
    // The exact shape of the owner's data: a short name against a long title.
    // `truncate` is what made the row nowrap, and a nowrap row is what pushed
    // the affordance out of the viewport, so the option's own text must not use
    // it. The visible consequence is asserted for real in the E2E spec.
    const longTitle =
      "Resistance training volume enhances muscle hypertrophy but not strength in trained men: a systematic review and meta-analysis of dose-response relationships";
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open(
      [paper("p1", longTitle, ["Stuart M Phillips"]), paper("p2", "P2", ["Stuart Phillips"])],
      identities,
    );
    openPicker("Stuart Phillips");

    const row = screen.getByRole("radio", { name: /^Stuart M Phillips/ }).closest("label")!;
    expect(row).toHaveTextContent(longTitle.slice(0, 40));
    for (const node of row.querySelectorAll("*")) {
      expect(node.className.toString()).not.toMatch(/\btruncate\b|\bwhitespace-nowrap\b/);
    }

    // And the affordance is still the row, not something after the long text.
    fireEvent.click(row);
    expect(screen.getByRole("radio", { name: /^Stuart M Phillips/ })).toBeChecked();
  });

  it("keeps a selection while the search hides it, and brings it back", () => {
    // Searching changes the view, not the decision. Discarding a selection
    // because the user typed would silently throw away a choice they made.
    const identities = threePeople();
    open(threePapers, identities);
    openPicker("Stuart Phillips");
    selectPerson(/^Stuart M Phillips/);

    const search = screen.getByLabelText("Search people to link Stuart Phillips to");
    fireEvent.change(search, { target: { value: "Burke" } });

    expect(screen.queryByRole("radio", { name: /^Stuart M Phillips/ })).not.toBeInTheDocument();
    // The confirmation still names the person, so the selection is never silent.
    expect(
      screen.getByRole("button", { name: "Link Stuart Phillips to Stuart M Phillips" }),
    ).toBeInTheDocument();
    expect(identities.linkMention).not.toHaveBeenCalled();

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("radio", { name: /^Stuart M Phillips/ })).toBeChecked();
  });

  it("exposes no identity id as the way to tell two people apart", () => {
    open(threePapers, threePeople());
    openPicker("Stuart Phillips");

    const group = screen.getByRole("radiogroup", { name: "Who is Stuart Phillips?" });
    for (const id of THREE.map((identity) => identity.id)) {
      expect(group.textContent ?? "").not.toContain(id);
    }
  });
});

describe("AuthorIdentityManager — manual merge of any two people", () => {
  /** Two people with nothing in common: no shared ORCID, no shared name key. */
  function unrelatedPair() {
    return stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "a", preferred_name: "A One" },
          { id: "b", preferred_name: "B Two" },
        ],
        links: [link("a", "p1", 0, "A One"), link("b", "p2", 0, "B Two")],
      }),
    });
  }

  const unrelatedPapers = [
    paper("p1", "P1", ["A One"], [personal("A One", ORCID_X)]),
    paper("p2", "P2", ["B Two"], [personal("B Two", ORCID_Y)]),
  ];

  it("merges two people the duplicate detector never suggested", () => {
    const identities = unrelatedPair();
    open(unrelatedPapers, identities);

    tab(/Duplicates/);
    expect(screen.getByText(/No possible duplicates found/i)).toBeInTheDocument();

    tab(/People/);
    openPerson(/^A One/);
    fireEvent.click(screen.getByRole("button", { name: "Merge A One into another person" }));
    selectPerson(/^B Two/);

    // Direction is spelled out, because the target's name becomes the group's.
    expect(screen.getByText(/Merge A One into B Two\./)).toBeInTheDocument();
    expect(identities.mergeIdentities).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Merge A One into B Two" }));
    expect(identities.mergeIdentities).toHaveBeenCalledWith("a", "b");
  });

  it("warns about contradicting identifiers without refusing the merge", () => {
    const identities = unrelatedPair();
    open(unrelatedPapers, identities);

    tab(/People/);
    openPerson(/^A One/);
    fireEvent.click(screen.getByRole("button", { name: "Merge A One into another person" }));
    selectPerson(/^B Two/);

    const warning = screen.getByText(new RegExp(`A One is linked to papers stating ORCID ${ORCID_X}`));
    expect(warning).toHaveTextContent(ORCID_Y);
    expect(warning).toHaveTextContent(/Continuing is your decision/i);

    fireEvent.click(screen.getByRole("button", { name: "Merge A One into B Two" }));
    expect(identities.mergeIdentities).toHaveBeenCalledWith("a", "b");
  });

  it("writes nothing when the merge confirmation is cancelled", () => {
    const identities = unrelatedPair();
    open(unrelatedPapers, identities);

    tab(/People/);
    openPerson(/^A One/);
    fireEvent.click(screen.getByRole("button", { name: "Merge A One into another person" }));
    selectPerson(/^B Two/);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);

    expect(identities.mergeIdentities).not.toHaveBeenCalled();
  });

  it("never offers a person as a target for themselves", () => {
    const identities = unrelatedPair();
    open(unrelatedPapers, identities);

    tab(/People/);
    openPerson(/^A One/);
    fireEvent.click(screen.getByRole("button", { name: "Merge A One into another person" }));

    expect(screen.queryByRole("radio", { name: /^A One/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^B Two/ })).toBeInTheDocument();
  });

  it("offers no merge action when there is only one person", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "a", preferred_name: "A One" }],
        links: [link("a", "p1", 0, "A One")],
      }),
    });
    open([paper("p1", "P1", ["A One"])], identities);

    tab(/People/);
    openPerson(/^A One/);
    expect(screen.queryByRole("button", { name: /into another person/ })).not.toBeInTheDocument();
  });
});

describe("AuthorIdentityManager — undoing one merge out of several", () => {
  /** `A → B → C`: both A and B sit under root C. */
  function chain() {
    return stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "a", preferred_name: "A One" },
          { id: "b", preferred_name: "B Two" },
          { id: "c", preferred_name: "C Three" },
        ],
        links: [link("a", "p1", 0, "A One"), link("b", "p2", 0, "B Two")],
        merges: [
          { source_identity_id: "a", target_identity_id: "b" },
          { source_identity_id: "b", target_identity_id: "c" },
        ],
      }),
    });
  }

  const chainPapers = [paper("p1", "P1", ["A One"]), paper("p2", "P2", ["B Two"])];

  it("names each merge by its member and its direct target", () => {
    open(chainPapers, chain());
    tab(/People/);
    openPerson(/^C Three/);

    // Not two identical "Undo one merge" controls: A merged into B, B into C,
    // and undoing the wrong one silently regroups the library.
    expect(
      screen.getByRole("button", { name: "Undo merge of A One into B Two" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Undo merge of B Two into C Three" }),
    ).toBeInTheDocument();
  });

  it("reverses exactly the edge the user chose", () => {
    const identities = chain();
    open(chainPapers, identities);
    tab(/People/);
    openPerson(/^C Three/);

    fireEvent.click(screen.getByRole("button", { name: "Undo merge of A One into B Two" }));

    expect(identities.unmergeIdentity).toHaveBeenCalledTimes(1);
    expect(identities.unmergeIdentity).toHaveBeenCalledWith("a");
  });

  it("distinguishes merged members who share a name, without showing an id", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "one", preferred_name: "John Smith" },
          { id: "two", preferred_name: "John Smith" },
          { id: "root", preferred_name: "John Smith" },
        ],
        aliases: [{ id: "al", identity_id: "one", alias: "Jack Smith" }],
        links: [link("one", "p1", 0, "John Smith"), link("two", "p2", 0, "J Smith")],
        merges: [
          { source_identity_id: "one", target_identity_id: "root" },
          { source_identity_id: "two", target_identity_id: "root" },
        ],
      }),
    });

    open(
      [
        paper("p1", "P1", ["John Smith"], [personal("John Smith", ORCID_X)]),
        paper("p2", "P2", ["J Smith"], [personal("J Smith", ORCID_Y)]),
      ],
      identities,
    );
    tab(/People/);
    openPerson(/^John Smith/);

    const undoLabels = screen
      .getAllByRole("button", { name: /^Undo merge of John Smith/ })
      .map((button) => button.getAttribute("aria-label") ?? "");

    expect(undoLabels).toHaveLength(2);
    expect(new Set(undoLabels).size).toBe(2);
    expect(undoLabels.some((label) => label.includes("Jack Smith"))).toBe(true);
    expect(undoLabels.some((label) => label.includes(ORCID_X))).toBe(true);
    expect(undoLabels.some((label) => label.includes(ORCID_Y))).toBe(true);
    for (const label of undoLabels) {
      expect(label).not.toMatch(/\broot\b/);
    }
  });
});

describe("AuthorIdentityManager — identity evidence is user-wide", () => {
  /** Identity `sp` links to a paper the Analytics filter is not showing. */
  const HIDDEN_PAPER = paper("hidden", "Hidden paper", ["Stuart M Phillips"], [
    personal("Stuart M Phillips", ORCID_X),
  ]);
  const DATA = makeDataset({
    identities: [{ id: "sp", preferred_name: "Stuart M Phillips" }],
    links: [link("sp", "hidden", 0, "Stuart M Phillips")],
  });

  it("does not offer Delete for a person whose papers are outside the filter", () => {
    // The database counts rows. A UI gating on visible mentions would offer a
    // Delete the RPC then correctly refuses, which reads as a broken button.
    const identities = stubIdentities({ dataset: DATA, linkedPapers: [HIDDEN_PAPER] });
    open([paper("visible", "Visible paper", ["Someone Else"])], identities);
    tab(/People/);
    openPerson(/^Stuart M Phillips/);

    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
    expect(screen.getByText(/Linked mentions \(1\)/)).toBeInTheDocument();
  });

  it("keeps the person findable by a spelling only the hidden paper carries", () => {
    const identities = stubIdentities({ dataset: DATA, linkedPapers: [HIDDEN_PAPER] });
    open([paper("visible", "Visible paper", ["Jane Roe"])], identities);

    openPicker("Jane Roe");
    fireEvent.change(screen.getByLabelText("Search people to link Jane Roe to"), {
      target: { value: "Stuart M Phillips" },
    });

    expect(screen.getByRole("radio", { name: /^Stuart M Phillips/ })).toBeInTheDocument();
  });

  it("offers the ORCID candidate that the out-of-view evidence justifies", () => {
    const identities = stubIdentities({ dataset: DATA, linkedPapers: [HIDDEN_PAPER] });
    open(
      [paper("visible", "Visible paper", ["S M Phillips"], [personal("S M Phillips", ORCID_X)])],
      identities,
    );

    const suggestion = screen.getByRole("button", { name: /^Link to Stuart M Phillips/ });
    expect(suggestion).toHaveTextContent("Same ORCID");
  });
});

describe("AuthorIdentityManager — stale links are reported, not obeyed", () => {
  /** A link whose snapshot no longer matches the author text at its position. */
  const STALE = makeDataset({
    identities: [{ id: "sp", preferred_name: "Stuart M Phillips" }],
    links: [link("sp", "p1", 0, "Stuart M Phillips")],
  });

  it("says so plainly and re-offers the mention as unresolved", () => {
    // Unreachable through the application — a trigger clears every link on a
    // paper the moment its authors change — so this is what surviving that
    // guarantee failing looks like.
    open([paper("p1", "P1", ["Jane Roe"])], stubIdentities({ dataset: STALE }));

    expect(screen.getByText(/1 saved link no longer matches/i)).toBeInTheDocument();
    expect(screen.getByText("Jane Roe")).toBeInTheDocument();
    // The wrong author is not resolved to the person.
    tab(/People/);
    openPerson(/^Stuart M Phillips/);
    expect(screen.getByText(/Nothing is linked to this person/i)).toBeInTheDocument();
  });

  it("replaces the surviving row rather than colliding with it", () => {
    // The unique (paper_id, author_index) constraint would otherwise reject the
    // user's decision for a reason they can neither see nor fix.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "sp", preferred_name: "Stuart M Phillips" },
          { id: "roe", preferred_name: "Jane Roe" },
        ],
        links: [link("sp", "p1", 0, "Stuart M Phillips"), link("roe", "p2", 0, "Jane Roe")],
      }),
    });

    open([paper("p1", "P1", ["Jane Roe"]), paper("p2", "P2", ["Jane Roe"])], identities);

    fireEvent.click(screen.getAllByRole("button", { name: /^Link to Jane Roe/ })[0]);

    expect(identities.linkMention).toHaveBeenCalledWith(
      expect.objectContaining({ paperId: "p1", replaceExisting: true }),
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * A failed read is a failed read
 *
 * `dataset === null` has two meanings that must never be rendered alike: the
 * 001C subsystem is not installed here, or the user's decisions could not be
 * read. The first is benign and warrants no error language; the second, dressed
 * up as the first, tells a user with saved people that they have none.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — real read failures", () => {
  function failed(overrides: Partial<IdentitiesApi> = {}) {
    return stubIdentities({
      dataset: null,
      readState: "failed",
      canMutate: false,
      isUnavailable: false,
      error: new Error("permission denied for table author_identities"),
      ...overrides,
    });
  }

  it("says the identities could not be loaded, and offers a retry", () => {
    const identities = failed();
    open([paper("p1", "P1", ["Stuart M Phillips"])], identities);

    expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(identities.retry).toHaveBeenCalledTimes(1);
  });

  it("never presents a failure as the not-installed-here case", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], failed());

    expect(
      screen.queryByText(/not available in this environment yet/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Everything\s+else on this page works normally/i))
      .not.toBeInTheDocument();
  });

  it("offers no identity controls at all while the graph is unknown", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], failed());

    // No tabs means no unresolved list claiming the user has decided nothing.
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create a new person/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Link to/ })).not.toBeInTheDocument();
  });

  it("shows no raw database text to the user", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], failed());

    const rendered = document.body.textContent ?? "";
    expect(rendered).not.toMatch(/permission denied/i);
    expect(rendered).not.toMatch(/42501|PGRST|relation|pg_/);
  });
});

describe("AuthorIdentityManager — a stale graph is shown but not edited", () => {
  function stale() {
    return stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
      readState: "stale",
      canMutate: false,
      error: new Error("Failed to fetch"),
    });
  }

  it("keeps the last known-good people on screen rather than discarding them", () => {
    open([paper("p1", "P1", ["Stuart M Phillips"])], stale());
    tab(/People/);
    // A stale graph is still browsable: reading is not a decision.
    openPerson(/^Stuart M Phillips/);

    expect(screen.getByLabelText("Name for Stuart M Phillips")).toBeInTheDocument();
  });

  it("says plainly that it is last-known and offers a retry", () => {
    const identities = stale();
    open([paper("p1", "P1", ["Stuart M Phillips"])], identities);

    expect(screen.getByText(/last author identities that loaded successfully/i))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(identities.retry).toHaveBeenCalledTimes(1);
  });

  it("disables every decision, because editing could displace a newer one", () => {
    const identities = stale();
    open(
      [paper("p1", "P1", ["Stuart M Phillips"]), paper("p2", "P2", ["Jane Roe"])],
      identities,
    );

    expect(screen.getByRole("button", { name: /Create a new person/ })).toBeDisabled();

    tab(/People/);
    openPerson(/^Stuart M Phillips/);
    expect(screen.getByRole("button", { name: /^Unlink$/ })).toBeDisabled();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * Two people called John Smith
 *
 * An exact shared name is itself duplicate evidence, so the Duplicates tab is
 * precisely where two legitimately same-named people meet. "Merge into John
 * Smith" twice over asks the user to pick blind between the two records they
 * are deciding the fate of.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — same-name duplicate actions", () => {
  /** Two `John Smith` identities, told apart only by their own evidence. */
  function sameNamePair() {
    return stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "smith-a", preferred_name: "John Smith" },
          { id: "smith-b", preferred_name: "John Smith" },
        ],
        aliases: [{ id: "al", identity_id: "smith-a", alias: "Jack Smith" }],
        links: [link("smith-a", "p1", 0, "John Smith"), link("smith-b", "p2", 0, "John Smith")],
      }),
    });
  }

  const sameNamePapers = [
    paper("p1", "First paper", ["John Smith"], [personal("John Smith", ORCID_X)]),
    paper("p2", "Second paper", ["John Smith"], [personal("John Smith", ORCID_X)]),
  ];

  it("gives both merge directions distinct accessible names", () => {
    open(sameNamePapers, sameNamePair());
    tab(/Duplicates/);

    const merges = screen
      .getAllByRole("button", { name: /^Merge / })
      .map((button) => button.getAttribute("aria-label") ?? "");

    expect(merges).toHaveLength(2);
    expect(new Set(merges).size).toBe(2);
    // Each names BOTH ends, so direction is never inferred from DOM order.
    for (const label of merges) {
      expect(label).toMatch(/ into /);
      expect(label).not.toMatch(/smith-a|smith-b/);
    }
  });

  it("distinguishes the two sides visually with their own evidence", () => {
    open(sameNamePapers, sameNamePair());
    tab(/Duplicates/);

    const visible = screen
      .getAllByRole("button", { name: /^Merge / })
      .map((button) => button.textContent ?? "");

    expect(new Set(visible).size).toBe(2);
    expect(visible.some((text) => text.includes("Jack Smith"))).toBe(true);
  });

  it("sends the right source and target for each direction", () => {
    const identities = sameNamePair();
    open(sameNamePapers, identities);
    tab(/Duplicates/);

    const [first, second] = screen.getAllByRole("button", { name: /^Merge / });
    const firstLabel = first.getAttribute("aria-label") ?? "";

    fireEvent.click(first);
    // The label states the direction; the call must match it. Which of the two
    // is rendered first is not something this test should depend on.
    const expected = firstLabel.includes("Jack Smith") && firstLabel.indexOf("Jack Smith") < firstLabel.indexOf(" into ")
      ? ["smith-a", "smith-b"]
      : ["smith-b", "smith-a"];
    expect(identities.mergeIdentities).toHaveBeenCalledWith(expected[0], expected[1]);

    fireEvent.click(second);
    expect(identities.mergeIdentities).toHaveBeenCalledWith(expected[1], expected[0]);
  });

  it("falls back to creation order when two people are otherwise identical", () => {
    // Same name, no ORCIDs, no aliases, nothing linked — a real state, reached
    // by creating two people and then unlinking both. Their shared name is still
    // duplicate evidence, so they are still offered as a pair; creation order is
    // the only true thing left that separates them, and it beats a UUID.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "twin-a", preferred_name: "John Smith" },
          { id: "twin-b", preferred_name: "John Smith" },
        ],
      }),
    });

    open([paper("p1", "First paper", ["Someone Else"])], identities);
    tab(/Duplicates/);

    const merges = screen
      .getAllByRole("button", { name: /^Merge / })
      .map((button) => button.getAttribute("aria-label") ?? "");

    expect(new Set(merges).size).toBe(2);
    expect(merges.some((label) => label.includes("created 1st"))).toBe(true);
    expect(merges.some((label) => label.includes("created 2nd"))).toBe(true);
    for (const label of merges) expect(label).not.toMatch(/twin-a|twin-b/);
  });

  it("keeps ordinary different-name duplicates concise", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "aaa", preferred_name: "Stuart M Phillips" },
          { id: "bbb", preferred_name: "Stu Phillips" },
        ],
        links: [link("aaa", "p1", 0, "Stuart M Phillips"), link("bbb", "p2", 0, "Stu Phillips")],
      }),
    });

    open(
      [
        paper("p1", "P1", ["Stuart M Phillips"], [personal("Stuart M Phillips", ORCID_X)]),
        paper("p2", "P2", ["Stu Phillips"], [personal("Stu Phillips", ORCID_X)]),
      ],
      identities,
    );
    tab(/Duplicates/);

    // The names already distinguish them, so the button text stays short.
    expect(screen.getByRole("button", { name: "Merge Stuart M Phillips into Stu Phillips" }))
      .toHaveTextContent("Merge into Stu Phillips");
  });

  it("distinguishes identical people in the manual chooser too", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "twin-a", preferred_name: "John Smith" },
          { id: "twin-b", preferred_name: "John Smith" },
        ],
      }),
    });

    open([paper("p3", "Third paper", ["Jane Roe"])], identities);

    openPicker("Jane Roe");
    const choices = screen
      .getAllByRole("radio", { name: /^John Smith/ })
      .map((radio) => radio.closest("label")?.textContent ?? "");

    expect(choices).toHaveLength(2);
    expect(new Set(choices).size).toBe(2);
    for (const label of choices) expect(label).not.toMatch(/twin-a|twin-b/);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * Repairing a stale saved link
 *
 * The database makes these unreachable — a trigger clears a paper's links the
 * moment its authors change. This is about what a user can DO if one survives
 * anyway, because the previous behaviour offered actions that could only fail.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — stale saved links can be repaired", () => {
  it("lets Create a new person repair a stale row, not just Link", () => {
    // Previously this button was offered and could only ever collide with the
    // unique (paper_id, author_index) constraint: the UI said "unresolved" and
    // every action it gave the user was impossible.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "old", preferred_name: "Old Person" }],
        links: [link("old", "p1", 0, "Author As Written Before")],
      }),
    });

    open([paper("p1", "P1", ["Current Author"])], identities);

    expect(screen.getByText(/no longer match/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create a new person/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Create person$/ }));

    expect(identities.createIdentityFromMention).toHaveBeenCalledWith(
      expect.objectContaining({
        paperId: "p1",
        authorIndex: 0,
        expectedAuthor: "Current Author",
        replaceStaleExisting: true,
      }),
    );
  });

  it("offers an explicit removal for a row whose author position is gone", () => {
    // Nothing can render a mention for it, so no ordinary action reaches it —
    // and its surviving row keeps the person non-empty and undeletable.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "old", preferred_name: "Old Person" }],
        links: [link("old", "p1", 7, "Author At A Gone Position")],
      }),
      linkedPapers: [paper("p1", "Owned paper", ["Only Author"])],
    });

    open([paper("p1", "Owned paper", ["Only Author"])], identities);

    const remove = screen.getByRole("button", {
      name: "Remove stale saved link for Author At A Gone Position on Owned paper",
    });
    // The row is described in terms the user can recognise before acting.
    expect(screen.getByText(/Author At A Gone Position/)).toBeInTheDocument();
    expect(screen.getByText(/that author position no longer exists/i)).toBeInTheDocument();

    fireEvent.click(remove);
    expect(identities.unlinkMention).toHaveBeenCalledWith("p1", 7);
  });

  it("removes nothing until the user asks", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "old", preferred_name: "Old Person" }],
        links: [link("old", "p1", 7, "Author At A Gone Position")],
      }),
      linkedPapers: [paper("p1", "Owned paper", ["Only Author"])],
    });

    open([paper("p1", "Owned paper", ["Only Author"])], identities);

    // Detection is read-only. A background effect that quietly deleted rows the
    // frontend disliked would be Paperlume editing identity history on a hunch.
    expect(identities.unlinkMention).not.toHaveBeenCalled();
    expect(identities.createIdentityFromMention).not.toHaveBeenCalled();
    expect(identities.linkMention).not.toHaveBeenCalled();
  });

  it("says nothing about stale links when every link is valid", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "phillips", preferred_name: "Stuart M Phillips" }],
        links: [link("phillips", "p1", 0, "Stuart M Phillips")],
      }),
    });

    open([paper("p1", "P1", ["Stuart M Phillips"])], identities);

    expect(screen.queryByText(/no longer match/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Remove stale saved link/ }),
    ).not.toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * A People list that stays a list
 *
 * AUTHOR-IDENTITY-PEOPLE-LIST-COMPACTION-001. The owner opened People on a real
 * library and found a single prolific author taller than the dialog: every
 * person's mentions, aliases, alias editor and merge control were rendered at
 * once, so the tab could not be scanned, compared or searched.
 *
 * These tests are about the two things that fixes it and the many things that
 * must survive it. Compaction is not a rendering trick — a collapsed person's
 * management body is genuinely absent from the document, and an expanded one
 * shows five linked mentions rather than fifty — and no identity semantics
 * change: every action that existed still exists, still names both sides, and
 * still asks the server for exactly one thing.
 * ═══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — the People list is compact by default", () => {
  const TITLES = [
    "Resistance training frequency and hypertrophy",
    "Weekly set volume and muscle mass",
    "Strategies for optimizing hypertrophy",
    "Volume enhances hypertrophy but not strength",
    "Protein distribution in a single meal",
    "Mechanisms of muscle hypertrophy",
    "Longer inter-set rest periods",
    "Training frequency in well-trained men",
    "Low- versus high-load resistance training",
    "Repetition duration and hypertrophy",
    "Loading recommendations for strength",
    "Regional muscle activation",
  ];

  /** One person's papers and links, in the data layer's own order. */
  function personLinks(identityId: string, spelling: string, count: number) {
    const papers: AuthorIdentityPaper[] = [];
    const links: ReturnType<typeof link>[] = [];
    for (let index = 0; index < count; index += 1) {
      const paperId = `${identityId}-${index}`;
      papers.push(paper(paperId, TITLES[index % TITLES.length], [spelling]));
      links.push(link(identityId, paperId, 0, spelling));
    }
    return { papers, links };
  }

  const brad = personLinks("brad", "Brad J Schoenfeld", 12);
  const eric = personLinks("eric", "Eric T. Trexler", 8);
  const louise = personLinks("louise", "Louise M Burke", 2);

  const PAPERS = [...brad.papers, ...eric.papers, ...louise.papers];

  function library(overrides: Partial<AuthorIdentityDataset> = {}) {
    return makeDataset({
      identities: [
        { id: "brad", preferred_name: "Brad J Schoenfeld" },
        { id: "eric", preferred_name: "Eric T. Trexler" },
        { id: "louise", preferred_name: "Louise M Burke" },
      ],
      aliases: [
        { id: "al1", identity_id: "brad", alias: "Schoenfeld BJ" },
        { id: "al2", identity_id: "brad", alias: "Schoenfeld, Brad Jon" },
      ],
      links: [...brad.links, ...eric.links, ...louise.links],
      ...overrides,
    });
  }

  /** Every person's disclosure header, in list order. */
  const headers = () =>
    screen.getAllByRole("button", { name: /linked mentions?/ }) as HTMLButtonElement[];

  const header = (name: RegExp) =>
    screen.getByRole("button", { name }) as HTMLButtonElement;

  /** The linked-mention management rows currently in the document. */
  const mentionRows = () => screen.queryAllByRole("button", { name: /^Unlink$/ });

  function openPeople(identities: IdentitiesApi, papers: AuthorIdentityPaper[] = PAPERS) {
    const view = open(papers, identities);
    tab(/People/);
    return view;
  }

  /**
   * Replace the graph the way a successful mutation does.
   *
   * Every write here is server-driven: the component holds no optimistic copy,
   * so what a user sees after a rename or an unlink is whatever the next read
   * returns. These tests reproduce that rather than assuming it.
   */
  function refetch(
    view: ReturnType<typeof open>,
    papers: AuthorIdentityPaper[],
    identities: IdentitiesApi,
  ) {
    view.rerender(
      <AuthorIdentityManager
        papers={papers}
        identities={identities}
        open
        onOpenChange={vi.fn()}
      />,
    );
  }

  it("opens with every person collapsed and no management detail rendered", () => {
    openPeople(stubIdentities({ dataset: library() }));

    expect(headers()).toHaveLength(3);
    for (const row of headers()) {
      expect(row).toHaveAttribute("aria-expanded", "false");
    }

    // Not hidden — absent. Twenty-two mention rows, two alias editors and three
    // merge controls are what this list is not carrying.
    expect(mentionRows()).toHaveLength(0);
    expect(screen.queryByLabelText(/^Name for /)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Add another name")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /into another person/ })).not.toBeInTheDocument();
  });

  it("says who each person is and how much is attached to them", () => {
    openPeople(stubIdentities({ dataset: library() }));

    // The whole row is the control, so the counts are its accessible name too:
    // a screen-reader user hears the person and the size of them, then collapsed
    // or expanded from `aria-expanded` rather than from a word we wrote.
    expect(header(/^Brad J Schoenfeld/)).toHaveAccessibleName(
      /12 linked mentions · 2 aliases/,
    );
    expect(header(/^Eric T. Trexler/)).toHaveAccessibleName(/8 linked mentions/);
    expect(header(/^Louise M Burke/)).toHaveAccessibleName(/2 linked mentions/);
  });

  it("counts one mention and one alias in the singular", () => {
    openPeople(
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "solo", preferred_name: "Solo Author" }],
          aliases: [{ id: "a", identity_id: "solo", alias: "Author S" }],
          links: [link("solo", "s1", 0, "Solo Author")],
        }),
      }),
      [paper("s1", "One paper", ["Solo Author"])],
    );

    expect(header(/^Solo Author/)).toHaveAccessibleName(/1 linked mention · 1 alias/);
  });

  it("keeps a person with nothing linked to them in the list, stated plainly", () => {
    openPeople(
      stubIdentities({
        dataset: library({
          identities: [
            { id: "brad", preferred_name: "Brad J Schoenfeld" },
            { id: "eric", preferred_name: "Eric T. Trexler" },
            { id: "louise", preferred_name: "Louise M Burke" },
            { id: "nobody", preferred_name: "Nobody Yet" },
          ],
        }),
      }),
    );

    expect(header(/^Nobody Yet/)).toHaveAccessibleName(/0 linked mentions/);
  });

  it("opens a person from anywhere on their row, and only one at a time", () => {
    openPeople(stubIdentities({ dataset: library() }));

    fireEvent.click(header(/^Brad J Schoenfeld/));
    expect(header(/^Brad J Schoenfeld/)).toHaveAttribute("aria-expanded", "true");
    expect(header(/^Eric T. Trexler/)).toHaveAttribute("aria-expanded", "false");
    expect(header(/^Louise M Burke/)).toHaveAttribute("aria-expanded", "false");

    // Opening the second closes the first. Two open people is how the list
    // became a wall in the first place.
    fireEvent.click(header(/^Eric T. Trexler/));
    expect(header(/^Brad J Schoenfeld/)).toHaveAttribute("aria-expanded", "false");
    expect(header(/^Eric T. Trexler/)).toHaveAttribute("aria-expanded", "true");

    // And pressing the open one closes it, leaving the list fully compact.
    fireEvent.click(header(/^Eric T. Trexler/));
    for (const row of headers()) {
      expect(row).toHaveAttribute("aria-expanded", "false");
    }
    expect(mentionRows()).toHaveLength(0);
  });

  it("points at the panel it controls only while that panel exists", () => {
    openPeople(stubIdentities({ dataset: library() }));

    expect(header(/^Brad J Schoenfeld/)).not.toHaveAttribute("aria-controls");

    fireEvent.click(header(/^Brad J Schoenfeld/));
    const panelId = header(/^Brad J Schoenfeld/).getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId as string)).toBeInTheDocument();
  });

  it("hides the chevron from assistive technology, which already has the state", () => {
    openPeople(stubIdentities({ dataset: library() }));

    const chevron = header(/^Brad J Schoenfeld/).querySelector("svg");
    expect(chevron).not.toBeNull();
    expect(chevron).toHaveAttribute("aria-hidden", "true");
    // Visual only, and it turns when the row does.
    expect(chevron?.getAttribute("class")).not.toMatch(/rotate-90/);

    fireEvent.click(header(/^Brad J Schoenfeld/));
    expect(
      header(/^Brad J Schoenfeld/).querySelector("svg")?.getAttribute("class"),
    ).toMatch(/rotate-90/);
  });

  it("gives a person exactly one tab stop when they are closed", () => {
    openPeople(stubIdentities({ dataset: library() }));

    const focusable = screen
      .getByRole("tabpanel")
      .querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])');
    // The search field and one header per person. The chevron is not a second
    // stop, and nothing inside a closed person can be tabbed to.
    expect(focusable).toHaveLength(4);
  });

  it("still offers everything a person could be managed with, once opened", () => {
    const identities = stubIdentities({ dataset: library() });
    openPeople(identities);
    fireEvent.click(header(/^Brad J Schoenfeld/));

    expect(screen.getByLabelText("Name for Brad J Schoenfeld")).toBeInTheDocument();
    expect(screen.getByText(/Linked mentions \(12\)/)).toBeInTheDocument();
    expect(screen.getByText(/Also known as \(2\)/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove alias Schoenfeld BJ" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Add another name for Brad J Schoenfeld")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Merge Brad J Schoenfeld into another person" }),
    ).toBeInTheDocument();
    // Reading a person is not deciding anything about them.
    expect(identities.renameIdentity).not.toHaveBeenCalled();
    expect(identities.linkMention).not.toHaveBeenCalled();
    expect(identities.unlinkMention).not.toHaveBeenCalled();
  });

  it("shows the first five linked mentions and offers the rest", () => {
    openPeople(stubIdentities({ dataset: library() }));
    fireEvent.click(header(/^Brad J Schoenfeld/));

    // The count is the truth; five is what is rendered.
    expect(screen.getByText(/Linked mentions \(12\)/)).toBeInTheDocument();
    expect(mentionRows()).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Show all 12 linked mentions" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all 12 linked mentions" }));
    expect(mentionRows()).toHaveLength(12);

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(mentionRows()).toHaveLength(5);
  });

  it("takes the first five in the data layer's order, unranked", () => {
    openPeople(stubIdentities({ dataset: library() }));
    fireEvent.click(header(/^Brad J Schoenfeld/));

    const shown = screen
      .getAllByText(/Resistance training frequency|Weekly set volume|Strategies for|Volume enhances|Protein distribution|Mechanisms of muscle/)
      .map((node) => node.textContent);
    // Links are read `created_at, id` ascending, so "the first five" means the
    // five decisions the user made first — not the five this component judged
    // most interesting.
    expect(shown).toHaveLength(5);
    expect(shown[0]).toContain(TITLES[0]);
    expect(shown[4]).toContain(TITLES[4]);
    expect(screen.queryByText(new RegExp(TITLES[5]))).not.toBeInTheDocument();
  });

  it("offers no expansion control for a person who fits", () => {
    openPeople(stubIdentities({ dataset: library() }));
    fireEvent.click(header(/^Louise M Burke/));

    expect(mentionRows()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Show (all|fewer)/ })).not.toBeInTheDocument();
  });

  it("forgets the expanded mention list when the person is closed", () => {
    openPeople(stubIdentities({ dataset: library() }));

    fireEvent.click(header(/^Brad J Schoenfeld/));
    fireEvent.click(screen.getByRole("button", { name: "Show all 12 linked mentions" }));
    expect(mentionRows()).toHaveLength(12);

    fireEvent.click(header(/^Brad J Schoenfeld/));
    fireEvent.click(header(/^Brad J Schoenfeld/));
    // Reopening returns to the compact view. A row that reopens fifty rows tall
    // because of something the user did earlier is a list that surprises them.
    expect(mentionRows()).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Show all 12 linked mentions" }),
    ).toBeInTheDocument();
  });

  it("keeps a long name in the row rather than on one unwrappable line", () => {
    // The row is the disclosure control, so anything that makes the row refuse
    // to wrap takes the control itself out of reach: a nowrap line inside a
    // Radix scroll viewport is not clipped by it but widens it, on an axis with
    // no scrollbar. Measured for real in the E2E spec; guarded here so the class
    // cannot come back by accident.
    const LONG = "Maria-Jose van der Berg-Nakamura Rodriguez de la Fuente III";
    openPeople(
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "long", preferred_name: LONG }],
          links: [link("long", "l1", 0, LONG)],
        }),
      }),
      [paper("l1", "One paper", [LONG])],
    );

    const row = header(new RegExp(`^${LONG}`));
    expect(row).toHaveTextContent(LONG);
    for (const node of row.querySelectorAll("*")) {
      expect(node.className.toString()).not.toMatch(/\btruncate\b|\bwhitespace-nowrap\b/);
    }
    // ...and the text column may still shrink below its content, which is the
    // other half of not widening the row.
    expect(row.querySelector("span.min-w-0.flex-1")).not.toBeNull();
  });

  it("keeps the People scroll viewport's content at the viewport's width", () => {
    openPeople(stubIdentities({ dataset: library() }));

    // The PR #233 protection, still applied to this list. Without it Radix's
    // `display: table` wrapper takes its width from its content instead of from
    // the viewport, and the rows go with it.
    const scrollArea = screen
      .getByRole("tabpanel")
      .querySelector("[data-radix-scroll-area-viewport]")?.parentElement;
    expect(scrollArea?.className).toMatch(
      /\[&_\[data-radix-scroll-area-viewport\]>div\]:!block/,
    );
  });

  it("forgets it when a different person is opened too", () => {
    openPeople(stubIdentities({ dataset: library() }));

    fireEvent.click(header(/^Brad J Schoenfeld/));
    fireEvent.click(screen.getByRole("button", { name: "Show all 12 linked mentions" }));
    fireEvent.click(header(/^Eric T. Trexler/));
    fireEvent.click(header(/^Brad J Schoenfeld/));

    expect(mentionRows()).toHaveLength(5);
  });
});

describe("AuthorIdentityManager — searching People", () => {
  const PAPERS = [
    paper("p1", "P1", ["Brad J Schoenfeld"], [personal("Brad J Schoenfeld", ORCID_X)]),
    paper("p2", "P2", ["Eric T. Trexler"]),
  ];

  const DATA = makeDataset({
    identities: [
      { id: "brad", preferred_name: "Brad J Schoenfeld" },
      { id: "eric", preferred_name: "Eric T. Trexler" },
    ],
    aliases: [{ id: "al", identity_id: "brad", alias: "Schoenfeld BJ" }],
    links: [link("brad", "p1", 0, "Brad J Schoenfeld"), link("eric", "p2", 0, "Eric T. Trexler")],
  });

  const header = (name: RegExp) => screen.getByRole("button", { name });
  const search = (value: string) =>
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value } });

  function openPeople() {
    open(PAPERS, stubIdentities({ dataset: DATA }));
    tab(/People/);
  }

  it("keeps the open person open while they still match", () => {
    openPeople();
    fireEvent.click(header(/^Brad J Schoenfeld/));

    search("Brad");

    expect(header(/^Brad J Schoenfeld/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: /^Eric T. Trexler/ })).not.toBeInTheDocument();
  });

  it("closes the open person when the search filters them out", () => {
    openPeople();
    fireEvent.click(header(/^Brad J Schoenfeld/));

    search("Eric");

    // Nothing is left open off-screen: an expanded panel belonging to a person
    // who is not in the list is state the user cannot see or act on.
    expect(screen.queryByLabelText("Name for Brad J Schoenfeld")).not.toBeInTheDocument();
    expect(header(/^Eric T. Trexler/)).toHaveAttribute("aria-expanded", "false");
  });

  it("does not spring the person back open when the search is cleared", () => {
    openPeople();
    fireEvent.click(header(/^Brad J Schoenfeld/));
    search("Eric");
    search("");

    expect(header(/^Brad J Schoenfeld/)).toHaveAttribute("aria-expanded", "false");
    expect(header(/^Eric T. Trexler/)).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Unlink$/ })).not.toBeInTheDocument();
  });

  it("finds a person by a name they are also known as", () => {
    openPeople();
    search("Schoenfeld BJ");

    expect(header(/^Brad J Schoenfeld/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Eric T. Trexler/ })).not.toBeInTheDocument();
  });

  it("finds a person by an exact ORCID and by nothing looser", () => {
    openPeople();
    search(ORCID_X);
    expect(header(/^Brad J Schoenfeld/)).toBeInTheDocument();

    // Approved 001C matching, unextended: no fuzzy match, no initials
    // expansion, no partial iD.
    search("0000-0002");
    expect(screen.queryByRole("button", { name: /^Brad J Schoenfeld/ })).not.toBeInTheDocument();
  });

  it("says nothing matched rather than showing an empty list", () => {
    openPeople();
    search("zzzz");

    expect(screen.getByText("No people match that search.")).toBeInTheDocument();
  });
});

describe("AuthorIdentityManager — the open person survives their own edits", () => {
  const PAPERS = [
    paper("p1", "P1", ["Ada Lovelace"]),
    paper("p2", "P2", ["Ada Lovelace"]),
    paper("p3", "P3", ["Ada Lovelace"]),
    paper("p4", "P4", ["Ada Lovelace"]),
    paper("p5", "P5", ["Ada Lovelace"]),
    paper("p6", "P6", ["Ada Lovelace"]),
    paper("p7", "P7", ["Grace Hopper"]),
  ];

  const LINKS = [1, 2, 3, 4, 5, 6].map((n) => link("ada", `p${n}`, 0, "Ada Lovelace"));

  function base(overrides: Partial<AuthorIdentityDataset> = {}) {
    return makeDataset({
      identities: [
        { id: "ada", preferred_name: "Ada Lovelace" },
        { id: "grace", preferred_name: "Grace Hopper" },
      ],
      aliases: [
        { id: "a1", identity_id: "ada", alias: "A Lovelace" },
        { id: "a2", identity_id: "ada", alias: "Lovelace, Ada" },
      ],
      links: [...LINKS, link("grace", "p7", 0, "Grace Hopper")],
      ...overrides,
    });
  }

  const header = (name: RegExp) => screen.getByRole("button", { name });
  const mentionRows = () => screen.queryAllByRole("button", { name: /^Unlink$/ });

  function refetch(view: ReturnType<typeof open>, identities: IdentitiesApi) {
    view.rerender(
      <AuthorIdentityManager
        papers={PAPERS}
        identities={identities}
        open
        onOpenChange={vi.fn()}
      />,
    );
  }

  it("keeps them open across a rename, and renames the row with them", () => {
    const view = open(PAPERS, stubIdentities({ dataset: base() }));
    tab(/People/);
    fireEvent.click(header(/^Ada Lovelace/));

    const field = screen.getByLabelText("Name for Ada Lovelace");
    fireEvent.change(field, { target: { value: "Ada King" } });
    fireEvent.blur(field);

    refetch(
      view,
      stubIdentities({
        dataset: base({
          identities: [
            { id: "ada", preferred_name: "Ada King" },
            { id: "grace", preferred_name: "Grace Hopper" },
          ],
        }),
      }),
    );

    // Keyed by identity, not by label: a person who changes their name is the
    // same person, and their row must not shut because of it.
    expect(header(/^Ada King/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: /^Ada Lovelace/ })).not.toBeInTheDocument();
  });

  it("keeps them open across an alias change, and recounts the row", () => {
    const view = open(PAPERS, stubIdentities({ dataset: base() }));
    tab(/People/);
    fireEvent.click(header(/^Ada Lovelace/));
    expect(header(/^Ada Lovelace/)).toHaveAccessibleName(/2 aliases/);

    refetch(
      view,
      stubIdentities({
        dataset: base({
          aliases: [
            { id: "a1", identity_id: "ada", alias: "A Lovelace" },
            { id: "a2", identity_id: "ada", alias: "Lovelace, Ada" },
            { id: "a3", identity_id: "ada", alias: "Countess of Lovelace" },
          ],
        }),
      }),
    );

    expect(header(/^Ada Lovelace/)).toHaveAccessibleName(/3 aliases/);
    expect(header(/^Ada Lovelace/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Also known as \(3\)/)).toBeInTheDocument();
  });

  it("drops the expansion offer when unlinking takes the list back under five", () => {
    const view = open(PAPERS, stubIdentities({ dataset: base() }));
    tab(/People/);
    fireEvent.click(header(/^Ada Lovelace/));

    expect(mentionRows()).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Show all 6 linked mentions" }),
    ).toBeInTheDocument();

    refetch(
      view,
      stubIdentities({
        dataset: base({
          links: [...LINKS.slice(0, 5), link("grace", "p7", 0, "Grace Hopper")],
        }),
      }),
    );

    // Derived from what is there now, so nothing offers rows that are gone.
    expect(header(/^Ada Lovelace/)).toHaveAccessibleName(/5 linked mentions/);
    expect(mentionRows()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^Show (all|fewer)/ })).not.toBeInTheDocument();
    expect(header(/^Ada Lovelace/)).toHaveAttribute("aria-expanded", "true");
  });

  it("closes a person who stops being their own root after a merge", () => {
    const view = open(PAPERS, stubIdentities({ dataset: base() }));
    tab(/People/);
    fireEvent.click(header(/^Ada Lovelace/));
    expect(screen.getByLabelText("Name for Ada Lovelace")).toBeInTheDocument();

    refetch(
      view,
      stubIdentities({
        dataset: base({
          merges: [{ source_identity_id: "ada", target_identity_id: "grace" }],
        }),
      }),
    );

    // Ada is now part of Grace. There is no Ada row to be open, and Grace is
    // not opened on the user's behalf.
    expect(screen.queryByRole("button", { name: /^Ada Lovelace/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Name for Ada Lovelace")).not.toBeInTheDocument();
    expect(header(/^Grace Hopper/)).toHaveAttribute("aria-expanded", "false");
  });

  it("removes a deleted person's row and its open state", async () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [
          { id: "empty", preferred_name: "Aaa Nobody" },
          { id: "grace", preferred_name: "Grace Hopper" },
        ],
        links: [link("grace", "p7", 0, "Grace Hopper")],
      }),
    });
    const view = open(PAPERS, identities);
    tab(/People/);
    fireEvent.click(header(/^Aaa Nobody/));

    fireEvent.click(screen.getByRole("button", { name: "Delete Aaa Nobody" }));
    expect(identities.deleteIdentity).toHaveBeenCalledWith("empty");

    refetch(
      view,
      stubIdentities({
        dataset: makeDataset({
          identities: [{ id: "grace", preferred_name: "Grace Hopper" }],
          links: [link("grace", "p7", 0, "Grace Hopper")],
        }),
      }),
    );

    expect(screen.queryByRole("button", { name: /^Aaa Nobody/ })).not.toBeInTheDocument();
    expect(header(/^Grace Hopper/)).toHaveAttribute("aria-expanded", "false");
  });
});

describe("AuthorIdentityManager — two people called John Smith in the People list", () => {
  const header = (name: RegExp) => screen.getByRole("button", { name });

  function accessibleNames() {
    return screen
      .getAllByRole("button", { name: /^John Smith/ })
      .map((button) => button.textContent ?? "");
  }

  it("tells apart two same-name people by their own evidence", () => {
    open(
      [
        paper("p1", "P1", ["John Smith"], [personal("John Smith", ORCID_X)]),
        paper("p2", "P2", ["J Smith"]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [
            { id: "one", preferred_name: "John Smith" },
            { id: "two", preferred_name: "John Smith" },
          ],
          aliases: [{ id: "al", identity_id: "two", alias: "Jack Smith" }],
          links: [link("one", "p1", 0, "John Smith"), link("two", "p2", 0, "J Smith")],
        }),
      }),
    );
    tab(/People/);

    const names = accessibleNames();
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names.some((name) => name.includes(ORCID_X))).toBe(true);
    expect(names.some((name) => name.includes("Jack Smith"))).toBe(true);
    // A UUID is unique and tells a human nothing.
    for (const name of names) {
      expect(name).not.toMatch(/\b(one|two)\b/);
    }
  });

  it("falls back to creation order when even the evidence is identical", () => {
    open(
      [paper("p1", "P1", ["Someone Else"])],
      stubIdentities({
        dataset: makeDataset({
          identities: [
            { id: "first", preferred_name: "John Smith" },
            { id: "second", preferred_name: "John Smith" },
          ],
        }),
      }),
    );
    tab(/People/);

    const names = accessibleNames();
    expect(new Set(names).size).toBe(2);
    expect(names.some((name) => name.includes("created 1st"))).toBe(true);
    expect(names.some((name) => name.includes("created 2nd"))).toBe(true);
  });

  it("keeps the cue short — no paper titles in a row meant to be scanned", () => {
    const LONG = "A very long paper title that would swamp a compact list row entirely";
    open(
      [
        paper("p1", LONG, ["John Smith"], [personal("John Smith", ORCID_X)]),
        paper("p2", LONG, ["J Smith"]),
      ],
      stubIdentities({
        dataset: makeDataset({
          identities: [
            { id: "one", preferred_name: "John Smith" },
            { id: "two", preferred_name: "John Smith" },
          ],
          links: [link("one", "p1", 0, "John Smith"), link("two", "p2", 0, "J Smith")],
        }),
      }),
    );
    tab(/People/);

    for (const name of accessibleNames()) {
      expect(name).not.toContain(LONG);
    }
    // The full description, paper title and all, is still what the choice
    // surfaces show — only the scannable row is kept short.
    fireEvent.click(header(/^John Smith.*ORCID/));
    expect(
      screen.getByRole("button", { name: new RegExp(`Merge John Smith.*${LONG}`) }),
    ).toBeInTheDocument();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * Handing the focus on after a delete
 *
 * REVIEW REMEDIATION 001. Deleting an identity resolves BEFORE the graph is
 * re-read: the mutation invalidates the query and returns, so at the moment the
 * promise settles the deleted row is still on screen and whatever replaces it
 * has not mounted. Acting there happens to work while a neighbour survives —
 * that neighbour's header is already in the document — and fails silently for
 * the last visible person, because the empty state does not exist yet, there is
 * nothing to focus, and the focus is left to fall wherever the browser drops it.
 *
 * So every test below preserves that real sequencing: the delete settles first,
 * with the data unchanged, and the query update arrives as a LATER render. The
 * previous implementation passes the neighbour cases and fails the last-person
 * and last-match cases under exactly this order.
 * ═══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — handing focus on after a delete", () => {
  const PAPERS = [paper("p1", "P1", ["Someone Else"])];

  const header = (name: RegExp) => screen.getByRole("button", { name });
  const searchField = () => screen.getByLabelText("Search people");

  function people(...names: [string, string][]): AuthorIdentityDataset {
    return makeDataset({
      identities: names.map(([id, preferred_name]) => ({ id, preferred_name })),
    });
  }

  function openPeople(identities: IdentitiesApi) {
    const view = open(PAPERS, identities);
    tab(/People/);
    return view;
  }

  function refetch(view: ReturnType<typeof open>, identities: IdentitiesApi) {
    view.rerender(
      <AuthorIdentityManager
        papers={PAPERS}
        identities={identities}
        open
        onOpenChange={vi.fn()}
      />,
    );
  }

  /**
   * Press Delete the way a person does, and let the mutation settle with the
   * graph UNCHANGED — which is the architecture, not a contrivance: the hook
   * invalidates its query and returns without awaiting the refetch.
   */
  async function pressDelete(name: string, identities: IdentitiesApi, expectedId: string) {
    fireEvent.click(header(new RegExp(`^${name}`)));
    const remove = screen.getByRole("button", { name: `Delete ${name}` });
    // A real activation leaves the focus on the control being pressed, which is
    // the control this delete is about to destroy.
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.click(remove);
    expect(identities.deleteIdentity).toHaveBeenCalledWith(expectedId);
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("moves to the next person's header", async () => {
    const identities = stubIdentities({ dataset: people(["a", "Aaa Nobody"], ["b", "Bbb Nobody"]) });
    const view = openPeople(identities);

    await pressDelete("Aaa Nobody", identities, "a");
    refetch(view, stubIdentities({ dataset: people(["b", "Bbb Nobody"]) }));

    expect(screen.queryByRole("button", { name: /^Aaa Nobody/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(header(/^Bbb Nobody/));
  });

  it("falls back to the previous person's header", async () => {
    const identities = stubIdentities({ dataset: people(["a", "Aaa Nobody"], ["b", "Bbb Nobody"]) });
    const view = openPeople(identities);

    // Bbb is last in the list, so there is no next row to receive the focus.
    await pressDelete("Bbb Nobody", identities, "b");
    refetch(view, stubIdentities({ dataset: people(["a", "Aaa Nobody"]) }));

    expect(screen.queryByRole("button", { name: /^Bbb Nobody/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(header(/^Aaa Nobody/));
  });

  it("lands on the empty state when the last person is deleted", async () => {
    // The case the previous implementation could not serve: at the moment the
    // delete settled there was no neighbour AND no empty state, so it had
    // nothing to focus and gave up.
    const identities = stubIdentities({ dataset: people(["solo", "Solo Nobody"]) });
    const view = openPeople(identities);

    await pressDelete("Solo Nobody", identities, "solo");

    // Nothing has moved yet, and nothing should have: the list is unchanged.
    expect(screen.getByRole("button", { name: /^Solo Nobody/ })).toBeInTheDocument();

    refetch(view, stubIdentities({ dataset: makeDataset({}) }));

    expect(screen.queryByRole("button", { name: /^Solo Nobody/ })).not.toBeInTheDocument();
    const emptyState = screen.getByText(
      "No people yet. Create one from an unresolved author mention.",
    );
    expect(document.activeElement).toBe(emptyState);
  });

  it("lands on the no-results state when the last MATCH is deleted", async () => {
    const identities = stubIdentities({
      dataset: people(["a", "Aaa Nobody"], ["z", "Zzz Nobody"]),
    });
    const view = openPeople(identities);

    fireEvent.change(searchField(), { target: { value: "Aaa" } });
    expect(screen.queryByRole("button", { name: /^Zzz Nobody/ })).not.toBeInTheDocument();

    await pressDelete("Aaa Nobody", identities, "a");
    refetch(view, stubIdentities({ dataset: people(["z", "Zzz Nobody"]) }));

    // Zzz still exists but does not match, so the list is legitimately empty —
    // and the search is NOT cleared to manufacture somewhere to put the focus.
    const emptyState = screen.getByText("No people match that search.");
    expect(document.activeElement).toBe(emptyState);
    expect(searchField()).toHaveValue("Aaa");
    expect(screen.queryByRole("button", { name: /^Zzz Nobody/ })).not.toBeInTheDocument();
  });

  it("does not take focus back from a user who moved on", async () => {
    const identities = stubIdentities({ dataset: people(["a", "Aaa Nobody"], ["b", "Bbb Nobody"]) });
    const view = openPeople(identities);

    await pressDelete("Aaa Nobody", identities, "a");

    // The delete is in flight and the user goes somewhere real.
    searchField().focus();
    expect(document.activeElement).toBe(searchField());

    refetch(view, stubIdentities({ dataset: people(["b", "Bbb Nobody"]) }));

    expect(screen.queryByRole("button", { name: /^Aaa Nobody/ })).not.toBeInTheDocument();
    // Their place is theirs. A list mutation is not permission to move them.
    expect(document.activeElement).toBe(searchField());
  });

  it("leaves the focus alone when the delete is refused", async () => {
    const identities = stubIdentities({
      dataset: people(["a", "Aaa Nobody"], ["b", "Bbb Nobody"]),
      deleteIdentity: vi.fn().mockRejectedValue(new Error("refused")),
    });
    const view = openPeople(identities);

    await pressDelete("Aaa Nobody", identities, "a");
    // The graph is unchanged because nothing was deleted.
    refetch(view, stubIdentities({ dataset: people(["a", "Aaa Nobody"], ["b", "Bbb Nobody"]) }));

    expect(screen.getByRole("button", { name: /^Aaa Nobody/ })).toBeInTheDocument();
    expect(document.activeElement).not.toBe(header(/^Bbb Nobody/));
  });

  it("clears the expanded person's state along with them", async () => {
    const identities = stubIdentities({ dataset: people(["solo", "Solo Nobody"]) });
    const view = openPeople(identities);

    await pressDelete("Solo Nobody", identities, "solo");
    refetch(view, stubIdentities({ dataset: makeDataset({}) }));

    // No stale open row, and nothing from the panel left behind.
    expect(screen.queryByRole("button", { expanded: true })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Name for /)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * Names that kept a character reference (PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003A)
 *
 * A stored `A &amp;lt; B` is shown as `A &lt; B` after its one reading. The
 * server's expected-author guard compares the STORED text, so that is what
 * every decision sends; suggestions and search compare a mention by the text
 * the user sees, never by a second reading of it (`A < B`). A person created
 * with the form's default name keeps that text as a literal label and is
 * compared exactly as it is shown (PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003B).
 * ══════════════════════════════════════════════════════════════════════════ */

describe("AuthorIdentityManager — names that kept a character reference", () => {
  it("creates a person from the exact stored spelling, defaulting the name to the text shown", () => {
    const identities = stubIdentities();
    open([paper("p1", "P1", ["Lead Author", "A &amp;lt; B"])], identities);

    const row = screen.getByText("A &lt; B", { selector: "p" }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: /Create a new person/ }));
    expect(within(row).getByLabelText("Name for this person")).toHaveValue("A &lt; B");
    fireEvent.click(within(row).getByRole("button", { name: /^Create person$/ }));

    expect(identities.createIdentityFromMention).toHaveBeenCalledWith({
      paperId: "p1",
      authorIndex: 1,
      expectedAuthor: "A &amp;lt; B",
      preferredName: "A &lt; B",
      replaceStaleExisting: false,
    });
  });

  it("suggests and links a person only for the spelling it was linked under", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "x", preferred_name: "Person X" }],
        links: [link("x", "p1", 0, "A &amp;lt; B")],
      }),
    });
    open(
      [
        paper("p1", "P1", ["A &amp;lt; B"]),
        paper("p2", "P2", ["A &amp;lt; B"]),
        paper("p3", "P3", ["A &lt; B"]),
        paper("p4", "P4", ["A < B"]),
      ],
      identities,
    );

    // Stored `A &lt; B` and `A < B` both read as `A < B`: neither is suggested.
    const shownAsLessThan = screen.getAllByText("A < B", { selector: "p" }).map((p) => p.closest("li")!);
    expect(shownAsLessThan).toHaveLength(2);
    for (const row of shownAsLessThan) {
      expect(within(row).queryByRole("button", { name: /^Link to Person X/ })).not.toBeInTheDocument();
    }

    const row = screen.getByText("A &lt; B", { selector: "p" }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: /^Link to Person X/ }));
    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "A &amp;lt; B",
      identityId: "x",
      resolutionBasis: "name_candidate",
      replaceExisting: false,
    });
  });

  it("finds a person in the chooser by the text it shows, not by a second reading", () => {
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "x", preferred_name: "Person X" }],
        links: [link("x", "p1", 0, "A &amp;lt; B")],
      }),
    });
    open([paper("p1", "P1", ["A &amp;lt; B"]), paper("p2", "P2", ["Jane Roe"])], identities);

    openPicker("Jane Roe");
    const search = screen.getByLabelText("Search people to link Jane Roe to");

    fireEvent.change(search, { target: { value: "A < B" } });
    expect(screen.queryByRole("radio", { name: /^Person X/ })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "A &lt; B" } });
    selectPerson(/^Person X/);
    fireEvent.click(screen.getByRole("button", { name: "Link Jane Roe to Person X" }));

    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "Jane Roe",
      identityId: "x",
      resolutionBasis: "manual",
      replaceExisting: false,
    });
  });

  it("suggests a person named with the form's default only for the spelling that name shows", () => {
    // z was created from p1 with the default name, which is p1's display text;
    // the server linked p1 under its stored spelling in the same call.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "z", preferred_name: "A &lt; B" }],
        links: [link("z", "p1", 0, "A &amp;lt; B")],
      }),
    });
    open(
      [
        paper("p1", "P1", ["A &amp;lt; B"]),
        paper("p2", "P2", ["A &amp;lt; B"]),
        paper("p3", "P3", ["A < B"]),
      ],
      identities,
    );

    // `A < B` is another name, not what the person's name shows: no suggestion.
    const plainRow = screen.getByText("A < B", { selector: "p" }).closest("li")!;
    expect(within(plainRow).queryByRole("button", { name: /^Link to / })).not.toBeInTheDocument();

    const storedRow = screen.getByText("A &lt; B", { selector: "p" }).closest("li")!;
    const suggestion = within(storedRow).getByRole("button", { name: /^Link to A &lt; B/ });
    expect(suggestion).toHaveTextContent("Same normalized name");
    fireEvent.click(suggestion);
    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "A &amp;lt; B",
      identityId: "z",
      resolutionBasis: "name_candidate",
      replaceExisting: false,
    });
  });

  it("finds a person named with the form's default by the text that name shows", () => {
    // The preferred name is the only evidence these queries can match: the one
    // mention linked to z is `Jane Roe`.
    const identities = stubIdentities({
      dataset: makeDataset({
        identities: [{ id: "z", preferred_name: "A &lt; B" }],
        links: [link("z", "p1", 0, "Jane Roe")],
      }),
    });
    open([paper("p1", "P1", ["Jane Roe"]), paper("p2", "P2", ["John Doe"])], identities);

    openPicker("John Doe");
    const search = screen.getByLabelText("Search people to link John Doe to");

    fireEvent.change(search, { target: { value: "A < B" } });
    expect(screen.queryByRole("radio", { name: /^A &lt; B/ })).not.toBeInTheDocument();

    // Read once, the stored spelling is the name's literal text.
    fireEvent.change(search, { target: { value: "A &amp;lt; B" } });
    expect(screen.getByRole("radio", { name: /^A &lt; B/ })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "A &lt; B" } });
    selectPerson(/^A &lt; B/);
    fireEvent.click(screen.getByRole("button", { name: "Link John Doe to A &lt; B" }));
    expect(identities.linkMention).toHaveBeenCalledWith({
      paperId: "p2",
      authorIndex: 0,
      expectedAuthor: "John Doe",
      identityId: "z",
      resolutionBasis: "manual",
      replaceExisting: false,
    });
  });
});
