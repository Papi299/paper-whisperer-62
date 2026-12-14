import { describe, expect, it } from "vitest";
import {
  authorDisplayKey,
  authorKeyMatchesQuery,
  authorKeySearchMatches,
  authorMentionKey,
  authorQueryKeys,
  authorSearchMatches,
  indexAuthorMentions,
  interpretAuthorText,
  normalizeAuthorDisplay,
} from "../authorNames";
import {
  EMPTY_AUTHOR_IDENTITY_DATASET,
  authorEntitySearchMatches,
  authorIdentitySearchKeys,
  authorIdentitySearchTerms,
  buildAuthorIdentityResolution,
  collectAuthorMentions,
  findAuthorIdentityDuplicates,
  generateAuthorIdentityCandidates,
  indexAuthorEntities,
  mentionEntityKey,
  searchAuthorIdentityClusters,
  toAuthorEntityKey,
  type AuthorIdentityDataset,
  type AuthorIdentityPaper,
  type AuthorIdentityResolution,
} from "../authorIdentity";
import { reconcileAuthorSelections } from "../authorSelection";
import { makeAuthorProvenance, type AuthorProvenance } from "../authorProvenance";
import { C } from "./fixtures/clientEntitySpec";

/**
 * PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003A — one reading per author name.
 *
 * Stored author text is read once (`normalizeAuthorDisplay`) into display text,
 * and every comparison key is folded from that display text WITHOUT reading it
 * again. The fixtures are the names that tell the two apart: a stored
 * `A &amp;lt; B` displays as `A &lt; B`, and only a second reading turns it into
 * `A < B` — the text of a different stored name. Every expected value below is
 * written out by hand. All names are synthetic.
 *
 * PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003B — a preferred name is a literal
 * label. It is shown exactly as stored and compared exactly as shown
 * (`authorDisplayKey`): the formatting fold, and no reading of character
 * references. The Create form defaults it to a mention's display text, so a
 * person named that way is compared by the text the user saw. Stored author
 * strings and aliases keep their one reading.
 */

const ORCID_X = "0000-0002-1825-0097";
const ORCID_Y = "0000-0003-0945-2970";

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

