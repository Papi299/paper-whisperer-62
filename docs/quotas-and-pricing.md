# Quotas and Pricing (MVP Baselines)

> **Launch implementation paused (C27, 2026-07-24).** These plan and pricing baselines remain valid **future-facing** planning, but public-launch/commercial-launch **implementation** is paused by owner decision. This document is **not** the active next engineering plan and does not authorize paywall, pricing-enforcement or billing work; the active priority is feature and workflow development. Reactivation requires a new explicit owner decision. See [decisions-and-triggers.md](decisions-and-triggers.md) C27.
>
> **Status: MVP baselines with instrumentation requirement, not final commitments.** Every numeric value below is an **approved starting point** for implementation. Each value must be wired with telemetry from day one of the closed beta so it can be validated against real usage, AI cost, conversion, and abuse signals before it is treated as permanent. Do not surface specific numbers in marketing copy outside the planned MVP pricing page until they are explicitly ratified post-beta. **No commercial functionality is implemented today.**
>
> **Strategy pivot (2026-05-21).** The prior framing (Core / AI tiers, 7-day time-based trial, single-user-only) has been superseded by a **web-first Product-Led Growth (PLG)** model with a **Free forever** tier (AI teaser), **Pro / Researcher** as the primary paid SKU, and **Labs / Teams** as a future B2B "Coming Soon / Contact Sales" tier. See the C7–C16 entries in [`decisions-and-triggers.md`](decisions-and-triggers.md).
>
> **Billing-provider pivot (2026-05-21).** The earlier "Stripe-first" billing direction (C8) was **superseded by C17 — Merchant of Record (MoR)-first**. **Provider selection (2026-05-21, C18): Paddle.** Lemon Squeezy is retained as a fallback only and would be reconsidered if Paddle onboarding fails or Paddle materially changes policy. **The numbers in this document are unchanged.** The $15 / month Pro baseline, the Free / Pro / Labs-Teams cap structure, and the instrumentation requirements remain authoritative. Paddle's fee schedule may affect margin review post-pilot, but does **not** move the MVP baselines before real beta data justifies a change.

---

## 1. The pivot in one paragraph

There is **no 7-day time-based trial** in MVP. There is **no paid AI-free Core tier** in MVP. The freemium model **is** the trial: Free forever creates habit formation, the AI teaser (15 lifetime calls) is the upgrade lever, and Pro / Researcher is the primary self-serve paid tier at an MVP baseline of $15 / month. A Labs / Teams tier is shown on the marketing site as **Coming Soon / Contact Sales** for lead capture and price anchoring; it is **not self-serve in MVP** and **must not be sold** until the underlying multi-user / shared-libraries architecture exists.

---

## 2. Plan structure

Three tiers. One is the entry funnel, one is the primary paid SKU, one is a roadmap signal.

| Tier | Status | Price (MVP baseline) | Paper limit | Storage | AI quota | Key features | Notes |
|---|---|---|---|---|---|---|---|
| **Free** | MVP, self-serve | $0 forever | 1,500 | 500 MB | **15 lifetime** AI calls | Core library, identifier + file imports, search, filters, projects, tags, notes, saved searches / filter presets, exports, attachments (within cap), **Keyword Pool** | PLG entry point + AI teaser. Excludes Synonyms / Exclusions (Pro-only). |
| **Pro / Researcher** | MVP, self-serve | **$15 / month** | 10,000 | 2 GB | **350 / month** | Everything in Free, plus **Synonyms pool** + **Exclusions pool**, full monthly AI quota | Primary monetization tier. Sold via Paddle hosted Checkout (C18). Annual cadence at a discount in scope if cheap with Paddle; otherwise fast-follow. |
| **Labs / Teams** | **Roadmap — "Coming Soon" / "Contact Sales" only. NOT self-serve.** | $99–$149 / month baseline range, **up to 5 seats** | unlimited | 10 GB | TBD (likely team-level pool) | Future: shared libraries, seats, owner / admin roles, invitations, team-level entitlements, possible SSO | Not sellable until shared-libraries + seat-management architecture exists. Lead capture + price anchoring only. |

### Free tier — feature inclusions and exclusions

The Free tier exists to let a serious user **build a working library** and form the habit of using Paper Whisperer for their research. It is not a gimmick or a marketing decoration.

