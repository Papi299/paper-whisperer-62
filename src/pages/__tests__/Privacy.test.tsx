import { describe, it, expect } from "vitest";
import { render, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import Privacy from "../Privacy";

/**
 * PAPERLUME-PRIVACY-001B — the public Privacy Policy page.
 *
 * Three separable things are under test, and conflating them would weaken all
 * three:
 *
 *  1. **The route is public.** The page is rendered with *nothing* around it but
 *     a router — no `QueryClientProvider`, no auth context, no Supabase mock. A
 *     page that grew a session dependency would fail here rather than only in a
 *     signed-out browser. `sourceDoesNotReadAuth` pins the same property at the
 *     module level, because a dependency can be added without being exercised
 *     on the first render.
 *
 *  2. **The approved copy is intact.** The wording is owner-approved legal text,
 *     not product copy: it may not be rewritten, reordered, or quietly dropped.
 *     The guard is the section spine — all twenty numbered headings, in order —
 *     plus the sentinel phrases that carry the disclosures the policy exists to
 *     make (operator identity, the Gemini Free-tier warning, the Vercel
 *     opt-out, the age statement, the privacy address). It deliberately does
 *     NOT restate the whole document: a test that duplicates the policy has to
 *     be edited every time the policy is, which is exactly the edit it is
 *     supposed to make visible.
 *
 *  3. **Nothing from drafting leaked.** The published page carries no research
 *     citations, footnotes, or external source references — only the `mailto:`
 *     address and the policy's own canonical URL may leave the page.
 *
 *  4. **Section 4 is frozen, and is pinned block by block.** The Chrome-extension
 *     section is the one part of this policy whose accuracy a Chrome Web Store
 *     reviewer can check against the shipping extension in a single click, and
 *     Google treats a discrepancy between the posted policy, the Dashboard
 *     disclosures and the item's behaviour as a program-policy violation. So
 *     unlike the rest of the document — guarded by spine and sentinels — §4 is
 *     asserted as an exact ordered list of its rendered blocks
 *     (`SECTION_4_APPROVED`, owner-approved 2026-08-30 under
 *     PRIVACY-POLICY-EXTENSION-METADATA-001B). Whitespace is collapsed first, so
 *     JSX line wrapping and source formatting are invisible to the assertion and
 *     only a change to the *rendered wording* can fail it. Any reword, reorder,
 *     drop or addition fails, which is the intent: this copy may not drift from
 *     what the owner approved without someone deciding to.
 */

const PAGE_TITLE = "PaperLume Privacy Policy";
const CANONICAL_URL = "https://app.paperlume.app/privacy";
const PRIVACY_EMAIL = "mutrisport@gmail.com";

/**
 * The date this copy is published. The one place in this file to change if
 * publication moves to a later calendar day.
 *
 * ANTHROPIC-MODEL-UPGRADE-001B: PROPOSED, not approved. The Covered Model
 * amendment needs the owner's approval of its wording before merge, and this
 * date must then equal the calendar day the amendment is actually published,
 * here and in `Privacy.tsx` alike (`docs/deployment.md` §14.5). It replaces
 * September 18, 2026.
 */
const EFFECTIVE_DATE = "Effective date: December 24, 2026";

/** The twenty section headings, in the order the approved copy establishes. */
const SECTION_HEADINGS = [
  "1. Scope of this Privacy Policy",
  "2. Information PaperLume processes",
  "3. Browser storage and cookies",
  "4. PaperLume Chrome extension",
  "5. How we use information",
  "6. AI providers — what is sent, and to whom",
  "7. PubMed and NCBI",
  "8. Crossref",
  "9. Supabase",
  "10. Vercel",
  "11. Transactional email and Resend",
  "12. International processing",
  "13. Retention",
  "14. Deleting your information and account",
  "15. Access, correction, and data export",
  "16. Security",
  "17. Children",
  "18. Advertising, analytics, and sale of information",
  "19. Changes to this Privacy Policy",
  "20. Contact",
];

/**
 * Sentinel sentences. Each one is a disclosure the policy is published in order
 * to make, so its removal is a substantive change rather than copy polish.
 */
const SENTINELS = [
  "Maor Pichadza",
  "MutriSport",
  PRIVACY_EMAIL,
  "Free / Unpaid tier of the Google Gemini API",
  "opted out of Vercel's optional use of Hobby-plan customer content for AI or model-training purposes",
  "18 years of age or older",
  "Do not use PaperLume's AI features with personal, sensitive, confidential, proprietary, unpublished, or otherwise private information while PaperLume uses Gemini's Free tier.",
  "pre-commercial beta service",
  EFFECTIVE_DATE,
  "Mumbai, India",
  "Supabase Free tier",
  "Hobby plan",
  "no active billing integration and no current user billing records",
  "not intended for users in those regions",
  // AI-MULTI-PROVIDER-001E. Each of these is a disclosure the amended policy
  // exists to make, and each names a fact that differs BETWEEN providers — so
  // a future edit that collapses the three into one generic "AI provider"
  // paragraph removes a sentinel rather than merely rewording one.
  "Which provider receives your content depends on which AI model is selected for the request.",
  "When you select a model from Google, Anthropic, or OpenAI, the research content described above is transmitted to that model's provider.",
  "PaperLume does not send your uploaded attachment files to any AI provider.",
  "not, by default, use inputs or outputs from its commercial products",
  "does not promise that Anthropic retains nothing",
  "PaperLume sends stateless requests to OpenAI's Responses API.",
  "does not use API inputs or outputs to train or improve its models by default",
  "PaperLume does not claim to have either Modified Abuse Monitoring or Zero Data Retention with OpenAI.",
  // ANTHROPIC-MODEL-UPGRADE-001B (proposed, pending owner approval). Claude
  // Opus 5.6 is an Anthropic Covered Model, whose retention and review differ
  // from the ordinary API practice above, so each of these is a disclosure the
  // amendment exists to make.
  "Anthropic currently lists Claude Opus 5.6 as a Covered Model.",
  "30 days is a minimum, not a maximum.",
  "PaperLume does not claim to have any such arrangement with Anthropic.",
];

/** The §6 subsection the Covered Model amendment adds. */
const COVERED_MODELS_HEADING = "Anthropic Covered Models, including Claude Opus 5.6";

/**
 * Section 4, exactly as the owner approved it on 2026-08-30, one entry per
 * rendered `<p>` or `<li>` in document order.
 *
 * Kept verbatim rather than summarised: the point of the assertion is that the
 * published wording is the approved wording, and a paraphrase here would defeat
 * it. The four DOI metadata names, the Limited Use sentence, the
 * locally-and-transiently disclosure and the bounded "It does not" list are all
 * load-bearing for the Store disclosure (Website content = Yes, Web history =
 * Yes), so none of them may be edited here to make a failing test pass — a
 * mismatch means the page changed, and the page is the thing to fix.
 */
const SECTION_4_APPROVED = [
  "The PaperLume Chrome extension has a narrow purpose: to detect a supported scholarly-paper identifier from the page you are viewing and open PaperLume so that you can choose whether to import the paper.",
  "The extension examines the current tab only when you explicitly activate PaperLume from your browser toolbar. It does not continuously monitor your browsing activity and does not run a background content script. Chrome grants the extension temporary access to the active tab in response to your click. That temporary access is revoked when the tab navigates to a different website origin or when the tab is closed.",
  "When you activate the extension, it first reads the URL of the currently active browser tab to determine whether it contains a supported PubMed or DOI pattern. If the URL itself identifies a supported paper, the extension does not inspect the page for DOI metadata.",
  "If the URL of an ordinary web page does not identify a supported paper, the extension then checks metadata in that page's header for a DOI. It recognizes only four standard DOI metadata names: \u201Ccitation_doi,\u201D \u201Cdc.identifier,\u201D \u201Cdc.identifier.doi,\u201D and \u201Cprism.doi.\u201D It uses the content value only when a metadata element matches one of those names. This check runs only in the main page frame and does not inspect the contents of embedded frames.",
  "Not every website publishes this metadata, and the extension does not use the page title or other page content as a fallback, so it cannot identify a paper on every page.",
  "The extension processes the active-tab URL and, when necessary, the matching DOI metadata locally and transiently while determining the paper identifier. It does not persist that information, and opening the extension does not automatically transmit it to PaperLume.",
  "It does not:",
  "maintain a browsing-history database;",
  "read article or body text, the page title, abstracts, author names, links, form contents, or iframe contents;",
  "use the content values of page metadata other than the supported DOI metadata described above;",
  "read website cookies or authentication tokens;",
  "store the active-tab URL or the DOI metadata it reads from the page;",
  "use background content scripts; or",
  "directly transmit the active-tab URL or webpage content to PaperLume, except for the detected identifier value described below when you choose to continue.",
  "If you choose to continue, the extension opens the PaperLume web application and provides only the detected identifier type and value, such as a PMID or DOI.",
  "Nothing is sent to PaperLume merely because you open the extension.",
  "Authentication and the actual import take place in the PaperLume web application.",
  "PaperLume uses information accessed by the Chrome extension only in accordance with the Chrome Web Store User Data Policy, including its Limited Use requirements.",
] as const;

/**
 * The claim the amendment existed to retire.
 *
 * A positive assertion that the new copy is present would still pass if the old
 * sentence came back beside it, so the retired wording is pinned as a negative
 * as well. It was true of every extension version up to and including 001E2 and
 * became false on 2026-08-29, when the DOI metadata fallback shipped.
 */
const RETIRED_CLAIM = "read the contents of the webpage or its DOM";

/**
 * AI-MULTI-PROVIDER-001D — the AI usage records disclosure, owner-approved for
 * publication before provider-usage telemetry is collected in Production.
 *
 * Four additions: a §2 subsection, a §5 purpose, a §13 retention sentence and a
 * §15 export/access sentence. The §2 subsection is guarded the way the rest of
 * the document is — by sentinels, not a transcript — but scoped to that
 * subsection, so a phrase cannot pass by surviving somewhere else on the page.
 * The three single-sentence additions are pinned whole, in their own sections.
 *
 * Several sentinels include a qualifier the approval chose on purpose: "when
 * available", "not an invoice or a record of actual charges", "Subject to
 * applicable law". Dropping a qualifier is a material rewrite, so it fails.
 */
const AI_USAGE_RECORDS_HEADING = "AI usage records";

const AI_USAGE_RECORDS_SENTINELS = [
  "PaperLume keeps an internal record of that request linked to your account.",
  "the AI provider and AI model selected for the request;",
  "token counts reported by the AI provider, when available; and",
  "an estimate of the request's cost at the AI provider's published standard prices.",
  "The record does not include the content sent to the AI provider or the AI-generated result.",
  "to measure the usage and reliability of its AI-assisted features and to estimate provider costs.",
  "is not an invoice or a record of actual charges, and is not a charge to you.",
  "These records are stored in PaperLume's Supabase database.",
  "PaperLume does not send these internal records to a separate analytics service.",
] as const;

const AI_USAGE_PURPOSE =
  "measure the usage and reliability of AI-assisted features and estimate provider costs;";

const AI_USAGE_RETENTION =
  "AI usage records described in Section 2 are kept for as long as your PaperLume account exists and are deleted when your account is deleted.";

const AI_USAGE_EXPORT_AND_ACCESS =
  "AI usage records described in Section 2 are not included in the account-data export. Subject to applicable law, you may contact us to request access to information about you contained in those records.";

function renderPolicy() {
  const { container, unmount } = render(
    <MemoryRouter initialEntries={["/privacy"]}>
      <Privacy />
    </MemoryRouter>,
  );
  return { container, unmount, ui: within(container) };
}

/** Visible text with runs of whitespace collapsed, so JSX line wrapping is invisible. */
function visibleText(container: HTMLElement): string {
  return (container.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** One element's text with runs of whitespace collapsed. */
function collapse(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** The `<section>` a numbered heading opens, found by the heading's stable anchor id. */
function sectionById(container: HTMLElement, id: string): HTMLElement {
  const section = container.querySelector(`h2#${id}`)?.closest("section");
  expect(section).toBeTruthy();
  return section as HTMLElement;
}

/**
 * The rendered `<p>` and `<li>` blocks of one `<h3>` subsection: everything after
 * the subheading, up to the next subheading or the end of its section.
 */
function subsectionBlocks(section: HTMLElement, subheading: string): string[] {
  const children = Array.from(section.children);
  const start = children.findIndex(
    (el) => el.tagName === "H3" && collapse(el.textContent) === subheading,
  );
  expect(start).toBeGreaterThanOrEqual(0);

  const blocks: string[] = [];
  for (const el of children.slice(start + 1)) {
    if (el.tagName === "H3") break;
    const parts = el.matches("p, li") ? [el] : Array.from(el.querySelectorAll("p, li"));
    blocks.push(...parts.map((part) => collapse(part.textContent)));
  }
  return blocks;
}

describe("Privacy policy page", () => {
  it("renders with no auth provider, query client, or Supabase session in scope", () => {
    const { ui, unmount } = renderPolicy();

    expect(ui.getByRole("heading", { level: 1, name: PAGE_TITLE })).toBeInTheDocument();

    unmount();
  });

  it("does not import an auth or Supabase dependency", () => {
    const source = readFileSync(resolve(__dirname, "../Privacy.tsx"), "utf-8");

    // A guard on the module graph, not on one render: an auth import that is
    // only read on a later branch would still make the route non-public. Only
    // import specifiers are inspected — the policy copy itself names Supabase,
    // and a text search would read that as a dependency.
    const specifiers = Array.from(source.matchAll(/^import[^;]*?from\s+["']([^"']+)["']/gm)).map(
      (m) => m[1],
    );
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/useAuth|supabase|Auth$/i);
    }

    // Nor may it reach a session through a non-import path.
    expect(source).not.toMatch(/\buseAuth\s*\(/);
    expect(source).not.toMatch(/\bsupabase\s*\./);
  });

  it("publishes all twenty approved sections, in order, as headings", () => {
    const { container, unmount } = renderPolicy();

    const rendered = Array.from(container.querySelectorAll("h2")).map((h) =>
      (h.textContent ?? "").replace(/\s+/g, " ").trim(),
    );

    expect(rendered).toEqual(SECTION_HEADINGS);

    unmount();
  });

  it("keeps every sentinel disclosure of the approved copy", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    for (const sentinel of SENTINELS) {
      expect(text).toContain(sentinel.replace(/\s+/g, " "));
    }

    unmount();
  });

  it("exposes the privacy address as a mailto link everywhere it appears", () => {
    const { ui, container, unmount } = renderPolicy();

    const mailtoLinks = ui.getAllByRole("link", { name: PRIVACY_EMAIL });
    expect(mailtoLinks.length).toBeGreaterThan(0);
    for (const link of mailtoLinks) {
      expect(link).toHaveAttribute("href", `mailto:${PRIVACY_EMAIL}`);
    }

    // The address must never appear as bare, unactionable text.
    const bareText = Array.from(container.querySelectorAll("p, li"))
      .filter((el) => !el.querySelector("a"))
      .map((el) => el.textContent ?? "")
      .join(" ");
    expect(bareText).not.toContain(PRIVACY_EMAIL);

    unmount();
  });

  it("states its own canonical URL as a link", () => {
    const { ui, unmount } = renderPolicy();

    expect(ui.getByRole("link", { name: CANONICAL_URL })).toHaveAttribute("href", CANONICAL_URL);

    unmount();
  });

  it("owns the document title and canonical reference, and restores both on unmount", () => {
    const previousTitle = document.title;

    const { unmount } = renderPolicy();

    expect(document.title).toBe(PAGE_TITLE);
    const canonicals = document.head.querySelectorAll('link[rel="canonical"]');
    expect(canonicals).toHaveLength(1);
    expect(canonicals[0]).toHaveAttribute("href", CANONICAL_URL);

    unmount();

    // Leaving the page must not leave a canonical reference behind claiming the
    // privacy URL for whatever route renders next.
    expect(document.title).toBe(previousTitle);
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(0);
  });

  it("publishes no drafting citations or external source references", () => {
    const { container, unmount } = renderPolicy();

    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    // The only two destinations the published page may offer.
    expect(new Set(hrefs)).toEqual(new Set([`mailto:${PRIVACY_EMAIL}`, CANONICAL_URL, "/"]));

    const text = visibleText(container);
    // Bracketed footnote markers and stray drafting URLs are what a research
    // citation looks like once it survives into published copy.
    expect(text).not.toMatch(/\[\d+\]/);
    expect(text).not.toMatch(/https?:\/\/(?!app\.paperlume\.app\/privacy)/);

    unmount();
  });

  it("publishes Section 4 exactly as the owner approved it", () => {
    const { container, unmount } = renderPolicy();

    const heading = container.querySelector("h2#chrome-extension");
    expect(heading).not.toBeNull();
    expect(heading!.textContent).toBe("4. PaperLume Chrome extension");

    const section = heading!.closest("section");
    expect(section).not.toBeNull();

    // Whitespace is collapsed, so JSX wrapping is invisible and only rendered
    // wording is under test.
    const blocks = Array.from(section!.querySelectorAll("p, li")).map((el) =>
      (el.textContent ?? "").replace(/\s+/g, " ").trim(),
    );

    expect(blocks).toEqual([...SECTION_4_APPROVED]);

    unmount();
  });

  it("scopes the no-transmission promise to allow only the Continue identifier", () => {
    const { container, unmount } = renderPolicy();

    const section = container.querySelector("h2#chrome-extension")!.closest("section")!;
    const blocks = Array.from(section.querySelectorAll("p, li")).map((el) =>
      (el.textContent ?? "").replace(/\s+/g, " ").trim(),
    );

    // Located by short probes, not by restating the copy: SECTION_4_APPROVED
    // above is the only place the approved wording lives, and a second full
    // transcript here would be a competing source of truth.
    const transmissionIndex = blocks.findIndex((b) => b.startsWith("directly transmit"));
    const continueIndex = blocks.findIndex((b) => b.startsWith("If you choose to continue"));
    expect(transmissionIndex).toBeGreaterThanOrEqual(0);
    expect(continueIndex).toBeGreaterThanOrEqual(0);

    const transmission = blocks[transmissionIndex];

    // 1. The active-tab URL and arbitrary webpage content are both covered by
    //    the promise...
    expect(transmission).toContain("active-tab URL");
    expect(transmission).toContain("webpage content");

    // 2. ...but the promise is not categorical. A detected DOI can be derived
    //    from an approved metadata content value, and that value does travel on
    //    Continue, so an unqualified "webpage content is never transmitted"
    //    would contradict the paragraph directly beneath it. The exception is
    //    what keeps the two consistent.
    expect(transmission).toContain("except for the detected identifier value");
    expect(transmission).toContain("when you choose to continue");

    // 3. "described below" must actually have something below it, and it must
    //    be the paragraph that bounds what Continue sends.
    expect(continueIndex).toBeGreaterThan(transmissionIndex);
    expect(blocks[continueIndex]).toContain("only the detected identifier type and value");

    // The exception is narrow: it licenses the identifier, never the URL or the
    // page text the identifier was read out of.
    expect(blocks[continueIndex]).not.toContain("URL");

    unmount();
  });

  it("no longer claims the extension never reads the webpage or its DOM", () => {
    const { container, unmount } = renderPolicy();

    // The amendment's whole reason for existing. Asserted against the entire
    // page, not just §4, so the retired sentence cannot reappear elsewhere.
    expect(visibleText(container)).not.toContain(RETIRED_CLAIM);

    unmount();
  });

  it("uses one h1 and nests its subheadings below the section headings", () => {
    const { container, unmount } = renderPolicy();

    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelectorAll("h2").length).toBe(SECTION_HEADINGS.length);
    // Subsections exist (§2 and §6 have them) and none of them outranks an h2.
    expect(container.querySelectorAll("h3").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("h4, h5, h6")).toHaveLength(0);

    unmount();
  });

  it("carries exactly one effective date, the one this copy is published with", () => {
    const { container, unmount } = renderPolicy();

    // A positive sentinel alone would still pass with a stale date left beside it.
    const dates = visibleText(container).match(/Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}/g);
    expect(dates).toEqual([EFFECTIVE_DATE]);

    unmount();
  });

  // ── AI-MULTI-PROVIDER-001E: the paid-provider amendment ──────────────────
  //
  // Focused text assertions, matching the conventions above rather than a
  // whole-page snapshot. Each test pins a claim that would be WRONG if the
  // policy regressed in a specific, nameable way.

  it("names all three AI providers, so Google is never again the only recipient", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("Google (Gemini)");
    expect(text).toContain("Anthropic (Claude)");
    expect(text).toContain("OpenAI");
    // The provider-dependent routing rule itself, not merely the three names.
    expect(text).toContain(
      "Which provider receives your content depends on which AI model is selected for the request.",
    );

    unmount();
  });

  it("describes provider availability conditionally, never as a current fact", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // This policy publishes on merge, but the approved rollout order means only
    // Google is reachable at that moment: the paid-provider migration is not
    // applied, neither credential is installed, no canary has run, and neither
    // paid model is selectable. So the copy must promise availability of none
    // of them, while staying true after activation and if one is withdrawn.
    expect(text).toContain("may make AI models from");
    expect(text).toContain("Which providers and models are available may change");
    expect(text).toContain(
      "not every provider named here is necessarily available to you at any given time",
    );

    // The regression this guards: a flat present-tense availability claim.
    expect(text).not.toMatch(
      /PaperLume (currently )?(supports|offers|provides|uses) (AI )?models from/i,
    );
    // And it must never assert a paid provider is selectable right now.
    expect(text).not.toMatch(
      /(Anthropic|Claude|OpenAI|GPT)[^.]{0,80}(is|are) (currently |now )?(available|selectable)/i,
    );

    unmount();
  });

  it("needs no further amendment when a staged model becomes selectable", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // The disclosure is written against the ACT of selecting a model, not
    // against which models happen to be selectable today — so flipping
    // selectable = true changes nothing this page says.
    expect(text).toContain("When you select a model from Google, Anthropic, or OpenAI");
    expect(text).toContain("PaperLume controls which models are available");

    // No count, list or enumeration of "the available models" that activation
    // would falsify.
    expect(text).not.toMatch(/the (two|three|four|five|six) (AI )?models (you|users) can select/i);
    expect(text).not.toMatch(/only (Google|Gemini) models are (currently )?available/i);

    unmount();
  });

  it("keeps the Gemini Free-tier warning intact and scoped to Google", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // The warning must survive the amendment verbatim...
    expect(text).toContain(
      "Do not use PaperLume's AI features with personal, sensitive, confidential, " +
        "proprietary, unpublished, or otherwise private information while PaperLume uses " +
        "Gemini's Free tier.",
    );
    expect(text).toContain("Free / Unpaid tier of the Google Gemini API");
    expect(text).toContain("not intended for users in those regions");
    // ...and must not have been generalised into a claim about Anthropic or
    // OpenAI, who do not share Google's Free-tier data-use terms.
    expect(text).toContain(
      "Anthropic's commercial terms are not the same as Google's Free-tier terms, and the " +
        "Free-tier warning above does not describe Anthropic.",
    );

    unmount();
  });

  it("states Anthropic's training position as a default, not an absolute", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain(
      "not, by default, use inputs or outputs from its commercial products",
    );
    expect(text).toContain("Anthropic API");
    // The exception Anthropic itself publishes: explicit feedback / opt-in.
    expect(text).toContain("explicitly submits feedback or otherwise chooses to allow it");
    expect(text).toContain("PaperLume does not submit your content to Anthropic as feedback.");

    unmount();
  });

  it("presents Anthropic's 30 days as a practice with exceptions, not a ceiling", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("automatically deletes API inputs and outputs within 30 days");
    // The correction this test exists for: the old wording could be read as an
    // unconditional 30-day ceiling. It must say plainly that it is not one.
    expect(text).toContain("not an absolute ceiling");

    // Each published exception, named.
    expect(text).toContain("under the customer's own control retains data for longer");
    expect(text).toContain("separately agreed");
    expect(text).toContain("enforce its Usage Policy");
    expect(text).toContain("required by law");

    // The specific duration that makes "30 days" misleading on its own.
    expect(text).toContain(
      "flagged as violating its Usage Policy may be retained for up to two years",
    );
    expect(text).toContain("anonymize");
    expect(text).toContain("research or statistical purposes");

    // And no guarantee, in either direction.
    expect(text).toContain("does not promise that Anthropic retains nothing");

    unmount();
  });

  it("does not claim an Anthropic ZDR arrangement — and does not deny one either", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // The non-claim, matching the shape already used for OpenAI.
    expect(text).toContain(
      "does not claim to have a zero-retention arrangement with Anthropic",
    );
    expect(text).toContain(
      "you should assume that Anthropic's ordinary API retention practices described above apply",
    );

    // The correction this test exists for. The previous copy asserted as FACT
    // that PaperLume "has no zero-retention arrangement with Anthropic" — an
    // account/contract claim nothing in this rollout evidences. A missing
    // ANTHROPIC_API_KEY is not proof about what agreements exist, so the policy
    // must neither assert nor deny one.
    expect(text).not.toMatch(
      /PaperLume[^.]{0,120}(has no|does not have|holds no)[^.]{0,60}zero[- ]retention/i,
    );
    // Nor may it claim to HAVE one.
    expect(text).not.toMatch(
      /PaperLume (has|uses|holds|maintains) (a |an )?zero[- ]retention/i,
    );

    unmount();
  });

  // ── ANTHROPIC-MODEL-UPGRADE-001B: the Covered Model amendment ────────────
  //
  // PROPOSED wording, pending the owner's approval before merge. Anthropic
  // lists Claude Opus 5.6 as a Covered Model: its prompts and outputs are kept
  // for AT LEAST 30 days and reviewed by automated safety systems, where the
  // ordinary API practice above deletes WITHIN 30 days. Claude Sonnet 5.6 is not
  // a Covered Model and keeps the ordinary practice.

  it("scopes the Covered Model terms to the models Anthropic lists, naming only Opus 5.6", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);
    const blocks = subsectionBlocks(
      sectionById(container, "gemini-free-tier"),
      COVERED_MODELS_HEADING,
    ).join(" ");

    expect(blocks).toContain("Anthropic currently lists Claude Opus 5.6 as a Covered Model.");
    expect(blocks).toContain("these terms apply only to the models it lists");
    expect(blocks).toContain(
      "its other models continue to operate under the customer's existing agreement and " +
        "retention settings described above",
    );

    // The only Claude model the page names is Opus 5.6. Naming Sonnet 5.6 here
    // would put a model that is NOT a Covered Model under the Covered terms.
    const named = text.match(/Claude (Opus|Sonnet|Haiku|Fable|Mythos) \d+(\.\d+)?/g) ?? [];
    expect(named.length).toBeGreaterThan(0);
    expect(new Set(named)).toEqual(new Set(["Claude Opus 5.6"]));

    unmount();
  });

  it("states the 30-day minimum, the automated review, the surviving exceptions and training", () => {
    const { container, unmount } = renderPolicy();
    const blocks = subsectionBlocks(
      sectionById(container, "gemini-free-tier"),
      COVERED_MODELS_HEADING,
    ).join(" ");

    expect(blocks).toContain("the following terms apply in addition to the practices described above");
    expect(blocks).toContain(
      "Prompts and outputs are retained for at least 30 days and then automatically deleted, " +
        "unless they are subject to a safety investigation or Anthropic is legally required to " +
        "keep them.",
    );
    expect(blocks).toContain(
      "Retained prompts and outputs are assessed by automated safety systems designed to flag " +
        "harmful content.",
    );
    expect(blocks).toContain("These terms do not replace the exceptions described above");
    expect(blocks).toContain("retention required by law");
    expect(blocks).toContain(
      "Anthropic states that data it retains is never used for model training without the " +
        "customer's express permission.",
    );

    // The ordinary practice stays stated beside it, unchanged.
    expect(visibleText(container)).toContain(
      "automatically deletes API inputs and outputs within 30 days",
    );

    unmount();
  });

  it("claims no Covered Model ZDR, and no protection Anthropic scopes to ZDR organizations", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);
    const blocks = subsectionBlocks(
      sectionById(container, "gemini-free-tier"),
      COVERED_MODELS_HEADING,
    ).join(" ");

    expect(blocks).toContain(
      "zero data retention is not available where Covered Models can be used, except under " +
        "separate arrangements for eligible organizations",
    );
    expect(blocks).toContain("PaperLume does not claim to have any such arrangement with Anthropic.");
    expect(blocks).toContain(
      "you should assume that the Covered Model retention and review described here apply",
    );

    // No eligibility or arrangement PaperLume has not verified.
    expect(text).not.toMatch(
      /PaperLume[^.]{0,80}\b(has|holds|uses|maintains|qualifies for|is eligible for)\b[^.]{0,40}(zero data retention|zero-retention|Enterprise Frontier Safeguards|Legacy ZDR|\bEFS\b)/i,
    );
    // Anthropic's description of reviewer access and its tamper-proof log is in
    // an article it scopes to organizations with legacy zero data retention, so
    // the policy must not present it as applying to PaperLume's requests.
    expect(blocks).not.toMatch(/personnel|tamper|approved reviewers/i);

    unmount();
  });

  it("describes Claude Opus 5.6 conditionally, never as available or offered", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // Written against the request, like the rest of §6, so the copy stays true
    // before and after any catalog change.
    expect(text).toContain("When a request is processed by Claude Opus 5.6");

    // "Claude Opus 5.6" contains a full stop, which the provider-wide guard's
    // [^.] cannot cross, so the model gets guards of its own.
    expect(text).not.toMatch(
      /Opus 5\.6[^.]{0,80}(is|are) (currently |now )?(available|selectable|offered|enabled)/i,
    );
    expect(text).not.toMatch(
      /PaperLume[^.]{0,80}(offers|provides|supports|uses|has enabled|makes available)[^.]{0,40}Opus 5\.6/i,
    );

    unmount();
  });

  it("moves a saved choice to Opus 5.6 only conditionally, and keeps the user's control", () => {
    const { container, unmount } = renderPolicy();
    const blocks = subsectionBlocks(
      sectionById(container, "gemini-free-tier"),
      COVERED_MODELS_HEADING,
    ).join(" ");

    expect(blocks).toContain(
      "If Claude Opus 5.6 replaces a Claude model you have chosen, PaperLume may move your saved " +
        "choice to Claude Opus 5.6, and the Covered Model terms then apply to your later requests.",
    );
    expect(blocks).toContain(
      "Where your account can choose a model, you can change that choice in Settings at any time.",
    );

    unmount();
  });

  it("states the Covered Model minimum in Section 13 beside the ordinary defaults", () => {
    const { container, unmount } = renderPolicy();

    const retention = Array.from(sectionById(container, "retention").querySelectorAll("p"))
      .map((p) => collapse(p.textContent))
      .join(" ");
    expect(retention).toContain(
      "Anthropic and OpenAI state shorter default retention periods for API data",
    );
    expect(retention).toContain(
      "For models that Anthropic lists as Covered Models, such as Claude Opus 5.6, Anthropic " +
        "states a minimum retention period of 30 days rather than a maximum",
    );

    unmount();
  });

  it("describes the OpenAI API correctly and never as consumer ChatGPT", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("OpenAI API");
    expect(text).toContain("does not use the consumer ChatGPT product");
    expect(text).toContain("PaperLume sends stateless requests to OpenAI's Responses API.");

    unmount();
  });

  it("states store: false exactly, and states what it is not", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("store: false");
    expect(text).toContain(
      "PaperLume explicitly sets store: false on every request",
    );
    // The misstatement this pins against: presenting store:false as a blanket
    // zero-retention promise.
    expect(text).toContain(
      "Setting store: false is not the same as a blanket zero-retention promise.",
    );
    expect(text).toContain("abuse-monitoring logs");
    expect(text).toContain("does not switch off OpenAI's separate abuse monitoring");

    unmount();
  });

  it("states what OpenAI abuse-monitoring logs hold and how long", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("may contain customer content");
    expect(text).toContain("up to 30 days");
    // Both longer-retention triggers. The old copy named only the legal one,
    // which is the omission this test exists to prevent recurring.
    expect(text).toContain("required by law");
    expect(text).toContain(
      "reasonably necessary to protect OpenAI's services or any third party from harm",
    );

    unmount();
  });

  it("names BOTH approved OpenAI retention controls, not only ZDR", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain("Modified Abuse Monitoring");
    expect(text).toContain("Zero Data Retention");
    expect(text).toContain("prior approval");
    // ZDR's extra effect is what makes it different from PaperLume's own
    // request-level store: false, so the policy must not conflate the two.
    expect(text).toContain("treat the request-level store setting as false at all times");

    unmount();
  });

  it("never claims PaperLume holds MAM or ZDR with OpenAI", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain(
      "PaperLume does not claim to have either Modified Abuse Monitoring or Zero Data " +
        "Retention with OpenAI.",
    );
    expect(text).toContain("ordinary OpenAI abuse-monitoring retention applies");
    // Neither control may ever appear as something PaperLume DOES have.
    expect(text).not.toMatch(
      /PaperLume (has|uses|holds|maintains) (a |an )?(Zero Data Retention|Modified Abuse Monitoring)/i,
    );

    unmount();
  });

  it("makes no account-specific claim about OpenAI data-sharing opt-in", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    // The durable provider-level fact stays...
    expect(text).toContain(
      "does not use API inputs or outputs to train or improve its models by default",
    );
    expect(text).toContain("unless the API organization explicitly opts in to sharing data");
    // ...but the unverified account-specific assertion must not return. It was
    // published from OpenAI's DEFAULT behaviour rather than from any evidence
    // about PaperLume's own organization settings.
    expect(text).not.toContain("PaperLume has not opted in");
    expect(text).not.toMatch(/PaperLume[^.]{0,60}(has not|did not|never) opted in/i);

    unmount();
  });

  it("never suggests attachments reach an AI provider", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain(
      "PaperLume does not send your uploaded attachment files to any AI provider.",
    );
    expect(text).toContain(
      "PaperLume's AI features do not send uploaded attachment files to any AI provider.",
    );
    // The Suggest exclusion list still names attachments as not sent.
    expect(text).toContain("uploaded attachment files, internal user ID, or unrelated papers");

    unmount();
  });

  it("states the common transmission disclosure for a selected paid model", () => {
    const { container, unmount } = renderPolicy();
    const text = visibleText(container);

    expect(text).toContain(
      "When you select a model from Google, Anthropic, or OpenAI, the research content " +
        "described above is transmitted to that model's provider.",
    );

    unmount();
  });

  it("discloses AI usage records as the last subsection of Section 2", () => {
    const { container, unmount } = renderPolicy();

    const section = sectionById(container, "information-processed");
    const subheadings = Array.from(section.querySelectorAll("h3")).map((h) => collapse(h.textContent));
    expect(subheadings.slice(-2)).toEqual(["Attachments", AI_USAGE_RECORDS_HEADING]);

    const text = subsectionBlocks(section, AI_USAGE_RECORDS_HEADING).join(" ");
    for (const sentinel of AI_USAGE_RECORDS_SENTINELS) {
      expect(text).toContain(sentinel);
    }

    unmount();
  });

  it("lists measuring AI usage and estimating provider costs as a Section 5 purpose", () => {
    const { container, unmount } = renderPolicy();

    const purposes = Array.from(
      sectionById(container, "how-we-use-information").querySelectorAll("li"),
    ).map((li) => collapse(li.textContent));
    expect(purposes).toContain(AI_USAGE_PURPOSE);

    unmount();
  });

  it("keeps AI usage records for the life of the account, stated before third-party retention", () => {
    const { container, unmount } = renderPolicy();

    const paragraphs = Array.from(sectionById(container, "retention").querySelectorAll("p")).map(
      (p) => collapse(p.textContent),
    );
    const own = paragraphs.indexOf(AI_USAGE_RETENTION);
    const thirdParty = paragraphs.findIndex((p) =>
      p.startsWith("Third-party service providers may separately retain"),
    );
    expect(own).toBeGreaterThanOrEqual(0);
    expect(thirdParty).toBeGreaterThan(own);

    unmount();
  });

  it("excludes AI usage records from the export, right after the PubMed key exclusion", () => {
    const { container, unmount } = renderPolicy();

    const paragraphs = Array.from(
      sectionById(container, "access-and-export").querySelectorAll("p"),
    ).map((p) => collapse(p.textContent));
    const pubmedKey = paragraphs.findIndex((p) =>
      p.includes("an optional NCBI/PubMed API key is not included in that account-data export"),
    );
    expect(pubmedKey).toBeGreaterThanOrEqual(0);
    expect(paragraphs[pubmedKey + 1]).toBe(AI_USAGE_EXPORT_AND_ACCESS);

    unmount();
  });
});