function paper(id: string, authors: string[], provenance?: AuthorProvenance[] | null): AuthorIdentityPaper {
  return { id, title: `Paper ${id}`, authors, author_provenance: provenance ?? null, year: 2024, journal: "J Test" };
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

function dataset(parts: Partial<AuthorIdentityDataset>): AuthorIdentityDataset {
  return {
    identities: parts.identities ?? [],
    aliases: parts.aliases ?? [],
    links: parts.links ?? [],
    merges: parts.merges ?? [],
  };
}

/** `paperId:index` → `root:reason[:ambiguous]` for every unresolved mention. */
function candidatesBySlot(resolution: AuthorIdentityResolution): Record<string, string[]> {
  return Object.fromEntries(
    generateAuthorIdentityCandidates(resolution).map((entry) => [
      `${entry.mention.paperId}:${entry.mention.authorIndex}`,
      entry.candidates.map(
        (candidate) => `${candidate.rootId}:${candidate.reason}${candidate.ambiguous ? ":ambiguous" : ""}`,
      ),
    ]),
  );
}

/** Stored names that reach the same display text only by a SECOND reading. */
const NESTED = [
  { stored: "A &amp;lt; B", display: "A &lt; B", key: "a &lt; b" },
  { stored: "A &amp;#60; B", display: "A &#60; B", key: "a &#60; b" },
  { stored: "A &#38;lt; B", display: "A &lt; B", key: "a &lt; b" },
  { stored: "A &#x26;#60; B", display: "A &#60; B", key: "a &#60; b" },
] as const;

/** A broader corpus for the agreement properties: ordinary, escaped, nested, invalid, Unicode. */
const CORPUS = [
  ...NESTED.map((entry) => entry.stored),
  "A &lt; B",
  "A < B",
  "Garc&#xED;a, Ana",
  `Garc${C(0xed)}a, Ana`,
  "Garc&amp;#xED;a, Ana",
  "Research &amp; Development Group",
  "O&apos;Brien",
  `Stuart${C(0xa0)}M.${C(0xa0)}Phillips`,
  "Stuart M Phillips",
  "A &#x110000; B",
  "A &#0; B",
  "&#55349;&#56320; Group",
  "A &alpha; B",
  `Jose${C(0x301)} Garci${C(0x301)}a`,
  "ΟΔΥΣΣΕΥΣ Παππάς",
  "<b>Bold</b> Author",
  "   ",
  "",
];

describe("display text and keys come from one reading", () => {
  it("reads a stored name once, exactly as display normalization always has", () => {
    for (const { stored, display, key } of NESTED) {
      expect(normalizeAuthorDisplay(stored)).toBe(display);
      expect(authorMentionKey(stored)).toBe(key);
      expect(interpretAuthorText(stored)).toEqual({ display, key });
    }
  });

  it("keys display text as it stands, without reading it again", () => {
    expect(authorDisplayKey("A &lt; B")).toBe("a &lt; b");
    expect(authorDisplayKey("A &#60; B")).toBe("a &#60; b");
    expect(authorDisplayKey("Garc&#xED;a")).toBe("garc&#xed;a");
    // The stored-text key of the same characters reads them, and differs.
    expect(authorMentionKey("A &lt; B")).toBe("a < b");
  });

  it("applies the unchanged formatting fold to display text", () => {
    expect(authorDisplayKey("  STUART   M.  PHILLIPS ")).toBe("stuart m phillips");
    expect(authorDisplayKey(`Stuart${C(0xa0)}M.${C(0x2009)}Phillips`)).toBe("stuart m phillips");
    expect(authorDisplayKey(`O${C(0x2019)}Brien`)).toBe("o'brien");
    expect(authorDisplayKey(`Jean${C(0x2013)}Pierre`)).toBe("jean-pierre");
    expect(authorDisplayKey("ΟΔΥΣΣΕΥΣ")).toBe(authorDisplayKey("οδυσσευς"));
    expect(authorDisplayKey(`Jose${C(0x301)} Garci${C(0x301)}a`)).toBe(`jos${C(0xe9)} garc${C(0xed)}a`);
    expect(authorDisplayKey("St. John")).toBe("st. john");
    expect(authorDisplayKey("J.R.R. Tolkien")).toBe("j.r.r. tolkien");
    expect(authorDisplayKey(`${C(0x130)}. Y${C(0x131)}lmaz`)).toBe(authorDisplayKey(`${C(0x130)} Y${C(0x131)}lmaz`));
    expect(authorDisplayKey("")).toBe("");
    expect(authorDisplayKey(`  ${C(0xa0)} `)).toBe("");
    expect(authorDisplayKey(null)).toBe("");
  });

  it("agrees with the stored-text key on every display text it is given", () => {
    for (const stored of CORPUS) {
      const display = normalizeAuthorDisplay(stored);
      expect(authorDisplayKey(display)).toBe(authorMentionKey(stored));
      expect(interpretAuthorText(stored)).toEqual({ display, key: authorMentionKey(stored) });
    }
  });

  it("is idempotent on display text, so a key never depends on how often it is formatted", () => {
    for (const stored of CORPUS) {
      const display = normalizeAuthorDisplay(stored);
      expect(authorDisplayKey(authorDisplayKey(display))).toBe(authorDisplayKey(display));
    }
  });
});

describe("collectAuthorMentions keys each mention from the reading that produced its display", () => {
  it("keeps the stored text exact and keys the display text without a second reading", () => {
    const mentions = collectAuthorMentions(NESTED.map(({ stored }, index) => paper(`n${index}`, [stored])));
    expect(mentions.map((mention) => [mention.rawName, mention.displayName, mention.mentionKey])).toEqual(
      NESTED.map(({ stored, display, key }) => [stored, display, key]),
    );
  });

  it("agrees with indexAuthorMentions on every key", () => {
    const papers = CORPUS.map((stored, index) => paper(`c${index}`, [stored]));
    const collected = collectAuthorMentions(papers).map((mention) => mention.mentionKey);
    const indexed = indexAuthorMentions(CORPUS.map((stored) => [stored])).map((entry) => entry.key);
    expect(new Set(collected)).toEqual(new Set(indexed));
    for (const mention of collectAuthorMentions(papers)) {
      expect(mention.mentionKey).toBe(authorMentionKey(mention.rawName));
    }
  });

  it("keeps the position, provenance, ORCID and collective status of a name that kept a reference", () => {
    const [blankSkipped] = collectAuthorMentions([paper("p1", ["", "A &amp;lt; B"])]);
    expect(blankSkipped).toMatchObject({
      paperId: "p1",
      authorIndex: 1,
      rawName: "A &amp;lt; B",
      displayName: "A &lt; B",
      mentionKey: "a &lt; b",
    });

    const [person, group] = collectAuthorMentions([
      paper(
        "p2",
        ["A &amp;lt; B", "Team &amp;lt;X&amp;gt;"],
        [personal("A &amp;lt; B", ORCID_X), collective("Team &amp;lt;X&amp;gt;")],
      ),
    ]);
    expect(person).toMatchObject({
      authorIndex: 0,
      mentionKey: "a &lt; b",
      provenanceKind: "personal",
      provenanceSource: "pubmed_api",
      orcid: ORCID_X,
    });
    expect(group).toMatchObject({
      authorIndex: 1,
      rawName: "Team &amp;lt;X&amp;gt;",
      displayName: "Team &lt;X&gt;",
      mentionKey: "team &lt;x&gt;",
      provenanceKind: "collective",
      orcid: null,
    });
  });
});

describe("Analytics grouping keeps names the source wrote differently apart", () => {
  it("groups by the one-reading key, with the first source spelling as the label", () => {
    const papers = [paper("g1", ["A &amp;lt; B"]), paper("g2", ["A &lt; B"]), paper("g3", ["A < B"])];
    const entities = indexAuthorEntities(papers, buildAuthorIdentityResolution(papers, EMPTY_AUTHOR_IDENTITY_DATASET));
    expect(entities.map((entity) => [entity.key, entity.label, entity.documentCount, entity.searchKeys])).toEqual([
      ["mention:a &lt; b", "A &lt; B", 1, ["a &lt; b"]],
      ["mention:a < b", "A < B", 2, ["a < b"]],
    ]);
  });

  it("still groups an escaped spelling with its decoded twin, and formatting variants together", () => {
    const papers = [
      paper("h1", ["Garc&#xED;a, Ana"]),
      paper("h2", [`Garc${C(0xed)}a, Ana`]),
      paper("h3", ["Stuart M. Phillips"]),
      paper("h4", ["stuart  m phillips"]),
    ];
    const entities = indexAuthorEntities(papers, buildAuthorIdentityResolution(papers, EMPTY_AUTHOR_IDENTITY_DATASET));
    expect(entities.map((entity) => [entity.key, entity.label, entity.documentCount])).toEqual([
      [`mention:garc${C(0xed)}a, ana`, `Garc${C(0xed)}a, Ana`, 2],
      ["mention:stuart m phillips", "Stuart M. Phillips", 2],
    ]);
  });

  it("credits a paper once per entity, and only to the entities its spellings key to", () => {
    const papers = [paper("k1", ["A &amp;lt; B", "A &#38;lt; B"]), paper("k2", ["A &amp;lt; B", "A &lt; B"])];
    const entities = indexAuthorEntities(papers, buildAuthorIdentityResolution(papers, EMPTY_AUTHOR_IDENTITY_DATASET));
    expect(entities.map((entity) => [entity.key, entity.documentCount])).toEqual([
      ["mention:a &lt; b", 2],
      ["mention:a < b", 1],
    ]);
  });
});

describe("candidates come only from evidence keyed by one reading", () => {
  it("does not suggest a person for a name a linked spelling only matches after a second reading", () => {
    const papers = [
      paper("p1", ["A &amp;lt; B"]),
      paper("p2", ["A &amp;lt; B"]),
      paper("p3", ["A &lt; B"]),
      paper("p4", ["A < B"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "x", preferred_name: "Person X" }],
        links: [link("x", "p1", 0, "A &amp;lt; B")],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "p2:0": ["x:same_normalized_name"],
      "p3:0": [],
      "p4:0": [],
    });
  });

  it("does not suggest a person for a name an alias only matches after a second reading", () => {
    const papers = [paper("q1", ["Someone Else"]), paper("q2", ["C &lt; D"]), paper("q3", ["C &amp;lt; D"])];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "y", preferred_name: "Person Y" }],
        aliases: [{ id: "alias-1", identity_id: "y", alias: "C &amp;lt; D" }],
        links: [link("y", "q1", 0, "Someone Else")],
      }),
    );
    // The alias is still SHOWN after its one reading, exactly as before.
    expect(resolution.clusters.get("y")!.aliases).toEqual([{ id: "alias-1", alias: "C &lt; D" }]);
    expect(candidatesBySlot(resolution)).toEqual({
      "q2:0": [],
      "q3:0": ["y:same_normalized_name"],
    });
  });

  it("keeps every legitimate name candidate: escaped spellings and formatting variants", () => {
    const papers = [
      paper("r1", ["Garc&#xED;a, Ana"]),
      paper("r2", [`Garc${C(0xed)}a, Ana`]),
      paper("r3", ["Stuart M. Phillips"]),
      paper("r4", ["Stuart M Phillips"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "g", preferred_name: "Person G" },
          { id: "s", preferred_name: "Person S" },
        ],
        links: [link("g", "r1", 0, "Garc&#xED;a, Ana"), link("s", "r3", 0, "Stuart M. Phillips")],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "r2:0": ["g:same_normalized_name"],
      "r4:0": ["s:same_normalized_name"],
    });
  });

  it("compares a preferred name as the literal text it shows (003B)", () => {
    // Each person's ONLY name evidence is the preferred name: no link, alias or
    // ORCID. `A &lt; B` is the display of the stored `A &amp;lt; B` and is
    // compared as that text, never as `A < B`. The literal `Garc&#xED;a, Ana`
    // matches a mention SHOWN that way, and no longer matches `García, Ana` by
    // itself: the accepted trade-off.
    const papers = [
      paper("t1", [`Garc${C(0xed)}a, Ana`]),
      paper("t2", ["A &amp;lt; B"]),
      paper("t3", ["A < B"]),
      paper("t4", ["Garc&amp;#xED;a, Ana"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "e", preferred_name: "Garc&#xED;a, Ana" },
          { id: "z", preferred_name: "A &lt; B" },
        ],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "t1:0": [],
      "t2:0": ["z:same_normalized_name"],
      "t3:0": [],
      "t4:0": ["e:same_normalized_name"],
    });
    // Shown exactly as stored, and compared exactly as shown.
    expect(resolution.clusters.get("z")!.preferredName).toBe("A &lt; B");
    expect(resolution.clusters.get("z")!.nameTerms).toEqual([{ text: "A &lt; B", key: "a &lt; b" }]);
    expect(resolution.clusters.get("e")!.nameTerms).toEqual([
      { text: "Garc&#xED;a, Ana", key: "garc&#xed;a, ana" },
    ]);
  });

  it("still withholds a name candidate that contradicting ORCID evidence suppresses", () => {
    const papers = [
      paper("o1", ["A &amp;lt; B"], [personal("A &amp;lt; B", ORCID_X)]),
      paper("o2", ["A &amp;lt; B"], [personal("A &amp;lt; B", ORCID_Y)]),
      paper("o3", ["A &amp;lt; B"], [personal("A &amp;lt; B", ORCID_X)]),
      paper("o4", ["A &amp;lt; B"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "x", preferred_name: "Person X" }],
        links: [link("x", "o1", 0, "A &amp;lt; B")],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "o2:0": [],
      "o3:0": ["x:same_orcid"],
      "o4:0": ["x:same_normalized_name"],
    });
  });

  it("flags genuine ambiguity, and no more of it", () => {
    const papers = [
      paper("a1", ["A &amp;lt; B"]),
      paper("a2", ["A &#38;lt; B"]),
      paper("a3", ["A &amp;lt; B"]),
      paper("a4", ["A < B"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "m", preferred_name: "Person M" },
          { id: "n", preferred_name: "Person N" },
        ],
        links: [link("m", "a1", 0, "A &amp;lt; B"), link("n", "a2", 0, "A &#38;lt; B")],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "a3:0": ["m:same_normalized_name:ambiguous", "n:same_normalized_name:ambiguous"],
      "a4:0": [],
    });
  });
});