**Free includes:**
- All core organization features: papers, projects, tags, notes, exports, filter presets.
- All search modes (short, FTS, quoted-phrase, `Matched in:` attribution).
- Identifier import (PMID + DOI) and file import (CSV / RIS / BibTeX).
- Attachments / PDF storage (within the 500 MB cap).
- **Keyword Pool** (manual term curation).
- A small lifetime AI taste (15 calls total, from sign-up until upgrade) so the user can try the analyze flow on a few of their own papers without committing.

**Free excludes (intended as Pro-only premium taxonomy):**
- **Synonyms pool.**
- **Exclusions pool.**

Both Synonyms and Exclusions are currently user-accessible features in the codebase. **Gating them by entitlement is a launch blocker** before paid beta; until the gate is wired, a Free user can use the full taxonomy and there is no reason to upgrade. The gate lives server-side at the relevant RPC and is mirrored client-side as feature visibility, per [commercial-architecture.md §2.3](commercial-architecture.md).

### Pro tier — what it adds

- The remaining premium taxonomy features (Synonyms + Exclusions).
- A real monthly AI quota (350 / month at MVP baseline) instead of the 15-lifetime taste.
- Larger storage and paper caps that reflect the working volume of an active researcher rather than the demo volume of someone evaluating.
- Eligibility for **future** add-on AI credit packs (see §6) so a researcher doesn't get hard-blocked mid-project.
- **AI model selection** (C33) — the ability to choose which AI model Paperlume uses, currently between the **seven** selectable models in the catalog: **Gemini 3.5 Flash**, **Gemini 3.6 Flash**, **Gemini 3.7 Flash**, **Gemini 3.8 Flash**, **Claude Sonnet 5.6**, **Claude Opus 5.6** and **GPT-6.2 Sol** (C59's Phase-D cutover `20261001092335`, live 2026-10-01, retired Claude Sonnet 5 and GPT-5.6 Terra and opened Claude Sonnet 5.5, Claude Opus 5.5 and GPT-6.1 Sol; the cutover `20261220215316`, applied 2026-12-21, replaced GPT-6.1 Sol with GPT-6.2 Sol; the cutover `20261224120807`, applied 2026-12-24, opened Claude Sonnet 5.6 and Claude Opus 5.6, moved the saved 5.5 preferences onto them and retired both 5.5 rows in place; **planned** (C64): a Hydrogen-only cutover that leaves four — **Gemini Hydrogen**, Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol — and retires the four Gemini Flash rows and the staged Gemini Helium; *historically*, Gemini 3.7 and 3.8 were added by AI-MODEL-SELECTION-001D, C35 — a catalog migration only, applied to Production on 2026-09-03 — and neither that change nor any since altered a plan price, AI quota, user limit or provider billing configuration). **Status: fully implemented — server-side enforcement and the Settings control.** The entitlement, model catalog and per-user preference are enforced server-side (`user_entitlements.ai_model_selection_enabled`, active/trialing status required), and since AI-MODEL-SELECTION-001B `analyze-paper` and `suggest-paper-organization` **re-check that entitlement on every operation and route the provider call to a valid saved preference**. Users who are not entitled, have no preference, hold a dormant preference after a downgrade, or whose saved model has been retired (`enabled = false`) all continue on the system default `GEMINI_MODEL`; so does any caller whose model-selection metadata cannot be read, which fails closed to the default rather than to an error. **AI-MODEL-SELECTION-001C adds the Settings control**: an entitled user can follow Paperlume's default, pin any model in the catalog, or return to the default. The control is catalog-driven and holds no model list of its own, which is why C35 added two models with no frontend change at all. The UI gate is the same server capability (`canSelectAiModel`), never a plan name, and saving goes only through `set_current_user_ai_model` / `clear_current_user_ai_model`. A non-entitled user sees a read-only "Paperlume is using its default model" state with **no upgrade, checkout or pricing affordance** — the capability is gated, but nothing in the product implies a purchase flow exists. Paperlume's current system default is **Gemini 3.5 Flash**, resolved server-side from `GEMINI_MODEL` (C34); "no preference" follows that default, while an explicit pin stays put if the default later moves. **Planned** (C64): the default moves to **Gemini Hydrogen** before that cutover ([deployment.md](deployment.md) §19.4). Model choice is **not** metered separately: every catalog model draws on the one `ai_analysis` allowance, none changes any quota number, and a preference that cannot be honoured neither consumes nor refunds anything extra. Selecting a model costs no additional provider credential and no separate quota charge — each provider family is served by the one server-side credential it already has (Google for the Gemini rows, Anthropic for the Claude rows, OpenAI for GPT-6.2 Sol), and model selection introduces none of its own. Adding 3.7 and 3.8 changed **no** plan price, AI quota, user limit or provider billing configuration, and implies nothing about Google's paid tier.

### Labs / Teams tier — what it is and is not

**What it is, today:** A row on the marketing pricing page that reads "Labs / Teams — Coming Soon — Contact Sales". A lead-capture form that emails the owner. A signal to academic labs, clinical research groups, and dietitian / clinician teams that the product has an institutional path.

**What it is not, today:** Sellable. A real SKU on any billing provider. A live entitlement.

**What it requires before it can be sold:**
- Shared libraries (multiple users on the same paper library).
- Seat management (owner + member roles, invitations, removal).
- Team-level entitlements (`team_entitlements` table or similar; the `user_id`-keyed `user_entitlements` shape doesn't fit).
- Audit log of team actions.
- Likely SSO for institutional buyers.

Each of those is a multi-PR effort. The current single-user codebase partitions every user-scoped table on `user_id` and the RLS scheme is built around that assumption; adding shared libraries is the largest single piece of post-MVP work.

**Pricing of Labs / Teams is a baseline range, not a quote.** $99 – $149 / month for up to 5 seats is the documented anchor range; the final number will be back-solved from team-cost modelling, customer interviews, and the AI-cost data we will have by then.

---

## 3. MVP baseline vs final pricing

The numbers in §2 are **MVP baselines**. The decision to ship with these specific values is approved; the decision that these values are permanent is **not**.

What "MVP baseline" means concretely:

- The closed beta and the closed paid pilot ship at these prices and quotas.
- The marketing pricing page uses these prices and quotas at launch.
- The instrumentation requirements in §4 are mandatory from day one of the closed beta.
- After 60–90 days of pilot data, the values are re-evaluated against:
  - Real Gemini cost per call (input + output tokens at observed abstract length).
  - Real storage usage per user.
  - Real paper count per user (does the Pro 10,000 cap actually bind for anyone?).
  - Real conversion from Free to Pro at various AI-teaser exhaustion points.
  - Real abuse signals (users hammering the AI quota, multiple-account behavior).
- Any change to these numbers post-launch must be documented as a dated decision in [decisions-and-triggers.md](decisions-and-triggers.md) and must be reflected here in the same PR.

---

> **Server-side enforcement status (2026-05-21).** The AI quota values above are now backed by **server-side enforcement** inside the `analyze-paper` Edge Function via the `consume_ai_quota` / `refund_ai_quota` SECURITY DEFINER RPCs (`20260521020000_add_ai_quota_rpcs.sql`). `suggest-paper-organization` uses the same two. Ask PaperLume (C66, prepared, not deployed) uses the same unit: one for a message that gets an answer ([ask-paperlume-service.md](ask-paperlume-service.md) §8). The **storage quota** values are now backed by server-side enforcement via the BEFORE INSERT / AFTER DELETE triggers on `paper_attachments` and the new `user_storage_usage` table (`20260521030000_harden_attachment_privacy_and_storage_quota.sql`). The `attachments` Storage bucket has been **private with owner-scoped SELECT** since `20260327100000_private_attachments_bucket.sql` (retro-documented in `migration-history.md`). Paper-count limits remain client-side-only for now (low priority; the `safe_bulk_insert_papers` RPC can be extended in a small later PR if needed). Numeric values are unchanged. Paddle (C18) ingests subscription events through the future `paddle-webhook` Edge Function and writes to `subscriptions` + `subscription_events`; `user_entitlements` is recomputed from that — **the app does not call Paddle live during quota checks.**

## 4. Instrumentation requirements (mandatory before closed beta)

The schema, Edge Functions, and observability layer must track the following from day one. Without this telemetry, the §3 re-evaluation is impossible.

**Per-user usage metrics:**

- AI calls attempted (per call: `paper_id`, `user_id`, timestamp).
- AI calls successful (Gemini returned a parseable result).
- AI calls failed (Gemini error, parse failure, network failure — distinguish).
- AI quota-exhausted events (user hit `quota_exceeded` from `consume_ai_quota`).
- Storage used (bytes) per user, sampled from `usage_counters` on a daily cadence.
- Paper count per user, same cadence.
- Library age (days since sign-up) per user.
- Free → Pro upgrade events (`paddle-webhook` → `subscription_events`).
- Pro → cancel events.
- AI calls remaining at upgrade (how close to the wall does a converter typically get?).

**Per-call cost telemetry (recommended for the AI cost calibration):**

- Token count in (title + abstract length).
- Token count out (Gemini response length).
- Gemini API latency.
- Whether the response parsed cleanly.

Gemini does not currently bill per-token in a way visible at request time — the **estimated** cost per call is computed offline from observed token counts × the published rate per million tokens. Document the cost-estimation formula alongside the dashboard.

> **Status (verified 2026-09-17): per-call foundation implemented; schema and writer live in Production, collection live.** `AI-MULTI-PROVIDER-001D` (C42) records, per provider call, the provider-reported token counts, outcome, attempt count and a list-price cost estimate with its formula and rate snapshot, in `ai_provider_usage_events`. The table has been live in Production since 2026-09-13 (migration `20260913120000`), the Privacy Policy disclosure is published, and the writer went live with the Phase 6 deploy of both generation functions on 2026-09-17 ([deployment.md](deployment.md) §6.7). The bounded acceptance that followed demonstrated the accounting on real Gemini 3.5 Flash calls:
>
> - two successful calls carried provider-reported token usage and got exact list-price estimates (Analyze $0.001392, Suggest $0.0110505);
> - one Google HTTP 503 carried no usage, and it stayed **unknown** — NULL token fields, `usage_unavailable`, no estimate — rather than becoming zero;
> - quota behaved as before: the failed call was refunded, and telemetry changed no quota decision.
>
> What the records are, and are not:
>
> - The estimate is a **list-price estimate**, not a provider invoice or actual spend.
> - Unknown or unpriced usage is recorded as unknown, **never as zero**.
> - Telemetry changes nothing in PaperLume's quota accounting.
> - It records no latency and no per-user funnel metrics.
> - There is no dashboard.
>
> **Historical paid-provider list prices (`AI-MULTI-PROVIDER-001E`, verified 2026-09-17).** These two records were prepared **before any paid-provider request had been made**, so that the first one would be measured rather than guessed. Paid Production canaries followed on **2026-09-18**, and both models were selectable from 2026-09-19 until C59's Phase-D cutover **deleted their catalog rows on 2026-10-01**. The records are kept **solely so historical telemetry stays interpretable** — keeping a price record neither makes a model selectable nor routable, since the catalog is the allowlist. For the models users can choose today, see the current table below.
>
> | Model | Input | Cached input | Cache write | Output | Priced up to |
> |---|---|---|---|---|---|
> | `anthropic/claude-sonnet-5` | $2.00 / MTok | $0.20 / MTok | **unpriced** | $10.00 / MTok | no limit |
> | `openai/gpt-5.6-terra` | $2.00 / MTok | $0.20 / MTok | $2.50 / MTok | $12.00 / MTok | 272,000 input tokens |
>
> Two deliberate refusals to guess (C44): Anthropic publishes **two** cache-write rates ($2.50 for a 5-minute write, $4.00 for a 1-hour one) against a single summed usage field, so any positive Anthropic cache write is `unpriced` rather than priced at the cheaper rate; and an OpenAI request above 272K input tokens is `unpriced` rather than priced at the short-context rate, because OpenAI applies 2x input **and** 1.5x output to the whole request above that threshold. PaperLume requests no caching and its prompts sit far below the threshold, so both are correctness properties rather than expected cases.
>
> **Paid-model list prices of 2026-09-30 (`AI-MODEL-CATALOG-REFRESH-001A`, verified 2026-09-30; DEPLOYED 2026-10-01 in `analyze-paper` v34 / `suggest-paper-organization` v17, exercised by the Phase-C canaries, and the live paid options from the Phase-D cutover on 2026-10-01; GPT-6.1 Sol's catalog row was deleted on 2026-12-21).** Appended beside the two records above, which stay unchanged — and are **KEPT now that the Phase-D cutover has deleted their catalog rows**, because historical telemetry still names those models and telemetry has no foreign key to the catalog, so those past rows stay interpretable:
>
> | Model | Input | Cached input | Cache write | Output | Priced up to |
> |---|---|---|---|---|---|
> | `anthropic/claude-sonnet-5-5` | $2.00 / MTok | $0.20 / MTok | **unpriced** | $10.00 / MTok | no limit |
> | `anthropic/claude-opus-5-5` | $4.00 / MTok | $0.20 / MTok | **unpriced** | $20.00 / MTok | no limit |
> | `openai/gpt-6.1-sol` | $2.00 / MTok | $0.10 / MTok | $2.50 / MTok | $10.00 / MTok | 272,000 input tokens |
>
> The same two refusals apply. Anthropic still publishes two cache-write rates: $2.50 / $4 on Sonnet 5.5, $5 / $8 on Opus 5.5. Above 272K input tokens Sol moves the whole request to 2x input and cache rates and 1.5x output. Opus 5.5's cache-hit rate is Anthropic's published 0.05x, not the usual 0.1x.
>
> These rates reached the estimator when the generation functions were redeployed in Phase B on 2026-10-01 (`analyze-paper` v34, `suggest-paper-organization` v17), which is why the Phase-C canaries priced at `estimated` against the exact `…@2026-09-30` records rather than falling to `unpriced` ([deployment.md](deployment.md) §16.1).
>
> **`AI-MODEL-CATALOG-REFRESH-002A` (verified 2026-12-16; DEPLOYED 2026-12-17 in `analyze-paper` v37 / `suggest-paper-organization` v22).** Three records are appended and none is edited except for one end date:
>
> | Record | Input | Cached input | Cache write | Output | Priced up to |
> |---|---|---|---|---|---|
> | `anthropic/claude-sonnet-5-5@2026-10-06` (2026-10-06T10:00Z to 2026-10-08T12:00Z) | $2.00 / MTok | **unpriced** | **unpriced** | $10.00 / MTok | no limit |
> | `anthropic/claude-sonnet-5-5@2026-10-07` (from 2026-10-08T12:00Z) | $2.00 / MTok | $0.10 / MTok | **unpriced** | $10.00 / MTok | no limit |
> | `openai/gpt-6.2-sol@2026-12-16` | $2.00 / MTok | $0.10 / MTok | $2.50 / MTok | $10.00 / MTok | 272,000 input tokens |
>
> Anthropic cut Sonnet 5.5 cache reads to $0.10 on October 7, 2026 without publishing a time, so the `…@2026-09-30` record now ends where that day began anywhere, and the transitional record leaves only cache reads unpriced until it had ended everywhere (C44 addendum). Opus 5.5 is unchanged. GPT-6.2 Sol replaced GPT-6.1 Sol in the catalog on 2026-12-21 ([deployment.md](deployment.md) §17.3); both Sol records stay in the book, so GPT-6.1 Sol telemetry keeps the rates it was priced at. Above 272,000 input tokens OpenAI bills the whole request at $4.00 input, $0.20 cached input and $15.00 output; such a request is `unpriced`, never estimated at the standard rates. Its cache-write rate is the 30-minute rate, the only one PaperLume can trigger. These records have been in the estimator since both generation functions were deployed on 2026-12-17 (`AI-MODEL-CATALOG-REFRESH-002B`).
>
> **`ANTHROPIC-MODEL-UPGRADE-001B` (verified 2026-12-23; DEPLOYED 2026-12-23 in `analyze-paper` v38 / `suggest-paper-organization` v23).** Two records are appended, and no existing record is edited:
>
> | Record | Input | Cached input | Cache write | Output | Priced up to |
> |---|---|---|---|---|---|
> | `anthropic/claude-sonnet-5-6@2026-12-23` (from 2026-12-23T00:00Z) | $2.00 / MTok | $0.10 / MTok | **unpriced** | $10.00 / MTok | no limit |
> | `anthropic/claude-opus-5-6@2026-12-23` (from 2026-12-23T00:00Z) | $4.00 / MTok | $0.20 / MTok | **unpriced** | $20.00 / MTok | no limit |
>
> Anthropic prices both like their 5.5 predecessors. It publishes two cache-write rates, $2.50 / $4 on Sonnet 5.6 and $5 / $8 on Opus 5.6, so cache writes stay unpriced (C44). Cache hits are 0.05x the input rate, and the full 1M-token context is billed at standard rates. The records hold the global rates. US-only inference costs 1.1x, so a response that reports any other inference location is recorded as `estimated_lower_bound` (C42 addendum). The 5.5 records are unchanged and stay in the book. These records have been in the estimator since both generation functions were deployed on 2026-12-23 (`ANTHROPIC-MODEL-UPGRADE-001C`). All 11 canary events of 2026-12-24 were `estimated` against them and none `estimated_lower_bound`, so no call reported a non-global inference location; that does not establish the workspace's default location ([deployment.md](deployment.md) §18.2). Since the cutover of 2026-12-24 these are the Claude models users can choose.
>
> **`GEMINI-MODEL-UPGRADE-001A` (verified 2026-12-24; deployed 2026-12-25 in `analyze-paper` v40 and `suggest-paper-organization` v25).** Two records are appended, and no existing record is edited:
>
> | Record | Input | Cached input | Cache write | Output | Priced up to |
> |---|---|---|---|---|---|
> | `google/gemini-helium@2026-12-24` (from 2026-12-24T00:00Z) | $1.50 / MTok | $0.075 / MTok | **unpriced** | $7.50 / MTok | no limit |
> | `google/gemini-4-hydrogen@2026-12-24` (from 2026-12-24T00:00Z) | $1.50 / MTok | $0.075 / MTok | **unpriced** | $7.50 / MTok | no limit |
>
> Google publishes the same rates for both, with thinking tokens billed as output, and no prompt-size tier. Their requests turn cache writes off, because Google starts billing Gemini 4 cache writes at 1.25x the input rate on 2027-01-12 and reports no count for them. Google bills nothing for a blocked prompt or for a stop other than `STOP`, `MAX_TOKENS`, `CONTINUATION` or `SAFETY`, and only the input for `SAFETY`. For those outcomes the tokens are stored as reported and the estimate is `unpriced`, never the amount the tokens would have cost. The Gemini Flash records are unchanged: the 3.6/3.7/3.8 Flash rates still double on 2027-01-01, after which their input and output rates equal the new models' (their cached-input rate, $0.15, stays twice as high). The cost comparison and the maximum per call are in [commercial-architecture.md](commercial-architecture.md) §4.9e. Both records stay in the book unedited. Under C64 the `gemini-4-hydrogen` record is the one Gemini Hydrogen traffic uses; the `gemini-helium` record stays because the Helium canary events of 2026-12-25 (G1, G2, D1, D2, D4 and D5) name that model, and Helium is retired without being opened. None of this is billing: PaperLume's Google project is on the free tier (C29).

**Funnel metrics:**

- Sign-ups (Free users created).
- Time-to-first-paper (sign-up → first paper added).
- Time-to-first-AI-call.
- Time-to-AI-quota-exhausted (for users who exhaust).
- AI-exhausted → upgrade rate.
- AI-exhausted → churn rate (user never returns after the wall).
- 30-day-active rate by tier.
- Labs / Teams contact-form submissions and source (which pricing-page row was clicked).

**Privacy.** No abstract text, no notes content, no identifier values appear in telemetry payloads. Telemetry events carry IDs and counts, not user content. This is non-negotiable. For AI usage records, the published Privacy Policy (effective December 24, 2026) states that the record "does not include the content sent to the AI provider or the AI-generated result" (§2).

---

## 5. Open questions (owner approval / validation required)

These items are **not gating** for the next implementation PR (schema), but each will be needed before paid beta or before the relevant feature ships. Each lives also as a row in [owner-decisions.md](owner-decisions.md).

1. **Labs / Teams exact AI quota model** — team-level pool vs. per-seat allocation vs. shared base + per-seat overage. Decision can wait until the shared-libraries architecture is being designed.
2. **Add-on AI credit pack pricing** — e.g. `+100 AI calls for $X` one-time. Architecture support is required from the start (see §6); pricing is later.
3. **Annual discount percentage** — broadly 16–20% off the monthly rate is typical; exact number owner-decided. May or may not ship at the very first paid launch depending on Paddle's configuration cost.
4. **Marketing site provider and legal URL structure** — Webflow / Framer / other. Decides where `privacy.paperwhisperer.com` (or equivalent) lives.
5. **Monitoring / error-tracking provider** — Sentry / Better Stack / DataDog / PostHog-with-errors. Required before paid beta per [commercial-architecture.md §6](commercial-architecture.md).
6. **Support channel** — `support@…` email, in-app contact form, Discord, or other. Required for the marketing site's Support URL.
7. **Staging environment timing** — when does the second Supabase project (and second Vercel project, separate Gemini key, Paddle Sandbox account) come online? Recommended before paid beta to avoid testing billing against production.
8. **Closed paid pilot cohort size and terms** — invite-only N users, charge real money or comp at a discount, length of pilot before opening to broader paid beta.
9. **Free → Pro grandfathering** — when MVP-baseline numbers move post-pilot, do existing Free users keep the launch caps or migrate to new ones? Same question for Pro pricing.
10. **Education / student / non-profit pricing** — out of scope unless owner adds. Recommend deferring until post-launch demand signal.
11. **Whether the Pro tier ships with annual at launch** — Paddle configuration cost vs. SKU complexity. Default: monthly only at first paid launch; annual as fast-follow.
12. **What happens when an AI quota is exhausted on Pro** — hard stop only (today's plan), or offer add-on credit pack inline (requires §6 ahead of paid beta)?
13. **Per-region pricing** — Paddle's defaults vs. tier-specific currency adjustments. Default: Paddle defaults.

---

## 6. Add-on credit packs (future, not MVP)

The architecture must support add-on credit packs from day one so they can ship later **without** refactoring the quota path. Doing this is a matter of shaping `consume_ai_quota` and `usage_credits` correctly in the next schema PR — see [commercial-architecture.md §4.5 and §5.3](commercial-architecture.md).

What add-on credits will be when they ship:

- A user on Pro who exhausts their 350 / month AI quota can buy, e.g., `+100 AI analyses` as a one-time Paddle charge.
- The credit balance accrues in `usage_credits` and is consumed **after** the monthly quota is exhausted, before the user is hard-blocked.
- The credit pack may have an expiry (e.g., consumable within 90 days) or may roll forever — owner decision later.
- The application code (`analyze-paper`) does not change; the `consume_ai_quota` RPC absorbs the credit-pack logic.

**Why this matters for MVP design even though we don't ship it now.** Researchers in the middle of a systematic review do not appreciate hard quota walls. A hard wall at the monthly cap with no escape valve creates churn pressure and dampens trial-to-paid conversion. Shipping Pro with a hard wall is acceptable for the first paid pilot if the architecture lets us add credit packs in a small fast-follow PR; shipping a Pro tier that **cannot** add credit packs without a schema rewrite is a longer-tail risk.

---

## 7. Inputs that must drive the final numbers

Re-evaluation of the §2 baseline values after closed beta should be back-solved from:

- **Gemini API cost** at observed abstract token lengths × the AI quota × adoption rate × margin target.
- **Supabase costs** for the chosen plan tier — database compute, storage, egress, Edge Function invocations, Auth, log retention.
- **Paddle fees** on web subscription revenue per Paddle's published structure (all-in 5% + $0.50 per transaction; FX conversion margin where payout currency differs from transaction currency).
- **Chargeback / refund / Free → Pro conversion rates** observed in closed beta.
- **Competitor positioning** — Paperpile, Mendeley Premium, Zotero subscription, Readwise Reader, Elicit, SciSpace, Scite, Connected Papers Premium, ResearchRabbit, and the cost of substituting general-purpose LLM tools (ChatGPT Plus / Claude Pro) for paper-specific AI.
- **Target gross margin** the owner is willing to operate at while keeping prices accessible to students and individual researchers.

This document does not assert numbers from the above sources because they shift faster than docs do. The cost-model spreadsheet itself is the source of truth.

---

## 8. Cross-references

- [commercial-architecture.md](commercial-architecture.md) — the entitlement model these numbers populate and the launch-blocker list.
- [store-launch-checklist.md](store-launch-checklist.md) — App Store / Play Store readiness items (deferred to post-web-launch).
- [documentation-policy.md](documentation-policy.md) — every change to these numbers must be reflected here in the same PR.
- [decisions-and-triggers.md](decisions-and-triggers.md) — C7–C15 capture the 2026-05-21 pivot.
- [owner-decisions.md](owner-decisions.md) — compact ledger of resolved + still-pending commercial decisions.
