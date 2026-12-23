import { useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import { PaperLumeMark } from "@/components/brand/PaperLumeMark";

/**
 * The public PaperLume Privacy Policy.
 *
 * The wording on this page is the owner-approved publication copy and is the
 * authority for what PaperLume publishes. It is deliberately literal JSX rather
 * than data driven through a renderer: the page IS the copy, so a reviewer can
 * diff the approved text against this file directly. Only presentation —
 * headings, lists, emphasis, the `mailto:` link — is expressed in markup.
 *
 * The factual evidence behind these statements lives in
 * `docs/privacy-data-flow-audit.md`; that audit remains the authority for
 * data-flow facts, and this page remains the authority for the published copy.
 * Do not edit the wording here to reconcile the two — raise the discrepancy.
 *
 * The route is public by construction: PaperLume has no route-level auth guard
 * (each page owns its own redirect), and this page has none.
 */

const PAGE_TITLE = "PaperLume Privacy Policy";
const CANONICAL_URL = "https://app.paperlume.app/privacy";
const PRIVACY_EMAIL = "mutrisport@gmail.com";

/** A `mailto:` link for the one published privacy address. */
const PrivacyEmail = () => (
  <a
    href={`mailto:${PRIVACY_EMAIL}`}
    className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80"
  >
    {PRIVACY_EMAIL}
  </a>
);

const P = ({ children }: { children: ReactNode }) => (
  <p className="mt-4 leading-7">{children}</p>
);

const Bullets = ({ children }: { children: ReactNode }) => (
  <ul className="mt-4 list-disc space-y-2 pl-6 leading-7">{children}</ul>
);

/**
 * A numbered policy section. The `id` gives every section a stable anchor so a
 * reviewer, a support reply, or a Store listing can link to one part of the
 * policy without the URL depending on rendered text.
 */
const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section aria-labelledby={id}>
    <h2 id={id} className="mt-12 scroll-mt-6 text-xl font-semibold tracking-tight sm:text-2xl">
      {title}
    </h2>
    {children}
  </section>
);

const Subheading = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-8 text-base font-semibold sm:text-lg">{children}</h3>
);