describe("possible duplicates come only from evidence keyed by one reading", () => {
  const pairs = (resolution: AuthorIdentityResolution) =>
    findAuthorIdentityDuplicates(resolution).map((pair) => `${pair.firstRootId}|${pair.secondRootId}:${pair.reason}`);

  it("pairs people whose linked spellings share a one-reading key, and only those", () => {
    const papers = [
      paper("d1", ["A &amp;lt; B"]),
      paper("d2", ["A &lt; B"]),
      paper("d3", ["A &#38;lt; B"]),
      paper("d4", ["Stuart M. Phillips"]),
      paper("d5", ["Stuart M Phillips"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "w1", preferred_name: "Person W1" },
          { id: "w2", preferred_name: "Person W2" },
          { id: "w3", preferred_name: "Person W3" },
          { id: "s1", preferred_name: "Phillips One" },
          { id: "s2", preferred_name: "Phillips Two" },
        ],
        links: [
          link("w1", "d1", 0, "A &amp;lt; B"),
          link("w2", "d2", 0, "A &lt; B"),
          link("w3", "d3", 0, "A &#38;lt; B"),
          link("s1", "d4", 0, "Stuart M. Phillips"),
          link("s2", "d5", 0, "Stuart M Phillips"),
        ],
      }),
    );
    expect(pairs(resolution)).toEqual(["s1|s2:same_normalized_name", "w1|w3:same_normalized_name"]);
  });

  it("pairs people by aliases on the alias's own reading", () => {
    const resolution = buildAuthorIdentityResolution(
      [],
      dataset({
        identities: [
          { id: "a", preferred_name: "Alias A" },
          { id: "b", preferred_name: "Alias B" },
          { id: "c", preferred_name: "Alias C" },
        ],
        aliases: [
          { id: "al-a", identity_id: "a", alias: "C &amp;lt; D" },
          { id: "al-b", identity_id: "b", alias: "C &lt; D" },
          { id: "al-c", identity_id: "c", alias: "C &amp;lt; D" },
        ],
      }),
    );
    expect(pairs(resolution)).toEqual(["a|c:same_normalized_name"]);
  });

  it("pairs preferred names on their literal text, formatting variants included (003B)", () => {
    // Preferred names are the only evidence. A reference a name shows is part of
    // its text, so it no longer pairs with the decoded twin; names that differ
    // only in formatting still pair.
    const resolution = buildAuthorIdentityResolution(
      [],
      dataset({
        identities: [
          { id: "e1", preferred_name: "Garc&#xED;a, Ana" },
          { id: "e2", preferred_name: `Garc${C(0xed)}a, Ana` },
          { id: "l1", preferred_name: "A &lt; B" },
          { id: "l2", preferred_name: "A < B" },
          { id: "l3", preferred_name: "a  &lt;  b" },
          { id: "s1", preferred_name: "Stuart M. Phillips" },
          { id: "s2", preferred_name: "  STUART   M Phillips " },
          { id: "j1", preferred_name: `Jose${C(0x301)} Garci${C(0x301)}a` },
          { id: "j2", preferred_name: `Jos${C(0xe9)} Garc${C(0xed)}a` },
        ],
      }),
    );
    expect(pairs(resolution)).toEqual([
      "j1|j2:same_normalized_name",
      "l1|l3:same_normalized_name",
      "s1|s2:same_normalized_name",
    ]);
  });
});

