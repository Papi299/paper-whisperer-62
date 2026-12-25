# Commercial Architecture (Planning Only)

> **Launch implementation paused (C27, 2026-07-24).** This document remains valid **future-facing** commercial architecture, but public-launch and commercial-launch **implementation** are paused by owner decision and are **not** the active next engineering plan. The active priority is product feature and workflow development. Do not interpret this document (including the §7 sequence) as authorizing Paddle, checkout, webhook, paywall or billing work; reactivation requires a new explicit owner decision. See [decisions-and-triggers.md](decisions-and-triggers.md) C27 and [owner-decisions.md](owner-decisions.md).
>
> **Status: planning only.** Schema (PR #142), AI quota enforcement (PR #143), and storage privacy + quota (PR #144) **have shipped**. Billing-provider integration has **not** shipped. **Paddle has been selected under C18 as the future Merchant-of-Record provider** (Lemon Squeezy retained as fallback only), but no Paddle checkout, webhook, customer portal, billing, subscription-activation, pricing-enforcement, or paywall functionality ships today, and integration is paused under C27. **Do not cite this document as evidence that any billing / checkout / paywall functionality ships today.**
>
> **Strategy pivot (2026-05-21).** The earlier "Core + AI plan + 7-day trial + provider-neutral / single-user only" framing has been superseded by a web-first **Product-Led Growth (PLG) freemium** model with a **Free forever** tier (AI teaser), **Pro / Researcher** as the primary paid self-serve SKU, and **Labs / Teams** as a future B2B "Coming Soon / Contact Sales" tier. See the C7–C16 entries in [`decisions-and-triggers.md`](decisions-and-triggers.md).
>
> **Billing-provider pivot (2026-05-21).** The earlier **Stripe-first** direction (C8) was **superseded by C17 — Merchant of Record (MoR)-first**. Stripe direct registration is not officially available for Israel-based businesses, and forming a US LLC via Stripe Atlas is excessive overhead for an independent operator validating MVP. Web billing will be implemented via a Merchant of Record provider. The internal entitlement / `subscriptions` / `subscription_events` model is **unchanged** — it was designed provider-neutral from day one.
>
> **Provider selection (2026-05-21, C18).** **Paddle** is the selected MoR provider for the web MVP under C17. Lemon Squeezy is retained as a fallback only — to be reconsidered if Paddle onboarding fails, Paddle materially changes pricing/policy, or Paddle proves insufficient during the implementation spike. **Implementation of Paddle integration is blocked** until owner-side Paddle setup (Sandbox account, KYB, domain verification, Product + $15/mo Price, customer-portal config, API key, webhook secret) is complete. **The internal architecture stays provider-neutral**: `subscriptions.provider` records `'paddle'` rows in MVP, with `apple` / `google` / `revenuecat` / `manual` reserved; future providers add as additive ingestion paths without schema rework. References to `MOR_*` and `mor-webhook` in older planning text are now read as **Paddle-specific** (`PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRO_MONTHLY_PRICE_ID`, `paddle-webhook`).
>
> **Brand + domain (C19, 2026-05-21; current state as noted).** Working commercial brand: **Paperlume**. Primary working domain: **`paperlume.app`**, secured via **Cloudflare Registrar** (Cloudflare = registrar + DNS). **Paperlume is not a registered trademark**; trademark registration was explored and deferred (Israeli filing ~1,900 ILS for Class 42 alone) until closer to paid public launch / B2B outreach.
>
> **What is live now:** the app runs on **`app.paperlume.app`** (Vercel), and Supabase Auth Custom SMTP routes through Resend on **`auth.paperlume.app`** with SPF/DKIM/DMARC verified — so DNS records and provider connections **are** configured for the app and auth-email halves. Visible **UI labels now read `PaperLume`** on every reachable surface (sidebar, Auth card, `<title>`/`og:title`). **Still unchanged and deliberately so:** the repository/package name (`paper-whisperer-62` / `paper-whisperer`), app routes, Supabase project ref, Edge Function names, database tables, and environment variables. **Still not built:** the marketing site on the root domain, its legal URLs, and Google Workspace business email.
>
> The domain also supports future Paddle KYB / domain verification (C18) and the marketing-site landing pages that C14 / C16 require. **See [`deployment.md §8a`](deployment.md) for the target URL layout, the pre-paid-beta checklist, and the wording constraints around brand / trademark language.** See [C19](decisions-and-triggers.md) for the durable decision, constraints, and re-evaluation triggers.

---

## 1. MVP product model

The first commercial release of Paper Whisperer is a **web-first PLG** product.

- **Launch channel.** Web only. Mobile / native packaging is deferred to a later roadmap phase. Mobile work must not block web commercial beta. The Vercel-hosted React SPA is the only deliverable for the paid launch.
- **Acquisition mechanism.** A **Free forever** tier replaces the previously-planned 7-day time-based trial. Researchers often need weeks to reach the "aha" moment (build a library, run a real systematic review, hit AI in earnest); a fixed 7-day window converts poorly for that workflow. Free forever supports habit formation; the AI teaser (a small lifetime allowance) is the upgrade lever.
- **Paid monetization.** A single self-serve paid tier — **Pro / Researcher** — at an MVP baseline of **$15/month**. No paid AI-free "Core" tier in MVP; the previously-planned Core / AI split has been collapsed into Free / Pro.
- **B2B future path.** A **Labs / Teams** tier is included in marketing and pricing copy as **"Coming Soon" / "Contact Sales"** only. It is **not self-serve in MVP** and **must not be sold** until shared libraries, seat management, team-owner / admin roles, invitations, and team-level entitlements exist. Its role today is price anchoring and B2B lead capture for academic labs, clinical research groups, and dietitian / clinician teams.
- **Billing provider.** **Merchant of Record (MoR)-first** for the web MVP (C17, 2026-05-21 — supersedes the earlier C8 Stripe-first direction). **Provider selected: Paddle** (C18, 2026-05-21). **Lemon Squeezy** remains a fallback only and would be reconsidered if Paddle onboarding fails. Paddle acts as the seller of record for payment collection, invoicing, and international tax / VAT / sales-tax operations **subject to Paddle's terms**, which reduces operational and accounting overhead for an Israel-based independent operator (it does **not** remove all tax / legal obligations). **Paddle integration is blocked** until (a) owner-side Paddle setup (Sandbox / KYB / domain / Product + $15/mo Price / customer-portal config / secrets) is complete, and (b) the launch-blocker items in §6 below are complete. (b)(1) AI quota enforcement and (b)(2) storage privacy + quota are **already complete** — see PRs #143 / #144.
- **Storage.** Attachments / PDF storage are **in launch scope**. Attachment privacy hardening and storage-quota enforcement were launch blockers and are now **complete and live** — see §6 items 3–4.
- **Locale.** English-only LTR for MVP. Hebrew / RTL is out of scope.

Numeric quotas, prices, and the exact Free / Pro feature split are tracked in [quotas-and-pricing.md](quotas-and-pricing.md). Every number is an **MVP baseline with instrumentation** — high-confidence starting values that must be validated against real beta usage, AI cost, and conversion data before being treated as permanent.

---

## 2. Architecture principles

The commercial layer is designed around four hard separations. These principles survived the C7–C16 strategy pivot **and** the C17 billing-provider pivot intact — they apply equally to a PLG-with-MoR model (current direction), a hypothetical future Stripe direct model (if owner constraints change), and a future multi-provider mobile model.

### 2.1 Separate billing-provider state from app entitlements

The application code must never branch on which billing provider produced a subscription. A Merchant of Record (web, MVP per C17), a future Apple IAP, a future Google Play Billing, RevenueCat, and any future provider feed the **same internal entitlement model**. Provider details live in their own ingestion path and are flattened into a provider-agnostic read model the app consumes.

**Why this still matters even with a single-provider MVP.** It would be tempting to short-circuit and check the billing provider live on every gated action ("is this user's subscription active right now?"). Don't. Two reasons:

1. **Latency.** Every render that asks "should I disable the Analyze button?" cannot block on a billing-provider API call.
2. **Future-proofing.** When iOS / Android packaging arrives, Apple IAP and Google Play Billing become additional ingestion paths that produce the same `user_entitlements` rows. The application doesn't need to learn a second SDK.

The app's enforcement boundary is **`user_entitlements` + `usage_counters` + `user_storage_usage` in our own Postgres**, populated by the MoR provider's webhooks, and later by Apple S2S notifications and Google RTDN.

### 2.2 Separate profile/settings from commercial state

`public.profiles` already exists and currently holds **profile and settings** data: `email`, `display_name`, `pubmed_api_key`, `created_at`, `updated_at`, plus the `user_id` link to `auth.users`. **`profiles` should remain focused on profile/settings concerns.**

Commercial state (current plan, current subscription status, current billing period, AI quota, storage quota, AI used this period, storage used this period) is a different concern with a different lifecycle:

- It is **written by the server only** in response to provider webhooks or quota-consuming actions, never by the client.
- It changes on different cadences (period rollovers, webhook-driven status flips) than profile data.
- It needs stricter RLS (read-only to the client; writes only via SECURITY DEFINER RPCs or service-role Edge Functions). A service-role writer gets **no standing grant**: under C57 (live in Production since 2026-09-29) `service_role` holds nothing on the commercial tables, so the billing webhook's own migration must grant exactly the privileges it uses when C27 resumes.
- It is an **append-and-snapshot** shape (history of subscriptions + current entitlement snapshot), not a single-row profile.

For these reasons commercial state lives in **dedicated tables** described below, not as new columns on `profiles`. Profile data and commercial data may be joined in queries, but the source-of-truth tables are separate.

### 2.3 Server-side enforcement, client-side checks for UX only

Two separate things are stated here, and they must not be collapsed into one another: **the architectural rule** (which is absolute) and **how much of the planned commercial surface currently satisfies it** (which is partial).

#### The rule

**Any entitlement or quota gate the product actually relies upon must have an authoritative server-side enforcement boundary — inside Postgres or inside an Edge Function.** Client-side checks exist only to give immediate UX feedback ("you've used 13/15 lifetime AI calls"); they are **never** a security boundary. A user with a debugger and a valid JWT cannot bypass a server-side check, and can bypass a client-side one trivially.

The corollary matters just as much: **a gate that has no server-side boundary is not a gate.** It must not be described, relied on, or marketed as one, and storing an entitlement value is not the same as enforcing it.

#### What is enforced today

| Gate | Server-side boundary | State |
|---|---|---|
| **AI quota** | `analyze-paper` calls the `consume_ai_quota` SECURITY DEFINER RPC **before** invoking the routed AI provider; returns the structured **HTTP 402** without calling the provider when quota is unavailable; calls `refund_ai_quota` best-effort if the provider call or parsing fails after a successful consume. The path is provider-neutral — the consume, the dispatch through the provider registry and the refund are identical whichever of the three registered families (§4.9a) the request is routed to. Consumption is caller-authenticated: `consume_ai_quota` is executable by `authenticated` only and runs on the caller's client. The refund is server-only (C47): `refund_ai_quota` is executable by `service_role` alone, called through a dedicated server client with the user id the function's own `auth.getUser()` returned. Before C47 it was executable by `authenticated` with only an `auth.uid()` check, so a signed-in browser could give itself units back. | ✅ **Live in Production** (consume before the provider call, HTTP 402, best-effort refund). ✅ **C47 server-only refund: live in Production since 2026-09-25** — migration `20260924193915` applied and both generation functions redeployed ([deployment.md](deployment.md) §6.8). |
| **Storage quota** | `BEFORE INSERT` trigger on `paper_attachments` performs an atomic quota-gated check-and-consume; `AFTER DELETE` refunds, floored at zero. | ✅ **Live in Production.** |
| **Attachment privacy** | Private bucket (`public = false`) with an owner-scoped path-prefix SELECT policy; signed URLs are the client read path. | ✅ **Live in Production.** |
| **Paper limit** | **None.** `user_entitlements.paper_limit` is stored, but `safe_bulk_insert_papers` **does not read it** — the RPC performs the atomic ownership-scoped insert and applies no per-plan cap. | ❌ **Not enforced.** |
| **Premium taxonomy (Synonyms / Exclusions)** | **None.** `user_entitlements.premium_taxonomy_enabled` is stored but **read by nothing**; both pools are fully usable by every account. | ❌ **Not enforced.** |

The two unenforced rows are **gaps in implementation completeness, not exceptions to the rule** — they are exactly why the paper cap and premium-taxonomy gating appear as launch blockers in §6, and why §5.1 records them as unwired. Neither is authorized work today; C27 is unchanged and this section selects nothing.

### 2.4 Read model on the hot path, history off the hot path

The application's hot path — every dashboard render, every "should this button be disabled?" check — must read a **flattened, denormalized snapshot** of the user's current entitlement. The full subscription history and event log live in their own tables and are read only by support tooling, the billing webhook handlers themselves, and admin queries.

This avoids forcing every render to scan a multi-row history of subscription events to decide whether the user can run AI right now.

---

## 3. Commercial tiers (MVP baselines)

> **All numeric values below are MVP baselines, not immutable final pricing.** They must be instrumented (see [quotas-and-pricing.md](quotas-and-pricing.md)) and may move with beta data, Gemini cost reality, and conversion observations. The relative shape — Free PLG entry with AI teaser → Pro with monthly AI quota → Labs/Teams as future B2B — is the durable decision.

### 3.1 Free (MVP)

- **Status:** MVP, self-serve, sign-up-required.
- **Price:** $0 / free forever (no time-bounded expiry).
- **Paper limit:** 1,500.
- **PDF storage:** 500 MB.
- **AI quota:** **15 lifetime calls** (not per-month; lifetime cap from sign-up until upgrade).
- **Includes:** core library, identifier + file imports, search, filters, projects, tags, notes, saved searches / filter presets, exports, attachments (within the storage cap), **Keyword Pool**.
- **Excludes (Pro-only premium taxonomy):** Synonyms pool and Exclusions pool. These are user-accessible features in the current codebase; gating them by entitlement is therefore a **launch blocker** before paid beta — see §6.
- **Role in funnel:** acquisition + habit formation + AI taste. The 15 lifetime calls are deliberately small enough that a serious user hits the wall quickly; large enough that someone can demo the AI feature to themselves and a colleague before being asked to pay.

### 3.2 Pro / Researcher (MVP)

- **Status:** MVP, self-serve, single-user.
- **Price:** **$15 / month** (MVP baseline).
- **Paper limit:** 10,000.
- **PDF storage:** 2 GB.
- **AI quota:** **350 calls / month** (resets on billing-period rollover).
- **Includes everything in Free, plus:** Synonyms pool, Exclusions pool, the full monthly AI quota.
- **Annual cadence:** an annual SKU at a discount (broadly comparable to other productivity SaaS, exact percentage owner-decided) is in scope for MVP if Paddle's configuration allows it cheaply; otherwise it ships in a fast-follow.
- **Add-on AI credit packs:** **future, not MVP.** Researchers should not be hard-blocked mid-project at the quota wall, so the architecture must support add-on credits later (see §5.3); we do not build them in the first paid release.

### 3.3 Labs / Teams (roadmap — "Coming Soon" / "Contact Sales" only)

- **Status:** **NOT self-serve in MVP. Not currently sellable.** Documented for marketing copy and lead capture; must not be sold until the underlying multi-user architecture exists.
- **Price baseline:** $99 – $149 / month for **up to 5 seats** (range, not commitment).
- **Paper limit:** unlimited.
- **PDF storage:** 10 GB.
- **AI quota:** TBD — likely team-level (a pool of analyses shared across seats) rather than per-seat.
- **Includes (future):** Pro features for every seat, **shared libraries** (the team can see and edit the same paper library), **seat management** (owner + member roles), invitations, team-level entitlements, audit log of team actions, optional SSO for institutional buyers.
- **Architectural prerequisites (none implemented):** the data model today partitions every user-scoped table on `user_id`. Shared libraries require either a new ownership column (`team_id`) on every relevant table or a parallel sharing/ACL layer; either is a multi-PR rewrite of RLS, ownership-scoping helpers, and most mutation hooks. This is the largest single piece of post-MVP work.
- **Role today:** price anchoring on the marketing site ("Pro is the affordable individual tier; Labs is the enterprise option"), B2B lead capture form ("Contact Sales" → email-to-owner), and roadmap signal for academic / clinical research labs evaluating long-term tooling.
- **What this PR does NOT authorize:** selling Labs / Teams to anyone. Treating Labs / Teams as buildable before shared libraries exist. Quoting prices outside the documented range without instrumentation.

### 3.4 Tier summary

| Tier | Status | Price | Paper limit | Storage | AI quota | Notes |
|---|---|---|---|---|---|---|
| **Free** | MVP self-serve | $0 forever | 1,500 | 500 MB | 15 lifetime | PLG entry; Keyword Pool included; Synonyms / Exclusions excluded |
| **Pro / Researcher** | MVP self-serve | $15 / month baseline | 10,000 | 2 GB | 350 / month | Primary paid tier; includes Synonyms + Exclusions |
| **Labs / Teams** | Roadmap — Contact Sales | $99–$149 / month baseline range | unlimited | 10 GB | TBD (team-level) | NOT self-serve; requires shared-libraries + seat-mgmt architecture |

---

## 4. Commercial tables — schema is LIVE; some behavior is still future

**These tables exist and are applied in Production.** They shipped in `20260521010000_add_entitlement_usage_schema.sql` (plus `user_storage_usage` in `20260521030000`). The paragraphs below describe the **as-built** schema, and flag separately where a *behavior* that writes or consumes a column is still future work.

Two distinctions matter throughout, and must not be collapsed:

- **The table/column exists** (live, verified against the linked project) — versus —
- **Something populates or consumes it** (in several cases still future, because billing ingestion does not exist).

The authority for column-level truth is `supabase/migrations/` and the linked schema, not this document.

### 4.1 `user_entitlements` (one row per user) — LIVE

The flattened, hot-path read model: **what the user is allowed to do right now**. `handle_new_user()` seeds a Free row at signup. The client has **SELECT-own** access; all writes are server-side.

As-built columns include `id` (PK) and a **unique** `user_id` (the doc previously described `user_id` itself as the PK), `plan` (`free` / `pro` / `labs_team`, CHECK-constrained), `plan_status` (**not** `subscription_status`), `paper_limit`, `storage_quota_bytes`, `ai_lifetime_quota`, `ai_monthly_quota`, `premium_taxonomy_enabled`, `labs_team_enabled`, `ai_model_selection_enabled`, `current_period_start` / `current_period_end`, the three nullable `billing_provider` / `billing_customer_id` / `billing_subscription_id` columns, `metadata` (JSONB — the flag bag previously sketched as `features`), and timestamps.

`ai_model_selection_enabled` (added by `20260902120000`, C33) is the capability gate for user-selectable AI models. It defaults `false`, was backfilled `true` for existing `pro` / `labs_team` rows in `active` or `trialing` status, and — like every other column here — is server-written only. It is deliberately a **column, not a plan-name comparison**: an internal or test account is granted model selection by one server-side entitlement write, with no client change and no email in any code path. Future billing ingestion must maintain it as part of the entitlement projection.

**Live behavior:** the quota columns are read and enforced by the AI-quota RPCs and the storage triggers. **Future behavior:** the `billing_*` columns and period boundaries are **never written today** — nothing populates them until billing ingestion exists, and there is no period-rollover job.

### 4.2 `subscriptions` (history, one or more rows per user) — LIVE, and empty by design

Provider-normalized subscription state. It is **not** the enforcement boundary — the application reads `user_entitlements`. RLS is deny-all to the client (server-only).

As-built columns include `id`, nullable `user_id` (`ON DELETE SET NULL`, deliberate — see §6 item 7), `provider` (**not** `billing_provider`), `provider_customer_id` / `provider_subscription_id` / `provider_price_id` / `provider_product_id`, `status`, `plan`, `quantity`, period boundaries, `cancel_at_period_end`, `canceled_at`, `metadata`, and timestamps. There is no `raw_payload` column here — the verified payload lives on `subscription_events` (§4.4).

**The `provider` CHECK constraint currently allows `stripe` / `apple` / `google` / `revenuecat` / `manual` — it does not yet include `'paddle'`.** Adding that value is part of the future Paddle integration migration (§6 item 5, §7 item 7), not something already done. **The table holds no rows and nothing writes to it**, because no ingestion path is implemented.

### 4.3 `usage_counters` (per user, per feature, per period) — LIVE

Per-period usage counters, written only by the SECURITY DEFINER AI-quota RPCs. RLS is deny-all to the client — **there is no client SELECT policy**, which is why quota state reaches the UI through the read-only `get_ai_quota_status` RPC rather than a direct table read.

As-built columns include `id`, `user_id`, `feature` (CHECK-constrained to `ai_analysis`), `period_type` (`lifetime` / `monthly`), `period_start` (the **`epoch` sentinel** for lifetime rows, so uniqueness works without NULL handling — not the sign-up timestamp originally sketched), `period_end`, `used` (**not** `ai_used`), `reserved`, `metadata`, and timestamps.

Note the shape correction: storage usage is **not** a column here. It lives in the separate **`user_storage_usage`** table (§4.6). The optional `imports_used` counter was never built.

### 4.4 `subscription_events` (append-only audit log) — LIVE, and empty by design

Append-only record of processed provider events: `provider` (same CHECK set as §4.2, likewise **without** `'paddle'` today), `provider_event_id`, `event_type`, nullable `user_id` and `subscription_id`, `processed_at`, the verified `payload` JSONB, `metadata`, `created_at`. Idempotency comes from unique `(provider, provider_event_id)`. Server-only writes, no client read policy.

**Nothing writes to it today** — it becomes active only when webhook ingestion ships. Paddle's stable globally-unique `event.id` is what would land in `provider_event_id`.

### 4.5 `usage_credits` — table LIVE, behavior FUTURE

The add-on credit-pack table exists so the shape is settled from day one (C13), with `feature`, `source` (`purchase` / `manual_grant` / `promo` / `refund`), `provider` / `provider_reference_id`, `quantity_granted`, `quantity_remaining`, `expires_at`, `metadata`, and timestamps. The client has SELECT-own access so a future Settings → Credits view needs no new policy.

**The behavior is not built:** `consume_ai_quota` does **not** fall through to credits when the monthly or lifetime quota is exhausted, nothing grants credits, and the table is empty. Credit packs remain future work per C13.

### 4.6 `user_storage_usage` — LIVE

Per-user running total of attachment bytes, one row per user, `used_bytes` as `BIGINT` (32-bit would overflow at the future Labs/Teams 10 GB cap). Maintained by the `BEFORE INSERT` check-and-consume and `AFTER DELETE` refund triggers on `paper_attachments`. Client SELECT-own is allowed, which is what the read-only Settings → Storage gauge reads.

Quota tracks **metadata**, not bytes physically present. `ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001` (`20260904120000`) does not change that: the refund fires from the metadata DELETE inside the deletion RPC's transaction, so an object still awaiting physical removal is already refunded while the binary exists. That is deliberate — the durable cleanup queue exists to make the physical remainder *recoverable*, not to make it billable. Making quota include pending-cleanup bytes would be a separate Product/accounting decision (see [decisions-and-triggers.md](decisions-and-triggers.md) **C37**), and it is not taken.

Consumption is likewise unchanged, and is now harder to get wrong. `finalize_attachment_upload` performs an ordinary INSERT on `paper_attachments`, so the same BEFORE INSERT check-and-consume trigger runs with the same ownership guard reading `auth.uid()`. Its one addition is that the INSERT sits in a subtransaction: a refusal — a quota refusal included — rolls back both the row and the bytes the trigger had just consumed for it, while the transaction continues to commit the cleanup intent for the uploaded object. So a rejected upload charges nothing, and a successful one charges exactly once no matter how many times an ambiguous response makes the client repeat the call — including a repeat that arrives long after the failed upload's object was removed, because the durable `attachment_cleanup_tombstone` makes that replay resolve to cleanup rather than to a second metadata row. Since the same migration revokes `INSERT`, `UPDATE`, `DELETE` and `TRUNCATE` on `paper_attachments` from every browser role, that trigger is no longer merely the usual path into storage accounting — it is the only one a client can reach, because the only writers left are the lifecycle RPCs, the cascade they initiate, and account deletion. `TRUNCATE` is revoked with the rest specifically because it would remove rows without firing the AFTER DELETE refund at all — and the same is true through the parent, so `DELETE` and `TRUNCATE` on `papers` are revoked as well: a cascade from `papers` refunds quota correctly, but only the lifecycle RPC records the Storage paths it is about to strand.

### 4.7 `ai_model_catalog` — LIVE (schema + seed); the runtime allowlist

The server-controlled **allowlist** of AI models Paperlume has explicitly approved for selection (`20260902120000`, C33). Columns: `id` (TEXT PK, provider-qualified), `provider`, `provider_model`, `display_name`, `enabled`, `selectable`, `sort_order`, timestamps. Constraints require every text column to be non-empty and already trimmed, and `(provider, provider_model)` is unique.

**Eleven rows** across the three registered provider families since 2026-12-25. **Seven** are the live, selectable catalog. The C59 Phase-D cutover `20261001092335` set that count on 2026-10-01, and the GPT-6.2 Sol cutover `20261220215316` (2026-12-21) and the Claude 5.6 cutover `20261224120807` (2026-12-24) both kept it. Each of the seven is `enabled`, `selectable` **and** `reasoning_selectable`, and they are listed here. The other four are described below the table: the two retired Claude 5.5 rows, and Gemini Helium and Gemini Hydrogen, staged since 2026-12-25:

| sort | `id` | `provider_model` | `display_name` | reasoning levels | Automatic Analyze / Suggest | Added by |
|---|---|---|---|---|---|---|
| 10 | `google/gemini-3.5-flash` | `gemini-3.5-flash` | Gemini 3.5 Flash | `minimal, low, medium, high` | `minimal` / `medium` | `20260902120000` (C33) |
| 20 | `google/gemini-3.6-flash` | `gemini-3.6-flash` | Gemini 3.6 Flash | `minimal, low, medium, high` | `minimal` / `medium` | `20260902120000` (C33) |
| 30 | `google/gemini-3.7-flash` | `gemini-3.7-flash` | Gemini 3.7 Flash | `low, medium, high` | `low` / `medium` | `20260903120000` (C35) |
| 40 | `google/gemini-3.8-flash` | `gemini-3.8-flash` | Gemini 3.8 Flash | `low, medium, high` | `low` / `medium` | `20260903120000` (C35) |
| 50 | `anthropic/claude-sonnet-5-6` | `claude-sonnet-5-6` | Claude Sonnet 5.6 | `low, medium, high, xhigh, max` | `low` / `medium` | `20261223191923` (C59), opened by `20261224120807` |
| 60 | `anthropic/claude-opus-5-6` | `claude-opus-5-6` | Claude Opus 5.6 | `low, medium, high, xhigh, max` | `low` / `medium` | `20261223191923` (C59), opened by `20261224120807` |
| 70 | `openai/gpt-6.2-sol` | `gpt-6.2-sol` | GPT-6.2 Sol | `low, medium, high, xhigh, max` | `low` / `medium` | `20261216221906` (C59), opened by `20261220215316` |

GPT-6.2 Sol was staged at sort 80 on 2026-12-17 by `20261216221906` (`AI-MODEL-CATALOG-REFRESH-002A`, applied by `002B`), `enabled` but neither `selectable` nor `reasoning_selectable`. The cutover `20261220215316` (`002D`, applied once by `002E` on 2026-12-21) moved every GPT-6.1 Sol preference to it with its level unchanged, deleted the GPT-6.1 Sol row and opened GPT-6.2 Sol at sort 70 ([deployment.md](deployment.md) §17).

The two Claude 5.6 rows were staged at sort 80 and 90 by `20261223191923` (`ANTHROPIC-MODEL-UPGRADE-001B`, applied by `001C` on 2026-12-23), `enabled` but neither `selectable` nor `reasoning_selectable`, so no user could choose either; the 11 canary calls of 2026-12-24 reached them through an operator-written preference on the acceptance account. The cutover `20261224120807` (`ANTHROPIC-MODEL-UPGRADE-001D`, applied once by `001E` on 2026-12-24) did four things in one transaction. It installed the write-time preference guard (C62, described under "Retiring a model" below). It moved every saved Claude 5.5 preference onto the same family's 5.6 row with its level unchanged; there was one, the internal owner's. It opened both 5.6 rows at sort 50 and 60. And it retired `anthropic/claude-sonnet-5-5` (Claude Sonnet 5.5) and `anthropic/claude-opus-5-5` (Claude Opus 5.5) **in place** at sort 150 and 160: `enabled`, `selectable` and `reasoning_selectable` are all false, and the rows keep their ids, display names, levels and Automatic levels. They were disabled, not deleted ([deployment.md](deployment.md) §6.25, §18.4).

**Staged since 2026-12-25: Gemini Helium and Gemini Hydrogen (`GEMINI-MODEL-UPGRADE-001`, C63).** The staging `20261224230609`, applied by `001B`, added both rows `enabled` but neither `selectable` nor `reasoning_selectable`, so no user can choose either; the 2026-12-25 canaries reached them through an operator-written preference. **Planned (C64):** the Hydrogen-only cutover `20261224231518_cutover_gemini_hydrogen_only_catalog_models.sql` opens Gemini Hydrogen and retires the four Gemini Flash rows in place at 110–140 and Gemini Helium at 170, so Helium is never offered. It moves no preference, and it refuses to run while any Flash or Helium preference is saved ([deployment.md](deployment.md) §6.26, §6.27, §19).

| sort now → after the cutover | `id` | `provider_model` | `display_name` | reasoning levels | Automatic Analyze / Suggest | Added by |
|---|---|---|---|---|---|---|
| 90 → **10**, opened | `google/gemini-4-hydrogen` | `gemini-4-hydrogen` | Gemini Hydrogen | `low, medium, high, xhigh` | `low` / `medium` | `20261224230609` (C63), opened by `20261224231518` (C64) |
| 80 → 170, retired | `google/gemini-helium` | `gemini-helium` | Gemini Helium | `minimal, low, medium, high, xhigh` | `minimal` / `medium` | `20261224230609` (C63) |

After the cutover the catalog keeps eleven rows, four of them selectable: Gemini Hydrogen (10), Claude Sonnet 5.6 (50), Claude Opus 5.6 (60) and GPT-6.2 Sol (70). Until it is applied the table above is unchanged.

Selecting any row still requires `can_select_ai_model`; being in this table never grants entitlement. **No selectable row offers `off` or `none`**, and only the two Gemini 3.5/3.6 rows offer `minimal` — so those three values are not current options on any paid model. After the planned cutover no selectable row offers `minimal`, `off` or `none`, and Gemini Hydrogen offers no `max`, because Google offers no such level on it.

**Two rows were RETIRED BY DELETION on 2026-10-01** and no longer exist in the catalog: `anthropic/claude-sonnet-5` (`claude-sonnet-5`, Claude Sonnet 5) and `openai/gpt-5.6-terra` (`gpt-5.6-terra`, GPT-5.6 Terra), both seeded by `20260917201856` (C43) and made selectable by `20260918210017`. They are **deleted, not hidden, disabled or dormant** — the Phase-D migration removed the rows outright, after first migrating every saved preference naming them onto the successor model. Their historical telemetry and price records deliberately survive; see "Retiring a model" below. `openai/gpt-6.1-sol` (`gpt-6.1-sol`, GPT-6.1 Sol) was **retired by deletion on 2026-12-21** in the same way, by `20261220215316`, after its preferences moved to GPT-6.2 Sol; its telemetry and price record survive too.

*(Historical: the two paid rows were staged `enabled` but **not** `selectable` on 2026-09-18 so Phase 7 could canary them without exposing them, and Phase 8 made them selectable on 2026-09-19. The three replacements were staged the same way by `20260930203613` on 2026-10-01 — `enabled`, neither `selectable` nor `reasoning_selectable`, reachable only through an operator-written preference — which is the path Phase C's 9 / 9 canaries used before Phase D opened them.)*

`sort_order` is sparse on purpose. 001D **appended** 30 and 40 rather than renumbering, so a preference someone already saved kept its position; the C59 cutover did renumber the three replacements from their staged 70 / 80 / 90 down to 50 / 60 / 70, which is safe because `sort_order` is display ordering only — a saved preference names a row by `id`, never by position. Nothing beyond these eleven rows, the seven above, the two retired Claude 5.5 rows and the two staged Gemini rows, is in the catalog: Gemini Pro models, preview models and the floating `gemini-flash-latest` alias remain absent by decision, and a floating alias is excluded on its own terms since it is not a stable thing for a user to have chosen. *(Until `AI-MULTI-PROVIDER-001E` this sentence also excluded Anthropic/Claude and OpenAI/GPT; `20260917201856` seeded one model from each, so that part is historical.)* **Being in this table makes a model selectable, never default** — Paperlume's system default is `gemini-3.5-flash`, resolved server-side from `GEMINI_MODEL` (C34), and no migration changes it. **Planned (C64):** the move to `gemini-4-hydrogen`, in two non-migration steps: a redeploy makes `gemini-4-hydrogen` the code's fallback for an unset `GEMINI_MODEL` (the deployed fallback has been `gemini-helium` since 2026-12-25, and was the floating alias before that), and an operator then sets `GEMINI_MODEL=gemini-4-hydrogen` at a fixed step of the rollout ([deployment.md](deployment.md) §19.4).

Adding a model **for a provider that already has a registered runtime adapter** is a reviewed migration and **nothing else**: 001D added Gemini 3.7 and 3.8 on the existing Google protocol with zero changes to `_shared/aiModelSelection.ts`, `AiModelSettingsSection.tsx` and `useAiModelSettings.ts`, which is the property the two sections below describe. That holds only while the new model speaks the protocol the adapter already sends. Gemini Helium and Gemini Hydrogen (C63) do not: the Google adapter needed changes for them (an output ceiling, cache writes turned off, the `xhigh` level and a stricter reading of the answer), so that change is runtime work as well as catalog work. The routing and Settings files above still did not change. Adding a model from a **new** provider is not catalog work alone: it also needs a reviewed runtime adapter (§4.9a), that provider's own server-side credential, the matching Settings provider-family change, and explicit provider, privacy and cost acceptance — all before its row is seeded (C39).

`provider` is deliberately **not** CHECK-constrained to a closed list so an Anthropic or OpenAI model is a seed row plus a runtime adapter rather than a constraint migration. **That affordance has since been used:** the adapters were implemented (001B), registered (001C), and `AI-MULTI-PROVIDER-001E` seeded one row per paid provider, so the catalog now names all three registered families. *(Historical — at 001C, before 001E: no non-Google catalog row existed and neither paid credential was installed, so the affordance was unused.)* The gate on a **fourth** provider is unchanged: a seed row for it still needs a reviewed adapter, that provider's own server-side credential, and explicit provider, privacy and cost acceptance (previous paragraph). Since AI-MODEL-SELECTION-001B the runtime enforces that boundary rather than trusting the seed: a catalog row naming a provider PaperLume has no adapter for is **refused and falls back to the system default**, and no external URL is constructed for it. Since AI-MULTI-PROVIDER-001A (C39) the authority for that check is the runtime **provider-adapter registry** (§4.9a) rather than a string comparison — so this table authorizes **models**, and the registry authorizes **provider protocols**. A row alone can never make PaperLume call a provider.

**This table is the runtime allowlist.** `_shared/aiModelSelection.ts` deliberately hard-codes **no** list of model strings — a TypeScript copy would be a second authorization surface that could disagree with this one. A saved preference is honoured only when its catalog row exists, its `id` matches the id that was requested, `enabled` is `true`, `provider_model` is a non-empty trimmed string, and the row's `provider` has a registered runtime adapter (§4.9a). Repository `main` registers `google`, `anthropic` and `openai` (§4.9c), and the catalog holds rows for all three. *(Historical: before `AI-MULTI-PROVIDER-001E` only `google` had catalog rows, and before the 2026-09-17 Phase 6 deploy the deployed generation runtime was the pre-001A Google-only build.)*

Posture: `authenticated` holds **SELECT only** (plus a SELECT policy); `anon` and `service_role` hold nothing. Rows are added or retired by a reviewed migration, never at runtime. The table holds **no API key, secret name or credential** — it is product metadata.

**Retiring a model.** `user_ai_preferences.preferred_model_id` references this table with **no `ON DELETE` action**, so a `DELETE` can never orphan or null a saved choice — it simply fails if any preference still points at the row. That makes two retirement shapes available, and the choice is a product decision rather than a safety one:

- **Hide it** — `enabled = false` (or `selectable = false` to close it to *new* choices while honouring existing ones). The row and its history stay in place. This is what the column comment originally prescribed.
- **Delete it** — only after a migration has moved every saved preference onto a successor model in the same transaction, with the deletion gated on there being zero remaining references. The `NO ACTION` foreign key is the fail-closed backstop if that order were ever wrong, not a substitute for the gate.

C59's Phase-D cutover used the second shape for Claude Sonnet 5 and GPT-5.6 Terra, because the approved destination was a catalog of exactly seven rows rather than nine with two hidden, and the GPT-6.2 Sol cutover used it again for GPT-6.1 Sol on 2026-12-21. The Claude 5.6 cutover (`20261224120807`, prepared by `ANTHROPIC-MODEL-UPGRADE-001D` and applied by `001E` on 2026-12-24) used the first shape for Claude Sonnet 5.5 and Claude Opus 5.5. It moved every saved preference naming them to the 5.6 successor first, then set `enabled`, `selectable` and `reasoning_selectable` to false at sort 150 and 160, so the catalog kept nine rows with two retired, and their ids and display names stay readable. Retiring in place has one consequence that deletion does not: the row still exists, so the foreign key passes and cannot stop a stale save. A model setter that validated a 5.5 model just before the cutover committed could then save it just after. So the same migration installed a write-time preference guard (C62): a preference write made for a signed-in user must name a row that is `enabled` and `selectable` when it is written, or it fails. The planned Gemini Hydrogen-only cutover (`20261224231518_cutover_gemini_hydrogen_only_catalog_models.sql`, C64, not applied) uses the first shape again, for the four Gemini Flash rows at sort 110–140 and Gemini Helium at 170, and it relies on the same guard unchanged. Unlike the Claude cutover it moves no preference: it refuses to run while any Flash or Helium preference is saved. **Deleting a catalog row does not delete history:** `ai_provider_usage_events` has **no** foreign key to this table, so telemetry keeps naming the provider and model that actually served each past request, and the retired models' price-book records are kept so those historical rows stay interpretable. The column comment was corrected in the cutover migration to state this rule.

### 4.8 `user_ai_preferences` — LIVE (schema, write RPCs, and runtime routing)

At most one saved model preference per user (`user_id` is the PK, `ON DELETE CASCADE` from `auth.users`), with `preferred_model_id` referencing `ai_model_catalog.id`. **Absence of a row is meaningful:** it means the user has expressed no preference and Paperlume uses its system default. The migration therefore backfills nothing and `handle_new_user()` was not extended.

Posture: SELECT-own policy plus a SELECT-only grant to `authenticated`; no client INSERT/UPDATE/DELETE policy or grant, and nothing for `anon` / `service_role`. Writes go exclusively through two SECURITY DEFINER RPCs that derive the caller from `auth.uid()` and accept **no user-id parameter at all**:

- `set_current_user_ai_model(p_model_id text)` — requires `ai_model_selection_enabled` **and** an `active`/`trialing` status, and requires the requested id to be present in the catalog with `enabled` **and** `selectable`. Returns a structured non-sensitive confirmation (`saved`, `reason`, `preferred_model_id`, `provider`, `display_name`, `updated_at`); every rejection reason (`invalid_model_id`, `missing_entitlement`, `not_entitled`, `inactive_entitlement`, `unknown_model`, `model_disabled`, `model_not_selectable`) writes nothing.
- `clear_current_user_ai_model()` — resets to the system default. Requires authentication but deliberately **not** the entitlement, so a downgraded user can still drop a dormant preference.

**Downgrade semantics (durable).** A saved preference is **not** deleted when entitlement lapses; it goes **dormant**. The user keeps their choice if access returns, and no authorization gap is created because the runtime re-checks `can_select_ai_model` on every AI operation rather than inferring permission from the row's existence. Since 001B that is enforced, not merely required: a non-entitled caller's preference row is not even read.

**Portability.** The saved preference is user-owned data and travels in the full account export as the singleton `data/user_ai_preferences.json` (`user_id`, `preferred_model_id`, `preferred_reasoning_level` — added by AI-MULTI-PROVIDER-001C with export version 3 — `created_at`, `updated_at`), with JSON `null` when the user has no explicit choice. `ai_model_catalog` is not exported — it is Paperlume's product metadata, not the user's. See [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §12.7.

### 4.9 Runtime routing — LIVE across all three registered provider families (AI-MODEL-SELECTION-001B; widened by AI-MULTI-PROVIDER-001C/001E)

`analyze-paper` and `suggest-paper-organization` share **one** implementation, [`supabase/functions/_shared/aiModelSelection.ts`](../supabase/functions/_shared/aiModelSelection.ts), so their authorization and fallback behaviour cannot drift. Both call it with the caller-scoped client (anon key + the caller's bearer token), the authoritative `auth.getUser()` id, and the already-resolved system default — after request validation and **before** any quota unit is spent.

The decision, in order:

1. **Start at the system default** — `resolveGeminiModel(GEMINI_MODEL)`, always available as the safe fallback.
2. **Re-check entitlement** — `get_current_user_access()` through the caller's own client. Only `can_select_ai_model === true` permits going further. There is no `plan === 'pro'` comparison, no email check and no internal-role check in either Edge Function; the database access projection is the authority.
3. **Read the saved preference** — `user_ai_preferences`, singleton, with an explicit `.eq("user_id", <authenticated id>)` as defence in depth on top of the SELECT-own policy. No row means the system default.
4. **Resolve it through the catalog** — exact-id filter; the returned row's `id` must match, and `enabled` must be `true`.
5. **Check the provider adapter** — the runtime registry must hold a reviewed adapter for the row's provider. The registry holds `google`, `anthropic` and `openai` (§4.9c) — in `main` and, since the 2026-09-17 Phase 6 deploy, in Production — and the catalog offers seven selectable rows across all three families: four Google, two Anthropic and one OpenAI. It also holds the two retired Claude 5.5 rows, which never reach this step because step 4 refuses a row that is not `enabled` (§4.7). The Gemini staging (C63) added two rows on 2026-12-25 that are `enabled` but not `selectable`; this gate routes them only for an operator-written preference. Authorization still comes from `ai_model_catalog` alone; the registry only decides which provider protocols a row may name, never which models exist.

**`enabled` vs `selectable` at runtime.** A saved preference requires `enabled = true` and deliberately **not** `selectable = true`: a model can be closed to *new* choices while the users who already chose it keep working. `enabled = false` retires it and falls back. Requiring **both** remains the setter's job at save time; `set_current_user_ai_model` is unchanged.

**Fail closed on the capability, open on the feature.** Every metadata problem — access RPC error, malformed access row, preference read error, malformed preference, catalog read error, missing/disabled/malformed catalog row, unsupported provider — resolves to the system default. None becomes a PaperLume 402, none refunds a unit, and none fails the request: an unproven entitlement never routes, but nobody loses Analyze because a metadata read hiccuped.

**Only the model changes — as written for 001B, when every routable model was Gemini.** At that phase the model component of the Gemini URL was the entire provider delta. Prompts, request bodies, `responseMimeType`, parsing, the suggestion contract, quota consumption/refund, provider-error classification and the 90-second / zero-retry Gemini transport (permanent since 2026-09-19, C46) are all untouched. There is **no per-model API key** — every Gemini model is served by the same existing server-side `GEMINI_API_KEY`, sent the same way (`x-goog-api-key`), and provider credentials never reach the browser. *(Written for 001B. Two things have since changed and are current: since the 2026-09-17 Phase 6 deploy, Gemini request bodies also carry PaperLume's reasoning level, which a routed model resolves from its own catalog row (§4.9c); and since 001C there is a per-**provider** credential name — `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` — so routing to Anthropic or OpenAI changes the endpoint, the request envelope and the credential read, not just a URL segment. There is still no per-**model** key, and no generic shared key. Provider credentials remain server-side on every path.)*

**No caller-supplied model, ever.** Neither request contract has a model field, neither function reads a query parameter or a non-`Authorization` header, and the resolver reads no request input at all. The only two sources of a model string are the trusted `GEMINI_MODEL` environment default and the server-controlled catalog after entitlement verification.

**`get-gemini-provider-quota` stays system-default observational monitoring.** It reports the *configured* model, not any caller's routed model, so it and the two generation functions may now legitimately name different models for the same request. Making it preference-aware would change what is being monitored and would need multi-model Monitoring calls; C29 remains deferred. Its own logic was unchanged by the Gemini change (C63). It shares the resolver, so v12, deployed on 2026-12-25, falls back to `gemini-helium` for an unset `GEMINI_MODEL`, and the planned three-function redeploy moves that fallback to `gemini-4-hydrogen` (C64). Tests pin that it reports the two new model names under Google's own label and never shows a zero for a model Google returned no series for.

**Current AI provider architecture — read this before the chronology below.**

> **What is true now (repository `main` at the head of this branch).** §§4.9a–4.9c below are a *chronology*: each records the state at a named phase, and several of their statements were true only at that phase. This box is the current-state anchor; where a bullet below disagrees with it, this box wins and the bullet is history.
>
> - **Three registered provider families** — `google`, `anthropic`, `openai` — in [`_shared/aiProviderRegistry.ts`](../supabase/functions/_shared/aiProviderRegistry.ts). The registry authorizes provider **protocols**; `ai_model_catalog` authorizes **models** (§4.7). A catalog row alone still cannot make PaperLume speak a protocol it has no reviewed adapter for.
> - **Seven enabled and selectable models** in the catalog: four Gemini (3.5/3.6/3.7/3.8 Flash), `anthropic/claude-sonnet-5-6`, `anthropic/claude-opus-5-6` and `openai/gpt-6.2-sol` (§4.7). The C59 Phase-D cutover `20261001092335` set this shape on 2026-10-01, when `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra` were **retired by deletion**; the cutover `20261220215316` replaced `openai/gpt-6.1-sol` with `openai/gpt-6.2-sol` the same way on 2026-12-21. None of the three retired ids exists as a catalog row; their historical telemetry and price records are deliberately kept. The cutover `20261224120807` replaced both Claude 5.5 models with their 5.6 successors on 2026-12-24 by **retiring them in place**: the two 5.5 rows remain at sort 150 and 160 and are not `enabled`. The Gemini staging (C63) added Gemini Helium and Gemini Hydrogen on 2026-12-25, `enabled` but not selectable, so the catalog holds eleven rows. **Planned (C64):** the Hydrogen-only cutover leaves four selectable rows, with Gemini Hydrogen the only Google one (§4.7).
> - **Manual reasoning is open on every selectable row.** `20260919075655` (C45) activated it on the six models selectable then and granted `set_current_user_ai_reasoning` to `authenticated` only; the C59 cutover opened the three replacements on the same terms, and the GPT-6.2 Sol and Claude 5.6 cutovers opened their rows the same way, so all **seven** live rows are `reasoning_selectable` and each offers exactly the levels its own row lists (§4.7). Automatic remains the first and recommended option and is PaperLume's own per-model, per-operation choice (§4.9c).
> - **Selection is capability-gated, not plan-name-gated.** `can_select_ai_model` is re-proven server-side on every AI operation; a saved preference never substitutes for it. The **system default stays server-side** (`GEMINI_MODEL`, C34) and is Google. **Planned (C64):** Gemini Hydrogen becomes the default at a fixed step of its rollout, after the three-function redeploy and before the cutover.
> - **One credential name per provider**, server-side only — no generic shared key, and no credential value in the catalog, a request body, a log line or the browser.
> - **Transport, per current source:** Gemini 90 s with **zero** retries (permanent, C46); Anthropic and OpenAI one attempt each on their own independent 60 s ceilings. The Gemini change (C63, C64) keeps all three. Since 2026-12-25 Gemini Helium and Gemini Hydrogen requests also carry an output ceiling, 32,768 or 65,536 tokens by level (§4.9e).
> - **Data flow** — which provider receives research content, and what it receives — is [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §8 and is not restated here.
>
> **Production versus repository.** The bullets above are repository evidence. The dates and Production steps recorded in §§4.9a–4.9c are the **deployment record** ([deployment.md](deployment.md)), not a live check performed while writing this section.

### 4.9a Provider-adapter seam — deployed 2026-09-17 (AI-MULTI-PROVIDER-001A, C39)

The runtime above is now provider-neutral by construction. Model selection decides *which* model; a **provider adapter** decides *how* to speak to that provider; and a **runtime registry** decides which provider protocols PaperLume can speak at all.

- **At 001A completion, `google` was the only registered provider.** [`_shared/aiProviderRegistry.ts`](../supabase/functions/_shared/aiProviderRegistry.ts) held one entry. There was no Anthropic or OpenAI entry, no placeholder that throws "not implemented", no endpoint and no credential accessor for either — an unimplemented provider is **absent**, because a stub is something a later edit can finish by accident. **Since superseded:** 001B added the Anthropic and OpenAI adapters without registering them (§4.9b), and 001C registered `google`, `anthropic` and `openai` in `main` (§4.9c); the absent-not-stubbed rule still holds for any provider without a reviewed adapter. The registry is typed as a map from each provider id to the adapter *for that provider*, and an adapter's `generate` accepts only its own provider's models, so pairing the Google adapter with a model resolved for another provider is a compile error rather than a request.
- **Two allowlists, deliberately different.** `ai_model_catalog` authorizes **models** (§4.7); the registry authorizes **provider protocols**. The registry names no model string, so it is not a second copy of the catalog.
- **The Google adapter owns the protocol.** [`_shared/googleAiProvider.ts`](../supabase/functions/_shared/googleAiProvider.ts) is the only code that knows the Gemini `generateContent` URL, the request envelope, the `x-goog-api-key` header and the `candidates[0].content.parts[0].text` response envelope. Both operations hand it a provider-neutral request (system instruction, one user-content string, JSON response format) and receive normalized text, which their own existing strict parsers consume. Failures cross as a bounded kind plus an HTTP status — never a `Response`, a provider header or a provider error body.
- **The transport policy did not move and was not generalised.** The adapter calls `_shared/geminiTransport.ts`, whose 90-second / zero-retry policy is untouched and is explicitly *not* asserted to be correct for any future provider. That policy is Gemini-specific and **permanent** as of 2026-09-19 (C46 in [decisions-and-triggers.md](decisions-and-triggers.md)); Anthropic and OpenAI keep their own independent 60-second constants.
- **All four selectable models remained Gemini at 001A**, served by the one existing `GEMINI_API_KEY` (the two paid models arrived with 001E — §4.9c). No new secret, no migration, no catalog row and no Settings change was part of this work, and a future catalog row stays unusable until a real adapter is registered **and** given its own credential name.
- **Deployed with Phase 6 (2026-09-17).** 001A left every provider request, user-visible response and quota/refund outcome unchanged — its one deliberate difference is a log-only privacy hardening (C39). It stayed repository-only through 001B–001D and went live when **both** generation functions were deployed together (see [deployment.md](deployment.md) §7c for the bundle closure, which includes the three `_shared` modules it added).

### 4.9b Anthropic and OpenAI adapters — 001B checkpoint: implemented, deliberately unregistered (AI-MULTI-PROVIDER-001B, C40)

`AI-MULTI-PROVIDER-001B` added two complete provider protocols to the repository and made neither reachable. This section records that checkpoint; 001C has since registered both, and §4.9c is the current state.

- **Implemented in code:** `google` (registered), `anthropic` ([`_shared/anthropicAiProvider.ts`](../supabase/functions/_shared/anthropicAiProvider.ts), Claude Messages API) and `openai` ([`_shared/openAiProvider.ts`](../supabase/functions/_shared/openAiProvider.ts), OpenAI Responses API).
- **At 001B completion, registered and routeable: `google` only.** The registry described in §4.9a was unchanged: it held one entry and imported neither new module. A catalog row naming `anthropic` or `openai` fell back with `unsupported_provider`, and the Settings provider filter (§4.10) offered Google rows only. Both providers were implemented, so they were unregistered rather than absent.
- **Why 001B left them unregistered.** Both intended models reason by default: Claude Sonnet 5 runs adaptive thinking at effort `high`, and GPT-5.6 Terra reasons at effort `medium`. PaperLume intended its own per-operation policy, which did not exist yet, so registration waited for `AI-MULTI-PROVIDER-001C`.
- **Catalog at 001B completion:** Gemini rows only; no Claude Sonnet 5 or GPT-5.6 Terra row existed yet. Both were added later by `AI-MULTI-PROVIDER-001E` (`20260917201856`) and opened to users at Phase 8 (`20260918210017`, 2026-09-19) — see §4.9c.
- **Secrets:** none added. The intended future names are `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`; see [deployment.md](deployment.md) §3.2.
- **Output contract:** each operation now states its output as a JSON Schema, which the two new adapters enforce natively. The Google request is byte-identical, and the existing parsers remain the final authority.
- **User-visible behaviour:** unchanged. Production then still ran the pre-001A Google-only artifacts.
- **State immediately after 001C (historical checkpoint; superseded by §4.9c, which is authoritative for current state).** `google`, `anthropic` and `openai` were all registered in `main`, and the Settings provider-family filter (§4.10) included all three. PaperLume's own per-operation reasoning policy existed (C41). Anthropic and OpenAI were still **not live at that point**, and registration was no longer the reason: no Anthropic/OpenAI catalog row existed and neither credential was installed, although the deployed runtime had contained both registered adapters since the 2026-09-17 Phase 6 deploy. Both became live later, through `AI-MULTI-PROVIDER-001E` — see §4.9c.

### 4.9c Model-aware reasoning policy and provider activation — schema, frontend and generation Edge LIVE; paid providers LIVE since 2026-09-19; manual reasoning LIVE since 2026-09-19 (AI-MULTI-PROVIDER-001C, C41; AI-MANUAL-REASONING-001, C45)

`AI-MULTI-PROVIDER-001C` gives PaperLume its own reasoning policy, registers the two adapters 001B held back, and staged every user-facing part of it **off**; each of those locks has since been released by its own separately authorized step, the last of them on 2026-09-19.

- **Reasoning level is a PaperLume product control.** Settings → AI Model gains a **Reasoning level** control whose first option is always **Automatic (Recommended)**. Automatic is PaperLume's explicit per-model, per-operation choice, stored in `ai_model_catalog`: Analyze `minimal` (Gemini 3.5/3.6) or `low` (3.7/3.8), and organization suggestions `medium`. It is sent on every request and **never** inherited from a provider default. A manual level applies to both operations, and is available only once a specific model is pinned. On PaperLume default, the control shows Automatic and explains why it cannot be changed.
- **The catalog is the capability authority.** Each row lists its own supported levels, its two Automatic levels, and `reasoning_selectable`. The UI offers exactly that row's levels, and nothing it does not list.
- **LIVE in Production since 2026-09-19.** 001C shipped both manual-reasoning locks on — `reasoning_selectable = false` on every row and the setter RPC granted to **no role** — and `AI-MANUAL-REASONING-001`'s `20260919075655` (C45) released them together. Today all **six** current models expose their catalog-defined manual levels, and `set_current_user_ai_reasoning` is executable by `authenticated` only. Entitlement is unchanged and remains `can_select_ai_model`: the same capability as model selection, with no second flag. A manual level still requires a **pinned model** — PaperLume's own default permits no manual level, because the default can move server-side — and **Automatic remains the first and recommended option**, unchanged per model and per operation, applying to both operations when a manual level is chosen instead. Activation backfilled nobody, changed no Automatic level, added no second entitlement, and left the column DEFAULT `false`, so a **future** model starts `reasoning_selectable = false` until its own reviewed migration opens it. The bounded Production acceptance on 2026-09-19 verified the whole path — preference → resolver → reasoning policy → adapter → provider → telemetry — across **all three provider families** ([deployment.md](deployment.md) §15.2).
- **Providers registered: `google`, `anthropic`, `openai`.** The Settings provider filter moved with the runtime registry. At 001C this added **no model option** — no Claude Sonnet 5 or GPT-5.6 Terra catalog row existed and neither provider's secret was installed. **Both have since arrived** (`AI-MULTI-PROVIDER-001E`): the rows were staged on 2026-09-18, both credentials were installed, the Phase-7 canaries passed, and Phase 8 made the rows `selectable` on 2026-09-19 — so the filter now really does offer six models. Nothing in this file or in the Settings code changed to make that happen, which is the property §4.9a describes. Each provider reads only its own credential, and there is no generic key.
- **Output ceilings for the paid providers:** Analyze 4,096 tokens and Suggest 8,192, covering reasoning plus answer. These are safety bounds, not expected usage. Gemini Flash requests are sent no ceiling, as before; Gemini Helium and Gemini Hydrogen requests have carried 32,768 tokens at `minimal`, `low` and `medium` and 65,536 at `high`, `xhigh` and the provider default since the 2026-12-25 deploys (C63, §4.9e). One paid-provider exception (D6) has been live since `analyze-paper` v39 (2026-12-24) and stays in v40: Analyze on Claude Sonnet 5.6 and Claude Opus 5.6 at the resolved level `max` gets 8,192 tokens. Every other level on those two models, every other Analyze model and Suggest on every model is unchanged, so no paid-provider request asks for more than 8,192, and the 60 s Anthropic timeout stays as it is ([deployment.md](deployment.md) §18.4).
- **No commercial change.** One successful AI invocation is still one PaperLume AI quota unit at every reasoning level. There are no weighted credits, and the Pro baseline, the Free cap, the quota RPCs and pricing are untouched. Usage and cost telemetry is `AI-MULTI-PROVIDER-001D` (§4.9d).
- **Schema, frontend and generation Edge live.** Migration `20260912120000` was applied to Production on 2026-09-12, **before** the 001C pull request merged, as the rollout order requires ([deployment.md](deployment.md) §6.6). PR #280 then merged on 2026-09-13, and the automatic Vercel deployment put the 001C frontend — the Reasoning level control and account export v3 — live on `app.paperlume.app`. Neither step activated anything: at that point every staging lock above was still in place, so the control showed Automatic and offered no manual choice. The generation Edge Functions followed on **2026-09-17** (Phase 6: `analyze-paper` v27, `suggest-paper-organization` v11), so Gemini requests now carry the Automatic level. Anthropic and OpenAI were registered in the deployed runtime but were not yet live providers at that point. `AI-MULTI-PROVIDER-001E` (C43) then completed them in three authorized steps: migration `20260917201856` was applied on **2026-09-18**, adding `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra` as `enabled` but **not `selectable`**, and both credentials were installed the same day; the Phase-7 Production canaries passed on both providers (Analyze and Suggest each, one attempt); and Phase 8 (`20260918210017`) was applied on **2026-09-19**, setting `selectable = true` on exactly those two rows. **Both paid providers are now live and choosable by entitled users** — selection stays gated on `can_select_ai_model`, manual reasoning was opened catalog-wide the same day by `AI-MANUAL-REASONING-001` (C45, `20260919075655`), and the system default remains Google (C34).

### 4.9d Provider usage and cost-estimate telemetry — schema, writer and collection LIVE since 2026-09-17 (AI-MULTI-PROVIDER-001D, C42)

The measurement foundation PaperLume needs before it spends money across heterogeneous providers. It is **accounting, not billing**, and it changes no commercial rule.

- **`ai_provider_usage_events`** — one server-written row per AI operation that reached a provider: operation, provider, public model, reasoning decision, bounded outcome, real provider attempt count, provider-reported tokens (input with disjoint cached and cache-write subsets, output with a reasoning subset, and the provider's own total) and a cost estimate. NULL means **not known**, never zero.
- **The money column is a list-price estimate** (`list_price_estimate_usd`, exact `numeric`) at the provider's published standard paid-tier rate. It is not an invoice or actual spend, and it can be non-zero for a request that cost nothing on a provider free tier. `cost_status` says whether it is complete, a lower bound (retries, unmodeled usage), or absent because usage or pricing is missing.
- **Prices are versioned and snapshotted.** An append-only, effective-dated price book in code supplies rates; every estimated row stores the record id **and** the rates it used, so a later price change never re-prices history. At 001D launch only the four routeable Gemini models were priced, and Anthropic and OpenAI were deliberately left unpriced until their staging phase. `AI-MULTI-PROVIDER-001E` then added reviewed records for `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra` (C44), and the successful Phase-7 paid-provider telemetry was estimated against exactly those records — so all six catalog models of that time were priced. `AI-MODEL-CATALOG-REFRESH-001A` appended records for the three staged replacements (`…@2026-09-30`, C59). Their Phase-C canaries will therefore be measured rather than `unpriced`, once the bundle carrying them is deployed. All nine catalog rows of that time were priced. The Claude 5.6 records (`…@2026-12-23`) were deployed on 2026-12-23 in `analyze-paper` v38 and `suggest-paper-organization` v23, before the two rows opened, and all 11 canary events of 2026-12-24 were `estimated` against them; the retired 5.5 rows keep their records. The Gemini change (C63) appended `google/gemini-helium@2026-12-24` and `google/gemini-4-hydrogen@2026-12-24`, deployed on 2026-12-25 in `analyze-paper` v40 and `suggest-paper-organization` v25, so all eleven catalog rows are priced; it edited no earlier record (§4.9e).
- **Server-trusted.** No browser role can read or write the table; `service_role` holds `INSERT` alone. Rows cascade with the account and are not in the export archive.
- **No commercial change.** One successful AI invocation is still one PaperLume quota unit; nothing reads telemetry to decide quota, entitlement, pricing or access. No dashboard or billing UI exists.
- **Schema live since 2026-09-13; collection live since 2026-09-17.** Migration `20260913120000` was applied to Production on 2026-09-13, and the Privacy Policy disclosure is published (effective September 17, 2026). The table held no rows until the separately authorized Phase 6 deploy of both generation functions on 2026-09-17 put the provider-neutral runtime and its writer live ([deployment.md](deployment.md) §6.6a, §6.7). The bounded acceptance that followed recorded three events: two Gemini successes with provider-reported usage and list-price estimates, and one Google HTTP 503 with unknown usage and no estimate. Telemetry remains accounting only — it holds no entitlement, quota or pricing authority, and no dashboard reads it. Google was the only reachable provider when collection first went live. Claude Sonnet 5 and GPT-5.6 Terra later passed their Phase-7 canaries (2026-09-18) and were opened to users by Phase 8 (2026-09-19), so **all three provider families are live today**. Choosing a paid model remains gated on `can_select_ai_model`, and manual reasoning went live on 2026-09-19 when its activation migration was applied (C45), so telemetry now records a manual `reasoning_source` when a user has chosen a level. Reasoning level changes **no** quota or billing behaviour either way: one successful AI operation is one PaperLume quota unit at every level, and telemetry stays accounting only.

### 4.9e Gemini Hydrogen — cost comparison and maximum exposure (C63, C64; price records live since 2026-12-25, rollout planned)

`GEMINI-MODEL-UPGRADE-001A` prepared the move from the four Gemini Flash models to Gemini Helium and Gemini Hydrogen. Since the owner's decision of 2026-12-25 (C64) the planned move is to Gemini Hydrogen alone, at the same list price as Helium. This section gives what that move would cost at list price, and the most one call could cost. Apart from the measured canary figures, every figure was computed with exact decimal arithmetic from Google's published rates and PaperLume's own Production token counts; the script and its output are in the `001A` report's evidence. None of the figures is a charge.

**Four different things are called "cost" here.**

- **Free tier.** PaperLume's Google project runs on Google's unpaid tier, with billing not enabled (C29). Google charges nothing for those requests, so today's Gemini traffic costs $0 in cash. The unpaid tier's price is in its data terms instead: Google may use the content to improve its products ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §39). Google publishes no rate limits for either new model; it shows a project's limits in Google AI Studio.
- **List price.** Google's published standard paid-tier rate per million tokens. This is what the price book holds (§4.9d).
- **Estimate.** `list_price_estimate_usd`: the tokens Google reports for one request, multiplied by the list price in effect at that moment. It says what the request would cost at published rates, whichever tier served it.
- **Billing.** What Google would actually invoice. That exists only for a billing-enabled project, so PaperLume has no invoice to check an estimate against. Enabling billing or changing the service tier is an owner decision, and this change takes neither.

**The unpaid tier served both models on 2026-12-25.** Google's pricing lists both on its free tier, free of charge. Gemini Helium answered `001B`'s G1 and `001C`'s D1, D2 and D4, and Gemini Hydrogen answered D3 and D6, on PaperLume's project, whose billing an indirect reading found not enabled ([deployment.md](deployment.md) §19.7). That is evidence for those calls, not a standing guarantee: Google says a free-tier project may need verification, and that an unverified one is refused with `403 FREE_TIER_VERIFICATION_REQUIRED`. Such a refusal stops the rollout; it is not a reason to enable billing.

**List prices, per million tokens.**

| Model | Input | Cached input | Output, thinking included | Read on |
|---|---|---|---|---|
| Gemini Helium, Gemini Hydrogen | $1.50 | $0.075 | $7.50 | 2026-12-24 |
| Gemini 3.6 / 3.7 / 3.8 Flash, through 2026-12-31 | $0.75 | $0.075 | $3.75 | 2026-09-13 |
| Gemini 3.6 / 3.7 / 3.8 Flash, from 2027-01-01 | $1.50 | $0.15 | $7.50 | 2026-09-13 |
| Gemini 3.5 Flash (PaperLume's record) | $1.50 | $0.15 | $9.00 | 2026-09-13 |

Google's pricing page no longer lists Gemini 3.5 Flash or Gemini 3.7 Flash, and its deprecations page says requests to them are routed to 3.6 and 3.8 Flash. So the 3.5 Flash record no longer matches a listed price, and nothing PaperLume can see says which rate Google applies to a routed request. The record stays as it is, because every stored 3.5 Flash estimate used it.

**Per operation, and per 1,000 operations, at list price.** The first three token shapes are PaperLume's own Production telemetry; the last two are illustrative.

| Operation (input / output tokens) | Helium or Hydrogen | Flash 3.6–3.8, 2026 rate | Flash 3.6–3.8, 2027 rate | 3.5 Flash record |
|---|---|---|---|---|
| Analyze, Automatic `minimal` on 3.5 Flash (520 / 68) | $0.001290 · $1.29 per 1,000 | $0.000645 · $0.65 | $0.001290 · $1.29 | $0.001392 · $1.39 |
| Suggest, Automatic `medium` on 3.5 Flash (755 / 1,102, of which 835 thinking) | $0.009398 · $9.40 | $0.004699 · $4.70 | $0.009398 · $9.40 | $0.011051 · $11.05 |
| Suggest, manual `low` on 3.8 Flash, larger taxonomy (mean of two: 4,325 / 349.5) | $0.009109 · $9.11 | $0.004554 · $4.55 | $0.009109 · $9.11 | $0.009633 · $9.63 |
| Analyze with 1,000 output tokens (520 / 1,000) | $0.008280 · $8.28 | $0.004140 · $4.14 | $0.008280 · $8.28 | $0.009780 · $9.78 |
| Suggest with 4,000 output tokens (4,500 / 4,000) | $0.036750 · $36.75 | $0.018375 · $18.38 | $0.036750 · $36.75 | $0.042750 · $42.75 |

What the table shows:

- Per input and output token, Gemini Helium and Gemini Hydrogen cost the same as Flash 3.6–3.8 will from 2027-01-01, and twice what those models cost through 2026-12-31. Their cached input, $0.075, equals Flash's 2026 rate and is half its 2027 rate. On these shapes, which have no cached input, the move is cost-neutral from 2027 and doubles the list price if it lands earlier.
- Against the 3.5 Flash record, at which the Production default is estimated today, they are cheaper per output token ($7.50 against $9.00) and equal on input: about 7% less on the Analyze shape and 15% less on the Suggest shape.
- **The token counts are an assumption.** They come from Flash. The same request on Gemini Hydrogen may use more or fewer thinking tokens, and Gemini Hydrogen has no `minimal` level, so its Automatic Analyze runs at `low`. On 2026-12-25 one Suggest input (1,415 input tokens) was measured on Hydrogen: D3 at Automatic `medium` wrote 1,110 output tokens, 801 of them thinking, for $0.0104475 at list price, and D6 at manual `low` wrote 665, 365 of them thinking, for $0.00711. Hydrogen Analyze has not been measured. In all, `001B`'s calls were estimated at $0.002967 (G1; G2 reported no usage) and `001C`'s six at $0.038175, at list price, with no cash cost on the free tier.
- **Cached input** is counted once, as part of the input. Google caches repeated prompt prefixes on its own, and a read of that cache is billed at the cached rate. PaperLume's Gemini Helium and Gemini Hydrogen requests turn cache **writes** off. From 2027-01-12 Google bills Gemini 4 cache writes at 1.25 times the input rate and reports no count for them, so a write would make the estimate silently low.

**Maximum exposure per call.** For Analyze, output, thinking included, is the only part of a request PaperLume bounds; Suggest also refuses provider input over 300,000 characters (`input_too_large`) before any quota unit is spent. Each Gemini Helium or Gemini Hydrogen request carries a ceiling (`maxOutputTokens`): 32,768 tokens at the levels Automatic uses (`minimal`, `low`, `medium`), and 65,536 at manual `high` or `xhigh`, or when a request falls back to Google's own default level. Today's Flash requests send no ceiling, so their only bound is the model's own output limit. Google gave 65,536 tokens for 3.7 and 3.8 Flash (read 2026-09-03, C35); the table assumes the same for 3.5 and 3.6 Flash. Analyze input has no ceiling; each extra 1,000 input tokens adds $0.0015 at the new models' rate.

| Request | Output bound (tokens) | Output alone | With 2,500 input (Analyze) | With 20,000 input (Suggest) |
|---|---|---|---|---|
| Helium or Hydrogen, Automatic levels | 32,768 | $0.24576 | $0.24951 | $0.27576 |
| Helium or Hydrogen, manual `high` / `xhigh` | 65,536 | $0.49152 | $0.49527 | $0.52152 |
| Flash 3.6–3.8 today, no ceiling sent, 2026 rate | 65,536 | $0.24576 | $0.24764 | $0.26076 |
| Flash 3.6–3.8, no ceiling sent, 2027 rate | 65,536 | $0.49152 | $0.49527 | $0.52152 |
| 3.5 Flash record, no ceiling sent | 65,536 | $0.58982 | $0.59357 | $0.61982 |

- At the levels Automatic uses, the ceiling halves the worst case per call compared with Flash from 2027, and more than halves it compared with the 3.5 Flash record; it equals Flash's worst case at the 2026 rate. A manual `high` or `xhigh` call has the same worst case as Flash from 2027. At the Automatic ceiling, 1,000 Analyze calls would cost at most $249.51 at list price, with 2,500 input tokens each.
- A call that reaches its ceiling stops with `MAX_TOKENS`. PaperLume treats that as an incomplete answer: the user gets an error and their quota unit back. Google bills such a response in full, thinking included, so the worst case is a refunded call that costs the full amount at list price.
- Google's long-request guide says a failed or dropped non-streaming request costs $0, and PaperLume's Gemini requests are non-streaming, so a request PaperLume abandons at 90 seconds should not be billed. Google does not say whether it keeps generating after the client stops waiting; if that work were ever billed, the ceiling would bound it too. Google asks for client timeouts of at least 20 minutes for these models; PaperLume keeps 90 seconds (C46, C63).
- No Gemini path retries automatically, so one user action is at most one provider call.

**The canary bound (planned).** The five-call Hydrogen canary in [deployment.md](deployment.md) §19.7 is bounded at each call's ceiling and an assumed input: H1, Automatic Analyze, $0.24951 (2,500 input tokens); H2, manual `xhigh` Analyze, $0.49527 (2,500); H3, Automatic Suggest on a large library, $0.26826 (15,000); H4, Analyze on the system default, $0.24951 (2,500); and H5, Suggest on the system default, $0.25476 (6,000). That is $1.51731 at list price in all, within its $1.52 ceiling. On the free tier its cash cost is $0. Each 100 input tokens above the assumption adds $0.00015. *History:* `001A`'s eight-call canary was bounded at $2.50335; `001B` sent two of its calls and stopped.

### 4.10 Settings control — LIVE (AI-MODEL-SELECTION-001C)

Settings gains an **AI Model** section ([`AiModelSettingsSection`](../src/components/settings/AiModelSettingsSection.tsx)) over a focused data hook ([`useAiModelSettings`](../src/hooks/useAiModelSettings.ts)), composed by `SettingsDialog`. It adds **no migration, no RPC and no Edge Function change** — it consumes exactly the surfaces 001A shipped.

- **`access.canSelectAiModel` is the only gate.** No plan-name comparison, no email or user-id allowlist, no internal-role check and no browser-storage flag exists in the surface. The control is advisory: `set_current_user_ai_model` re-checks the same entitlement server-side, and 001B re-checks it again on every AI operation.
- **"Paperlume default" is a UI sentinel for the absence of a row.** Choosing it calls `clear_current_user_ai_model()`; it is never passed to the setter, and it deliberately does not embed the current provider model — so the browser never becomes a second authority for `GEMINI_MODEL` (C34). An explicit Gemini 3.5 pin and "no preference" render as distinct states even though they route identically today; once the default moves to Gemini Hydrogen (planned, C64), they no longer do.
- **The catalog supplies the options.** `ai_model_catalog` is read for `id, provider, display_name, enabled, selectable, sort_order`, ordered `sort_order` then `id`, and filtered to `enabled AND selectable` rows from provider families the shipped UI can route to. That provider boundary — `google`, `anthropic` and `openai` since 001C moved it with the runtime registry (§4.9c), `google` alone before that — names *providers*, never models, so it is not a duplicate model allowlist; it mirrors the runtime's own `unsupported_provider` refusal. The catalog held only Google rows until 001E, so until then the control offered only Gemini models; since Phase 8 (2026-09-19) the control has offered every `enabled AND selectable` row to entitled users, with no frontend change required: six then (four Gemini plus Claude Sonnet 5 and GPT-5.6 Terra), and seven today (four Gemini plus Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol). It does not offer the two retired Claude 5.5 rows, which are neither `enabled` nor `selectable`, or the two staged Gemini rows, which are not `selectable`. After the planned Hydrogen-only cutover (C64) it offers four, Gemini Hydrogen first, again with no frontend change.
- **Reads are user-scoped; writes go only through the two RPCs.** The preference read is a singleton with an explicit `.eq("user_id", <authenticated id>)` over the SELECT-own policy. There is **no** `INSERT`, `UPDATE`, `UPSERT` or `DELETE` against either table anywhere in the frontend — which the grant matrix would deny regardless. Opening Settings creates no row.
- **Authoritative, not optimistic.** The control is disabled while a write is in flight and refuses duplicate submissions; the saved preference is refetched from the server rather than assumed. Only `saved = true` is success — a malformed result is an error, never a silent success — and saving does not close the dialog.
- **Structured rejections map to bounded messages and refresh what they imply is stale.** `missing_entitlement` / `not_entitled` / `inactive_entitlement` → one access-oriented message plus a re-read of the access projection, since entitlement may have lapsed since the dialog opened. `unknown_model` / `model_disabled` / `model_not_selectable` → one catalog-staleness message plus a catalog + preference refresh. Raw Supabase or Postgres text is never rendered.
- **Lifecycle states are reported truthfully, never auto-corrected.** An `enabled = true, selectable = false` saved model is shown as the current, still-honoured choice but disabled for new selection, matching the runtime asymmetry in §4.9. A disabled or missing saved model reports that Paperlume is using the default — which is exactly what the runtime does — and is never silently rewritten. A non-entitled user holding a dormant preference is told it is inactive and can clear it but not change it, which is the UI expression of the intentionally entitlement-free clear RPC.
- **Unknown state fails closed.** No enabled control renders while access is loading; an access-lookup error, a catalog read failure and a preference read failure each remove the control and offer a bounded retry. A failed read is never shown as "no preference".
- **Capability-gated, not commercial.** The non-entitled state says model selection is available on eligible plans and carries **no** upgrade, checkout, pricing or purchase affordance. Public/commercial launch remains separately controlled.

---

## 5. Enforcement points

The table below is the per-action record of **where enforcement lives and whether it exists yet**. Read the Status column as authoritative: rows marked ✅ are enforced server-side and live; rows marked **Partial** or **Not implemented** describe the *intended* boundary that has not been built. Per §2.3, an unbuilt gate is not a gate. Client-side checks (where listed) exist purely to give the user fast feedback before the server roundtrip and are never the boundary.

### 5.1 Enforcement matrix

| Action | Client-side check (UX) | Server-side enforcement (truth) | Status |
|---|---|---|---|
| **Single AI analysis** | Header indicator shows used/remaining and an actionable message when the server returns 402. **No upgrade nudge exists** (C27). | Inside `analyze-paper`: the `consume_ai_quota` SECURITY DEFINER RPC atomically consumes a unit against `usage_counters` + `user_entitlements` (monthly on Pro, lifetime on Free) **before** the routed provider is called; `refund_ai_quota` refunds best-effort on provider failure. One successful AI invocation is one unit at every provider and every reasoning level (§4.9c). | ✅ **Implemented and live.** |
| **Bulk AI analysis** | Bulk run stops after the first authoritative quota response, with complete `analyzed + failed + not attempted = total` accounting. | Same per-call enforcement inside `analyze-paper`; the structured **HTTP 402** body lets the bulk loop stop cleanly. | ✅ **Implemented and live.** |
| **Attachment upload** | Read-only Settings → Storage gauge shows used / quota / remaining. The raw Postgres over-quota message on rejected uploads is **not** yet a friendly toast. | `BEFORE INSERT` trigger on `paper_attachments` does an atomic quota-gated check-and-consume against `user_storage_usage.used_bytes` vs `user_entitlements.storage_quota_bytes`; `AFTER DELETE` refunds, floored at zero. | ✅ **Implemented and live.** Error-message polish outstanding. |
| **Attachment privacy** | n/a | Bucket is `public = false`; the owner-scoped SELECT policy keys on the `{userId}/{paperId}/…` path prefix. Signed URLs are the client read path. | ✅ **Implemented and live.** |
| **Single paper add (manual / identifier)** | None today. *Intended:* refuse with a clear toast if `paper_limit` would be exceeded. | `safe_bulk_insert_papers` performs the atomic ownership-scoped insert, but **does not read `paper_limit` at all**. *Intended:* count existing papers and reject over the cap. | **Partial.** The RPC exists and is the right enforcement point; the per-plan cap is **not wired**. `user_entitlements.paper_limit` is stored but never enforced. |
| **Bulk import** | None today. *Intended:* refuse a batch larger than `import_batch_limit`, or one whose final count would exceed `paper_limit`. | Same RPC, same gap — no cap check. | **Partial**, for the same reason. Not a C27-blocked item: it is unbuilt enforcement, not billing. |
| **Identifier metadata fetch (PubMed / Crossref)** | None for MVP. | Function already caps each request at 50 identifiers. No per-month metering for MVP. | Sufficient. |
| **Synonyms / Exclusions feature access (Pro-only)** | *Intended:* hide / disable the feature surface for Free. | *Intended:* server-side check at the relevant RPC. `user_entitlements.premium_taxonomy_enabled` exists to carry this but is **read by nothing**. | **Not implemented.** Both pools are fully usable by every account today. Remains a launch blocker if they stay user-visible. |
| **AI model selection** | **Live:** a Settings control shown only when `useCurrentUserAccess().canSelectAiModel` is true (AI-MODEL-SELECTION-001C, §4.10). Advisory UX only — the server decides regardless. | `get_current_user_access().can_select_ai_model` projects `ai_model_selection_enabled AND plan_status IN ('active','trialing')`, fail-closed on a missing entitlement. `set_current_user_ai_model` re-checks the same entitlement plus the catalog allowlist (`enabled` **and** `selectable`) before writing; direct table writes are denied by grant and policy. **At runtime** (§4.9) `analyze-paper` and `suggest-paper-organization` re-check `can_select_ai_model` on **every** operation through the shared `_shared/aiModelSelection.ts` and honour a saved preference only when the catalog row is present, `enabled`, and served by an implemented provider adapter; every other outcome falls back to the system default. | **Fully live.** The entitlement, catalog, preference table, write RPCs, runtime routing **and the Settings control** are all in Production: 001C merged as PR #268 (commit `0ad72f6f4bb2a8cbb40ad1f7290f77b8c004de39`) and deployed through the normal Vercel path, so an entitled user can now set their own preference and the runtime honours it. Verified in Production on 2026-09-03 for an explicit Gemini 3.6 choice, on both Suggest and Analyze (C34). All catalog models are selectable in Production: migration `20260903120000` (C35) was applied on 2026-09-03, taking the Google rows to four, and the live control discovered all four dynamically; `AI-MULTI-PROVIDER-001E` then added the two paid rows and Phase 8 made them selectable on 2026-09-19, so the same control now offers six. Explicit routing to 3.7 and 3.8 is Production-verified; **successful generation on them is not** — the canary Suggest runs returned Google HTTP 503 (C35). |
| **Export (CSV / RIS / BibTeX, and the PFA-C02 full account ZIP export)** | None. | None for MVP — exporting one's own data is a baseline expectation, and data portability must not sit behind a plan. | Sufficient. Both export paths are implemented and deliberately ungated. |

### 5.2 The AI quota RPC pattern

The recommended shape (matches PR #130's SECURITY DEFINER + `auth.uid()` pattern):

```sql
-- Pseudocode; actual migration ships in the next phase.
CREATE FUNCTION consume_ai_quota(p_user_id uuid, p_n integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF p_user_id IS NULL OR p_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Unauthorized: user mismatch';
  END IF;
  -- Resolve plan + active period from user_entitlements / usage_counters.
  -- Atomic UPDATE … WHERE ai_used + p_n <= effective_quota RETURNING new ai_used.
  -- Return { ok: true, ai_used, ai_remaining } or { ok: false, error: 'quota_exceeded', reset_at }.
END;
$$;
```

`analyze-paper` calls `consume_ai_quota` first; only on `ok: true` does it dispatch to the routed provider through the runtime registry (§4.9a). On a hard provider failure, `refund_ai_quota` is called to undo the increment. Neither step branches on which provider was selected.

**Who may refund (C47, live in Production since 2026-09-25).** The two steps have different authorities. `consume_ai_quota` runs on the caller's own client and checks `p_user_id = auth.uid()` — spending your own unit is always yours to do. `refund_ai_quota` is **server-only**: executable by `service_role` alone, called through [`_shared/aiQuotaRefund.ts`](../supabase/functions/_shared/aiQuotaRefund.ts) (platform secret key, no caller Authorization header, one RPC), with the id the function authenticated. Before C47 the refund was granted to `authenticated` with only an `auth.uid()` check, which let a signed-in browser refund itself at will and consume again — AI usage stopped being bounded (C3). The refund stays best-effort and keeps every accounting rule (bucket selection, the C28 exempt fallback, the floor at zero). Rollout record: [deployment.md](deployment.md) §6.8.

### 5.3 Add-on credit packs (future)

When `consume_ai_quota` would return `quota_exceeded`, a future variant checks `usage_credits` and consumes from there if a remaining balance exists. The application code does not change; the consume RPC absorbs the credit-pack logic. This is **not built in MVP** but the schema and RPC contract should be shaped so the credit-pack feature is a strictly additive PR later.

---

## 6. Launch blockers (must ship before paid beta)

The following items **must** be complete before opening the closed paid pilot (Paddle Live mode under C18). They are the minimum bar at which charging users is defensible.

1. **Entitlement + quota schema.** ✅ **Implemented and applied to Production.** Migration `20260521010000_add_entitlement_usage_schema.sql` is in the aligned ledger. Five tables: `user_entitlements`, `subscriptions`, `usage_counters`, `subscription_events`, `usage_credits`. RLS posture: client SELECT-own only on `user_entitlements` and `usage_credits`; everything else server-only. Signup trigger extended to seed Free defaults. See [migration-history.md](migration-history.md) under "Commercial foundation — entitlement and usage schema".
2. **Server-side AI quota enforcement inside `analyze-paper`.** ✅ **Implemented, applied, and deployed.** Migration `20260521020000_add_ai_quota_rpcs.sql` is applied to Production and the `analyze-paper` Edge Function is deployed. `consume_ai_quota` is called before the routed provider; on `allowed=false` the function returns HTTP 402 `Payment Required` with a structured body and invokes no provider at all. `refund_ai_quota` is called best-effort if the provider call or response parsing fails after a successful consume. See [migration-history.md](migration-history.md) under "Commercial foundation — AI quota enforcement".
3. **Attachment bucket privacy hardening.** ✅ **Already implemented** in `20260327100000_private_attachments_bucket.sql` (repo-tracked, applied to remote since March 2026; retro-documented in `migration-history.md` during PR #144). Bucket is `public = false`; `attachments_owner_read` SELECT policy keys on the `{userId}/{paperId}/…` path prefix. Signed URLs are the client read path.
4. **Storage quota enforcement.** ✅ **Implemented and applied to Production** via `20260521030000_harden_attachment_privacy_and_storage_quota.sql`. Dedicated `user_storage_usage` table (BIGINT-typed `used_bytes`); `BEFORE INSERT` trigger does atomic check-and-increment via a single quota-gated UPDATE; `AFTER DELETE` trigger decrements floored at zero. Backfill computes real usage per existing user.
5. **Paddle integration** (C18, 2026-05-21; selected via the MoR provider-selection audit recorded in `migration-history.md` and PR #145's follow-up). Three Edge Functions: `paddle-webhook` (idempotent ingestion into `subscriptions` + recompute of `user_entitlements` via `recompute_entitlement_from_subscription`); `create-payment-session` (authenticated; creates a Paddle checkout/transaction with `custom_data: { supabase_user_id }`); `create-customer-portal-session` (authenticated; returns the Paddle customer portal URL). Signature verification on `paddle-webhook` is **mandatory** (`Paddle-Signature` header → `HMAC-SHA256(secret, ts + ":" + rawBody)` against `h1`; 5-second timestamp tolerance — public `atomica-software/deno_paddle_verify` library is the recommended helper). All provider-specific configuration lives in Supabase secrets (`PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRO_MONTHLY_PRICE_ID`, `APP_URL`); no client-side Paddle SDK; no `VITE_PADDLE_*` secret of any kind. A small migration extends the `provider` CHECK constraint on `subscriptions` and `subscription_events` to include `'paddle'` (and adds the value to `user_entitlements.billing_provider`, which has no CHECK today). **Implementation of this PR is blocked until owner-side Paddle setup is complete** — see `owner-decisions.md §2.1`.
6. **Privacy policy + terms + support URL + AI disclosure** linked from inside the app. The **Privacy Policy is done**: the app serves it at `https://app.paperlume.app/privacy` and links to it from the sign-in surface (2026-08-29) and from the authenticated Account menu (2026-08-29, 001C). Terms, support URL and AI disclosure remain outstanding and are still expected on the external marketing site — see §11.
7. **In-app account deletion.** ✅ **Implemented** (PFA-C04): the `delete-account` Edge Function authenticates the caller, requires the exact typed confirmation phrase server-side, deletes every Storage object under the account's `{userId}/` bucket prefix through the Storage API, and then calls `auth.admin.deleteUser(userId, false)` — a hard delete. Owned database rows are removed by the existing `ON DELETE CASCADE` foreign keys, so **no deletion RPC and no migration were required**; the cascade is pinned by `supabase/tests/database/008_account_deletion_cascade.test.sql`. The confirmation UI is Account → Danger zone, reached from the Account menu. **Retention exception:** `subscriptions.user_id` and `subscription_events.user_id` are `ON DELETE SET NULL` by design (§4.2 / §4.4), so those rows survive with a NULL `user_id` rather than being deleted. That is harmless today — C27 pauses billing, so no provider data reaches them — but **before commercial or public launch, provider/billing audit-history retention must be re-evaluated against the applicable legal and privacy requirements** (what may be retained, for how long, and in what form) once those tables actually hold real provider data. No retention policy is asserted here.
8. **Minimal monitoring / error tracking.** Sentry-equivalent on the client with PII redaction; Edge Function log inspection cadence documented.
9. **Per-user app-level rate limit on `analyze-paper`** (separate from the quota; defense in depth against credential abuse).
10. **Premium-feature gating for Synonyms / Exclusions** if those remain user-accessible — see §3.1.
11. **Production domain, hosting, and email architecture** on `paperlume.app` (C19). **Partially completed (2026-05-22):** ✅ Vercel custom domain `app.paperlume.app` connected; ✅ Resend transactional auth-email subdomain `auth.paperlume.app` wired into Supabase Auth Custom SMTP with SPF / DKIM / DMARC verified; ✅ Supabase Auth `Site URL` + `Redirect URLs` updated to `app.paperlume.app`; ✅ Paperlume-branded Auth email templates configured; ✅ multi-mailbox smoke test passed (inbox, not spam); ✅ app import smoke test passed on the new domain. **Still pending:** marketing site live on root `paperlume.app` with legal URLs (C14 / C16); Google Workspace business email on `paperlume.app` (required before broader beta if `support@paperlume.app` is referenced in user-facing templates — it is, in the customized Auth templates). See [`deployment.md §8a`](deployment.md) for the full pre-paid-beta checklist with completion status per item.

Items not on this list (mobile packaging, app-store assets, Labs/Teams shared libraries, add-on credit packs, annual SKU if Paddle makes it expensive, RTL/Hebrew) are explicitly **not** beta blockers.

---

## 7. Recommended future implementation order

**Items 1–5 are complete and live** — the commercial *foundations* (entitlement/usage schema, server-side AI quota, attachment privacy, storage quota, provider selection) are built, applied to Production, and no longer pending anything. They are retained below as the record of what the later steps build on, not as outstanding work.

**The resume point is item 6**, and it is **paused under C27**. Nothing from item 6 onward may be started without a new explicit owner decision — this section is a reactivation sequence, not a work queue.

1. **Commercial strategy docs pivot** *(PR #141, merged 2026-05-21).* ✅ Done.
2. **Entitlement + usage schema** — migration + RLS + Free-tier seeding. ✅ **Done — applied to Production.**
3. **AI quota enforcement in `analyze-paper`** — `consume_ai_quota` / `refund_ai_quota` RPCs + Edge Function wiring. ✅ **Done — applied and deployed.** The client quota surface also shipped: a header usage indicator plus an actionable message on the 402. It is **transparency only** — no upgrade, checkout, or paywall path was added (C27).
4. **Attachments privacy hardening + storage-quota enforcement** — ✅ **Done — applied to Production** (`20260327100000` privacy; `20260521030000` quota). The read-only Settings → Storage gauge also shipped, again transparency-only.
5. **MoR provider-selection audit** — short audit between Paddle and Lemon Squeezy producing a dated C18 owner decision recording the choice. ✅ **Completed (C18, 2026-05-21) — Paddle selected.** Lemon Squeezy retained as fallback only. See `decisions-and-triggers.md` C18.
6. **Owner-side Paddle setup gate** (no code; owner action). Paddle Sandbox account; KYB / business verification; domain verification; Product creation; $15 / month recurring Price; capture Price ID; Paddle API key; webhook signing secret once endpoint is registered; customer portal config; `APP_URL` decided. **Paused (C27) — off the active critical path; not the recommended next task.** This sequence resumes only after a new explicit owner decision to return to launch work.
7. **Paddle integration** — three Edge Functions (`paddle-webhook`, `create-payment-session`, `create-customer-portal-session`) + `_shared/paddle.ts` initializer + two SECURITY DEFINER RPCs (`set_billing_customer`, `recompute_entitlement_from_subscription`) + a small migration extending the `provider` CHECK constraints to include `'paddle'`. Blocked on #6 (owner setup gate).
8. **UI: paywall / upgrade** — `<UpgradeNudge>` component, Settings → subscription / Paddle customer portal / cancel. **Not** quota *display*: the AI header indicator, the 402 message, and the Settings → Storage gauge already shipped as transparency-only surfaces. What remains here is strictly the upgrade/checkout path, plus friendlier surfacing of the raw `Storage quota exceeded` Postgres error.
9. **Privacy + AI disclosure + support links.** Two of the three halves are done. **Account deletion** shipped in PFA-C04 (the `delete-account` Edge Function plus the Account → Danger zone surface). The **Privacy Policy** shipped in PAPERLUME-PRIVACY-001B — app-served at `/privacy`, linked from the sign-in page and, since 001C, from the authenticated Account menu, so it needs no marketing site (§11). What remains is the AI-disclosure and support URL wiring, which still depends on the marketing site.
10. **Closed technical beta on Paddle Sandbox.** Internal testing only; not "paid beta" because Paddle is in Sandbox mode.
11. **Closed paid pilot on Paddle Live** — small invited cohort with real charges.
12. **Open beta** — public sign-up; marketing site live; Labs / Teams "Contact Sales" lead capture form live.

Each item produces its own PR and `migration-history.md` entry per `docs/documentation-policy.md`.

---

## 8. Billing-provider neutrality (Paddle MVP under MoR-first, multi-provider-ready)

The same `user_entitlements` and `subscriptions` rows can be produced by:

- **Paddle** (web, MVP per C18 — selected provider under the C17 MoR-first architecture), via a `paddle-webhook` Edge Function that verifies `Paddle-Signature` via HMAC-SHA256 over `ts:rawBody`. **This is the only provider we ship in MVP.**
- **Lemon Squeezy** (fallback only per C18; not implemented in MVP). Would be revisited if Paddle onboarding fails or Paddle materially changes policy.
- **Apple IAP** (future iOS app), via an `apple-notification` Edge Function that verifies Apple Server-to-Server Notifications V2 JWS.
- **Google Play Billing** (future Android app), via a `google-rtdn` Edge Function subscribed to Real-Time Developer Notifications.
- **RevenueCat** (optional cross-platform unification later), via a `revenuecat-webhook` Edge Function.
- **Stripe** (retained as a future option only if owner constraints change — e.g., the operator later forms a US / UK / EU entity that opens direct Stripe support without the LLC overhead). Not the MVP path per C17.
- **Manual** (admin-issued comp / press / refund-and-extend), via a small admin RPC.

Each ingestion path is responsible for:

1. Verifying the upstream signature.
2. Idempotently UPSERTing into `subscriptions`.
3. Recomputing the user's current entitlement (latest active row wins) and writing the snapshot to `user_entitlements`.
4. Appending an audit row to `subscription_events`.

Because every ingestion path lands data in the same internal model, **the application code never imports a billing SDK**. Adding a new provider later is a purely additive change — no application refactor.

---

## 9. Why commercial state is not added to `profiles`

(Unchanged from the pre-pivot architecture; same five reasons apply equally to the PLG / MoR-first model from C17 and to the Paddle-as-MVP-provider selection from C18.)

It would be technically possible to add `plan`, `subscription_status`, `ai_monthly_quota`, `ai_used_this_period`, `storage_used_bytes` etc. as new columns on `profiles`. We chose not to:

1. **Mixed write authority.** `profiles` today is client-writable for the user's own row (display name, PubMed API key). Commercial state must be **server-write-only**. Splitting tables avoids fine-grained per-column GRANTs and the bug class of "the wrong column slipped into a client-side update payload."
2. **Different lifecycle.** Profile data is set by the user at any time. Commercial state is set by webhooks and period jobs on cadences the user does not control.
3. **History.** A user can have multiple historical subscriptions; squashing them into a single profile row loses information needed for support and reconciliation.
4. **RLS surface.** Tightening RLS on a multi-purpose `profiles` table is harder than tightening RLS on a single-purpose `user_entitlements` table.
5. **Provider neutrality.** Provider-specific fields (`billing_customer_id`, `billing_subscription_id`, `raw_payload`) belong with the subscription record, not in `profiles`.

`profiles` may later carry a *cached* `plan` value for query convenience, but the source of truth is `user_entitlements` / `subscriptions`.

---

## 10. Explicit non-goals for MVP

These are intentionally **out of scope** for the first commercial release:

- **7-day time-based trial.** Replaced by Free forever + AI teaser per §1.
- **Paid AI-free Core tier.** Replaced by Free / Pro per §3.
- **Teams / multi-user libraries / shared libraries.** Labs / Teams is roadmap / Coming Soon / Contact Sales only; not self-serve. See §3.3.
- **Collaboration features** of any kind (comments, shares, real-time co-edit).
- **Credit packs / one-time AI top-ups.** Future architecture-supported but not built in MVP. See §5.3.
- **Family sharing / household plans.**
- **Coupon and promo-code logic** beyond what Paddle supplies for free.
- **Apple IAP / Google Play Billing / RevenueCat.** All deferred to the post-web-launch mobile packaging phase.
- **Mobile-native packaging.** Capacitor / React Native / true native shells are not built. Web-first; mobile is later.
- **Hebrew / RTL.** English-only LTR.
- **Education / student / non-profit pricing.** Out of scope unless owner adds.
- **Per-region pricing differentiation** beyond Paddle's defaults.

When any of the above is later approved as in-scope, it must be added as a separate, dated decision in [decisions-and-triggers.md](decisions-and-triggers.md) and accompanied by its own architecture section here.

---

## 11. Legal pages location

Legal pages are split across two locations. **The split is deliberate — there is no longer a single rule that covers all of them.**

**The Privacy Policy is served by the application.** The owner superseded C16 for this page alone (2026-08-29, PAPERLUME-PRIVACY-001B): [`src/pages/Privacy.tsx`](../src/pages/Privacy.tsx) holds the owner-approved copy, the public unauthenticated route `/privacy` renders it, and `https://app.paperlume.app/privacy` is the **authoritative published Privacy Policy** — not a draft, and not a copy of something hosted elsewhere. See C16 in [`decisions-and-triggers.md`](decisions-and-triggers.md).

**Terms of Service, AI disclosure and Support / contact** remain governed by the original plan: they **live on an external marketing site** (Webflow, Framer, or another dedicated marketing-site platform; owner choice), and the app links to HTTPS URLs hosted on that site rather than serving them from the repository. That plan stands unless it is separately superseded later, the way the Privacy Policy was.

- **In-app surface.** *Implemented today:* **two** Privacy Policy entry points, both pointing at the in-app `/privacy` route. Signed out, the legal footer of the sign-in page (`/auth`); signed in, the **Account menu** — the authenticated email dropdown in the sidebar, which also opens the Account dialog and Sign out. Privacy is deliberately **not** in Settings: Settings configures the application (PubMed API key, storage usage), and the Account menu is where account-level and legal surfaces live. *Still unimplemented:* "Terms" and "Support" links out to the external URLs, and the "AI disclosure" line at the Analyze action.
- **Where the authoritative copy lives.** For the **Privacy Policy** it is this repository: the application serves the owner-approved text directly, and there is no external copy that outranks it. For **Terms, AI disclosure and Support** the authoritative published copies will be on the external site; repo-tracked drafts of those may be created later for versioning convenience but would not be authoritative.
- **Legal review.** Text on the external site must be reviewed by an appropriate professional before public launch. This document does not attempt to draft legal copy; doing so without review would be irresponsible.

---

## 12. Cross-references

- [quotas-and-pricing.md](quotas-and-pricing.md) — provisional plan structure, MVP baseline values, instrumentation requirements, open pricing questions.
- [store-launch-checklist.md](store-launch-checklist.md) — App Store / Play Store readiness items (deferred to post-web-launch; retained for the future mobile phase).
- [deployment.md](deployment.md) — current deployment runbook.
- [documentation-policy.md](documentation-policy.md) — the documentation update rule for all subsequent PRs.
- [decisions-and-triggers.md](decisions-and-triggers.md) — captures the 2026-05-21 commercial strategy pivot (C7–C15) and the prior C1–C6 entries it supersedes / refines.
- [owner-decisions.md](owner-decisions.md) — compact ledger of resolved and still-pending commercial decisions.