const Privacy = () => {
  useEffect(() => {
    /**
     * PaperLume is a Vite single-page build with one static `index.html` and no
     * document-metadata framework. Rather than introduce one for a single
     * route, this page owns its own metadata: it sets the title and adds the
     * canonical reference on mount, and restores both on unmount so no other
     * route inherits either.
     */
    const previousTitle = document.title;
    document.title = PAGE_TITLE;

    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = CANONICAL_URL;
    document.head.appendChild(canonical);

    return () => {
      document.title = previousTitle;
      canonical.remove();
    };
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-3xl items-center px-4 py-4 sm:px-6">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-sm font-semibold hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <PaperLumeMark className="h-6 w-6" />
            PaperLume
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
        <article>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">PaperLume Privacy Policy</h1>

          <p className="mt-4 font-semibold leading-7">Effective date: December 24, 2026</p>

          <P>
            PaperLume is operated by <strong>Maor Pichadza</strong>, an individual sole proprietor in
            Israel operating under the business name <strong>MutriSport</strong> (“PaperLume,” “we,”
            “us,” or “our”).
          </P>

          <P>For privacy questions or requests, contact:</P>

          <p className="mt-4 leading-7">
            <PrivacyEmail />
          </p>

          <P>
            PaperLume is currently operated as a <strong>pre-commercial beta service</strong>. We do
            not currently offer paid PaperLume subscriptions or process payment-card information.
          </P>

          <Section id="scope" title="1. Scope of this Privacy Policy">
            <P>
              This Privacy Policy explains how PaperLume collects, uses, stores, shares, and deletes
              information when you use:
            </P>
            <Bullets>
              <li>the PaperLume web application; and</li>
              <li>the PaperLume Chrome extension.</li>
            </Bullets>
            <P>
              PaperLume is intended only for users who are{" "}
              <strong>18 years of age or older</strong>.
            </P>
          </Section>

          <Section id="information-processed" title="2. Information PaperLume processes">
            <Subheading>Account information</Subheading>
            <P>
              When you create a PaperLume account, we process information necessary to create and
              manage the account, including:
            </P>
            <Bullets>
              <li>your email address;</li>
              <li>an internal user identifier generated by our authentication provider; and</li>
              <li>an optional display name, if provided.</li>
            </Bullets>
            <P>
              Your email address is also used for account-related communications such as email
              verification and password-reset messages.
            </P>

            <Subheading>Optional PubMed API key</Subheading>
            <P>
              You may choose to provide your own NCBI/PubMed API key. If you do, PaperLume stores it
              so that it can be used when making PubMed requests on your behalf.
            </P>
            <P>Providing a PubMed API key is optional.</P>

            <Subheading>Research-library information</Subheading>
            <P>
              PaperLume is designed to store and organize academic research. Depending on how you use
              the service, your library may contain information such as:
            </P>
            <Bullets>
              <li>publication titles and abstracts;</li>
              <li>author names;</li>
              <li>journal and publication information;</li>
              <li>PMID and DOI identifiers;</li>
              <li>publication URLs;</li>
              <li>keywords and MeSH terms;</li>
              <li>study types and statistical-method information;</li>
              <li>your notes;</li>
              <li>AI-generated summaries or classifications;</li>
              <li>Projects and Project descriptions;</li>
              <li>Tags;</li>
              <li>saved filters;</li>
              <li>normalization and exclusion settings;</li>
              <li>author-identity information and related organizational records; and</li>
              <li>relationships between papers, Projects, Tags, and author identities.</li>
            </Bullets>
            <P>
              Some bibliographic information comes from public academic metadata services such as
              PubMed/NCBI and Crossref. Other information, such as notes, Projects, Tags, and
              organizational choices, is created by you.
            </P>
            <P>
              Research-library information may reveal professional interests, research priorities, or
              areas of investigation even when the underlying publications are publicly available.
            </P>

            <Subheading>Information about third parties</Subheading>
            <P>
              Bibliographic records may contain personal information about individuals who are not
              PaperLume users, particularly author names and other publication-related information
              obtained from public scholarly records.
            </P>

            <Subheading>Attachments</Subheading>
            <P>You may upload supported files associated with papers.</P>
            <P>Attachments are stored in private storage associated with your account.</P>
            <P>
              PaperLume's AI features do <strong>not</strong> send uploaded attachment files to any
              AI provider.
            </P>

            <Subheading>AI usage records</Subheading>
            <P>
              When you use an AI-assisted feature and PaperLume sends a request to an AI provider,
              PaperLume keeps an internal record of that request linked to your account. The record
              includes:
            </P>
            <Bullets>
              <li>the date and time of the request;</li>
              <li>which AI-assisted feature was used;</li>
              <li>the AI provider and AI model selected for the request;</li>
              <li>whether the request succeeded;</li>
              <li>token counts reported by the AI provider, when available; and</li>
              <li>
                where one can be calculated, an estimate of the request's cost at the AI provider's
                published standard prices.
              </li>
            </Bullets>
            <P>
              The record does not include the content sent to the AI provider or the AI-generated
              result.
            </P>
            <P>
              PaperLume uses these records to measure the usage and reliability of its AI-assisted
              features and to estimate provider costs. The cost estimate is for PaperLume's
              internal operational accounting, is not an invoice or a record of actual charges, and
              is not a charge to you.
            </P>
            <P>
              These records are stored in PaperLume's Supabase database. PaperLume does not send
              these internal records to a separate analytics service.
            </P>
          </Section>

          <Section id="browser-storage" title="3. Browser storage and cookies">
            <P>
              PaperLume uses browser storage required to operate the service and remember user
              preferences.
            </P>
            <P>This includes:</P>
            <Bullets>
              <li>authentication-session information stored through Supabase Auth;</li>
              <li>local interface preferences; and</li>
              <li>a limited functional cookie used to remember certain interface state.</li>
            </Bullets>
            <P>
              PaperLume does <strong>not currently use</strong> third-party advertising cookies,
              behavioral advertising, fingerprinting, or application analytics services.
            </P>
          </Section>

          <Section id="chrome-extension" title="4. PaperLume Chrome extension">
            <P>
              The PaperLume Chrome extension has a narrow purpose: to detect a supported
              scholarly-paper identifier from the page you are viewing and open PaperLume so that you
              can choose whether to import the paper.
            </P>
            <P>
              The extension examines the current tab only when you explicitly activate PaperLume from
              your browser toolbar. It does not continuously monitor your browsing activity and does
              not run a background content script. Chrome grants the extension temporary access to
              the active tab in response to your click. That temporary access is revoked when the tab
              navigates to a different website origin or when the tab is closed.
            </P>
            <P>
              When you activate the extension, it first reads the{" "}
              <strong>URL of the currently active browser tab</strong> to determine whether it
              contains a supported PubMed or DOI pattern. If the URL itself identifies a supported
              paper, the extension does not inspect the page for DOI metadata.
            </P>
            <P>
              If the URL of an ordinary web page does not identify a supported paper, the extension
              then checks metadata in that page's header for a DOI. It recognizes only four standard
              DOI metadata names: “citation_doi,” “dc.identifier,” “dc.identifier.doi,” and
              “prism.doi.” It uses the content value only when a metadata element matches one of
              those names. This check runs only in the main page frame and does not inspect the
              contents of embedded frames.
            </P>
            <P>
              Not every website publishes this metadata, and the extension does not use the page
              title or other page content as a fallback, so it cannot identify a paper on every page.
            </P>
            <P>
              The extension processes the active-tab URL and, when necessary, the matching DOI
              metadata locally and transiently while determining the paper identifier. It does not
              persist that information, and opening the extension does not automatically transmit it
              to PaperLume.
            </P>
            <P>It does not:</P>
            <Bullets>
              <li>maintain a browsing-history database;</li>
              <li>
                read article or body text, the page title, abstracts, author names, links, form
                contents, or iframe contents;
              </li>
              <li>
                use the content values of page metadata other than the supported DOI metadata
                described above;
              </li>
              <li>read website cookies or authentication tokens;</li>
              <li>store the active-tab URL or the DOI metadata it reads from the page;</li>
              <li>use background content scripts; or</li>
              <li>
                directly transmit the active-tab URL or webpage content to PaperLume, except
                for the detected identifier value described below when you choose to continue.
              </li>
            </Bullets>
            <P>
              If you choose to continue, the extension opens the PaperLume web application and
              provides only the detected identifier type and value, such as a PMID or DOI.
            </P>
            <P>Nothing is sent to PaperLume merely because you open the extension.</P>
            <P>
              Authentication and the actual import take place in the PaperLume web application.
            </P>
            <P>
              PaperLume uses information accessed by the Chrome extension only in accordance with the
              Chrome Web Store User Data Policy, including its Limited Use requirements.
            </P>
          </Section>

          <Section id="how-we-use-information" title="5. How we use information">
            <P>We process information to:</P>
            <Bullets>
              <li>create and authenticate accounts;</li>
              <li>operate and maintain your research library;</li>
              <li>retrieve publication metadata;</li>
              <li>provide Projects, Tags, search, filtering, and organization features;</li>
              <li>store attachments;</li>
              <li>enforce service quotas and technical limits;</li>
              <li>generate AI-assisted results when requested;</li>
              <li>
                measure the usage and reliability of AI-assisted features and estimate provider
                costs;
              </li>
              <li>send account-related transactional email;</li>
              <li>maintain service security and reliability;</li>
              <li>troubleshoot technical problems; and</li>
              <li>respond to support and privacy requests.</li>
            </Bullets>
            <P>
              PaperLume does <strong>not currently sell personal information</strong>.
            </P>
            <P>
              We do not currently use user information for targeted advertising or cross-service
              behavioral advertising.
            </P>
          </Section>

          <Section
            id="gemini-free-tier"
            title="6. AI providers — what is sent, and to whom"
          >
            <P>
              PaperLume's AI-assisted features are provided by third-party AI providers.{" "}
              <strong>
                Which provider receives your content depends on which AI model is selected for the
                request.
              </strong>{" "}
              PaperLume controls which models are available, and the available models may change.
            </P>
            <P>
              PaperLume <strong>may make</strong> AI models from{" "}
              <strong>Google (Gemini)</strong>, <strong>Anthropic (Claude)</strong>, and{" "}
              <strong>OpenAI</strong> available. Which providers and models are available may
              change, and not every provider named here is necessarily available to you at any
              given time. The data-processing terms that apply to a request are the terms of the
              provider whose model was selected, and they are{" "}
              <strong>not the same across providers</strong>. Each provider is described separately
              below.
            </P>
            <P>
              What PaperLume sends does not change when the model changes. The two AI-assisted
              features send the same fields to whichever provider is selected:
            </P>

            <Subheading>Paper analysis</Subheading>
            <P>When you request AI analysis of a paper, PaperLume may send the paper's:</P>
            <Bullets>
              <li>title; and</li>
              <li>abstract</li>
            </Bullets>
            <P>to the selected AI provider.</P>

            <Subheading>Project and Tag suggestions</Subheading>
            <P>When you request AI-assisted organization suggestions, PaperLume may send:</P>
            <Bullets>
              <li>the paper title;</li>
              <li>abstract;</li>
              <li>keywords;</li>
              <li>study type;</li>
              <li>names of your existing Projects;</li>
              <li>Project descriptions, where present; and</li>
              <li>names of your existing Tags.</li>
            </Bullets>
            <P>
              The organization-suggestion request does not intentionally include your email address,
              authentication credentials, uploaded attachment files, internal user ID, or unrelated
              papers.
            </P>
            <P>
              <strong>
                When you select a model from Google, Anthropic, or OpenAI, the research content
                described above is transmitted to that model's provider.
              </strong>{" "}
              PaperLume does not send your uploaded attachment files to any AI provider.
            </P>

            <Subheading>Google Gemini — how Google may use Free-tier data</Subheading>
            <P>
              PaperLume uses the{" "}
              <strong>Free / Unpaid tier of the Google Gemini API</strong> for Gemini models.
            </P>
            <P>
              PaperLume currently uses Google's <strong>Unpaid Services</strong>, not Gemini's paid
              API tier.
            </P>
            <P>
              Under Google's current terms for Unpaid Services, Google may use submitted content and
              generated responses to provide, improve, and develop Google products, services, and
              machine-learning technologies.
            </P>
            <P>
              Google also states that human reviewers may read, annotate, and process API inputs and
              outputs.
            </P>
            <P>
              Google instructs developers not to submit sensitive, confidential, or personal
              information to its Unpaid Services.
            </P>
            <P>For that reason:</P>
            <blockquote className="mt-4 rounded-md border-l-4 border-primary bg-muted p-4 leading-7">
              <strong>
                Do not use PaperLume's AI features with personal, sensitive, confidential,
                proprietary, unpublished, or otherwise private information while PaperLume uses
                Gemini's Free tier.
              </strong>
            </blockquote>
            <P>
              PaperLume's non-AI research-library and organizational functions may be used without
              requesting Gemini-powered analysis.
            </P>
            <P>
              If PaperLume later moves its production AI integration to Gemini's paid API services,
              we will update this Privacy Policy to reflect the data-processing terms that actually
              apply at that time.
            </P>

            <Subheading>Geographic limitation of the current AI beta</Subheading>
            <P>
              Google's current terms require developers making Gemini-powered API clients available
              to users in the European Economic Area, Switzerland, or the United Kingdom to use Paid
              Services.
            </P>
            <P>
              Accordingly, PaperLume's current Free-tier Gemini functionality is{" "}
              <strong>not intended for users in those regions</strong>.
            </P>

            <Subheading>Anthropic (Claude) — how Anthropic may use API data</Subheading>
            <P>
              When a Claude model is selected, PaperLume sends the request to the{" "}
              <strong>Anthropic API</strong> as a commercial API customer. Anthropic's commercial
              terms are <strong>not the same</strong> as Google's Free-tier terms, and the Free-tier
              warning above does not describe Anthropic.
            </P>
            <P>
              Anthropic states that it will{" "}
              <strong>not, by default, use inputs or outputs from its commercial products</strong>{" "}
              — including the Anthropic API — to train its models, and that it uses them for
              training only where a customer explicitly submits feedback or otherwise chooses to
              allow it. PaperLume does not submit your content to Anthropic as feedback.
            </P>
            <P>
              Anthropic states that it automatically deletes API inputs and outputs within{" "}
              <strong>30 days</strong> of receipt or generation. That 30-day practice is{" "}
              <strong>not an absolute ceiling</strong> — Anthropic publishes exceptions to it:
            </P>
            <Bullets>
              <li>
                where a service or feature under the customer's own control retains data for longer;
              </li>
              <li>where a different retention arrangement has been separately agreed;</li>
              <li>where Anthropic needs to retain data longer to enforce its Usage Policy;</li>
              <li>where retention is required by law.</li>
            </Bullets>
            <P>
              In particular, Anthropic's current published practice is that content{" "}
              <strong>flagged as violating its Usage Policy may be retained for up to two years</strong>,
              with the associated trust-and-safety classification scores retained for longer. Where
              its contract with a customer permits it, Anthropic may also anonymize that customer's
              data for research or statistical purposes and retain the anonymized information for
              longer than the ordinary window.
            </P>
            <P>
              These are stated practices with exceptions, not a guarantee. PaperLume{" "}
              <strong>does not promise that Anthropic retains nothing</strong>, and does{" "}
              <strong>not</strong> claim to have a zero-retention arrangement with Anthropic.
              Unless this Privacy Policy states otherwise, you should assume that Anthropic's
              ordinary API retention practices described above apply.
            </P>

            <Subheading>Anthropic Covered Models, including Claude Opus 5.6</Subheading>
            <P>
              Anthropic designates some of its models as <strong>Covered Models</strong> and applies
              additional data-retention and safety-review terms to them. Anthropic currently lists{" "}
              <strong>Claude Opus 5.6</strong> as a Covered Model. Anthropic states that these terms
              apply only to the models it lists, and that its other models continue to operate under
              the customer's existing agreement and retention settings described above.
            </P>
            <P>
              When a request is processed by Claude Opus 5.6 or another model that Anthropic lists
              as a Covered Model, Anthropic states that the following terms apply{" "}
              <strong>in addition to</strong> the practices described above:
            </P>
            <Bullets>
              <li>
                <strong>30 days is a minimum, not a maximum.</strong> Prompts and outputs are
                retained for <strong>at least 30 days</strong> and then automatically deleted,
                unless they are subject to a safety investigation or Anthropic is legally required
                to keep them.
              </li>
              <li>
                <strong>Automated safety review.</strong> Retained prompts and outputs are assessed
                by automated safety systems designed to flag harmful content.
              </li>
              <li>
                <strong>The exceptions above still apply.</strong> These terms do not replace the
                exceptions described above, including the longer retention of content flagged as
                violating Anthropic's Usage Policy and retention required by law.
              </li>
              <li>
                <strong>Training.</strong> Anthropic states that data it retains is never used for
                model training without the customer's express permission.
              </li>
            </Bullets>
            <P>
              Anthropic states that zero data retention is not available where Covered Models can be
              used, except under separate arrangements for eligible organizations. PaperLume does{" "}
              <strong>not</strong> claim to have any such arrangement with Anthropic. When a request
              is processed by a Covered Model, you should assume that the Covered Model retention
              and review described here apply.
            </P>
            <P>
              If Claude Opus 5.6 replaces a Claude model you have chosen, PaperLume may move your
              saved choice to Claude Opus 5.6, and the Covered Model terms then apply to your later
              requests. Where your account can choose a model, you can change that choice in
              Settings at any time.
            </P>

            <Subheading>OpenAI — how OpenAI may use API data</Subheading>
            <P>
              When an OpenAI model is selected, PaperLume sends the request to the{" "}
              <strong>OpenAI API</strong>. PaperLume does{" "}
              <strong>not</strong> use the consumer ChatGPT product, and consumer ChatGPT terms do
              not apply to these requests.
            </P>
            <P>
              PaperLume sends stateless requests to OpenAI's Responses API. Each request is
              self-contained: PaperLume does not send prior requests, conversation history, or
              references to earlier responses.
            </P>
            <P>
              PaperLume explicitly sets <code>store: false</code> on every request, which instructs
              OpenAI not to retain the response object for later retrieval.
            </P>
            <P>
              Under OpenAI's current API terms, OpenAI{" "}
              <strong>
                does not use API inputs or outputs to train or improve its models by default
              </strong>
              , unless the API organization explicitly opts in to sharing data.
            </P>
            <P>
              <strong>
                Setting <code>store: false</code> is not the same as a blanket zero-retention
                promise.
              </strong>{" "}
              It controls whether OpenAI keeps the response object for later retrieval. It does not
              switch off OpenAI's separate abuse monitoring.
            </P>
            <P>
              OpenAI states that abuse-monitoring logs are generated for API usage by default, that
              they <strong>may contain customer content</strong> such as prompts and responses along
              with metadata derived from it, and that they are normally retained for{" "}
              <strong>up to 30 days</strong>. OpenAI states that they may be retained longer where
              doing so is <strong>required by law</strong>, or is{" "}
              <strong>
                reasonably necessary to protect OpenAI's services or any third party from harm
              </strong>
              .
            </P>
            <P>
              OpenAI offers approved controls that exclude customer content from those
              abuse-monitoring logs. The currently documented alternatives are{" "}
              <strong>Modified Abuse Monitoring</strong> and{" "}
              <strong>Zero Data Retention</strong>. Both require OpenAI's prior approval, eligibility
              and acceptance of additional requirements. Zero Data Retention additionally causes
              OpenAI to treat the request-level <code>store</code> setting as{" "}
              <code>false</code> at all times, which is why PaperLume sending{" "}
              <code>store: false</code> itself is not equivalent to having it.
            </P>
            <P>
              PaperLume does <strong>not</strong> claim to have either Modified Abuse Monitoring or
              Zero Data Retention with OpenAI. Unless and until this Privacy Policy says otherwise,
              you should assume that ordinary OpenAI abuse-monitoring retention applies.
            </P>
          </Section>

          <Section id="pubmed-ncbi" title="7. PubMed and NCBI">
            <P>
              PaperLume uses NCBI services to search PubMed and retrieve publication metadata.
            </P>
            <P>
              When you perform a PubMed search or request PubMed metadata, PaperLume may send NCBI:
            </P>
            <Bullets>
              <li>your search query;</li>
              <li>
                PMID, DOI, title, or other publication identifiers necessary for the request; and
              </li>
              <li>your NCBI API key, if you chose to provide one.</li>
            </Bullets>
            <P>
              NLM states that its services may automatically record usage information, including
              search terms and technical request information, and that it periodically deletes web
              logs.
            </P>
            <P>
              NCBI and NLM process such information according to their own policies and practices.
            </P>
          </Section>

          <Section id="crossref" title="8. Crossref">
            <P>PaperLume may use Crossref to retrieve scholarly-publication metadata.</P>
            <P>A Crossref lookup may contain information such as a DOI or publication title.</P>
            <P>
              Crossref states that its API logs may contain request information and network
              information associated with the request, and that its API logs are deleted after{" "}
              <strong>three months</strong>.
            </P>
            <P>
              PaperLume's Crossref requests are made through backend infrastructure rather than
              directly from your browser.
            </P>
          </Section>

          <Section id="supabase" title="9. Supabase">
            <P>
              PaperLume uses <strong>Supabase</strong> to provide:
            </P>
            <Bullets>
              <li>authentication;</li>
              <li>database services;</li>
              <li>backend processing; and</li>
              <li>private file storage.</li>
            </Bullets>
            <P>
              PaperLume's current primary Supabase project is hosted in{" "}
              <strong>Mumbai, India</strong>.
            </P>
            <P>
              Your account information, research library, and attachment-related data may therefore
              be stored or processed in India through Supabase infrastructure and authorized service
              providers.
            </P>
            <P>
              PaperLume currently uses the <strong>Supabase Free tier</strong>.
            </P>
            <P>
              Access to PaperLume's database is protected through authentication and database Row
              Level Security rules intended to prevent users from accessing other users' records.
            </P>
            <P>
              Attachments are stored in private storage with account-scoped access controls.
            </P>
            <P>
              These measures do not mean that PaperLume is end-to-end encrypted or that authorized
              service administration can never access stored information.
            </P>
          </Section>

          <Section id="vercel" title="10. Vercel">
            <P>
              PaperLume uses <strong>Vercel</strong> to host and deliver the PaperLume web
              application.
            </P>
            <P>
              Vercel may process technical and operational information necessary to host and serve
              the application, including network and deployment-related information.
            </P>
            <P>
              PaperLume currently uses Vercel's <strong>Hobby plan</strong> during its
              pre-commercial development and beta phase.
            </P>
            <P>
              We have{" "}
              <strong>
                opted out of Vercel's optional use of Hobby-plan customer content for AI or
                model-training purposes
              </strong>
              .
            </P>
            <P>
              PaperLume does not intentionally send users' research-library contents to Vercel for AI
              analysis.
            </P>
            <P>
              PaperLume intends to move to an appropriate commercial hosting plan before commercial
              operation.
            </P>
          </Section>

          <Section id="resend" title="11. Transactional email and Resend">
            <P>
              PaperLume uses <strong>Resend</strong>, through its authentication infrastructure, to
              send transactional account emails such as:
            </P>
            <Bullets>
              <li>account verification messages; and</li>
              <li>password-reset messages.</li>
            </Bullets>
            <P>To deliver these emails, Resend may process:</P>
            <Bullets>
              <li>your email address;</li>
              <li>the content of the transactional message; and</li>
              <li>delivery and technical metadata associated with the message.</li>
            </Bullets>
            <P>
              Resend states that relevant customer data may be stored or processed in the{" "}
              <strong>United States</strong>.
            </P>
            <P>
              Resend currently states that email and log data for its Free, Pro, and Scale plans is
              retained for approximately <strong>30 days</strong>.
            </P>
          </Section>

          <Section id="international-processing" title="12. International processing">
            <P>
              PaperLume is operated from <strong>Israel</strong>, but some of the service providers
              used to operate PaperLume process information in other countries.
            </P>
            <P>For example:</P>
            <Bullets>
              <li>
                Supabase's primary PaperLume project is hosted in <strong>India</strong>;
              </li>
              <li>
                Resend processes relevant email-related information in the{" "}
                <strong>United States</strong>;
              </li>
              <li>Vercel operates infrastructure in the United States and other locations; and</li>
              <li>
                Google may process Gemini-related information in locations where Google and its
                service providers operate; and
              </li>
              <li>
                Anthropic and OpenAI may process AI request information in locations where they and
                their service providers operate, including the United States.
              </li>
            </Bullets>
            <P>Your information may therefore be processed outside Israel.</P>
          </Section>

          <Section id="retention" title="13. Retention">
            <P>
              PaperLume does not currently apply a single fixed automatic expiration period to
              ordinary research-library information.
            </P>
            <P>
              Your papers, notes, Projects, Tags, preferences, and other library information are
              generally retained until:
            </P>
            <Bullets>
              <li>you delete the relevant information; or</li>
              <li>you delete your PaperLume account.</li>
            </Bullets>
            <P>
              AI usage records described in Section 2 are kept for as long as your PaperLume account
              exists and are deleted when your account is deleted.
            </P>
            <P>
              Some temporary, technical, or browser-stored information may expire earlier.
            </P>
            <P>
              Third-party service providers may separately retain logs, backups, API requests,
              email-delivery records, or other operational information according to their own
              retention practices.
            </P>
            <P>For example:</P>
            <Bullets>
              <li>Crossref states that its API logs are deleted after three months;</li>
              <li>
                Resend currently states that ordinary email and log data on its Free, Pro, and Scale
                plans is retained for approximately 30 days; and
              </li>
              <li>
                NLM states that it periodically deletes its web logs without publishing one universal
                fixed retention period.
              </li>
            </Bullets>
            <P>
              Information submitted to an AI provider is retained by that provider under its own
              terms, which differ by provider and are described in Section 6. In particular,
              information submitted through Gemini's current Free tier may be retained and used by
              Google under the Free-tier terms described there, while Anthropic and OpenAI state
              shorter default retention periods for API data, subject to the exceptions described in
              that section. For models that Anthropic lists as Covered Models, such as Claude Opus
              5.6, Anthropic states a minimum retention period of 30 days rather than a maximum, as
              also described in that section.
            </P>
          </Section>

          <Section id="deletion" title="14. Deleting your information and account">
            <P>PaperLume provides self-service account deletion.</P>
            <P>
              When account deletion succeeds, PaperLume removes the active PaperLume authentication
              account and associated user-owned application records.
            </P>
            <P>
              PaperLume's deletion process also attempts to remove attachment files stored within
              that account's storage namespace.
            </P>
            <P>
              Deleting a PaperLume account cannot necessarily delete information that has already
              been transmitted to independent third-party providers.
            </P>
            <P>
              For example, Google, NCBI, Crossref, Resend, Supabase, or infrastructure providers may
              retain logs, backups, or other records according to their own terms, retention
              practices, or legal obligations.
            </P>
            <P>
              PaperLume currently has{" "}
              <strong>no active billing integration and no current user billing records</strong>.
            </P>
            <P>For assistance with deletion or another privacy request, contact:</P>
            <p className="mt-4 leading-7">
              <PrivacyEmail />
            </p>
          </Section>

          <Section id="access-and-export" title="15. Access, correction, and data export">
            <P>
              Subject to applicable law, you may have rights concerning information about you,
              including rights to request access, correction, deletion, or information about how
              your personal information is processed.
            </P>
            <P>
              PaperLume also provides an account-data export feature for supported account and
              research-library information.
            </P>
            <P>
              For security reasons, an optional NCBI/PubMed API key is not included in that
              account-data export.
            </P>
            <P>
              AI usage records described in Section 2 are not included in the account-data export.
              Subject to applicable law, you may contact us to request access to information about
              you contained in those records.
            </P>
            <P>Privacy requests may be sent to:</P>
            <p className="mt-4 leading-7">
              <PrivacyEmail />
            </p>
          </Section>

          <Section id="security" title="16. Security">
            <P>
              PaperLume uses technical safeguards intended to reduce unauthorized access to
              information.
            </P>
            <P>These currently include measures such as:</P>
            <Bullets>
              <li>encrypted HTTPS connections;</li>
              <li>authenticated access;</li>
              <li>database Row Level Security;</li>
              <li>private attachment storage;</li>
              <li>user-scoped authorization controls; and</li>
              <li>narrowly scoped Chrome-extension permissions.</li>
            </Bullets>
            <P>No online service can guarantee absolute security.</P>
            <P>
              PaperLume does <strong>not</strong> claim that:
            </P>
            <Bullets>
              <li>its research library is end-to-end encrypted;</li>
              <li>the service is immune from security incidents; or</li>
              <li>the service operator can never access stored information.</li>
            </Bullets>
          </Section>

          <Section id="children" title="17. Children">
            <P>
              PaperLume is intended only for people <strong>18 years of age or older</strong>.
            </P>
            <P>We do not knowingly offer PaperLume to children under 18.</P>
            <P>
              If you believe that a person under 18 has created a PaperLume account or provided
              personal information through the service, contact:
            </P>
            <p className="mt-4 leading-7">
              <PrivacyEmail />
            </p>
          </Section>

          <Section id="advertising-and-analytics" title="18. Advertising, analytics, and sale of information">
            <P>PaperLume does not currently:</P>
            <Bullets>
              <li>sell personal information;</li>
              <li>operate an advertising network;</li>
              <li>use personal information for targeted advertising;</li>
              <li>use third-party application analytics to profile users; or</li>
              <li>use browser fingerprinting for behavioral tracking.</li>
            </Bullets>
            <P>
              If these practices materially change in the future, this Privacy Policy will be updated
              as required before or when those new practices are introduced.
            </P>
          </Section>

          <Section id="changes" title="19. Changes to this Privacy Policy">
            <P>PaperLume is under active development.</P>
            <P>We may update this Privacy Policy when:</P>
            <Bullets>
              <li>PaperLume features change;</li>
              <li>service providers change;</li>
              <li>data-processing practices change;</li>
              <li>PaperLume moves from free infrastructure to paid production services;</li>
              <li>PaperLume becomes commercially available; or</li>
              <li>applicable legal requirements change.</li>
            </Bullets>
            <P>
              The effective date at the top of this Privacy Policy will be updated when the policy
              changes.
            </P>
            <P>The current version will be available at:</P>
            <p className="mt-4 leading-7">
              <a
                href={CANONICAL_URL}
                className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80"
              >
                {CANONICAL_URL}
              </a>
            </p>
          </Section>

          <Section id="contact" title="20. Contact">
            <P>PaperLume is operated by:</P>
            <address className="mt-4 not-italic leading-7">
              <strong>Maor Pichadza</strong>
              <br />
              Operating under the business name <strong>MutriSport</strong>
              <br />
              <strong>Israel</strong>
            </address>
            <P>Privacy, data-protection, and account-related requests:</P>
            <p className="mt-4 leading-7">
              <PrivacyEmail />
            </p>
          </Section>
        </article>
      </main>
    </div>
  );
};

export default Privacy;