describe("a cluster's name terms carry their own keys", () => {
  const papers = [paper("n1", ["A &amp;lt; B"]), paper("n2", ["A &amp;lt; B"])];
  const resolution = buildAuthorIdentityResolution(
    papers,
    dataset({
      identities: [{ id: "q", preferred_name: "A &lt; B" }],
      aliases: [
        { id: "al1", identity_id: "q", alias: "C &amp;lt; D" },
        { id: "al2", identity_id: "q", alias: "C &amp;lt; D" },
      ],
      links: [link("q", "n1", 0, "A &amp;lt; B"), link("q", "n2", 0, "A &amp;lt; B")],
    }),
  );
  const cluster = resolution.clusters.get("q")!;

  it("keys a preferred name and the linked spelling it was copied from alike, as one term (003B)", () => {
    // `A &lt; B` is both the person's name, kept from the Create form's default,
    // and the display of the stored spelling linked to them: one text, one key.
    expect(cluster.nameTerms).toEqual([
      { text: "A &lt; B", key: "a &lt; b" },
      { text: "C &lt; D", key: "c &lt; d" },
    ]);
  });

  it("lists the same texts as before, and every distinct key", () => {
    expect(authorIdentitySearchTerms(cluster)).toEqual(["A &lt; B", "C &lt; D"]);
    expect(authorIdentitySearchKeys(cluster)).toEqual(["a &lt; b", "c &lt; d"]);
    // Alias rows are still deduplicated by text, keeping the first row.
    expect(cluster.aliases).toEqual([{ id: "al1", alias: "C &lt; D" }]);
    expect(cluster.aliasRowCount).toBe(2);
    expect(cluster.linkedSpellings).toEqual(["A &lt; B"]);
  });
});

describe("a search query is read literally and once, never twice", () => {
  it("states its readings", () => {
    expect(authorQueryKeys("A &lt; B")).toEqual(["a &lt; b", "a < b"]);
    expect(authorQueryKeys("A &amp;lt; B")).toEqual(["a &amp;lt; b", "a &lt; b"]);
    expect(authorQueryKeys("Garc&#xED;a")).toEqual(["garc&#xed;a", `garc${C(0xed)}a`]);
    expect(authorQueryKeys("Stuart M. Phillips")).toEqual(["stuart m phillips"]);
    expect(authorQueryKeys("&#x110000;")).toEqual(["&#x110000;"]);
  });

  it("treats a query that reads as blank as an untouched search box", () => {
    expect(authorQueryKeys("")).toEqual([""]);
    expect(authorQueryKeys("   ")).toEqual([""]);
    expect(authorQueryKeys("&nbsp;")).toEqual(["&nbsp;", ""]);
    expect(authorKeyMatchesQuery("anything", authorQueryKeys("&nbsp;"))).toBe(true);
    expect(authorKeyMatchesQuery("", authorQueryKeys(""))).toBe(true);
  });

  it("matches a display label by what it shows, and by the stored spelling behind it", () => {
    // Shown as `A &lt; B`, stored as `A &amp;lt; B`.
    expect(authorSearchMatches("A &lt; B", "A &lt; B")).toBe(true);
    expect(authorSearchMatches("A &lt; B", "a &amp;lt; b")).toBe(true);
    expect(authorSearchMatches("A &lt; B", "&lt;")).toBe(true);
    expect(authorSearchMatches("A &lt; B", "A < B")).toBe(false);
    // Shown as `A < B`.
    expect(authorSearchMatches("A < B", "A < B")).toBe(true);
    expect(authorSearchMatches("A < B", "A &lt; B")).toBe(true);
    expect(authorSearchMatches("A < B", "A &amp;lt; B")).toBe(false);
  });

  it("keeps escaped-query compatibility, without reading a label", () => {
    expect(authorSearchMatches(`Garc${C(0xed)}a`, "Garc&#xED;a")).toBe(true);
    expect(authorSearchMatches(`Garc${C(0xed)}a`, "garc")).toBe(true);
    // A label that still shows a reference is text, not an escape.
    expect(authorSearchMatches("Garc&#xED;a", `Garc${C(0xed)}a`)).toBe(false);
    expect(authorSearchMatches("Garc&#xED;a", "Garc&#xED;a")).toBe(true);
  });

  it("gives the key matcher the same answers as the label matcher", () => {
    const labels = ["A &lt; B", "A < B", "Garc&#xED;a", `Garc${C(0xed)}a`, "Stuart M. Phillips", "Team &lt;X&gt;"];
    const queries = ["", "   ", "&nbsp;", "A &lt; B", "A < B", "a &amp;lt; b", "Garc&#xED;a", "stuart m", "&", "<"];
    for (const label of labels) {
      for (const query of queries) {
        expect(authorKeySearchMatches(authorDisplayKey(label), query)).toBe(authorSearchMatches(label, query));
      }
    }
  });
});

describe("identity search compares the query with each name's own key", () => {
  const papers = [paper("s1", ["A &amp;lt; B"], [personal("A &amp;lt; B", ORCID_X)]), paper("s2", ["A < B"])];
  const resolution = buildAuthorIdentityResolution(
    papers,
    dataset({
      identities: [
        { id: "w1", preferred_name: "Person W1" },
        { id: "w2", preferred_name: "Person W2" },
      ],
      aliases: [{ id: "al-w2", identity_id: "w2", alias: "C &amp;lt; D" }],
      links: [link("w1", "s1", 0, "A &amp;lt; B"), link("w2", "s2", 0, "A < B")],
    }),
  );
  const find = (query: string) => searchAuthorIdentityClusters(resolution, query).map((cluster) => cluster.rootId);

  it.each([
    ["the visible linked spelling", "A &lt; B", ["w1", "w2"]],
    ["the stored linked spelling", "a &amp;lt; b", ["w1"]],
    ["a name only a second reading would match", "A < B", ["w2"]],
    ["the visible alias", "C &lt; D", ["w2"]],
    ["the alias's second reading", "C < D", []],
    ["a fragment of the visible text", "&lt;", ["w1", "w2"]],
    ["the preferred name", "Person W1", ["w1"]],
    ["a blank query", "", ["w1", "w2"]],
    ["an exact ORCID", ORCID_X, ["w1"]],
  ])("finds by %s", (_label, query, expected) => {
    expect(find(query)).toEqual(expected);
  });

  it("finds the same Analytics entities by the same rule", () => {
    const [first, second] = indexAuthorEntities(papers, resolution);
    expect([first.key, second.key]).toEqual(["identity:w1", "identity:w2"]);
    expect(first.searchKeys).toEqual(["person w1", "a &lt; b"]);
    expect(second.searchKeys).toEqual(["person w2", "c &lt; d", "a < b"]);

    expect(authorEntitySearchMatches(first, "A &lt; B")).toBe(true);
    expect(authorEntitySearchMatches(first, "a &amp;lt; b")).toBe(true);
    expect(authorEntitySearchMatches(first, "A < B")).toBe(false);
    expect(authorEntitySearchMatches(second, "C &lt; D")).toBe(true);
    expect(authorEntitySearchMatches(second, "C < D")).toBe(false);
    expect(authorEntitySearchMatches(first, "&nbsp;")).toBe(true);
    expect(authorEntitySearchMatches(first, "identity:")).toBe(false);
  });
});

describe("selections keep their keys and their meaning", () => {
  const papers = [paper("u1", ["A &amp;lt; B"]), paper("u2", ["A &lt; B"]), paper("u3", ["A < B"])];

  it("reconciles each mention selection to its own entity and count", () => {
    const resolution = buildAuthorIdentityResolution(papers, EMPTY_AUTHOR_IDENTITY_DATASET);
    const entities = indexAuthorEntities(papers, resolution);
    const reconciled = reconcileAuthorSelections(
      [
        { key: "mention:a &lt; b", label: "A &lt; B" },
        { key: "mention:a < b", label: "A < B" },
      ],
      entities,
      resolution,
    );
    expect(reconciled.map((entry) => [entry.entityKey, entry.label, entry.documentCount])).toEqual([
      ["mention:a &lt; b", "A &lt; B", 1],
      ["mention:a < b", "A < B", 2],
    ]);
  });

  it("never reads the key part of a prefixed selection", () => {
    expect(toAuthorEntityKey("mention:a &amp;lt; b")).toBe("mention:a &amp;lt; b");
    expect(toAuthorEntityKey("identity:x")).toBe("identity:x");
  });

  it("converts a legacy bare label explicitly, as a stored spelling read once", () => {
    expect(toAuthorEntityKey("A &amp;lt; B")).toBe(mentionEntityKey("a &lt; b"));
    expect(toAuthorEntityKey("A &lt; B")).toBe(mentionEntityKey("a < b"));
  });

  it("follows a link only from the spelling the user linked", () => {
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "x", preferred_name: "Person X" }],
        links: [link("x", "u1", 0, "A &amp;lt; B")],
      }),
    );
    const reconciled = reconcileAuthorSelections(
      [
        { key: "mention:a &lt; b", label: "A &lt; B" },
        { key: "mention:a < b", label: "A < B" },
      ],
      indexAuthorEntities(papers, resolution),
      resolution,
    );
    expect(reconciled.map((entry) => [entry.entityKey, entry.label, entry.documentCount, entry.storedKeys])).toEqual([
      ["identity:x", "Person X", 1, ["mention:a &lt; b"]],
      ["mention:a < b", "A < B", 2, ["mention:a < b"]],
    ]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003B — a preferred name is a
 * literal label.
 *
 * Every scenario states the only evidence it relies on, so a match can never
 * come from a link, alias or ORCID the test did not mean to exercise.
 * ══════════════════════════════════════════════════════════════════════════ */

describe("a person named with the Create form's default is compared by that text", () => {
  const pairs = (resolution: AuthorIdentityResolution) =>
    findAuthorIdentityDuplicates(resolution).map((pair) => `${pair.firstRootId}|${pair.secondRootId}:${pair.reason}`);

  // The ordinary workflow: c1 stores `A &amp;lt; B`, the form defaults the name
  // to that mention's display text, and the server links c1 in the same call,
  // under the stored spelling.
  const papers = [paper("c1", ["A &amp;lt; B"]), paper("c2", ["A &amp;lt; B"]), paper("c3", ["A < B"])];
  const [created] = collectAuthorMentions([papers[0]]);

  it("defaults the name to the text shown, and keeps it exactly", () => {
    expect(created.rawName).toBe("A &amp;lt; B");
    expect(created.displayName).toBe("A &lt; B");
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "z", preferred_name: created.displayName }],
        links: [link("z", "c1", 0, created.rawName)],
      }),
    );
    const cluster = resolution.clusters.get("z")!;
    expect(cluster.preferredName).toBe("A &lt; B");
    expect(cluster.linkedSpellings).toEqual(["A &lt; B"]);
    expect(cluster.nameTerms).toEqual([{ text: "A &lt; B", key: "a &lt; b" }]);
  });

  it("is suggested for the stored spelling again, and not for the plain one", () => {
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "z", preferred_name: created.displayName }],
        links: [link("z", "c1", 0, created.rawName)],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      "c2:0": ["z:same_normalized_name"],
      "c3:0": [],
    });
  });

  it("is not paired with the person the plain spelling was given", () => {
    // y was created from c3 with ITS default name: two people, two names.
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "y", preferred_name: "A < B" },
          { id: "z", preferred_name: created.displayName },
        ],
        links: [link("z", "c1", 0, created.rawName), link("y", "c3", 0, "A < B")],
      }),
    );
    expect(pairs(resolution)).toEqual([]);
    expect(candidatesBySlot(resolution)).toEqual({ "c2:0": ["z:same_normalized_name"] });
  });

  it("is still paired with a person carrying the same text", () => {
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [
          { id: "z", preferred_name: created.displayName },
          { id: "z2", preferred_name: "a &lt; b" },
        ],
        links: [link("z", "c1", 0, created.rawName)],
      }),
    );
    expect(pairs(resolution)).toEqual(["z|z2:same_normalized_name"]);
  });
});

describe("a legacy preferred name that shows a reference", () => {
  // A blank name falls back to the stored author, so an older person may be
  // named with a raw spelling such as `Garc&#xED;a, Ana`.
  const papers = [paper("g1", ["Garc&#xED;a, Ana"]), paper("g2", [`Garc${C(0xed)}a, Ana`])];

  it("no longer suggests its decoded twin by itself: the accepted trade-off", () => {
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({ identities: [{ id: "g", preferred_name: "Garc&#xED;a, Ana" }] }),
    );
    expect(candidatesBySlot(resolution)).toEqual({ "g1:0": [], "g2:0": [] });
  });

  it("is suggested again through the spelling linked to it", () => {
    // How the fallback leaves it: the mention it was created from, linked under
    // the stored spelling, which is read once like any stored author.
    const resolution = buildAuthorIdentityResolution(
      [...papers, paper("g3", ["Garc&#xED;a, Ana"])],
      dataset({
        identities: [{ id: "g", preferred_name: "Garc&#xED;a, Ana" }],
        links: [link("g", "g1", 0, "Garc&#xED;a, Ana")],
      }),
    );
    expect(resolution.clusters.get("g")!.nameTerms).toEqual([
      { text: "Garc&#xED;a, Ana", key: "garc&#xed;a, ana" },
      { text: `Garc${C(0xed)}a, Ana`, key: `garc${C(0xed)}a, ana` },
    ]);
    expect(candidatesBySlot(resolution)).toEqual({
      "g2:0": ["g:same_normalized_name"],
      "g3:0": ["g:same_normalized_name"],
    });
  });
});

describe("independent evidence is unaffected by the literal preferred name", () => {
  it("keeps alias, ORCID and linked-spelling evidence, and the ORCID conflict rule", () => {
    // The preferred name `Garc&#xED;a, Ana` matches nothing here; every
    // suggestion comes from one other source, named per mention.
    const papers = [
      paper("v1", ["Ana Garcia-Lopez"], [personal("Ana Garcia-Lopez", ORCID_X)]),
      paper("v2", [`Garc${C(0xed)}a, Ana`]),
      paper("v3", ["A. Garcia"], [personal("A. Garcia", ORCID_X)]),
      paper("v4", ["Ana Garcia-Lopez"], [personal("Ana Garcia-Lopez", ORCID_Y)]),
      paper("v5", ["Ana Garcia-Lopez"]),
    ];
    const resolution = buildAuthorIdentityResolution(
      papers,
      dataset({
        identities: [{ id: "g", preferred_name: "Garc&#xED;a, Ana" }],
        aliases: [{ id: "al-g", identity_id: "g", alias: "Garc&#xED;a, Ana" }],
        links: [link("g", "v1", 0, "Ana Garcia-Lopez")],
      }),
    );
    expect(candidatesBySlot(resolution)).toEqual({
      // The alias, read once: `García, Ana`.
      "v2:0": ["g:same_normalized_name"],
      // The ORCID on the linked mention.
      "v3:0": ["g:same_orcid"],
      // The linked spelling, withheld by the contradicting ORCID.
      "v4:0": [],
      // The linked spelling.
      "v5:0": ["g:same_normalized_name"],
    });
    // Suggestions only: nothing was linked or merged.
    expect(resolution.linkBySlot.size).toBe(1);
    expect([...resolution.clusters.keys()]).toEqual(["g"]);
  });

  it("still pairs people by a shared ORCID whatever their preferred names show", () => {
    const resolution = buildAuthorIdentityResolution(
      [
        paper("w1", ["Someone One"], [personal("Someone One", ORCID_X)]),
        paper("w2", ["Someone Two"], [personal("Someone Two", ORCID_X)]),
      ],
      dataset({
        identities: [
          { id: "o1", preferred_name: "A &lt; B" },
          { id: "o2", preferred_name: "A < B" },
        ],
        links: [link("o1", "w1", 0, "Someone One"), link("o2", "w2", 0, "Someone Two")],
      }),
    );
    expect(findAuthorIdentityDuplicates(resolution).map((pair) => [pair.reason, pair.orcid])).toEqual([
      ["same_orcid", ORCID_X],
    ]);
  });
});

describe("identity search finds a preferred name by the text it shows", () => {
  // Each person's only NAME evidence is the preferred name; `o` also carries an
  // ORCID through the one mention linked to it.
  const resolution = buildAuthorIdentityResolution(
    [paper("f1", ["Someone Else"], [personal("Someone Else", ORCID_X)])],
    dataset({
      identities: [
        { id: "lit", preferred_name: "A &lt; B" },
        { id: "plain", preferred_name: "A < B" },
        { id: "esc", preferred_name: "Garc&#xED;a, Ana" },
        { id: "ord", preferred_name: "Stuart M. Phillips" },
        { id: "o", preferred_name: "Orcid Holder" },
      ],
      links: [link("o", "f1", 0, "Someone Else")],
    }),
  );
  const find = (query: string) => searchAuthorIdentityClusters(resolution, query).map((cluster) => cluster.rootId);

  it.each([
    // Literally `lit`'s text; read once, `plain`'s. Search narrows, it does not decide.
    ["the text shown, typed", "A &lt; B", ["lit", "plain"]],
    ["the plain spelling", "A < B", ["plain"]],
    // Read once, it is `lit`'s literal text.
    ["the stored spelling of the text shown", "A &amp;lt; B", ["lit"]],
    ["a name that shows a reference", "Garc&#xED;a", ["esc"]],
    ["that name's stored spelling", "Garc&amp;#xED;a", ["esc"]],
    // The accepted trade-off: nothing this person carries reads as `García`.
    ["that name's decoded twin", `Garc${C(0xed)}a`, []],
    ["an ordinary name, formatted differently", "stuart m phillips", ["ord"]],
    ["a blank query", "", ["lit", "plain", "esc", "o", "ord"]],
    ["an exact ORCID", ORCID_X, ["o"]],
  ])("finds by %s", (_label, query, expected) => {
    expect(find(query)).toEqual(expected);
  });
});

describe("one term per shown name, and nothing else deduplicated", () => {
  // h2 lists the stored spelling twice; all three of those mentions are linked
  // to the person named with the Create form's default. `Zed` is an alias.
  const papers = [
    paper("h1", ["A &amp;lt; B"]),
    paper("h2", ["A &amp;lt; B", "A &amp;lt; B"]),
    paper("h3", ["A < B"]),
  ];
  const resolution = buildAuthorIdentityResolution(
    papers,
    dataset({
      identities: [{ id: "z", preferred_name: "A &lt; B" }],
      aliases: [{ id: "al-z", identity_id: "z", alias: "Zed" }],
      links: [link("z", "h1", 0, "A &amp;lt; B"), link("z", "h2", 0, "A &amp;lt; B"), link("z", "h2", 1, "A &amp;lt; B")],
    }),
  );
  const cluster = resolution.clusters.get("z")!;

  it("shares one key between the name and the identical linked spelling", () => {
    expect(cluster.nameTerms).toEqual([
      { text: "A &lt; B", key: "a &lt; b" },
      { text: "Zed", key: "zed" },
    ]);
    expect(authorIdentitySearchKeys(cluster)).toEqual(["a &lt; b", "zed"]);
  });

  it("keeps every link, mention and label", () => {
    expect(cluster.preferredName).toBe("A &lt; B");
    expect(cluster.linkRowCount).toBe(3);
    expect(cluster.linkedMentions.map((mention) => `${mention.paperId}:${mention.authorIndex}`)).toEqual([
      "h1:0",
      "h2:0",
      "h2:1",
    ]);
    expect(cluster.linkedSpellings).toEqual(["A &lt; B"]);
    expect(cluster.aliases).toEqual([{ id: "al-z", alias: "Zed" }]);
  });

  it("counts documents and finds the person in Analytics by the same keys", () => {
    const entities = indexAuthorEntities(papers, resolution);
    expect(entities.map((entity) => [entity.key, entity.label, entity.documentCount, entity.searchKeys])).toEqual([
      ["identity:z", "A &lt; B", 2, ["a &lt; b", "zed"]],
      ["mention:a < b", "A < B", 1, ["a < b"]],
    ]);
    const [person] = entities;
    expect(authorEntitySearchMatches(person, "A &lt; B")).toBe(true);
    expect(authorEntitySearchMatches(person, "A &amp;lt; B")).toBe(true);
    expect(authorEntitySearchMatches(person, "zed")).toBe(true);
    expect(authorEntitySearchMatches(person, "A < B")).toBe(false);
  });
});

describe("every name term is keyed as it is shown", () => {
  it("holds for preferred names, aliases and linked spellings across the corpus", () => {
    const names = CORPUS.filter((name) => name.trim() !== "");
    const resolution = buildAuthorIdentityResolution(
      names.map((name, index) => paper(`k${index}`, [name])),
      dataset({
        identities: names.map((name, index) => ({ id: `k${index}`, preferred_name: name })),
        aliases: names.map((name, index) => ({ id: `ka${index}`, identity_id: `k${index}`, alias: name })),
        links: names.map((name, index) => link(`k${index}`, `k${index}`, 0, name)),
      }),
    );
    expect(resolution.clusters.size).toBe(names.length);
    let checked = 0;
    for (const cluster of resolution.clusters.values()) {
      for (const term of cluster.nameTerms) {
        expect(term.key, term.text).toBe(authorDisplayKey(term.text));
        checked += 1;
      }
    }
    // A name that shows a reference keeps its literal term beside the one its
    // alias and linked spelling read: more terms than names.
    expect(checked).toBeGreaterThan(names.length);
  });
});
