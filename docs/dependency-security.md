# Dependency Security

> **Status: active.** This is the authoritative current-state document for npm dependency security: what `npm audit` reports **now**, which bounded remediation work is complete, what remains deferred, and the policy future remediation follows. Historical implementation evidence (advisory tables, dependency paths, CI logs, merge topology) is **not** duplicated here — it lives in Git history, the merged PRs, and `package-lock.json`.

## Purpose and authority

- This document owns the **current dependency-security posture** and the **remediation policy**. When an audit result or a remediation boundary changes, fix this file.
- It is **not** a chronology. Per-cluster implementation detail belongs to the merged PRs listed below.
- Supabase/Postgres security (RLS, RPC grants, Auth advisors) is a separate concern owned by [decisions-and-triggers.md](decisions-and-triggers.md) and [pfa-c03-staging-and-security-test-plan.md](pfa-c03-staging-and-security-test-plan.md). Dependency remediation has never changed schema, RLS, migrations, or Supabase Production.
- GitHub code-scanning (CodeQL) alerts concern first-party code, not dependencies, and this document does not count them. On 2026-11-23, 18 were open on `main`. A read-only triage classified all 18 that day; its outcome is recorded under [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). On `main` `cec11199` on 2026-11-24, 18 were still open, and on `main` `a110b4ce` later that day still 18. The [BibTeX codec](#bibtex-codec-and-record-integrity-codeql-q1) work for repair group Q1 merged that evening as `ded56c63`. CodeQL's analysis of that commit closed alerts 7 and 9–15 and left 10 open, and 10 were still open on 2026-11-25. The first-party [CSV formula injection](#csv-formula-injection-cwe-1236) finding is recorded here too, although no CodeQL rule reports it. So is [BibTeX citation-key uniqueness](#bibtex-citation-key-uniqueness), whose fix merged on 2026-11-25 as `a9c40ea6`. CodeQL's analysis of that commit reported the same 10 open alerts, and 10 were still open on 2026-11-27. So is [RIS record integrity](#ris-record-integrity), whose fix merged on 2026-11-27 as `4c454769`; CodeQL's analysis of that commit again reported 10 open alerts. Repair group Q2, [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2), was proposed in PR #377 on 2026-11-27. Independent review sent it back because the Edge text it returned met a defect in the client's entity decoder; the revision corrected that decoder too, the one CodeQL alert 6 points at. A second review asked that browser tabs still running the old decoder read the Edge text correctly as well, that the identifier claims be qualified, and that the deployed function be read; revision 001B did all three. Review approved 001B in substance and left one policy to the owner, whether a malformed DOI may identify a paper; revision 001C applied the owner's decision. PR #377 merged on 2026-11-28 as `d5074ee9`. CodeQL's analysis of that commit closed alerts 2–6 and 8 and left 4 open (1, 16, 17 and 18), and 4 were still open that evening. The corrected Edge Function was deployed to Supabase that evening as a separate step, which changed no alert; see [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e). The first part of the rest of Q3, [Edit Paper write integrity](#edit-paper-write-integrity-codeql-q3-part-1), merged on 2026-11-30 as PR #380 (`175995b0`) and is live in Production; CodeQL's analysis of that commit left the same 4 alerts open, none of which points at that code. The second part, [acquisition decode-once](#acquisition-decode-once-and-pre-enrichment-keywords-codeql-q3-part-2), merged on 2026-12-01 as PR #381 (`74c7a168`) and is live in Production; CodeQL's analysis of that commit again left alerts 1, 16, 17 and 18 open, and no alert points at that code either. The third part, [author representation](#author-representation-codeql-q3-part-3), merged on 2026-12-14 as PR #398 (`b4ef9faa`) and is live in Production; CodeQL's analysis of that commit left the same four alerts open, and none of them points at that code. The fourth part, [HTML-sink protection](#html-sink-protection-codeql-q3-part-4), merged on 2026-12-16 as PR #400 (`573efff0`) and is live in Production. It closed no CodeQL alert: the same four were open after the release. Repair group Q4, [test-oracle hygiene](#test-oracle-hygiene-codeql-q4), merged on 2026-12-26 as PR #413 (`b201fc62`). It corrects the test code those four alerts point at. CodeQL's analysis of that commit closed all four, and no CodeQL alert was open afterwards: all 18 are fixed, and none was dismissed.

## Current audit state

**Dated snapshot, 2026-11-23.** `npm audit` after a clean `npm ci` that did not mutate `package-lock.json`:

| Graph | `main` `dee28f4d` (before the Vite remediation) | With the [Vite remediation](#vite-development-server-rce--remediated) (`package-lock.json` SHA-256 `8ab396ef…`) |
|---|---|---|
| Full (incl. dev) | **17** — 4 high / 13 moderate | **16** — 3 high / 13 moderate |
| Production only | **7** — 3 high / 4 moderate | **7** — 3 high / 4 moderate |

`npm audit` counts package entries, including the parents through which a vulnerable package is reached. The advisories behind these counts are listed under [Open findings](#open-findings-2026-11-23). **Neither graph is clean:** advisories published or revised after the 2026-09-20 measurement reopened both graphs with no change to this repository.

GitHub's Dependabot reported **15 open alerts** on `main` `dee28f4d` on 2026-11-23. Alerts 9–13 are the five indexed Vite advisories that the Vite remediation also moves past. GitHub closes alerts only after a change reaches `main`, so confirm their state there. The critical Vite advisory itself reached neither Dependabot nor `npm audit`: on 2026-11-23 it was published in the Vite repository but not in GitHub's Advisory Database.

**After the Vite remediation merged (2026-11-23).** On `main` `626f794f`, Dependabot showed **11 open alerts**. Alerts 9–13 closed as fixed. The same rescan opened alert **20**, for `minimatch` [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (moderate). That advisory had been in GitHub's database since 2026-10-30 and `npm audit` already counted it. Dependabot had simply not evaluated this lockfile until the merge changed it. `npm audit` on `main` `626f794f` matched the Vite-remediation column above. The 18 CodeQL alerts were unchanged.

**With the [React Router patch set](#react-router-patch-set--7186) (2026-11-23).** Its lockfile (`package-lock.json` SHA-256 `3d0accdd…`) measures the same as `main` `626f794f`: **16** full (3 high / 13 moderate) and **7** production (3 high / 4 moderate), with the same packages and the same advisories. The eight advisories the patch set addresses are published only in the packages' own repositories, not in GitHub's Advisory Database, so they move neither `npm audit` nor Dependabot. It merged the same day as `ae201aff`. On `main` `ae201aff`, `npm audit` again measured 16 full and 7 production, Dependabot showed the same 11 open alerts, and CodeQL showed 18.

**With the [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set) (2026-11-23).** This change's lockfile (`package-lock.json` SHA-256 `d8ab7215…`) measures **10** full (1 high / 9 moderate) and **1** production (1 high, `zod`). It removes six entries from each report:
- `brace-expansion`, `glob`, `postcss-selector-parser`, `source-map-js` and `sucrase` from both;
- `@tailwindcss/typography` from the full report;
- `minimatch` from the production report, because its remaining copy is dev-only.

Dependabot closes an alert only after a change reaches `main`. This change should close alerts 1, 3, 5, 6, 8, 17 and 18, and leave alerts 14, 15, 16 and 20 open. That is a projection: after the merge, re-read the alert list, because the same rescan can also open alerts, as it did with alert 20.

**After the CSS and build-toolchain patch set merged (2026-11-23).** It merged as `802d96b8`. On that commit, `npm audit` measured 10 full and 1 production, as projected above, and Dependabot showed **4 open alerts**: 14, 15, 16 and 20. Alerts 1, 3, 5, 6, 8, 17 and 18 had closed as fixed, and no alert had opened. CodeQL still showed 18.

**With the [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) (2026-11-23).** This change's lockfile (`package-lock.json` SHA-256 `e01b6944…`) measures **1** full and **1** production finding, both `zod` (high). It removes nine entries from the full report: `minimatch`, the six `typescript-eslint` entries that reach it, `@vitest/mocker` and `vitest`. The production report is unchanged. This change should close alerts 14, 15 and 20 and leave alert 16 open. That is again a projection, to be re-read after the merge.

**After the test and lint toolchain patch set merged (2026-11-23).** PR #371 merged at 18:43:58 UTC as `94ef1b2c`, and Production `dpl_8tc4Jr8v` was built from it. On that commit, `npm audit` measured 1 full and 1 production finding, both `zod`, as projected above. Dependabot reported alerts 14, 15 and 20 fixed at 18:45:15 UTC and opened none, which left **1 open alert**: 16 (`zod`). CodeQL still showed 18.

**With the [Zod 4 migration](#zod-4-migration) (2026-11-23).** Its lockfile (`package-lock.json` SHA-256 `48869379…`) measured **0** full and **0** production findings. Dependabot closes an alert only after a change reaches `main`, so alert 16 stayed open until the migration merged. Closing it would leave no open Dependabot alert, but that was a projection, to be re-read after the merge.

**After the Zod 4 migration merged (2026-11-24).** PR #372 merged at 04:43:34 UTC as `cec11199`, and Production `dpl_413PdQNt` was built from it; it was READY at 04:44:02 UTC. On that commit, `npm audit` measured 0 full and 0 production findings, as projected above. Dependabot reported alert 16 fixed at 04:44:17 UTC and opened none, which left **0 open alerts**. CodeQL still showed 18. Re-measured at 07:45 UTC the same day, all of these were unchanged.

**After the CSV export hardening merged (2026-11-24).** PR #373, a first-party change with no dependency delta, merged at 09:40:45 UTC as `a110b4ce` (see [CSV formula injection](#csv-formula-injection-cwe-1236)). Re-measured on that commit at 10:10 UTC: `npm audit` 0 full and 0 production findings after a clean `npm ci`, **0 open Dependabot alerts**, 18 open CodeQL alerts and 0 secret-scanning alerts.

**After the BibTeX codec merged (2026-11-24).** PR #374, a first-party change with no dependency delta, merged at 22:43:26 UTC as `ded56c63` (see [BibTeX codec and record integrity](#bibtex-codec-and-record-integrity-codeql-q1)). Re-measured on 2026-11-25 between 06:10 and 06:35 UTC: `npm audit` on that commit found 0 full and 0 production findings after a clean `npm ci`, with `package-lock.json` SHA-256 `48869379…`, unchanged since the Zod 4 migration. GitHub showed **0 open Dependabot alerts**, 10 open CodeQL alerts and 0 secret-scanning alerts. The CodeQL count fell from 18 because that merge fixed alerts 7 and 9–15.

**After the citation-key uniqueness fix merged (2026-11-25).** PR #375, a first-party change with no dependency delta, merged at 21:02:19 UTC as `a9c40ea6` (see [BibTeX citation-key uniqueness](#bibtex-citation-key-uniqueness)). The post-merge qualification that evening reported `npm audit` 0 full and 0 production findings after a fresh `npm ci`, **0 open Dependabot alerts**, 10 open CodeQL alerts and 0 secret-scanning alerts. Re-measured on that commit on 2026-11-27 between 04:52 and 04:57 UTC: `npm audit` found 0 full and 0 production findings after a clean `npm ci`, with `package-lock.json` SHA-256 `48869379…`, unchanged since the Zod 4 migration. GitHub showed 0 open Dependabot alerts, 10 open CodeQL alerts (1–6, 8 and 16–18) and 0 secret-scanning alerts.

**After the RIS record-integrity fix merged (2026-11-27).** PR #376, a first-party change with no dependency delta, merged at 10:53:54 UTC as `4c454769` (see [RIS record integrity](#ris-record-integrity)). Re-measured on that commit between 14:40 and 14:55 UTC the same day: `npm audit` found 0 full and 0 production findings after a clean `npm ci`, with `package-lock.json` SHA-256 `48869379…`, unchanged since the Zod 4 migration, and `npm ls --all` reported no problem. GitHub showed 0 open Dependabot alerts, 10 open CodeQL alerts (1–6, 8 and 16–18) and 0 secret-scanning alerts.

**After the Edge metadata text extraction merged (2026-11-28).** PR #377, a first-party change with no dependency delta, merged at 15:05:34 UTC as `d5074ee9` (see [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2)). Re-measured on that commit between 19:39 and 19:44 UTC the same day, after its Edge Function was deployed: `npm audit` found 0 full and 0 production findings after a clean `npm ci --ignore-scripts`, with `package-lock.json` SHA-256 `48869379…`, unchanged since the Zod 4 migration, and `npm ls --all` reported no problem. GitHub showed 0 open Dependabot alerts, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts. The CodeQL count fell from 10 because CodeQL's analysis of that commit closed alerts 2–6 and 8.

**A new critical advisory on `main` (2026-12-01).** PRs #380 and #381, first-party changes with no dependency delta, merged on 2026-11-30 and 2026-12-01 as `175995b0` and `74c7a168`. Measured on `main` `74c7a168` on 2026-12-01 between 16:25 and 16:35 UTC, after a clean `npm ci --ignore-scripts`, with `package-lock.json` SHA-256 `48869379…`, unchanged since the Zod 4 migration: `npm audit` found **1 critical** finding in the full graph and **0** in the production graph, and `npm ls --all` reported no problem. The finding is `cross-spawn` 7.0.6, a development dependency reached only through `eslint`, for [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), which GitHub's Advisory Database published at 02:58:48 UTC that day; see [cross-spawn Windows command injection](#cross-spawn-windows-command-injection-cve-2026-137199). The repository did not change; the advisory database did. GitHub showed 0 open Dependabot alerts, so Dependabot had raised none for it, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts.

**With the [cross-spawn remediation](#cross-spawn-windows-command-injection-cve-2026-137199) (2026-12-01).** Its lockfile (`package-lock.json` SHA-256 `bd09790e…`) measured **0** full and **0** production findings after a clean `npm ci --ignore-scripts` while it was proposed in Draft PR #382, when `main` still measured 1 full finding.

**After the cross-spawn remediation merged (2026-12-01).** PR #382, whose only dependency change is to `package-lock.json`, merged at 19:05:13 UTC as `1d9c8e19`, and Production `dpl_8zQ72i3s` was built from it (see [Merge and release (cross-spawn)](#merge-and-release-cross-spawn)). Measured against `main`'s `package-lock.json` (SHA-256 `bd09790e…`) on 2026-12-02 at 06:46 UTC: `npm audit` found 0 full and 0 production findings. GitHub showed 0 open Dependabot alerts, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts.

**A new low advisory on `main` (2026-12-04).** PRs #383 to #386, first-party changes with no dependency delta, merged between 2026-12-04 and 2026-12-06, so `package-lock.json` (SHA-256 `bd09790e…`) was still the one the cross-spawn remediation merged. Measured on `main` `9a634be2` on 2026-12-06 at 17:49 UTC with `npm audit --package-lock-only`: **1 low** finding in the full graph and **0** in the production graph. The finding is `minimatch` 11.0.9, a development dependency reached only through `@typescript-eslint/typescript-estree`, for [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) (11.0.6 to 11.0.9 affected, fixed in 11.0.10), which GitHub's Advisory Database published at 21:52:16 UTC on 2026-12-04. The dependencies did not change; the advisory database did. It was not remediated at that measurement. `@typescript-eslint/typescript-estree` accepts `^11.0.1`, so a lockfile-only update could reach 11.0.10, as a separate dependency change; the remediation went to 11.0.12 instead (next paragraph). GitHub showed 0 open Dependabot alerts and none for this advisory in any state, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts. After that reading, Dependabot opened alert 21 for this advisory at 02:44:43 UTC on 2026-12-07, and its update, PR #388, at 02:45:44 UTC.

**After the `minimatch` remediation merged (2026-12-12).** PR #388, Dependabot's update whose only change is to `package-lock.json`, merged at 11:59:26 UTC as `5eba7099`, and Production `dpl_BPQi7Lw8` was built from it (see [Merge and release (minimatch)](#merge-and-release-minimatch)). It moves the nested `minimatch` under `@typescript-eslint/typescript-estree` from 11.0.9 to **11.0.12**; the root `minimatch` 3.1.5 does not move. Measured on `main` `5eba7099` (`package-lock.json` SHA-256 `7dd28758…`) on 2026-12-12 at 12:01 UTC, after a clean `npm ci`: `npm audit` found **0** full and **0** production findings, and both exited zero. Dependabot closed alert 21 as fixed at 11:59:31 UTC; it was not dismissed. Re-read at 12:30 UTC, GitHub showed 0 open Dependabot alerts, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts. `npm audit` and Dependabot read only GitHub's Advisory Database, so these counts do not cover the two upstream-only `minimatch` advisories; 11.0.12 is outside those by their published ranges (see [minimatch low advisories](#minimatch-low-advisories-ghsa-3924-r96c-gp9w)).

**Three new high findings on `main` (2026-12-21).** No change merged between 2026-12-12 and 2026-12-22 touched a dependency, so `package-lock.json` (SHA-256 `7dd28758…`) was still the one the `minimatch` remediation merged. Measured on `main` `ba1a9f85` on 2026-12-22 at 19:05 UTC, after a clean `npm ci`: `npm audit` found **3 high** findings in the full graph and **1 high** in the production graph, and both exited nonzero.
- `papaparse` 5.5.3, in both graphs, for [GHSA-2m3w-6mh6-8j3w](https://github.com/advisories/GHSA-2m3w-6mh6-8j3w). It is a runtime dependency and parses CSV files in the web bundle; see [CSV import and PapaParse](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w).
- `parse5` 7.3.0, in the full graph only, for [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84), and `jsdom` 20.0.3, the development dependency that installs it, which `npm audit` counts as a finding of its own.

GitHub's Advisory Database published the first advisory on 2026-11-12 and the second on 2026-11-19, and reviewed both on 2026-12-21, at 19:19:53 and 19:30:50 UTC. The dependencies did not change; the advisory database did. Dependabot opened alert 22 for `papaparse` at 22:19:17 UTC that day, and its update to 5.7.1, PR #406, at 22:20:35 UTC. Read on 2026-12-22 at 19:43 UTC, GitHub showed that 1 open Dependabot alert and none for `parse5` or `jsdom` in any state, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts.

**With the [PapaParse upgrade](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w) (2026-12-22).** Its lockfile (`package-lock.json` SHA-256 `9e4e0fe7…`) measured **2** full findings, `parse5` and `jsdom` (both high), and **0** production findings after a clean `npm ci` while it was proposed in Draft PR #407, when `main` still measured 3 full findings and 1 production finding and alert 22 was open.

**After the PapaParse upgrade merged (2026-12-23).** PR #407 merged at 06:44:53 UTC as `2d4c73b2`, and Production `dpl_6bP69VFz` was built from it (see [Merge and release (PapaParse)](#merge-and-release-papaparse)). Measured on that commit at 06:47 UTC, after a clean `npm ci`, with `package-lock.json` SHA-256 `9e4e0fe7…`: `npm audit` found **2 high** findings in the full graph, `parse5` 7.3.0 and its parent `jsdom` 20.0.3, and exited nonzero, and `npm audit --omit=dev` found **0** and exited zero. **The full graph is not clean.** `parse5` reaches only the development graph, and it is deferred, not remediated; see [Limitations (PapaParse)](#limitations-papaparse). Dependabot closed alert 22 as fixed at 06:44:59 UTC. Its alert 23, for `parse5`, was created and automatically dismissed at 01:16:45 UTC the same day, before the merge, and GitHub records no reason for the dismissal. Read on 2026-12-23 at 13:25 UTC, GitHub showed 0 open Dependabot alerts, 4 open CodeQL alerts (1, 16, 17 and 18) and 0 secret-scanning alerts.

A count is a measurement, not a standing property: advisory databases move, and a newly published advisory can reopen either graph without any change to this repository. Re-run the [verification commands](#verification-commands) rather than trusting this table.

The previously recorded `nanoid` high remains **remediated** by a lockfile-only in-range resolution — see [NanoID finding](#nanoid-finding--remediated).

### Historical measurement (2026-09-20)

`npm audit` measured **2026-09-20**, on a clean `npm ci` that did not mutate `package-lock.json`, against `main` `07c68c0b73362789e6b2e6b3b4a8e782dbde1be7` plus the [Vitest 4 upgrade](#vitest-residual--remediated-by-a-major-upgrade) lockfile (`package-lock.json` SHA-256 `90bd52938ba1a0edaed858fbd56cf65a6d3d96445ef5730209cacdb9d92fb142`):

| Graph | Total | Low | Moderate | High | Critical |
|---|---|---|---|---|---|
| Full (incl. dev) | **0** | 0 | 0 | 0 | 0 |
| Production only | **0** | 0 | 0 | 0 | 0 |

**Both graphs measured zero on 2026-09-20.** The last finding outstanding at that time, the dev-only [GHSA-82fw-gwwq-j7x9](#vitest-residual--remediated-by-a-major-upgrade), was cleared by upgrading `vitest` from the unmaintained 3.x line to **4.1.11**. No finding of any severity was outstanding at that measurement.

**How the graphs got there.** After [Cluster 5](#react-router-cluster-5--complete) both graphs measured zero, and that was true at the time. Advisories published or revised between 2026-09-01 and 2026-09-08 then reopened them with no change to this repository: on `main` `20b57562` the full graph measured **6 (2 high / 3 moderate / 1 low)** and the production graph **1 low**. Advisory remediation 002 cleared every finding that had a compatible in-range fix and took the full graph to **2 moderate**, leaving only the Vitest family; the 2026-09-20 Vitest major upgrade then took it to **0**.

## Completed remediation boundaries

All five bounded clusters are complete. In Clusters 1–4 the **dependency implementation delta was confined to `package-lock.json`** — no `package.json`, application-source, workflow, test, migration, schema, or Supabase change. Cluster 5 is the one exception by design: crossing a major-version boundary required a `package.json` dependency swap and six import specifiers. Each was a dependency-security remediation rather than a product-feature change, and none carried an intended behavior change; the resolved implementations of the upgraded packages did change, so runtime behavior is verified by the test suites, not assumed from the diff scope.

| Cluster | Scope | Result | Evidence |
|---|---|---|---|
| 1 | Vite / Vitest / PostCSS toolchain | Complete | PR #183, merge `47e2b2c5e084a5daa38f1ee1481063142b0f438b` |
| 2 | `lodash` / `ws` / `yaml` / `picomatch` / `brace-expansion` | Complete | PR #187, merge `1d3aad5dcf325429489dd460634a8f9d01e03894` |
| 3 | `js-yaml` / `flatted` / `form-data` / `@tootallnate/once` / `esbuild` | Complete | PR #188, merge `8ca9ee7da34faa16804e3e8f8f0b52df83a3ac7c` |
| 4 | React Router family, **within v6 only** | Complete — partial by design | PR #190 |
| 5 | React Router **v6 → v7 direct-package migration** | Complete | Audit/design PR #224 · implementation PR #225 |

Across Clusters 1–3 the audit moved from **16 findings (1 critical / 9 high / 4 moderate / 2 low)** to **3 moderate**. Cluster 4 took it to **2 moderate**, and Cluster 5 took it to **zero**. The later `nanoid` advisory was outside all five clusters and was remediated separately as a standalone bounded dependency-advisory task. So were the September 2026 advisories: [Advisory remediation 002](#advisory-remediation-002--remediated) took the full graph from **6** to **2 moderate** and the production graph from **1 low** to **zero**, with a `package-lock.json`-only dependency delta. The [Vite development-server remediation](#vite-development-server-rce--remediated) (2026-11-23) is likewise a standalone bounded task with a `package-lock.json`-only delta. The [React Router patch set](#react-router-patch-set--7186) is the next one: a `package-lock.json`-only dependency delta plus one regression test, merged on 2026-11-23 as `ae201aff`. The [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set) follows it. Its dependency delta is `package-lock.json` plus one `devDependencies` line removed from `package.json`, and it merged on 2026-11-23 as `802d96b8`. The [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) is next. Its dependency delta is `package-lock.json` plus two raised `devDependencies` declarations in `package.json`, and it merged on 2026-11-23 as `94ef1b2c`. The [Zod 4 migration](#zod-4-migration) is the last. It raises one `dependencies` declaration and, unlike the others, changes application source: two files, with tests. It merged on 2026-11-24 as `cec11199`. The [cross-spawn remediation](#cross-spawn-windows-command-injection-cve-2026-137199) is a further standalone task with a `package-lock.json`-only delta; it merged on 2026-12-01 as `1d9c8e19`. So is the [`minimatch` remediation](#minimatch-low-advisories-ghsa-3924-r96c-gp9w), Dependabot's PR #388, which merged on 2026-12-12 as `5eba7099`. The [PapaParse upgrade](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w) (2026-12-22) is a further standalone task. Its dependency delta is `package-lock.json` plus one raised `dependencies` declaration in `package.json`, and it adds tests and changes no application source; it merged on 2026-12-23 as `2d4c73b2`.

## Current resolved security baseline

These resolutions must not regress. A change that moves any of them backwards reintroduces a closed advisory.

| Cluster | Packages |
|---|---|
| 1 | `vite` 7.3.6 — **superseded by 7.3.8** ([Vite development-server RCE](#vite-development-server-rce--remediated)) · `vitest` 3.2.7 — **superseded by 4.1.11** ([Vitest 4 upgrade](#vitest-residual--remediated-by-a-major-upgrade)) · `postcss` 8.5.26 |
| 2 | `lodash` 4.18.1 · `ws` 8.21.3 — **superseded by 8.23.0** in the [React Router patch set](#react-router-patch-set--7186) · `yaml` 2.9.0 · `picomatch` 4.0.5 (nested v2 line 2.3.2) · `brace-expansion` 1.1.18 (nested v2 line 2.1.4) — **superseded by 1.1.22** (nested v2 line **2.1.8**) in the [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set) |
| 3 | `js-yaml` 4.3.1 — **superseded by 4.3.2** (remediation 002) · `flatted` 3.4.4 · `form-data` 4.0.6 · `@tootallnate/once` 2.0.1 · `esbuild` 0.28.1 |
| 5 | `react-router` **7.18.2** (declared `^7.18.2`) — **superseded by 7.18.6** · `cookie` 1.1.1 · `set-cookie-parser` 2.7.2 — **superseded by 2.7.3**, both in the [React Router patch set](#react-router-patch-set--7186) |
| Remediation 002 | `browserslist` **4.29.0** · `js-yaml` **4.3.2** · `@humanfs/node` **0.16.8** · `postcss-selector-parser` **6.1.4** (hoisted line; the nested exact-pinned 6.0.10 is outside the affected range) — **superseded by 6.1.6** in the [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set), which also removes the nested 6.0.10 |
| Vitest 4 upgrade | `vitest` **4.1.11** (declared `^4.1.11`) · `@vitest/mocker` **4.1.11** · the `@vitest/*` 4.1.11 siblings · `chai` **6.2.2** — **superseded by 4.1.12** (declared `^4.1.12`), with `chai` **6.3.0**, in the [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) |
| Vite dev-server RCE | `vite` **7.3.8** (declared `^7.3.1`) |
| React Router patch set (merged as `ae201aff`) | `react-router` **7.18.6** (declared `^7.18.2`) · `set-cookie-parser` **2.7.3** · `ws` **8.23.0** |
| CSS and build-toolchain patch set (merged as `802d96b8`) | `source-map-js` **1.2.4** · `brace-expansion` **1.1.22** (nested v2 line **2.1.8** — replaced by the nested v5 line **5.1.0** in the [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set)) · `postcss-selector-parser` **6.1.6** · `sucrase` **3.35.1** · `glob` and `@tailwindcss/typography` no longer installed |
| Test and lint toolchain patch set (merged as `94ef1b2c`) | `typescript-eslint` and the ten `@typescript-eslint/*` packages **8.73.0** (declared `^8.73.0`) · nested `minimatch` **11.0.9** (**superseded by 11.0.12** in the [`minimatch` remediation](#minimatch-low-advisories-ghsa-3924-r96c-gp9w)), with `brace-expansion` **5.1.0** below it · `vitest`, `@vitest/mocker` and the other `@vitest/*` packages **4.1.12** (declared `^4.1.12`) · `chai` **6.3.0** |
| Zod 4 migration (merged as `cec11199`) | `zod` **4.6.7** (declared `^4.6.7`). Every Zod array schema that parses data from outside the bundle carries a `.max()` bound (see [Zod 4 migration](#zod-4-migration)) |
| cross-spawn remediation (merged as `1d9c8e19`) | `cross-spawn` **7.1.2** (`eslint` 9.32.0 declares `^7.0.6`). Every version below 7.1.1 is inside at least one `cross-spawn` advisory (see [cross-spawn Windows command injection](#cross-spawn-windows-command-injection-cve-2026-137199)) |
| `minimatch` remediation (merged as `5eba7099`) | nested `minimatch` **11.0.12** (`@typescript-eslint/typescript-estree` 8.73.0 declares `^11.0.1`), with `brace-expansion` **5.1.0** still below it. 11.0.10 and 11.0.11 are inside upstream-only advisories (see [minimatch low advisories](#minimatch-low-advisories-ghsa-3924-r96c-gp9w)) |
| PapaParse upgrade (merged as `2d4c73b2`) | `papaparse` **5.7.2** (declared `^5.7.2`). 5.7.1 is outside the advisory but still takes quadratic time on two inputs that 5.7.2 fixes and no advisory covers (see [CSV import and PapaParse](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w)) |

Cluster 3 additionally required `hasown` 2.0.4, because `form-data@4.0.6` declares `hasown@^2.0.4`. It is a patch-level bump that satisfies every existing consumer range and is the one Cluster 3 resolution also reachable in the production graph.

Cluster 5 **superseded** the Cluster 4 baseline: `react-router-dom` and `@remix-run/router` are no longer installed at all, so the terminal v6 resolutions they pinned no longer exist in the graph. `cookie` and `set-cookie-parser` are `react-router@7`'s own direct dependencies, not incidental churn.

Outside the clusters, **`nanoid` 3.3.18** is also a security-relevant resolution that must not regress — see [NanoID finding](#nanoid-finding--remediated).

## Vite development-server RCE — REMEDIATED

**Status: REMEDIATED** by `PAPERLUME-SECURITY-VITE-DEVSERVER-RCE-001` (2026-11-23): `package-lock.json` resolves `vite` **7.3.8**. The advisory was found by `PAPERLUME-SECURITY-DEPENDENCY-AUDIT-001`, which compared every installed version with the advisories each package's own repository has published, not only with GitHub's Advisory Database.

| Field | Value |
|---|---|
| Advisory | [GHSA-p4f5-76q4-ffq7](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7) — "Remote code execution using `__vite-browser-external` virtual module" (CWE-116) |
| Severity | **Critical**, CVSS 4.0 **9.1** (`AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:N/SC:N/SI:N/SA:N`); no CVE was assigned when this was recorded |
| Published | 2026-11-10, in the `vitejs/vite` repository. On 2026-11-23 it was **not** in GitHub's Advisory Database, so it produced no Dependabot alert and no `npm audit` finding |
| Affected (7.x line) | `>=7.0.0 <=7.3.7`. Other lines: 4.0.0 through 6.4.5, and 8.x before 8.1.7, 8.2.5 or 8.3.7 |
| Patched (7.x line) | **7.3.8** |
| Installed before | `vite` **7.3.6** (declared `^7.3.1`), inside the affected range |
| Installed now | `vite` **7.3.8**, outside it |

### Exposure: the development server, not Production

- The advisory needs a Vite **development server** that an attacker can reach over the network. An HTTP request to that server could then read files outside `server.fs.allow` and run code on the machine serving it.
- `vite.config.ts` sets `server.host: "::"` and `server.port: 8080`, so `npm run dev` listens on every interface. That meets the precondition whenever the development server runs and the network can reach it: local development, the local E2E lifecycle (Playwright starts `npm run dev`), and the E2E jobs on CI runners.
- **Production does not run the development server.** Vercel serves the static output of `vite build`, and no development-server endpoint is deployed. The exposure was on machines that run `npm run dev`; a developer workstation also holds developer credentials.
- Nothing here assumes the advisory was exploited, and no exploitation was investigated or demonstrated. The remediation is version-based, and the published proof of concept was not run.

### Why 7.3.8 and not 7.3.7

Dependabot's PR #353 proposes 7.3.7. That release fixes the five indexed Vite advisories below, but it is still inside this advisory's affected range (`<=7.3.7`).

### Remediation applied

- `npm update vite --package-lock-only`. The dependency delta is the single `node_modules/vite` entry in `package-lock.json`: `version`, `resolved` and `integrity` only. 7.3.8 declares the same `dependencies`, `optionalDependencies`, peer dependencies and `engines` as 7.3.6, so no other entry moved.
- `package.json` was **not** modified, because `"vite": "^7.3.1"` already permits 7.3.8. No `overrides` entry was added, and `npm audit fix` was not run.
- 7.3.8 bundles `launch-editor` and `launch-editor-middleware` **2.14.2** in place of 2.14.1.
- **No built file changed.** Built side by side from clean installs with CI's placeholder environment, `main` `dee28f4d` and this lockfile produce byte-identical `dist/` (9 files) and `dist-extension/` (8 files). Lint, the three typechecks and the Vitest suite give the same results on both.
- 7.3.8 is also past the five indexed advisories behind Dependabot alerts 9–13, all fixed in 7.3.7: [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) (high), [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv), [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) and [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) (moderate), and [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) (low). `npm audit` no longer reports them.

### Residual: Vite's bundled `postcss-selector-parser`

Vite 7.3.x bundles its own copy of `postcss-selector-parser` **7.1.0** inside `vite/dist`, and 7.3.8 still does. That copy lies inside the affected ranges of GHSA-rj75-hqrm-r3gf, GHSA-w9m9-85wc-3x92 and the upstream-only GHSA-67xj-gfww-g738.
- Scanners cannot see it, because it has no `package-lock.json` entry.
- Vite runs it only for CSS Modules, and the repository has no `*.module.css` files.

Reassess when a Vite 7.x release bundles `postcss-selector-parser` 7.1.8 or later, or if CSS Modules are adopted.

## React Router patch set — 7.18.6

**Status: REMEDIATED on `main`** (`PAPERLUME-SECURITY-REACT-ROUTER-PATCH-001`). PR #368 merged on 2026-11-23 as `ae201aff`. Since that day's automatic deployment, Production `dpl_HjkGBrVw` has served `react-router` 7.18.6. Before the merge, `main` `626f794f` and Production `dpl_H5t62SH3` resolved and served `react-router` 7.18.2, `set-cookie-parser` 2.7.2 and `ws` 8.21.3. The rest of this section was written while the pull request was open.

Eight advisories cover those versions. Each package's own repository has published its advisories, but on 2026-11-23 none of them was in GitHub's Advisory Database. None therefore produced a Dependabot alert or an `npm audit` finding.

| Advisory | Package | Severity (upstream) | Affected | Fixed in | Affected modes | Applies to PaperLume |
|---|---|---|---|---|---|---|
| [GHSA-x8j4-g9rr-8j87](https://github.com/remix-run/react-router/security/advisories/GHSA-x8j4-g9rr-8j87): DoS in route matching | `react-router` | High | `>=6.0.0 <7.18.3` | 7.18.3 | Declarative, Data, Framework, RSC | **Yes.** Route matching runs in the browser |
| [GHSA-qhgm-jj2j-75wj](https://github.com/remix-run/react-router/security/advisories/GHSA-qhgm-jj2j-75wj): prototype pollution in data deserialization | `react-router` | High | `>=7.0.0 <7.18.5` | 7.18.5 | Framework | No |
| [GHSA-2rq8-3rm6-2w8f](https://github.com/remix-run/react-router/security/advisories/GHSA-2rq8-3rm6-2w8f): DoS in server-side route discovery | `react-router` | High | `>=7.0.0 <7.18.5` | 7.18.5 | Framework (SSR with lazy route discovery), RSC | No |
| [GHSA-8wpx-2pj4-ggvx](https://github.com/remix-run/react-router/security/advisories/GHSA-8wpx-2pj4-ggvx): CSRF bypass in server-side actions | `react-router` | Moderate | `>=7.12.0 <7.18.3` | 7.18.3 | Framework, RSC | No |
| [GHSA-7m2v-44vx-v55w](https://github.com/remix-run/react-router/security/advisories/GHSA-7m2v-44vx-v55w): open redirect in loader and action responses | `react-router` | Moderate | `>=6.4.0 <7.18.3` | 7.18.3 | Data, Framework, RSC | No |
| [GHSA-mjj8-rxh9-q8f5](https://github.com/remix-run/react-router/security/advisories/GHSA-mjj8-rxh9-q8f5): XSS in RSC redirects | `react-router` | Moderate | `>=7.11.0 <7.18.4` | 7.18.4 | RSC | No |
| [GHSA-mxfr-qhmh-pcx4](https://github.com/nfriedly/set-cookie-parser/security/advisories/GHSA-mxfr-qhmh-pcx4): prototype pollution through `name=`/`value=` attributes | `set-cookie-parser` | High | `<=2.7.2`, `3.0.0–3.1.4` | 2.7.3, 3.2.0 | n/a | No. Not in any shipped code (below) |
| [GHSA-37g9-w4hg-h9qr](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr): memory exhaustion through automatic pong replies | `ws` | High | `>=8.0.0 <8.23.0`, and older lines | 8.23.0 | n/a | No. Never loaded by the app (below) |

### Where each package runs

- **`react-router`** ships in the web bundle. PaperLume uses declarative mode only: one `BrowserRouter` with `Routes` and `Route` in `src/App.tsx`. It has no data router, loaders, actions, SSR, framework mode or RSC, so only GHSA-x8j4 applies.
  - Its impact is CPU use in the visitor's own tab. A crafted URL, such as a long run of slashes followed by another character, made route matching quadratic.
  - A bounded local reproduction used `matchRoutes` with PaperLume's route table. With 7.18.2 it took 7.6 ms, 93.6 ms and 1,492 ms at 2,000, 8,000 and 32,000 characters; with 7.18.6 it took 0.8 ms, 0.6 ms and 2.3 ms. Every ordinary path resolved to the same route on both versions.
  - No denial-of-service input was sent to Production or to a Preview.
- **`set-cookie-parser`** is a dependency of `react-router` itself. The only code that uses it is `prependCookies`, the server-side step that merges parent routes' `Set-Cookie` headers. No application or test code reaches that path. Neither the web bundle nor the extension contains it, before or after this change. The update keeps a vulnerable version out of the installed graph; it changes nothing that runs.
- **`ws`**, the `package-lock.json` copy, never reaches a browser.
  - `@supabase/realtime-js` 2.93.3 declares it but never imports it. It uses the platform's native `WebSocket`, and names `ws` only in an error message for Node versions before 22.
  - The only module that loads this copy is jsdom's `WebSocket` implementation, in Vitest, which opens client connections only.
  - The advisory needs a peer that floods pings while not reading. No server in this repository runs on this copy, and the Edge Functions run on Deno without this lockfile.
  - Vite's development server runs its **own bundled** `ws`, which this change cannot move; see [Residual: Vite's bundled `ws`](#residual-vites-bundled-ws).

### Why 7.18.6

7.18.5 fixes all six `react-router` advisories. 7.18.6 (2026-11-18) is the newest 7.x release, published under the `version-7` dist-tag. The [remediation policy](#remediation-policy) prefers the newest safe version the range permits over the bare patched floor.
- 7.18.6 also hardens URL validation for links, form actions, `href()`, `generatePath()` and redirects.
- GHSA-mp5r-736v-j8x9, also fixed in 7.18.6, concerns `@react-router/node`, `@react-router/serve` and `@react-router/dev`. None of them is installed.
- v8 stays out of scope, as recorded under [Why not v8](#why-not-v8).
- `set-cookie-parser` 2.7.3 is the 2.x backport (the `backports` dist-tag). 3.x and 4.x fall outside `react-router`'s `^2.6.0` range.
- `ws` 8.23.0 is the `latest` dist-tag.

### Remediation applied

- `npm update react-router set-cookie-parser ws --package-lock-only`. The dependency delta is three `package-lock.json` entries (`react-router`, `set-cookie-parser` and `ws`), and only their `version`, `resolved` and `integrity` fields. Each new release declares the same dependencies, peers and engines as the one it replaces, so no other entry moved. There are 561 entries before and after, with none added or removed.
- `package.json` was **not** modified.
  - `"react-router": "^7.18.2"` already permits 7.18.6.
  - The transitive ranges permit the other two: `^2.6.0` from `react-router`, and `^8.18.2` from `@supabase/realtime-js` and `^8.11.0` from jsdom.
  - No `overrides` entry was added, and `npm audit fix` was not run.
- `npm ci` leaves the lockfile unchanged, and `npm ls --all` exits 0. Each package resolves to a single copy, and every other resolution in the [baseline](#current-resolved-security-baseline) is unchanged.
- The patch adds one regression test, `src/__tests__/App.routes.test.tsx`; see [Browser behaviour](#browser-behaviour).

### Browser behaviour

Between 7.18.2 and 7.18.6, the browser-visible changes are:
- Route matching strips trailing slashes with a linear scan instead of two backtracking regular expressions. This is the GHSA-x8j4 fix, and the resolved route is unchanged.
- Since 7.18.3, `useNavigate()` and `<Navigate>` throw "External navigation is not allowed" for a target that resolves to another origin.
- Since 7.18.6, `<Link>` throws during render for an absolute URL that is not written out explicitly.
- `resolvePath` treats a leading backslash as absolute.

None of PaperLume's navigation targets can trigger those throws, and no route guard, redirect, authentication or session code changed.
- Every `<Link>` target is a literal internal path: `/`, `/dashboard` or `/privacy`.
- Every `navigate()` target is either a literal (`/`, `/auth`, `/dashboard`, `/privacy`) or a path the application builds itself:
  - `/auth?returnTo=…`, from `buildAuthPathWithReturnTo`;
  - the post-sign-in path from `parseSafeReturnTo`. It accepts only a rebuilt `/extension-import?…` path and otherwise falls back to `/`.

Before this change, no test exercised the route table. `src/__tests__/App.routes.test.tsx` now pins it under the real `BrowserRouter`:
- direct loads of every route, with and without a trailing slash;
- unknown and malformed paths rendering `NotFound` in place;
- `<Link>` navigation replayed with Back and Forward.

The test passes 13 of 13 against both 7.18.2 and 7.18.6, so it records existing behaviour.

### Build effect

Both sides were built from clean installs with CI's placeholder environment: base `main` `626f794f`, head the lockfile commit `3641b746`.
- **Web (`dist/`).** 7 of 9 files are byte-identical, including the stylesheet. The entry chunk grows from 1,951,890 B to 1,953,050 B: +1,160 B, and gzip 552.47 → 552.87 kB. `index.html` differs only in the entry chunk's name.
- **Extension (`dist-extension/`).** All 8 files are byte-identical. The extension does not bundle `react-router`.
- **The change is all `react-router` code.**
  - The unminified entry chunks differ in 12 hunks, all inside `react-router`.
  - Once the minifier's identifier renaming is normalized, the only differing region maps to `react-router`'s dist module, which grows by 1,148 B. The other 12 B are renaming.
- **Nothing else moved.**
  - Neither side bundles `set-cookie-parser`, `cookie` or `ws`.
  - The Supabase URL and key placeholders, the inlined environment keys and the route strings are identical, as are the counts of `.rpc(` and `.from("` calls.

### Residual: Vite's bundled `ws`

Vite 7.3.8 bundles its own copy of `ws` **8.18.3** inside `vite/dist`, and uses it for the development server's hot-reload WebSocket. Scanners cannot see it, because it has no `package-lock.json` entry, and this change does not move it.
- **Advisories.** That copy lies inside three `ws` advisories:
  - GHSA-37g9-w4hg-h9qr above, fixed in 8.23.0;
  - [GHSA-96hv-2xvq-fx4p](https://github.com/websockets/ws/security/advisories/GHSA-96hv-2xvq-fx4p), memory exhaustion from tiny fragments, fixed in 8.21.0;
  - [GHSA-58qx-3vcg-4xpx](https://github.com/websockets/ws/security/advisories/GHSA-58qx-3vcg-4xpx), uninitialized memory disclosed when a typed array is passed as the `close()` reason, fixed in 8.20.1. Whether Vite's server code ever does that was not assessed.
- **Exposure.** The two memory-exhaustion advisories need a peer that can reach the development server. `server.host: "::"` makes `npm run dev` reachable from the network, as described under [Exposure](#exposure-the-development-server-not-production). The impact is a crashed development server. Production does not run it.
- **No fix on 7.3.x.** On 2026-11-23, 7.3.8 was the newest Vite 7.3.x release.

Reassess when a Vite 7.x release bundles `ws` 8.23.0 or later, or as part of a Vite major upgrade.

### What remains

This change leaves every other [open finding](#open-findings-2026-11-23) as it was. `npm audit` still measures 16 full and 7 production, Dependabot still shows 11 open alerts on `main`, and CodeQL still shows 18. Vite's bundled `ws` and `postcss-selector-parser` copies also remain, as described in their residual notes. Classifying the CodeQL alerts remains a separate track (**status: planning only**).

## CSS and build-toolchain patch set

**Status: REMEDIATED on `main`** (`PAPERLUME-SECURITY-CSS-BUILD-CLUSTER-001`). PR #369 merged on 2026-11-23 as `802d96b8`, and that day's automatic Production deployment, `dpl_EULvMp3j`, was built from it. Before the merge, `main` `ae201aff` resolved the "before" versions below, and Production `dpl_HjkGBrVw` was built with them. None of these packages ships: the built web and extension files are byte-identical with and without this change (see [Build and CSS equivalence](#build-and-css-equivalence)). The rest of this section was written while the pull request was open.

| Package | Before → after | Reached through | Advisories | Dependabot |
|---|---|---|---|---|
| `source-map-js` | 1.2.1 → **1.2.4** | `postcss` | [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) (high, CVE-2026-93749): event-loop denial of service through indexed source-map section offsets, fixed in 1.2.2 | alert 8 |
| `brace-expansion` | 1.1.18 → **1.1.22**; nested 2.1.4 → **2.1.8** | `eslint` → `minimatch` 3.1.5 (1.x line); `typescript-eslint` → `@typescript-eslint/typescript-estree` → `minimatch` 9.0.9 (2.x line). A second 2.1.4 copy, under `glob`, is removed | [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p) (high, CVE-2026-102276) and [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7) (high, CVE-2026-102278): stack exhaustion; [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) (moderate, CVE-2026-102277): quadratic expansion; upstream-only [GHSA-6jwq-xf8q-xcwh](https://github.com/juliangruber/brace-expansion/security/advisories/GHSA-6jwq-xf8q-xcwh) (high): unbounded parsing and expansion work, fixed in 1.1.22 / 2.1.8 | alerts 1, 3, 5, 6 |
| `postcss-selector-parser` | 6.1.4 → **6.1.6**; nested 6.0.10 removed | `tailwindcss` and `postcss-nested`; 6.0.10 only through `@tailwindcss/typography` | [GHSA-rj75-hqrm-r3gf](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) (moderate, CVE-2026-104844): quadratic flat-selector parsing, fixed in 6.1.5; upstream-only [GHSA-67xj-gfww-g738](https://github.com/postcss/postcss-selector-parser/security/advisories/GHSA-67xj-gfww-g738) (moderate): four more quadratic paths, fixed in 6.1.6 | alert 17 |
| `sucrase` | 3.35.0 → **3.35.1** | `tailwindcss`, which uses it to load `tailwind.config.ts` | none of its own; 3.35.1 replaces `glob` with `tinyglobby` | — |
| `glob` | 10.5.0 → **removed** | `tailwindcss` → `sucrase` 3.35.0 | [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) (moderate, CVE-2026-118773): AbortSignal cancellation bypass, fixed only in 14.0.2, outside `sucrase` 3.35.0's `^10.3.10` | alert 18 |
| `minimatch` | 9.0.9, two copies → **one copy** | the `glob` copy is removed; the `typescript-estree` copy remains | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (moderate, CVE-2026-118764), fixed in 11.0.1; upstream-only [GHSA-c859-jr93-m5j4](https://github.com/isaacs/minimatch/security/advisories/GHSA-c859-jr93-m5j4) (moderate), fixed in 11.0.8 | alert 20 **stays open** |
| `@tailwindcss/typography` | 0.5.16 → **removed** | root `devDependencies` | none of its own; it exact-pins `postcss-selector-parser` 6.0.10 | — |

### Build-time exposure only

- Every package above runs in Node: during `vite build`, the development server, ESLint or TypeScript-ESLint. None is in the web bundle or the extension.
- `npm audit --omit=dev` counts several of them as production dependencies, and Dependabot gives alerts 1, 3, 5, 8, 17, 18 and 20 the "runtime" scope. That is the packaging artifact described under [NanoID](#introducing-path): `tailwindcss-animate` sits in root `dependencies` and declares `tailwindcss` as a peer.
- Their inputs come from the repository itself: its CSS, the source maps PostCSS handles, and the glob patterns in its ESLint and TypeScript-ESLint configuration. The production build writes no source map. Both `postcss-selector-parser` advisories state that build-time use on trusted CSS is not affected.
- As with [NanoID](#applicability), low exploitability is not the deciding factor. Compatible patched releases exist, so the [remediation policy](#remediation-policy) applies them.

### Version choices

- **`source-map-js` 1.2.4.**
  - 1.2.2 is the patched floor. 1.2.4 is the newest release (`latest`), and it is what `npm update` picks inside PostCSS's `^1.2.1`. The policy prefers the newest in-range version and forbids hand-editing lockfile fields.
  - 1.2.3 removes `new Function`. 1.2.4 fixes index-map lookups, including a stack overflow on maps with about 200,000 or more sources.
  - Both releases came from the package's sole maintainer, on 2026-11-18 and 2026-11-19. They declare no dependencies and no install scripts, and carry no provenance attestation.
  - Dependabot's PR #351 proposes the same version.
- **`brace-expansion` 1.1.22 and 2.1.8.** They carry the `1.x` and `2.x` maintenance dist-tags and were published on 2026-11-11. On those lines they are the only releases outside GHSA-6jwq. Their dependencies are unchanged.
- **`postcss-selector-parser` 6.1.6** (`legacy-v6`, 2026-11-08).
  - Since 6.1.5, the 6.x line receives security fixes only. It is kept for Tailwind 3, whose `^6.1.2` excludes 7.x.
  - 6.1.6 replaces its `cssesc` dependency with an internal linear copy, whose output upstream states is unchanged. `cssesc` leaves the tree.
- **`sucrase` 3.35.1** (`latest`, 2025-11-19). It depends on `tinyglobby` `^0.2.11` instead of `glob`. The tree already had `tinyglobby` 0.2.15 for Vite and Vitest, so nothing new is installed.

### The nested 6.0.10 copy, measured

The [remediation 002](#advisory-remediation-002--remediated) note that 6.0.10 lay outside the affected range was about GHSA-w9m9-85wc-3x92 (`>=6.1.0 <6.1.3`). It still holds for that advisory. GHSA-rj75's `<6.1.5` and GHSA-67xj's `>=4.0.0-rc.0 <6.1.6` both include 6.0.10, and timings confirm it is affected in practice.

Each input is one of the advisories' published shapes, scaled down. Each was parsed locally, under Node 26, by the package's registry tarball:

| Input | 6.0.10 | 6.1.4 | 6.1.6 |
|---|---|---|---|
| 40,000 flat classes, `.a.a…` (GHSA-rj75) | 384 ms | 359 ms | 22 ms |
| 20,000 digits, then 20,000 classes (GHSA-67xj) | 1,265 ms | 1,273 ms | 11 ms |
| 40,000 comment-only spaces (GHSA-67xj) | 1,520 ms | 1,773 ms | 16 ms |
| 4,000 parenthesis groups (GHSA-67xj) | 1,347 ms | 1,347 ms | 3 ms |
| 8,000 backslashes before a namespace bar (GHSA-67xj) | 1,026 ms | 926 ms | 1 ms |

On 6.0.10 and 6.1.4, doubling an input roughly quadrupled its time. No input was sent to Production or to a Preview.

### Removing `@tailwindcss/typography`

- It has been in `devDependencies` since the 2025-01-01 template commit `b331aa1`. No revision of `tailwind.config.ts` registers it, nothing imports it, and no component uses a `prose` class.
- Every release through 0.5.20, the newest, exact-pins `postcss-selector-parser` 6.0.10. Upgrading it cannot clear the advisories; removing it does.
- `lodash.castarray` and `lodash.isplainobject` leave with it. `lodash.merge` stays, for ESLint.
- **Negative control.** Registering the plugin in a copy of `main` grows the stylesheet from 79,637 B to 91,978 B and adds 81 `.prose` selectors. No component asks for them: Tailwind's content scan matches the English word "prose" in 13 comment and test lines under `src/`. The real stylesheet has no `.prose` rule, before or after this change.

### Lockfile delta

From `main` `ae201aff`:

```bash
npm uninstall @tailwindcss/typography --package-lock-only
npm update source-map-js brace-expansion postcss-selector-parser sucrase --package-lock-only
```

- `package.json` loses one line: the `@tailwindcss/typography` entry. No `overrides` entry was added, and `npm audit fix` was not run.
- `package-lock.json` goes from 561 to 525 entries. Nothing is added, and no version goes down.
  - **36 entries removed:**
    - `glob` 10.5.0 and its 30-entry subtree, including its `minimatch` 9.0.9 and `brace-expansion` 2.1.4 copies;
    - `@tailwindcss/typography`, with its nested `postcss-selector-parser` 6.0.10, `lodash.castarray` and `lodash.isplainobject`;
    - `cssesc`.
  - **5 version updates:** the four packages above, with `brace-expansion` on two lines.
  - **13 flag-only changes, with versions unchanged.**
    - Ten packages that only the removed `glob` subtree had made reachable from production become `dev`.
    - `tinyglobby`, `fdir` and `picomatch` 4.0.5 lose `dev`, because `sucrase` now reaches them.
  - The root entry's `devDependencies` change, matching `package.json`.
- The result is reproducible.
  - Running the update as one combined command gives a byte-identical lockfile.
  - A later `npm install --package-lock-only` changes nothing.
  - `npm ci` leaves the lockfile unchanged, and `npm ls --all` exits 0.
- Every `resolved` URL is on `registry.npmjs.org`, with sha512 integrity. `npm audit signatures` verified the registry signatures of all 466 installed packages, plus 67 provenance attestations.
- `tailwind.config.ts`, `postcss.config.js` and every other configuration file are unchanged.

### Build and CSS equivalence

Both sides were built from clean installs with CI's placeholder environment: `main` `ae201aff`, and this change's lockfile commit. They produced **byte-identical** output.
- **`dist/`:** the same 9 files, 2,077,049 B in total.
  - The stylesheet is `index-DF6xUHEF.css`: 79,637 B, SHA-256 `27bf46dd…`, with 1,127 rule blocks and 1,124 distinct class tokens.
  - It is byte-identical to the file Production serves.
- **`dist-extension/`:** the same 8 files, 22,279 B in total, including `popup.css`.
- **Builds and checks:** the build logs differ only in timings. Vite and its plugins, Tailwind, PostCSS, autoprefixer, browserslist and caniuse-lite resolve to the same versions. The lint, typecheck and Vitest results match `main`'s.

### Dependabot overlap

None of these pull requests was modified. At their current heads, all four had successful `validate`, `db-tests`, `e2e-local`, `e2e-evidence` and `extension` checks, and a neutral CodeQL result.

| PR | Head · base | Proposes | Relation to this change |
|---|---|---|---|
| #351 | `e200dc6f` · `626f794f`, behind `main` | `source-map-js` 1.2.4 | The same entry. Compared with current `main`, its lockfile also shows the three React Router entries going backwards, but only because its base predates `ae201aff` |
| #364 | `8b87184b` · `ae201aff` | `sucrase` 3.35.1, removing `glob` | All 45 entries it moves are identical here: the 31 removals, the 13 flag changes and `sucrase` |
| #366 | `710d7f9d` · `ae201aff` | `typescript-eslint` `^8.73.0` in `package.json`, `minimatch` 11.0.9, and the same `sucrase` change | Only the `sucrase` part is reproduced. The `typescript-eslint` family upgrade is out of scope |
| #367 | `e4c2f3d4` · `ae201aff` | `brace-expansion` 1.1.22 and 2.1.8, three entries | Two entries are identical here. The third, under `glob`, is removed |

After this change reaches `main`, expect Dependabot to rebase or close these pull requests on its own.

### What this leaves open

- **`minimatch` 9.0.9**, under `@typescript-eslint/typescript-estree` 8.38.0, which declares `^9.0.4`.
  - It stays inside GHSA-g3hv-75wg-m249 (alert 20) and the upstream-only GHSA-c859-jr93-m5j4.
  - `typescript-estree` 8.72.2 still declares `^10.2.2`. 8.73.0 is the first release to declare `^11.0.1`.
  - The `minimatch` 11.0.9 that range resolves today is also past two 11.x-only upstream advisories, GHSA-cf2h-pxjq-68xw and GHSA-hqmv-qgp3-jx75.
  - Fixing it needs the `typescript-eslint` family upgrade that Dependabot's PR #366 proposes. That belongs to the test-and-lint step in the [planned order](#open-findings-2026-11-23).
- **`@vitest/mocker`** (alerts 14 and 15) and **`zod`** (alert 16) are unchanged.
- **`npm audit` with this change:**
  - full: 10 (1 high / 9 moderate): `zod`; `minimatch` and the six `typescript-eslint` entries that reach it; `@vitest/mocker` and `vitest`;
  - production: 1, `zod`.
- **Upstream sweep with this change:** 5 matches, down from 23 on `main`. Three are real: `minimatch` (GHSA-c859) and the two indexed `@vitest/mocker` advisories. The other two are false positives:
  - `@eslint/plugin-kit`, GHSA-7q7g-4xm8-89cq. The upstream range is `*`; the database's is `<0.2.3`, and 0.3.4 is installed.
  - `esbuild`, GHSA-gv7w-rqvm-qjhr. The upstream range is an open-ended `>=0.17.0`, though it names 0.28.1 as patched. 0.28.1 is installed, and GitHub withdrew its database copy on 2026-06-17.
- **Bundled copies that no scanner sees**, unchanged by this change:
  - Vite 7.3.8 bundles `postcss-selector-parser` 7.1.0 and `ws` 8.18.3; see [Vite's bundled `postcss-selector-parser`](#residual-vites-bundled-postcss-selector-parser) and [Vite's bundled `ws`](#residual-vites-bundled-ws).
  - Vitest 4.1.11 bundles `ws`, and Vitest's release lockfile resolves it to 8.19.0. That is inside GHSA-37g9-w4hg-h9qr, GHSA-96hv-2xvq-fx4p and GHSA-58qx-3vcg-4xpx. Vitest serves its token-checked API WebSocket with it, which needs Vitest's UI, API or browser mode; none of these is configured here.
  - Rollup 4.59.0 bundles `picomatch`. Rollup's release lockfile resolves it to 4.0.3, and the bundled code lacks the extglob recursion limit added in 4.0.4. That puts it inside [GHSA-c2c7-rcm5-vvqj](https://github.com/advisories/GHSA-c2c7-rcm5-vvqj) (high, extglob ReDoS) and [GHSA-3v7f-55p6-f55p](https://github.com/advisories/GHSA-3v7f-55p6-f55p) (moderate). Rollup uses it only for include, exclude and watch patterns taken from build configuration.
- **CodeQL:** 18 open alerts, unchanged. They are a separate track.

## Test and lint toolchain patch set

**Status: REMEDIATED on `main`** (`PAPERLUME-SECURITY-TEST-LINT-CLUSTER-001`). PR #371 merged on 2026-11-23 as `94ef1b2c`, and that day's automatic Production deployment, `dpl_8tc4Jr8v`, was built from it. Before the merge, `main` `802d96b8` resolved the "before" versions below, and Production `dpl_EULvMp3j` was built with them. None of these packages ships: the built web and extension files are byte-identical with and without this change (see [Build output comparison](#build-output-comparison)). The rest of this section was written while the pull request was open.

| Package | Before → after | Reached through | Advisories | Dependabot |
|---|---|---|---|---|
| `minimatch` | nested 9.0.9 → **11.0.9** | `typescript-eslint` → `@typescript-eslint/typescript-estree`. The root 3.1.5 copy, which ESLint uses, does not move | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (moderate, CVE-2026-118764): denial of service through globparts amplification, `>=7.0.0 <11.0.1`; upstream-only [GHSA-c859-jr93-m5j4](https://github.com/isaacs/minimatch/security/advisories/GHSA-c859-jr93-m5j4) (moderate): `minimatch.escape()` output that matches more or less than its input, `>=7.4.0 <=11.0.7`, fixed in 11.0.8 | alert 20 |
| `@vitest/mocker` | 4.1.11 → **4.1.12** | `vitest` | [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) (moderate, CVE-2026-112949): code injection through unauthenticated manual-mock registration, `>=2.1.0-beta.7 <4.1.12`; [GHSA-xp26-3454-mjgp](https://github.com/advisories/GHSA-xp26-3454-mjgp) (moderate, CVE-2026-112950): a Windows backslash traversal that bypasses the redirect allowlist added in 4.1.11, `>=4.1.11 <4.1.12` | alerts 14, 15 |
| `typescript-eslint` and the ten `@typescript-eslint/*` packages | 8.38.0 → **8.73.0** (declared `^8.73.0`) | root `devDependencies` | none of their own. 8.73.0 is the first `typescript-estree` release to declare `minimatch` `^11.0.1`; 8.72.2 still declares `^10.2.2` | — |
| `vitest` and the six other `@vitest/*` packages | 4.1.11 → **4.1.12** (declared `^4.1.12`) | root `devDependencies` | none of their own. `npm audit` lists `vitest` only as the parent of `@vitest/mocker` | — |

### Where the two families run

- Both are development tools. ESLint loads `typescript-eslint` during `npm run lint`, and `npm test` runs Vitest. Neither reaches the web bundle or the extension.
- **`minimatch` under `typescript-estree`.** `typescript-estree` uses it in one place: matching file paths against the project service's `allowDefaultProject` patterns. `eslint.config.js` enables neither `projectService` nor `project`, so lint never compiles a pattern with it, and any pattern it could compile would come from the repository's own configuration.
- **`@vitest/mocker`.** Both advisories sit in `interceptorPlugin`, the handler that accepts `vitest:interceptor:register` messages on a Vite development server's WebSocket. The public `mockerPlugin()` and `interceptorPlugin()` exports attach it.
  - No first-party file imports `@vitest/mocker`, `mockerPlugin` or `interceptorPlugin`. `@vitest/browser` and `@vitest/ui` are not installed, and `vitest.config.ts` sets no `browser`, `api` or `server` option.
  - Vitest's own Node runner imports only `hoistMocksPlugin` and `automockPlugin` from `@vitest/mocker/node`, in 4.1.11 and 4.1.12 alike.
  - The other function 4.1.12 hardens, `createManualModuleSource`, is reached in Vitest only through its native-module mocker. Vitest loads that mocker only when `experimental.viteModuleRunner` is `false`, and `vitest.config.ts` sets no `experimental` option.
  - GHSA-xp26 also needs Windows. CI runs on `ubuntu-24.04`, and the local development machine runs macOS.
  - The application's development server (`npm run dev`, `host: "::"`) loads only `@vitejs/plugin-react-swc`, not the interceptor plugin.
- Neither advisory's code path is therefore reachable in this repository's test setup. As with [NanoID](#applicability), the remediation does not rest on that. Compatible patched releases exist, so the [remediation policy](#remediation-policy) applies them.

### Why these versions

- **`typescript-eslint` 8.73.0** (2026-11-16).
  - It is the first release whose `typescript-estree` accepts `minimatch` 11.
  - Its peers are `eslint` `^8.57.0 || ^9.0.0 || ^10.0.0` and `typescript` `>=4.8.4 <6.1.0`. ESLint 9.32.0 and TypeScript 5.8.3 are installed, and neither changes. Its `engines` field is `^18.18.0 || ^20.9.0 || >=21.1.0`.
  - `typescript-estree` 8.73.0 adds an optional peer, `@typescript/native`, for the TypeScript 7 native preview. Because it is optional, nothing is installed for it.
  - 8.74.0 was published on 2026-11-23, the day of this change, and was not adopted. Its changelog lists rule features and fixes, none of them security fixes. A release less than a day old has also had no time to settle. `^8.73.0` admits it, so a later update can take it.
- **`minimatch` 11.0.9** (`latest`, 2026-11-16) is what `^11.0.1` resolves to. It is outside all seven advisories the `minimatch` repository has published, including the 11.x-only upstream advisories GHSA-cf2h-pxjq-68xw (`11.0.0`–`11.0.6`) and GHSA-hqmv-qgp3-jx75 (`11.0.3`–`11.0.7`). Its `engines` field is `20 || >=22`; CI runs Node 22 and Vercel runs Node 24.
- **`vitest` 4.1.12** (the `V4` dist-tag, 2026-10-15) is the newest 4.x release. 5.x would be a major upgrade, which is out of scope.
  - Its release notes list one change, the mocker hardening.
  - Its own published code differs from 4.1.11 only in the version string and two chunk file names.
  - `@vitest/mocker` 4.1.12 changes only the two code paths the advisories name. It serializes the module URL and export names with `JSON.stringify`, and it turns backslashes in a redirect path into forward slashes before the allowlist check.
- **`brace-expansion` 5.1.0** is new on this path, because `minimatch` 11.0.9 declares `^5.0.12`.
  - 5.0.12 is inside the upstream-only [GHSA-6jwq-xf8q-xcwh](https://github.com/juliangruber/brace-expansion/security/advisories/GHSA-6jwq-xf8q-xcwh), fixed in 5.0.13.
  - npm resolves the `latest` release, 5.1.0, published on 2026-11-23 at 15:56 UTC. Its `gitHead` is the upstream `v5.1.0` tag.
  - Compared with 5.0.13, its only code change is a `default` export alias for `expand`.

### Resolution and lockfile delta

From `main` `802d96b8`:

```bash
npm install --save-dev --package-lock-only typescript-eslint@8.73.0 vitest@4.1.12
```

- `package.json` changes two `devDependencies` declarations: `typescript-eslint` goes from `^8.38.0` to `^8.73.0`, and `vitest` from `^4.1.11` to `^4.1.12`. Raising the floors keeps a later resolution from dropping below the patched versions. No `overrides` entry was added, and `npm audit fix` was not run.
- `package-lock.json` goes from 525 to 527 entries. Every moved entry is dev-only, and no version goes down.
  - **28 version updates:**
    - `typescript-eslint` and its ten `@typescript-eslint/*` packages, 8.38.0 → 8.73.0, and the eight Vitest packages, 4.1.11 → 4.1.12;
    - the nested `minimatch` 9.0.9 → 11.0.9, and below it `brace-expansion` 2.1.8 → 5.1.0;
    - four packages whose old versions miss a new floor:
      - `semver` 7.7.2 → 7.8.6, for `^7.7.3`; `typescript-estree` is the only package that uses this copy;
      - `ts-api-utils` 2.1.0 → 2.5.0, for `^2.5.0`;
      - `@eslint-community/eslint-utils` 4.7.0 → 4.10.1, for `^4.9.1`;
      - `@eslint-community/regexpp` 4.12.1 → 4.12.3, for `^4.12.2`. ESLint's own ranges, `^4.2.0` and `^4.12.1`, accept both new versions;
    - three moves that no new floor requires: `chai` 6.2.2 → 6.3.0, `tinyrainbow` 3.1.1 → 3.2.0, and `ignore` 7.0.5 → 7.0.16, nested under `@typescript-eslint/eslint-plugin`.
      - Each one's only dependents are packages this change upgrades, and npm re-resolves such a dependency to the newest release in range.
      - `npm update`, `--prefer-dedupe` and both Dependabot pull requests produce the same three moves. Avoiding them would take a hand-edited lockfile or an `overrides` entry, which the policy forbids.
      - Each stays within its major version.
  - **3 additions:**
    - `eslint-visitor-keys` 5.0.1, nested under `@typescript-eslint/visitor-keys`, which now declares `^5.0.0`. ESLint 9 keeps the hoisted 4.2.1;
    - `minimatch` 11's two dependencies, `balanced-match` 4.0.4 (nested) and `@isaacs/nonrecursive-glob-match` 1.1.0.
  - **1 removal:** `graphemer` 1.4.0, which `@typescript-eslint/eslint-plugin` no longer uses.
  - There are no flag-only changes. The root entry's `devDependencies` change, matching `package.json`.
- **The result is reproducible.**
  - Running the two updates one at a time (twice) or as the single command above gives the same lockfile, SHA-256 `e01b6944…`.
  - A later `npm install --package-lock-only` changes nothing.
  - `npm ci` leaves the lockfile unchanged, and `npm ls --all` exits 0. The only new unmet optional dependency it lists is the `@typescript/native` peer.
- **Registry and provenance.**
  - Every `resolved` URL is on `registry.npmjs.org`, and every sha512 integrity matches the registry's. No moved or added entry has an install script.
  - `npm audit signatures` verifies the registry signatures of all 468 installed packages, and 80 provenance attestations. On `main` the figures are 466 and 67.
  - Four of the 31 moved or added entries carry no provenance attestation: `brace-expansion` 5.1.0, `balanced-match` 4.0.4, `ignore` 7.0.16 and `@isaacs/nonrecursive-glob-match` 1.1.0. The npm account that published each one is that package's maintainer.
  - `@isaacs/nonrecursive-glob-match` is new to the tree. It comes from `minimatch`'s author and declares no repository. Its `gitHead` matches the `v1.1.0` tag of `isaacs/nonrecursive-glob-match`, which has published no advisory. Its tarball has no install script, and its code makes no network, child-process, `eval` or `new Function` call.
- **What is left of each family.**
  - `minimatch` 3.1.5, used by ESLint, `@eslint/config-array` and `@eslint/eslintrc`, is outside every `minimatch` advisory; the 3.x line was fixed in 3.1.3 and 3.1.4. No 9.x copy remains.
  - `brace-expansion` resolves to 1.1.22 under `minimatch` 3.1.5 and to 5.1.0 under 11.0.9. Both are past GHSA-6jwq.

### Lint, typecheck and test comparison

Both sides were measured locally after a clean `npm ci`, on Node 26.5.1 and npm 11.17.0.
- **Lint.**
  - `npm run lint` reports 0 errors and 18 warnings on both sides, over the same 711 files. Every diagnostic matches on file, line, column, rule and message, and the whole output is identical apart from timing.
  - The 18 are the existing baseline: 9 `react-refresh/only-export-components`, 8 `react-hooks/exhaustive-deps` and 1 unused `eslint-disable` directive.
  - `eslint.config.js` is unchanged. The `tseslint.config()` helper it calls has been marked deprecated since 8.42.0, but only as a type annotation, and lint printed no warning.
- **Typecheck.** All three projects pass on both sides, with identical output.
- **Vitest.**
  - `npm test` passes 269 files and 8,895 tests on both sides. The same tests, identified by file and full name, are discovered and pass, and none is skipped.
  - The suite has no snapshot assertion, and no snapshot file was written. There is no coverage configuration.
  - It calls `vi.mock` 232 times in 78 files, and each call passes a factory. It also uses `vi.hoisted`, `vi.spyOn`, `vi.stubGlobal`, fake timers in 7 files and Testing Library in 87 files. 59 files run in the `node` environment and the rest in jsdom.
- **Extension lane.** `npm run test:extension:browser` passes 30 of 30 on both sides, with the same tests.
- **Other lanes.** The DB Tests lane installs this lockfile but runs neither Vitest nor ESLint. Each E2E job runs 58 Vitest guard tests in `test:e2e:local:verify-guards` before Playwright starts.

### Build output comparison

Both sides were built twice from clean `git archive` trees, with CI's placeholder environment and a clean `npm ci`. The base is `main` `802d96b8`, and the head is this change's lockfile commit `093212bd`.
- Each side's two builds are byte-identical, and so are the two sides: all 17 files have the same SHA-256.
- **`dist/`:** 9 files, 2,077,049 B. The stylesheet is `index-DF6xUHEF.css` (79,637 B, SHA-256 `27bf46dd…`), and the entry chunk is `index-CAniE2W6.js` (1,953,050 B).
- **`dist-extension/`:** 8 files, 22,279 B.
- The build logs differ only in timings. No package in the build chain moved: Vite and its React plugin, Rollup, esbuild, PostCSS, Tailwind, autoprefixer, browserslist and caniuse-lite all resolve as before.

### Reconciling the Dependabot pull requests

Neither pull request was modified.

| PR | Head · base | Proposes | Relation to this change |
|---|---|---|---|
| #370 | `e6db17a7` · `802d96b8` | `typescript-eslint` `^8.73.0` in `package.json`, and `minimatch` 11.0.9 | The same `package.json` line and the same 22 entries: 18 version updates, 3 additions and 1 removal. Its commit message says `minimatch` moves "from 3.1.5"; in fact the root 3.1.5 copy does not move, and the nested 9.0.9 copy does |
| #354 | `2e142798` · `626f794f`, behind `main` | `vitest` `^4.1.12` in `package.json` | The same `package.json` line and the same 10 entries: the eight Vitest packages, `chai` and `tinyrainbow` |

- The two pull requests touch disjoint entries, and neither depends on the other. `git merge-tree` combines their heads without conflict. The resulting tree, `2c57a307`, is this change's commit tree, so the fresh resolution from `main` reproduces both pull requests together, byte for byte.
- At their current heads, both had successful `validate`, `db-tests`, `e2e-local`, `e2e-evidence` and `extension` checks, and a skipped CodeQL check. #354's checks ran against its older base.
- Dependabot could close or rebase both once this change reached `main`. After the merge it closed #370 itself, at 18:46:15 UTC on 2026-11-23. #354 was still open at 22:00 UTC that day.

### What remains after this change

- **`zod`** (alert 16) is the only finding left in either `npm audit` graph. There is no 3.x fix, so it needs the separate [Zod 4 migration](#zod-4-migration).
- **`npm audit` with this change:** full 1 and production 1, both `zod` (high). `npm audit` on this lockfile reports no indexed advisory that Dependabot lacks.
- **Upstream sweep with this change:** 1 match, down from 4 on `main`.
  - The three real matches on `main` are gone: `minimatch` GHSA-c859 and the two `@vitest/mocker` advisories.
  - The remaining match is the `@eslint/plugin-kit` false positive recorded for the CSS patch set: the upstream range is `*`, the database's is `<0.2.3`, and 0.3.4 is installed.
  - The CSS patch set's count also included `esbuild` GHSA-gv7w-rqvm-qjhr. That advisory is filed against esbuild's Deno module, and the sweep now counts only npm-ecosystem entries.
- **Bundled copies that no scanner sees** are unchanged. Vite 7.3.8 bundles `postcss-selector-parser` 7.1.0 and `ws` 8.18.3. Rollup 4.59.0 bundles `picomatch` 4.0.3. Vitest's bundled `ws` is also unchanged, because Vitest 4.1.12's published code differs from 4.1.11's only in its version string and chunk names.
- **CodeQL:** 18 open alerts, unchanged. They are a separate track.

## Zod 4 migration

**Status: remediated** (`PAPERLUME-SECURITY-ZOD-4-MIGRATION-001`). PR #372 was opened as a draft on 2026-11-23 and merged on 2026-11-24 at 04:43:34 UTC as `cec11199`. Production `dpl_413PdQNt`, built from that commit, was READY at 04:44:02 UTC. Before the merge, at 22:00 UTC on 2026-11-23, `main` `94ef1b2c` still resolved `zod` 3.25.76, and Production `dpl_8tc4Jr8v` was built with it. Unlike the patch sets above, Zod ships in the web bundle, and the major upgrade needed application changes.

| Field | Value |
|---|---|
| Advisory | [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) (CVE-2023-54404): "Zod can exhaust memory while validating oversized constrained collections" (CWE-770) |
| Severity | **High**: CVSS 3.1 7.5, CVSS 4.0 8.2. Reviewed on 2026-10-23 and not withdrawn |
| Affected → patched | `<4.6.6` → **4.6.6**. There is no 3.x fix |
| Mechanism | Parsing an array builds one issue per failing element. Before 4.6.6, even a `.max()` bound was checked only after every element had been walked |
| Other Zod advisories | GHSA-m95q-7qp3-xv42 (`<=3.22.2`) is already outside 3.25.76. The `colinhacks/zod` repository has published no advisory of its own |
| Installed before → after | `zod` **3.25.76** (declared `^3.25.76`) → **4.6.7** (declared `^4.6.7`) |

### Where Zod runs

- Two first-party files import it, both in the web bundle:
  - `src/pages/Auth.tsx` validates the sign-in and sign-up email and password, and the forgot-password email, before any Supabase Auth call;
  - `src/hooks/useFilterPresets.ts` parses saved filter presets. Each is a `filter_presets.payload` JSONB row that only its owner can write (RLS `auth.uid() = user_id`), and nothing server-side bounds its size.
- No Edge Function, extension file, script or E2E helper imports Zod. `@hookform/resolvers` 3.10.0 is declared but never imported, and no installed package declares Zod as a dependency or peer.
- The exposure was the presets' three unbounded arrays: `selectedKeywords`, `selectedProjectIds` and `selectedTagIds`. Only the user can write their own rows, so the impact was limited to their own tab. As with [NanoID](#applicability), the remediation does not rest on that.

### Why 4.6.7

- 4.6.6 is the first release outside the advisory. 4.6.7 (`latest`, published 2026-10-12) is the same code: the two published tarballs differ only in four version constants.
- 4.6.7's SLSA provenance names `b500a2ee`, a commit on the upstream `main`. 4.6.6's names `284243fb`, a commit from before upstream rewrote `main`. The rewrite removed six malicious commits pushed with a compromised credential on 2026-09-21. Upstream states that none was ever published to npm, and `284243fb` has the same tree as its rewritten copy `9c219833`.
- Zod 4 needs TypeScript 5.5 or later (5.8.3 is installed), and declares no `engines` and no dependencies.
- Zod's documentation also asks for `strict` mode. `tsconfig.app.json` sets `"strict": false`, as it did under Zod 3, and all three typechecks pass.

### What the upgrade fixes, and what it does not

4.6.6 checks `.max()`, `.length()` and `.size()` before walking elements, so it protects only **bounded** schemas. Measured locally, for one array of 100,000 elements (a sparse proxy whose elements are all invalid):

| Schema | Elements read | Issues | Time |
|---|---|---|---|
| `zod` 3.25.76, `.max(1000)` | 100,000 | 100,001 | 59 ms |
| `zod` 4.6.5, `.max(1000)` | 100,000 | 100,001 | 65 ms |
| `zod` 4.6.7, `.max(1000)` | 0 | 1 | 0.2 ms |
| `zod` 4.6.7, no bound | 100,000 | 100,000 | 79 ms |

The upgrade alone would have left the preset arrays unbounded, so this change also bounds them.

### Application changes

- **`Auth.tsx`, field errors.** Zod 4 removed `ZodError.errors`, an alias of `.issues`. Under Zod 4 the old read throws a `TypeError` inside the submit handler, so no message renders. That caused the typecheck failure and the two failing auth E2E tests on Dependabot's PR #352. The page now reads `.issues`.
- **`Auth.tsx`, password length.** Zod 4.5.0 changed string `.min()`, `.max()` and `.length()` to count Unicode code points instead of UTF-16 units. With `.min(6)`, a password such as "😀😀😀" (six units, three code points) would newly be refused at sign-in. The rule is now an explicit `value.length >= 6` check with the same message. That is what Zod 3 checked, and what `ResetPassword` checks.
- **`useFilterPresets.ts`, bounded arrays.**
  - `PRESET_MAX_SELECTIONS = 1000` bounds all three selection arrays, in the v1, v2 and v3 schemas alike.
  - Why 1000: keywords filter with AND semantics (`filter_papers_by_keywords` requires every selected keyword), so a selection longer than one paper's term list can never match. Project and tag IDs can name only the user's own projects and tags, and the dashboard adds them one click at a time.
  - `findOversizedPresetSelection` reads only those arrays' `length`, before any schema runs. An oversized array is rejected in constant time, without reading or copying an element.
  - A stored row over the cap takes the existing invalid-row path: it is dropped from the menu with a console warning. It is never truncated, and the read path never writes.
  - `savePreset` and `updatePreset` refuse an over-cap payload before the network, with a toast, so the app cannot write a preset it would then refuse to load.
  - The payload version stays 3. There is no migration, schema or RLS change.

### Behaviour comparison

- **Differential.** The base (`zod` 3.25.76 with `main`'s source) and the head (`zod` 4.6.7 with this change's source) both ran the repository's own validation code, sliced from Git, on synthetic input:
  - **Auth:** 60,051 emails (51 hand-picked, the rest generated) × 11 passwords, plus the forgot-password check. Of 720,612 comparisons, none differs. Before the password-rule fix, the only differences were on the three-emoji password.
  - **Presets:** 60,012 payloads across v1, v2, v3, unknown versions and malformed fields. 1,666 differ, every one because a selection array exceeds 1,000 entries. Nothing else differs, and no input was mutated.
- **Migration guide.** None of its changes alters these schemas' results:
  - unknown object keys are still stripped;
  - `z.enum` and `z.literal` accept and reject the same values;
  - the `message` argument is deprecated but still applied;
  - `z.string().email()` is deprecated in favour of `z.email()` but kept, and its results matched on every input above;
  - issue objects have a new format, which reaches only the dropped-preset console warning.

### Tests

- `src/pages/__tests__/Auth.validation.test.tsx` (20 tests) renders the page with a mocked Supabase client. It covers sign-in, sign-up and forgot-password validation, exact messages and their field associations, the password boundary and astral passwords, valid input reaching the unchanged Supabase calls, and the `returnTo` redirect. It also checks that a validation failure never calls Supabase Auth, never navigates and never throws.
- `src/hooks/__tests__/useFilterPresets.bounds.test.tsx` (47 tests) covers:
  - the cap at exactly 1,000 and at 1,001 in every version and field;
  - the guard reading no element of a 10-million-length array and running before any schema;
  - the schemas' own `.max()`;
  - unchanged rejection of malformed payloads, input left unmutated, and no database access while parsing;
  - stale-ID handling at the cap;
  - the save and update guards;
  - a list read that upgrades v1 and v2 rows, drops an oversized row and writes nothing.
- **Negative controls.** Each was run against a modified copy, then reverted:

  | Change to the code | Tests that fail |
  |---|---|
  | Remove the pre-parse guard | 2 |
  | Remove the schemas' `.max()` | 1 |
  | Remove the save and update guards | 4 |
  | Restore `.errors` | 9 |
  | Restore `.min(6)` | 2 |
  | Move the cap to 1001 | 1 |

### Lockfile delta and build effect

- **One command:** `npm install zod@4.6.7`, from `main` `94ef1b2c`.
  - `package.json` changes one line.
  - `package-lock.json` changes the root declaration and the `node_modules/zod` entry (`version`, `resolved` and `integrity`). There are 527 entries before and after.
  - Regenerating from the base lockfile with `--package-lock-only` gives a byte-identical file (SHA-256 `48869379…`).
- **Install checks.**
  - `npm ci` leaves the lockfile unchanged, and `npm ls --all` exits 0 with a single `zod` copy.
  - `npm audit signatures` verifies all 468 registry signatures and 80 provenance attestations, including `zod`'s.
- **Web (`dist/`).** 7 of 9 files are byte-identical, including the stylesheet (`27bf46dd…`), and `index.html` differs only in the entry chunk's name.
  - The entry chunk grows from 1,953,199 B to 1,983,385 B: +30,186 B, and gzip 552.95 → 564.76 kB.
  - Building this change's source with `zod` 3.25.76 splits the growth: +715 B is the new application code, and +29,471 B is Zod 4.
- **Extension (`dist-extension/`).** All 8 files are byte-identical. The extension does not use Zod.
- **Nothing else moved.**
  - The Supabase URL and publishable key and the inlined environment keys are identical.
  - So are the counts of `.rpc(` and `.from("` calls and every Supabase Auth call site.
  - The only new URL strings are the `json-schema.org` `$schema` values in Zod 4's JSON Schema export, which the app never calls and nothing fetches.

### Dependabot's PR #352

- It proposes `zod` 4.6.6, with the same two-file dependency shape. Its head is `f8f146b0`, on base `626f794f`, behind `main`.
- `validate` failed on the `Auth.tsx` typecheck error, and `e2e-local` on the two auth validation tests. `db-tests`, `e2e-evidence` and `extension` passed.
- It was not modified. Dependabot was expected to close it once the migration reached `main`. At 08:15 UTC on 2026-11-24, about three and a half hours after the merge, it was still open.

### What remains

- **Production data.** No Production row was read. A preset stored with more than 1,000 entries in one selection array would stop appearing in the menu after this change, with its row unchanged. The UI cannot produce one without over 1,000 separate selections. A read-only aggregate would settle it: the largest `jsonb_array_length` of each selection array in `filter_presets.payload`.
- **`bun.lockb`.** The 2025-01-01 template's Bun lockfile stayed tracked after this change. It named `zod` 3.25.76 and packages long since removed from `package.json`. No workflow, script or Vercel build read it, and Dependabot did not scan it. PR #414 (2026-12-26) removes it.
- **`@hookform/resolvers` 3.10.0** is declared but never imported. Its Zod resolver predates Zod 4, so using it would need an upgrade first.
- **Password length rule.** Before and after this change, the client's six-character rule counts UTF-16 units, while upstream Supabase Auth counts code points for its server-side minimum (`utf8.RuneCountInString`). Aligning the two is a product decision.
- **Upstream sweep with this change:** 1 match, the same as on `main`: the `@eslint/plugin-kit` false positive recorded above. It covered 507 package names across 319 repositories. The only gap is `substack/node-concat-map`, whose repository no longer exists.
- **CodeQL:** 18 open alerts, unchanged by this change; see [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23).

## cross-spawn Windows command injection (CVE-2026-137199)

**Status: REMEDIATED on `main`** (`PAPERLUME-DEPENDENCY-SECURITY-CROSS-SPAWN-001A`, 2026-12-01). PR #382 merged on 2026-12-01 at 19:05:13 UTC as `1d9c8e19`; see [Merge and release (cross-spawn)](#merge-and-release-cross-spawn). The dependency delta is `package-lock.json` only: `cross-spawn` 7.0.6 → **7.1.2**. Except for its merge and release record and the post-merge Dependabot re-read under its limitations, the rest of this section was written while the pull request was open, so there `main` means `74c7a168`, the commit before the merge.

| Field | Value |
|---|---|
| Advisory | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), CVE-2026-137199, CWE-78: command injection on Windows when spawning batch files |
| Published | in the `cross-spawn` repository on 2026-11-28 at 18:51:23 UTC, rated high; NVD on 2026-11-30 at 21:17:25 UTC; GitHub's Advisory Database on 2026-12-01 at 02:58:48 UTC, reviewed and rated **critical** |
| Severity | CVSS 4.0 **9.2** (`AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N`); no CVSS 3 score |
| Affected | `>= 7.0.0, < 7.1.0` and `< 6.0.7`; the repository's own record adds that versions below 6.0.0 get no fix |
| Fixed | 7.1.0 and 6.0.7 |
| On `main` `74c7a168` | 7.0.6: one copy, `dev: true`, required only by `eslint` 9.32.0 (`"cross-spawn": "^7.0.6"`), a root `devDependencies` entry |

### The vulnerable condition

- **Windows only.** `cross-spawn` runs a command that is not an executable, such as a `.bat` or `.cmd` batch file, through `cmd.exe` and escapes its arguments. A batch file that forwards its arguments with `%*` makes `cmd.exe` parse them a second time, and before 7.1.0 the escaping allowed for that only for npm's shims in `node_modules/.bin`. For any other batch file, such as `npm.cmd`, a global package shim or a user script, a crafted argument could leave its quotes and run commands. A trailing dot or space in the command name also bypassed batch-file detection, and `%VAR%` or `!VAR!` could expand in some environments.
- **Who is affected.** Code that passes untrusted input as arguments to a command that runs through `cmd.exe` on Windows. Other platforms are not affected: the escaping code runs only when `process.platform` is `win32`.
- **Two further advisories** were published in the `cross-spawn` repository but, on 2026-12-01, not in GitHub's Advisory Database, so neither Dependabot nor `npm audit` reports them. 7.0.6 is inside both:
  - GHSA-w3gc-668g-rf8f (CVE-2026-137197, high): 7.1.0's batch-file escaping applied only when `cross-spawn` recognized the command as a batch file, and a command written with quotes, a space or certain separators, or a child `PATHEXT`, escaped that check. It affects every version below 7.1.1 except 6.0.8 and later 6.x releases, and is fixed in 7.1.1 and 6.0.8.
  - GHSA-m6qr-m48x-3xhh (CVE-2026-137198, medium): backslashes before a double quote could split arguments or swallow the following ones. It affects `>= 7.0.4, < 7.1.0` and 6.0.6, and is fixed in 7.1.0 and 6.0.7.

### Where it runs

- **Not in the production graph or in any shipped file.** `npm audit --omit=dev` reports nothing, and `npm ls cross-spawn --omit=dev` is empty. No application, extension or build-script source imports `cross-spawn` or ESLint, and the Vite configurations load no ESLint plugin. The 7.0.6 tree and the 7.1.2 tree build byte-identical `dist/` (9 files), `dist-extension/` (8 files) and extension archive, so changing `cross-spawn` changes nothing that ships.
- **ESLint loads it on every run and calls it for four flags only.** `lib/cli.js` requires `lib/shared/runtime-info.js`, which requires `cross-spawn`. Only `--init`, `--mcp`, `--env-info` and `--inspect-config` call it. Each runs `npm` or `npx`, which on Windows are batch files outside `node_modules/.bin`, the advisory's shape. Their arguments are constants, except that `--inspect-config` passes the resolved config-file path and base directory. `npm run lint` (`eslint .`) uses none of these flags. With a call-logging preload, it loaded `cross-spawn` once and called it zero times; the control, `eslint --env-info`, logged four `spawn.sync("npm", …)` calls.
- **CI and Vercel builds** run on Linux: every workflow runs on `ubuntu-24.04`, and Vercel runs `npm install` and `npm run build`. There the escaping code does not run, and Vercel's build does not run ESLint. `eslint --version` also loads `cross-spawn` without calling it.
- **Local development.** The development machine used for this work runs macOS, which is not affected.
- **Windows development** would reach the vulnerable code only through those four ESLint flags. No Windows environment was available, so the Windows mechanism was not exercised, before or after the change.

No affected Production execution path was found, and no exploitation or compromise has been established.

### The cross-spawn fix

- **Command.** `npm update cross-spawn --package-lock-only --ignore-scripts`, run on `main` `74c7a168`, moves the single `node_modules/cross-spawn` entry from 7.0.6 to 7.1.2. It changes `version`, `resolved` and `integrity`, and adds the `license` field that npm records when it re-resolves an entry; the 7.0.6 entry dated from the 2025-01-01 template lockfile. The entry stays `dev: true`. The other 526 of 527 entries are unchanged, none is added or removed, and `package.json` is byte-identical. No `overrides` and no `npm audit fix`.
- **Why 7.1.2.** 7.1.0 is the first release outside GHSA-ghv9-86vm-4v8m, but it is inside GHSA-w3gc-668g-rf8f. 7.1.1 fixes that, and 7.1.2 fixes a 7.1.0 regression in which a batch file found in `PATH` saw the current directory in `%~dp0`. 7.1.2 is the newest 7.x release and npm's `7x` dist-tag, and it is what the name-scoped update resolves inside `eslint`'s `^7.0.6`, as the [remediation policy](#remediation-policy) prefers. 8.0.0 needs Node 22.13, is an ES module only, and is outside that range.
- **The artifact.** The official unscoped `cross-spawn` package on `registry.npmjs.org`, published on 2026-11-29 at 03:57:00 UTC by its sole maintainer, with `gitHead` `9bfd202a`, the upstream `v7.1.2` tag. Its integrity is `sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==`. It declares the same dependencies as 7.0.6 (`which` `^2.0.1`, `path-key` `^3.1.0`, `shebang-command` `^2.0.0`) and the same engines (`node >= 8`), and it is not deprecated. Each of the nine files `npm ci` installs has the same git blob as in the tag. The release carries npm's registry signature, which `npm audit signatures` verified, but no provenance attestation.

### Verification (cross-spawn)

- **Graph.** After a clean `npm ci --ignore-scripts` of the change, there is one `cross-spawn`, 7.1.2, `dev`, required only by `eslint` 9.32.0. `npm explain cross-spawn` shows the same dependent chain as on `main`, and `npm ls --all` reports no problem. The dependency counts `npm audit` reports are unchanged: 229 production, 297 development, 526 in total.
- **Audit.** `npm audit` reports 0 full and 0 production findings, and both exit 0; on `main` `74c7a168` they reported 1 critical (exit 1) and 0. A sweep of the advisories published in the repositories of `cross-spawn`, the five packages it depends on directly or transitively, and `eslint` matched all three `cross-spawn` advisories on `74c7a168` and none on the change.
- **Tooling, after a clean `npm ci`.** `npm run lint` reports 0 errors and 18 warnings, the same rows as on `main`. `npm run typecheck` passes, and Vitest passes 296 files and 10,484 tests. `npm run build`, `npm run build:extension` and `npm run package:extension` pass, and so does the extension's real-browser lane (30 tests).
- **Build output.** Under the same Node and npm, `.env` and commands, the 7.0.6 tree and the 7.1.2 tree build byte-identical `dist/`, `dist-extension/` and extension archive. `main`'s `dist/` also equals the local build recorded at the [Q3 part 2 release](#merge-and-release-q3-part-2).

### Merge and release (cross-spawn)

- **Merge.** PR #382 merged on 2026-12-01 at 19:05:13 UTC as `1d9c8e19568034bd51bab83338ce86dd5312d28a`: one regular merge of the approved head `3f062245ad859d18e665885935b752d9d4345b67`, with parents `74c7a168` and `3f062245` and tree `70b269159da5086d5b6a5914dfd365207a451521`, the head's own tree. The merged `package-lock.json` is the approved one, SHA-256 `bd09790e88aba1593f6018030789520cf01ccd244e0e495162dccc6c36c5cfc7`, with `cross-spawn` 7.1.2.
- **`main` CI on the merge**, all successful on attempt 1: Validate `46722268005` (lint 0 errors and 18 warnings; 296 files, 10,484 tests), DB Tests `46722267927` (34 files, 4,151 tests), Extension `46722268066` (30 tests) and CodeQL `46722265970`, which left alerts 1, 16, 17 and 18 open.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_8zQ72i3sJRc7eQ1RiCpBPsbSK48n`, READY at 19:06:03.039 UTC. Its install found 0 vulnerabilities. Re-read on 2026-12-02 at 05:50 UTC: all four Production aliases point at that deployment, the served entry is `index-BbMZDl4R.js`, the normalization Worker is still `normalization.worker-BMkuB9Qy.js` (SHA-256 `282f035d87d9d1e96498c4f40a166a706878c00740f93aaffb79f13348b7f842`), so the release added no stale-Worker exposure, and the older `normalization.worker-p5dSlFUs.js` still answers 404. Reported by the release and not repeated: the artifact qualification passed 22/22 and a signed-out public smoke 18/18. No authenticated Production test was run.
- **Supabase.** All seven Edge Functions were unchanged; no migration or deploy was part of the release.
- **Scheduled E2E on the merge**, recorded separately because `E2E (local)` does not run on push: run `46725471067` on `1d9c8e19` (2026-12-01, 19:21:58 to 19:46:45 UTC) succeeded on attempt 1. Its `e2e-local` job `142922099848` passed 294 tests with 1 flaky, the known `touch-tablet-ux.spec.ts:664` (line 681, a `toBeHidden` after Escape), which passed on retry; the job took 24 min 41 s against its 30-minute cap. Its `e2e-evidence` job `142922100331` passed 51 tests, and all five Evidence Records post-run checks passed.

### Limitations (cross-spawn)

- **Windows.** The vulnerable mechanism was not exercised, and no exploit was run anywhere.
- **Unindexed advisories.** GHSA-w3gc-668g-rf8f and GHSA-m6qr-m48x-3xhh were not in GitHub's database on 2026-12-01. If they are indexed with the ranges above, `npm audit` will report them for any tree that resolves `cross-spawn` 7.1.0 or lower.
- **Dependabot** showed 0 open alerts on 2026-12-01, so it had raised none for this advisory. Re-read after the merge, on 2026-12-02, it still showed 0 open alerts (see [Current audit state](#current-audit-state)).
- **Node versions.** The local runs used Node 26.5.1 and npm 11.17.0. CI runs Node 22 with `npm ci`, and Vercel runs Node 24 with `npm install`.
- **ESLint** is not upgraded, so it still loads `cross-spawn` on every run.

## minimatch low advisories (GHSA-3924-r96c-gp9w)

**Status: REMEDIATED on `main`** (`PAPERLUME-DEPENDENCY-SECURITY-MINIMATCH-001A` and `001B`, 2026-12-12). Dependabot's PR #388 merged on 2026-12-12 at 11:59:26 UTC as `5eba7099`; see [Merge and release (minimatch)](#merge-and-release-minimatch). The dependency delta is `package-lock.json` only: the nested `minimatch` 11.0.9 → **11.0.12**.

| Advisory | Affected | First patched | Severity | In GitHub's Advisory Database on 2026-12-12 |
|---|---|---|---|---|
| [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w), CVE-2026-141514 | 11.0.6 to 11.0.9 | 11.0.10 | low | yes, since 2026-12-04 at 21:52:16 UTC; Dependabot alert 21 |
| [GHSA-2mvf-44v5-7m6v](https://github.com/isaacs/minimatch/security/advisories/GHSA-2mvf-44v5-7m6v) | 11.0.6 to 11.0.10 | 11.0.11 | low | no; published in the `minimatch` repository on 2026-12-07 |
| [GHSA-49wm-jrhm-7jr8](https://github.com/isaacs/minimatch/security/advisories/GHSA-49wm-jrhm-7jr8) | 11.0.3 to 11.0.11 | 11.0.12 | low | no; published in the `minimatch` repository on 2026-12-08 |

Neither Dependabot nor `npm audit` reports the last two, so their remediation rests on their published affected-version ranges, not on an audit result.

### Where it runs (minimatch)

- **Development only.** The affected copy is `node_modules/@typescript-eslint/typescript-estree/node_modules/minimatch`, a `dev` entry reached only through `typescript-eslint` → `@typescript-eslint/typescript-estree` 8.73.0, which declares `^11.0.1`. `npm ls minimatch --all --omit=dev` is empty, and the production dependency graph did not change. How lint uses this copy is described under [Where the two families run](#where-the-two-families-run).
- **The root `minimatch` 3.1.5**, which ESLint, `@eslint/config-array` and `@eslint/eslintrc` use, is outside all three advisories and did not move.

### The minimatch fix

- **One lockfile entry, three fields.** PR #388 changes only `node_modules/@typescript-eslint/typescript-estree/node_modules/minimatch`: `version` 11.0.9 → 11.0.12, `resolved`, and `integrity` (now `sha512-dGyog28vhmnAFXZovYZ1g2HRZoWBXiVSkNSttBGkPU/1u33JN7ZX/iY+xsXbrDcTkkFfeG9kLrJ89IuHZvoxRg==`). No entry is added or removed, `package.json` is unchanged, and so is the parent's `^11.0.1`. No `overrides` and no `npm audit fix`.
- **Why 11.0.12.** 11.0.10, the first release outside GHSA-3924-r96c-gp9w and the version alert 21 named, is inside GHSA-2mvf-44v5-7m6v and GHSA-49wm-jrhm-7jr8, and 11.0.11 is inside GHSA-49wm-jrhm-7jr8. 11.0.12 is the first release outside all three, and outside all ten advisories the `minimatch` repository had published when it was read on 2026-12-12. It is inside the parent's `^11.0.1`, so the change stays lockfile-only, as the [remediation policy](#remediation-policy) prefers.
- **Names that still say 11.0.10.** The PR's title and its commit's subject say 11.0.12, but its branch name, `dependabot/npm_and_yarn/minimatch-11.0.10`, which the merge commit's subject repeats, and the `dependency-version` line in its commit message say 11.0.10. The merged lockfile has 11.0.12.

### Verification (minimatch)

- **Audit.** On `main` `89818c59`, the commit before the merge, `npm audit` found 1 low finding (GHSA-3924-r96c-gp9w at the nested `minimatch`; exit 1) and `npm audit --omit=dev` found 0 (exit 0), at 11:09 UTC on 2026-12-12. On the merge `5eba7099`, after a clean `npm ci`, both found 0 and exited 0, at 12:01 UTC.
- **Graph.** The merge's installed tree differs from `89818c59`'s only in the nested `minimatch`, 11.0.9 → 11.0.12; `brace-expansion` 5.1.0 below it did not move.
- **Build output.** The 17 files of `dist/` and `dist-extension/` built from the merge are byte-identical to those built from the approved head, which equal those built from `89818c59`.
- **Checks on the approved head `b03e14f1`**, all on attempt 1: Validate, DB Tests, Extension, and E2E (local), whose `e2e-local` job passed 303 tests and `e2e-evidence` 51, with no retries or failures. `E2E (local)` does not run on push; the merge has that head's tree.

### Merge and release (minimatch)

- **Merge.** PR #388 merged on 2026-12-12 at 11:59:26 UTC as `5eba7099c694d91825a94087cb34eece0b4d07fd`: one regular merge of the approved head `b03e14f13938188f3f27cf5c5b8cb20029912691`, with parents `89818c59` and `b03e14f1` and tree `8239769501b8e70ae7389fbc618c589861f26a32`, the head's own tree. The merged `package-lock.json` is SHA-256 `7dd28758d1b0558465bbba9312068fb6c8458f3ea72303810902f9eba6f4bd88`. Dependabot deleted its own branch nine seconds after the merge, although the repository's automatic branch deletion was off.
- **Dependabot.** It closed alert 21 as fixed at 11:59:31 UTC, five seconds after the merge, and opened no alert; alert 21 was not dismissed.
- **`main` CI on the merge**, all successful on attempt 1: Validate `48971561583` (lint 0 errors and 18 warnings; 307 files, 10,874 tests, including the 19 Radix behavioural regressions and the 20 installer tests), DB Tests `48971561542` (34 files, 4,151 tests), Extension `48971561465` (30 tests; the packaged archive matches `dist-extension/`) and CodeQL `48971560997`, whose three analyses succeeded and reported 0 (Actions), 4 (JavaScript/TypeScript) and 0 (Python) results: the open alerts 1, 16, 17 and 18.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_BPQi7Lw82sirC7YEw1Ric4h32woh`, READY at 11:59:53 UTC, and all four Production aliases were assigned to it. Its build restored the previous Production's cache: the `postinstall` found the Radix patch already applied, `npm install` changed one package and audited 469 with 0 vulnerabilities, and the guarded Vite build passed in 16.21 s. The served entry chunk changed from `index-O8Zt0OCp.js` to `index-BX6vyNV-.js`; with only the per-deployment `VITE_VERCEL_*` values removed, the two are byte-identical, 2,005,376 bytes each. The normalization Worker and the other inspected static assets were unchanged, and the served code still made the Escape decision of the [patched dependency](#patched-dependency). A signed-out Production smoke passed 11 of 11; no authenticated Production test was run. The previous Production deployment, `dpl_DuvKUabEwvXzysRFcFRjimeV3MZg` (`89818c59`), stayed READY as the recovery candidate.
- **Supabase.** All seven Edge Functions were unchanged; no migration or deploy was part of the release.

### Limitations (minimatch)

- **Upstream-only advisories.** GHSA-2mvf-44v5-7m6v and GHSA-49wm-jrhm-7jr8 were not in GitHub's Advisory Database on 2026-12-12, so neither `npm audit` nor Dependabot could report them, and the zero audit counts do not cover them. If they are indexed with the ranges above, `npm audit` will report them for any tree whose nested `minimatch` falls inside those ranges.
- **CodeQL on the PR.** The CodeQL check on PR #388 concluded `neutral` ("3 configurations not found"), which is not a successful analysis, so the change had no CodeQL analysis before it merged. The `main` analyses of the merge then ran and succeeded. A successful analysis is not one without findings: they reported the four open alerts.
- **Measurements in time.** Every audit count and alert state above is a reading at the time given. A newly published advisory can reopen either graph without any change to this repository.
- **No exploit** was attempted; the affected copy is development-only.

## CSV import and PapaParse (GHSA-2m3w-6mh6-8j3w)

**Status: REMEDIATED on `main`** (`PAPERLUME-PAPAPARSE-SECURITY-UPGRADE-001B`, 2026-12-22, after the read-only assessment `001A`; merged and released by `001C` on 2026-12-23). PR #407 merged on 2026-12-23 at 06:44:53 UTC as `2d4c73b2`, and Production serves the upgraded parser; see [Merge and release (PapaParse)](#merge-and-release-papaparse). The status covers this advisory alone. The full graph still has two high findings, the development-only `parse5` and `jsdom`, and the CSV import risks under [Limitations (PapaParse)](#limitations-papaparse) are recorded, not addressed. The dependency delta is one `dependencies` declaration in `package.json` and two entries in `package-lock.json`, the root entry's copy of that declaration and `node_modules/papaparse`: `papaparse` 5.5.3 → **5.7.2**. The change adds tests and changes no application source. Most of this section was written while the pull request was open, so where it says `main` without naming a commit it means `ba1a9f85`, the commit before the merge; its merge and release record, and the statements that refer to the merge or to later readings, were added after the merge.

| Field | Value |
|---|---|
| Advisory | [GHSA-2m3w-6mh6-8j3w](https://github.com/advisories/GHSA-2m3w-6mh6-8j3w), CVE-2026-127056, CWE-407: "PapaParse: quadratic-time quoted CSV parsing causes denial of service" |
| Published | in GitHub's Advisory Database on 2026-11-12 at 15:31:55 UTC; reviewed there on 2026-12-21 at 19:19:53 UTC |
| Severity | high. CVSS 3.1 **7.5** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`), CVSS 4.0 **8.7** |
| Affected | `< 5.7.1` |
| Fixed | 5.7.1 |
| On `main` `ba1a9f85` | 5.5.3: one copy, a root `dependencies` entry (`"papaparse": "^5.5.3"`), in the production graph. Dependabot alert 22, and Dependabot's PR #406, which proposed 5.7.1 |
| On `main` `2d4c73b2` | 5.7.2: one copy, a root `dependencies` entry (`"papaparse": "^5.7.2"`). Alert 22 fixed; PR #406 closed by Dependabot, unmerged |

### Where it runs (PapaParse)

- **One call, in the web bundle.** `src/lib/importParsers.ts` is the only application file that imports `papaparse`, and `parseCSV` is its only use. It calls `Papa.parse` with `header: true`, `skipEmptyLines: true` and a `transformHeader` that trims. It passes no delimiter, so PapaParse guesses one. `Papa.unparse` is not used: CSV export has its own serializer (see [CSV formula injection](#csv-formula-injection-cwe-1236)).
- **Test code loads it too.** `src/lib/__tests__/exportCSV.security.test.ts` imports it as one of two readers that check the CSV export, and since this change `src/lib/__tests__/fixtures/papaparseBuilds.ts` loads both of the package's builds for the CSV suites below. Both are unit-test code, run by Vitest. The bundle Production serves holds exactly one PapaParse function (see [Merge and release (PapaParse)](#merge-and-release-papaparse)).
- **One way in.** A signed-in user opens Add Papers, chooses the File tab and picks or drops a file whose name ends in `.csv`. The dialog reads it with `FileReader.readAsText` and parses the whole text in one synchronous call on the page's main thread. Nothing is sent to the backend until the user presses Import. No Edge Function, migration or extension file uses the package, and no CSV is fetched from a URL or parsed on a server.
- **What a crafted file can do.** It keeps that user's tab busy while it is parsed. The assessment measured the real dialog on a development server in Chromium; the timings are indicative. On 5.5.3, a 1.6 MB file of the advisory's shape gave a longest main-thread task of about 1.5 s, against about 0.1 s on 5.7.1 and 5.7.2. An 80 KB file of the stray-quote shape described below gave about 2.7 s on 5.5.3 and on 5.7.1, and no task of 50 ms or more on 5.7.2. The parse reads nothing but the chosen file and stores nothing, and no other user, server or database takes part in it.
- **How the score fits.** The CVSS vector describes a networked service that parses attacker input with no user action. Here the input is a local file that a signed-in user has to choose, and the effect stays in that user's tab. No alternative score was computed.
- **An ordinary file can have the advisory's shape.** It is a single column of quoted cells, such as a list of quoted titles. The two shapes fixed in 5.7.2 are unlikely outside a crafted or damaged file.

No exploitation or compromise has been established.

### Why 5.7.2 and not 5.7.1

- **5.7.1** is the first release outside the advisory's range, and the version Dependabot's PR #406 proposed.
- **5.7.2**, published on 2026-12-14, lists two more entries under "Security Fixes" in the changelog its package ships: "Avoid quadratic processing time for malformed quotes followed by whitespace (#1194, #1198)" and "Rename duplicate headers in linear time to prevent excessive CPU usage with specially crafted input (#1195)". Both inputs reach the parser through the same call as the advisory's.
- **Neither of the two has a GHSA or a CVE.** Read on 2026-12-22, GitHub's Advisory Database listed three advisories for `papaparse`: this one, and GHSA-qvjc-g5vr-mfgr (CVE-2020-36649) with its duplicate GHSA-798h-g4j5-5537, which cover versions below 5.2.0. The PapaParse repository had published no advisory of its own. `npm audit` and Dependabot therefore report nothing for 5.7.1, and their counts cannot tell 5.7.1 from 5.7.2. The choice of 5.7.2 rests on the changelog and on the measurement below, not on an audit result.
- **Measured.** Each input was parsed through `parseCSV` at a size n and at 2n, with the parser's inner built-ins wrapped so that the work they were asked to do could be added up. Linear work doubles; quadratic work quadruples. The counts are the same for `papaparse.js` and `papaparse.min.js`.

| Input shape | n → 2n | What is counted | 5.5.3 | 5.7.1 | 5.7.2 |
|---|---|---|---|---|---|
| Quoted cells with no delimiter after them (the advisory's shape) | 1,000 → 2,000 rows | characters `indexOf` searches | 14,802,064 → 55,608,064 (×3.76) | 236,084 → 469,084 (×1.99) | 236,084 → 469,084 (×1.99) |
| Quoted cells with no line break after them (the same advisory) | 1,000 → 2,000 cells | characters `indexOf` searches | 11,204,170 → 44,408,170 (×3.96) | 217,168 → 434,168 (×2.00) | 217,168 → 434,168 (×2.00) |
| Quotes that close nothing, before a run of spaces | 1,000 → 2,000 quotes | whitespace `trim` or `trimStart` strips, plus one per call | 14,009,022 → 56,018,022 (×4.00) | 14,009,021 → 56,018,021 (×4.00) | 9,021 → 18,021 (×2.00) |
| A repeated header name that collides with suffixes the row already uses | 500 → 1,000 suffixes | calls to `Set.has` | 250,500 → 1,001,000 (×4.00) | 250,500 → 1,001,000 (×4.00) | 1,000 → 2,000 (×2.00) |

- **The declared range.** 5.7.2 is npm's `latest` and is inside the old `^5.5.3`, so a lockfile-only change could have reached it. The declaration is raised to `^5.7.2` all the same, so that a later resolution cannot go back to 5.7.1, which no audit would flag.

### The PapaParse fix

- **Command.** `npm install papaparse@5.7.2`, run on `main` `ba1a9f85` with npm 10.9.9. It rewrites the declaration to `^5.7.2` and, in `package-lock.json`, the same range in the root entry and the `version`, `resolved` and `integrity` of `node_modules/papaparse`: five lines added and five removed across the two files. Those are 2 of the lockfile's 527 entries; the other 525 are unchanged, none is added or removed, and `@types/papaparse` stays 5.5.2. No `overrides`, no `npm audit fix`, and no lockfile field edited by hand.
- **The artifact.** The official unscoped `papaparse` package on `registry.npmjs.org`, version 5.7.2, published on 2026-12-14 at 08:37:21 UTC. Its integrity is `sha512-yRPSoKeuvndaxIyK7YYBQ0ZA9OvF7DkDIH4PYB5Ro7lUi3nB8hQhqELHlJ1DwyrTa25jORyhyiG0OsN1RbBdhA==`, which equals the SHA-512 of the tarball downloaded separately. It has no dependencies and no install scripts, it is not deprecated, and its `main` (`papaparse.js`) and `browser` (`papaparse.min.js`) entries are the ones 5.5.3 declared. The release carries npm's registry signature, which `npm audit signatures` verified, but no provenance attestation. The tarball also holds three maintainer note files (`ISSUES_OPEN.json`, `ISSUE_REVIEW_MASTER.md` and `PR_REVIEW_MASTER.md`); they are not code, and neither entry file names them.
- **From 5.7.1 to 5.7.2** the code changes in three places. An empty-string delimiter now falls back to a comma, which `parseCSV` cannot reach because it passes no delimiter. `trim()` became `trimStart()` in the check for spaces after a closing quote. The duplicate-header counter resumes from the last suffix it tried. In the assessment, 0 of 20,105 synthetic inputs parsed differently between the two.

### Behaviour changes between 5.5.3 and 5.7.2

The assessment parsed 20,105 synthetic inputs with all eight releases from 5.5.3 to 5.7.2, under `parseCSV`'s options. 53 of them give a different `parseCSV` result on 5.7.2 than on 5.5.3. Two upstream changes account for all 53, and both concern irregular files: files whose rows do not all have the same number of cells, or whose header row names a column twice.

1. **The delimiter guess (5.5.5; 45 of the 53).** PapaParse tries comma, tab, pipe, semicolon and two control characters on the first ten records. Before 5.5.5 it preferred the candidate that gave more fields per row. Since 5.5.5 it prefers the candidate whose rows are most consistent, and uses the field count only to break ties.
   - **What cannot change.** If the first ten records are regular under the delimiter 5.5.3 picks, meaning that every non-empty record has the same number of fields, later releases pick the same delimiter. A regular comma-separated file with two or more columns always meets that, and Paperlume's own CSV export is one.
   - **What improves.** A well-formed semicolon-separated file whose text contains commas. 5.5.3 read the recorded example as comma-separated and imported nothing, with six warnings; 5.7.2 imports its three papers with no warning.
   - **What gets worse.** A comma-separated file whose rows differ in length can now be read under another delimiter. One recorded file needs no quoting at all: two of its four rows leave out their last cell, and every row lists three authors separated by semicolons. 5.5.3 kept the comma and imported all four papers, with a warning for each short row. 5.7.2 guesses the semicolon and imports nothing, with eight warnings. The other outcome, an import from the wrong cells with no warning, is the known integrity risk below.
2. **The header row after a blank first record (5.6.1; 8 of the 53).** When the first record of the file is blank, PapaParse no longer passes the real header row through `transformHeader`. `parseCSV` looks headers up trimmed and without regard to case, so this shows only when, in addition, two header names are equal after trimming, such as ` Title ` and `Title`: 5.5.3 took the value from the last such column, and 5.7.2 takes it from the first.

Permanent tests record examples of both changes, and each of those examples fails on 5.5.3 (see [CSV coverage added](#csv-coverage-added)).

### Known integrity risk: irregular CSV input

This is a risk to the integrity of an import, not supported behaviour, and not a result to rely on.

- **What happens.** `parseCSV` passes no delimiter. A file that is ragged under the delimiter it was written with can be read under another candidate that splits its first ten records more evenly. Two outcomes follow.
  - **Nothing is imported.** If the header row does not contain the guessed delimiter, the whole header row becomes one cell. For a header of two or more columns that cell is no title header, so `parseCSV` finds no title column and reports every row as skipped. The warnings name the rows, not the cause.
  - **Papers are imported from the wrong cells, and nothing warns the user.** This needs the guessed delimiter in the header row too, with a title header among the cells it yields. It is the integrity risk.
- **The recorded case** of the second outcome is a comma-separated file whose first column is headed `Title|code`, with unquoted commas in two of its titles and one `|` in every row. 5.7.2 guesses the pipe and imports three papers with no warning; each title is the text before the `|`, and the year column is lost. 5.5.3 imported nothing from that file and gave five warnings.
- **It cuts both ways.** Another recorded file is ragged as comma-separated text, because of unquoted commas in two titles, and holds two semicolons in every row. 5.5.3 imported three papers from it, two with the title cut at the first comma and the year lost, with two warnings; 5.7.2 guesses the semicolon and imports nothing, with six warnings. Across the 45 inputs of the assessment whose delimiter changed, the new guess matched the delimiter the file was generated with where the old one did not in 16, and missed it where the old one matched in 26. That corpus is deliberately ragged, so the counts show the direction of the change, not how often a user would meet it.
- **Which files.** Only a file whose first ten records are irregular under the delimiter 5.5.3 picks can be read differently: rows with unquoted delimiters inside their text, rows that leave out cells, or rows with a trailing delimiter. The guess moves only if another candidate then splits those records more evenly, as the semicolons of author lists of equal length do in the recorded files.
- **Where it can be seen.** The dialog lists the parsed papers, with title, year and first author, before the user imports them. Nothing else shows a misreading.
- **Why it is not fixed here.** Passing a delimiter, refusing ragged files or asking the user would each be a new import policy. None was authorized for this change, and none is implied by it. The tests record today's behaviour under titles that say "KNOWN INTEGRITY RISK" and "recorded and not endorsed", so that the next change to it is noticed.

### CSV coverage added

All of it is test code. `parseCSV`, the exporter and the shared test configuration are unchanged, and no existing test was changed or removed.

- **Parsing cost** (`src/lib/__tests__/csvImport.parsingCost.test.ts`, 19 tests). For each of the four shapes in the table above it parses the input at n and at 2n and requires three things: the parse returns what the input means, the counter shows at least the minimum that the code in question must count, and the larger parse counts at most 2.5 times the smaller one. Each shape runs four ways: through `parseCSV` and called directly, on `papaparse.js`, which Vitest loads, and on `papaparse.min.js`, which the web bundle ships. Inputs are synthetic and at most about 52,000 characters. The wrapped built-ins are restored in a `finally` block, and three further tests check the counting itself.
- **Behaviour** (`src/lib/__tests__/csvImport.contract.test.ts`, 51 tests). What `parseCSV` returns for byte-order marks, non-ASCII text, CRLF, quoted separators, escaped quotes and line breaks inside cells, the four delimiters, a semicolon file with commas in its text, duplicate, empty and padded headers, blank records before the header, empty and header-only files, rows without a title, malformed input with its exact warnings, formula-leading cells, and Paperlume's own export imported again. A separate block, labelled as a record and not an endorsement, holds five irregular cases, including the known integrity risk. Every case runs on both files, and one test compares what the two files return for every input of the suite.
- **The real workflow** (`e2e/csv-import.spec.ts`, 1 test, part of the general E2E lane). One small synthetic file, with a byte-order mark, CRLF, and a quoted row holding a comma, doubled quotes and a line break, goes through Add Papers → File against the local stack. The test checks the file name, the count and the absence of warnings, each preview row, the import result, the library count, and the eight stored fields of each of the three papers, and then deletes them. Nothing is intercepted and no Edge Function is called. No large or adversarial input goes through the browser lane.
- **Negative controls, not part of CI.** The same commit was installed in separate disposable worktrees with `papaparse` 5.5.3 and 5.7.1 put in place of 5.7.2 by `npm install --no-save`, which writes neither `package.json` nor the lockfile. Of the 70 new unit tests, 26 fail on 5.5.3: all 16 growth cases, at the growth assertion, and 10 behaviour cases, which are the semicolon file and four of the five irregular cases, on both files. 8 fail on 5.7.1: the two shapes fixed in 5.7.2, four ways each, at the growth assertion. None fails on 5.7.2. No other test of the unit suite fails on either older version, so before this change the suite could not tell the three versions apart.

### Verification (PapaParse)

- **Graph.** After a clean `npm ci` of the change there is one `papaparse`, 5.7.2, a root `dependencies` entry, with `@types/papaparse` 5.5.2. The dependency counts `npm audit` reports are unchanged: 229 production, 297 development, 526 in total. `npm audit signatures` verified the registry signature of all 468 installed packages.
- **Audit.** On `main` `ba1a9f85`, `npm audit` found 3 high findings (`papaparse`, `parse5`, `jsdom`) and `npm audit --omit=dev` found 1 (`papaparse`); both exited 1. On the change, `npm audit` finds 2 high findings (`parse5`, `jsdom`; exit 1) and `npm audit --omit=dev` finds 0 (exit 0). All four were measured on 2026-12-22 after a clean `npm ci`.
- **Tooling, after a clean `npm ci`.** `npm run lint` reports 0 errors and 18 warnings, none of them in a file this change adds. `npm run typecheck` and `npm run typecheck:suggest-tests` pass, and so do `npm run build` and `npm run build:extension`.
- **Test baseline.** Vitest passes 314 files and 11,365 tests. `main` passes 312 files and 11,295 tests, so the difference is the two new files and their 70 tests. The general E2E lane lists 305 tests in 30 files, against 304 in 29 on `main`: the new spec and its one test. The change touches no database suite, no Evidence Records spec and no extension test.
- **Build output.** Under the same Node, npm, environment and commands, `main` and the change each build 17 files in `dist/` and `dist-extension/`, and 15 are byte-identical, among them all eight extension files, the stylesheet and the normalization Worker. The entry chunk changes from `index-D86IRYWk.js` (2,005,888 bytes) to `index-CaVaYxXA.js` (2,005,510 bytes), and `index.html` differs only in naming it. Inside the entry chunk the PapaParse function goes from 19,613 to 19,235 characters. Outside it the two chunks are the same sequence of 1,483,841 syntax tokens once local variables are numbered by binding. The minifier gave 203 of 36,956 bindings a different short name, so a text diff of the chunks is noisy, and equal or different file names prove nothing either way. The function taken from each chunk counts the same work on the four shapes as npm's `papaparse.min.js` of 5.5.3 and of 5.7.2 respectively.

### Merge and release (PapaParse)

- **Merge.** PR #407 merged on 2026-12-23 at 06:44:53 UTC as `2d4c73b21fbe48241428c09e2858e336686cde4e`: one regular merge of the approved head `ad604b2a7a5b98969b6e5820a11d046aec9b6bb9`, with parents `ba1a9f85` and `ad604b2a` and tree `a568f0adbc3adbf257c6d77c6fb1a69f25352873`, the head's own tree. The merged `package-lock.json` is SHA-256 `9e4e0fe7f7e7ae57103b47989668dc50f708b748382de42274d579174a2d0487`.
- **What the repository installs.** A clean `npm ci` of the merge, with Node 22.23.5 and npm 10.9.9, left the lockfile unchanged and installed one `papaparse`, 5.7.2, whose files equal those of the registry tarball, with `@types/papaparse` 5.5.2. On that install `npm audit` found 2 high findings, `parse5` 7.3.0 and `jsdom` 20.0.3 (exit 1), and `npm audit --omit=dev` found 0 (exit 0); GHSA-2m3w-6mh6-8j3w was in neither. This shows what the lockfile installs, not what Production serves.
- **Dependabot.** It closed alert 22 as fixed at 06:44:59 UTC, six seconds after the merge; the alert was not dismissed. Dependabot then closed its own PR #406, unmerged: it commented "Looks like papaparse is up-to-date now, so this is no longer needed." at 06:47:23 UTC, closed the PR at 06:47:24 UTC and deleted its branch, `dependabot/npm_and_yarn/papaparse-5.7.1`, at 06:47:26 UTC. Each of those events has `dependabot[bot]` as its actor: no person closed the PR or deleted the branch.
- **`main` CI on the merge**, all successful on attempt 1: Validate `51268869609` (lint 0 errors and 18 warnings; 314 files, 11,365 tests), DB Tests `51268869522` (36 files, 4,234 tests), Extension `51268869504` (30 tests) and CodeQL `51268867907`, whose three analyses reported 0 (Actions), 4 (JavaScript/TypeScript) and 0 (Python) results: the open alerts 1, 16, 17 and 18.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_6bP69VFzxiEowEqZXaLQgacFoVnr`, READY at 06:45:25 UTC, and all four Production aliases were assigned to it. Its build's `npm install` changed one package, audited 469 and reported 2 high severity vulnerabilities. The served entry chunk changed from `index-gaGz0LWs.js`, which now answers 404, to `index-De3fRiGj.js` (2,005,539 bytes), and the seven other public files read were byte-identical. A signed-out Production smoke passed 8 of 8; no authenticated Production test was run and no file was imported in Production.
- **The served parser.** It was checked on the downloaded files, separately from the lockfile. The served entry chunk holds exactly one PapaParse function, 19,235 characters with SHA-256 `096dd9ea…`, the same as in a local build of the merge from that clean install and in the build accepted for the approved head. The function served before the merge, 19,613 characters, does not occur in it. Run on its own, the served function gives the same records and counts the same work on the four shapes above as npm's `papaparse.min.js` 5.7.2, while the function served before the merge gives those of 5.5.3. The build's minifier rewrites the function, so it is not textually equal to npm's file; its identity rests on the comparison with the local build and on those counts.
- **E2E.** `E2E (local)` does not run on a push to `main`. Before the merge it passed on the approved head `ad604b2a`, whose tree the merge has: run `51166761499`, attempt 1, with 305 general tests, the CSV import test among them, and 51 Evidence Records tests. The daily schedule then ran it on the merge itself, recorded separately: run `51290587928` on `2d4c73b2` (2026-12-23, 08:49:07 to 09:15:26 UTC) succeeded on attempt 1. Its `e2e-local` job `158440516696` passed 305 tests with no retry, `e2e/csv-import.spec.ts` among its spec files, and took 26 min 15 s against its 30-minute cap; its `e2e-evidence` job `158440516400` passed 51 tests.
- **Supabase.** The release needed no migration, Edge Function deployment or other Supabase Production change, and none was made. Read before and after the merge, and again on 2026-12-23 at 13:25 UTC, the migration ledger held the same 105 entries and the seven Edge Functions the same versions.

### Limitations (PapaParse)

- **The counts are a proxy.** They are characters searched, whitespace stripped and `Set.has` calls requested from the JavaScript engine, not CPU instructions and not time. They cover the four shapes above, not every input, and they would not see quadratic work done through a built-in they do not wrap.
- **Synchronous parsing, and no size limit.** `parseCSV` still parses the whole file in one synchronous call on the main thread, with no limit on file size, row count or cell length and no way to cancel. On any PapaParse version a large enough file keeps the tab busy in proportion to its size. [commercial-architecture.md](commercial-architecture.md) records that no bulk-import limit is enforced. Changing either was outside this change.
- **Irregular input.** The [known integrity risk](#known-integrity-risk-irregular-csv-input) is recorded, not addressed.
- **No advisory for the two 5.7.2 fixes.** Nothing in `npm audit` or Dependabot distinguishes 5.7.1 from 5.7.2, so a later move back to 5.7.1 would still audit clean. The parsing-cost suite is what would catch it.
- **`parse5` is deferred, not remediated.** [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) (CVE-2026-133245, high: "parse5: denial of service through incorrect low-surrogate pairing") affects `>= 7.0.0, < 8.1.1` and is fixed in 8.1.1. It reaches this repository only as `parse5` 7.3.0 under `jsdom` 20.0.3, a root `devDependencies` entry: Vitest's DOM, which one test helper also imports directly. `npm ls parse5 --all --omit=dev` is empty. The only fix `npm audit` offers is `jsdom` 31.3.0, a major upgrade, which the [remediation policy](#remediation-policy) treats as separate bounded work. Until it is remediated the full audit exits nonzero.
- **Dependabot alert 23** is for that finding, in development scope. Dependabot had raised no alert for it when read on 2026-12-22. Alert 23 was created at 01:16:45 UTC on 2026-12-23 and automatically dismissed in the same second, before the merge; its state is `auto_dismissed`. GitHub's record of the alert has no dismissal reason, comment or dismissing account, so the reason it was dismissed is unverified. The PapaParse upgrade did not remediate it, and the dismissal changed no dependency: the finding is still in the full graph. Remediating it, and finding out why the alert was dismissed, are separate work.
- **Dependabot's PR #406** was left open and unchanged while PR #407 was open, and nothing here was built from its branch. Dependabot closed it after the merge (see [Merge and release (PapaParse)](#merge-and-release-papaparse)).
- **Scope of the tests.** The inputs are synthetic. The unit suites run under Node with jsdom, and the E2E test runs in Chromium only. No file was sent to Production and no Production import was run.
- **Measurements in time.** Every audit count and alert state above is a reading at the time given. A newly published advisory can reopen either graph without any change to this repository.

## Superseded Dependabot pull requests (closed 2026-12-26)

Dependabot opened PRs #351 to #354 on 2026-10-24. The remediation work recorded above replaced each of them, and `main` came to hold the version each proposed, or a newer one. None of the four was merged. They stayed open until 2026-12-26, when all four were closed by hand from the repository owner's account, between 11:50:12 and 11:50:21 UTC. `main` was `34195dd5` before and after.

| PR | Proposed | On `main` | Dependabot after the close |
|---|---|---|---|
| #351 | `source-map-js` 1.2.1 to 1.2.4 | 1.2.4, since `802d96b8` ([CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set)) | No comment; its branch `dependabot/npm_and_yarn/source-map-js-1.2.2` stayed |
| #352 | `zod` 3.25.76 to 4.6.6 | 4.6.7, since `cec11199` ([Zod 4 migration](#zod-4-migration)) | Commented, and deleted its branch |
| #353 | `vite` 7.3.6 to 7.3.7 | 7.3.8, since `626f794f` ([Vite development-server RCE](#vite-development-server-rce--remediated)) | Commented, and deleted its branch |
| #354 | `@vitest/mocker` and `vitest` 4.1.11 to 4.1.12 | 4.1.12, since `94ef1b2c` ([test and lint toolchain patch set](#test-and-lint-toolchain-patch-set)) | No comment; its branch `dependabot/npm_and_yarn/multi-456d42d8d4` stayed |

- **Dependabot's answers.** On #352 and #353, whose versions are older than `main`'s, it commented "OK, I won't notify you again about this release, but will get in touch when a new version is available." and deleted its branch, within ten seconds of the close. The comment concerns that one release. It did not answer on #351 or #354, whose versions equal `main`'s. Why it treats the two cases differently is not established.
- **State afterwards.** Read at 13:00 UTC that day: no open pull request, no open Dependabot alert, and the two branches named above still present. Both were deleted at 17:53 UTC that day, when `PAPERLUME-COMPREHENSIVE-CLEANUP-001` deleted every branch on GitHub except `main`, 77 in all.

## Open findings (2026-11-23)

Measured with the Vite 7.3.8 lockfile. "Upstream-only" means the advisory is published in the package's own repository but, on 2026-11-23, not in GitHub's Advisory Database. Neither Dependabot nor `npm audit` reports those.

| Package | Installed | Dependabot alerts | Advisories | Where it runs |
|---|---|---|---|---|
| `brace-expansion` | 1.1.18 · nested 2.1.4 (two copies) | 1, 3, 5, 6 | GHSA-6j4f-fj2g-mc7p and GHSA-qhr7-859c-m2p7 (high); GHSA-q2hr-2g5m-vwhr (moderate); upstream-only GHSA-6jwq-xf8q-xcwh (high), fixed in 1.1.22 / 2.1.8. 1.1.22 / 2.1.8 in the [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set) | lint and build tooling, through `minimatch` |
| `source-map-js` | 1.2.1 | 8 | GHSA-68fv-2mgg-jv7q (high). 1.2.4 in the CSS and build-toolchain patch set | PostCSS, at build time |
| `@vitest/mocker` | 4.1.11 | 14, 15 | GHSA-xp26-3454-mjgp and GHSA-qxg6-89mg-rqv8 (moderate). 4.1.12 in the [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) | Vitest; no browser mode, UI or API server is configured |
| `zod` | 3.25.76 | 16 | GHSA-mrhx-c7xc-m3w5 (high); no 3.x fix, patched in 4.6.6. 4.6.7 in the [Zod 4 migration](#zod-4-migration) | **web bundle**: auth form validation and saved filter presets |
| `postcss-selector-parser` | 6.1.4 · nested 6.0.10 | 17 | GHSA-rj75-hqrm-r3gf (moderate); upstream-only GHSA-67xj-gfww-g738 (moderate), fixed in 6.1.6. 6.1.6, with 6.0.10 removed, in the CSS and build-toolchain patch set | Tailwind, at build time. 6.0.10 is pinned by `@tailwindcss/typography`, which no config or source file uses |
| `glob` | 10.5.0 | 18 | GHSA-3g3m-2fjr-6pw4 (moderate). Removed with `sucrase` 3.35.1 in the CSS and build-toolchain patch set | installed under `sucrase`; only `sucrase`'s CLI loads it |
| `minimatch` | 9.0.9 (two copies) | 20 | GHSA-g3hv-75wg-m249 (moderate). `npm audit` reports it, and Dependabot opened alert 20 for it when the Vite lockfile reached `main` (see [Current audit state](#current-audit-state)). Also upstream-only GHSA-c859-jr93-m5j4 (moderate). The CSS and build-toolchain patch set removes the `glob` copy; the `typescript-estree` copy remains (see [What this leaves open](#what-this-leaves-open)). 11.0.9 in the [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) | lint and build tooling |
| `react-router` | 7.18.2 | — | upstream-only GHSA-x8j4-g9rr-8j87, GHSA-qhgm-jj2j-75wj and GHSA-2rq8-3rm6-2w8f (high); GHSA-7m2v-44vx-v55w, GHSA-8wpx-2pj4-ggvx and GHSA-mjj8-rxh9-q8f5 (moderate); all six fixed by 7.18.5. 7.18.6 on `main` since `ae201aff` ([React Router patch set](#react-router-patch-set--7186)) | **web bundle**. Only GHSA-x8j4 (CPU use in route matching) applies to the declarative SPA; the others need data, framework or RSC modes |
| `set-cookie-parser` | 2.7.2 | — | upstream-only GHSA-mxfr-qhmh-pcx4 (high), fixed in 2.7.3. 2.7.3 on `main` since `ae201aff` | a `react-router` dependency; not in any shipped bundle |
| `ws` | 8.21.3 | — | upstream-only GHSA-37g9-w4hg-h9qr (high), fixed in 8.23.0. 8.23.0 on `main` since `ae201aff` | Node only, and in practice only jsdom's `WebSocket` in Vitest. `@supabase/realtime-js` 2.93.3 declares it but never imports it |

The React Router patch set merged as `ae201aff`, so the last three rows are resolved on `main`. The [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set) merged as `802d96b8`, so the `brace-expansion`, `source-map-js`, `postcss-selector-parser` and `glob` rows are resolved on `main` too. The [test and lint toolchain patch set](#test-and-lint-toolchain-patch-set) merged as `94ef1b2c`, so the `@vitest/mocker` and `minimatch` rows are resolved on `main` as well. The [Zod 4 migration](#zod-4-migration) merged as `cec11199` on 2026-11-24, so the `zod` row is resolved on `main` as well, and no row in this table is open there.

**Planned order.** Each step is its own bounded PR, re-measured before it starts:
1. the React Router patch set (merged 2026-11-23 as `ae201aff`; see [React Router patch set](#react-router-patch-set--7186));
2. the CSS and build toolchain: `brace-expansion`, `source-map-js`, `postcss-selector-parser`, `sucrase`, and removing the unused `@tailwindcss/typography` (merged 2026-11-23 as `802d96b8`; see [CSS and build-toolchain patch set](#css-and-build-toolchain-patch-set));
3. the test and lint toolchain: `vitest` and `typescript-eslint`, which carries the last `minimatch` copy (merged 2026-11-23 as `94ef1b2c`; see [Test and lint toolchain patch set](#test-and-lint-toolchain-patch-set));
4. a separate Zod 4 migration, which needs application changes (merged 2026-11-24 as `cec11199`; see [Zod 4 migration](#zod-4-migration)).

The 18 open CodeQL alerts are outside this document's counts; see [Purpose and authority](#purpose-and-authority) and the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23).

## CodeQL triage outcome (2026-11-23)

`PAPERLUME-SECURITY-CODEQL-TRIAGE-001` was a read-only triage of every open CodeQL alert on `main` `94ef1b2c`, with the verdict `PAPERLUME_SECURITY_CODEQL_TRIAGE_READY`. It changed nothing. No alert was dismissed or fixed during the triage, and all 18 remain open. CodeQL numbers its alerts separately from Dependabot.

- **Result.** All 18 alerts are in JavaScript and TypeScript, and all are P3:
  - 9 are genuine code-quality defects: CodeQL alerts 1–8 and 16;
  - 9 are false positives for the claim their rule makes: CodeQL alerts 9–15, 17 and 18. Next to alerts 9–15 sits a real BibTeX brace-escaping bug.
- **No exploitable path was demonstrated among the 18 alerts.** The flagged code's output reaches no HTML interpreter: the app renders it as React text, and the extension uses `textContent`. That is a finding about these 18 alerts, not a statement that the application has no exploitable vulnerability.
- **Coverage limits.**
  - GitHub's default setup runs the `default` query suite, not `security-extended`, with the `remote` threat model and no build.
  - All 18 results come from single-file pattern queries. No data-flow query reported anything.
  - The Edge Functions import from `esm.sh`, which CodeQL cannot resolve, so the absence of data-flow results there is weak evidence.
  - The deployed Edge Function bundle was not compared with `main`, and no CodeQL CLI was run locally.
- **Proposed follow-up repair groups.** Each would be its own bounded PR. Q1, Q2 and Q4 have been done, and so have the part of Q3 that Q2 depended on and Q3's first four parts:
  - **Q1**, BibTeX import and export (CodeQL alerts 7 and 9–15). Its fix merged on 2026-11-24 as `ded56c63`, and CodeQL's analysis of that commit closed all eight alerts; see [BibTeX codec and record integrity](#bibtex-codec-and-record-integrity-codeql-q1);
  - **Q2**, Edge metadata extraction (alerts 2–5 and 8). A fix was proposed in PR #377 on 2026-11-27 and merged on 2026-11-28 as `d5074ee9`, and CodeQL's analysis of that commit closed the five alerts. Because the fix is Edge Function code, it reached Production only with a separate deploy that evening, as `fetch-paper-metadata` version 27. The alerts closed with the analysis of the source, not with the deploy; see [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2);
  - **Q3**, client HTML-entity decoding, plus an app-wide guard against HTML sinks (alert 6). The decoder that alert 6 points at was corrected in the same PR, because the Q2 fix depends on it; see [Independent review: the Edge-to-client boundary](#independent-review-the-edge-to-client-boundary-001a). The same analysis closed alert 6, and Production has served the corrected decoder since 2026-11-28. That completes alert 6's decoder correction within its narrow scope, not Q3. After Q2, the rest of Q3 was the second decoding of the keywords and collective names the Edge already decoded, the list view's own decoder, read-time decoding of stored author names, the CSV parser's splitting of list columns before decoding, and the guard against HTML sinks. A read-only audit of that remainder (001A, 2026-11-29) also found three defects in how Edit Paper saves; their fix merged on 2026-11-30 as PR #380 (`175995b0`), see [Edit Paper write integrity](#edit-paper-write-integrity-codeql-q3-part-1). PR #381 (`74c7a168`, 2026-12-01) then removed the second decoding of keywords and collective names for new imports, see [Acquisition decode-once](#acquisition-decode-once-and-pre-enrichment-keywords-codeql-q3-part-2). Part 3, PR #398, merged on 2026-12-14 as `b4ef9faa` and live in Production, stopped grouping, identity suggestions and search from reading author names a second time, and removed the list view's own decoder, see [Author representation](#author-representation-codeql-q3-part-3). Part 4, PR #400, merged on 2026-12-16 as `573efff0` and live in Production, removed an unused component that held the only raw-markup rendering in production source, and added the guard against HTML sinks, see [HTML-sink protection](#html-sink-protection-codeql-q3-part-4). What remains of Q3, including the CSV parser's splitting of list columns, is listed under [What remains after part 2 (Q3)](#what-remains-after-part-2-q3);
  - **Q4**, test-oracle hygiene (alerts 1, 16, 17 and 18). Corrections to the three test files merged on 2026-12-26 as PR #413 (`b201fc62`), and CodeQL's analysis of that commit closed the four alerts; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).
- **Separate finding: CSV formula injection.** `escapeCSV` in `src/lib/exportUtils.ts` quoted cells but did not neutralize a leading `=`, `+`, `-` or `@`. CodeQL does not report it, and that is not a reason to dismiss it. A dedicated audit has since classified it as Class B, P2; see [CSV formula injection](#csv-formula-injection-cwe-1236).

## CSV formula injection (CWE-1236)

**Status: remediated** (`PAPERLUME-SECURITY-CSV-EXPORT-HARDENING-001`). The read-only audit `PAPERLUME-SECURITY-CSV-FORMULA-INJECTION-AUDIT-001` classified the finding on 2026-11-24, with the verdict `PAPERLUME_SECURITY_CSV_FORMULA_INJECTION_AUDIT_READY`. PR #373, which changes the CSV serializer, was opened as a draft that day and merged at 09:40:45 UTC as `a110b4ce`. The merge's tree is the reviewed head's tree (`da7bcfdb`). Production `dpl_EoZNtanyGR9NNThTU6w1tYFZcJvG`, built from that commit, was READY at 09:41:10 UTC. This is a first-party finding, not a dependency one.

| Field | Value |
|---|---|
| Weakness | CWE-1236, improper neutralization of formula elements in a CSV file |
| Classification | **Class B**: a confirmed weakness whose exploitation by a third party is conditional. **P2** |
| Where | `escapeCSV` and `exportToCSV` in `src/lib/exportUtils.ts`, reached from the library's "Export as CSV" |
| Tested environment | Microsoft Excel 16.115 for Mac on macOS 27.2.1, locale en_IL, with the file opened as a double-click would open it |

### What the audit found

- **Formula evaluation is confirmed** in the tested Excel. A cell starting with `=`, `+`, `-` or `@` was evaluated in 11 of the 14 columns: Title, Authors, Journal, DOI, Study Types, Keywords, MeSH Terms, Substances, Tags, Projects and Abstract. Year, PMID and URL are held to their existing validation. Authors and Keywords evaluated when the joined list itself formed a formula.
- **Only harmless arithmetic was tested**, such as `=1+1`. No external request, DDE, macro or data exfiltration was attempted, and no harm beyond evaluation was demonstrated.
- **A record-boundary defect is confirmed.** A bare CR was written unquoted. Excel and Python's `csv` module both end the row there, so the text after it becomes a row of its own, whose first cell can be a formula. This app's own importer does not split there.
- **Exploitation by a third party is conditional.** A value would have to reach another user's library through a file that user imports, such as a shared reference file or a journal's citation download, or through a metadata record its publisher controls. The user would then have to export to CSV and open the file in a spreadsheet. The importers, the database (checked from source) and the export all kept such values unchanged. The importer's trim and HTML-entity decoding can even turn ` =1+1` or `&#61;1+1` into `=1+1`.
- **Saving in Excel destroyed the formula text.** After Excel saved the file as CSV, the cell held the computed value instead of the original text.

### The fix

- **It changes only the serialization boundary.** Stored metadata, the importers, the database and the UI are unchanged, and no dependency changed.
- A cell whose first character, after any leading whitespace or control characters, is `=`, `+`, `-` or `@`, or the full-width form of one (U+FF1D, U+FF0B, U+FF0D, U+FF20), is written as a quoted field with one added leading TAB: `=1+1` becomes `"<TAB>=1+1"`. This is the form OWASP suggests.
- A field containing a comma, a quote, `;`, CR or LF is quoted. Quoting the bare CR repairs the record-boundary defect. Quoting `;` keeps a field whole where `;` separates cells, but the file still uses commas, so this does not add support for `;`-separator locales.
- Year is written as its digits when it is a safe integer, as before. Any other runtime value in that column is serialized as text by the same rule as other text, so it cannot reach the file as a formula.
- The header, the comma delimiter, LF line endings and the encoding (UTF-8 without a byte order mark) are unchanged.

### Trade-offs

- **A program reading the file sees the TAB.** Only formula-leading cells gain one, and no character is removed. A consumer that strips leading whitespace undoes the protection for whatever it writes next.
- **Re-import is unchanged.** This app's CSV importer already trims every value, so a re-imported export gives the same papers as before. Over three export–import cycles, `parseCSV` and normalization gave results identical to the old export's for the audit's 36 titles, a sweep of every column and fully populated records. No TAB builds up, and leading apostrophes are kept.
- **Numeric text in a text column stays text.** A Title such as `-0.42` is now a text cell in Excel rather than a number, which matches what is stored.

### Verified, and not verified

- **Verified** in Excel 16.115 for Mac, with the file opened in the background. No cell of the patched export evaluated as a formula, each paper stayed one row, and every cell matched the file apart from Excel's own handling of numbers and of the encoding. The protection held after an Excel save as CSV and reopen. The old export evaluated 18 cells across the same three files.
- **Not verified:** Windows Excel, LibreOffice Calc, Apple Numbers, Google Sheets, Power Query, Excel's text import wizard, and other locales, including those that separate cells with `;`. The TAB prefix is not a universal guarantee, and OWASP's guidance is that no single approach is safe for every consumer.
- **Leading C1 controls.** A value that starts with a C1 control character (U+0080–U+009F) followed by a trigger is not neutralized. In the tested Excel it stayed text, and this app's own trim does not remove C1 controls, so re-import does not promote it to a formula. Another spreadsheet that strips them was not tested.
- **The deployed export was not exercised.** No signed-in Production export or import was run, because none was authorized. That the fix is deployed rests on the deployment record: Production `dpl_EoZNtany…` was built from `a110b4ce`, whose tree is the tested head's.
- **Re-evaluate** when the CSV columns or serializer change, when another tabular export such as XLSX is added, or when a spreadsheet that users rely on is shown to evaluate the neutralized form.

### Residual findings

Each is separate work. Only the BibTeX and RIS items have been done:

- **No byte order mark.** Excel for Mac decodes a UTF-8 CSV without one as MacRoman, so `°C` shows as `¬∞C`. Adding one is deferred, because it changes the file for scripts that do not strip it.
- **RIS record boundaries.** RIS export writes each field after its tag without handling an embedded newline. An abstract containing a newline followed by RIS tag lines therefore ends the record early: one paper exported came back as two on re-import. Its fix merged on 2026-11-27 as `4c454769`; see [RIS record integrity](#ris-record-integrity).
- **BibTeX.** The codec findings, including DOI and URL fields written without escaping, are repair group Q1 of the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). Its fix merged on 2026-11-24 as `ded56c63`; see [BibTeX codec and record integrity](#bibtex-codec-and-record-integrity-codeql-q1).
- **CodeQL.** The CSV change moved no alert: 18 were open on `main` `a110b4ce`, as before it.
- **Bundled dependency copies:** see [Vite's bundled `postcss-selector-parser`](#residual-vites-bundled-postcss-selector-parser) and [Vite's bundled `ws`](#residual-vites-bundled-ws).
- **Saved filter presets.** Whether any stored preset exceeds the 1,000-entry bound is still unmeasured; see the "What remains" list of the [Zod 4 migration](#zod-4-migration).

## BibTeX codec and record integrity (CodeQL Q1)

**Status: remediated.** `PAPERLUME-CODEQL-BIBTEX-CODEC-001` implements repair group Q1 of the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23), on base `main` `a110b4ce`. An independent review then found that its first version changed DOIs and URLs written by other tools. The revision, `PAPERLUME-CODEQL-BIBTEX-CODEC-001A`, corrected that in the same Draft; see [DOI and URL fields](#doi-and-url-fields). A further revision, `PAPERLUME-CODEQL-BIBTEX-CODEC-001B`, added [the export notice](#the-export-notice) and a [browser qualification](#browser-qualification), and left the exported bytes unchanged. PR #374 merged at 22:43:26 UTC on 2026-11-24 as `ded56c63`, whose tree is the reviewed head's (`f1a90ba4`). Production `dpl_Np9zQiCAVqqA2w4nttr2b3vFezJ5`, built from that commit, was READY at 22:43:49 UTC. This is a first-party finding, and no dependency changes.

| CodeQL alerts | Rule | Location on `a110b4ce` | Triage classification |
|---|---|---|---|
| 9–15 | `js/incomplete-sanitization`: "This does not escape backslash characters in the input." | `src/lib/exportUtils.ts` lines 208–216, one alert per `.replace` in `escapeBibTeX` | False positive for the rule's claim, because the chain's first step does escape the backslash. A real escaping bug sits next to them |
| 7 | `js/double-escaping`: "This replacement may produce '\\' characters that are double-unescaped here." | `src/lib/importParsers.ts` line 87, in `decodeLatex` | Genuine defect |

CodeQL assigns its "high" security severity per rule. The triage rated the group P3. Imported text reaches no HTML interpreter, and no exploitable path was demonstrated. The defects below concern the integrity of the exported file and of the imported data. They do not add up to eight separate exploits.

### What was wrong

Reproduced on `a110b4ce` with the real exporter and importer, exporting two papers:

- **The encoder re-escaped its own output.** This is the bug next to alerts 9–15. `escapeBibTeX` was a chain of replacements, and its `{` and `}` steps also escaped the braces of its own `\textbackslash{}` token. `C:\data` was therefore written `C:\textbackslash\{\}data`, which LaTeX prints as `C:\{}data`. The importer compensated, so the app's own round trip hid the bug.
- **One brace could break the file.** A literal brace was written `\{` or `\}`, but BibTeX counts every brace: the field scanner in `bibtex.web` has no backslash case. So:
  - a title `a } b` came back with every other field of its record lost;
  - a title `a { b` lost both records;
  - a title containing `x}}, author = {Injected Person}` came back with that text as an author;
  - an abstract containing `}` was cut there, and the keywords and study type after it were lost.

  A DOI or a link with an unpaired brace, such as `10.1000/x}` or `https://example.com/search?q=}`, was written raw with the same effects. The WHATWG URL serializer keeps `{` and `}` raw in a query or a fragment.
- **The year and citation key.** A year that is not a number at runtime went raw into both. The value `2020}, title = {Injected Title` broke the entry, and nothing was read back.
- **The decoder read its own output again (alert 7).** `decodeLatex` was a sequence of replacements, so text one step had produced was decoded again. A literal `\textasciitilde{}` came back as `~`, and `\textasciicircum{}` as `^`.
- **An accent could take a group's brace.** `{Caf\'e} Society` came back as `{Café Society`.
- **Outer-brace stripping** removed a leading and a trailing brace even when they belonged to different groups: `{A} and {B}` became `A} and {B`.

### The fix

A shared module, `src/lib/bibtexCodec.ts`, holds both directions, so the tokens the exporter writes are the tokens the importer reads. The tokenizer and field parser are unchanged. They count every brace, as `bibtex.web` does, and that is correct. The defect was an encoder that treated `\}` as if it were not a brace.

- **Text fields** (title, author, journal, abstract, keywords and note) are encoded in one pass. A single `replace` takes one character class and a callback, so every match is a character of the stored value, and no token is matched again.
  - `\` → `\textbackslash{}`, where the old chain wrote `\textbackslash\{\}`. The other tokens are as before: `&` → `\&` (likewise `%`, `$`, `#` and `_`), `~` → `\textasciitilde{}` and `^` → `\textasciicircum{}`.
  - A brace whose partner is in the same value is still written `\{` or `\}`, so balanced braces such as `{HIV}` come out byte for byte as before. A brace with no partner is written `\textbraceleft{}` or `\textbraceright{}`. These are LaTeX text symbols, available by default since the February 2020 release, and biber's recode table maps them to `{` and `}`. Zotero's BibTeX exporter draws the same line between paired and unpaired braces, using `\vphantom` for the unpaired ones.
  - Authors and keywords are encoded one element at a time, so a brace pair never spans two names. BibTeX splits a name list only at an " and " outside braces.
- **`doi` and `url` stay raw, in both directions.** biblatex reads `doi` as a verbatim field and `url` as a URI field (manual 3.22a, §2.2.1 and §2.2.2). The characters in those fields are the identifier for every tool that reads them, so nothing is escaped or decoded there.
  - The importer reads them as `main` does: brace pairs that enclose the whole value are removed, the value is trimmed, and nothing is decoded. Text such as `\textbraceleft{}` in another tool's DOI is part of the DOI.
  - The exporter writes every DOI and URL raw whose braces balance and that is not wrapped in one pair. These come out byte for byte as before, including `10.1000/456#789`, `https://doi.org/10.1000/456%23789` and a DOI that contains `\textbraceleft{}`. Nothing is percent-encoded or LaTeX-escaped.
  - A value that cannot be written raw goes to a PaperLume field instead, and the standard field is left out. See [DOI and URL fields](#doi-and-url-fields).
- **Decoding** scans the original input left to right and decodes each recognized token once. Each character is either part of one token or copied once, so a decoded `\` cannot combine with the text after it.
  - The accent table and its supported forms are unchanged: `{\'e}`, `{\'{e}}`, `\'e` and `\'{e}` for every accent and letter in the table, `\c{c}`, `\v{s}`, and `\ss`, `\aa`, `\ae`, `\AE`, `\o` and `\O`.
  - An accent's letter braces must now come as a pair, so an accent no longer takes an enclosing group's brace.
  - The legacy `\textbackslash\{\}` is still read as one backslash.
- **Outer braces** are stripped only when the opening brace's partner is the last character. Braces are paired as TeX reads them, so `\{` and `\}` never close the group.
- **Year and citation key.** A number, the column's type, is written as before. Any other runtime value is encoded as text in the `year` field, and the citation key uses the existing `nd`.

| Field | Kind | Written as |
|---|---|---|
| Entry type and field names | Structure | Constants, unchanged |
| Citation key | Structure | Unchanged for a numeric year. Any other year gives `nd` |
| `title` | Text | Text encoding inside `{{…}}` |
| `author` | List of text | Each name text-encoded, joined with " and " |
| `year` | Number | Digits. Any other runtime value is text-encoded |
| `journal`, `abstract` | Text | Text encoding |
| `keywords` | List of text | Each keyword text-encoded, joined with ", " |
| `note` | Text | `Study type: ` followed by the text encoding |
| `doi` | Identifier | Raw. Left out when the DOI cannot be written raw |
| `paperlume-doi-v1` | Identifier | Only for a DOI that cannot be written raw, in the version 1 encoding |
| `pmid` | Identifier | Only a valid PMID, as digits, unchanged |
| `url` | URL | Raw, chosen by `exportUrlFor` with unchanged precedence. Left out when the URL cannot be written raw |
| `paperlume-url-v1` | URL | Only for a URL that cannot be written raw, in the version 1 encoding |

PMID authority on import is unchanged. It comes from an explicit `pmid` field first, then from a structurally recognized PubMed record URL in `url`, then from one in `note`.

### DOI and URL fields

**What the review found.** The first version of this fix (Draft commit `58be86c1`) decoded the three tokens `\textbackslash{}`, `\textbraceleft{}` and `\textbraceright{}` in every `doi` and `url` field, whoever wrote the file. A DOI or URL from another tool that contains that text was therefore imported as a different identifier. These results come from the real parsers on synthetic fixtures. None of the DOIs is registered.

| Field as another tool wrote it | `main` `a110b4ce` reads | Draft `0fd89d8c` read | Now reads |
|---|---|---|---|
| `doi = {10.1000/a\textbraceleft{}b}` | `10.1000/a\textbraceleft{}b` | `10.1000/a{b` | `10.1000/a\textbraceleft{}b` |
| `doi = {10.1000/a\textbraceright{}b}` | `10.1000/a\textbraceright{}b` | `10.1000/a}b` | `10.1000/a\textbraceright{}b` |
| `doi = {10.1000/a\textbackslash{}b}` | `10.1000/a\textbackslash{}b` | `10.1000/a\b` | `10.1000/a\textbackslash{}b` |
| `url = {https://example.org/a?q=\textbraceleft{}}` | link `https://example.org/a?q=\textbraceleft{}` | link `https://example.org/a?q={` | link `https://example.org/a?q=\textbraceleft{}` |

The importer could not tell such a field from one the exporter had encoded, because both looked the same. The Draft also wrote an unbalanced DOI such as `10.1000/x}` as `doi = {10.1000/x\textbraceright{}}`. That file is valid BibTeX, and the Draft read the DOI back. Any tool that reads `doi` verbatim, including `main`'s importer, reads `10.1000/x\textbraceright{}` instead, which is a different DOI.

Such text cannot be ruled out as part of a DOI. The DOI Handbook (September 2025, "Syntax of the DOI name", p. 37) lets a DOI name use any Unicode graphic character, punctuation included. A registration agency may choose a narrower set ("Avoiding and resolving ambiguities", pp. 40–41), but the standard does not require one.

**Options compared** for a value that cannot be written raw:

| Option | Standard field | Other tools | PaperLume round trip | Decision |
|---|---|---|---|---|
| A. Encode the standard field and add a marker saying so | Holds the encoded text | Read a different DOI or URL | Exact | Rejected: the standard field still misleads every other reader |
| B. Move the value to a PaperLume field | Left out | See no DOI or URL for that record | Exact | **Chosen** |
| C. Percent-encode the braces of a URL | Holds changed bytes | Usually get a working link | The stored link changes | Rejected, see below |
| D. Leave the value out and tell the user | Left out | See no DOI or URL | Lost | Rejected: it needs a product decision and a UI change |

Option C would apply only to URLs, and only to some of them. The exporter's link has already been through the WHATWG URL serializer, which percent-encodes braces in a path and in user information. A raw brace can remain only in a query, a fragment or a host, where the WHATWG URL Standard keeps it raw. RFC 3986 allows `{` and `}` in a URI only percent-encoded (§2.1–2.3), but it treats a percent-encoded octet as equivalent only for unreserved characters (§6.2.2.2). Encoding a brace in a query therefore changes the bytes a server receives, and encoding one in a fragment changes what a page script reads. Neither is provably the same destination, and the importer would then store the changed link.

**The contract.**

- **Standard fields.** `doi` and `url` are written raw and read raw, never decoded. A value is written there when its braces balance, every brace counting, and no single pair encloses all of it after trimming. Then the importer reads back exactly the trimmed value.
- **PaperLume fields.** Any other value is written to `paperlume-doi-v1` or `paperlume-url-v1`, in the place the standard field would take, and the standard field is not written. In the value, `\`, `{` and `}` are written as `\textbackslash{}`, `\textbraceleft{}` and `\textbraceright{}`, and nothing else changes.
- **Grammar, version 1.** Enclosing brace pairs are removed and the value is trimmed, as for the standard field. What remains must be a sequence of characters other than `\`, `{` and `}`, and those three tokens. Anything else makes the field malformed, including another LaTeX command, a lone backslash, a raw brace or a token without its `{}`. A malformed field is ignored as a whole, never read in part. Each token is decoded once.
- **Names.** Only these two exact names are read. BibTeX compares field names without regard to case, and `bibtex.web` allows hyphens and digits in them. A field with another version or another name is ignored.
- **Precedence.** A standard field with a value always wins. The PaperLume field is read only when the standard field is missing or empty, so it can never replace a DOI or URL that another tool reads.
- **No trust.** The field name is not provenance or authentication, since any file can contain it. A value read from a PaperLume field goes through the same checks as the standard field's:
  - a URL gives a PMID only through structural PubMed recognition;
  - an explicit `pmid` field still outranks it;
  - it is stored as a link only if it is an http(s) URL.

  A malformed field gives no DOI, no link and no PMID.
- **Bounded.** Decoding is one linear pass. A 1 MB field of tokens decodes in about 23 ms, and a malformed one of the same size is rejected in about the same time.

**Which values move.** Only a stored DOI or link whose braces do not balance, or that one pair encloses completely, goes to a PaperLume field. The DOI resolver URL is percent-encoded, so it is always written raw. A PubMed link contains only digits. A journal link can keep a raw brace only in its query, fragment or host. In the 3,000-record synthetic corpus below, 467 of the 5,754 DOIs and links moved, because the corpus deliberately includes such values. Production data was not examined.

**Brace pairs in verbatim fields.** A backslash is an ordinary character in `doi` and `url`, so enclosing pairs are found the way BibTeX pairs braces, with every brace counting. The first version paired them the TeX way there as well. That changed 5,572 of 100,007 random brace-balanced values relative to `main`: for example, `{10.1000/x\}` kept its braces instead of becoming `10.1000/x\`. In these fields the only remaining difference from `main` is the approved one: separate groups such as `{a}{b}` are no longer taken for one enclosing pair. Text fields keep the TeX pairing.

**Other tools.** Standard BibTeX styles ignore a field they do not declare. `bibtex.web` stores only the fields a style declares, and btxdoc says BibTeX ignores any field that is not required or optional. biber's manual states that in tool mode, fields outside the data model are neither read nor output. So a tool that drops unknown fields shows no DOI or URL for a record whose value moved. A tool that keeps them shows the PaperLume field with its tokens. If a tool drops the field and the file comes back, PaperLume reads no DOI for that record. A DOI resolver link in `url`, which is always written raw, survives. biblatex URI-escapes a `url` field that has no `%` when it prints it; that happens in biblatex, and the field itself still carries the stored link.

**Older and Draft-only files.** Older Paperlume exports wrote `doi` and `url` raw, and they are read as before. The first version's encoded standard fields were never released, so they are not supported: such a field is now read as its literal text. No unconditional decoding remains in these fields.

### The export notice

Revision `PAPERLUME-CODEQL-BIBTEX-CODEC-001B` tells the user when a BibTeX export moves a DOI or URL to a PaperLume field. Before it, such an export finished without saying so, and another reference manager could show no DOI or link for those papers.

- **What the exporter reports.** `exportToBibTeX` returns a `BibTeXExportSummary` with four counts:
  - the papers in the file;
  - the papers with a DOI or URL in a PaperLume field, each counted once;
  - the `paperlume-doi-v1` fields written;
  - the `paperlume-url-v1` fields written.

  Each count comes from the field name `writeIdentifierField` chose for a line in the file. A stored journal link that `exportUrlFor` passed over for a PubMed or DOI link is not in the file, so it is not counted. No separate check exists that could disagree with the download. The summary is returned only after the download has been handed to the browser.
- **When it appears.** Only for a BibTeX export in which at least one paper has a PaperLume field. It replaces "Export started", so the export still shows one notification. Every other BibTeX export, and every CSV and RIS export, shows "Export started" and "Downloading N papers as FORMAT." exactly as before. A failed download shows only "Export failed".
- **What it says.** The title is "BibTeX exported with compatibility notice". For one paper, the text reads:

  > 1 paper has a DOI or URL preserved in a PaperLume-specific field. Other reference managers may not recognize it. PaperLume can recover it when the file is reimported.

  For more papers it gives the count, in the plural. It does not say that the download failed, that data was lost, that every reference manager rejects the field, or that any other tool was tested.
- **How long it stays.** A notification's lifetime depends only on its variant (`TOAST_DURATION_MS`). The default is 5 s. `destructive` gets 8 s, and the policy reserves it for errors and warnings a user needs to read in full.
  - The notice is about 30 words, so it uses the 8 s tier, as "File import complete with warnings" does for a finished import with a caveat.
  - That tier is styled as an error, with the destructive colours and Sonner's error icon. Only the title says the export succeeded.
  - A neutral tier with a longer lifetime would need a change to the global toast policy, which this work does not make.
- **Accessibility.** The notice appears in the app's one notification region, which is `aria-live="polite"`, and has the labelled "Close toast" button. Its timer pauses while it is hovered and while the tab is hidden. Sonner's keyboard shortcut, Alt+T, pauses it too; see [Browser qualification](#browser-qualification) for what Escape does afterwards.

### Compatibility

- **Ordinary records are unchanged.** A record whose text values have no backslash and no unpaired brace, and whose DOI and URL can be written raw, is written byte for byte as before. A test pins one such record to the old exporter's output. In the synthetic corpus, all 5,287 `doi` and `url` lines the exporter writes are byte-identical to `main`'s, and 467 other values moved to a PaperLume field.
- **DOI and URL fields from other tools** are read as `main` reads them. Over 114,650 random `doi` fields and 114,650 random `url` fields parsed by the real importers, the only difference was 2,967 `doi` values made of separate groups, the approved change above. The first version differed from `main` on 71,174 and 68,099 of them.
- **Text fields from other tools.** Over 200,000 random inputs, the new decoder differed from the old on 91, all in three intended classes:
  - an accent no longer takes a following brace;
  - an accent with an unclosed brace, such as `\'{e`, is no longer decoded;
  - decoded text is not read again, so `\o{\'x}` gives `øx`, not `\ox`.

  Separately, neighbouring groups such as `{A} and {B}` are no longer stripped.
- **Older Paperlume exports.** An older export whose braces balance is read exactly. That held for 132,753 such values from the same random corpus, encoded the old way, and for the literal `\textasciitilde{}` that the old importer read as `~`.
- **Older exports with an unpaired brace** were never valid BibTeX. They are read as before, by BibTeX's rules, and the lost fields are not reconstructed. Treating `\}` as an escaped brace to recover them would misread valid files in which `\}` closes a field, such as one whose value ends in a backslash.
- **An inherent ambiguity.** To LaTeX, `\textbackslash\{\}` in another tool's file means a backslash followed by two braces. It is still read as a single backslash, because every older Paperlume export uses it for one.
- **Stored data is not repaired.** No migration or data change is part of this work.

### Evidence

- **Tests.** Three new files hold 240 tests. Revision 001A added 52 of them, and revision 001B added 21, described below.
  - `src/lib/__tests__/bibtexCodec.test.ts` (155) checks the codec against expectations written from LaTeX's and BibTeX's rules, including every accent in the table in all four forms, and against an independent transcription of BibTeX's brace rule. For DOIs and URLs it checks:
    - raw values, including token-like text, and third-party values that must not be decoded;
    - values that move to a PaperLume field, each with its payload written out by hand;
    - the field choice and the round trip over 3,000 random values;
    - precedence and versions, and malformed payloads.
  - `src/lib/__tests__/exportBibTeX.integrity.test.ts` (72) checks real exports with an independent reader of BibTeX entry structure, whose field names follow `bibtex.web`'s identifier rule. It covers:
    - entry counts and field names, injection fixtures, and DOI and URL recovery;
    - unmarked files from other tools with token-like DOIs and URLs;
    - conflicting and malformed PaperLume fields;
    - PaperLume URLs checked exactly as `url` is, and several exceptional identifiers before a sentinel record;
    - scientific text, repeated cycles, older exports, hand-written files in other tools' styles and malformed input.
  - The first version's tests that wrote the encoded value into `doi` or `url`, or decoded tokens there, were rewritten for the corrected contract. No other assertion changed.
  - Of the 64 integration tests revision 001A left, 29 fail on `main`. On the first version, 16 of them fail: the token-like third-party values, the encoded standard fields and the PaperLume URL checks. The codec suite's 65 DOI and URL tests need functions the first version does not have.
- **Negative controls.** 31 weakened copies of the code each fail the suites, and unmodified copies pass all 625 tests of the five BibTeX-related files.
  - 20 of the copies repeat the first version's controls in the approved areas, aimed at the revised code.
  - 11 are new, for the identifier contract. Each one:
    - restores the first version's decoding of `doi` and `url`;
    - decodes them only when the text parses as a payload;
    - ignores the PaperLume field;
    - writes the encoded value into the standard field;
    - lets a PaperLume field override a standard one;
    - writes an unbalanced value unencoded into the PaperLume field, which breaks the record and the one after it;
    - reads a malformed payload in part;
    - accepts any version;
    - trusts a PaperLume URL without the link check;
    - pairs verbatim braces the TeX way;
    - or drops the enclosing-pair check.

  The existing BibTeX suites alone catch 6 of the 31, the same 6 as before, and none of the 11 new ones.
- **Other formats.** For 3,000 synthetic records, CSV and RIS output is byte-identical to `main`'s and to the first version's: 427,066 and 770,428 bytes. This corpus adds token-like identifiers to the first round's, which gave 418,241 and 751,711 bytes.
- **Round trip.** The same 3,000 records come back from a BibTeX export exactly as they did from the first version, field for field. All 2,742 DOIs among them are exact. The 54 records skipped both times have a title of white space only.
- **The export notice (revision 001B).** 21 more tests:
  - `src/lib/__tests__/exportBibTeX.integrity.test.ts`, now 72, adds 8 for the summary. They cover an ordinary export, one moved DOI, one moved URL, a paper whose DOI and URL both moved, a mix of papers, and a stored link the file does not hold. A seeded mix of 1,000 papers checks every count against the PaperLume fields the structural reader finds in the file. One test covers one download per export and no summary for a failed one.
  - `src/hooks/__tests__/useExportPapers.test.ts`, new, 13 tests. It drives the real hook with the real `exportUtils`, so every notice follows from the file the serializer wrote. Only the queries, the toast and the browser download are stubbed. It covers the usual notice for ordinary BibTeX, CSV and RIS exports, the notice in the singular and the plural, one paper counted once, a stored link passed over, a failed download, and one download with one notice.
  - 14 weakened copies of `exportUtils.ts` and `useExportPapers.ts` each fail these tests:
    - no DOI count, or no URL count;
    - a paper counted twice;
    - a URL count taken from the stored link;
    - a second download, from the exporter or from a preflight export in the hook;
    - a failed download swallowed by the exporter or by the hook;
    - a DOI count from a separate brace check;
    - no notice, or a notice for every BibTeX export;
    - no singular;
    - the default 5 s tier;
    - a reworded usual notice.

    Unmodified copies pass all 85 tests. The 317 tests of the round-trip, codec and CSV security suites catch none of the 14.
- **BibTeX bytes unchanged by the notice.** On the 3,000-record corpus and 15 targeted records, revision 001B writes exactly the bytes `d919c1f5` writes: 985,549 B and 3,781 B, and each of the 3,015 records exported alone. The comparison fixes the clock: `generateCiteKey` falls back to a key ending in `Date.now()` once 26 suffix letters are used, which happened 48 times in this corpus. That fallback is the same on `main`, so two exports of such a library differ even without this change. The summary matches a line-by-line reading of the file. For the corpus it reports 3,000 papers, 467 affected, 436 DOI fields and 31 URL fields.
- **Build.** No dependency changed, and `package.json` and `package-lock.json` are byte-identical to the base.
  - The web build's 9 files: 7 are byte-identical, the CSS included, and `index.html` differs only in the entry chunk's name. That holds against `main` and against the first version.
  - Against `main`, the entry chunk grows by 1,770 B (+788 B with `gzip -9`), in 99 normalized token hunks. Against the first version it grows by 331 B (+248 B), in 36 hunks. Every hunk falls in the BibTeX exporter, the importer or the codec.
  - The URL origins, the inlined environment keys, and the database, RPC, Edge Function, auth and storage calls are unchanged.
  - The extension output and its packaged archive are byte-identical.
  - Revision 001B adds 796 B to the entry chunk against `d919c1f5` (+320 B with `gzip -9`), in 27 token hunks. Only the export summary and the notice changed: no other string, URL origin, environment key or call differs. Against `main` the chunk now grows by 2,566 B (+1,108 B). The rest of the web build, the extension output and its archive are byte-identical to both.
- **Not verified.** No BibTeX program, biber, pandoc or reference manager is installed here, and installing one was out of scope. The grammar facts come from reading sources, not from running tools: `bibtex.web` 0.99e, btxdoc, the biblatex 3.22a manual and its source, the biber manual, the LaTeX reference manual's list of text symbols, biber's recode table, Zotero's BibTeX translator, the DOI Handbook (September 2025), RFC 3986 and the WHATWG URL Standard. Nobody observed how another tool displays `\textbraceleft{}` and `\textbraceright{}`, or what it does with a PaperLume field. If that matters before release, the checks would be:
  - biber in tool mode with `--validate-datamodel`, to see that it reports and drops `paperlume-doi-v1`;
  - an import of the same file into Zotero and into JabRef, to see whether each keeps the field.

### Browser qualification

No CI lane imports or exports BibTeX; the default lane's `mobile-dashboard-density.spec.ts` only checks that the mobile sheet offers "Export as BibTeX". `e2e/file-import-order.spec.ts`, the only end-to-end test that imports a `.bib` file, is not in `DEFAULT_SPECS` in `scripts/e2e-local.mjs`, and neither CI job passes it. The [PFA-C03 plan](pfa-c03-staging-and-security-test-plan.md) put it in "Wave 2" as a mutating, count-sensitive spec that needs an isolated lane, and that wave was never added. It is one of six spec files that no lane runs; the others are `attachments`, `filter-presets`, `mutations`, `notes` and `search-attribution`. The first report of this work said it had passed in CI, which was wrong. This change does not alter the workflows or the default spec list.

For revision 001B, the workflow was qualified once, locally, through the repository's own lifecycle:

```
npm run test:e2e:local:verify-guards
npm run test:e2e:local -- e2e/bibtex-qualification.spec.ts e2e/file-import-order.spec.ts
```

- **Backend.** A disposable local Supabase stack at `http://127.0.0.1:55321`, which the lifecycle validated as loopback, carried the deterministic seed and its synthetic accounts (`e2e-primary@paperlume.test` with 125 papers).
  - `verify-guards` passed: 58 guard tests, the Production target failing closed, and the browser guard running before any credential is read.
  - Another local application held the default API port, so the run used a scratch clone of the code commit `dcad61fa`, whose own `supabase/config.toml` moved the ports to the 553xx range. No repository file changed.
- **The spec.** `bibtex-qualification.spec.ts` was written for this check and is not committed. It uses synthetic records only, stubs nothing and calls no metadata service. Every request the page made went to the loopback host, and the console logged no error.

| Scenario | What ran | Result |
|---|---|---|
| A. Ordinary import | A two-entry `.bib` file through Add Papers, file import | 2 added. The stored DOI and link were read back from the Edit dialog and the journal link, and again after a reload |
| B. Ordinary export | Export as BibTeX, with the search narrowed to those two papers | `citations.bib` with two entries, standard `doi` and `url` lines and no PaperLume field. "Export started" with "Downloading 2 papers as BIBTEX.", no notice. It closed by itself after 5.9 s |
| C. Exceptional export | An ordinary RIS import created a DOI with an unbalanced `}`, a link with an unbalanced `{` and a sentinel, then two exports | 3 added, stored as given. One paper: `paperlume-doi-v1` and no `doi` line, with the singular notice. All three: `paperlume-doi-v1`, `paperlume-url-v1` and the sentinel's standard fields, with the plural notice, which closed by itself after 8.8 s |
| D. Reimport | The three-paper file through the same file import | With the originals present: 1 added, 2 skipped, because both recovered DOIs matched the stored ones. Without them: 3 added, the DOI and the link read back as stored, and a new export's identifier fields byte-identical to the first file's |
| Cleanup | Every fixture paper deleted from its row | 125 papers again |

- **The notice in the browser.** It appeared in the notification region (`aria-live="polite"`) with its "Close toast" button, as the destructive tier (`data-type="error"`).
  - Hovering held it open for 10 s.
  - Alt+T put the focus in the toaster and also held it for 10 s.
  - Escape then moved the focus back to the page but did not restart the timer: the notice was still open 9 s later. That is how Sonner 1.7.4 handles every notification here.
  - Its close button closed it from the keyboard.
- **`file-import-order.spec.ts`** passed all 5 of its tests in the same run.
- **Four runs.** The first three failed on the new spec's own expectations, not on the application:
  1. It expected different citation keys. A stored "Last, First" author gives keys such as `Dana2024_Bibqord`; see [Limitations not changed here](#limitations-not-changed-here).
  2. It searched again right after an import. The dashboard search caches a query's matching papers for 30 s, and an import does not clear that cache, so repeating a search made in the last 30 s hid the papers just imported. That is not about BibTeX and is not changed here. The spec now reloads the page first.
  3. It expected Escape to restart the notice's timer, as described above.

  The fourth run passed all 11 tests in 2.6 minutes, and the lifecycle exited 0.
- **Teardown.** After each run the lifecycle removed the generated sign-in state, stopped the stack and deleted its volumes. No container or volume of the local project remained.

### CodeQL

The change removes the code the eight alerts point at: the replacement chain in `escapeBibTeX` and the replacement sequence in `decodeLatex`. The revision adds no code of either alert's kind: its encoding is one `replace` with a callback, and its decoder reads each token once. Only an analysis of `main` after a merge can close the alerts.

**Result after the merge.** CodeQL's analysis of `ded56c63`, created at 22:45:23 UTC on 2026-11-24, reported 10 results, down from 18. Alerts 7 and 9–15 are closed as fixed at that time, and no new alert opened. Re-read on 2026-11-25: 10 open, 8 fixed and none dismissed. The open alerts are 1–6, 8 and 16–18, groups Q2–Q4 of the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23), so this work does not resolve every CodeQL finding.

### Limitations not changed here

These existed before this work, and each is separate:

- `toBibTeXAuthor` reorders a name that is already in "Last, First" form, so `Smith, John` is written `John, Smith,`.
- Once a citation key's base (first author, year and first significant title word) has been used 27 times, the next keys end in `Date.now()`. Two exports of such a library are then not byte-identical, and keys made in the same millisecond repeat. In the 3,000-record synthetic corpus, 13 keys appeared more than once, on `main` as on this branch. A separate fix merged on 2026-11-25 as `a9c40ea6`; see [BibTeX citation-key uniqueness](#bibtex-citation-key-uniqueness).
- The importer splits authors at every " and " and keywords at every comma, braces or not. A MeSH term such as `Neoplasms, Experimental` comes back as two keywords.
- Only the first line of a study type is read back from `note`, and only a four-digit year from `year`.
- The tokenizer does not read parenthesis-delimited entries (`@article(…)`), `@string` macros or `#` concatenation. A bare value that contains a brace ends field parsing for its entry. A long run of `@` without a `{` takes quadratic time.
- Some LaTeX that other tools write is not decoded: Zotero's `{\textbackslash}` and `\{\vphantom{\}}`, `\i`, `\AA`, `\^{}` and math mode. An unknown command that begins with `c` or `v` loses its first letters, so `\cite` becomes `ite`.
- A literal `"` is written raw. That is harmless to BibTeX in a brace-delimited field, but German `babel` shorthands give `"a` a meaning.

### What remains

Each item is separate work, and none of it is part of this change:

- **RIS record boundaries**; see [RIS record integrity](#ris-record-integrity), whose fix merged on 2026-11-27 as `4c454769`.
- **CodeQL groups Q2–Q4**; see the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). Q2 merged on 2026-11-28 as `d5074ee9`, and its Edge Function was deployed that day; see [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2). Q4 merged on 2026-12-26 as `b201fc62`, and CodeQL's analysis of that commit closed alerts 1, 16, 17 and 18; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).
- **CSV byte order mark** interoperability; see the [CSV residual findings](#residual-findings).
- **Bundled dependency copies:** see [Vite's bundled `postcss-selector-parser`](#residual-vites-bundled-postcss-selector-parser) and [Vite's bundled `ws`](#residual-vites-bundled-ws).
- **Saved filter presets.** Whether any stored preset exceeds the 1,000-entry bound is unmeasured; see the [Zod 4 migration](#zod-4-migration).
- **CI runtime.** The `e2e-local` lane runs close to its job timeout.
- **Superseded Dependabot pull requests.** PRs 351–354 were closed without merging on 2026-12-26; see [Superseded Dependabot pull requests](#superseded-dependabot-pull-requests-closed-2026-12-26).
- **The notice's styling.** The compatibility notice uses the toast policy's warning tier, so it lasts 8 s and is styled as an error. A neutral style with a long enough lifetime would need a new tier in `TOAST_DURATION_MS` and the toaster, which is a change to the global notification policy and was not made here.
- **E2E spec coverage (`PAPERLUME-CI-E2E-SPEC-COVERAGE-AUDIT-001`).** Six tracked spec files run in no lane, including `file-import-order.spec.ts`, the only one that imports a `.bib` file. The audit would:
  - list every tracked E2E spec and the lane, if any, that runs it;
  - say why each excluded spec is excluded;
  - find specs that are obsolete or covered elsewhere;
  - say which ones need changes to run against disposable local infrastructure;
  - weigh the added lane time against the `e2e-local` job timeout, and fixture isolation;
  - name an owner for each spec's coverage.

  Not done here, and no workflow or spec list changed.
- **External-tool behaviour.** How biber, Zotero and JabRef treat a PaperLume field was not observed; see [Evidence](#evidence).

## BibTeX citation-key uniqueness

**Status: remediated.** `PAPERLUME-BIBTEX-CITEKEY-UNIQUENESS-001` and its revision 001A are based on `main` `ded56c63` and rated P2, for bibliographic data integrity. It is a first-party defect that no CodeQL rule reports, and no dependency changes. PR #375 merged at 21:02:19 UTC on 2026-11-25 as `a9c40ea6`, whose tree is the reviewed head's (`d4b6eee3`). Production `dpl_9HTMFXbpjaJCcFNUuXMYiRxq9361`, built from that commit, was READY at 21:02:50.729 UTC; see [After the merge](#after-the-merge). The sections below describe the defect as `main` and Production had it before that merge, and the fix as reviewed.

### The defect

Every BibTeX entry starts with a citation key. `generateCiteKey` in `src/lib/exportUtils.ts` builds a base key from the first author's last name, the year and the first significant title word, such as `Smith2024_Alpha`. It gives the base key if no earlier entry in the file has it, and otherwise the first free one of the base key followed by `a` to `z`. When all 27 were taken, it gave `${baseKey}_${Date.now()}` without checking that key against the others. That fallback dates from the first BibTeX exporter, `f9e60fe` (2026-03-05).

- **Repeated keys.** Papers that reach the fallback in the same millisecond get the same key, and an export is fast enough for most of them to: 1,000 papers took about 16 ms in the measurements below.
- **Clock-dependent files.** Two exports of the same papers differ.
- **When it happens.** It takes 28 papers with the same first-author surname, year and first significant title word. Fewer are enough when other papers' keys already took some of the 26 letters. Papers titled "Alphaa" to "Alphaz" take every letter of `Smith2024_Alpha`, and the second paper titled "Alpha…" then reaches the fallback.
- **Effect.** A repeated key is a duplicate entry. When such a key is cited, `bibtex.web` 0.99e reports the second entry as a repeated entry and skips it, even when the two keys differ only in letter case.

Reproduced on `main` `ded56c63` with the real exporter. The keys were read from the exported bytes with a separate structural reader:

| Export | Entries | Distinct keys | Keys written more than once | Surplus entries |
|---|---|---|---|---|
| 30 papers sharing one base key, clock frozen | 30 | 28 | 1: `Smith2024_Alpha_1795560229306`, 3 times | 2 |
| 3,000 papers in 100 such groups of 30, clock frozen | 3,000 | 2,800 | 100 | 200 |
| The same 3,000 papers, real clock, 5 exports | 3,000 | 2,802 to 2,804 | 100 in each | 196 to 198 |
| 3,000 papers sharing one base key, real clock, 1 export | 3,000 | 70 | 43, one of them 113 times | 2,930 |

The five real-clock exports gave five different files, and the same 30 papers exported at two frozen clock readings gave two different files.

**Keys that differ only in letter case.** Independent review of the first fix (`28cfc22e`) found a second defect, which `main` has too: keys were compared as exact strings. Titles that start "Alpha" and "alpha", or first authors "John Smith" and "john smith", give `Smith2024_Alpha` and `Smith2024_alpha`, or `smith2024_Alpha`. These are different strings, but BibTeX treats them as one database key (see [Key syntax and letter case](#key-syntax-and-letter-case)). When such a key is cited, or under `\nocite{*}`, BibTeX reports the second entry as a repeated entry and skips the rest of it. A citation meant for the second paper then finds the first.

Reproduced on 2026-11-25 on `main` `ded56c63` and on `28cfc22e` with the real exporter and the clock frozen. The keys were read from the exported bytes with the structural reader of the integrity tests:

| Export | Entries | Distinct keys, `main` / `28cfc22e` | Distinct up to letter case, `main` / `28cfc22e` | Entries BibTeX reads as repeats, `main` / `28cfc22e` |
|---|---|---|---|---|
| Titles "Alpha" and "alpha", one author | 2 | 2 / 2 | 1 / 1 | 1 / 1 |
| First authors "John Smith" and "john smith" | 2 | 2 / 2 | 1 / 1 | 1 / 1 |
| "John Smith", "Alpha" and "JOHN SMITH", "ALPHA" | 2 | 2 / 2 | 1 / 1 | 1 / 1 |
| Titles "Alpha", "Alpha", "alpha", "alpha": letter suffixes too | 4 | 4 / 4 | 2 / 2 | 2 / 2 |
| 30 papers titled "Alpha", then 30 "alpha" | 60 | 56 / 60 | 28 / 30 | 32 / 30 |
| 3,000 papers, six spellings of one base key | 3,000 | 168 / 3,000 | 28 / 500 | 2,972 / 2,500 |

### The fix

The base key, its derivation and the letters `a` to `z` are unchanged. What follows `z`, and how two keys are compared, change:

- **Numbered keys.** After the letters come `_1`, `_2`, `_3` and so on: the lowest number whose key the file does not hold yet. Nothing reads the clock, draws a random number or hashes a record, so the same papers in the same order get the same keys in every export.
- **One authority, compared up to letter case.** A set of every key already written to the file decides whether a key is free. A key is free only if no key in the file is the same up to letter case. Every candidate is checked against the set: a base key, a letter-suffixed key or a numbered key, whichever paper's key it would repeat and whatever its capitals. The set holds each key in lower case, and one helper, `claimCiteKey`, both looks a candidate up and records it in that form, so a lookup and a record cannot disagree. A base key that another paper's suffixed key already took, or the reverse, gets the next free candidate, as before, now also when the two differ only in capitals.
- **Capitals are kept.** Lower case is only the form in which keys are compared. A key is written with the capitals it was built with, and a suffix is added to the candidate as built. Papers whose keys would be `Smith2024_Alpha`, `Smith2024_alpha` and `SMITH2024_ALPHA`, in that order, get `Smith2024_Alpha`, `Smith2024_alphaa` and `SMITH2024_ALPHAb`: three keys that differ up to letter case, each with its own capitals. A key that collides with nothing is written exactly as before.
- **A cursor per base key, up to letter case.** It records where that base key's numbered search resumes: the number given out last. Every lower number is already in the file. The search starts there, finds that number taken and moves on. Base keys that differ only in capitals share one cursor, because their numbered keys are the same up to letter case, so a paper with another spelling resumes the group's search instead of starting again at `_1`. A large group therefore costs about two lookups per numbered key, whatever its spellings, instead of a scan of every number it used before. The cursor never decides that a number is free: the set does.
- **Scope.** Keys are unique within one exported file. Nothing is stored and the database is untouched. A key is not an identity across exports: adding, removing or reordering papers changes which paper gets which suffix, as before. The importer does not keep keys and is unchanged.

**Why lower case, and only for comparing.** Every key is ASCII (see "Key syntax and letter case"), so lowercasing it folds exactly the letters BibTeX folds, `A` to `Z`. Writing every key in lower case instead would also make keys unique up to letter case. But it would change every key that has a capital, in every export, including the many that collide with nothing and that documents may already cite.

**Why `_1`, `_2`, `_3`.** The numbered key keeps the old fallback's shape: the base key, an underscore and digits, so `Smith2024_Alpha_1795560229306` becomes `Smith2024_Alpha_1`. It also cannot equal any other key the exporter writes. The author part keeps only ASCII letters, the year part is a number as JavaScript prints it or `nd`, and the title word keeps only ASCII letters and digits. So a base key or a letter-suffixed key has exactly one underscore, and a numbered key has two; a title "Alpha_1" gives `Smith2024_Alpha1`. The set still checks every numbered key, so uniqueness does not rest on that argument alone. Two alternatives were not taken:

- More letters (`aa`, `ab` and so on) would be a new convention, and such keys can equal other titles' base keys: a title "Alphaaa" gives `Smith2024_Alphaaa`.
- One counter shared by every base key would make one group's numbers depend on every other group, so adding a paper to one group would renumber another.

**What changes in a file.** Compared with `main`: the keys that `main` would have ended with a timestamp, and the keys that would repeat an earlier key up to letter case. Compared with the first fix (`28cfc22e`), nothing changes in a file in which no two base keys differ only in capitals. In a file in which some do, a key changes when it would repeat an earlier key up to letter case. Later keys of the same group can then move on to the next suffix, because an earlier paper now holds the one they had. Every other key, and every field value, is unchanged.

### Key syntax and letter case

- **Syntax.** A numbered key adds only an underscore and digits to its base key. `bibtex.web` ends a brace-delimited entry's key at a comma, a right brace or white space, and the exporter's keys contain none of these. Every key in the tests and the corpus below uses only ASCII letters, digits and `_`, plus, as on `main`, `-` for a negative year and `.` or `+` when a runtime year is a number such as `2020.5` or `1e21`. The `year` column holds integers, so those last numbers are not reachable through the typed API.
- **A year that is not a number at runtime** still gives `nd` in the key, and its `year` field is still encoded as text, as PR #374 made it, at every position in a group.
- **Database keys.** Section 268 of `bibtex.web` 0.99e makes two entries with the same database key illegal, and keys that differ only in letter case count as the same key. Section 267 looks each database key up in lower case, and section 268 reports a repeat as `Repeated entry` and skips the rest of it. This was read in the source fetched from CTAN and in its typeset edition, dated March 2, 2026 (`tug.ctan.org/info/knuth-pdf/bibtex/bibtex.pdf`). BibTeX's `lower_case` procedure folds only `A` to `Z`. The check applies to a key that is cited, and to every entry under `\nocite{*}`.
- **Citation commands are a separate rule.** For `\citation` arguments, letter case matters (sections 132 and 135). Two cite keys that differ only in case are an error, but a cite key need not match the case of the database key it finds. This fix concerns only the database keys of one exported file: no two of them may be the same up to letter case.
- **The comparison here.** Keys are compared in lower case, which for ASCII keys is BibTeX's own fold. A file whose keys are unique up to letter case is also unique as written, so a tool that compares keys exactly finds no repeats in it either. How biber, Zotero, JabRef or other tools compare keys was not checked, and no claim is made beyond these two comparisons.

### Verification

- **Tests.** `src/lib/__tests__/exportBibTeX.integrity.test.ts` grows from 72 to 92 tests. The 20 new tests read every key from the exported bytes with the suite's structural reader, because the importer does not keep keys. They compare those keys with keys written out from the rule above. They cover:
  - one paper, byte for byte as `main` writes it; two papers; 27 papers, which use the base key and `a` to `z`; 28, which adds `_1`; then 29, 30 and 40;
  - 3,000 papers with one base key: 3,000 distinct keys, the last `Smith2024_Alpha_2973`, every paper in its own entry with its own fields, and all 3,000 read back;
  - a frozen clock, four clock readings and the real clock, which give byte-identical files, and repeated exports of the same papers;
  - three groups, one after another and interleaved, each numbered from `_1`;
  - base keys that other papers' suffixed keys took, and the reverse, and all 26 letters taken by other papers;
  - a title "Alpha_1";
  - a seeded comparison over 2,880 papers with the rule applied one candidate at a time, in which numbered keys and collisions between groups both occur;
  - one record exported 30 times, papers with no author, no year or no usable title word, and an empty export;
  - a runtime year that is not a number across a group of 28, and unusual runtime numbers in the year;
  - a group in which DOIs and URLs move to PaperLume fields. Its summary counts are as before, and its file is the papers' single exports with only the keys replaced.

  15 of the 20 fail on `main`. The other 5 pin what `main` already does: one, two and 27 papers, the empty export, and the linear-work bound below.

  Revision 001A adds 22 tests, so the file has 114. Each reads the keys from the exported bytes and checks that they are unique both as written and up to letter case: `new Set(keys).size` and `new Set(keys.map((key) => key.toLowerCase())).size` both equal the number of entries, and every key is printable ASCII. The keys are compared with keys written out from the rule. The 22 cover:
  - titles, first authors, or both, that differ only in capitals, in either order, including `Smith2024_Alpha`, `Smith2024_alphaa`, `SMITH2024_ALPHAb`;
  - keys that collide with nothing, which are written exactly as an export of their paper alone writes them, capitals included. Among them are keys that would be alike without their punctuation, such as `Smith-44_Beta` and `Smith44_Beta`;
  - a case-only collision with a letter-suffixed key. Also a natural base key that another spelling's suffixed key took, the reverse, and all 26 letters taken by other spellings;
  - more than 27 papers of mixed capitals in one group, one numbering continued across spellings, and three interleaved groups of mixed capitals, each numbered on its own;
  - 3,000 papers sharing one base key in twelve spellings: 3,000 keys, every paper in its own entry with its own fields, and all 3,000 read back;
  - the work: as many lookups for a group whatever capitals its base keys have, and linear growth when every paper has its own spelling;
  - repeated exports, and four fixed clock readings and the real clock, all giving byte-identical files;
  - a paper that collides only up to capitals: its key changes, and no other key does;
  - every field value, hostile text included: each entry is its paper's single export with only the key replaced. DOIs and URLs in PaperLume fields are counted as before, and runtime years that are not numbers stay inside their entries;
  - every key looked up in lower case, and found free, just before it is recorded;
  - a seeded comparison over 2,880 papers with the rule applied one candidate at a time, comparing keys as `bibtex.web`'s `lower_case` folds them. Numbered keys and keys taken only up to letter case both occur in it.

  19 of the 22 fail on `28cfc22e`, and 20 on `main`. The ones that pass pin what those already do:
  - keys that collide with nothing;
  - on `28cfc22e`, groups of one spelling;
  - the linear bound when every paper has its own spelling, which `main` and `28cfc22e` meet by writing those keys unchanged.
- **Negative controls.** Weakened copies of `exportUtils.ts` were run through a scratch alias, without changing the repository. The first fix used 23. Revision 001A ports those 23 to the revised code and adds 11 for letter case. Each of the 34 copies was run against the 114 tests of the integrity suite and the other five export and import suites. Each copy fails new tests. An unmodified copy passes all 22 + 20 citation-key tests and the other 729 tests of those six suites.

  The first fix's 23 controls, as measured for that fix:

  | Controls | Weakened copy | New tests failing, of 20 |
  |---|---|---|
  | A | The `Date.now()` fallback restored, as on `main` | 15 |
  | B1–B3 | No uniqueness check for the base key, the letters or the numbers | 17, 16, 11 |
  | C1–C3 | A base, letter or numbered key given out without being recorded | 17, 16, 11 |
  | D1 | The cursor never stored, so every numbered search starts again at `_1` | 1, the linear-work bound: the keys are the same, the work quadratic |
  | D2–D4 | The cursor skips numbers, is shared by every base key, or starts at 0 | 11, 2, 15 |
  | E1–E5 | Letters from `b`, `-` for `_`, no letters, a lower-cased base key, numbered keys without `_` | 17, 18, 17, 18, 15 |
  | F1–F4 | Numbers that depend on `Date.now()`, start at the timestamp, or depend on `performance.now()` or `new Date()` | 8, 15, 9, 9 |
  | G1–G3 | A base key or a letter checked only within its own group; numbered keys from separate groups that coincide | 2, 2, 15 |

  Each F control fails the test that exports at four fixed clock readings, whose `Date.now()` and `performance.now()` values are odd and even, so that failure does not depend on the real clock. Their totals vary from run to run, because other tests use the real clock. The other 729 tests of the six export-related suites catch only E2 and E4, through the pinned bytes of ordinary records. They catch none of the other 21.

  Revision 001A's 34 controls, against the 22 letter-case tests and the 20 earlier ones. The letters in the second column are the controls the revision's brief asked for:

  | Control | For | Weakened copy | Failing, of 22 | Failing, of 20 |
  |---|---|---|---|---|
  | CA | A | Keys compared exactly again, the rule of `28cfc22e` | 19 | 0 |
  | CB | B | Lookups in lower case, records as written | 19 | 17 |
  | CC | C | Records in lower case, lookups as written | 19 | 17 |
  | CD | D | Letter-suffixed candidates compared and recorded exactly | 16 | 2 |
  | CE | E | Numbered candidates compared and recorded exactly | 11 | 0 |
  | CF, CF2 | F | Every key, or every suffixed key, written in lower case | 19, 17 | 18, 16 |
  | CG | G | The numbered search kept per spelling: same keys, more work | 2, the two work tests | 0 |
  | CH | H | A numbered key taken from the cursor without a lookup: same keys | 1, the lookup-before-record test | 0 |
  | CJ1, CJ2 | J | Keys alike without punctuation treated as alike; every key of a group given the first paper's capitals | 3, 16 | 3, 0 |
  | A (ported) | I | The `Date.now()` fallback restored | 13 | 15 |
  | B1–B3 (ported) | H | No check for the base key, the letters or the numbers | 19, 16, 12 | 17, 16, 11 |
  | C1–C3 (ported) | | A base, letter or numbered key given out without being recorded | 19, 16, 12 | 17, 16, 11 |
  | D1 (ported) | | The cursor never stored: same keys, quadratic work | 1, the linear-work bound | 1 |
  | D2–D4 (ported) | | The cursor skips numbers, is shared by every base key, or starts at 0 | 10, 2, 11 | 11, 2, 15 |
  | E1–E5 (ported) | J | Letters from `b`, `-` for `_`, no letters, a lower-cased base key, numbered keys without `_` | 17, 19, 17, 19, 11 | 17, 18, 17, 18, 15 |
  | F1–F4 (ported) | I | Numbers that depend on `Date.now()`, start at the timestamp, or depend on `performance.now()` or `new Date()` | 8, 12, 6, 7 | 6, 15, 9, 9 |
  | G1–G3 (ported) | H | A base key or a letter checked only within its own group; numbered keys from separate groups that coincide | 3, 3, 12 | 2, 2, 15 |

  CG and CH write the same keys as the revision, so only the work tests and the lookup-before-record test can see them. Every clock control fails the fixed-clock-readings test of both blocks. The other 729 tests catch only E2, E4 and CF, through the pinned bytes of ordinary records.
- **Performance.** Whole exports in jsdom on the development machine, the median of 9 runs, with every `Set` lookup counted. The machine's load average was 9 to 19, so differences of a few milliseconds are noise.

  | Workload | Papers | Lookups, `main` | Lookups, patched | Lookups, D1 | ms, `main` | ms, patched | ms, D1 |
  |---|---|---|---|---|---|---|---|
  | No shared base key | 3,000 | 40,891 | 40,891 | 40,891 | 44.2 | 42.1 | 42.7 |
  | One base key | 1,000 | 38,540 | 40,485 | 512,391 | 15.9 | 16.6 | 71.6 |
  | One base key | 3,000 | 118,540 | 124,485 | 4,539,391 | 50.3 | 47.6 | 558.8 |
  | One base key | 10,000 | 398,540 | 418,485 | 50,133,891 | 166.2 | 175.6 | 8,055.4 |
  | 10 base keys of 300 | 3,000 | 115,381 | 120,831 | 489,391 | 45.3 | 47.8 | 113.4 |
  | 100 base keys of 30 | 3,000 | 83,791 | 84,291 | 84,391 | 40.7 | 45.3 | 48.8 |

  The patched exporter makes about two more lookups per numbered key than `main`, which called `Date.now()` there instead. Without the cursor (D1), lookups grow with the square of a group's size. The suite checks this with operation counts, not timings: a group of 3,000 must take fewer than four times the lookups of a group of 1,000. Linear work takes three times as many, and D1 about nine.

  Revision 001A was measured again on 2026-11-25, the same way, with a load average of 7 to 15. The table compares `main`, `28cfc22e`, the revision and control CG, whose numbered search is kept per spelling:

  | Workload | Papers | Lookups, `main` | `28cfc22e` | Revision | CG | ms, `main` | `28cfc22e` | Revision |
  |---|---|---|---|---|---|---|---|---|
  | No shared base key | 3,000 | 40,891 | 40,891 | 40,891 | 40,891 | 43.9 | 40.4 | 41.5 |
  | One base key, one spelling | 3,000 | 118,540 | 124,485 | 124,485 | 124,485 | 46.2 | 46.4 | 48.6 |
  | One base key, one spelling | 10,000 | 398,540 | 418,485 | 418,485 | 418,485 | 165.1 | 180.3 | 183.4 |
  | One base key, two spellings in turn | 3,000 | 118,189 | 124,079 | 124,485 | 127,456 | 45.6 | 46.7 | 49.1 |
  | One base key, twelve spellings | 3,000 | 114,679 | 120,019 | 124,485 | 157,111 | 45.8 | 45.9 | 47.8 |
  | One base key, twelve spellings | 10,000 | 394,679 | 414,019 | 418,485 | 528,111 | 172.6 | 178.4 | 178.9 |
  | One base key, every paper its own spelling | 1,000 | 12,891 | 12,891 | 40,485 | 512,391 | 11.1 | 11.7 | 16.3 |
  | One base key, every paper its own spelling | 3,000 | 40,891 | 40,891 | 124,485 | 4,539,391 | 35.4 | 35.3 | 47.2 |
  | One base key, every paper its own spelling | 10,000 | 138,891 | 138,891 | 418,485 | 50,133,891 | 145.9 | 142.7 | 179.7 |
  | Four groups of 2,500, mixed spellings, interleaved | 10,000 | 280,955 | 283,315 | 417,267 | 1,223,163 | 165.4 | 163.8 | 177.3 |

  - **No change in ordinary work.** For an export without collisions, and for a group of one spelling, the revision makes exactly the lookups of `28cfc22e`.
  - **Capitals cost nothing.** A group of 3,000 takes 124,485 lookups in the revision whatever its spellings, and 10,000 takes 418,485.
  - **One spelling per paper.** Where every paper has its own spelling, `main` and `28cfc22e` did less work only because they wrote those keys unchanged: 3,000 keys that BibTeX reads as one. The revision gives them distinct keys for the cost of a one-spelling group.
  - **Linear growth.** From 1,000 to 3,000 to 10,000 such papers, the revision's lookups grow 3.08 and 10.3 times. CG's grow 8.9 and 98 times, to 50.1 million.

  The timings are informational; no limit is asserted on them. The suite checks two counts: as many lookups whatever capitals a group's base keys have, and fewer than four times the lookups from 1,000 to 3,000 papers that each have their own spelling.
- **Field values, summaries and other formats.** A 3,000-record synthetic corpus was exported by `main` and by the patched exporter, with the clock frozen. The corpus mixes hostile text, token-like and unbalanced DOIs and links, PMIDs, runtime years that are not numbers, non-ASCII and empty author lists, and large groups whose base keys collide with each other's suffixed keys.
  - **BibTeX.** All 3,000 entries have the same type and fields, field for field. 262 keys changed, and they are exactly the 262 keys that ended in the frozen clock, each now numbered under the same base key. The patched file is `main`'s file with only those keys replaced, byte for byte: 1,251,593 B against 1,254,604 B. `main`'s file had 15 keys written more than once, for 247 surplus entries, and the patched file has none. The export summary is identical: 3,000 papers, 1,066 affected, 1,032 DOI fields and 57 URL fields.
  - **Each record alone.** All 3,000 single-record exports are byte-identical.
  - **CSV and RIS.** Byte-identical: 556,671 B and 838,851 B. So are the empty exports. `escapeCSV`, `serializeCSVCell`, `exportToCSV` and `exportToRIS` are unchanged, and no byte order mark is added.
- **Compatibility of revision 001A with the first fix.** Three 3,000-record corpora were exported by `main`, `28cfc22e` and the revision, with the clock frozen.
  - **How keys were checked.** They were read with a structural reader. Each record's base key was taken from its export alone, where it always gets its base key. Two separate reference implementations of the rule gave the expected keys: one compares keys as written, the other up to letter case. `28cfc22e`'s keys equal the first and the revision's the second, in every corpus.
  - **No two base keys that differ only in capitals.** This is the corpus above without the title "alpha". The revision's BibTeX file is byte-identical to `28cfc22e`'s: 1,251,769 B.
  - **The corpus above, which mixes "Alpha" and "alpha".** `28cfc22e`'s 3,000 keys are distinct as written but only 2,838 up to letter case. The revision's are 3,000 both ways. 344 keys changed:
    - 162 repeated an earlier key up to letter case in `28cfc22e`'s file;
    - 182 moved on because an earlier paper now holds their old key up to letter case;
    - all 344 belong to the 6 groups whose base keys come in more than one spelling (351 papers).
  - **A corpus of many spellings.** Its frequent title words come in up to four spellings, such as "Alpha", "alpha", "ALPHA" and "aLPHA". Its frequent first authors come in three spellings of one name and two of another. `28cfc22e`'s keys are 2,040 distinct up to letter case, and the revision's 3,000. 1,295 keys changed: 960 repeats and 335 that moved on, all in the 54 groups with more than one spelling (1,372 papers).
  - **Everything else is unchanged.** In all three corpora, every entry has the same type and fields as in `main`'s and `28cfc22e`'s files. The revision's file is `28cfc22e`'s with only the keys replaced, byte for byte. The export summary, every single-record export, the CSV, the RIS and the empty exports are identical across `main`, `28cfc22e` and the revision.
- **Build.** No dependency changed: `package.json` and `package-lock.json` are byte-identical to `main`'s. The code commit `15b986cf` and `main` `ded56c63` were each built in a clean worktree, with the same installed packages:
  - Of the web build's 9 files, 7 are byte-identical, the CSS included, and `index.html` differs only in the entry chunk's name.
  - The entry chunk grows by 63 B (+33 B with `gzip -9`). It differs in one region of about 1,760 characters, which holds `generateCiteKey` and `exportToBibTeX`: the numbered search replaces `Date.now()`, the new `Map` is passed in, and local names in those two functions change. The other 1,983,410 characters are identical. So the URL origins, the inlined environment keys, and the database, RPC, Edge Function, auth and storage calls are unchanged.
  - The extension output's 8 files, and its packaged archive (`0feb935d…`), are byte-identical.

  Revision 001A's code commit `43d4667a` was built the same way, beside `main` `ded56c63` and `28cfc22e`:
  - 7 of the web build's 9 files, the CSS included, are byte-identical in all three builds, and `index.html` differs only in the entry chunk's name.
  - **Entry chunk size.** It is 1,985,988 B: 142 B more than `main`'s and 79 B more than `28cfc22e`'s. With `gzip -9` it is 21 B and 54 B smaller.
  - **Why a byte comparison no longer localizes the change.** The two new top-level functions shift the short names the minifier gives other top-level functions throughout the chunk.
  - **Token comparison.** The chunks were compared token by token, with local names masked and keywords, punctuation, property names, numbers, regular expressions, strings and template text kept. The revision's chunk then differs from `28cfc22e`'s in one region, 350 tokens against 383, which holds `generateCiteKey` and the two new helpers. Its 29,512 string and template literals are identical.
  - **Un-minified builds.** Built without minification, the entry chunk's diff against `28cfc22e` is 4 hunks and 30 lines, and against `main` 6 hunks and 32 lines. All of them are in `generateCiteKey`, the two helpers, and the `Map` that `exportToBibTeX` passes in. So the URL origins, the inlined environment keys, and the database, RPC, Edge Function, auth and storage calls are unchanged.
  - The extension output's 8 files and its packaged archive (`0feb935d…`) are byte-identical in all three.
  - **How these sizes were measured.** The 1,985,988 B above comes from a build in a clean worktree, which has no `.env`. The same commit built in the main checkout, whose untracked `.env` adds the inlined `VITE_*` values, measures 1,986,248 B. Either way the chunk is 142 B larger than `main` `ded56c63` built the same way. These are local builds, not the files Production serves.

### After the merge

Recorded on 2026-11-27 for the merge of 2026-11-25. Items marked "reported" come from the post-merge qualification run that evening and were not repeated.

- **Merge.** `a9c40ea67434686ee944bc1b64660a4d84188624`, at 21:02:19 UTC, with parents `ded56c63` and `10d16192` (the reviewed head). Its tree, `d4b6eee3f63c18154dff0cf4e4d1e1fb283a50b4`, is the head's. It changed the three reviewed files, +1,277 and −22 lines.
- **Production.** `dpl_9HTMFXbpjaJCcFNUuXMYiRxq9361`, a Git deployment of `main` at `a9c40ea6`, was created at 21:02:23.150 UTC and READY at 21:02:50.729 UTC. On 2026-11-27 it was still READY, and all four Production aliases pointed at it.
- **Served bundle** (reported). The entry chunk changed from `index-BY6WpFwt.js` to `index-j2ns-noc.js`. It grew 146 B as served and 142 B once the `VITE_VERCEL_*` values that Vercel inlines were set equal, the same delta as the local builds above; with `gzip -9` it is 24 B smaller. With those values set equal, the served chunk matched the local build of the head in the qualification's token comparison.
- **Served allocator** (reported). The citation-key code of the served chunk passed 10 structural checks and 25 behavioral checks, the latter run in an isolated JavaScript realm. No Production export was made, so this qualifies the served code, not an export from a signed-in library. A signed-out smoke test passed 17 of 17 checks.
- **CI on `main`.** The push runs of `a9c40ea6` all passed on their first attempt: Validate `45700603978` (Vitest 275 files, 9,355 tests; lint 0 errors, 18 warnings), DB Tests `45700604466`, Extension `45700604200` and CodeQL `45700603279`. E2E is not run on push. The scheduled E2E run `45805927931` on 2026-11-26 passed: `e2e-local` 292 passed and 1 flaky, `touch-tablet-ux.spec.ts:664`, the known flake; `e2e-evidence` passed.
- **Security.** CodeQL's analysis of `a9c40ea6`, created at 21:04:27 UTC, reported 10 results: alerts 1–6, 8 and 16–18, the same as before the merge. Dependabot showed 0 open alerts and secret scanning 0, and `npm audit` found 0 full and 0 production findings; see [Current audit state](#current-audit-state).
- **Unchanged limits.** Nothing below under "Not verified" changed with the merge: no BibTeX program or reference manager was run, and no CI lane imports or exports BibTeX, so no E2E test covers these keys.

### Not verified

- **External tools.** No BibTeX program, biber or reference manager is installed here, and none was installed for this fix. The key grammar, and BibTeX's comparison of database keys up to letter case, come from reading `bibtex.web` 0.99e and its typeset edition, not from running it. No claim is made about how biber or any reference manager treats these keys.
- **Production.** No Production export or import was run, and no Production data was read, so the share of real libraries that reach the fallback is unknown.
- **End to end.** No CI lane imports or exports BibTeX (see [Browser qualification](#browser-qualification)). The tests of exported bytes above are the qualification for this change, and no browser run was made.

### What remains

Each item is separate work, and none of it is part of this change:

- **RIS record boundaries**; see [RIS record integrity](#ris-record-integrity), whose fix merged on 2026-11-27 as `4c454769`.
- **CodeQL groups Q2–Q4**; see the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). Q2 merged on 2026-11-28 as `d5074ee9`, and its Edge Function was deployed that day; see [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2). Q4 merged on 2026-12-26 as `b201fc62`, and CodeQL's analysis of that commit closed alerts 1, 16, 17 and 18; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).
- **The search cache after an import** (`PAPERLUME-POST-IMPORT-SEARCH-CACHE-001`): a search repeated within 30 s of an import hides the papers just imported; see [Browser qualification](#browser-qualification).
- **Saved filter presets.** Whether any stored preset exceeds the 1,000-entry bound is unmeasured; see the [Zod 4 migration](#zod-4-migration).
- **Bundled dependency copies:** see [Vite's bundled `postcss-selector-parser`](#residual-vites-bundled-postcss-selector-parser) and [Vite's bundled `ws`](#residual-vites-bundled-ws).
- **CSV byte order mark** interoperability; see the [CSV residual findings](#residual-findings).
- **E2E spec coverage** (`PAPERLUME-CI-E2E-SPEC-COVERAGE-AUDIT-001`); see [BibTeX codec and record integrity](#bibtex-codec-and-record-integrity-codeql-q1).
- **E2E runtime.** The `e2e-local` lane runs close to its job timeout, and `touch-tablet-ux.spec.ts:664` has flaked in recent runs.
- **Notification semantics and lifecycle.** The compatibility notice uses the error-styled warning tier, there is no per-message lifetime, and Escape after Alt+T does not restart a notice's timer; see [The export notice](#the-export-notice) and [Browser qualification](#browser-qualification).
- **Superseded Dependabot pull requests.** PRs 351–354 were closed without merging on 2026-12-26; see [Superseded Dependabot pull requests](#superseded-dependabot-pull-requests-closed-2026-12-26).

## RIS record integrity

**Status: remediated.** `PAPERLUME-RIS-RECORD-BOUNDARY-INTEGRITY-001` is based on `main` `a9c40ea6` and rated P3, for bibliographic data integrity. It repairs the RIS residual finding of the [CSV formula injection](#csv-formula-injection-cwe-1236) audit, which was found by reading the code, not by CodeQL. No CodeQL rule reports it, and no dependency changes. An independent review of the first version found that reading continuation lines let a continued link become a different link or PMID. Revision `PAPERLUME-RIS-RECORD-BOUNDARY-INTEGRITY-001A`, in the same pull request, therefore reads links, the year and the attachment link from their tag lines again; see [Identifier authority (revision 001A)](#identifier-authority-revision-001a). PR #376 merged at 10:53:54 UTC on 2026-11-27 as `4c454769`, whose tree is the reviewed head's (`148b764b`). Production `dpl_9wUTWBXb7RJSEmo3jNcvJgFea5sp`, built from that commit, was READY at 10:54:19.674 UTC; see [After the RIS merge](#after-the-ris-merge). The sections below describe the defect as `main` and Production had it before that merge, and the fix as reviewed.

| Field | Value |
|---|---|
| Weakness | CWE-93, improper neutralization of CRLF sequences: the line break separates RIS fields and records, and stored values were written without neutralizing it |
| Classification | **P3**, bibliographic data integrity |
| Where | `exportToRIS` in `src/lib/exportUtils.ts` (export) and `parseRISEntries` in `src/lib/importParsers.ts` (import) |

**Why P3.** A stored value could add fields or whole records to an exported file. Whoever imports that file, PaperLume included, then receives them. That includes a `UR` line that gives a paper a PMID, a `DO` line, authors and links. A third party could write such a value into a library through a shared file or a metadata record it controls. But that adds nothing to what a RIS file written by that third party can already do when it is imported. No code runs, and imported text reaches no HTML interpreter. So the rating stays at P3, and no additional security consequence was found.

### What was wrong in RIS

Reproduced on `main` `a9c40ea6` with the real `exportToRIS` and `parseRIS`, reading the exported bytes. All values were synthetic.

**Export.** `exportToRIS` wrote each value straight after its tag. A line break in a value therefore started a new line, and the text after it was read as a line of its own:

| Stored value (one paper unless stated) | Read back by `parseRIS` on `main` |
|---|---|
| A structured abstract over five lines, one of them empty | 1 paper; the abstract cut to its first line |
| An abstract with lines `KW  - …`, `AU  - Fabricated, Author`, `DO  - 10.9999/fabricated`, `UR  - https://pubmed.ncbi.nlm.nih.gov/99999999/`, `PY  - 1901` | 1 paper with an added author, keyword and DOI, and the PMID 99999999 taken from the `UR` line; the abstract cut |
| A DOI-only paper whose abstract has a PubMed `UR` line | the paper gains the PMID 31415926 |
| A title with a second line `PY  - 1999`, stored year 2020 | year 1999, the title cut |
| `ER  - `, an empty line, `TY  - JOUR` and a `T1` line, in an abstract | 2 papers: the abstract cut, and an injected record holding the paper's keywords, study type, tag and project |
| The same text in each of 13 fields: title, author, a year that is not a number, journal, DOI, attachment link, abstract, keyword, MeSH term, substance, study type, tag and project, with a sentinel paper after it | 3 papers for 2 in each case; the sentinel itself intact |
| `TY  - JOUR` and a `T1` line in an abstract, between two sentinels | 3 papers, but the affected one replaced by the injected record: its title, author, DOI and abstract lost |
| `ER  - ` then `TY  - JOUR` in an abstract | the injected record has no title, so it is skipped with "RIS entry 2: missing title, skipped", and the paper's keywords are lost with it |
| A title holding a lone CR, U+2028 or U+2029 | the paper is lost: its `T1` line did not match the tag pattern, so the record was skipped as untitled |
| An abstract holding a lone CR, U+2028 or U+2029 | the abstract is lost |
| A line break as LF or CR LF in a title | the title cut at it |

`UR`, `L2` and `AN` could not carry a line break: they are built from parsed URLs and validated PMID digits, which hold none. Every other field could. A value holding U+0085 NEXT LINE was read back correctly. The four structural readers described under [RIS format evidence](#ris-format-evidence) also found 2 records for the abstract with an injected record and 3 for each of the 13-field cases, so the corruption is in the file, not only in PaperLume's reading of it.

**Import.** `parseRISEntries` ignored every line that did not match its tag pattern, so a value continued on further lines was cut to its first line: the historical specification's own sample, a Zotero-style export of a multi-line abstract, and an EndNote-style indented abstract all lost their continuation lines. A wrapped author or keyword lost its second line. A record missing its `ER` before the next `TY` was dropped without a warning. These behaviours were confirmed as documented tolerances and are kept: a final record without `ER` is read; an `ER` outside a record and text outside records are ignored; an empty record and a record without a title are skipped with "missing title, skipped"; a file whose tag lines have one space before the hyphen, or whose only line ending is CR, gives "No valid RIS entries found in file."

### RIS format evidence

Read from the sources below; no reference manager is installed here, and none was installed or run.

- **The historical specification.** "RIS Format Documentation", Thomson Reuters ResearchSoft, its pages last updated May 2009, in `direct export.zip` (file dated 2011-09-20), as the Internet Archive holds it from `refman.com/support/risformat_intro.asp`, the page Zotero's format list links to.
  - A tag is a capital letter, a capital or digit, two spaces, a hyphen and a space.
  - Each tag and its contents go on a separate line, preceded by CR LF.
  - `TY` is the first tag of a reference and `ER` the last.
  - Fields may hold the characters from space (32) to 255, so no control character.
  - A field longer than 70 characters may continue on the next line after a CR LF; the sample abstract continues on unindented lines.
  - Authors and keywords repeat, one per tag; per the specification, other fields occur once.
  - `UR` may hold several URLs on one line, separated by semicolons.
- **Zotero.** Its "Data formats" page says the specification was last updated in 2001 and that Zotero exports "fairly strict RIS". Its RIS translator (`RIS.js` in `zotero/translators`, last updated 2026-01-05):
  - accepts one or two spaces before the hyphen;
  - adds a line that is not a tag line to the field above it, trimmed: with a line break for `AB`, `N1`, `N2` and `RN` by a line-length heuristic, with a line break for `KW`, `L1`, `L2` and `L3`, which it later splits into separate keywords and links, and with a space otherwise;
  - ends an unfinished record at a `TY` and keeps it; ignores an `ER` outside a record; replaces U+2028 and U+2029 with a space;
  - writes CR LF line endings, but writes a multi-line value's line breaks as they are, so its own files rely on unindented continuation lines.
  - Its string reader (`zotero/translate`) splits lines at LF, dropping a CR before it, and at a lone CR only when no LF follows.
- **EndNote 2025.** Its "Continuation Lines" page, under `docs.endnote.com/docs/endnote/2025/v1/windows/en/content/19filters/` (the same address without `/v1/` returns 404), says EndNote ignores lines that do not begin with a tag unless they continue a tagged field. Its default, Smart Indent Identification, imports continuation lines indented to align with the first line's data. "Ignore Indents" instead makes every untagged line a continuation. Its "Record Layout" page says the default record detection starts a new record where a tag repeats out of sequence after a blank or extraneous line, and that "Blank line separates records" is an option.
- **Citavi** (manual 7, "Importing a RIS file"): a two-letter field code, two spaces, a hyphen and one space. It says nothing about continuation lines.
- **JabRef** (`RisImporter.java`, `main` `794547e5`):
  - reads lines with Java's `BufferedReader`, so LF, CR or CR LF ends a line;
  - splits records at `ER  -` wherever it appears in the text, even inside a value on one line;
  - adds a line of at least six characters whose third to sixth characters are not "  - " to the line above it.
- **rispy** (`rispy/parser.py`, `main` `b7aae3b2`):
  - a tag line has "  -" as its third to fifth characters;
  - any other line continues the last tag: joined with a space to a single field, but a new element of a list field (`A1`–`A4`, `AU`, `KW`, `N1`, `UR`);
  - `UR` is split at semicolons;
  - a `TY` before `ER` merges the two records, and a final record without `ER` is dropped.

To compare structure, four small readers were written in a scratch directory: one from the specification and ports of the Zotero, rispy and JabRef line and record logic. No third-party code was run. Their results describe those ports, not the tools.

### Fields

| Tag | Exported from | Kind | Repeated | Line break legitimate | Existing validation | Written as | Read on import (revision 001A) |
|---|---|---|---|---|---|---|---|
| `TY` | fixed `JOUR` | marker | no | — | — | fixed text | starts a record |
| `T1` | `title` | prose | no | no | none | one value, continuation lines | whole value |
| `AU` | each of `authors` | list element | yes | no | none; an opaque mention on import | one line, line breaks as spaces | whole value, one element |
| `PY` | `year` | number | no | no | a number is written as JavaScript prints it; nothing checks a value that is not one | one value, continuation lines | tag line alone |
| `JO` | `journal` | prose | no | no | none | one value, continuation lines | whole value |
| `AN` | `pmid` | identifier | no | no | only a valid PMID, digits | as before; holds no line break | not read |
| `DO` | `doi` | identifier | no | no: no DOI name holds one | none: the DOI name as stored | one value, continuation lines | whole value if its tag line holds a DOI name, else the tag line alone |
| `UR` | PMID, PubMed link, DOI or journal link, in that order | link | no | no | a parsed http(s) URL or a canonical one | as before; holds no line break | tag line alone |
| `L2` | `journal_url` | link | no | no | a parsed http(s) URL | as before; holds no line break | tag line alone |
| `L1` | `drive_url` | attachment link | no | no | none: free text, as stored | one value, continuation lines | tag line alone |
| `AB` | `abstract` | prose | no | **yes** | none | one value, continuation lines | whole value |
| `KW` | each of `keywords`, `mesh_terms`, `substances` | list element | yes | no | none | one line, line breaks as spaces | whole value, one element |
| `N1` | `study_type` | label | no | no | none | one value, continuation lines | whole value |
| `C1` | each tag's name | custom list element | yes | no | none; not read on import | one line, line breaks as spaces | not read |
| `C2` | each project's name | custom list element | yes | no | none; not read on import | one line, line breaks as spaces | not read |
| `ER` | fixed | marker | — | — | — | fixed text | ends the record |

The alternate tags the importer also reads follow their primary tag: `TI` and `T2` as `T1`, `A1` as `AU`, `JF` and `JA` as `JO`, `N2` as `AB`, and `Y1` and `DA` as `PY`.

Values reach these fields from imports (BibTeX, RIS, NBIB, EndNote and CSV files), from PubMed and Crossref metadata, from the add and edit dialogs and from a user's own direct writes. No database constraint keeps a line break out of any of them. A BibTeX or CSV import can store one, and HTML-entity decoding turns `&#10;` into one.

### The fix

Four ways of writing a multi-line value were compared:

- **A, flatten every line break.** Safe for every record, but it loses the paragraphs of an abstract, which the app shows with their line breaks, and it would turn a DOI or link that holds a line break into a different value.
- **B, continuation lines everywhere.** It keeps every value. But a continued author or keyword becomes several values in rispy and, for keywords, in Zotero.
- **C, by field.** Continuation lines for fields that hold one value, and one line for each list element. **This was chosen.** It keeps prose and identifiers whole for PaperLume, and no reader examined splits a list element.
- **D, an app-specific encoding.** It is needed only where a legitimate value cannot be written safely, and no legitimate value here is such a case. So no PaperLume-specific tag, escape or notice is added.

**The contract written by `exportToRIS`:**

- **Every paper is one record:** `TY  - JOUR`, its fields in the same order as before, `ER  - `. Records are separated by one empty line, and lines end in LF. There is no CR and no byte order mark anywhere, and the file name and media type are unchanged.
- **A line break inside a value is CR LF, CR or LF.** RIS ends lines at CR LF or LF, and some readers also end them at a lone CR.
- **A field that holds one value** (`T1`, `PY`, `JO`, `AN`, `DO`, `UR`, `L2`, `L1`, `AB`, `N1`) writes the first line of its value after the tag. Each further line goes on a continuation line: six spaces, the width of the tag column, then the line's text, which may be empty or begin with spaces. A line that starts with six spaces cannot start a field for any reader examined, so continuation text such as `ER  - ` stays in its field.
- **A list element** (`AU`, `KW`, `C1`, `C2`) stays on its one tagged line, with each line break in it written as one space. The stored value is unchanged.
- **Other characters are unchanged**, U+2028, U+2029 and U+0085 included: they are not RIS line endings.
- **A value with no line break** is written exactly as before.

**The contract read by `parseRISEntries`:**

- **Lines** end at LF, with a CR just before it dropped, as before.
- **A tag line** is matched by its shape, as before, so an unfamiliar tag still begins a field of its own. Its value may now hold U+2028 or U+2029: such a line used to fail to match and was dropped.
- **Inside a record, any other line continues the field above it** on a new line of that field's value. Up to six leading spaces are the line's indentation and the rest is text, even text that looks like a tag. An empty line is an empty line of the value. Each value is trimmed as a whole, so a one-line value is read exactly as before. Each field also keeps the value of its tag line alone, trimmed, as it was read.
- **Which fields take their continuation lines** (revision 001A). The text fields read the whole value. `UR`, `L2`, `L1`, `PY`, `Y1` and `DA` read their tag line alone, as before continuation lines were read. `DO` reads the whole value only when its tag line holds a DOI name, and otherwise its tag line alone. The table under [Fields](#fields) lists every tag; [Identifier authority (revision 001A)](#identifier-authority-revision-001a) says why.
- **Not continuations:** a line shaped like a tag but malformed, such as `AU - Name` with one space or a tag in lower case, and a line that holds a lone CR. Both are ignored, as before.
- **Lines outside a record** are ignored and are never added to the record before them.
- **A `TY` inside an unfinished record** still starts a new record in its place, and a final record without `ER` is still read. Whether such an unfinished record should be kept is a recovery decision this change does not make: Zotero keeps it, while rispy and JabRef merge it into the next record.

**What comes back.** PaperLume's own export reads back every text value as stored, except for three normalizations, so it is not character for character where they apply:
- CR LF and CR inside a value become LF;
- a line break inside a list element becomes a space;
- white space around a whole value is trimmed, as before.

The value's own leading spaces, trailing spaces, tabs and empty lines inside it are kept. A stored DOI that holds a line break comes back with it, under the same normalizations, when its first line is a DOI name, and as its first line otherwise. A stored attachment link or year that holds a line break comes back as its first line, as on `main`. `UR` and `L2` are written from parsed URLs, which hold no line break. After one export and import, further cycles give identical files.

**Identifiers.** `DO` holds the DOI name as stored, never a resolver URL. `UR` keeps its order of precedence, and the resolver URL is encoded once: `10.1000/456#789` gives `DO  - 10.1000/456#789` and `UR  - https://doi.org/10.1000/456%23789`, as before. `L2` stays beside a higher-ranked `UR`. `AN` is written only for a valid PMID and is still not trusted on import; a PMID still comes only from a PubMed record URL in a `UR` tag line, so text in an abstract that reads like `AN` or `UR` sets nothing. Each `UR` and `L2` is read from its tag line alone, so a continuation line can neither add to a link nor supply one. Authors keep their order and one mention each, recorded as `AU` with kind `unknown`, as before.

### Identifier authority (revision 001A)

**What the review found.** The first version of this fix read continuation lines into every field. `risEntryToRawPaper` then handed a continued `UR`, with its lines joined by LF, to `extractPmidFromPubMedUrl`, `isPubMedRecordUrl` and `toImportableExternalUrl` in `src/lib/pubmedIdentifiers.ts`. Those use the WHATWG URL parser, which removes every ASCII tab, LF and CR from its input. `new URL("https://pubmed.ncbi.nlm.nih.gov/123\n456/").href` is `https://pubmed.ncbi.nlm.nih.gov/123456/`. So `UR  - https://pubmed.ncbi.nlm.nih.gov/123` continued by `456/` was read as the record 123456, which neither line names. `main` ignores continuation lines and reads the record 123. The independent review found this; it was not found by CodeQL.

**Reproduced.** 82 synthetic third-party fixtures, each between two sentinel records, were read by the real `parseRIS` of `main` `a9c40ea6`, of the first Draft head `9c76e2bd` and of the revision. No request was made to PubMed or any resolver. The review's own fixture gave PMID 123 on `main`, 123456 on the first Draft and 123 with the revision. The first Draft changed a PMID, PubMed link, journal link, attachment link, saved DOI or year relative to `main` in 51 of the 82. Every sentinel came through whole with all three. Examples:

| Fixture: tag line, then continuation line | `main` | First Draft | Revision |
|---|---|---|---|
| `UR  - https://pubmed.ncbi.nlm.nih.gov/123`, then `456/`: six-space, four-space, tab-led or unindented, LF or CR LF | PMID 123 | PMID 123456 | PMID 123 |
| The same, continued after eight spaces or by `ZZ  - 456/` | PMID 123 | no PMID; a journal link `…/123%20%20456/` or `…/123ZZ%20%20-%20456/` | PMID 123 |
| `UR  - https://pubmed.ncbi.nlm.nih.gov/`, then `999/` | journal link `https://pubmed.ncbi.nlm.nih.gov/` | PMID 999 | as `main` |
| `UR  - https:`, then `//pubmed.ncbi.nlm.nih.gov/999/` | nothing | PMID 999 | nothing |
| An empty `UR`, continued by a PubMed URL, then `UR  - …/123/` | PMID 123 | PMID 999 | PMID 123 |
| `UR  - https://journal.example`, then `.elsewhere.example/x` | journal link `https://journal.example/` | `https://journal.example.elsewhere.example/x` | as `main` |
| `L2  - https://journal.example/a`, then `b` | `…/a` | `…/ab` | `…/a` |
| An empty `L2`, continued by a URL | no journal link | that URL | no journal link |
| `L1  - https://drive.example`, then `.elsewhere.example/x` | the link opens `https://drive.example/` | it opens `https://drive.example.elsewhere.example/x` | as `main` |
| An empty `PY` continued by `2020`, then `Y1  - 1999` | year 1999 | 2020 | 1999 |
| An empty `DO`, or `DO  - doi:` or `DO  - https://doi.org/` alone, continued by `10.1000/xyz` | no DOI, or the prefix alone | saved as `10.1000/xyz` | as `main` |
| `DO  - 10.1000/abc`, then `def` | `10.1000/abc` | `10.1000/abc` LF `def` | as the first Draft |

Two fixtures differ from `main` with the revision for a reason that is not continuation. A `UR` tag line that ends in U+2028 now gives its PMID, and one that holds U+2028 inside its path gives a journal link with `%E2%80%A8` in it. `main` dropped both lines, because its tag pattern did not match U+2028. That is the first version's tag-line change, not a continuation; the URL parser percent-encodes U+2028, so it joins nothing. The same change reads a one-line `DO` or `L1` that holds U+2028, which `main` also dropped. In the stored corpus below, that is 19 DOIs and 39 attachment links, all of them the value `u`, U+2028, `s`.

**The policy.** As approved for this revision, an identifier is interpreted from the tag line it was written on, as before:
- **`UR` and `L2`** are read from their tag lines alone, with the existing helpers, validation and normalization unchanged. So no URL is assembled from two lines, an incomplete tag line is not completed, the first PubMed record on a tag line still supplies the PMID, and `L2` still wins over a generic `UR`.
- **`L1`** is read the same way. It is stored unvalidated, as before, but the application renders it through `toSafeExternalHref` in `QuickAddDriveLink`, which uses the same URL parser. So a continued `L1` opened a joined link, a different host included. No attachment validation is added.
- **`PY`, `Y1` and `DA`** are read from their tag lines, so a continuation line cannot supply a year or change which tag it comes from. On the first Draft, the "9999" of a DOI on a continuation line of a stored year that is not a number became the year.
- **`DO`** keeps the first version's handling of a multi-line DOI, but only after a tag line that holds a DOI name. `extractDoiFromMetadataValue` in `src/lib/doiIdentifiers.ts` decides that, unchanged; it accepts `10.1000/x`, `doi:10.1000/x` and `https://doi.org/10.1000/x`. Otherwise `DO` is its tag line alone, as on `main`. A one-line `DO` is not checked at all, since its value is its tag line.
- **`AN`** is still not read, so it is not a PMID however it is continued.
- **Text fields** keep the first version's handling unchanged: titles, authors, the journal, the abstract, keywords and notes.

Each field keeps its tag-line value from the moment it is parsed (`RISField.tagLineValue`), not by splitting a trimmed value later. That way an empty tag line followed by text stays distinct from a tag line holding that text. The exporter, `src/lib/exportUtils.ts`, is not changed, and its output is byte-identical to the first Draft's. Any future support for a URL wrapped over physical lines would need an explicitly defined interoperability contract; no reader examined defines one.

**DOI assessment.** The consumers of an imported DOI were traced from the source:
- `normalizePaperData` removes one leading `https://doi.org/`, `http://dx.doi.org/` or `doi:`, trims the value and lowercases it. A line break inside the value is kept.
- The `safe_bulk_insert_papers` RPC resolves a duplicate, per user, by `pmid` equality and by `lower(doi)` equality. Those are the semantics of the unique indexes `idx_papers_user_pmid_unique` and `idx_papers_user_doi_unique`, per `20260903180000_add_deterministic_import_duplicate_resolution.sql`. Neither removes white space.
- `canonicalDoiUrl` encodes an inner LF as `%0A`, and `doiEquivalenceKey` folds ASCII case only.

So a DOI that keeps an inner line break cannot equal any valid DOI name, because no DOI name holds a control character. That is the whole claim. Two papers whose stored DOIs hold the same multi-line value still match each other under `lower(doi)`, as identical malformed values always did, so this does not establish that malformed DOIs deduplicate safely in general. Keeping the line break is therefore not a regression: on `main`, the same stored value came back as its first line, a different DOI that looks valid and can match another paper. But on the first Draft, a continuation after an empty, `doi:`-only or `https://doi.org/`-only tag line became, once the prefix was removed and the value trimmed, a DOI that no tag line stated. That is a new deduplication identity from continuation text alone, and the DOI-name check above is the field-specific correction. With it, every DOI saved from a continued `DO` either equals `main`'s or keeps a line break. That held for all 82 fixtures and both corpora below.

The DOI limits:
- CR LF and CR become LF, and white space around the value is trimmed, so a multi-line DOI is not kept character for character where those apply.
- A stored DOI whose first line is not a DOI name, such as `10.1000/` followed by `abc`, comes back as that first line, as on `main`. That line is not a DOI name either.
- A DOI holding a line break is not claimed to be a registered identifier: its resolver link, with `%0A`, names no registered DOI.
- Ordinary DOIs are unchanged: `DO  - 10.1000/456#789` and `UR  - https://doi.org/10.1000/456%23789`.

**Tests.** `exportRIS.integrity.test.ts` grows from 93 to 150 tests: 56 in a new block K2, and one more cycle test in U. Expected values are written by hand. K2 reads each fixture between two sentinel records and covers:
- concatenated PubMed paths, after six, four, eight or no spaces, a tab, tag-like text and the legacy path;
- incomplete PubMed URLs, empty `UR` and `L2` tag lines, and generic `UR` paths, hosts and queries;
- explicit `L2` and its precedence, several `UR` lines, and an invalid `UR` before a valid one;
- PubMed and journal precedence, LF and CR LF, and tag-line URL normalization;
- an abstract beside a continued `UR`, an ordinary DOI and PMID, and `AN`;
- the DOI-name check, including the saved DOI through `normalizePaperData`;
- `L1` with the link it opens through `toSafeExternalHref`, and the year.

The first Draft fails 48 of the 150, and `main` fails 72. Three assertions of the first version's suite were revised on purpose, and its header states the new import contract:
- **`K. DOI (DO)`** under "a field that holds one value…": the stored record-syntax value, whose first line "Opening line." holds no DOI name, now reads back as that line. The test is renamed "reads back as its tag line alone, with nothing injected".
- **`L. attachment link (L1)`**, the same, and renamed the same way.
- **"every field at once"**: the DOI and the attachment link are now "Opening line.", and the year is now `null`. On the first Draft it was 9999, from the DOI text on a continuation line.

**Negative controls.** 15 new weakened copies of `importParsers.ts` were run through a scratch alias, without changing the repository. Each ran against the revised suite and the same seven export and import suites (645 tests). The unmodified revision passes all of them:

| Control | Weakened copy | New suite failing, of 150 | Existing failing, of 645 |
|---|---|---|---|
| — | `main`'s two modules / `main`'s parser only / the first Draft | 72 / 46 / 48 | 0 / 0 / 0 |
| A | A continued `UR` passed whole to the URL helpers again | 24 | 0 |
| B | A continued `L2` passed whole again | 6 | 0 |
| C | The tag line recovered by splitting the trimmed whole value | 10 | 0 |
| D | An empty tag line taking its continuation (`UR`, `L2`, `L1`, years, `DO`) | 10 | 0 |
| F | A valid PubMed record URL joined with its continuation | 13 | 0 |
| G | `AN` trusted as a PMID | 2 | 4 |
| H | Only the first `UR` read | 5 | 2 |
| I | A generic `UR` preferred to `L2` | 1 | 1 |
| J | An abstract read from its tag line alone | 30 | 0 |
| L | The record after a continued field dropped | 76 | 0 |
| Year | The year read from the whole value | 7 | 0 |
| Attachment | `L1` read from the whole value | 10 | 0 |
| DOI 1 | `DO` always the whole value (the first Draft) | 9 | 0 |
| DOI 2 | `DO` always the tag line (`main`) | 9 | 0 |
| DOI 3 | `DO` continued after any non-empty tag line | 8 | 0 |

The brief's controls E, removing all continuation handling, and K, letting a continuation start a field or record, are the earlier controls E, G and M2. The 30 controls of the first version were re-applied to the revised source. Only P4 and P6 needed a new anchor, because the `finish` mapping now spans three lines. Each still fails tests of the revised suite, between 1 and 52 of the 150. The existing suites still catch only I, J, K1, N1 and N2 among those. Among the new ones they catch G, H and I. They catch none of the continuation controls.

**Differential.** With the clock frozen, a 3,000-paper stored corpus was exported by all three exporters. It is a revision of the first version's corpus, adding multi-line DOIs and years:
- **CSV and BibTeX.** 434,697 B and 920,580 B, byte-identical across `main`, the first Draft and the revision. The BibTeX summary is identical too: 3,000 papers, 389 affected, 389 DOI fields, no URL fields.
- **RIS.** The revision's file is byte-identical to the first Draft's, at 771,288 B.
- **Re-imported** with the first Draft's parser and the revision's, both give 2,949 papers and 51 "missing title" warnings.
  - Every DOI, attachment link and year matches hand-stated expectations: 0 mismatches.
  - The text fields, PMIDs, PubMed links and journal links equal the first Draft's.
  - The DOI differs from the first Draft's for 483 papers, the year for 388 and the attachment link for 928, each as the contract states.
- **Record by record against `main`'s parser**, on the same file:
  - 2,711 records are read by both, 238 only by the revision (titles that `main` skipped), and none only by `main`.
  - The saved DOI equals `main`'s for 2,018 and keeps a line break for 674.
  - The other 19 DOIs, and the 39 attachment links that differ, are the one-line U+2028 values above.
  - PMIDs, PubMed links, journal links and years equal `main`'s.

A 2,000-record third-party corpus covered single-line records, structured abstracts and multi-line titles and journals. It also covered wrapped authors and keywords, valid and malformed multi-line DOIs, and PubMed, generic, `L2` and `L1` links, plain and continued. Multiple `UR` lines, malformed lines and unknown tags complete it. It was read in LF (746,679 B) and CR LF (783,552 B):
- Each parser gives 2,000 papers and no warnings.
- The 500 single-line records are identical across all three.
- For all 2,000, the PMID, PubMed link, journal link, attachment link and year equal `main`'s.
- The saved DOI equals `main`'s or keeps a line break (279).
- The text fields equal the first Draft's, so 1,263 records keep text that `main` dropped.
- The first Draft had changed an identifier, link or year in 1,435 of them.

**Timing.** These are medians of 9 interleaved runs in jsdom, load average about 8.6. They are informational, and nothing asserts a time:

| Input | `main` | First Draft | Revision |
|---|---|---|---|
| Third-party corpus ×1 / ×2 / ×4 (0.75 / 1.49 / 2.99 MB) | 19.6 / 43.7 / 77.2 ms | 21.9 / 44.9 / 89.2 ms | 24.3 / 51.0 / 98.6 ms |
| The stored corpus's RIS export (0.77 MB) | 15.9 ms | 19.1 ms | 30.1 ms |

Work stays linear. The added cost is the DOI-name check, which runs only for a `DO` field with continuation lines. The stored corpus is adversarial in that respect: about two in five of its DOIs hold a line break.

**Suites and build.** The full Vitest suite has 276 files and 9,505 tests, against 9,448 on the first Draft. Lint reports 0 errors and the same 18 warnings, none in a changed file, and the three typechecks pass. `npm ci` leaves `package.json` and `package-lock.json` unchanged, and `npm audit` finds 0 vulnerabilities, full and production. `main` `a9c40ea6`, the first Draft `9c76e2bd` and the revision's code commit `df99a188` were each built in a clean worktree, with the same installed packages and no `.env`:
- **Files.** Of the web build's 9 files, 7 are byte-identical across all three, the CSS included, and `index.html` differs only in the entry chunk's name.
- **Entry chunk size.** 1,985,988 B on `main`, 1,986,378 B on the first Draft and 1,986,650 B with the revision. That is 272 B more than the first Draft and 662 B more than `main`. With `gzip -9` they are 564,568, 564,776 and 564,844 B.
- **Un-minified builds.** These show the change; a byte comparison of the minified chunks cannot localize it, because the minifier's short names shift.
  - Against the first Draft, the entry chunk differs in 6 hunks, 16 lines added and 6 removed, all in `parseRISEntries` and `risEntryToRawPaper`.
  - Against `main`, it differs in 18 hunks, 57 lines added and 28 removed, all in the RIS exporter, its constants and those two functions.
  - `extractDoiFromMetadataValue` was already in the bundle.
- **Unchanged surface.** Across the three builds, the un-minified JavaScript names the same 33 URL origins. It inlines the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. It makes the same number of `.rpc(`, `.from(`, `.functions.invoke(`, `.storage.from(`, `.auth.` and `fetch(` calls.
- **Extension.** The output's 8 files and its packaged archive (`0feb935d…`, 15,788 B) are byte-identical, and its browser lane passes 30 tests.

### Evidence

- **Tests.** `src/lib/__tests__/exportRIS.integrity.test.ts` is new, with 93 tests. They read every export twice: once with a structural reader written for the suite, which rejects any line that is neither a field nor a continuation, a `TY` or `ER` inside a record and an empty line inside a record, and once with `parseRIS`. Expected values are written out by hand. They cover:
  - an ordinary record and several records, byte for byte as on `main`, with the file name and media type;
  - each single-value field and each list field holding record syntax, with a sentinel paper after it; all fields at once;
  - a year that is not a number, DOI and link boundaries, PMID authority, and `UR` and `L2` precedence;
  - LF, CR LF, CR and mixed line breaks; U+2028, U+2029 and U+0085;
  - tag-like text, empty lines and white space inside prose, and scientific text;
  - unknown tags; third-party files in the specification's, Zotero's and EndNote's shapes; files exported by `main`;
  - malformed input;
  - repeated cycles, an empty export, an abstract of 2,002 lines, and 3,000 papers with multi-line values in every field;
  - CSV and BibTeX bytes for a paper with line breaks in every field.

  63 of the 93 fail on `main`. The other 30 pin what `main` already does: ordinary bytes, empty exports, malformed-input tolerances, and fields that cannot hold a line break.
- **Negative controls.** 30 weakened copies of the two modules were run through a scratch alias, without changing the repository, against the new suite and the seven existing export and import suites (645 tests). An unmodified copy passes all of them. Every copy fails tests of the new suite, except where noted:

  | Control | Weakened copy | New tests failing, of 93 | Existing tests failing, of 645 |
  |---|---|---|---|
  | — | `main`'s two modules / `main`'s exporter only / `main`'s parser only | 63 / 50 / 39 | 0 / 0 / 0 |
  | A | Values written raw after their tags, as on `main` | 50 | 0 |
  | B | Only `AB` protected | 31 | 0 |
  | C | A lone CR not taken as a line break on export | 16 | 0 |
  | D | A lone LF not taken as a line break on export | 46 | 0 |
  | E | Continuation lines ignored on import, as on `main` | 37 | 0 |
  | F | Lines after `ER` added to the record before them | 1 | 0 |
  | G | Tag-like text on a continuation line read as a tag | 23 | 0 |
  | H1 | Continuation lines left out of the export | 35 | 0 |
  | H2 | A value's lines joined with spaces (option A) | 34 | 0 |
  | I | The DOI written as its resolver URL | 47 | 10 |
  | J | `AN` trusted as a PMID | 1 | 4 |
  | K1 | `L2` left out beside a `UR` | 4 | 1 |
  | K2 | `UR` preferring the journal link to the DOI | 1 | 0 |
  | L1 | All authors in one `AU` line | 7 | 0 |
  | L2 | An author split into two `AU` lines at its line break | 8 | 0 |
  | L3 | List elements on continuation lines (option B everywhere) | 16 | 0 |
  | M1 | A paper with an empty title left out | 1 | 0 |
  | M2 | An indented `ER` or `TY` ending the record on import | 15 | 0 |
  | N1 | CSV no longer quoting `;` | 1 | 3 |
  | N2 | The BibTeX title without its inner braces | 1 | 3 |
  | O1 | A continuation indent of five spaces | 33 | 0 |
  | O2 | Unindented continuation lines | 34 | 0 |
  | O3 | An empty line of a value written as an empty line | 13 | 0 |
  | P1 | All leading white space taken as indentation on import | 10 | 0 |
  | P2 | A malformed tag line taken as a continuation | 1 | 0 |
  | P3 | The old tag pattern, which drops a line holding U+2028 | 2 | 0 |
  | P4 | Each line trimmed on import | 16 | 0 |
  | P5 | A line holding a lone CR taken as a continuation | 1 | 0 |
  | P6 | Continuation lines joined with a space on import | 36 | 0 |
  | P7 | Only indented lines taken as continuations | 3 | 0 |

  The existing suites catch only I, J, K1, N1 and N2, and none of the controls that break records or line structure.

- **A 3,000-record differential.** Synthetic papers mixing line breaks in every field, record syntax, U+2028 and U+0085, hostile identifiers and links, years that are not numbers and ordinary values were exported by `main` and by the fix, with the clock frozen.
  - **CSV.** 422,578 B, byte-identical.
  - **BibTeX.** 909,570 B, byte-identical, with the same export summary: 3,000 papers, 555 affected, 555 DOI fields and no URL field in a PaperLume field.
  - **Empty exports.** Byte-identical in all three formats.
  - **RIS.** 702,148 B on `main` and 737,646 B with the fix. Of the 3,000 single-record exports, the 2,778 that changed are exactly the records with a CR or LF in an exported value; the other 222 are byte-identical.
  - **Re-import of the fix's file.** 2,949 papers and 51 "missing title, skipped" warnings, for the 51 papers with an empty title, as before. Every title, author list, journal, DOI, abstract, attachment link, keyword list and study type equals the stored value under the contract above. `main`'s file read as 2,528 papers with 1,491 warnings.
  - **The four structural readers.** On the fix's file, the specification reader and the Zotero and rispy ports find 3,000 records. The JabRef port finds 4,774, because `ER  -` occurs 2,013 times inside values, and JabRef splits at it even inside a line. On `main`'s file they found 4,019, 4,076, 4,019 and 4,867.
- **Performance.** Medians of 7 runs in jsdom on the development machine, load average about 7. The timings are informational, and the suite asserts no time limit. Work grows linearly in every workload, on `main` and with the fix:

  | Workload | Size ×1 | Export ms, `main` / fix (×1, ×2, ×4) | Parse ms, `main` / fix (×1, ×2, ×4) |
  |---|---|---|---|
  | One abstract of 10,000 lines, a seventh of them `ER  - ` | 0.75 MB | 15.7 / 13.5, 28.9 / 29.0, 60.2 / 76.6 | 1.0 / 1.6, 1.2 / 2.6, 2.2 / 4.9 |
  | 1,000 papers with line breaks in six fields | 0.34 MB | 6.7 / 7.9, 15.5 / 17.7, 28.5 / 38.5 | 2.5 / 6.1, 4.2 / 12.2, 10.0 / 23.5 |
  | 3,000 ordinary papers (identical bytes) | 0.76 MB | 17.5 / 19.1, 36.0 / 45.0, 88.3 / 97.3 | 14.1 / 17.2, 29.2 / 34.8, 57.9 / 75.2 |
  | An abstract of 20,000 `ER  - ` lines | 0.26 MB | 2.3 / 5.7, 4.8 / 10.7, 9.7 / 25.7 | 1.5 / 2.2, 2.9 / 4.4, 5.7 / 8.4 |
  | 100,000 malformed or outside lines (parse only) | 1.3 MB | — | 3.8 / 5.5, 10.0 / 11.3, 27.6 / 23.4 |

  `main` parses some workloads faster because it drops the lines the fix reads. Each value's lines are collected and joined once, and the parser makes one pass with no backtracking-prone pattern.
- **Suites.** The full Vitest suite has 276 files and 9,448 tests, against 275 and 9,355 on `main`. Lint reports 0 errors and the same 18 warnings, and the three typechecks pass.
- **Build.** No dependency changed: `package.json` and `package-lock.json` are byte-identical to `main`'s, and nothing under `supabase/` or `.github/` changed. `main` `a9c40ea6` and the code commit `5775decf` were each built in a clean worktree, with the same installed packages and no `.env`:
  - Of the web build's 9 files, 7 are byte-identical, the CSS included, and `index.html` differs only in the entry chunk's name.
  - **Entry chunk size.** It grows by 390 B, from 1,985,988 B to 1,986,378 B, and by 208 B with `gzip -9`.
  - **Why a byte comparison does not localize the change.** The new top-level functions shift the short names the minifier gives other top-level functions, so the two chunks agree for only 9 characters at each end.
  - **Token comparison.** Local names were masked, and keywords, punctuation, property names, numbers, regular expressions, strings and template text kept. The chunks then differ in 86 hunks in two places. One is about 370 tokens, where the RIS exporter follows the CSV exporter, and the other about 155 tokens, in `parseRISEntries`; the other 734,000 tokens are identical. The string and template literals differ only in the RIS tags, the six-space indentation and the line-break strings.
  - **Un-minified builds.** Built without minification, the entry chunk differs in 13 hunks and 67 lines. All of them are in `exportToRIS`, its two new functions and constants, and `parseRISEntries`. So the URL origins, the inlined environment keys, and the database, RPC, Edge Function, auth and storage calls are unchanged.
  - The extension output's 8 files and its packaged archive (`0feb935d…`) are byte-identical.

### After the RIS merge

Recorded on 2026-11-27 for the merge of the same day. Items marked "reported" come from the post-merge qualification run that morning and were not repeated.

- **Merge.** `4c454769961ae2c1226f602501d52765746b4219`, at 10:53:54 UTC, with parents `a9c40ea6` and `51fa9529` (the reviewed head). Its tree, `148b764bb91d279a37c3746ab7277ae94a5c47fb`, is the head's.
- **Production.** `dpl_9wUTWBXb7RJSEmo3jNcvJgFea5sp`, a Git deployment of `main` at `4c454769`, was created at 10:53:56.853 UTC and READY at 10:54:19.674 UTC. Re-read at 15:58 UTC: still READY, still the latest Production deployment, and still carrying all four Production aliases.
- **Served code** (reported). The committed CSV, RIS and BibTeX integrity suites, 375 tests, passed against the functions extracted from the served entry chunk; `parseCSV` was taken from source because its closure reads `XMLHttpRequest`. 41 independently specified behavior checks of the served RIS functions passed in an isolated JavaScript realm, and 1,230 focused tests passed locally. A signed-out Production smoke test passed 17 of 17 checks. This qualifies the served code, not an export or import in a signed-in library: no authenticated browser RIS run was made.
- **CI on `main`.** The push runs of `4c454769` all passed on their first attempt: Validate `45985950713`, DB Tests `45985950682`, Extension `45985950823` and CodeQL `45985951140`. E2E is not run on push.
- **Security.** CodeQL's JavaScript and TypeScript analysis of `4c454769`, created at 10:55:43 UTC, reported 10 results: alerts 1–6, 8 and 16–18, the same as before the merge. Dependabot showed 0 open alerts and secret scanning 0, and `npm audit` found 0 full and 0 production findings; see [Current audit state](#current-audit-state).
- **E2E on the reviewed head.** In the `E2E (local)` run `45975057227`, the `e2e-local` job reported 291 passed and 2 flaky. One flaky test was new to the list of known flakes: `paper-comparison.spec.ts:436` (EVIDENCE-MATRIX-001B, "ten papers across unloaded pages…"), whose network watcher recorded `POST …/rest/v1/rpc/get_keyword_options` as forbidden traffic. It passed on Playwright's retry; see "What remains" below.
- **Unchanged limits.** Nothing under "Not verified" below changed with the merge.

### Not verified

- **External tools.** No reference manager or RIS library is installed here, and none was installed. What Zotero, EndNote, JabRef, rispy and Citavi do comes from their documentation and source, and the structural readers above are ports, not the tools. In particular:
  - it was not observed that EndNote's RIS import uses Smart Indent Identification;
  - nor how EndNote treats a continuation line of six spaces alone, which some programs take as a blank line.
- **Browser.** No browser run was made: the change is in two pure functions, and the download and the import dialog are unchanged. No CI lane exports or imports a RIS file. The E2E specs only check that the RIS menu item is shown, so the Vitest suites above are the qualification.
- **Production.** No Production export or import was run, and no Production data was read, so how many stored values hold a line break is unknown.
- **Revision 001A** was qualified with the Vitest suites, the scratch reproduction and the differential above. No database run inserted a multi-line DOI: the deduplication semantics of `safe_bulk_insert_papers` above come from its migration source. No external reader was run on a wrapped link.

### Limitations not changed here

- **JabRef** splits a record at `ER  -` anywhere, even inside a one-line value such as a title "WATER  - a study", on `main` as with the fix. PaperLume does not alter text to avoid it.
- **Other readers join a continuation line in their own way.**
  - Zotero keeps line breaks in an abstract or note by its heuristic and joins other fields with a space.
  - rispy joins a single field with a space and makes a continued `N1` a second note.
  - JabRef keeps the six spaces between the joined lines.
  - Zotero would split a continued `L1` into two links. A stored attachment link with a line break is not a usable link in any case, and PaperLume reads it back as its first line.
- **A DOI that holds a line break** is not a DOI name. PaperLume reads it back with its line break when its first line is a DOI name, and as its first line otherwise, but another reader that joins its lines sees a different value. For this revision it was decided to keep that behaviour. Leaving such a value out of `DO`, or moving it to a PaperLume-specific field with a notice as BibTeX does, would be a separate decision.
- **A link, an attachment link or a year wrapped over two lines** by another program is read as its first line. PaperLume does not put a URL together from physical lines; that would need its own interoperability contract.
- **A tab inside a tag line's URL** is still removed by the URL parser, so `…/12`, a tab, then `3/` is the record 123, as on `main`. Only continuation lines are kept out of links.
- **A note that continues.** `N1  - Study type:` continued by the type now gives that type as the study type, which feeds the study-type evaluation, where `main` read `Study type:`. Notes are text fields, read whole.
- **U+2028, U+2029 and U+0085** are written unchanged. A program that ends lines at them, such as Python's `str.splitlines`, sees a line break there. Zotero replaces U+2028 and U+2029 with a space.
- **A third-party file is read with its own line breaks.** An abstract that another program wrapped at 70 or 80 characters keeps those line breaks, and the abstract view shows them. An unindented line in such a file that is a real tag line, such as `ER  - was not reached`, still ends its field or record; no reader can tell it from a tag.
- **Files exported before this change** with a multi-line value but no tag-like line are now read whole. A file whose value already ended its record cannot be repaired and reads as it did.
- **Unchanged parser behaviour, kept as accepted limitations.** A `TY` before `ER` still drops the unfinished record; tag lines with one space before the hyphen are still ignored; a file whose only line ending is CR is still not read; an unindented tag-like line in prose still begins a field. None of these is claimed repaired.

### What remains

Each item is separate work, and none of it is part of this change:

- **CodeQL groups Q2–Q4**; see the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). Q2 merged on 2026-11-28 as `d5074ee9`, and its Edge Function was deployed that day; see [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2). Q4 merged on 2026-12-26 as `b201fc62`, and CodeQL's analysis of that commit closed alerts 1, 16, 17 and 18; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).
- **The search cache after an import** (`PAPERLUME-POST-IMPORT-SEARCH-CACHE-001`); see [Browser qualification](#browser-qualification).
- **CSV byte order mark** interoperability; see the [CSV residual findings](#residual-findings).
- **E2E spec coverage** (`PAPERLUME-CI-E2E-SPEC-COVERAGE-AUDIT-001`). No lane exports or imports RIS, BibTeX or CSV files.
- **External reference-manager qualification** of RIS and BibTeX exports.
- **Recovery of a record without `ER`** before the next `TY`, kept as a limitation for this change.
- **Links wrapped over physical lines**, which would need an explicitly defined interoperability contract.
- **E2E runtime reliability.** The `e2e-local` lane runs close to its job timeout. Two known flakes pass on Playwright's retry, so the workflow still succeeds; neither is fixed, and no assertion was weakened:
  - `touch-tablet-ux.spec.ts:664`: the popover wrapper is not hidden within 5 s after Escape (line 681). It has flaked in recent scheduled runs on `main` and on recent pull requests.
  - `paper-comparison.spec.ts:436`, the paper-comparison network-watcher flake: the watcher records `POST …/rest/v1/rpc/get_keyword_options` as forbidden (line 472). Seen on PR #376's head `51fa9529`; the same signature appears in `main`'s scheduled runs `42195039634`, `44715912409` and `45009335125`, all at `dee28f4d`. Background traffic during the watch window is the likely cause; that is not verified.
- **Superseded Dependabot pull requests.** PRs 351–354 were closed without merging on 2026-12-26; see [Superseded Dependabot pull requests](#superseded-dependabot-pull-requests-closed-2026-12-26).

## Edge metadata text extraction (CodeQL Q2)

**Status: remediated in `main` and in Production (2026-11-28).** `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001` implements repair group Q2 of the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23) on base `main` `4c454769` and is rated P3. Review returned it with the verdict `PAPERLUME_CODEQL_EDGE_TEXT_EXTRACTION_REVISION_REQUIRED`: the Edge work was approved, but its escaped text met two defects of the client's entity decoder. The revision, `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001A`, corrects that decoder under a narrow, authorized client scope exception; see [Independent review: the Edge-to-client boundary](#independent-review-the-edge-to-client-boundary-001a). Review of 001A accepted that decoder and asked for three more things. Revision `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001B` makes the Edge output read the same in a tab still running the old decoder, qualifies the identifier claims, and reads the deployed function; see [Independent review: stale tabs, identifiers and the deployed baseline](#independent-review-stale-tabs-identifiers-and-the-deployed-baseline-001b). Review approved 001B in substance, with one DOI policy pending. Revision `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001C` applies the owner's decision: a DOI whose XML is malformed no longer identifies the paper; see [Malformed publication identifiers (001C)](#malformed-publication-identifiers-001c). No dependency changes. The fix was revised three times after independent review. PR #377 merged at 15:05:34 UTC on 2026-11-28 as `d5074ee9`, whose tree is the reviewed head's (`7e9dcccf`), and Vercel Production `dpl_29Pc8WuVquKqmCJqcPMo9NJFohoc`, built from that commit, was READY at 15:06:01.080 UTC; see [Merge and frontend release (001D)](#merge-and-frontend-release-001d). The corrected `fetch-paper-metadata` was deployed to Supabase that evening as version 27 and passed a bounded hosted acceptance; see [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e). Review accepted both releases and gave Q2 the technical disposition `PAPERLUME_CODEQL_Q2_PRODUCTION_REMEDIATION_COMPLETE`. Q3 is not complete, and this is not a claim of full project security remediation; see "What remains" below. The sections below describe the defect as `main` and Production had it before these releases, and the fix and its release plan as reviewed. The PR has two parts, which reached users separately:

- **The Edge part** is Supabase Edge Function code. A merge into `main` and the Vercel deployment that follows it do not change what runs. The corrected `fetch-paper-metadata` runs only after a separately authorized Edge Function deploy. Before the merge, the deployed function's source was read in revision 001B and was byte-identical to `main`'s at the time (`DEPLOYED_EDGE_BASELINE_VERIFIED_WITH_LIMITATIONS`; see [The deployed Edge baseline](#the-deployed-edge-baseline-001b)). Production ran that function, as described under [What was wrong in the Edge text](#what-was-wrong-in-the-edge-text), until the Edge deploy at 19:01:08 UTC on 2026-11-28.
- **The client part** is one web module, `src/lib/decodeHTMLEntities.ts`. It reaches Production with the automatic Vercel deployment of a merge, before the Edge part. Since revision 001B, neither order of the two deploys stores worse text than Production in any targeted or adversarial check. The generated-field experiment found 3 of 900,000 fields worse, each from the old decoder's own named cascade, which review accepted as non-blocking; see [Release order (001B)](#release-order-001b). It reached Production at 15:06:01 UTC on 2026-11-28. Production was then in state B, the old Edge with the corrected client, until the Edge deploy moved it to state D.

| Field | Value |
|---|---|
| Alerts | 2, 3, 4, 5: `js/incomplete-multi-character-sanitization`; 8: `js/double-escaping`; and, in the revision, 6: `js/double-escaping`. Severity "warning", security severity "high", CodeQL 2.27.6; all open on `main` `4c454769` |
| Where | 2: `plainText` in `supabase/functions/_shared/pubmedAuthors.ts`; 3 and 4: the `ArticleTitle` and `AbstractText` readings in `supabase/functions/fetch-paper-metadata/index.ts`; 5: the Crossref abstract in `mapCrossrefToSchema`; 8: `decodeHTMLEntities` in `supabase/functions/_shared/htmlEntities.ts`; 6: the client's `decodeHTMLEntities` in `src/lib/decodeHTMLEntities.ts`, lines 13–20 |
| Classification | **P3**: confirmed first-party correctness defects in provider metadata |

**Why P3, unchanged.** These functions extract text. They are not HTML sanitizers, and their output is not HTML: it is JSON text that the app renders as React text, as the triage found. CodeQL's claim that the output "may still contain `<script`" is true and is not the defect, because scientific text legitimately contains `<` (`p &lt; 0.05`); encoding at output is the control. The defects are lost or altered text and lost records. Only a provider record could carry the inputs, and no exploitable path was found.

### What was wrong in the Edge text

Reproduced on `main` `4c454769` by running the real `fetch-paper-metadata` request handler in Node, with a fake Supabase client and synthetic provider responses and no network, then passing each result through the client's `normalizePaperData`. All metadata was synthetic; 27 PubMed and 15 Crossref records.

| Source text (field) | `main` returns | What it says |
|---|---|---|
| keyword `&amp;lt;tag&amp;gt;` | `<tag>` | `&lt;tag&gt;` |
| collective author `The &amp;lt;Alpha&amp;gt; Consortium`, as stored in `author_provenance` | `The <Alpha> Consortium` | `The &lt;Alpha&gt; Consortium` |
| keyword holding `&#xD800;`, `&#0;`, `&#x1;` or `&#xFFFE;` | a lone surrogate, NUL, U+0001, U+FFFE | none of them is an XML character |
| `&#x110000;` or a 20-digit reference in a keyword, an affiliation, an author identifier or the article DOI | `RangeError`: the whole record becomes "Could not find paper metadata" | the record, with the reference as written |
| title with MathML `alttext="x > 1"` | `Values of  1">x&gt;1 only` | `Values of x>1 only` |
| `<AbstractText Label="P > 0.05" NlmCategory="RESULTS">Significant.</AbstractText>` | ` 0.05" NlmCategory="RESULTS">Significant.` | `Significant.` |
| title `<![CDATA[p < 0.05 & q > 0.1]]> in trials` | ` 0.1]]> in trials` | `p < 0.05 & q > 0.1 in trials` |
| collective author `<![CDATA[R&D <Alpha> Group]]>` | the author `Group]]>` | `R&D <Alpha> Group` |
| affiliation `<![CDATA[Lab A & B]]>` | no affiliation | `Lab A & B` |
| title `Before<!-- a > b --> after` | `Before b --> after` | `Before after` |
| title `Dose <5 mg vs >10 mg and a <b and c> d`, not well-formed | `Dose 10 mg and a  d` | the text as written |
| Crossref `<jats:title>Abstract</jats:title><jats:p>Background text.</jats:p>` | `AbstractBackground text.` | `Abstract Background text.` |
| Crossref plain text `p < 0.05 and q > 0.1` | `p  0.1` | the text as written |
| Crossref `<jats:p><![CDATA[p < 0.05 & q]]></jats:p>` | no abstract | `p < 0.05 & q` |

- **Isolation held.** In every case the other identifiers of the same request were unaffected; only the record that held the reference was lost, and its loss was logged as `pubmed_fetch_failed error=RangeError`.
- **Work grew quadratically** on hostile input. Doubling an input of unclosed `<AbstractText>` tags quadrupled `main`'s time: 41, 165 and 657 ms at 56,000, 112,000 and 224,000 characters. At the 2 MiB XML cap that extrapolates to about a minute, against a hosted CPU limit of 2 s per request.

### Formats and field semantics

- **XML 1.0 (Fifth Edition).** `Char` [2]; `Name` [4], [4a], [5]; `AttValue` [10], so a literal `<` or `&` cannot occur in an attribute value but `>` can; CDATA sections [18]–[21], inside which only `]]>` is markup; comments [15]; processing instructions [16]; `CharRef` [66] and `EntityRef` [68] with the "Legal Character" constraint; the five predefined entities (§4.6). Canonical XML writes a CDATA section as its character content, with `&`, `<` and `>` escaped.
- **The NLM PubMed DTD** (`pubmed_250101.dtd`). `ArticleTitle` is `(%text; | mml:math)*`; `AbstractText` is `(%text; | mml:math | DispFormula)*` with `Label` (CDATA) and `NlmCategory`; `CollectiveName` and `Affiliation` are `(%text;)*`; `Identifier` is `#PCDATA` with a required `Source`; `%text;` is `#PCDATA | b | i | sup | sub | u`. So the markup inside these fields is inline.
- **JATS 1.3.** `<abstract>` holds an optional label and title, then paragraphs and sections; `<p>` is mixed content with inline elements. Crossref asks depositors to use the `jats:` prefix for an abstract and its children. The format of the REST API's `abstract` string is not stated on the pages read; it is treated as a JATS fragment or as plain text.
- **`String.fromCodePoint`**, run in Node 26 and Deno 2.1.4: it accepts any value up to U+10FFFF, lone surrogates included, and throws `RangeError` above it. So it decides neither what is a Unicode scalar value nor what is an XML character.

**Where each field is decoded.** Traced from the source; this change adds no decoding stage and moves none.

| Field (provider) | Read at the Edge | Decoded at the Edge | Client (`normalizePaperData`) | Stored |
|---|---|---|---|---|
| Title, abstract (PubMed XML) | markup removed, references kept (this change) | no | decodes once | the decoded text |
| Abstract (Crossref JSON: JATS or plain text) | the same, plus JATS block boundaries; trimmed | no | decodes once | the decoded text |
| Title (Crossref JSON) | as provided; unchanged | no | decodes once; markup is kept, as before | the decoded text |
| Keywords (PubMed `Keyword`, text-only elements) | unchanged | once | decodes again | `keywords` decoded twice; `raw_keywords` as the Edge decoded it |
| Collective author (PubMed) | `plainText` (this change) | once | decodes `authors` again | `authors` decoded twice; `author_provenance` as the Edge decoded it |
| Personal author (PubMed) | unchanged | no, by design | decodes `authors` once | `author_provenance` keeps the source text |
| Affiliations, author identifiers (PubMed) | `plainText` (this change) | once | not touched | `author_provenance` |
| Article DOI (PubMed `ArticleId`) | unchanged (`pubmedArticleIdentifiers.ts`) | once, by this decoder | removes a resolver or `doi:` prefix, trims and lowercases | the DOI |
| Journal, MeSH terms, substances, publication types | unchanged | no | decodes once | the decoded text |

The list view decodes author strings once more, through a detached `<textarea>` with HTML's own rules, and author identity decodes them in `normalizeAuthorDisplay`. The `<textarea>` decoder is unchanged by this change; `normalizeAuthorDisplay` uses the shared client decoder. [Q3 part 3](#author-representation-codeql-q3-part-3) later removed the `<textarea>` decoder (PR #398, 2026-12-14), and the list view now shows the reading `normalizeAuthorDisplay` gives. As first proposed, this section said the client decoder was outside the change: it cascaded (`&amp;lt;` became `<`) and, on a value such as `&#x110000;`, returned the whole field undecoded. Review showed that both defects reach stored text through the escaped Edge output, so the revision corrects that decoder; see [Independent review: the Edge-to-client boundary](#independent-review-the-edge-to-client-boundary-001a). The double decoding of keywords and collective names, at the Edge and again in the client, is pre-existing and stays: it is why `R&amp;amp;D` still reaches a library as `R&D`. This change does not claim decode-once semantics end to end.

### The fix

- **`_shared/xmlText.ts` (new): a bounded lexer for XML mixed content.** A `<` begins markup only where XML's grammar says a complete construct starts: a start or empty-element tag (a Name, then attributes each preceded by white space and quoted with `"` or `'`, where a value may hold `>` but not `<`), an end tag, a comment, a CDATA section or a processing instruction. Any other `<` is text: `p < 0.05`, `<5 mg`, `a <b and c> d`, an unterminated comment or quote. The lexer returns the character data still escaped. A complete reference is copied as written; a CDATA section's text is escaped, as Canonical XML writes it; a `<` or `&` that begins no markup or reference is escaped too. Decoding the result once therefore gives the text, and removing markup cannot join two runs of text into a reference. It is not an XML parser: it does not check nesting, read a DTD, expand entities, normalize line endings or resolve namespaces. Nor is it an HTML parser or a sanitizer.
- **`_shared/htmlEntities.ts`: one pass.** One `replace` with a callback reads each reference in the input once; what a reference produces is never read again, so `&amp;lt;` decodes to `&lt;`. The decoded set is unchanged: the five predefined entities and decimal or hexadecimal character references, the latter with a lowercase `x` as in XML. A character reference is decoded only when its value is an XML 1.0 `Char`. Any other value — 0, the other C0 controls, a surrogate, U+FFFE, U+FFFF or anything above U+10FFFF — is left as the reference text. It is never replaced with U+FFFD or another character, and it never throws. Digits are read one at a time, and reading stops as soon as the value passes U+10FFFF. Unknown names (`&nbsp;`, `&alpha;`) and incomplete syntax (`&amp`, `&#65`, `&#;`, `&#X41;`) are left as written.
- **`_shared/pubmedAuthors.ts`.** `plainText` removes markup with the lexer, decodes once, then trims, in that order, so an escaped `&lt;b&gt;` ends as the text `<b>` and never as a removed tag. Unchanged: which elements are read, the personal or collective choice, the compatibility projection, provenance alignment, the separation of author-level and affiliation-level identifiers, and personal names not being decoded.
- **`fetch-paper-metadata/metadataText.ts` (new).** It holds the three readings `index.ts` now calls: `pubmedArticleTitle`, `pubmedAbstract` and `crossrefAbstract`. It is pure, so Vitest and Deno import the functions the handler runs. Selection is unchanged: the first `ArticleTitle`; every `AbstractText` in document order, joined with one space, without labels; Crossref's `abstract`, trimmed. Elements are now found with the lexer, so a quoted `>` in a start tag and tags inside comments or CDATA no longer mislead it, and the work stays linear. An empty-element `<AbstractText/>` contributes nothing, which matches what `main` returned for it.
- **Crossref word boundaries.** Removing an inline tag inserts nothing, so `CO<jats:sub>2</jats:sub>` stays `CO2`. A JATS block element — section, title, label, paragraph, list item, display formula, figure, table, quote, `<break/>` and the like — separates words: one space is written where removing its tag would join two words, and nowhere else. An abstract whose blocks are already separated by white space reads exactly as before.

**Malformed input.** A record that is unusable is still rejected as before, for example one without a title. A usable record with an imperfect field is kept, and the field keeps its text. No reference throws; nothing is invented, and no character replaces one that cannot be decoded. A provider's literal `<` and `&` stay text. Identifier values change in a few cases, all listed under [Publication identifiers (001B)](#publication-identifiers-001b). One of them: a DOI that holds `&#x110000;` or another reference to a non-character used to fail its whole record with `RangeError`. The DOI is now PubMed's text as written. That is the value `main` already returns for the well-formed spelling `&amp;#x110000;`. For a DOI request, the equivalence check of `doiLookup.ts` rejects such a record ("mismatch") and the lookup falls back to Crossref, so it cannot become another paper's DOI.

### Author provenance and identifier authority

- `authors` and `author_provenance` stay aligned one-to-one. A collective name that is only markup still yields no author. One written only in CDATA, which `main` mangled, now yields its text.
- Identifiers inside `AffiliationInfo` are still removed before author identifiers are read, so an institution's identifier never becomes the author's. An ORCID written in CDATA is now read as XML defines it.
- PMIDs, `canonicalDoiUrl`, the matching rule and identifier classification are untouched. **Corrected (001B):** this said that DOI names and provider selection are untouched and that the DOI changes only in two ways: `&amp;lt;` inside a DOI is now the text `&lt;` rather than `<`, and a reference to a non-character no longer fails the record. The decoder also keeps U+0000, lone surrogates and surrogate pairs written as references as text, and it can make two spellings of one record's DOI conflict. For a DOI request, that can move the answer between PubMed and Crossref. Every case is under [Publication identifiers (001B)](#publication-identifiers-001b).
- `pubmedArticleIdentifiers.ts` was read-only for this work. Its comment that the shared decoder turns `&amp;lt;` into `<` is stale after this change and is left for its owner; its tests pass unchanged.

### Independent review: the Edge-to-client boundary (001A)

Review approved the Edge implementation and found one remaining blocker: how its output meets the client. The Edge returns the PubMed title and abstract, and the Crossref abstract, as escaped character data, which `normalizePaperData` decodes once. The client's decoder broke that contract twice. It ran eight replacements in sequence, so text one replacement produced was read again by the next. And it caught `RangeError` around the whole field, so one reference above U+10FFFF left every other reference in the field undecoded. Reproduced through the real Edge adapters and the real `normalizePaperData`, with exact `main` and revised code on both sides, on synthetic records:

| Example | Provider text | `main` stores | The Draft's Edge returns | The Draft stores | The revision stores |
|---|---|---|---|---|---|
| A | `AT&T and p < 0.05; invalid &#x110000;`, unescaped, in a PubMed title or abstract or a Crossref abstract | the text as written in a title or a Crossref abstract; a PubMed abstract is cut at the `<`, to `AT&T and p ` | `AT&amp;T and p &lt; 0.05; invalid &#x110000;` | `AT&amp;T and p &lt; 0.05; invalid &#x110000;` | `AT&T and p < 0.05; invalid &#x110000;` |
| B | `<![CDATA[Literal &lt;]]>` | nothing: `main` removes the section, and a title that is only that section is rejected | `Literal &amp;lt;` | `Literal <` | `Literal &lt;` |
| C | `A &amp; B &#x110000; C &lt; D` | `A &amp; B &#x110000; C &lt; D` | the same | the same | `A & B &#x110000; C < D` |
| D | `Value &amp;lt; text` | `Value < text` | `Value &amp;lt; text` | `Value < text` | `Value &lt; text` |

**Which defects are new.** Against `main`, the Draft as first proposed is worse in exactly 2 of the 185 field checks of the targeted and adversarial records, both Example A: once in a PubMed title and once in a Crossref abstract. `main` got those right by accident. It kept the stray `&` and `<` raw, and the client's whole-field fallback returned them untouched. The Draft escapes them, as the Edge contract requires, and the same fallback then stored the escapes. Examples B, C and D, and every other client miss, occur on `main` too. The Q2 differential missed Example A for two reasons: it ran both versions through the same client, and none of its fixtures combined a stray `&` or `<` with an out-of-range reference. So the Draft as first proposed did have a cross-boundary regression, and its report was wrong to say no client change was needed.

**The client decoder** (`src/lib/decodeHTMLEntities.ts`):

- **API and runtimes.** `decodeHTMLEntities(text: string | null | undefined): string | null` is unchanged, and `null`, `undefined` and `""` come back as given. The body is one `replace` with a callback, plus a sticky lookahead for surrogate pairs. It uses no DOM, so it behaves the same on the browser main thread, in the normalization Web Worker, in Node and in the test runners.
- **Grammar, unchanged.** It decodes the named references `&amp;` `&lt;` `&gt;` `&quot;` `&apos;` and `&nbsp;`, lowercase only, so `&AMP;` stays. It decodes decimal references (`&#177;`) and hexadecimal ones with a lowercase `x` and digits in either case (`&#xb1;`, `&#xB1;`), so `&#XB1;` stays. Everything else stays as written: other names (`&alpha;`), and incomplete syntax (`&amp`, `&#65`, `&#;`). No HTML5 entity table was added.
- **One pass.** Each reference in the input is read once, and what one produces is never read again, whatever the order of named and numeric references. So `&amp;lt;` decodes to `&lt;`, `&#38;lt;` to `&lt;`, `&#x26;#60;` to `&#60;`, `&amp;#x3C;` to `&#x3C;`, `&amp;nbsp;` to `&nbsp;` and `&amp;amp;` to `&amp;`.
- **Isolation.** A reference that cannot be decoded stays as its text, on its own, and every other reference in the field is still decoded. Nothing throws, nothing is deleted, and nothing is replaced with U+FFFD.
- **Bounded.** Digits are read one at a time, and reading stops once the value passes U+10FFFF.

**Numeric policy.** Client input is not only XML: it also comes from RIS, NBIB, EndNote, CSV and BibTeX files and from manual entry. So the Edge's XML 1.0 rule is not assumed for it. Three candidate rules were compared:

| Value referenced | Before | A: Unicode scalar values | B: XML 1.0 `Char`, the Edge's rule | C: HTML, WHATWG §13.2.5.84 | Client now |
|---|---|---|---|---|---|
| U+0000 | NUL | NUL | kept as written | U+FFFD | **kept as written** |
| C0 controls other than tab, LF and CR | decoded | decoded | kept | decoded, with a parse error | decoded |
| U+0080–U+009F | the C1 control | the C1 control | the C1 control | most remapped as Windows-1252 | the C1 control |
| a surrogate on its own | a lone surrogate | kept | kept | U+FFFD | **kept** |
| a high surrogate, then a low one, adjacent | the supplementary character | both kept | both kept | U+FFFD twice | the supplementary character |
| noncharacters, such as U+FDD0 and U+FFFE | decoded | decoded | U+FFFE and U+FFFF kept | decoded, with a parse error | decoded |
| U+10000–U+10FFFF | decoded | decoded | decoded | decoded | decoded |
| above U+10FFFF | `RangeError`; the whole field undecoded | kept | kept | U+FFFD | **kept**; the rest decoded |

The client takes rule A, the smallest change that stops exceptions and unstorable text, with two adjustments. Both come from storage and from the previous behaviour, not from XML:

- **U+0000 is kept as written.** PostgreSQL's character types cannot store NUL (§8.3), and `jsonb`, which carries the `safe_bulk_insert_papers` payload, disallows `\u0000` (§8.14). A decoded NUL therefore fails the insert. That is documented PostgreSQL behaviour; it was not re-run locally.
- **A surrogate pair written as two references still decodes.** Software that counts UTF-16 code units writes U+1D400 as `&#55349;&#56320;`. The previous decoder produced the character from that, while rule A alone would keep both halves as text. A surrogate reference outside such a pair is kept. Decoded, it would be a lone surrogate, which `jsonb` rejects (§8.14 requires correct surrogate pairs) and which `TextEncoder` turns into U+FFFD.

Rule B would also stop decoding C0 controls, U+FFFE and U+FFFF, which XML forbids but RIS or CSV text does not. Rule C would replace characters with U+FFFD and remap C1 values, which invents characters. Neither was needed to stop an exception or an unstorable value. Every value the old decoder decoded into storable text still decodes to the same character. Unicode treats noncharacters as valid in strings (FAQ, "Noncharacters"), so decoding them stays.

**Client callers.** These are all production importers of the shared decoder, direct and transitive. They were found by walking the import graph, and a new test repeats that walk:

| Caller | What it reads | Already decoded? | Effect of the change |
|---|---|---|---|
| `normalizePaperData`, title and abstract. It runs on the main thread, and in the `normalization.worker.ts` Web Worker for batches of more than 10 | Edge: escaped character data for the PubMed title and abstract and the Crossref abstract; the Crossref title as provided. Files and manual entry: plain text | no | stored text: one level, malformed references isolated |
| — keywords | PubMed keywords already decoded at the Edge; keywords from files and manual entry | Edge: yes | stored `keywords`; `raw_keywords` is stored from the Edge value, not from this one |
| — authors | PubMed personal names as written; PubMed collective names decoded at the Edge; Crossref names as provided; files; manual entry | mixed | stored `authors`; `author_provenance` is passed through untouched |
| — journal, MeSH terms, substances | as the source wrote them; escaped XML for PubMed | no | stored text |
| — study type and publication types | joined and structured PubMed types | no | the derived `study_type`; `raw_study_type` and `raw_publication_types` are stored from the Edge values |
| `normalizeAuthorDisplay`, `authorMentionKey`, `authorSearchMatches` and `indexAuthorMentions` in `authorNames.ts`, and `authorIdentity.ts` through them | stored `papers.authors`, identity aliases and typed searches | yes, at import | read time only: Analytics labels, author search, and the mention keys behind identity suggestions; since [Q3 part 3](#author-representation-codeql-q3-part-3), merged on 2026-12-14, those reach it through `interpretAuthorText` and `authorQueryKeys` (`authorSearchMatches` and `indexAuthorMentions` keep no production caller), and the list view's author column through `normalizeAuthorDisplay`. A person's preferred name does not reach it: it is keyed with `authorDisplayKey`, which does not decode. Nothing is stored |
| Not callers | CSV, RIS and BibTeX export (`exportUtils.ts`, `bibtexCodec.ts`); `doiIdentifiers.ts`, `pubmedIdentifiers.ts` and `authorProvenance.ts`; the Edge Functions, which have their own decoder; the list view's former `<textarea>` decoder in `PaperList.tsx`, removed by Q3 part 3 on 2026-12-14 (the list view now reaches the decoder through `normalizeAuthorDisplay`, above) | | none |

PMIDs, DOIs, URLs and years never pass through the decoder. `normalizePaperData` copies them; a DOI only loses a resolver or `doi:` prefix and its case, as before.

**Authors and identifiers.**

- **Provenance** is passed through untouched. It is stored only when it has as many entries as `authors`, and decoding never changes that count. Kind, order, name components, affiliations, author-level identifiers and ORCIDs are untouched, and no author identity or grouping code changed.
- **Display and grouping keys** are computed from stored author strings. They are exactly as before for every string without an `&`, and for every string whose references are all valid and none forms another reference. Across the 1,400-record corpus, every stored author, display label and key is identical under the old and the new decoder. They differ only for a stored name that holds an out-of-range, NUL or unpaired-surrogate reference, or a sequence the old decoder read twice. The key then follows the one-level text. For example, `J&#xF6;rg M&#252;ller &#x110000;`, which the old fallback stored escaped, now keys like `Jörg Müller &#x110000;` and groups with it; `A &amp;lt; B` now keys as `a &lt; b`, no longer as `a < b`. No Production data was read, so how many stored names hold such sequences is unknown; ordinary names hold none. This was judged not to be a material change in grouping, and not to need a product decision.
- **Identifiers.** The article DOI is decoded once, at the Edge, by the unchanged extractor, and never by the client. So `10.5555/Q2A&amp;amp;X` from PubMed is stored as `10.5555/q2a&amp;x`, and `10.1000/456#789` stays a DOI name whose resolver URL is `https://doi.org/10.1000/456%23789`. No export, DOI or PMID module can reach the decoder. The client change leaves provider selection, PMID authority and deduplication unchanged. The Edge change does not, in a few malformed or doubly escaped cases; see [Publication identifiers (001B)](#publication-identifiers-001b).

### Release order (001A)

Vercel deploys the client when the PR merges, and the Edge Function needs its own, separately authorized deploy. An open browser tab keeps the bundle it loaded until it is reloaded, and the app never forces a reload. So all four combinations can occur. Each was run with the real request handler of exact `main` (the old Edge) or of the revision (the corrected Edge, the same as the Draft's) and the real normalization of exact `main` (the old client) or of the revision. The inputs were 42 targeted and 29 adversarial synthetic records, and the 1,400-record ordinary corpus:

| State | Edge | Client | When it occurs | Field checks matching the intended text: targeted, adversarial | Ordinary corpus | Against A |
|---|---|---|---|---|---|---|
| A | `main` | `main` | today | 73 of 111, 21 of 52 | — | — |
| B | `main` | revision | from the Vercel deploy until the Edge deploy | 75 of 111, 42 of 52 | identical to A | 23 better, none worse |
| C | revision | `main` | a tab loaded before the Vercel deploy and still open after the Edge deploy | 112 of 121, 26 of 57 | identical to D | 46 better, 2 worse (Example A) |
| D | revision | revision | the target | 115 of 121, 54 of 57 | 65 Crossref abstracts gain word spaces between touching blocks, as in Q2 | 75 better, none worse |

The totals differ because a record `main` loses counts as one failed check.

- **B is safe.** For every record the corrected client reads `main`'s Edge output at least as well as the old client does. B follows a merge, and lasts until the Edge deploy, indefinitely if that deploy is never authorized.
- **C** is the Draft as first proposed. For ordinary records it equals D. Its two regressions need a single field to hold both a stray `&`, `<` or CDATA section and a reference above U+10FFFF, which no well-formed record does. The stored text is then escaped, not deleted, and nothing is lost. C also stores the old client's cascade of CDATA reference text (`Literal <`), where `main` drops that text altogether. This was judged not material, but it is avoidable. 001A therefore asked that the Edge Function be deployed only after the corrected client had been in Production for at least a day. **Superseded (001B):** nothing makes a stale tab reload, and what it stores stays stored, so revision 001B removed the regression from the Edge output instead; see [Release order (001B)](#release-order-001b).
- **Corrected (001B):** this said that no combination changes an identifier, and that DOIs, PMIDs and URLs are the same in all four. That held for these records, and it holds for the client, which reads no identifier. It does not hold for the Edge; see [Publication identifiers (001B)](#publication-identifiers-001b).

### Independent review: stale tabs, identifiers and the deployed baseline (001B)

Review of revision 001A returned `PAPERLUME_CODEQL_EDGE_TEXT_EXTRACTION_001A_RELEASE_REVISION_REQUIRED`. It accepted the client decoder, its numeric policy, the tests and their oracle, and asked for three corrections. Revision `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001B` makes them:

- **Stale tabs.** State C, the corrected Edge read by a tab that loaded the old client, kept Example A's regression. The only protection was to wait a day before the Edge deploy, but nothing makes a tab reload, and what such a tab stores stays stored. The Edge output now reads the same in both clients; see [What the Edge writes for a stale tab](#what-the-edge-writes-for-a-stale-tab-001b).
- **Identifiers.** "No combination changes an identifier" was too broad. The corrected Edge decoder reads the DOI `10.1000/a&amp;lt;b` as `10.1000/a&lt;b`, no longer as `10.1000/a<b`; see [Publication identifiers](#publication-identifiers-001b).
- **The deployed baseline.** The matrix used `main` as the old Edge without reading what Supabase runs. That is now read; see [The deployed Edge baseline](#the-deployed-edge-baseline-001b).

### What the Edge writes for a stale tab (001B)

**Why the old decoder fails.** A tab opened before the Vercel release keeps `main`'s decoder, which is kept byte for byte, as data, in `fetch-paper-metadata/__tests__/fixtures/staleClientDecoder.main.ts.txt`. It replaces hexadecimal references, then decimal ones, then `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and `&nbsp;`, each pass reading the previous pass's output. When `String.fromCodePoint` throws, it returns the whole field unchanged, and the Edge output has its stray `&` and `<` escaped, so the escapes are stored.

**The reviewer's candidate, measured.** Writing an out-of-range reference with its `&` escaped (`&amp;#x110000;`) makes both decoders read it as the text `&#x110000;`. It and its extensions were measured with the exact decoders on 300,000 generated field contents in each of the three readings, 900,000 fields. "The target" is the approved lexer's reading decoded once by the independent `specDecode`:

| Edge output | The old decoder gives up on the field | Worse than Production | Stores U+0000 or a lone surrogate | Differs from the target | Target changed |
|---|---|---|---|---|---|
| `main`, read by `main`'s client (Production) | 268,608 | — | 248,676 | — | — |
| Revision 001A | 282,327 | 10,083 | 255,795 | 546,299 | — |
| The candidate: `&` escaped above U+10FFFF | 1,344 | 8,464 | 395,326 | 434,985 | 0 |
| … and for U+0000 | 1,344 | 4,796 | 230,715 | 285,730 | 0 |
| … and a hexadecimal reference to `&` written `&amp;` | 0 | 4,796 | 231,118 | 282,856 | 0 |
| … and every reference to `&` written `&amp;` | 0 | 4,796 | 231,118 | 281,926 | 0 |
| … and unpaired surrogates escaped: **revision 001B** | **0** | **3** | **0** | 71,073, all the named cascade below | 0 |

The candidate alone leaves two gaps. Both need adversarial input, and both are the defect class review found:

- **A reference to `&` that builds another reference.** `&#x26;#1114112;` means the text `&#1114112;`. The old decoder's hexadecimal pass turns it into `&#1114112;`, and its decimal pass then reads that and throws. Written `&amp;`, which both decoders read as `&`, the `&` appears only after both numeric passes.
- **Unpaired surrogates.** Without the fallback, the old decoder turns `&#xDC00;` into a lone surrogate, which a `jsonb` insert rejects. Before, the fallback had hidden that in fields that also held an invalid reference. Escaping such a reference needs to know whether a high surrogate's reference is followed directly by a low surrogate's in the output, because that is when the client combines them. A tag the output does not show does not separate them; a word boundary does.

**What remains, and why the Edge cannot remove it.** The old decoder can never return the text `&lt;`, `&gt;`, `&quot;`, `&apos;` or `&nbsp;`. Its `&amp;` pass produces the `&` that the passes after it then read, and every other spelling of `&` is decoded earlier still. Production does the same to such text today. All 71,073 remaining differences are that cascade. The 3 fields worse than Production are one generated content in each reading, where `main` kept such a text only because its own fallback, set off by an out-of-range reference in the same field, returned the field untouched.

**The rule.** It lives in `_shared/xmlText.ts`, the only production file 001B changes. A complete reference is still copied as written, except for three kinds of character reference:

- one to U+0000 or above U+10FFFF has its `&` escaped;
- so does one to a surrogate, unless it is a high half followed directly by a low half, or that low half;
- one to `&` is written `&amp;`.

So no character reference in the output names a value a decoder could reject, and no decoder can assemble one from it.

**What was decoded before decodes the same.** Both decoders that read this output keep those references as text: the client by its numeric rule, the Edge's own decoder by XML 1.0's `Char` rule. Both read `&#x26;` and `&amp;` alike, and both read one reference at a time.

- On the 900,000 fields, the target never changed.
- The function's author fields, which `pubmedAuthors.ts` decodes at the Edge, gave the same text on 300,000 generated author fields, 248,885 of which had a rewritten reference.
- The article DOI and the keywords do not use the lexer.
- The committed lexer equals the measured variant on another 300,000 generated contents, with and without word boundaries.

**Alternatives not taken.**

- **Escaping every numeric reference** would change the target, for example for `&#1;` and `&#xFFFE;`, which the client decodes.
- **Escaping every surrogate reference** would leave `&#55349;&#56320;` as text, where `main` and the target give U+1D400.
- **Pairing by position in the source** would do the same to a pair split by an inline tag.
- **Re-encoding every reference in one canonical form** would be a new representation contract. A version field or a forced reload would be a new protocol. Neither is authorized.
- **Doing it in `metadataText.ts`** would need a second pass over the lexer's output.

### Release order (001B)

The matrix now has six combinations: the four of 001A, and the 001B Edge read by either client. The records are the same as before: 42 targeted, 29 adversarial and the 1,400-record ordinary corpus. "Better" and "worse" compare each field check with Production (A):

| State | Edge | Client | Targeted checks ok | Adversarial checks ok | Against A | Records the Edge loses: targeted, adversarial | Stored records with U+0000 or a lone surrogate: targeted, adversarial | Ordinary corpus |
|---|---|---|---|---|---|---|---|---|
| A | `main` | `main` | 73 of 111 | 21 of 52 | — | 6, 2 | 2, 3 | — |
| B | `main` | revision | 75 of 111 | 42 of 52 | 23 better, none worse | 6, 2 | 2, 0 | identical to A |
| C, 001A | 001A | `main` | 112 of 121 | 26 of 57 | 46 better, 2 worse | 1, 0 | 2, 3 | identical to D |
| D, 001A | 001A | revision | 115 of 121 | 54 of 57 | 75 better, none worse | 1, 0 | 0, 0 | 65 Crossref abstracts gain word spaces |
| C, 001B | 001B | `main` | 113 of 121 | 41 of 57 | 60 better, none worse | 1, 0 | 2, 0 | identical to D |
| D, 001B | 001B | revision | 115 of 121 | 54 of 57 | 75 better, none worse | 1, 0 | 0, 0 | identical to D, 001A, record for record |

The totals differ because a record `main` loses counts as one failed check. The one targeted record lost in every state is a title that is only markup, which is rejected by design. A stored record with U+0000 or a lone surrogate is one that `safe_bulk_insert_papers` would reject, with its batch, by PostgreSQL's documented `jsonb` rules.

- **The two Example A checks** of C, 001A, are ok in C, 001B. On the targeted and adversarial records a stale tab is worse than Production nowhere. That is this differential's result, not a universal one: in the generated-field experiment above, 3 of 900,000 fields are worse, all from the old decoder's named cascade, and review accepted them as non-blocking.
- **Its 16 remaining misses.** Against D, C (001B) misses 16 checks. 9 are the old decoder's named cascade. The other 7 are fields the Edge does not lex: keywords, journal, MeSH terms, substances, study type, personal names and a Crossref title. A stale tab reads those exactly as Production does now.
- **The two stored records** of C (001B) that hold such a character are the same two as in A, and in both the character is in the keywords. The Edge decodes keywords itself and keeps `&#0;` and `&#xD800;` as text, and the old decoder's second decode then produces the characters, as Production's old Edge did directly. That is the keyword path of Q3.
- **The one check ok in C (001B) but not in D** is an adversarial collective name, `Beta &#x110000; &amp; Gamma Group`. The new client decodes that Edge-decoded name a second time (Q3), and the old decoder's fallback happens to skip it.
- **Ordinary records.** Every one of the 1,400 has the same Edge response under 001A and 001B, and the same stored record under either client.

**No waiting period is needed.** With 001B no state is worse than Production on the targeted and adversarial records, and review accepted the 3 generated fields that are worse, all from the old decoder's own cascade, as non-blocking. So neither the order of the two deploys nor the time between them is a correctness mechanism. Merging first and deploying the Edge later remains the plan, because a stale tab still reads `&amp;lt;` as `<` against either Edge, and every reload moves a tab to the target. Time between the deploys is an optional precaution. 001A's "at least a day" is withdrawn.

### Publication identifiers (001B)

**Correction.** 001A said that no combination changes an identifier, with DOIs, PMIDs and URLs the same in all four. That held for its records, none of which had a nested or invalid reference in a DOI. It is true of the client, whose decoder never reads a DOI, PMID or URL. It is not true of the Edge: the Q2 Edge decoder changes some DOIs, by design. Revision 001B changes none, since the DOI does not use the lexer, and all 30 identifier results below are identical under 001A and 001B.

**What was traced.**

- On the Edge: `pubmedArticleIdentifiers.ts` (the article's own DOI, decoded once by `htmlEntities.ts`), `identifierDetection.ts` (`canonicalDoiUrl` and `doiNamesAreEquivalent`), `doiLookup.ts` (PubMed candidates, the Crossref fallback and enrichment) and `index.ts`.
- On the client: `normalizePaperData` (prefix, trimming and lower case), `metadataAttribution.ts` (which requested identifier a result answers) and the `lower(doi)` duplicate index.

Synthetic records under the unregistered `10.5555` test prefix ran through the real handler of `main` and of the revision, then through the client. Revision 001C changes the rows below classed *malformed DOI kept*: such a DOI is now no DOI, and the record keeps its PMID; see [Malformed publication identifiers (001C)](#malformed-publication-identifiers-001c).

| PubMed `ArticleId` | `main` | Revision | Class |
|---|---|---|---|
| Ordinary; `&amp;`; numeric references; `&#x1D400;`; `#` and `?`; SICI `&lt;…&gt;`; two equivalent spellings; two conflicting DOIs; only a cited DOI | DOI, resolver URL, provider, PMID and label | identical | ordinary: unchanged |
| `10.5555/q2b.n&amp;lt;1`, and likewise `&#38;lt;` and `&#x26;#60;` | `10.5555/q2b.n<1`, URL `…n%3C1` | `10.5555/q2b.n&lt;1`, URL `…n&lt;1` | intended correction: the DOI name the XML states |
| `…c&amp;lt;6` and `…c&lt;6` in one record | `…c<6`: one DOI after the cascade | no DOI: two different names | intended correction, under the existing conflict rule |
| `…oor&#x110000;` | the record lost: "Could not find paper metadata" | the record, with the DOI as written | record recovered; malformed DOI kept |
| `…nul&#0;`, `…lone&#xD800;` | a DOI holding U+0000 or a lone surrogate, which a bulk insert rejects; URL `…%00` or `…%EF%BF%BD` | the DOI as written | malformed DOI kept, now storable |
| `…pair&#xD835;&#xDC00;` | U+1D400 | both references as written | XML forbids references to surrogates; malformed DOI kept |
| A keyword or a collective author holding `&#x110000;` | the record lost | the record | record recovered |

For DOI requests:

| Requested DOI | PubMed's record | `main` answers with | Revision answers with |
|---|---|---|---|
| `…n<1` | DOI written `…n&amp;lt;1` | PubMed, PMID 91000203 | Crossref, without the PMID: PubMed's record names `…n&lt;1` |
| `…n&lt;1` | DOI written `…n&amp;lt;1` | nothing: Crossref has no such DOI | PubMed, PMID 91000203 |
| `…kw` | a keyword holding `&#x110000;` | Crossref: the PubMed parse threw | PubMed |
| `…oor` | DOI written `…oor&#x110000;` | Crossref | Crossref |
| an astral DOI (U+1D400) | DOI written `&#xD835;&#xDC00;` | PubMed | Crossref |
| `10.5555/Q2B.E<8`, which Crossref resolves as `…e<8` | enrichment candidate written `…e&amp;lt;8` | Crossref, enriched with PubMed's PMID | Crossref, not enriched |
| ordinary, in upper case, or Crossref only | | unchanged | unchanged |

**What does not change.**

- **The client reads no identifier.** `normalizePaperData` copies the DOI, removing a resolver or `doi:` prefix, trimming it and lower-casing it. PMIDs and URLs are copied.
- **No PubMed record is accepted for a DOI it does not name.** `doiLookup.ts`'s equivalence check is unchanged; it now compares the name PubMed states.
- **PMIDs and PubMed URLs** are unchanged. So are Crossref DOIs, which arrive as JSON and are never decoded.
- **`canonicalDoiUrl`** is unchanged, and encodes whatever name it is given.
- **The duplicate rules** are unchanged: `lower(doi)` in the database, `doiEquivalenceKey` for labels.

**Consequences to know.** A PubMed record whose XML writes its DOI doubly escaped no longer answers for the unescaped DOI, or enriches it. A library holding that paper under the unescaped spelling will not detect it as a duplicate by DOI; the PMID still matches. That is the corrected reading of the provider's data, not a new matching rule.

**Questions for the owner, answered in 001C.**

1. Should an article DOI that still holds a reference the decoder keeps as text (`&#x110000;`, `&#0;`, surrogate references) be stored as written, or treated as no DOI? **Decided: no DOI** (Policy A). The paper and its PMID are kept; see [Malformed publication identifiers (001C)](#malformed-publication-identifiers-001c).
2. Should a doubly escaped provider DOI be repaired? **Decided: no** (Policy B). The XML is decoded exactly once, and literal entity-looking DOI text is kept. The old cascade repaired such DOIs by accident, and would also turn a real `&lt;` in a DOI name into `<`.

Unchanged and outside this work: the client lower-cases a stored DOI with JavaScript's full Unicode `toLowerCase()`, and the database compares `lower(doi)`, while DOI equivalence folds ASCII letters only (DOI Handbook §4.3.4).

### Independent review: DOI authority (001C)

Review of revision 001B returned `PAPERLUME_CODEQL_EDGE_TEXT_EXTRACTION_001B_APPROVED_DOI_AUTHORITY_POLICY_PENDING`. It accepted:

- the lexer and the stale-tab correction;
- the client decoder, with its numeric and surrogate policies;
- the removal of the waiting period;
- the test architecture and the release evidence;
- the deployed baseline. Review also read that baseline itself and found all 14 files matching `main`.

It accepted the 3 generated stale-tab fields that the old decoder's named cascade makes worse as non-blocking. It asked that no zero-regression claim go beyond the targeted differential.

One question was left, and the owner decided it:

- **Policy A, malformed DOI authority.** An invalid numeric character reference in the XML of a PubMed record's own DOI must not become publication identity.
  - The DOI is rejected, not the paper: the PMID and the other metadata are kept.
  - No replacement DOI is made, and no resolver URL is built from it.
  - It is never evidence for a PubMed DOI match or for Crossref enrichment.
- **Policy B, double escaping.** A doubly escaped provider DOI is not repaired or guessed at. The XML is decoded exactly once, literal entity-looking DOI text is kept, and the cascading decoder does not come back.

Revision `PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001C` applies Policy A. Policy B is what 001B already did; 001C keeps it and tests it.

### Malformed publication identifiers (001C)

**Why prose and identifiers fail differently.** A character reference whose value is not an XML `Char` makes the XML malformed. In prose, the shared decoder keeps such a reference as text: the reader sees what the provider sent, and nothing else is lost. A DOI is not only read; it is compared, and kept as text the malformed reference reads exactly like the well-formed spelling of a different DOI name:

| Provider XML | Well formed? | Decoded once | What it states |
|---|---|---|---|
| `10.1000/q2&#x110000;` | no: the reference names no character | `10.1000/q2&#x110000;` | nothing valid |
| `10.1000/q2&amp;#x110000;` | yes | `10.1000/q2&#x110000;` | a DOI name whose suffix holds the literal text `&#x110000;` |

Once decoded, the two are the same string, and `doiNamesAreEquivalent` sees only decoded strings. Before 001C, a PubMed record whose XML held the first could answer a request for the second, a DOI it does not state, and could enrich a Crossref record for it.

**The rule.** `extractPubMedArticleDoi` now judges each own-DOI value on the XML as PubMed wrote it, before decoding. It uses the decoder's own grammar and `Char` rule, through `hasNonCharacterReference` in `htmlEntities.ts`.

- If any own-DOI value holds a character reference to one of these, the record has no DOI: U+0000; another C0 control other than tab, line feed and carriage return; a surrogate; U+FFFE or U+FFFF; or a value above U+10FFFF.
- That holds in decimal and hexadecimal, with any number of leading zeros, and for references of any length.
- Text that another reference produces is never taken for a reference. `&amp;#0;` and `&#38;#x110000;` are well formed, and give the literal DOI text `&#0;` and `&#x110000;`.

| Provider XML | DOI under 001B | DOI under 001C |
|---|---|---|
| `10.1000/a&amp;b` | `10.1000/a&b` | `10.1000/a&b` |
| `10.1000/a&amp;lt;b` | `10.1000/a&lt;b` | `10.1000/a&lt;b` |
| `10.1000/a&#x110000;`, likewise `&#1114112;`, `&#0;`, `&#xD800;` and `&#xDC00;` | the reference as written | none |
| `10.1000/a&#xD835;&#xDC00;` | both references as written | none: XML forbids references to surrogates |
| `10.1000/a&amp;#x110000;` | `10.1000/a&#x110000;` | `10.1000/a&#x110000;` |
| `10.1000/a&amp;#0;` | `10.1000/a&#0;` | `10.1000/a&#0;` |
| `10.1000/a&#x1D400;` | `10.1000/a` followed by U+1D400 | the same |

**What happens to the record.**

- **The paper is kept.** `fetchFromPubMed` drops a record only when it has no title. A rejected DOI makes `doi` and `journal_url` `null`; the PMID, title, authors, abstract, keywords and the rest are read as before. The client stores the paper under its PMID, with no DOI.
- **Several own DOIs.** One malformed value makes the record's own DOI evidence unusable. The result is no DOI, even beside a valid entry, rather than a choice among entries of which one is not a DOI name. Among well-formed values the existing rules hold: equivalent spellings keep the first, and conflicting ones give none.
- **Only the article's own DOI entries are judged.** A malformed PII, or a malformed DOI of a cited work, changes nothing.
- **The DOI lookup.** A record without a DOI is `missing`, so it never answers a DOI request and never enriches a Crossref record. Under 001B the same record was a `match` for the literal DOI its text equalled, which is the collision, and a `mismatch` for any other request. The lookup falls back to Crossref, whose DOI arrives as JSON and is never decoded. For such records the bounded warning is now `doi_pubmed_match=missing`.
- **Nothing stored changes.** The Edge does not write to the database, and `safe_bulk_insert_papers` only inserts: a duplicate is reported, not updated. A paper stored earlier keeps its DOI.

**Not repaired, not guessed at.** `&amp;lt;` stays the literal `&lt;`, as under 001B, and nothing tries to work out whether a provider meant `<`.

**Qualification.** The 30 identifier results of 001B were run again through the real handler and the client:

- 26 are unchanged.
- The 4 malformed own DOIs (`…oor&#x110000;`, `…nul&#0;`, `…lone&#xD800;` and `…pair&#xD835;&#xDC00;`) now give no DOI and no resolver URL. Each record keeps its PMID, title and label.
- Against `main`, the same 16 results differ as under 001B.

29 new results cover the rule: 23 records requested by PMID, and 6 DOI requests.

| Requested DOI | PubMed's record | 001B answers with | 001C answers with |
|---|---|---|---|
| `10.5555/q2c.lita&#x110000;`, which Crossref has | DOI written `…lita&#x110000;` | PubMed, PMID 91000231 | Crossref, without a PMID |
| `10.5555/q2c.litb&#x110000;`, which Crossref lacks | DOI written `…litb&#x110000;` | PubMed, PMID 91000253 | nothing found |
| `10.5555/q2c.litc&#x110000;` | DOI written `…litc&amp;#x110000;` | PubMed | PubMed, unchanged |
| `10.5555/Q2C.LITD&#x110000;`, which Crossref resolves | enrichment candidate written `…litd&#x110000;` | Crossref, enriched with PMID 91000251 | Crossref, not enriched |
| `10.5555/Q2C.LITE&#x110000;`, which Crossref resolves | enrichment candidate written `…lite&amp;#x110000;` | Crossref, enriched | Crossref, enriched, unchanged |
| `10.5555/q2c.two` | own DOIs `…two` and `…two&#x110000;` | Crossref | Crossref, unchanged |

In the three requests that change, 001C answers as `main` does. `main` reached that answer only because its decoder threw on the record, which also lost the record when it was requested by PMID. 001C keeps the record.

**Prose and stale tabs.** The targeted and adversarial records of the matrix were run again, under both clients.

- One field pair changed: the DOI and resolver URL of the targeted record whose DOI is written `10.5555/q2&#x110000;`, which now has neither.
- Its well-formed twin, `10.5555/q2&amp;#x110000;`, is unchanged.
- No title, abstract, author, keyword or other field changed, so the 001B stale-tab and release-order results stand as stated above.

**Limitations.**

- **Other malformed syntax.** The rule covers character references whose value is not a `Char`. Text that is not a reference at all is still kept as written, and so still reads like its well-formed `&amp;` spelling. That includes `&#X41;` with an uppercase X, `&#65` without its semicolon, an entity that XML does not predefine such as `&nbsp;`, and a bare `&`. Such input is not well-formed XML either. Rejecting it would need a broader well-formedness rule for identifiers, which was not authorized.
- **The rule is in the Edge.** A DOI typed by hand or imported from a file is not judged by it.
- **Stored DOIs** were not read, so whether a stored paper holds such a DOI is unknown. Nothing rewrites stored DOIs.

### The deployed Edge baseline (001B)

Read at 07:56 UTC on 2026-11-28, with the repository's Supabase CLI 2.111.0 and only these two read-only calls:

- `supabase functions list --project-ref lioxtgiputfniqbktcsz -o json`, before and after;
- `supabase functions download fetch-paper-metadata --project-ref lioxtgiputfniqbktcsz --use-api --workdir <a new, empty scratch directory>`. With `--use-api`, the source is unbundled on Supabase's side rather than in Docker, and the command writes only into the work directory. The repository was not the work directory.

The two lists were identical in every field of all seven functions, so the reads changed nothing.

| Property | Deployed |
|---|---|
| Project | `lioxtgiputfniqbktcsz` |
| Function | `fetch-paper-metadata`, id `7e682b6d-b91b-4d36-9668-fc40a77b2f27`, ACTIVE |
| Version | 26, a counter: installing `CONSENSUS_API_KEY` on 2026-10-09 moved it from 25 without a redeploy ([deployment.md](deployment.md)) |
| Last deploy | `updated_at` 2026-10-03T06:39:17.032Z, from the PR #335 deploy worktree named in `entrypoint_path`; PR #335 merged as `7f4b2407` |
| Bundle hash (`ezbr_sha256`) | `9176df70b6129ad8d8be5dc0e6b9e3942542bd0c745a333fb4cce54618b53170` |
| Authentication | `verify_jwt` false, as in `supabase/config.toml`; the source checks the caller with `supabase.auth.getUser()`, line 565 of `index.ts` on `main` |
| Import map | none |
| Source | 14 files, each byte-identical to `main` `4c454769` and to `7f4b2407`. They are exactly `main`'s recursive local import closure, with no extra or missing file |
| Remote imports | `https://esm.sh/@supabase/supabase-js@2`, a floating major version, and the line-1 type reference to `https://esm.sh/@supabase/functions-js/src/edge-runtime.d.ts`, unversioned |

Since `7f4b2407`, `main` has changed only Consensus files under `supabase/functions/_shared/`, and none of them is in this closure.

**What this means for the merge.** After the merge, the corrected client talks to this function. Its source is the `main` Edge that the matrix used as the old one, so state B is what users get until an Edge deploy, and B is worse than Production in no targeted or adversarial check. The remote client library carries only authentication and the profile read, not text extraction.

**Rollback artifact.** The download equals `main`'s closure byte for byte, so `git archive 4c454769 supabase/functions` with `supabase/config.toml` is a durable copy of the deployed source. The scratch copy is not kept. A redeploy from it rebuilds the bundle and resolves `supabase-js@2` again at that time, so it restores the source, not necessarily the same bundle hash. No rollback was performed or rehearsed.

**Disposition: `DEPLOYED_EDGE_BASELINE_VERIFIED_WITH_LIMITATIONS`.**

- **Verified:** the project and function identity; the metadata above, as the Management API reports it; source and closure equivalence with `main`; and the authentication configuration.
- **Not verified:** which `supabase-js` 2.x and other remote modules the bundle holds, since the download returns local source only; the hosted runtime and its Deno version; and hosted authentication, since no Production request was made.

None of the limitations affects the merge, for the reason above.

**Superseded (001E).** This read describes version 26. The Edge deploy replaced it with version 27 at 19:01:08 UTC on 2026-11-28, after the v26 source was downloaded and checked again; see [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e).

### Evidence

- **Tests.** Four new suites, 263 tests:
  - `_shared/__tests__/htmlEntities.test.ts` (83): the grammar, one pass, a sweep of XML `Char` boundaries, references of a million digits, and the article DOI through the unchanged extractor;
  - `_shared/__tests__/xmlText.test.ts` (106): the markup grammar, escaping, CDATA, comments, processing instructions, malformed input, word boundaries, the element locator, and bounded work;
  - `_shared/__tests__/pubmedAuthorsText.test.ts` (26): collective names, affiliations, author-level and affiliation-level identifiers, and alignment;
  - `fetch-paper-metadata/__tests__/metadataText.test.ts` (48): the three readings on whole documents, their output through the client's `normalizePaperData`, and source checks that `index.ts` uses them and keeps its request and response bounds.

  The expected values are written by hand from the grammars; none is computed by the code under test. They live in the data-only `_shared/__tests__/fixtures/xmlTextVectors.ts`, so Vitest and Deno read the same vectors. The bounded-work tests count the characters the lexer examines, through an instrumented string. They require at most 12 per input character, and at most twice the work for twice the input. No test measures time.
- **Differential with `main`.** The same handler runs, `main` and the fix side by side:
  - **Targeted cases (42 records, 12 request scenarios).** 8 of the 12 scenarios are identical: OPTIONS, the 401s, the 400s, the 500 for malformed JSON and per-item sanitization. Every field that differs is one of the corrections in the table above, or one of these: the Edge spelling of an incomplete reference (`&amp` becomes `&amp;amp`, which the client decodes back to `&amp`); `raw_keywords` and `author_provenance` holding the text where `main` held a cascaded or invalid value; and five recovered records. The client-normalized `keywords` and `authors` of the cascade cases are unchanged, because the client's own second decode reaches the same value. **Correction (001A):** this comparison ran both Edge versions through the same, unchanged client, and no fixture combined a stray `&` or `<` with an out-of-range reference. That combination is the regression review found; see [Independent review: the Edge-to-client boundary](#independent-review-the-edge-to-client-boundary-001a).
  - **A seeded corpus of 1,400 ordinary synthetic records** (1,000 PubMed, 400 Crossref): references, inline markup, MathML with attributes, structured abstracts, Unicode names, ORCID and institution identifiers, SICI DOIs. 1,335 are byte-identical in the Edge response and in the client-normalized fields. The other 65 are all Crossref abstracts whose JATS blocks touch, and each differs only by single spaces, 226 in all, each between two characters that are not white space. Five of those spaces sit next to a thin space once the client decodes `&#8201;`: the lexer treats a reference as text, not as white space. The result is a cosmetic double space.
- **Negative controls.** 27 weakened copies of the modules, each made by one asserted replacement in a scratch tree, were run through the new suites and the 2,503 existing Edge tests. An unmodified copy passed all of them. Every control failed new tests:

  | Control | New tests failing, of 263 | Existing failing, of 2,503 |
  |---|---|---|
  | A. `main`'s cascading decoder | 49 | 0 |
  | B. `String.fromCodePoint` unchecked | 37 | 0 |
  | C. `main`'s regular expressions in `plainText` / title and abstract / the Crossref chain | 8 / 9 / 7 | 0 / 0 / 0 |
  | D. Decoding before markup is read: title / authors | 5 / 6 | 0 / 0 |
  | E. A literal `<` dropped | 22 | 0 |
  | F. CDATA dropped | 16 | 0 |
  | G. A quoted `>` ending the tag | 10 | 0 |
  | H. Unknown references dropped | 2 | 0 |
  | I. Decoding repeated to a fixed point | 20 | 1 |
  | J. No word boundaries / a space at every tag | 9 / 20 | 0 / 0 |
  | K. An invalid reference throwing | 37 | 0 |
  | L. Provenance pushed for a skipped author | 2 | 1 |
  | M. An affiliation's identifier promoted | 1 | 2 |
  | N. The DOI taken from the abstract | 1 | 1 |
  | O. The title decoded at the Edge as well | 6 | 0 |
  | P. Terminator searches not remembered / the XML size cap raised / the identifier cap raised | 6 / 1 / 1 | 0 / 0 / 0 |
  | Q. A rescan to the end at every `<` | 16 | 0 |
  | R–U. Locator and escaping slips: an empty-element tag opening an element, name prefix matching, tags read inside comments, a stray `&` copied raw | 1 / 1 / 4 / 5 | 0 |

  The existing suites catch only I, L, M and N.
- **Resource bounds.** The size and identifier limits are unchanged: `MAX_IDENTIFIERS` 50, 500 characters per identifier, and `MAX_PUBMED_XML_BYTES` 2 MiB. That guard compares `xml.length`, which counts UTF-16 code units rather than UTF-8 bytes, after `response.text()` has already read the whole body; it is not a streaming size limit. Medians on the development machine (load average about 11) are informational only; the work-bound tests above are what CI runs:

  | Workload | Size ×1 | `main` ms (×1, ×2, ×4) | Fix ms (×1, ×2, ×4) |
  |---|---|---|---|
  | Unclosed `<AbstractText>` tags | 56,000 | 41, 165, 657 | 0.47, 0.72, 1.29 |
  | Unclosed `<ArticleTitle>` tags | 56,000 | 41, 163, 653 | 0.35, 0.68, 1.30 |
  | `<` with no `>` (author field) | 4,000 | 23, 93, 372 | 0.35, 0.63, 0.53 |
  | `<a ` with no `>` (author field) | 12,000 | 70, 278, 1,119 | 0.49, 0.76, 1.21 |
  | A long valid abstract | 224,029 | 0.45, 1.10, 2.05 | 3.28, 4.52, 9.24 |

  At the 2 MiB cap the fix took 13 ms for unclosed `<AbstractText>` tags, 54 ms for unterminated comments, 72 ms for `<` alone and 22 ms for a valid abstract. On valid input it is slower than `main`'s native expressions, but linear. The unchanged author pattern `<Author[^>]*>([\s\S]*?)</Author>` is still quadratic: 24, 93 and 373 ms at 32,000, 64,000 and 128,000 characters; see "Limitations not changed here".
- **Deno.** No Deno is installed on the development machine; the qualification used the local Docker images `denoland/deno:2.1.4` and `public.ecr.aws/supabase/edge-runtime:v1.74.3`, whose `edge-runtime` binary embeds Deno 2.1.4. Every run had no network (`--network none`), so no remote module could be fetched or run.
  - `deno check` (strict) of the function's pure modules (9 on `main`, 11 with the fix), and of `index.ts` with its `esm.sh` import mapped to the repository's installed `@supabase/supabase-js` 2.93.3: 0 diagnostics on `main` and with the fix. Three deliberately injected type errors were all reported, one of them on the real `SupabaseAuthClient` type, so the checker and the client types were live.
  - `deno info`: the function's local closure grows from 14 to 16 modules, adding `_shared/xmlText.ts` and `fetch-paper-metadata/metadataText.ts`.
  - `deno test`: the shared vectors and the runtime facts above, 113 of 113, including `main`'s decoder throwing and cascading under Deno.
- **Supabase Edge runtime.** See [Local Edge runtime run](#local-edge-runtime-run).
- **Suites.** See [Local validation](#local-validation-q2).

### Evidence (001A)

- **Tests.** Three new suites, 220 tests, and a data-only fixture. The 263 Q2 tests and every existing expectation are unchanged.
  - `src/lib/__tests__/decodeHTMLEntities.onePass.test.ts` (146): the supported references, the one-pass list, preserved references, a boundary grid of 34 values in five spellings each, surrogate pairs at the range edges, every invalid reference before and after every valid one, scientific text, 20,000 generated inputs, and bounded work;
  - `src/lib/__tests__/decodeHTMLEntities.callers.test.ts` (35): every field `normalizePaperData` decodes, the identifier fields it must not touch, provenance pass-through, author display, search and grouping keys, the RIS, NBIB, EndNote, CSV and BibTeX parsers followed by normalization, the Web Worker message path, and the import-graph walk;
  - `supabase/functions/fetch-paper-metadata/__tests__/edgeClientDecoding.test.ts` (39): Examples A to D through the real Edge adapters and the client, the Edge representation of each, CDATA text, mixed valid and invalid references, scientific text, PubMed authors and provenance, the article DOI, the old Edge's recorded output read by the corrected client (state B), and the remaining second decode of keywords and collective names.

  Expected text is written by hand, or comes from `src/lib/__tests__/fixtures/clientEntitySpec.ts`. That fixture imports nothing from the decoder. It holds the contract as vector tables and as `specDecode`, a scanner written without regular expressions and without the decoder's digit arithmetic. The generated-input test compares the decoder with that scanner. The work-bound tests count operations instead of timing them: exactly one `replace` per call; at most two pattern executions per `&` plus one; at most 7 decimal or 6 hexadecimal digits read from a reference that is too large, however long it is; and the same added work for every further copy of a repeated input.
- **Negative controls.** 19 weakened copies of the client modules were built in scratch trees, each by asserted replacements, as were the 27 Edge controls of Q2, re-applied unchanged. Each was run through the 4,254 focused tests: the new suites, the Q2 suites, every Edge suite, and the client's normalization, author, provenance, import, export and worker suites. The unmodified copy passed all 4,254. Every control failed:

  | Control | Failing, of 4,254 | Of which in the new suites | Failing in the 4,034 tests that existed before 001A |
  |---|---|---|---|
  | `main`'s cascading decoder restored | 85 | 85 | 0 |
  | The whole-field fallback restored | 34 | 34 | 0 |
  | `String.fromCodePoint` unchecked | 46, and 2 suites fail to load | 46 | 0 |
  | Decoding repeated to a fixed point | 45 | 44 | 1 |
  | `&nbsp;` support removed | 21 | 17 | 4 |
  | Decimal / hexadecimal references removed | 75 / 91 | 73 / 81 | 2 / 10 |
  | Unknown names deleted | 7 | 7 | 0 |
  | Undecodable numeric references deleted | 64 | 64 | 0 |
  | The Edge's CDATA text left unescaped | 16 | 8 | 8 |
  | Tags stripped after decoding | 23 | 20 | 3 |
  | Bare `&` and `<` dropped, as if every input were escaped Edge text | 15 | 11 | 4 |
  | An extra decoding stage for the title and abstract | 18 | 17 | 1 |
  | Provenance decoded | 4 | 3 | 1 |
  | The DOI decoded | 2 | 2 | 0 |
  | Digit accumulation without its bound | 1 | 1 | 0 |
  | Lone surrogates decoded | 28 | 28 | 0 |
  | Surrogate pairs rejected | 27 | 27 | 0 |
  | NUL decoded | 12 | 12 | 0 |

  Ten of the client controls pass every test that existed before 001A. All 27 Edge controls still fail, each at least as many tests as in Q2.
- **Differential.** The four-way runs are summarized under [Release order](#release-order-001a). The scores under Q2, 73 of 111 on `main` and 112 of 121 for the Draft, were reproduced exactly; the revision scores 115 of 121. The nine misses Q2 attributed to the client are resolved or classified individually:

  | Case and field | Before | Intended | Revision | Status |
  |---|---|---|---|---|
  | E-cascade, title | `<i> is escaped` | `&lt;i&gt; is escaped` | as intended | resolved |
  | F-surrogate, keyword | a lone surrogate | `bad &#xD800; surrogate` | as intended | resolved |
  | X10-invalid-ref, Crossref abstract | `bad &#x110000; ref and A &amp; B` | `… A & B` | as intended | resolved |
  | F-controls, keywords | NUL, U+0001, U+FFFE | each reference as written | NUL as written; U+0001 and U+FFFE decoded | partly: the client's second decode, under its wider numeric rule |
  | D-nested, keyword | `R&D` | `R&amp;D` | `R&D` | remains: second decode |
  | D-nested, collective author | `A & B Group` | `A &amp; B Group` | `A & B Group` | remains: second decode |
  | E-cascade, keywords | `<tag>`, `<5`, `<` | `&lt;tag&gt;`, `&lt;5`, `&#60;` | unchanged | remains: second decode |
  | E-cascade, collective author | `The <Alpha> Consortium` | `The &lt;Alpha&gt; Consortium` | unchanged | remains: second decode |
  | H-unknown, keyword | U+00A0 for `&nbsp;` | `&nbsp;x …` as written | unchanged | remains: second decode, with the client's `&nbsp;` |

  Each remaining miss comes from the one stage this revision keeps: `normalizePaperData` decoding keywords and collective names that the Edge already decoded. All of them occur on `main` too. The adversarial records add three misses of the same kind, and the extra decoding is visible in two of them only because the old client's fallback hid it: a keyword and a collective name holding `&#x110000;` together with an escaped reference. `main` loses those records entirely, at its Edge decoder. Removing that stage needs a Q3 decision, because the same field also carries file and manual input that does need decoding.
- **Ordinary records.** Across the 1,400-record corpus, swapping the client changes nothing under either Edge: 28 of 28 scenarios and every field, author display label and grouping key are identical.
- **Where the old and new decoders disagree.** `main`'s decoder and the revision's were run on 200,000 generated strings built from reference fragments, complete references and author-name pieces. They disagreed on 86,540. Every one of them holds a reference to NUL, a surrogate or a value above U+10FFFF, or an ampersand reference immediately followed by the rest of another reference. Author display labels and grouping keys differ on exactly the same strings. This ran in a scratch harness, because the old decoder is not kept in the repository.
- **Resource bounds.** Besides the counted tests, median times of 7 runs at ×1, ×2, ×4 and ×8 grew between 7.8 and 11.8 times over ×8, which is linear; quadratic work would grow 64 times. Measured on the development machine at a load average near 18, so the times themselves are informational:

  | Workload, ×1 | ×1 / ×8, revision | ×1 / ×8, `main` |
  |---|---|---|
  | A long valid abstract, 1,325,000 characters | 23 / 220 ms | 15 / 164 ms |
  | `&amp;` 25,000 times | 3.2 / 26 ms | 1.8 / 14 ms |
  | `&#x110000;` 25,000 times | 2.7 / 23 ms | 1.7 / 15 ms |
  | Valid and invalid mixed, 1,375,000 characters | 26 / 305 ms | 11 / 114 ms |
  | One reference of 250,000 nines | 0.10 / 0.79 ms | 0.31 / 2.5 ms |
  | One reference of 250,000 zeros, then `65` | 0.89 / 7.5 ms | 0.23 / 1.8 ms |
  | An unterminated run of 250,000 digits | 0.82 / 6.4 ms | 0.92 / 7.2 ms |
  | 250,000 bare `&` | 0.40 / 3.3 ms | 15 / 119 ms |

  The callback makes valid-heavy input slower than `main`'s native replacements, but a real abstract of a few thousand characters takes well under a millisecond. The quadratic author and record patterns of the Edge are unchanged and stay on the Edge backlog.
- **Deno.** No Edge source changed in the revision: the 16 modules of `fetch-paper-metadata`'s closure are byte-identical to the Draft's, so the Deno 2.1.4 check and test runs and the Edge runtime run below still apply to them. They were not repeated. The new Edge-side test suite runs in Vitest only. A strict `tsc` pass over the Edge modules and all Edge suites, the new one included, reported 0 diagnostics; CI does not type-check `supabase/functions/**`.

### Evidence (001B)

- **Tests.** 143 new tests and 8 changed expectations, all in the Edge suites:
  - `_shared/__tests__/xmlText.test.ts`, 89 more. They cover the 27 hand-written vectors of the new rule, in `DECODER_NEUTRAL_VECTORS`; 21 rewritten references, each of which decodes exactly as before in both decoders; 27 references that are still copied as written; 3 more decoding rows; and 11 bounded-work tests, one of which checks that a 100,000-digit reference's value is read only a few digits deep;
  - `_shared/__tests__/pubmedAuthorsText.test.ts`, 5 more: collective names holding each rewritten kind decode at the Edge exactly as before;
  - `fetch-paper-metadata/__tests__/staleClientCompatibility.test.ts`, 18, new. It tests state C with `main`'s decoder, byte for byte: the suite checks the fixture's git blob hash (`d2d9b39e`), compiles it with TypeScript and swaps it into the real `normalizePaperData`. It covers Example A in all three fields, the 001A representation that made it fail, the other references the old decoder read differently, the named cascade that remains, and 4,000 generated contents per field. The fixture is data, not a source file: committed as `staleClientDecoder.ts`, it was the code CodeQL alert 6 reports, and the pull request's analysis raised alert 19 (`js/double-escaping`, high) on it. Dismissing that alert or excluding tests from scanning was not authorized, and nothing may import that decoder, so it is now a `.ts.txt` file;
  - `fetch-paper-metadata/__tests__/identifierQualification.test.ts`, 31, new: the article DOI, its resolver URL and its stored form for each case above, several own DOIs, matching, the DOI lookup's choice of provider, and the client's labels.

  **Changed expectations.** Eight tests asserted the Edge representation of `&#x110000;`: Example A in four fields and Example C in two in `edgeClientDecoding.test.ts`, a Crossref row in `metadataText.test.ts`, and the "copied as written" vector of `xmlTextVectors.ts`. Each now expects `&amp;#x110000;`. The stored text the same rows assert is unchanged, and no other expectation changed.
- **Failing before, passing after.** With 001A's `xmlText.ts` put back, 62 of the 4,397 focused tests fail, 54 of them new; with 001B none fails. In the matrix, the two Example A checks of state C move from worse than Production to ok.
- **Negative controls.** The 19 client and 27 Edge controls of 001A were rebuilt on 001B, and 20 new controls target it, each made by asserted replacements in a scratch tree. The 4,397 focused tests ran in every tree. The unmodified tree passed all of them, with no timeout, and every control failed:

  | 001B control | Failing, of 4,397 | In new tests | In changed tests | In unchanged tests |
  |---|---|---|---|---|
  | 001A's `xmlText.ts` (failing before) | 62 | 54 | 8 | 0 |
  | References above U+10FFFF copied | 32 | 24 | 8 | 0 |
  | U+0000 copied | 10 | 10 | 0 | 0 |
  | References to `&` copied | 13 | 13 | 0 | 0 |
  | Only hexadecimal references to `&` rewritten | 8 | 8 | 0 | 0 |
  | Surrogates copied | 20 | 20 | 0 | 0 |
  | Surrogate pairs escaped too | 8 | 7 | 0 | 1 |
  | Removed markup separating a pair | 3 | 3 | 0 | 0 |
  | A word boundary not separating a pair | 1 | 1 | 0 | 0 |
  | A high half at the end not settled | 10 | 10 | 0 | 0 |
  | Later output not settling a pending high half | 8 | 8 | 0 | 0 |
  | Every numeric reference escaped | 33 | 24 | 1 | 8 |
  | CDATA text escaped twice | 27 | 3 | 0 | 24 |
  | Entity references escaped as well | 62 | 14 | 5 | 43 |
  | The lexer's output read again, `&amp;#` turned back into `&#` | 62 | 51 | 8 | 3 |
  | A long reference taken to be out of range by its length | 2 | 2 | 0 | 0 |
  | No early stop when reading a value | 1 | 1 | 0 | 0 |
  | The article DOI decoded twice | 13 | 9 | 0 | 4 |
  | Conflicting own DOIs accepted | 2 | 1 | 0 | 1 |
  | Every PubMed candidate accepted for a DOI | 12 | 5 | 0 | 7 |

  The 001A controls still fail. Each Edge control fails at least as many tests as in Q2. Each client control fails at least as many as in 001A, except one: the restored whole-field fallback now fails 27 tests, not 34, because Example A no longer reaches that fallback, which is the point of this revision. "No early stop" was the one control the first run did not catch, because reading every digit again changes no result and is still linear; the digit-read test above was added for it.
- **Differential.** See [Release order (001B)](#release-order-001b) and [Publication identifiers (001B)](#publication-identifiers-001b). The 001A scores reproduce exactly: 73 of 111 and 21 of 52 on `main`, and 115 of 121 and 54 of 57 for the target. The nine misses Q2 attributed to the client keep their 001A statuses: three resolved, one partly resolved and five remaining, all of the five the second decode of Q3. 001B changes none of them in state D. In state C it moves X10-invalid-ref, the Crossref abstract, from a miss to ok.
- **Resource bounds.** Besides the counted tests, median times at ×1, ×2, ×4 and ×8 grew between 6.3 and 10.0 times, which is linear. On reference-heavy hostile input 001B takes up to five times as long as 001A, because each such reference is written separately: 22 ms for 2,000,000 characters of `&#x110000;`. A valid abstract of 9,900,000 characters takes 64 ms against 51 ms. The development machine's load average was about 4.
- **Deno and the Edge runtime.** The images `denoland/deno:2.1.4` and `public.ecr.aws/supabase/edge-runtime:v1.74.3` were already on the machine, so nothing was pulled. Docker was started for these runs and stopped afterwards, and every container ran with no network.
  - **`deno check`** (strict): 0 diagnostics for the pure modules (9 on `main`, 11 on 001A and 001B) and for `index.ts` with `supabase-js` 2.93.3 from the repository. Three injected type errors were all reported, one on the real `SupabaseAuthClient` type.
  - **`deno info`**: `fetch-paper-metadata` keeps its 16 local modules. No other function's closure holds `xmlText.ts` or `metadataText.ts`, so no other function is affected.
  - **`deno test`**: 139 of 139, covering the four vector tables and the stale-tab, author-invariance and runtime properties.
  - **The Edge runtime** ran the real handler of `main` and of 001B on 25 request scenarios: the targeted, adversarial and identifier sets. Every status, handler header and body equalled the Node run's. The two versions differed in the same 346 result fields as in Node. The only database read was `profiles.pubmed_api_key` for the synthetic user, and there were no boot errors.

### Evidence (001C)

- **Scope.** Two production files change:
  - `_shared/pubmedArticleIdentifiers.ts`, which holds the rule;
  - `_shared/htmlEntities.ts`, which gains the shared `characterOf` check and `hasNonCharacterReference`.

  `xmlText.ts`, `metadataText.ts`, `index.ts`, `doiLookup.ts` and every client file are unchanged. The extractor's comment no longer describes the old sequential decoder.
- **Tests.** 78 new tests, 8 changed expectations and 1 extended test, in four suites:
  - `htmlEntities.test.ts`: the predicate against the decoder's own rule and the `Char` oracle, with leading zeros, long runs and text produced by other references;
  - `pubmedArticleIdentifiers.test.ts`: the table above, every malformed class, several own DOIs, other identifiers and cited DOIs;
  - `identifierQualification.test.ts`: the resolver URL, the stored DOI, matching, the lookup's provider and enrichment, the client's labels, and that every other field of the record is what the same record gives with a well-formed DOI;
  - `edgeClientDecoding.test.ts`: the well-formed twin.

  **Changed expectations.** Each one asserted the DOI of a malformed own DOI:
  - in `htmlEntities.test.ts`, the out-of-range and NUL rows;
  - in `edgeClientDecoding.test.ts`, the invalid-reference row;
  - in `identifierQualification.test.ts`, the four malformed rows, now no DOI, and two match rows, now `missing` instead of `mismatch`. The collision itself was a `match`; the new tests cover it.

  The extended test adds a malformed entry to the several-own-DOIs check. No other expectation changed.

  **Test hygiene.** The stale-tab suite used to compile main's decoder from its data fixture and run it when the module loaded, before the test that checks the fixture's blob hash. Changed bytes would have run first, and the other tests would have used them. Since `b0901d71` the hash is checked before compiling. A fixture changed to throw if run showed the difference: before, it ran; now the hash check stops the suite and names the wrong blob.
- **Failing before, passing after.** With 001B's `pubmedArticleIdentifiers.ts` put back, 35 of the 4,489 focused tests fail: the 27 new tests of the rule and the 8 changed ones. With 001C, none fails.
- **Negative controls.** Built like 001B's, each from one asserted replacement in a scratch tree, and run on the 4,489 focused tests. The unmodified tree passed all of them, and every control failed:

  | 001C control | Failing, of 4,489 | New | Changed or extended | Unchanged |
  |---|---|---|---|---|
  | 001B's extractor (failing before) | 35 | 27 | 8 | 0 |
  | The check removed | 35 | 27 | 8 | 0 |
  | The decoded text judged instead of the XML | 13 | 12 | 1 | 0 |
  | A malformed entry dropped and the rest used | 2 | 1 | 1 | 0 |
  | A malformed DOI throwing | 37 | 27 | 9 | 1 |
  | Only values above U+10FFFF rejected | 35 | 30 | 5 | 0 |
  | Its own pattern, with lowercase hexadecimal digits only | 24 | 21 | 3 | 0 |
  | Any reference rejected | 51 | 33 | 1 | 17 |

  The earlier controls on the two changed files were rebuilt where 001C moved their anchors, and still fail. With 001B's count in brackets:
  - `main`'s cascading decoder: 91 (81);
  - unchecked `String.fromCodePoint`: 68 (60);
  - unknown references dropped: 2 (2);
  - decoding to a fixed point: 36 (35);
  - an invalid reference throwing: 68 (60);
  - the DOI decoded twice: 14 (13);
  - conflicting own DOIs accepted: 3 (2).

  Every PubMed candidate accepted for a DOI now fails 9 rather than 12. Three of its 001B catches were records whose DOI is now none, so the match rule no longer sees them; the extractor controls above catch them.

  The lexer and client controls were not run again, because `xmlText.ts`, `metadataText.ts` and the client are unchanged.
- **The decoder is unchanged.** `decodeHTMLEntities` now calls the shared `characterOf`. On 2,000,000 generated inputs, under two seeds, it returned exactly what 001B's decoder returns. On every one of those inputs, `hasNonCharacterReference` agreed with an independent BigInt oracle of the grammar.
- **Handler runs.** The real handler of `main`, 001B and 001C ran in Node on two sets of synthetic records, and the results went through the client: the matrix's 25 request scenarios and the 7 of the 001C identifier set. Between 001B and 001C exactly 69 result fields differ:
  - the DOI and resolver URL of the 18 PMID results whose own DOI is malformed;
  - the three DOI requests above whose answer changes provider.
- **Deno and the Edge runtime.** These ran offline, in the local images `denoland/deno:2.1.4` and `public.ecr.aws/supabase/edge-runtime:v1.74.3`. Nothing was pulled, and every container ran with no network. Docker was started for these runs and stopped afterwards.
  - **`deno check`** (strict): 0 diagnostics, for 11 pure modules and for `index.ts` with `supabase-js` 2.93.3. Three injected errors were all reported, one of them on the real `SupabaseAuthClient` type.
  - **`deno info`**: `fetch-paper-metadata`'s closure is the same 19 modules as under 001B, 16 of them local. No other function's closure holds either changed file.
  - **`deno test`**: 157 of 157. That is 001B's 139 run against the 001C tree, and 18 for the rule, among them the decoder differential and the lookup's decisions.
  - **The Edge runtime** ran the handler of `main`, 001B and 001C on the 32 scenarios. Every status, handler header and body equalled the Node run's, and 001B and 001C differ in the same 69 fields. The only database read was `profiles.pubmed_api_key` for the synthetic user, and there were no boot errors.

### Local Edge runtime run

The real request handler ran in the local Supabase Edge runtime image `public.ecr.aws/supabase/edge-runtime:v1.74.3` (Deno 2.1.4), once from `main` and once with the fix, in a container with no network.

- **Source.** `index.ts` and its whole closure were the committed files, byte for byte (SHA-256 of `index.ts`: `a7949580…` on `main`, `971db63c…` with the fix).
- **What was stood in for.** Only two things, both outside the repository:
  - a `deno.json` beside a scratch entry mapped the `esm.sh` client import to a local stub, and the line-1 type reference to an empty file. Without it the runtime cannot build the graph offline; it reported exactly that boot error, on both versions alike;
  - the entry installed synthetic PubMed E-utilities and Crossref routes as `fetch` and then imported the real `index.ts`. Any other URL threw.
- **How it was driven.** A scratch main service forwarded each request to a fresh user worker, with CPU limits of 1 s soft and 2 s hard, and sent the 12 request scenarios of the Node run to itself over the container's loopback interface.
- **Result.** For both versions every status, handler header and response body equalled the Node run's: OPTIONS 200 with the CORS headers; 401 without authorization and with an unaccepted token; 400 for an empty array, a non-array and 51 identifiers; 500 for a body that is not JSON; per-item rejection of a non-string, a blank and a 501-character identifier; and the data requests.
  - The only additions were the runtime's own `date`, `vary` and `transfer-encoding` headers.
  - Inside the runtime, `main` and the fix differ in exactly the same 168 result fields as in Node.
  - The only database read was `profiles.pubmed_api_key`, filtered by `user_id` equal to the authenticated synthetic user. The only upstream calls were to the synthetic routes. There were no boot errors.

This exercises the handler's own auth branches and its real provider, parsing and response code, but not GoTrue or the real client; see "Not verified" below.

### Local validation (Q2)

On the code commit `dfdb6249` (tree `f904888c`), in the repository checkout on 2026-11-27:

- **Install and audits.** `npm ci`, then `npm ls --all` with no problem. `npm audit` found 0 full and 0 production findings. `package.json` and `package-lock.json` are unchanged.
- **Lint and types.** Lint reports 0 errors and the same 18 warnings, none in a changed file. The three typechecks pass.
- **Vitest.** 280 files and 9,768 tests passed, against 276 and 9,505 on `main`; the difference is the four new files and their 263 tests.
  - An earlier full run on the same code failed 7 tests in five heavy UI suites, while macOS's storage service held the load average near 45. The JSON report carried no assertion message for them.
  - Those five files then passed 157 of 157 on their own, and the run above passed everything.
- **Focused suites, 1,381 tests**, all passing:
  - the four new suites;
  - the PubMed and Crossref author suites, article identifiers, identifier detection, publication types and ORCID;
  - the DOI lookup and wiring checks, and the Crossref request and upstream privacy suites;
  - the client's `normalizePaperData` and decoder suites;
  - the CSV security (111), RIS integrity (150) and BibTeX integrity (114) suites, with the BibTeX codec and round-trip suites.
- **Builds and the extension.** `npm run build` and `npm run build:extension` pass. `npm run test:extension:browser` passes 30 of 30. `npm run package:extension` writes an archive that matches `dist-extension/` byte for byte.
- **Build comparison.** `main` and this commit were built from clean `git archive` trees, with one fresh `npm ci` and the same placeholder environment.
  - All 18 artifacts of the web build, the extension build and the packaged extension are byte-identical, including the entry chunk `index-CkZVpW5O.js` and the archive `0feb935d…`.
  - The entry chunk's set of URL hosts is the same, 19 hosts, so no browser network destination, auth call or database call changed.
  - `package.json`, `package-lock.json`, `supabase/config.toml` and both Vite configurations are byte-identical.

### Local validation (001A)

On the revision's code commit `dcec01f6` (tree `ab6a9b7d`), in the repository checkout on 2026-11-27, with the development machine's load average between 8 and 34 from unrelated processes:

- **Install and audits.** `npm ci`, then `npm ls --all` with no problem. `npm audit` found 0 full and 0 production findings. `package.json` and `package-lock.json` are unchanged.
- **Lint and types.** Lint reports 0 errors and the same 18 warnings, none in a changed file. The three typechecks pass. A separate strict `tsc` pass over the Edge modules and suites, which CI does not type-check, reported 0 diagnostics.
- **Vitest.** 283 files and 9,988 tests passed, on the first run, against 280 and 9,768 on the Draft; the difference is the three new files and their 220 tests.
- **Previous releases.** The CSV security (111), RIS integrity (150), BibTeX integrity (114), BibTeX codec (155) and round-trip (51) suites pass with unchanged counts, and no export module can reach the decoder. An export of an unchanged stored record is therefore unchanged. A newly imported record can legitimately store different text, which a later export then carries.
- **Builds and the extension.** `npm run build` and `npm run build:extension` pass. `npm run test:extension:browser` passes 30 of 30. `npm run package:extension` writes an archive that matches `dist-extension/` byte for byte.
- **Build comparison.** `main`, the Draft head `35d3a1bd` and this commit were built from clean `git archive` trees, with one fresh `npm ci` and the same placeholder environment.
  - `main` and the Draft: all 18 artifacts byte-identical, as under Q2.
  - The Draft and this commit: 15 of the 18 are byte-identical, among them the CSS, every other chunk and all extension artifacts, the packaged archive included. Three differ: the entry chunk, `+607` bytes (`+326` gzipped); the normalization Web Worker, `+561` bytes (`+295` gzipped), which carries its own copy of the decoder; and `dist/index.html`, which only names the new entry chunk.
  - Built once more without minification, the entry chunk differs only in the decoder module and in the worker's new file name, and the worker only in the decoder. The minified entry chunk differs throughout only because the minifier assigns local names differently.
  - Across all JavaScript, the URL hosts (18), RPC names (37), table names (26), the storage bucket and the Edge Function names invoked are the same.
  - `package.json`, `package-lock.json`, `supabase/config.toml`, `vercel.json` and both Vite configurations are byte-identical.

### Local validation (001B)

On the code commits `afad0846` and `fac71caf` (tree `0e34b388`; the second changes only the stale-tab suite and its fixture), in the repository checkout on 2026-11-28, with the development machine's load average between 4 and 13:

- **Install and audits.** `package.json` and `package-lock.json` are unchanged. A fresh `npm ci` in a clean tree passed, `npm ls --all` reports no problem, and `npm audit` finds 0 full and 0 production findings.
- **Lint and types.** Lint reports 0 errors and the same 18 warnings, none in a changed file. The three typechecks pass. A strict `tsc` pass over 19 Edge modules and suites, which CI does not type-check, reported 0 diagnostics.
- **Vitest.** 285 files and 10,131 tests passed on the first run, against 283 and 9,988 on 001A; the difference is the two new files and the 143 new tests.
- **Previous releases.** The CSV security (111), RIS integrity (150), BibTeX integrity (114), BibTeX codec (155) and round-trip (51) suites pass with unchanged counts.
- **The extension.** `npm run test:extension:browser` passes 30 of 30.
- **Build comparison.** The Extension-qualified commit `72ba7279`, the 001A head `c32309ac` and `afad0846` were built from clean `git archive` trees, with one fresh `npm ci` and the same placeholder environment. All 18 artifacts of the web build, the extension build and the packaged extension are byte-identical across the three, among them the entry chunk `index-D9nthVvX.js`, the normalization worker and the archive `0feb935d…`. Between `72ba7279` and this commit, nothing under `src/`, `extension/`, `public/` or `scripts/` changed, and neither did the package files, the Vite configurations, `vercel.json`, `index.html` or `supabase/config.toml`.

### Local validation (001C)

On the code commits `cedf0b76` (tree `a54245e1`) and `b0901d71` (tree `22cf3ab3`; the second changes only the stale-tab suite), in the repository checkout on 2026-11-28:

- **Packages.** `package.json` and `package-lock.json` are unchanged. `npm audit` finds 0 full and 0 production findings.
- **Lint and types.** Lint reports 0 errors and the same 18 warnings, none in a changed file. The three typechecks pass. The strict `tsc` pass over the Edge modules and suites now covers 20 files, and reports 0 diagnostics.
- **Vitest.** 285 files and 10,209 tests passed on the first run on each of the two commits, against 285 and 10,131 on 001B; the difference is the 78 new tests.
- **Builds and the extension.** Since 001B, nothing has changed under `src/`, `extension/`, `public/` or `scripts/`. Neither have the package files, the Vite configurations, `vercel.json`, `index.html` or `supabase/config.toml`. So 001B's build comparison and the Extension qualification of `72ba7279` still apply.

### CodeQL (Q2)

The change removes the expressions the five alerts point at: the single-pass `<[^>]+>` removals in `plainText`, the title, the abstract and the Crossref chain, and the replacement sequence in `decodeHTMLEntities`. It adds no code of either kind: the decoder is one `replace` with a callback, and the lexer reads the input once. That is what makes it correct, not a way of hiding a pattern from the query. The only `replace` calls added are the decoder and a three-character escape of CDATA text.

**Alert 19 (001B), on the pull request only.** The first 001B push added `main`'s client decoder as a test fixture, byte for byte, so that the stale-tab state runs against the real thing, and CodeQL reported it as `js/double-escaping` (high), the pattern of alert 6, in `fetch-paper-metadata/__tests__/fixtures/staleClientDecoder.ts`. No shipped code held it. The fixture is now data (`staleClientDecoder.main.ts.txt`) that the suite verifies by its git blob hash and compiles at test time; the alert was neither dismissed nor suppressed, and the CodeQL configuration is unchanged.

**001C** adds no replacement. `hasNonCharacterReference` only reads its input, with the decoder's own expression, and returns a boolean.

**Alert 6 (001A).** It is `js/double-escaping` at `src/lib/decodeHTMLEntities.ts` lines 13–20 on `main` `4c454769`: the chain of `.replace` calls in which `&amp;` becomes `&` before `&lt;` and the others are replaced, so a `&` one replacement produces is unescaped again. Its one instance was on `refs/heads/main`, where it was open until the merge. That chain is gone: the client decoder is now one `replace` whose callback decodes each reference of the input once, plus a lookahead that only reads the original input. Q3 is not complete because the alert may close: the second decoding of fields the Edge already decoded, the list view's decoder and the HTML-sink guard remain.

If the analysis of `main` after a merge closes alerts 2–6 and 8, 4 would remain open (1 and 16–18, group Q4). That is a projection: only that analysis can close them, and closing them would still not show that the deployed function changed.

**Result after the merge.** CodeQL's JavaScript and TypeScript analysis of `main` `d5074ee9`, created at 15:07:12 UTC on 2026-11-28, reported 4 results, down from 10; its Python and Actions analyses reported none. Alerts 2, 3, 4, 5, 6 and 8 are closed as fixed at that time, and alerts 1, 16, 17 and 18 (group Q4) are open, as projected. No alert was dismissed, and the scanner configuration was not changed. Alert 19 existed only on the pull request and was fixed there. Re-read at 19:39 UTC the same day, after the Edge deploy: 4 open on `main` (1, 16, 17 and 18), 0 open Dependabot alerts and 0 secret-scanning alerts. These are source results. The alerts closed when CodeQL analysed `main`'s source, almost four hours before the Edge deploy, and the deploy changed no alert. That the corrected code also runs in Production is established separately, by the releases below.

### Deployment (Q2)

**Done on 2026-11-28, under separate authorization.** The merge and the frontend release are recorded under [Merge and frontend release (001D)](#merge-and-frontend-release-001d), and the Edge deploy under [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e). The Edge task carried out the plan with two differences. The deployed variables were not listed by name, because reading secrets was not authorized; the signed-in requests succeeded, and the handler does not run without `SUPABASE_URL` and `SUPABASE_ANON_KEY`. And the signed-in checks called the function directly and stored no paper, instead of importing one.

The plan, as written before the merge, when this work authorized no deploy:

- **Order.** Merge, let Vercel deploy the corrected client, and then, separately authorized, deploy the Edge Function. Since 001B neither the order nor the time between them is needed for correctness, and 001A's one-day wait is withdrawn; see [Release order (001B)](#release-order-001b). The client half needs no Supabase step. Reverting the merge commit would redeploy the old client through Vercel, but it would not touch a deployed Edge Function.
- **Scope.** `fetch-paper-metadata` is the only function whose closure contains the changed modules: no other function imports `htmlEntities.ts`, `pubmedAuthors.ts`, `pubmedArticleIdentifiers.ts` or the two new files. So exactly one function needs a deploy. `verify_jwt = false` stays, because the function verifies the caller itself with `getUser()`.
- **Baseline (001B).** `DEPLOYED_EDGE_BASELINE_VERIFIED_WITH_LIMITATIONS`. The deployed function is v26, last deployed on 2026-10-03 from PR #335; its 14 files are byte-identical to `main`'s closure. Its bundled remote modules and the hosted runtime were not visible to the reads. See [The deployed Edge baseline](#the-deployed-edge-baseline-001b). Until then this said `DEPLOYED_EDGE_BASELINE_NOT_VERIFIED`.
- **Before a deploy.**
  - Read the deployed version.
  - Download its source again with `supabase functions download fetch-paper-metadata --use-api` into a scratch work directory, and compare it file by file with `main` at the deploy commit. Keep it as the rollback artifact.
  - Confirm the project reference and that the required variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` exist, by name only.
- **Deploy.** Deploy that one function from a clean checkout of the merged commit. Then download the new version, check that it is exactly the 16-file closure, byte for byte, and check that its version and update time moved.
- **Afterwards.** Check OPTIONS, a 401 without authorization, and one signed-in import of a PMID and of a DOI with the acceptance account.
- **Rollback.** Redeploy the downloaded artifact. Reverting the Git commit alone does not roll back a deployed function.
- **Dependencies.** `supabase-js` comes from `https://esm.sh/@supabase/supabase-js@2`, a floating major version resolved when the function is bundled. A clean `npm audit` says nothing about it. The type check above used 2.93.3 from `package-lock.json`, and the runtime run used a stub; which version the deployed bundle holds is unverified. That pinning risk is separate work and unchanged here.

### Merge and frontend release (001D)

Recorded on 2026-11-28 for the merge of the same day. Items marked "reported" come from the 001D execution report and were not repeated; the merge, deployment, alias and workflow identities were re-read at 19:39 UTC. Independent review accepted the merge and the frontend release as `PAPERLUME_CODEQL_EDGE_TEXT_EXTRACTION_001D_MERGED_FRONTEND_ACCEPTED`.

- **Merge.** `d5074ee9e86bb2127e58c76d53e7ddc401715e9e`, at 15:05:34 UTC (GitHub's merge time; the commit itself records 15:05:33), with parents `4c454769961ae2c1226f602501d52765746b4219` and `fedf5e6cee31f165aa9be16b80cb0938be70105c`, the approved head. Its tree, `7e9dcccfbeb410f03cb960db0d00858212c4ea37`, is the head's. It is a regular merge commit, made by one `gh pr merge --merge --match-head-commit` after a fail-closed guard had re-read the approved state. Branch protection on `main` was met, not bypassed: the required `validate` and `db-tests` checks had passed under `strict`, the one review thread was resolved, and the rules apply to administrators too. The source branch was kept, at `fedf5e6c`.
- **Production.** `dpl_29Pc8WuVquKqmCJqcPMo9NJFohoc`, a Git deployment of `main` at `d5074ee9`, was created at 15:05:37.821 UTC and READY at 15:06:01.080 UTC. All four Production aliases moved to it at 15:06:01 UTC: `app.paperlume.app`, `paper-whisperer-62.vercel.app`, `paper-whisperer-62-peachys-projects-4596e52a.vercel.app` and `paper-whisperer-62-git-main-peachys-projects-4596e52a.vercel.app`. Re-read at 19:39 UTC: still READY, still the newest Production deployment, and still carrying all four.
- **Served code** (reported). With the `VITE_VERCEL_*` values that Vercel inlines set equal, the served entry chunk `index-Cq8HAknn.js` matched a local build of the reviewed tree in the qualification's token comparison (735,220 tokens, no mismatch), and is 607 B larger than the previous release's, as the local builds are. The normalization Web Worker `normalization.worker-p5dSlFUs.js` is byte-identical to the local build; it changed too, because it carries the decoder. The decoder extracted from each of the two passed the committed decoder suites, 155 of 155 tests, where the decoder served before the merge failed 47. A signed-out Production smoke test passed 17 of 17 checks. This qualifies the served code, not a signed-in session: no complete authenticated application end-to-end test was run.
- **CI on `main`.** The push runs of `d5074ee9` all passed on their first attempt: Validate `46158021753` (Vitest 285 files, 10,209 tests; lint 0 errors, 18 warnings), DB Tests `46158021742` (pgTAP 34 files, 4,151 tests), Extension `46158021701` (30 of 30 browser tests) and CodeQL `46158021488` (all three analyses). The test counts are reported. E2E is not run on push.
- **E2E on the reviewed head** (reported). In the `E2E (local)` run `46152492499` on `fedf5e6c`, `e2e-evidence` passed all 51 tests. Of the 293 tests in `e2e-local`, 288 passed on their first attempt, and 5 failed once and then passed on Playwright's retry, so the run succeeded. Those five are CI reliability findings, not first-pass successes, and none is in code this change touched:
  - `mobile-selectors.spec.ts:943`: the Keywords dialog is still present 5 s after Escape (line 965);
  - `paper-comparison.spec.ts:436`: the traffic watch records `POST …/rest/v1/rpc/get_keyword_options` (line 472);
  - `touch-tablet-ux.spec.ts:664`, `:1259` and `:1320`: the Radix popper wrapper is still visible 5 s after Escape (lines 681, 1277 and 1342).
- **Security.** CodeQL closed alerts 2–6 and 8; see [CodeQL (Q2)](#codeql-q2).
- **Supabase** (reported). The merge changed no hosted function: all seven matched the pre-merge read in every field, and `fetch-paper-metadata` stayed at version 26. From 15:06 to 19:01 UTC Production was therefore in state B, the old Edge with the corrected client, which [Release order (001B)](#release-order-001b) qualified.

### Edge release and hosted acceptance (001E)

Recorded on 2026-11-28 for the deploy of the same day. Everything below except the identities re-read at 19:39 UTC comes from the 001E execution report, whose redacted evidence is kept outside the repository, and was not repeated. Independent review accepted the release as `PAPERLUME_CODEQL_EDGE_TEXT_EXTRACTION_001E_PRODUCTION_ACCEPTED`, with `PAPERLUME_CODEQL_Q2_PRODUCTION_REMEDIATION_COMPLETE` as the technical disposition of Q2.

- **Deploy.** One forward deployment of `fetch-paper-metadata` alone, from 19:01:02 to 19:01:10 UTC, exit 0, not retried: `supabase functions deploy fetch-paper-metadata --project-ref lioxtgiputfniqbktcsz --no-verify-jwt --workdir <scratch git archive of d5074ee9>`, with Supabase CLI 2.111.0 and its default Docker bundling. The work directory was an isolated `git archive` of `d5074ee9`'s `supabase/config.toml` and `supabase/functions`, not a checkout, and the repository's own project link was neither used nor changed.
- **Hosted identity.** Function `7e682b6d-b91b-4d36-9668-fc40a77b2f27` moved from version 26 to version 27: ACTIVE, `verify_jwt` false, no import map, bundle hash (`ezbr_sha256`) `628957d5a3e9bdb6fd713af0ce1c50652201a0b512c81311edd6a9900e3c2860` (was `9176df70…`), `updated_at` 2026-11-28T19:01:08.823Z. Re-read at 19:39 UTC: unchanged.
- **Hosted source.** `supabase functions download fetch-paper-metadata --use-api`, into a new, empty scratch directory, returned exactly the 16-file closure of `index.ts` at `d5074ee9`, every file byte-identical. Against version 26's 14 files, `_shared/xmlText.ts` and `fetch-paper-metadata/metadataText.ts` are new and four modules changed. This establishes the hosted source, not the bundled remote modules (below).
- **Other functions.** The six other functions matched in every field before and after the deploy, read by the CLI and by the Supabase connector, and none of their closures contains a changed module. Re-read at 19:39 UTC: unchanged.
- **Hosted behaviour.** The same 12 requests ran one after another against version 26 just before the deploy and against version 27 just after it, signed in as the dedicated acceptance account where a request needed it. Each run was scored against a local replay of the version expected to answer: the real handler of `4c454769` or of `d5074ee9`, in edge-runtime with the real `supabase-js`, on the same saved provider responses. Both runs passed 111 of 111 checks.
  - **Seven authentication and request-contract cases:** the CORS preflight; a request with no `Authorization` header and one with an invalid bearer token, each 401; an empty list and 51 identifiers, each 400; a list of only invalid items, answered with five per-item rejections and no provider call; and no `Authorization` with an empty list, 401, so authentication still runs before validation. Each answer was byte-identical across the two versions.
  - **Five public records,** checked at PubMed and Crossref first: PMIDs 33301246 and 40303148, the second with `<i>` and `<sub>` markup and the references `&#x3b2;`, `&#x2009;` and `&gt;`; DOI `10.1038/s41586-020-2649-2`, which PubMed answers through PMID 32939066; and DOIs `10.5194/essd-12-3269-2020` and `10.1002/met.283`, which PubMed does not find, so Crossref answers. Identifiers, source attribution, titles, authors in order with their ORCIDs, journal and year matched the providers; the PubMed titles and abstracts were also checked against an independent XML parser, and every body against the replay. Four of the five responses were byte-identical across the two versions.
  - **The intended difference.** For `10.1002/met.283`, whose JATS abstract runs `Abstract</jats:title><jats:p>A…` with the two blocks touching, version 26 returned "AbstractA framework…" and version 27 "Abstract A framework…": one space at a block boundary, as the replay predicted and as was declared before the deploy. It is the only difference seen, and no material regression was observed in these cases.
  - **Not observed live.** No provider record with a malformed reference or a DOI collision was found, and none was made. Those cases remain qualified offline, by the evidence of 001B and 001C, whose 32 synthetic handler scenarios were run again before the deploy in edge-runtime with the real `supabase-js`.
- **Authentication and privacy.** The owner signed in to the dedicated acceptance account. No service-role key stood in for a user, and no account was created or credential changed. Besides validating the caller's token, the function's only data access was its ordinary, caller-scoped read of that account's own profile. No direct database query was made, and no paper or other application record was created, imported, changed or deleted. The sign-in, and the local-scope sign-out that revoked the session at the end, wrote the usual Auth session records. No credential, token or raw authenticated request is recorded here.
- **Rollback.** None of the rollback triggers declared before the deploy fired, and no rollback was made. The prepared rollback was a source redeploy, with the same command and `supabase/config.toml` (`verify_jwt = false`), of `4c454769`'s 14 closure files, which equal the version 26 download byte for byte; `git archive 4c454769` reproduces them. It was rehearsed locally (bundled with edge-runtime v1.74.2, booted and type-checked), not run on Production. Such a redeploy creates a new version and a new bundle hash and resolves `esm.sh` again, so an exact restore of the version 26 bundle is not established; the CLI offers no way to reactivate an old bundle. The scratch artifacts may be purged, so the durable recovery source is the pinned Git commit.
- **Remote modules and runtime.** `https://esm.sh/@supabase/supabase-js@2` resolved to `@supabase/supabase-js@2.119.2` at 18:16 UTC and again 43 s before the deploy, and both sources bundled, booted and type-checked against it locally. That makes 2.119.2 the likely version in version 27's bundle, but it is not established, because the download returns source only. The CLI pins edge-runtime v1.74.2 for local bundling. The hosted runtime's version is not visible: the responses name only `supabase-edge-runtime`. The unversioned type-only reference to `@supabase/functions-js/src/edge-runtime.d.ts` now resolves to `functions-js@2.119.2`, whose type graph pulls `openai@7.60.0` types with 8 modules that do not resolve. Bundling ignores the reference; it breaks only local `serve`-style booting.
- **Release state.** The deploy moved Production from state B to state D, the corrected Edge with the corrected client. A tab loaded before the frontend release and still open runs the old client, and sees state C until it reloads. 001B qualified that state, and its 3 of 900,000 generated fields that the old decoder's named cascade makes worse stay accepted as non-blocking; see [Release order (001B)](#release-order-001b). This does not claim that no input can be worse.

### Not verified (Q2)

- **Production, before the merge.** Until the merge, no Production data was read, no Production function was invoked, and nothing was deployed. No real PubMed or Crossref record was fetched; all inputs were synthetic. The release tasks then deployed the change and called the function with five real records; see [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e).
- **The managed runtime.** The hosted Edge runtime's version, and so its Deno version, were not read; the local runs used Deno 2.1.4. After the deploy this is still so: the hosted responses name only `supabase-edge-runtime`. The CLI's pinned local edge-runtime is v1.74.2.
- **Real authentication.** Before the merge, `getUser()` and `supabase-js` were stood in for, locally, by a stub that accepts one synthetic token; GoTrue's token validation did not run. The handler's own auth branches did run, and its auth code is unchanged. The Edge acceptance then exercised hosted authentication: both versions refused a missing and an invalid token with 401 and accepted the acceptance account's requests.
- **End to end.** No complete authenticated application end-to-end test was run in Production. The frontend check was signed out, and the Edge acceptance called the function directly, as the acceptance account, without importing or storing a paper.
- **Malformed provider input in Production.** The malformed-reference and DOI-collision cases were not observed live; they rest on the offline evidence of 001B and 001C.
- **The Crossref format** of the REST API's `abstract` string is inferred from the deposit guide and the fixtures, not from a published response schema.
- **Stored data (001A).** No stored record was read, so how many stored author names hold the sequences whose grouping key changes is unknown. Nothing rewrites stored records.
- **Open tabs.** How long tabs stay open on a stale bundle was not measured. Since 001B a stale tab stores worse text than Production in no targeted or adversarial check, and in 3 of 900,000 generated fields, which review accepted as non-blocking. No release step depends on the measurement.
- **The deployed bundle (001B).** The deployed function's source was compared with `main`. Its bundled remote modules, the hosted runtime and hosted authentication were not. For version 27 (001E), the source was compared with `d5074ee9` and hosted authentication was exercised; its bundled remote modules and the hosted runtime still were not. `supabase-js` 2.119.2 is the candidate, not an observation.
- **Platform secrets at the deploy (001E).** Earlier deploys re-stamped the update time of the `SUPABASE_*` secrets that the platform injects. Whether this one did was not checked, because reading secrets was not authorized. No secret was set.
- **Stored DOIs (001C).** No stored record was read, so whether a stored paper holds a DOI with a reference to no character is unknown. Nothing rewrites stored DOIs.
- **PostgreSQL (001A).** That NUL and unpaired surrogates fail a `jsonb` insert is taken from the PostgreSQL documentation; no local database ran during the revision.

### Limitations not changed here

- **Repeated decoding (Q3).** The client decoder now decodes once and isolates malformed references, but keywords and collective names are still decoded twice, at the Edge and in `normalizePaperData` ([Q3 part 2](#acquisition-decode-once-and-pre-enrichment-keywords-codeql-q3-part-2), merged on 2026-12-01, decodes them once for new imports); the list view decoded the first three author names a third time with HTML's own rules; and `normalizeAuthorDisplay` decodes stored names again at read time. [Q3 part 3](#author-representation-codeql-q3-part-3), merged on 2026-12-14, replaced the list view's decoder with that one read-time reading and stopped grouping, identity name terms and search from reading its result again. The read-time reading stays, since whether a stored name is escaped or literal text cannot be told from the row, and other author renderings are unchanged; see [Limitations not changed here (Q3 part 3)](#limitations-not-changed-here-q3-part-3).
- **CSV list columns.** The CSV parser splits the authors, keywords, MeSH and substances columns at `;` before anything is decoded, so a reference inside one of those values is cut in two. The parser is unchanged.
- **Doubly escaped provider text.** The old cascade turned a provider's doubly escaped `&amp;lt;` into `<`. It now stays one level escaped, `&lt;`, which is what the source says. The owner decided that DOIs are not repaired either (001C).
- **Malformed reference syntax in a DOI (001C).** Only references whose value is not a `Char` make a DOI malformed. Text that is not a reference at all, such as `&#X41;`, `&#65` without its semicolon, `&nbsp;` or a bare `&`, is still kept as written; see [Malformed publication identifiers (001C)](#malformed-publication-identifiers-001c).
- **Stale tabs and named references (001B).** A tab still running the old decoder turns `&amp;lt;` into `<` whatever the Edge sends, as Production did until the corrected client was released on 2026-11-28. The fields the Edge does not lex (keywords, journal, MeSH terms, substances, personal names and Crossref titles) reach such a tab exactly as they reach Production. In the keyword path, the old decoder's second decode can still produce U+0000 or a lone surrogate from `&#0;` or `&#xD800;` (Q3).
- **Quadratic author patterns.** The author patterns of `pubmedAuthors.ts` (`<Author…>…</Author>`, affiliations, identifiers) and the record patterns of `pubmedArticleIdentifiers.ts` keep their lazy `[\s\S]*?` form, which can cost quadratic time on a hostile record within the 2 MiB cap. That was measured for unclosed `<Author>` tags above. They were kept character for character to preserve the author projection and the DOI rules.
- **Keywords with markup** are still skipped, because the keyword pattern takes text-only elements, although the DTD allows `%text;` and MathML there.
- **Other abstracts.** `OtherAbstract` elements, translations and plain-language summaries are still joined into the abstract, because selection was not changed.
- **No nesting check.** In input that is not well-formed, a `<` that happens to form a complete tag (`x<y>z`) is still taken as markup.
- **Line endings** are not normalized as XML would, and attribute values are not read.
- **Crossref titles** are passed on with their markup, as before.

### What remains

Q2 is complete, in `main` and in Production. The guarded deploy of `fetch-paper-metadata`, which this list named first, was made on 2026-11-28; see [Edge release and hosted acceptance (001E)](#edge-release-and-hosted-acceptance-001e). The correction of the client decoder that alert 6 points at is complete too, within its narrow part of Q3. Neither is full project security remediation. Each item below is separate work, and none of it is part of this change:

- **The rest of Q3:** keywords and collective names decoded twice, which [Q3 part 2](#acquisition-decode-once-and-pre-enrichment-keywords-codeql-q3-part-2) decodes once, in the client, for imports made since its merge on 2026-12-01; the list view's `<textarea>` decoder and read-time decoding of stored author names, which [Q3 part 3](#author-representation-codeql-q3-part-3), merged on 2026-12-14, made one reading; the guard against HTML sinks, which [Q3 part 4](#html-sink-protection-codeql-q3-part-4), merged on 2026-12-16, added; and the CSV parser's splitting of list columns at `;` before decoding, described under "Limitations not changed here" above.
- **CodeQL group Q4**, alerts 1, 16, 17 and 18. Corrections merged on 2026-12-26 as PR #413, and CodeQL's analysis of the merged commit closed the four alerts; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).
- **Linear author and record patterns** for PubMed XML, with an equivalence proof for the author projection and the DOI rules.
- **Pinning the Edge `supabase-js` import**, and reading which version the deployed bundle holds: 001B read version 26's source only, and for version 27 2.119.2 is the candidate, not an observation. The unversioned type-only reference, whose type graph now pulls `openai@7.60.0` types that do not resolve, needs the same work.
- **A wider well-formedness rule for identifiers**, if the owner wants one: only references whose value is not a `Char` make a DOI malformed today; see [Malformed publication identifiers (001C)](#malformed-publication-identifiers-001c).
- **Stale tabs.** A tab loaded before the frontend release runs the old client until it reloads (state C). Its accepted differences are recorded under [Release order (001B)](#release-order-001b) and "Limitations not changed here" above.
- **E2E runtime reliability**, as listed under RIS record integrity, plus the five tests that needed a retry on this PR's head; see [Merge and frontend release (001D)](#merge-and-frontend-release-001d). Three further findings:
  - **`account-deletion.spec.ts:46`, an intermittent failure on PR #378** (recorded on 2026-11-29). In `E2E (local)` run `46183863926`, attempt 1 on 2026-11-28 (`e2e-local` job `141099281612`), 292 tests passed and this one failed: on its first execution and on both retries, with "Test timeout of 30000ms exceeded" at line 123, `await page.waitForURL(/\/auth$/, { timeout: 60_000 });`. One owner-approved re-run of the failed job, attempt 2 on 2026-11-29 (job `141264667894`), had 292 passed, 1 flaky and 0 failed. The account-deletion test passed, and the local lifecycle reported "account-deletion E2E verified: disposable account fully removed". The flaky test was the known `touch-tablet-ux.spec.ts:664`, which passed on its retry. The root cause is undetermined. Playwright's 30-second per-test timeout (`playwright.config.ts`) is shorter than the 60 seconds the navigation wait asks for: a possible timeout-budget mismatch, not a proven cause. No application or test source was changed, and the docs-only PR was accepted with this as a non-blocking reliability finding. No Production account-deletion defect was established, and the passing re-run does not show that the underlying cause was corrected.
  - **`e2e-evidence`: the post-run database check found a paper that should have been removed** (recorded on 2026-11-30). In the scheduled `E2E (local)` run `46411295877` on `main` at `2a9d1493` (`e2e-evidence` job `141822599549`), and in PR #380's run `46420202502`, attempt 1 (`e2e-evidence` job `141853096959`), all 51 browser tests passed, and then the authoritative post-run check of the database failed the same way: `SR-E2E Metformin trial` was still in the owner's library. One owner-approved re-run of the PR's failed job, attempt 2 (job `141913643860`), passed: 51 tests and the post-run check. A third sighting followed on 2026-12-02, in PR #383's run `46951512931`, attempt 1 (`e2e-evidence` job `143713814601`), with the same error line after 51 passed tests; one owner-approved re-run, attempt 2 (job `143782283266`), passed with all five post-run checks. A passing re-run is not a fix. In all three failing jobs the error lists the six expected papers plus `SR-E2E Metformin trial`, no test was retried, and no trace or server log was kept. The post-run check must not be weakened to make the lane pass. The investigation `PAPERLUME-PAPER-DELETION-RELIABILITY-001A` reproduced locally, with artificial barriers, how a deletion can be lost, and corrected the test's synchronization, merged as PR #384 (`414586c6`, 2026-12-04) and released; the cause of these three failures is still not proven. See [Paper deletion reliability](#paper-deletion-reliability).
  - **Three tests that needed a retry on PR #383's final head** (recorded on 2026-12-04). In `E2E (local)` run `47301609393` on `ef9ce936` (`e2e-local` job `144934263278`), 294 tests passed on their first attempt and 3 failed once and then passed on Playwright's retry, so the run succeeded: `mobile-selectors.spec.ts:943` "Add Papers → Projects — reopening leaves no stale overlay" and "Filters → Keywords — reopening leaves no stale overlay", each at line 965 (the dialog was still present after Escape), and `touch-tablet-ux.spec.ts:1320` (Edit Paper autofocus), at line 1342 (the popover was still visible after Escape). The owner accepted them for that release only; no causal link to the Worker change was demonstrated. The Keywords and Edit Paper cases had already needed a retry on PR #377's head; see [Merge and frontend release (001D)](#merge-and-frontend-release-001d). They are not repaired, and the specs were not changed.
- **Superseded Dependabot pull requests.** PRs 351–354 were closed without merging on 2026-12-26; see [Superseded Dependabot pull requests](#superseded-dependabot-pull-requests-closed-2026-12-26).

## Edit Paper write integrity (CodeQL Q3, part 1)

**Status: merged and live in Production** (`PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B`, revised by `-001C`, merged and released by `-001D` on 2026-11-30; see [Merge and release (Q3 part 1)](#merge-and-release-q3-part-1)). The read-only audit of the rest of Q3, `PAPERLUME-CODEQL-Q3-NORMALIZATION-BOUNDARIES-001A` (2026-11-29), traced how metadata text moves between the import paths, the database and the screen, and found three defects in how Edit Paper saves. Independent review confirmed them in the committed source and approved fixing them first. Review of the fix (001B) approved it in substance and returned it for two corrections, both about a Save that fails after part of it was stored; revision 001C makes them, see [Independent review: failed Saves (001C)](#independent-review-failed-saves-001c). The change is client-only: no migration, RPC, trigger or Edge Function changed, and nothing needs deploying apart from the frontend. No CodeQL alert points at this code, so no alert count changes.

### What was wrong in Edit Paper

- **Every Save re-split authors and keywords (F01).** The form shows each list as one string joined with `", "`, and Save split that string again at every comma, even when only Notes had changed. An author stored as `Müller, Jan`, the form every CSV, BibTeX, RIS, NBIB and EndNote import stores, came back as two authors, `Müller` and `Jan`. A PubMed collective name holding a comma split the same way, and so did a keyword such as `Neoplasms, Experimental`. Because the author array then differed from the stored one, `updatePaper` replaced the structured author provenance with manual entries, losing any ORCID and the collective/personal distinction, and the trigger `papers_clear_author_identity_links_on_authors_change` deleted the paper's author-identity links. The provenance design (2026-08-17, `migration-history.md`) assumed the dialog resubmits the same array for an unrelated edit; for a name holding a comma it did not.
- **An abstract that had not loaded was saved as `null` (F02).** The paper list does not carry the abstract, so the dialog reads it on demand, cached under `queryKeys.papers.abstract(paperId)` with `staleTime: Infinity`. Save sent `abstract: draft || null` whatever that read's state, so a Save while it was loading, after it failed, or after a duplicate merge cleared the abstract. The merge case was deterministic: `merge_exact_duplicates` fills a missing abstract on the kept paper (`COALESCE`), but the merge never invalidated that key, so the dialog read the cached `null`.
- **Every column was written from the snapshot taken at open (F16).** A Save wrote every field as it stood when the dialog opened, so it overwrote any newer value written elsewhere in a field the user never touched.
- **Tags and Projects were always replaced.** The same applied to the assignments: `set_paper_tags` and `set_paper_projects` replaced both sets on every Save.

### The Edit Paper fix

- **Only what changed is written** (`src/lib/editPaperDraft.ts`, new). Each editing session takes a baseline: the text the form showed when it opened. Save sends a field only when the value the old Save would write from the draft differs from the value it would write from that baseline. An untouched field is absent from the write, so a stored list is never rebuilt from the form's text, and a field edited and then restored is absent too. A genuine edit is converted exactly as before: lists split at commas, empty text becomes `null`, Year goes through `parseInt`, and Dashboard still canonicalizes edited keywords through the synonym pool, now only when keywords were edited. A deliberately cleared field is sent as `null`, an emptied list or Tag/Project set as `[]`. Tags and Projects compare as sets, so order does not count as a change. A Save with nothing changed makes no request and just closes the dialog.
- **One session per opened paper** (`EditPaperDialog.tsx`). The draft is seeded when the dialog opens on a paper, or moves to another one, and a new object for the same paper no longer resets it. A Save that finishes after its dialog was closed no longer closes a newer one, and an AI analysis that finishes late no longer writes into another paper's draft.
- **A failed Save is written again.** A failed Save may have stored part of its writes, so its fields become unconfirmed: the next Save writes them again from what the form shows, even where that equals the opening value. A list the user did not edit is written from its stored array, never re-split from the text. The same applies to a session opened while a Save of the same paper was still in flight: its form shows that Save's optimistic row, so if that Save fails, the next Save writes what the form shows. An author list is first checked against the stored row, and a keyword list written back this way is not canonicalized; see [Independent review: failed Saves (001C)](#independent-review-failed-saves-001c).
- **The abstract is never written unless it is known.** It is pending until read, failed if the read fails (the field then says so and offers Retry), or loaded. While it is not loaded, the field cannot be edited and Save omits it; the rest of the form stays usable. The first trustworthy read becomes the session's baseline, and a later read, such as a background refetch, never touches the draft. A cached value that contradicts the row's `has_abstract` (a `null` next to `has_abstract: true`) is re-read once rather than trusted; a value read during the session wins over the list's flag. An invalidated cached value is never used. A read that is paused (offline, or a retry held while the tab is hidden) counts as running: it is waited for, and never fired again in a loop. The AI organization suggestions wait during the first load of a paper that has an abstract, and during any re-read of a cached value, whatever the list's `has_abstract` says. A failed read still releases them, as before.
- **A duplicate merge refreshes the kept paper's abstract** (`useDeduplication.ts`). After a successful merge the kept paper's exact abstract key is invalidated, in single-group and merge-all runs alike. A failed merge changes no cache entry. The discarded papers' entries are left to `gcTime`, as a deleted paper's are: those ids no longer exist, and invalidating them would make any mounted reader re-read a deleted row.
- **Unchanged:** `updatePaper`'s boolean result and its callers, the RPCs and the database. A genuine author edit still replaces provenance in the same `papers` UPDATE, and the trigger still clears the paper's identity links; collective names are still never linked automatically. What 001C changed inside `updatePaper` is described in the next section.

### Independent review: failed Saves (001C)

Review of 001B (`PAPERLUME_CODEQL_Q3_EDIT_BOUNDARY_INTEGRITY_001B_REVISION_REQUIRED`) approved the changed-fields design, the abstract states, the merge invalidation, the session lifecycle and the tests, and found two related defects, both after a Save that stored part of its writes and then failed. `updatePaper` makes up to three separate writes: the `papers` UPDATE, `set_paper_tags` and `set_paper_projects`. After a failure the client rolled its cache back to what it showed before the Save. That is not a database rollback.

- **R01, a restored author list was silently left out.** 001B deliberately skipped an author list the user restored to its opening text after a failure, because writing the old names could pair them with the provenance the failed attempt had stored. Then the Save could succeed and close while the database still held the failed attempt's authors. For example: authors and Tags edited, the UPDATE commits, `set_paper_tags` fails, the user restores the authors, saves, and the dialog closes, but the changed authors stay stored.
- **R02, caches stayed stale.** The failure path returned before any of the invalidations a success makes. So after the UPDATE committed and a setter failed, the list showed the old values, the paper's abstract cache could keep the replaced text (`staleTime: Infinity`, and `has_abstract` was still `true` for both), the author-identity cache still listed links the trigger had deleted, and a Tag set that committed before Projects failed was missing from the membership caches.

What 001C does:

- **Each write's outcome is recorded** (`usePaperMutations.updatePaper`, with `classifyWriteFailure` in the new `src/hooks/papers/writeOutcome.ts`). A write either committed, was rejected, or is uncertain. Rejected means the database refused it, so nothing was stored: the answer carries a SQLSTATE the statement itself raised, such as a constraint, a permission or a statement timeout, or one of PostgREST's request, schema or JWT codes. Uncertain means it may have committed: no answer at all (postgrest-js reports a dropped request with an empty code), a gateway error, a lost connection, a server error, or PostgreSQL's 40003. The rule is narrow on purpose: calling a committed write "rejected" would leave a stale value trusted, while calling a rejected one "uncertain" only costs a refetch.
- **After a failure the caches show what is stored (R02).** The cache is rolled back, then the values known to be stored are put back on the row: the paper columns if the UPDATE committed, and the Tag set if it committed before Projects failed. Every cache a committed or uncertain write affected is refreshed, the same ones a success refreshes: the paper lists and counts, the paper's exact abstract key, the author-identity dataset when the authors changed, and the Tag/Project membership caches. A write that was rejected, or never reached, refreshes nothing, so a refused first UPDATE still leaves an exact rollback and no extra requests. One exception: if this update cancelled a list refresh still owed for an earlier write, it issues that refresh again, so a later failure cannot silently drop it (`usePaperCacheHelpers.cancelQueries` now reports whether the list owed one). After an uncertain UPDATE that carried the abstract, the cached row stops carrying an abstract, so Edit Paper reads it again instead of treating an older value as known. The dialog's draft does not depend on any of this: a refetch never changes what the user typed. A session opened after the list has refetched takes the stored values as its baseline. One opened before that takes the row as the cache shows it: stored values where they are known, the previous ones where an uncertain write left them unknown. The error toast and the `false` result are unchanged.
- **A restored author list is reconciled, never skipped (R01).** The dialog now writes back an unconfirmed author list the user restored to its opening text, as the exact array it was stored as, never re-split from the text. After any failed update that carried authors, `updatePaper` does not trust the loaded list for that paper's next author write: it first reads the stored `authors` through the user's own client, with the `user_id` filter and RLS. If they already are the submitted array, as when the failed UPDATE did not commit, `authors` is left out of the UPDATE, so the names, their provenance (an ORCID included) and the identity links stay exactly as they are. If they differ, as when it committed, the array is written with rebuilt manual provenance in the same UPDATE, as for any author edit. If the read fails, nothing at all is written: the Save fails with "Couldn't save the authors", the dialog stays open with every edit, and saving again retries the read. The read runs after the Save's optimistic update, so a session reopened while it is out opens on the Save's row, as during the writes, and a rollback after it returns the row to the authors the read found. The read is made only then. An ordinary Save, a Notes-only Save included, reads nothing, and one successful author write ends the check for that paper. The check follows every failure, a rejected one included: one narrow read is cheaper than trusting an error classification the client cannot prove complete.
- **What a restoration does not recover.** Provenance rebuilt for restored names is honest manual provenance, the same as for any typed author edit: it does not bring back the ORCID, affiliations or personal/collective structure the source supplied, and the identity links the failed attempt's change deleted stay deleted. Nothing is restored from a cached snapshot. A restored collective name therefore has `kind: "unknown"`, like a typed one, so the database's refusal to resolve a mention to a person, which applies only to `kind = 'collective'`, no longer covers it; that refusal itself is unchanged.
- **Keywords written back after a failure are not canonicalized (section 7 of the review).** The same path wrote back an unconfirmed keyword list as its stored array, and Dashboard then ran it through the synonym pool and the case-insensitive de-duplication meant for edits. A stored keyword the pool maps (`Heart Attack` with a synonym for `Myocardial Infarction`) or two spellings it would merge (`COVID-19`, `covid-19`) would have been written back as a different list. The dialog now marks such a list (`keywordsAsStored`), and `prepareEditPaperUpdate` writes it exactly as stored and drops the marker. Keywords holding commas were already kept whole. A typed keyword edit, and a retry of one, are canonicalized as before. `raw_keywords` is not written by Edit Paper and is unchanged.
- **Unchanged:** no transaction spans the three writes, and no RPC, trigger, migration or Edge Function changed.

### Evidence (Q3 part 1)

- **Tests.** The suites run the real dialog, the real `useAbstract` on a real `QueryClient`, `prepareEditPaperUpdate` (the step Dashboard's Save runs; `Dashboard.editPaperSave.test.ts` pins that call), `updatePaper` and `useDeduplication`. Only the Supabase client is replaced, by a stateful fake. The fake reproduces the provenance CHECK, the identity-link trigger and the merge's abstract rule, and refuses an UPDATE naming a column `papers` does not have, as PostgREST does. Since 001C a write in it can also fail after committing (a lost answer) or with no answer at all, and the author read can be held or failed. So each test asserts what is stored as well as what was sent. 165 tests in six files, 001B's 127 plus 38 net from 001C:
  - `editPaperDraft.test.ts` (54): the change rule for every field, set comparison, unconfirmed fields, the stored-array write-back and the keyword marker, and every abstract load state, paused reads included.
  - `EditPaperDialog.changedFieldsSave.test.tsx` (39): papers produced by the real CSV, BibTeX, RIS, NBIB and EndNote parsers and a PubMed-shaped record with an ORCID; genuine edits; Tag and Project writes; values changed elsewhere while the dialog is open; failed and partial Saves and their retries; reopening and switching papers; late Saves and AI results.
  - `EditPaperDialog.abstractState.test.tsx` (25): pending, failed and retried reads, loaded `null` and text, edit, clear, late hydration, background refetch, switching papers mid-read, contradicting cached values (including one cached in the same millisecond the dialog opened), a retry paused in a hidden tab, the audit's merge sequence, an offline read after a merge, and the AI suggestion gate during a post-merge re-read.
  - `EditPaperDialog.failedSaves.test.tsx` (39; 7 in 001B). Partly committed Saves and their retries. Sessions opened on the optimistic row of a Save that fails or succeeds, or while the author check is out. Since 001C it also covers: a restored author list after a committed, a refused and an uncertain first write, and after a failed author read; comma names; the caches after partial and uncertain writes (the list, the abstract in each direction, while its re-read is pending or failed, the identities, the membership caches, a refresh a later failure would drop); keywords written back; and the ordinary path. Its harness reads the paper list from the query cache, as Dashboard does.
  - `writeOutcome.test.ts` (5, 001C): which failures count as rejected.
  - `Dashboard.editPaperSave.test.ts` (3): Dashboard's `handleSavePaper` and the dialog's `onSave`, parsed with the TypeScript parser, since Dashboard has no render harness.
- **Changed assertions.** 001B changed five assertions in `EditPaperDialog.organizationSuggestions.test.tsx`. They expected `onSave` to run with nothing changed, or an unchanged empty Project set to be sent as `[]`; they now assert the new contract, with each test's purpose kept. 001C replaced the 001B test that pinned the skipped author list as a "retained limitation" with tests of the reconciled contract, and updated the two unit tests of that rule.
- **Negative controls.** Scratch variants, never committed, each restoring one defect; every one fails the new tests, while the existing suites catch only the three that change every Save. 001B's seventeen restored, among others, the unconditional re-split, the full-snapshot columns, the unknown abstract written as `null`, the missing merge invalidation and Dashboard skipping `prepareEditPaperUpdate`. In 001C, NC16 no longer treats writing back a restored author list as the defect, since that is now the contract. It is now the unsafe form: the list written by trusting the rolled-back cache, with no read. Further controls restore: the 001B omission; the bare rollback with no cache reconciliation; no abstract and no identity refresh after a partial write; a blind write of the restored list without provenance; provenance rebuilt where the read found the list unchanged; a lost answer classified as rejected; a restored keyword list canonicalized; and, from the pre-push review, the read before the optimistic update, a dropped owed refresh, a carried abstract kept after an uncertain write, and a rollback to the pre-Save authors. Each was checked to fail for its own reason.
- **Independent review before the pull request (001B).** Four read-only reviewers each checked one side of the change: the session lifecycle, the abstract states, the write contract and the tests. They reported eight findings, all minor, covering six distinct issues, and all six were addressed. Three reviewers independently found the first: a session opened on the optimistic row of a Save that then fails. The others were a revert after a partly committed Save, a paused read that was fired again in a loop, a paused read whose invalidated value was used as loaded, the AI gate during a post-merge re-read, and Dashboard's save wiring, which no test exercised. Two weak assertions the test reviewer noted were strengthened.
- **Review before the 001C push.** Four read-only reviewers (author restoration, caches, keywords and docs, tests) reported 22 findings, 16 distinct. All the defects were fixed: the author read had run before the optimistic update, which a session reopened during it could use to write the failed attempt's list back; a later failure could drop an owed list refresh; and an uncertain write could leave a carried abstract trusted. The test gaps were closed and these docs corrected. One was documented rather than changed (an equal read cannot see an UPDATE still waiting on a lock). Two pre-existing cache gaps outside this boundary were recorded, not changed: keyword-filter and search membership caches are not refreshed after a committed write, and `fetchAbstractsBatch` uses an invalidated abstract entry.
- **Local stack.** `e2e/edit-paper-integrity.spec.ts`, in the `e2e-local` lane, passed against the local stack on 2026-11-30, with `author-identity.spec.ts`. Its first test (001B) saves Notes alone through the real dialog: one `papers` PATCH carrying `notes` alone and no assignment RPC. Read back under the test user's RLS, the comma names, the ORCID provenance, the identity link, the abstract, the keywords, the Tag and the Project were unchanged. Its second test (001C) changes the authors and removes the Tag. The UPDATE commits in the local database and only `set_paper_tags` is made to fail, by a browser interception. Restoring the opening text then sends one read of the stored authors under the owner filter, and one PATCH with the exact opening array and provenance aligned with it. The stored row then has those names, manual provenance with no ORCID, the cleared link still cleared, and the Tag set the form shows. After an abstract change whose `set_paper_projects` fails, the reopened paper shows the stored abstract and the Project still assigned. With 001B's two modules swapped in, the same test failed: the dialog had closed while the database still held the failed attempt's seven split names. The existing `author-identity.spec.ts` test "editing a paper's authors clears its identity links atomically" still proves a genuine author edit clears the links.

### Merge and release (Q3 part 1)

- **Merge.** PR #380 merged on 2026-11-30 at 16:57:25 UTC as `175995b0b25bf9e75f1a020168ea7a292f072c98`: one regular merge, pinned to the approved head `7ab56588f6ecd60189cdf1650f78dc7c59b59831`, with parents `2a9d1493` and `7ab56588` and tree `962700703137125786dcc0870762c255e7a98840`, the reviewed tree.
- **`main` CI on the merge**, all successful on attempt 1: Validate `46467808717`, DB Tests `46467808843`, Extension `46467808751` and CodeQL `46467809474`, which left alerts 1, 16, 17 and 18 open.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_6bgk9DMoJAT9KdWtmATttpYbpC8c`, READY at 16:57:51.105 UTC, and all four Production aliases moved to it. The served files matched a clean local build of the merge: byte for byte, except the entry chunk, which matched token for token once Vercel's inlined deployment metadata was removed. A signed-out public smoke passed. No authenticated Production test was run.
- **Supabase.** All seven Edge Functions were unchanged; no migration or deploy was part of the release.

### Limitations not changed here (Q3 part 1)

- **The comma-separated editor.** A genuine edit of the authors or keywords text is still split at every comma. Editing a list that holds `Last, First` names or comma keywords still splits them, and an author edit still replaces the provenance and clears the identity links, as any real author change does. A different editor (one field per name, or another delimiter) is separate work, and this change does not claim to remove every way an author list can be damaged by editing it.
- **No conflict detection on the same field.** Leaving unchanged fields out of the write protects values written elsewhere in fields the user did not edit. It is not optimistic concurrency: a field the user edited still overwrites whatever another session wrote to that field meanwhile.
- **Partial writes.** `updatePaper` still makes up to three separate writes (the `papers` UPDATE, `set_paper_tags`, `set_paper_projects`), each committed on its own, so a Save is not atomic. If a later one fails, the earlier ones stay committed. Since 001C the cache then shows what is known to be stored and refetches what may have changed, and the dialog writes every field of the failed Save again on the next Save, as the form shows it; an author list is checked against the stored row first. Nothing undoes a write that committed if the user closes the dialog instead. Restoring an author list after a failed attempt changed it brings back the names, not their source provenance or the identity links that change deleted. Whether a failure was certainly rejected is read from the error code; anything the rule does not recognize is treated as possibly committed. The author check shows what is stored when it runs, not what may still commit: an UPDATE whose answer was lost while it waited on a lock can commit after the check found the old authors, until its statement times out. The dialog can then close on a restoration while that attempt's authors end up stored. Preventing that needs compare-and-swap, which this change does not add. A write made outside the dialog (a row's AI analysis, a Drive URL edit) that is still in flight when Edit Paper opens, and then fails, can leave its unconfirmed value in the form; the dialog writes it only if the user edits that field.
- **No repair of existing data.** Author arrays already split, provenance and ORCIDs already replaced, identity links already deleted and abstracts already cleared by the old Save stay as they are. No historical data was read or repaired.
- **Stale tabs.** A browser tab opened before the frontend deploy keeps the old dialog until it reloads.

### What remains (Q3)

- **The rest of Q3**, as found by the audit. [Part 2](#acquisition-decode-once-and-pre-enrichment-keywords-codeql-q3-part-2), merged on 2026-12-01 as PR #381 and live in Production, takes on the second decoding of keywords and collective names and the representation of new papers' `raw_keywords`; everything else, with the backlog the part 1 release added, is listed under [What remains after part 2 (Q3)](#what-remains-after-part-2-q3).
- **CodeQL group Q4**, alerts 1, 16, 17 and 18: corrected and closed on 2026-12-26; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).

## Acquisition decode-once and pre-enrichment keywords (CodeQL Q3, part 2)

**Status: merged and live in Production** (`PAPERLUME-CODEQL-Q3-ACQUISITION-DECODE-ONCE-002A`, merged and released by `-002B` on 2026-12-01; see [Merge and release (Q3 part 2)](#merge-and-release-q3-part-2)). It addresses audit findings F04 and F05, and F03 for newly imported papers only; historical `raw_keywords` are not repaired (see [Limitations not changed here (Q3 part 2)](#limitations-not-changed-here-q3-part-2)). The change is client-only: no migration, RPC, trigger or Edge Function changed, `fetch-paper-metadata` stays at version 27, and nothing needs deploying apart from the frontend. No CodeQL alert points at this code.

### What was wrong at acquisition

- **Keywords were decoded twice (F04).** `fetch-paper-metadata` decodes each PubMed `<Keyword>` once, and `normalizePaperData` decoded it again. A keyword whose XML is `A &amp;lt; B`, the text `A &lt; B`, was stored as `A < B`, and `&amp;nbsp;` became a no-break space. A Crossref result carries PubMed's keywords when PubMed holds the same DOI, so it was affected too.
- **PubMed collective names were decoded twice (F05).** The Edge decodes a `<CollectiveName>` once, for both the author string and its provenance; the client decoded the author string again, so the stored name no longer matched `author_provenance[i].collective_name`.
- **`raw_keywords` held a different text from the import's own input (F03).** Every importer stored `raw_keywords` as acquired (the Edge text, the parser's output, the typed text), while enrichment ran on decoded values. Keyword re-evaluation starts from `raw_keywords` without decoding, so it could rewrite keywords with no pool change: a RIS `R&amp;D`, imported as the keyword `R&D`, came back as `R&amp;D`.

### The acquisition fix

- **An acquisition context** (`src/lib/acquisitionRepresentation.ts`, new). Each importer stamps the records it builds as a `fetch-paper-metadata` result, with the Edge's own `source` label, a parsed file, or manual entry. The context is plain data, so it crosses the normalization Worker unchanged, and it is never persisted: no column, RPC field or payload key carries it. The file importer replaces whatever context a record carries, so no file record can be read as Edge output.
- **Decode once.** `normalizePaperData` keeps as received only what the Edge provably decoded: every keyword of an Edge result labelled `pubmed` or `crossref`, and a PubMed collective name whose provenance proves it. That proof needs a result labelled `pubmed` whose `author_provenance` is as long as `authors`, whose every entry comes from `pubmed_api` and names the string stored at its index, and whose entry at that index is `kind: "collective"` from `CollectiveName` with that `collective_name`. `kind: "collective"` alone is not enough: a native NBIB `CN` name is collective too, and it arrives undecoded. Everything else is decoded once, as before: PubMed personal names, Crossref names and titles, file and manual input. Nothing inspects the text for `&` or reference syntax. When the evidence is missing or contradictory (no provenance, an unknown label, a misaligned array), the earlier double decoding is kept rather than risking a value that is never decoded.
- **Canonical pre-enrichment keywords.** `normalizePaperData` now also returns `raw_keywords`: exactly the array enrichment received, each element as semantic text, in source order, with its commas, semicolons, spelling and repeats. No synonym, negation, extraction or de-duplication step touches it. The provider, file and manual importers persist that array, so a new paper re-evaluated with the same pools keeps its keywords, and a pool change still changes them. Edge keywords were already stored this way; file and manual `raw_keywords` now hold the text decoded once instead of the parser's or the typed text.
- **Without a normalization configuration.** The importers' fallback, which the app's two import surfaces never reach because they always pass a configuration, now gives keywords the same representation step and stores them, unenriched, as both `keywords` and `raw_keywords`. Every other field is stored as acquired, as before.
- **Unchanged:** the Edge Function and its response, the entity decoder, keyword and study-type re-evaluation, Edit Paper, the RPCs and the database.

### Evidence (Q3 part 2)

- **Tests.** The suites run the committed Edge extractors and the real `normalizePaperData`, `useNormalizationWorker`, importers and `reevaluateKeywords`; only the transport is replaced.
  - `acquisitionDecodeOnce.test.ts`: XML vectors (escaped and doubly escaped references, malformed and named references, operators, accented and astral characters, commas and semicolons) through PubMed keywords, collective and personal names; Crossref, Crossref enriched by PubMed, and both DOI lookups; the conservative cases. It pins the `index.ts` statements its fixtures reproduce.
  - `edgeClientDecoding.test.ts`: the block that pinned the second decoding as a known Q3 limitation now asserts the corrected text.
  - `acquisitionRepresentation.test.ts`: the rules, including missing, null, misaligned and contradictory provenance, and the pre-enrichment array.
  - `useBulkMutations-acquisition-representation.test.ts`: import payloads; re-evaluation with the same and with a changed configuration; historical rows; Worker parity; no configuration.
  - `usePaperMutations-acquisition-representation.test.ts`: manual entry.
  - `useNormalizationWorker.parity.test.ts`: the main thread and the Worker agree for 1, 10, 11 and 37 records across a `structuredClone` boundary.
- **Negative controls.** 23 scratch variants, never committed, each restoring one defect: the second decoding of keywords or of collective names; personal names left undecoded; the context lost before normalization or before the Worker; acquired or enriched keywords persisted as `raw_keywords`; historical `raw_keywords` decoded at re-evaluation; file or manual input treated as Edge output; insufficient or contradictory provenance trusted; the array de-duplicated or split; the old fallback without a configuration; the context leaking into an insert. Each fails the new tests for its own reason, with no suite failing to load. No test file this change leaves untouched catches any of them; `edgeClientDecoding.test.ts`, whose cases it updated, catches four.
- **The Edge handler.** In a scratch harness the committed `index.ts` ran on synthetic PubMed and Crossref bodies, and its 14 results equal the fixtures the tests build. Through `main`'s importer and this one, only stored keywords (8 papers) and collective names (7 papers) changed, exactly where the Edge text holds a reference the client's decoder resolves.
- **Local stack.** On 2026-11-30, against a disposable local stack run by `scripts/e2e-local.mjs`, a temporary browser spec (not committed) imported 14 identifiers through Import IDs, with `fetch-paper-metadata` answered from the scratch handler's output, a 12-record RIS file and one manual paper. Normalization ran in the browser's Worker, and the insert payloads carried no key beyond the columns. Read back with the user's own client, every stored keyword and collective name held the Edge's text, personal names were decoded once, and `raw_keywords` held the arrays enrichment received. Re-evaluation after a pool keyword was added and removed again wrote none of those 27 papers; after a pool keyword found in 26 of their abstracts was added, it added that keyword to exactly those 26 and left every `raw_keywords` unchanged.

### Merge and release (Q3 part 2)

- **Merge.** PR #381 merged on 2026-12-01 at 07:12:15 UTC as `74c7a16876bb5d22f27d57bc849fa6283257addb`: one regular merge, pinned to the approved head `c5856be7647ca8627bdcc0e53083c6b8b4d8f6ad`, with parents `175995b0` and `c5856be7` and tree `6a850517a1daaaaf3f33d198a412aeb21891c153`, the reviewed tree.
- **`main` CI on the merge**, all successful on attempt 1: Validate `46596459629` (296 files, 10,484 tests), DB Tests `46596459570`, Extension `46596459435` and CodeQL `46596458953`, which left alerts 1, 16, 17 and 18 open.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_HA7eQXyYAx71JsaxCCUJvfXja3xe`, READY at 07:12:39.609 UTC, and all four Production aliases moved to it. The served normalization Worker, `normalization.worker-BMkuB9Qy.js` (SHA-256 `282f035d87d9d1e96498c4f40a166a706878c00740f93aaffb79f13348b7f842`), is byte-identical to a clean local build of the merge, and the served entry, `index-BF7dstea.js`, matched that build token for token once Vercel's inlined deployment metadata was removed. The artifact comparison passed 20/20, and a signed-out public smoke passed 18/18. No authenticated Production test was run.
- **Supabase.** All seven Edge Functions were unchanged; no migration or deploy was part of the release.
- **The previous Worker.** The release changed the Worker's content hash, and after it Production answered 404 for the previous Worker, `normalization.worker-p5dSlFUs.js`; see [Normalization Worker after a release](#normalization-worker-after-a-release).

### Limitations not changed here (Q3 part 2)

- **Historical `raw_keywords`: F03 is fixed for new papers only.** Papers imported before this change keep what they hold, and re-evaluation reads it as stored. No row records how its `raw_keywords` are represented: older file and manual imports hold the parser's or the typed text (`R&amp;D`), PubMed imports the Edge text, rows from before 2026-03-30 a copy of the enriched keywords, and a duplicate merge can hold both spellings. A stored `R&amp;D` may therefore be escaped text or literal text, and nothing decodes or repairs it. A repair needs a separate, owner-approved design, such as a persisted representation marker.
- **The conservative cases.** A PubMed result without provenance (an older Edge response) still has its collective names decoded twice, and a result with a missing or unknown `source` label has its keywords decoded twice as well.
- **Keyword edits (F10).** Re-evaluation still rebuilds `keywords` from `raw_keywords`, so it can undo a keyword edit made in Edit Paper. Making edits authoritative is a product decision.
- **Study types (F11).** Import evaluates the decoded study type and publication types, while `raw_study_type` and `raw_publication_types` keep the source's text and study-type re-evaluation reads them undecoded. Not changed here.
- **Other representations are unchanged.** Crossref JSON strings are decoded once (whether Crossref escapes them is unknown); file and manual input are decoded once on create; CSV list cells are split at `;` before decoding. The comparison dialog shows `raw_keywords` as "Imported keywords", so new file and manual papers show decoded text there.
- **Stale tabs.** A tab loaded before the release keeps the old client until it reloads. Its imports of up to ten records store what the old client stored. A larger import needs the previous Worker, which Production no longer serves, so it is expected to stop before anything is stored; when part 2 was released, that was read from the code, not reproduced. It was reproduced locally on 2026-12-02, not in Production; see [Normalization Worker after a release](#normalization-worker-after-a-release).

### Normalization Worker after a release

**Status: merged and live in Production** (`PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001A`, 2026-12-02; revised by `PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001B`, 2026-12-03, and, after the investigation `PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001C`, by `PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001D`, 2026-12-04; merged and released by `-001E` on 2026-12-04, see [Merge and release (Worker lifecycle)](#merge-and-release-worker-lifecycle)). A reliability defect, first recorded on 2026-12-01 and separate from the Q3 fix. The change is client-only: `src/hooks/useNormalizationWorker.ts`, its tests, one E2E spec, and that spec's entry in the local E2E lane's default spec list (`scripts/e2e-local.mjs`), without which CI would not run it. The Worker module and the importers are unchanged, and a production build of the change emits the same Worker file, `normalization.worker-BMkuB9Qy.js`, byte for byte.

- **Observed in Production (2026-12-01).** Production serves only the current deployment's content-hashed assets, and the project has no skew protection. After the Q3 part 2 release, `/assets/normalization.worker-p5dSlFUs.js`, the Worker the previous deployment loads, answered 404, while the new `normalization.worker-BMkuB9Qy.js` answered 200. No Production import was run; the failures below were reproduced locally.
- **How the browser runs were made.** A temporary scratch page, not the application, rendered only `useNormalizationWorker` and called it directly, so it has no import dialog, notification or storage. It was built with Vite: before the fix from `175995b0` and from `1d9c8e19`, and with the fix as of 001A, once unmodified and once with a scratch-only marker line in the Worker module. A local server served one build at a time and, like Production, answered 404 for any other build's assets. It could also answer the current build's Worker with 404, or serve a Worker script that never replies in its place; those two failures are synthetic. The application's dev server cannot stand in for a release that removes a build's assets, which is why a scratch page was used; the E2E spec below covers the application itself.
- **Reproduced before the fix, in a browser.** The builds of the release before Q3 part 2 (`175995b0`) and of `main` (`1d9c8e19`) emit the Worker files Production served, `normalization.worker-p5dSlFUs.js` and `normalization.worker-BMkuB9Qy.js`. In Chromium, a tab loaded on the older build, after the newer one replaced it, rejected its first batch of eleven records in 7 ms with "Normalization worker error: unknown error": the Worker's `error` event carried no message, which is how a script that did not load reports. Its second and third batches of eleven were posted to the same failed Worker and stayed pending for their whole 15 s and 10 s observation windows. A batch of five still ran on the main thread, and a reload recovered. With `main`'s hook and a Worker script that loads but never answers, a batch stayed pending for 70 s, the next one reused the silent Worker and stayed pending too, and unmounting terminated the Worker and left its request pending.
- **Reproduced before the fix, in unit tests** with a stand-in Worker: the same failures, including, through the real importers with a mocked insert, a second provider import of eleven records that, after the first had failed, stayed pending at the progress reported once fetching ends (7 of 11), and a second file import of twelve that stayed pending at 0 of 12, neither sending an insert; a request that could not be posted, which rejected but left its entry pending; a callback kept after unmount, which started a Worker nothing would terminate; and malformed replies that resolved, including one with too few results, which reached the mocked insert RPC, and one without results, which failed outside the importer's normalization error handling.
- **Not reproduced.** The real Worker only sends well-formed replies, so the malformed-reply cases come from the stand-in, and no `messageerror` was seen from the real Worker. A stale tab in Production itself was not exercised.
- **The contract now.** Every request sent to the Worker settles exactly once: with results that answer it, or with a `NormalizationWorkerError`. A Worker that reports an error, sends a reply that cannot be read (`messageerror`) or sends anything other than one reply to a pending request with one object per record, or that misses a deadline, is retired: its message handlers are detached, its error handler is replaced by one that only cancels the event, every request pending on it is rejected, their deadlines are cleared, and it is terminated. The next batch of more than ten records starts a fresh Worker. Nothing is retried automatically, and nothing falls back to the main thread. A request that cannot be posted, because the browser refuses to clone it, fails alone; the Worker never received it and stays in use.
- **Worker ownership.** Each Worker instance holds its own pending requests, handlers and deadlines, so a retired Worker's late reply, error or deadline cannot settle, time out or retire a request of its replacement. Request ids are never reused, across Workers. The Worker is still created on first use and reused while it is healthy, batches of ten or fewer still run on the main thread, and the request and reply shapes and the normalization itself are unchanged.
- **Cleanup.** Unmounting the component that owns the Worker rejects its outstanding requests, clears their deadlines and terminates the Worker; re-rendering it does not. A callback kept after unmount rejects a batch of more than ten records without starting a Worker; a batch of ten or fewer still runs on the main thread. React's StrictMode remount keeps a working hook, and a new mount gets its own Worker.
- **The deadline.** A request's deadline is 60 s plus 100 ms for every record the Worker must finish first: its own and those of the requests still pending ahead of it on the same Worker. Measured on the production Worker file on one desktop, in Chromium 145 and Node 26: about 0.16 ms per record with empty keyword and synonym pools, 1.6 ms with typical pools, 7 ms with 1,000 pool keywords and 19 ms with 3,000; in Chromium a batch of 1,000 records took 0.14 s, 1.4 s, 6.6 s and 17.7 s. The per-record allowance is about five times the slowest of these, for slower devices, and the fixed part also covers loading the script. Import IDs and file imports have no record cap, and a PubMed search import can carry 9,999 PMIDs, whose deadline is about 17.7 minutes. So the deadline grows with the batch instead of cutting off a large import that is still progressing; the cost is that a Worker that goes silent on a very large batch is noticed late. Browsers delay timers in hidden or frozen tabs, so the deadline is a bound on the wait in a running tab, not a precise time, and a suspended tab may notice later.
- **The importers.** A rejection takes the existing "Normalization failed" path of both importers in `useBulkMutations.ts`: every record is reported failed, progress ends, no insert or assignment request is sent, and the dialog's own controls start the next attempt. The notification now says that normalization could not complete, could not start or did not finish in time, that the import can be tried again, and to refresh the page if it keeps failing; or, when the page that started it was closed, that it stopped and the import can be started again. It never shows the Worker's own error text, which can quote record content. What the hook itself logs is one console line per failure that says only why and what was rejected, and nothing when the page that started the import is closed; what the browser reports on its own is the next item.
- **The browser's own report of a Worker error.** An uncaught exception inside the Worker reaches the hook as a cancellable `error` event on the Worker object. Unless a handler cancels it, the browser then reports the error, message included, as an uncaught error of the page itself, whatever the application logs. Neither `main`'s handler nor 001A's cancelled it. On 2026-12-02 this was reproduced locally with a scratch build in which a deliberately throwing synthetic normalizer replaced the real one, its error quoting a synthetic marker placed in a record's title, authors and abstract. No Production research data was used, and the real normalizer has no `throw`, though an error the JavaScript engine raises inside the Worker would take the same path. In Chromium 145, Firefox 146 and WebKit 26, each of three failed batches put the full message on `window` as an `ErrorEvent`. Chromium, launched with logging switched on in every run, also printed it in its process log as `Uncaught Error: …`; whether it prints this by default was not observed. Firefox and WebKit raised it as a Playwright page error, Firefox's stack quoting it a second time. WebKit printed no page output to its process log at all, so that log shows nothing either way. Since 001B the handler calls `event.preventDefault()` before it retires the Worker. On 2026-12-03 the same synthetic normalizer ran on the revised hook in the same three browsers: nothing reached `window`, the marker appeared in none of those channels, and the failures were handled as before, with the fixed message, the hook's one line per failure, and each failed Worker ended and the next batch started on a fresh one. Run alongside, 001A's hook again put the marker on `window` three times in each browser. Each of those runs had one error per Worker; a later one is the next item.
- **A late error on a retired Worker.** In Chromium an error the Worker has already thrown can still be dispatched at the Worker object after the hook has retired the Worker, even after `terminate()`, as the HTML Standard asks. On 2026-12-03 (001C), with the same scratch page and synthetic normalizer in Chromium 145, the hook as of 001B, which detached the error handler on retirement, let such an event reach `window` and Chromium's process log, record text included, in three runs of three in each case: two batches posted together to one Worker, with the main thread then held for 300 ms or not held; and the page unmounting while a batch whose error had already been thrown was pending, after a 500 ms hold. The held cases did the same without the harness's instrumentation, under Playwright and in a direct launch. Since 001D a retired Worker keeps an error handler that only cancels the event: one function, defined once in the hook's module, which logs nothing, settles nothing and starts nothing. On 2026-12-04 the final hook ran the held cases in Chromium: all six late errors reached that handler and were cancelled, with nothing at `window` and no record text in the process log, and none was reported in six direct launches without Playwright or the instrumentation, whose process logs were live. The same page built with `worker.onerror = null` in the handler's place reported the late error at `window` and in the process log in all six instrumented runs, and in the process log of both of its direct launches. In the held cases, Firefox 146 and WebKit 26 threw the error but dispatched no such event within about 3 s: in 001C with the 001B hook, and in 001D, one run per case, with the final hook. In the application, two batches can be pending on one Worker only if a second import starts while one runs, which the Add Papers dialog allows only through the two gaps listed under [What remains after part 2 (Q3)](#what-remains-after-part-2-q3); the unmount case needs the library page to unmount, or a deadline to pass, between the Worker's throw and the dispatch of its error. Neither was reproduced through the application. In Chromium, late errors are now silent: neither the hook nor the browser reports them. Whether Firefox or WebKit log a late Worker exception in their own consoles was not observed.
- **What cancelling does not cover.** It stops only the browser's default report of the event. Any other listener on the same Worker object still receives the event and its message, though the application adds none besides the hook's handler and, on a retired Worker, the cancel-only handler that replaces it. In a browser, the cancel-only handler was exercised only in Chromium, on the scratch page: Firefox and WebKit dispatched no late error for it to handle. A browser that dispatches a late error need not honour that handler: read literally, the HTML Standard's rule for a Worker whose port has been disentangled lets a conformant browser act as if the Worker object had no error handler; Chromium has no such check. Playwright's console showed no uncaught Worker error in any engine, and its page errors none in Chromium, so neither says anything either way; Firefox's process log carries only console API calls, not uncaught errors. It is no protection against other scripts running in the page and does not make the browser's diagnostics confidential in general; whether developer tools attached to the Worker itself show the error was not established. An error the Worker caught and logged itself would never reach the handler; the real Worker logs nothing. For an uncaught error that the handler cancels, a developer also loses the browser's page-level report and its stack (the `window` event, Chromium's console line, the page error in Firefox and WebKit), since the hook's line says only that the Worker raised an uncaught error; a late error on a retired Worker leaves no line at all.
- **Tests.** `useNormalizationWorker.lifecycle.test.ts` (56 tests, a stand-in Worker and fake timers): creation, reuse, ordering and correlation; a Worker that cannot be created; a post that fails alone, leaves no entry or deadline behind, and is followed by a request the same Worker answers; each fatal event; the deadline and its cumulative allowance; thirteen malformed replies, among them an array with a hole and one whose first result is an array; isolation between Workers; re-render, unmount, StrictMode and remount; and what the message and the console carry. After every test, malformed replies, repeated failures and the unmount at the end included, each `console.error` call must be one of the hook's own lines, given alone as text; each failed request a test checks must reject with the hook's own error, carrying only its kind and that kind's fixed message, which the test file writes out; and the stand-in's uncaught error gives the script and the place in it and can be cancelled, as a browser's does; one test checks that the hook cancels it and still rejects every pending request with the fixed message, logs its one line, stops the Worker and answers the next batch on a fresh one. Since 001D the tests that checked a retired Worker's handlers were detached check that its message handlers are and that its error handler cancels a later error and adds no console line; three more check that a late error, behind a fatal failure or after unmount, is cancelled and logs nothing, that the earlier rejections stand and the Worker that replaces the retired one is untouched, and that every retired Worker keeps the same handler function, which holds no hook or request state. For the cases on what the message and the console carry, a marker is in all the text of every record in the batch, fixed labels such as the author provenance's source and kind aside, and in every pool entry, and in any text the Worker, a reply or a thrown error brings (the constructor's included); the hook is loaded again once the console is watched, so a console method it keeps from loading is a watched one; and every other method of the console the tests run with is watched, and so is `reportError`. Each of nine ways a request can fail, provoked twice on one mount, gives the fixed message and exactly the hook's own fixed `console.error` line each time, and nothing more when the page then closes. A failure with two requests pending gives one line; batches that succeed (on the main thread, on a Worker, 10,000 records at once, and on a Worker that replaced a failed one) give none; and the two ways a request ends with the page closed (closed while it is pending, or a callback kept after the page closed) give the fixed message and nothing in the console. `useNormalizationWorker.console.contract.test.ts` (4 tests) reads the hook's syntax tree, comments left out, so its checks also hold on paths no test runs, such as one that only a very large batch reaches: the hook names `console` only in its three `console.error(...)` calls and never names `reportError`; it builds each line from fixed text, the reason a Worker was stopped (fixed text, or the deadline in whole seconds) and the number of requests rejected; the only errors its code throws, rejects a request with or stops a Worker with are its own `NormalizationWorkerError`s, each created there with a kind written out, it constructs no other `…Error` or `…Exception`, the class and its table of messages are fixed text, and its one post to the Worker is inside a `try`; and it imports only `useRef`, `useCallback` and `useEffect` from React and the two modules it normalizes with, and names no global but the twelve it uses, so it names no toast, page title, storage, performance mark, `fetch` or beacon. Not checked there: how often a line is logged, which the lifecycle tests check on the paths they run; an error the JavaScript engine raises on its own inside the hook; and code written to hide what it reaches, such as a function built from text. `useBulkMutations-normalization-failure.test.ts` (5 tests: the real hook and importers, with the Edge call, the RPCs, the notification hook and the caches stubbed): a missing Worker script fails a provider import and a file import without an insert, and the next attempt imports everything; two failures, then a success; a silent Worker settles at its deadline; a short reply is never inserted. `e2e/normalization-worker-failure.spec.ts`, added to the local E2E lane, runs the real file import, assigned to a project, against the local stack. Its second test (001B) serves a synthetic Worker script that throws an error quoting a record's title. A recorder installed before the page's own scripts captures every `error` event that reaches `window`, and Playwright's page errors and console messages are collected too; none may carry the title, while the script's own copy of its message, sent on a separate channel, confirms that the error did quote it. In Chromium, the lane's only browser, the `window` check is the one that fails when the event is not cancelled; Chromium's own console report of the error was checked in its process log by the browser runs described above; in those runs, with a hook that ends the Worker inside its handler, as this one does, but does not cancel the event, Playwright showed that report neither as a console message nor as a page error. The import fails with the fixed message, sends no monitored paper-insertion or assignment RPC requests and leaves the library count unchanged, the Worker is ended, and the next attempt, on the real Worker, imports every record. The existing Worker suite passes with four assertions in three tests updated for the new notification text and one added, which checks that the Worker's own error text is not shown; since 001B its stand-in passes real `ErrorEvent`s instead of plain objects, because the handler now calls `event.preventDefault()`, which a plain object lacks; these events are not cancelable, and the lifecycle test checks the cancellation itself. The parity suite passes unchanged; the stand-in Worker bridge it shares with the new importer suite gained the failure modes that suite uses.
- **Negative controls.** Sixty-two scratch variants of the hook, never committed, each restoring one defect. In the lifecycle: the failed Worker kept as the current one; no deadline; a deadline that counts the requests queued ahead instead of their records, or only the request's own records; a failed post left registered with its deadline, and separately with only its entry or only its deadline left; no `messageerror` handler; unmount without rejection; a cleanup that runs after every re-render, not only on unmount; an owner recreated on every render; a deadline left running after a reply, and a retired Worker's deadlines left running; handlers bound to whichever Worker is current; replies accepted unchecked; a reply with a hole accepted; a reply with an array in place of a record accepted; the reply check starting at the second result; a main-thread fallback on failure; and the acquisition context stripped before the Worker. In what reaches the console or the message: the Worker's raw error event logged through `console.error`, `console.warn` or `console.dir`, or through a `console.warn` bound when the module loads, or its message through `console.dirxml`; a failed post's error shown with `console.dir`, logged as a second line through a `console.error` bound when the module loads, or kept and logged when the page closes; the console line itself quoting the error of a failed post, the constructor's error, the Worker's error message (from the first failure, from the second or the third failure on, or only when the error gives a place in the script, as a browser's does), or a malformed reply: its results (in any case, or only when they are not a list), its first result that is not a record, or a message that is a bare string; a new reply check logging a record without a title; the line for a missed deadline naming the batch's first record (by its title, the title's first ten characters, or its DOI or PMID, or by its title only for batches of more than 1,000 records) or pool keywords; the line for a failed post naming the first record's authors and journal, or, only for batches of more than 20,000 records, naming the first record through `console?.error` or adding the post's error through a local `reason`; the message shown for a missed deadline naming the first record's DOI; a batch of more than 50,000 records refused with a message naming its first record; a failed post of more than 20,000 records rejected with the browser's own error; one line per pending request instead of one per failure; a callback kept after the page closed naming the batch's first record, through `console.warn` or through a `console.info` bound when the module loads; a line logged when the page closes with a request pending; an info line when the module loads, or when a fresh Worker replaces a failed one; a leftover `console.log` of the titles on the main-thread path; a warning with the first title for batches of more than 500 records, or only of more than 20,000; the Worker's uncaught error passed to `reportError` where the browser has it; a toast of the hook's own with the Worker's message; and that message rethrown from `requestIdleCallback`. Fifty-one more reach the message or the console in other ways, fifty of them written by a final review: an error that carries the Worker's event, its last reply or a clone error as its `cause`; a message that takes on the Worker's text or a record's, through the error's class or after the error is made, on every failure or only on some; a failure kind taken from the Worker or the browser; a request rejected with the Worker's event, an error a reply carries, a plain object or the browser's error, through `.catch(reject)`, a `reject` renamed or passed around, or a second function named `retire`; an error made by calling `Error` without `new` and rethrown from a microtask; `fail()`'s reason rewritten in place or through a local or destructured `reason`; a log argument that is not text but prints as one of the hook's lines; a line logged as Testing Library unmounts the hook; a toast loaded through `import.meta.glob`; the page title, a performance mark, a beacon or React's `useDebugValue`; the console or `reportError` reached through `globalThis` or `window`; `JSON.parse` of what the Worker sends or `structuredClone` of what it is sent; and a post moved into a timer or a microtask, out of its `try`. The fifty-first, added here, gives a global a local name with `declare`. Run through a scratch alias against the six suites that exercise its Worker path or read its source, as committed at `8a74735c` before 001B, each of the 113 fails for its own reason, and the unmodified hook passes all 91 of their tests. Thirty-seven are caught only by the syntax-tree checks, ten of them among the first sixty-two: six act only on batches of a size no test sends down that path (any batch of more than 20,000 records, a deadline missed on more than 1,000, a failed post of more than 20,000, three of them, and a batch of more than 50,000), one only when the third failure on a mount is an uncaught error, one only on a reply holding a record without a title, and two go out through a toast or a rethrown error. Two of the review's variants that change only comments pass, as they should. Two harmless rewrites fail, the cost of checking the code's shape: an error created a line before it is rejected, and a prefix shared by the three lines. One that logs the fixed post-failure line again after each successful batch of more than 20,000 records passes: it adds no record text, and how often a line is logged is checked only on the paths the tests run. The E2E spec fails against the first variant (its second attempt waits on the failed Worker) and against the fallback (its first attempt imports). For 001B, the revised hook passes all 92 tests of the same six suites; a copy of it without the handler's `event.preventDefault()` fails only one, the new lifecycle test, and locally the spec's second test fails against it, because the stand-in's message, record title included, reaches `window`. For 001D, the final hook passes all 95 tests of the same six suites; a copy of it with `worker.onerror = null` restored in `retire()`, as in 001B, fails 8, all in the lifecycle suite and each at a check on a retired Worker's error handler: seven that it cancels a later error, one that it is a function; built into the scratch page, that copy put the late error on `window` and in Chromium's process log, as described above.
- **Browser, with the fix.** The scratch page, built from this change as of 001A, in Chromium. To stand in for a release, a second build carried a one-line marker in the Worker module, so its Worker file had another name, `normalization.worker-2L0LYTKm.js`. After it replaced the first build, three batches of eleven each rejected within 16 ms, each on a fresh Worker that requested the missing script; a batch of five still ran, and a reload recovered. With the Worker file answered 404 by the server and then served again, two failures were followed by a success on a fresh Worker, which a batch of 37 then reused. Eleven records normalized in the Worker equalled the same eleven normalized on the main thread through the hook, record for record, both plain and stamped as PubMed results (Q3 part 2). A batch that could not be cloned failed alone, and the same Worker answered the next batch. Unmounting terminated the Worker, and a remount started a new one. A Worker that loads but never answers was retired at 61,124 ms, against an 11-record deadline of 61,100 ms, and the next batch succeeded on a fresh Worker; a request in flight when the page unmounted was rejected as closed.
- **Local stack.** Against a disposable local stack run by `scripts/e2e-local.mjs`, the E2E spec ran the application in its Vite dev server. A Playwright route answered the Worker script request with 404, standing in for a missing asset; the parser, the importer, the insert and assignment RPCs and the database were the real ones. It imported an eleven-record RIS file through Add Papers, assigned to a disposable project. Two attempts in the same open dialog each requested the script on a fresh Worker, ended with eleven failed records and showed one "Normalization failed" notification, which the spec closed; neither sent a monitored paper-insertion or assignment RPC request, and the library count was unchanged. Once the script was served, the next attempt added all eleven, each assigned to the project, and their stored `raw_keywords` held the file's text decoded once. The test took 6.3 s. On 2026-12-03, with the revised hook, both of the spec's tests passed three times each in one local run, the second in about 5 s.
- **Limits.** A tab loaded before this change reaches Production keeps the old hook, and its behaviour, until it reloads; the fix protects tabs that load it. Nothing here restores a missing asset: a stale tab's larger imports still fail, now promptly on every attempt, and a reload is still what loads the current Worker. Nothing reloads or retries automatically. Whether to enable Vercel skew protection, which would keep a previous deployment's assets available to its open tabs, is a separate decision for the owner, since it is a Vercel configuration change.

### Merge and release (Worker lifecycle)

- **Merge.** PR #383 merged on 2026-12-04 at 09:50:34 UTC as `488bcf3f7fa32bc0d7467f7e449b8bd611c82588`, with parents `1d9c8e19568034bd51bab83338ce86dd5312d28a` and `ef9ce9362ef20c05d2e0e1f6d6ca0ef1da30da1c` and tree `4205ec08d26dc0e1744b57ffe4c7f62ca1559a00`.
- **`main` CI on the merge**, all successful on attempt 1: Validate `47310303839` (299 files, 10,549 tests), DB Tests `47310303690` (34 files, 4,151 tests), Extension `47310303654` (30 tests) and CodeQL `47310301496`.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_52TM7YqmAo9g642wbZprA7uQWGpu`, READY at 09:50:58.581 UTC, and all four Production aliases moved to it; the previous Production deployment, `dpl_8zQ72i3sJRc7eQ1RiCpBPsbSK48n`, stayed READY as the recovery candidate. Production serves the entry `index-nM9fHIhR.js` and the unchanged Worker `normalization.worker-BMkuB9Qy.js` (SHA-256 `282f035d87d9d1e96498c4f40a166a706878c00740f93aaffb79f13348b7f842`). The Production installation reported 0 vulnerabilities, and a signed-out public smoke was reported at 18/18. No authenticated Production test was run.
- **Supabase.** All seven hosted Edge Functions were unchanged; no migration or deploy was part of the release.
- **Accepted limitations.** The limits above stand as accepted with the release: a tab loaded before it keeps the old hook until it reloads, a missing asset is not restored, and nothing reloads or retries automatically.

### What remains after part 2 (Q3)

- **The rest of Q3:** the CSV parser splitting list columns at `;` before decoding, and the decoding level lost on export and re-import; author display text and identity keys decoded different numbers of times, and the list view's `<textarea>` decoder, which [part 3](#author-representation-codeql-q3-part-3) has since taken on, merged on 2026-12-14 as PR #398 and live in Production; the guard against HTML sinks, which [part 4](#html-sink-protection-codeql-q3-part-4) has since added, merged on 2026-12-16 as PR #400 and live in Production; manual-entry normalization parity; study-type re-evaluation from undecoded values (F11) and keyword-edit authority (F10), each a policy decision first; and any repair of historical `raw_keywords`.
- **From the Q3 part 1 release:** refreshing the keyword-filter and search-membership caches after a committed write; how `fetchAbstractsBatch` treats invalidated entries; a structured editor for author and keyword lists; telling restored author strings apart from lost source provenance; sequencing outstanding uncertain writes; the ambiguous selector in `mutations.spec.ts`; and the unused `VITE_SUPABASE_PROJECT_ID` and `VITE_SUPABASE_ANON_KEY` values in the Vercel environment, the first of which names another project (a Vercel environment change for the owner).
- **E2E runtime reliability**, as listed under "What remains" in [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2), including the `e2e-evidence` post-run finding.
- **Normalization Worker recovery after a release**: merged and released; see [Merge and release (Worker lifecycle)](#merge-and-release-worker-lifecycle). Whether to enable Vercel skew protection is a separate owner decision.
- **Add Papers dialog: a manual add can release another import's lock.** The manual add's `loading` flag is not part of the dialog's `isAnyRunning` lock (`src/components/papers/AddPaperDialog.tsx`). Another import can start while a manual add is pending; when the manual add then succeeds, `resetAndClose()` clears every run flag and closes the dialog while the other import keeps running, and the reopened dialog allows a second import alongside it. Found by reading the code during `PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001C`; not reproduced, and not fixed.
- **Add Papers dialog: Consensus access withdrawn during a Consensus import.** The PubMed panel then replaces the Consensus panel, and its Close and Import buttons check only `pubmedRunning`, so while the Consensus import keeps running the dialog can be closed and reopened, or a PubMed import started alongside it. Found by reading the code during `PAPERLUME-NORMALIZATION-WORKER-LIFECYCLE-001C`; not reproduced, and not fixed.
- **CodeQL group Q4**, alerts 1, 16, 17 and 18: corrected and closed on 2026-12-26; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).

## Author representation (CodeQL Q3, part 3)

**Status: merged and live in Production** (`PAPERLUME-CODEQL-Q3-AUTHOR-REPRESENTATION-003A`, revised by `-003B` after its review, merged and released by `-003C` on 2026-12-14; see [Merge and release (Q3 part 3)](#merge-and-release-q3-part-3)). PR #398 merged as `b4ef9faa`, and independent review accepted the release. It takes on two items the Q3 audit left after part 2: author display text and identity keys read a different number of times, and the list view's `<textarea>` decoder. The change is client-only and changes frontend behaviour: no migration, RPC, trigger or Edge Function changed, no stored value is rewritten, and only the frontend was deployed, by Vercel's own deployment of the merge. Its findings come from the Q3 audit, not from a CodeQL alert, and it closed no alert.

### What was wrong with author names

Analytics and the identity manager show a stored author name after one reading of its character references by the application's decoder: `normalizeAuthorDisplay` decodes once, then applies NFC, one space per whitespace run and a trim. A name stored doubly escaped keeps a reference after that reading, so `A &amp;lt; B` is shown as `A &lt; B`. On `main` at `29284693`, several consumers read that display text a second time:

- **Grouping (finding A).** `collectAuthorMentions` keyed each mention by passing its display text to `authorMentionKey`, which decodes again, while `indexAuthorMentions` keyed the stored text once. The stored `A &amp;lt; B` therefore got the key of `A < B`. Analytics, which groups by the first, showed the two spellings as one author and counted their papers together, and the identity manager could suggest a mention stored as `A &amp;lt; B` for a person named `A < B`.
- **Identity terms (finding B).** A person's comparison terms mixed representations: the preferred name as stored, aliases and linked spellings as display text, all keyed through `authorMentionKey`. An alias or linked spelling that shows a reference therefore matched names it does not show: a person whose only linked spelling is `A &lt; B` was suggested for `A < B`, and could be proposed as a duplicate of a person linked to `A < B`.
- **Search (finding C).** `authorSearchMatches` decoded the label it was given, although every label it receives is text as shown: a mention's or an alias's display text, or a person's preferred name, which is shown as stored. The query `A < B` found `A &lt; B`, and the stored spelling `A &amp;lt; B`, typed, found nothing. The Target Authors selector, desktop and mobile, and the identity manager's person search and chooser all matched this way.
- **The list view's decoder (finding D).** The paper list decoded the first three names with a detached `<textarea>`, by HTML's rules rather than the application's: `&alpha;` became `α`, `&AMP;` and `&amp` without its semicolon became `&`, `&#X41;`, with an uppercase `X`, became `A`, a reference to U+0000 or past U+10FFFF became U+FFFD, a surrogate pair written as two references became two U+FFFD, and a no-break space was kept where the application's display has a space. So the list could show a name differently from Analytics and the identity manager. A `<textarea>` parses no markup, and no script execution was demonstrated or claimed; the guard against HTML sinks is separate work.

### The author representation fix

- **Three representations, one reading between them** (`src/lib/authorNames.ts`). *Stored text* is `papers.authors[i]` exactly as kept, and nothing in this change rewrites it. *Display text* is `normalizeAuthorDisplay(stored)`, the one reading. A *comparison key* is folded from display text without reading it again: `authorDisplayKey(display)` keys text that is already display text, `authorMentionKey(stored)` keys stored text, and `authorMentionKey(s)` equals `authorDisplayKey(normalizeAuthorDisplay(s))`. `interpretAuthorText(stored)` returns both from one reading. The fold is unchanged: NFC, case folding with the final sigma, apostrophe and dash glyphs, whitespace, and the period of a standalone initial. Nothing decodes until the text stops changing, nothing is inferred from an `&` or from provenance, and nothing is transliterated or matched loosely.
- **Grouping.** `collectAuthorMentions` keys each mention from the reading that gives its display text, so it agrees with `indexAuthorMentions` on every key. A mention's stored text, position, provenance, ORCID and collective status are unchanged. Analytics now lists `A &lt; B` and `A < B` as two authors, each credited once per paper.
- **Identity terms.** Each person carries name terms, each a text with its key (`AuthorIdentityNameTerm` in `src/lib/authorIdentity.ts`): a linked spelling's display text with its mention's key; an alias as it is shown, read once and keyed from that reading; and the preferred name, a literal label, shown as stored and keyed as shown, without reading its character references (see how preferred names are compared, below). Every term is therefore keyed as it is shown. Suggestions, duplicate pairs and person search compare those keys. ORCID evidence, a contradicting ORCID withholding a name suggestion, ambiguity, and collective names never being linked automatically are unchanged. A suggestion or duplicate pair that only a second reading of an alias, a linked spelling or a preferred name produced is no longer offered.
- **Search.** A query is the user's own text, and which representation they typed cannot be known, so it is read two ways and no more: literally and once (`authorQueryKeys`). Labels and terms are text as shown (a mention's or an alias's display text, or a person's preferred name) and are never read again. Analytics gives the selector each author's keys (`searchKeys`) and its own matcher (`authorKeySearchMatches`); the shared selector components changed only in comments. So `A < B` finds only `A < B`; the stored spelling `A &amp;lt; B` finds `A &lt; B`; and `A &lt; B` finds both, being that name's display text and, read once, `A < B`. A blank query, or one blank once read (`&nbsp;`), matches everything, as before. ORCID search and sorting are unchanged, and search only filters what is listed: no grouping, suggestion or selection depends on it.
- **Selections.** Analytics selections are session state and are not persisted. A selection's entity key is never read as a name: a prefixed key is used as it is, and a legacy bare label is still converted by reading it once, as stored text. After a link, merge or undo, selections reconcile as before.
- **The list view** shows `normalizeAuthorDisplay(author)` for the first three names, as React text, followed by ` et al.` as before; the `<textarea>` helper is removed. It now uses the same reading as Analytics and the identity manager: named references other than the decoder's six (`&alpha;`), references without their semicolon, hexadecimal references with an uppercase `X` and numeric references to no character appear as written, a surrogate pair written as two references appears as its character, and a no-break space appears as a space.
- **Unchanged: the server's checks.** The identity RPCs still receive the exact stored spelling as `p_expected_author` (`create_author_identity_from_mention`, `link_author_mention_to_identity`), and the server still compares it with the stored author, byte for byte, before it writes. Stale links, mismatch rejection, replacement authorization, the collective restriction, the ORCID rules, linking, unlinking, merging and undoing a merge are unchanged. A preferred name is sent as typed.

**How preferred names are compared.** A preferred name is the label a person is shown by. It is shown exactly as stored and compared as that text: it is keyed with `authorDisplayKey`, the same fold, and its character references are never read. Nothing records which representation a stored name holds (the database fills a blank name with the author as stored, the Create form starts from the text shown, and the user can type anything), so any reading would be a guess. A person created with the form's default name is compared by the text that name shows: a person named `A &lt; B` is suggested for a mention shown as `A &lt; B`, and found by `A &lt; B` and by the stored spelling `A &amp;lt; B`; it is not suggested for or found by `A < B`, and not paired with a person named `A < B`. Keying the name after one reading, as on `main` before this change and in its first version, compared every default name that kept a reference by a second reading of it. The review of that version chose the literal comparison, and 003B made it, accepting its cost: a legacy preferred name that holds a stored spelling, such as `Garc&#xED;a, Ana`, no longer matches `García, Ana` by itself. A linked spelling or an alias that shows `García, Ana` still supplies that match, and an ORCID still suggests the person for a mention with the same iD, each as its own evidence; a person the database named from a blank entry is linked to the mention it was named after, so that mention's spelling keeps matching while the link stands. No name is rewritten, and no field records a name's representation. Besides this comparison, 003B changed no behaviour: the stored names, the Create form's default, renaming, the database's fallback, and the one reading that paper authors and aliases get are as the first version left them. A suggestion is never applied without the user.

### Evidence (Q3 part 3)

- **Reproduction.** On `main` at `29284693`, with synthetic names only, the four findings reproduced through the committed functions and components: the two key functions disagreed for every doubly escaped spelling tried; Analytics grouped `A &lt; B` with `A < B`; `A < B` found `A &lt; B` while the stored spelling found nothing; a linked spelling and an alias each produced a false suggestion, and a false duplicate pair appeared; and the list showed the `<textarea>` results above. On the first version's head, `a3ac11f`, a synthetic probe showed what keying preferred names after one reading cost: a person created with the Create form's default `A &lt; B`, from the stored `A &amp;lt; B`, was keyed as `A < B`, so it was suggested for a paper whose author is `A < B`, paired with a person named `A < B`, and listed by Analytics for `A < B`; and a person known only by that name was found by `A < B` but not by its stored spelling.
- **Tests.** 87 new tests, in two new files and five existing ones. 003B added 28 of them and rewrote the four that asserted the earlier comparison of preferred names:
  - `authorRepresentation.test.ts` (62, new): the readings and keys and the agreement of the two key functions; grouping and per-paper credit; suggestions, with the false ones from aliases and linked spellings gone and the real ones, ORCID suppression and ambiguity kept; duplicate pairs; name terms; the query readings; person search; Analytics search keys; selections across a link; and, from 003B, preferred names compared as the text they show: suggestions, duplicate pairs, name terms and person search for a person named with the Create form's default, a legacy name with and without a linked spelling, alias, linked-spelling and ORCID evidence kept independent, one term per shown name, and every term keyed as it is shown.
  - `PaperList.authors.test.tsx` (6, new): the list's author cell against the application's decoder, the formatting, markup kept as text, and the first-three rule.
  - Added to existing suites: Analytics grouping, counts and search, desktop and mobile (`AnalyticsContent.authorCanonicalization`, 4; `AnalyticsContent.identityResolution`, 6, five of them for a preferred name compared as it is shown); the identity manager's create, suggestion, link and chooser search (`AuthorIdentityManager`, 5, two of them for a person named with the Create form's default); the exact arguments of both mention RPCs (`useAuthorIdentities`, 1); and the decoder's callers, which now include the list view (`decodeHTMLEntities.callers`, 3).
- **Negative controls.** Eight scratch variants, never committed. Six restore a defect found on `main`: mentions keyed from display text again; an alias, and separately a linked spelling, keyed as stored text; `authorSearchMatches`, now used only by tests, reading its label again; the Target Authors selector given its old search terms and matcher; and the `<textarea>` decoder. Two inject a regression `main` never had: the display text, and separately a re-read spelling, sent as the expected author. Each fails new tests for its own reason, the first injected one also an existing test that already guarded it, and the tree was restored byte for byte after each. 003B ran five more, also never committed: the preferred name keyed after one reading again, in the unit and component tests and separately in the local-stack test; the linked spellings' name terms removed; and the preferred name's one-reading key, as the first version had it, added back to person search only, and separately to the Analytics search keys only. Each ran only test files that 003B changed: the Vitest variants three or two of them, and the local-stack variant its one test, after the sign-in setup. The first failed 22 of the 202 tests in its three files, each added or changed by 003B, and the local-stack test where the paper with the plain spelling was offered a link to the person; the linked-spelling variant failed 17 of the same 202, 13 of them older, each needing evidence that only a linked spelling carries; and the two search variants failed 3 of 175 and 7 of 89 tests, each of person search or of search keys, while the suggestion and duplicate tests in the same files passed. The tree was restored byte for byte after each.
- **Local stack.** `e2e/author-identity.spec.ts`, in the `e2e-local` lane, gained one test, which 003B extended. It inserts three synthetic papers through the app's own client, two with the stored spelling `Quill &amp;lt; Zephyrine` and one with `Quill < Zephyrine`, and checks the real UI against the local database: the list and the identity manager show `Quill &lt; Zephyrine`; Analytics lists two authors before the person exists and after the link, and three options in between, two of which, the person and the third paper's unlinked mention, show the same text; its search is checked against the rules above in all three states; the person is created from the first paper with the Create form's default name, submitted unchanged; the third paper is linked through its suggestion, labelled Same normalized name; and the paper with `Quill < Zephyrine` is offered no link, before or after. Both writes send the stored spelling as the expected author, and the server accepts it. The test then reads the rows back by their ids: the three author arrays are unchanged, the person's stored name is the default, and the two links carry author index 0 and the stored spelling as their snapshot; the plain spelling has no link. On 2026-12-14 the spec's 18 tests passed locally (19 with the sign-in setup), with the first version of the test and with 003B's. With preferred names keyed after one reading again, 003B's version failed where the paper with the plain spelling was offered a link. Run against `main`'s source in 003A, the first version failed at its first Analytics check, which 003B did not change.

### Merge and release (Q3 part 3)

- **Merge.** PR #398 merged on 2026-12-14 at 15:26:10 UTC as `b4ef9faafc3a5162828015b7190a95b965e9d084`: one regular merge, pinned to the approved head `db6e3eac98a99ab2c4f74ccabcc0c846739f5b19`, with parents `29284693` and `db6e3eac` and tree `d11c3e02e0c219f0e332f02ca1f134ec7140bbd2`, the head's own tree. Its eight commits changed fifteen files, with 2,367 lines added and 109 removed: `authorNames.ts`, `authorIdentity.ts`, three components, seven test files, `e2e/author-identity.spec.ts`, a comment on that spec's entry in `scripts/e2e-local.mjs`, and this document. No dependency, workflow, migration or Edge Function changed. The branch `fix/author-representation-boundaries` was kept.
- **PR checks** on the approved head, all successful on attempt 1: Validate `49299312080` (lint 0 errors and 18 warnings; the three-project typecheck and the Suggest test typecheck; 310 files, 10,984 tests; both production builds), DB Tests `49299312010` (34 files, 4,151 tests), E2E (local) `49299312018` and CodeQL `49299308105`, whose three analyses succeeded. Validate, DB Tests and E2E each tested the pull request's synthetic merge `c6e4194c`, whose tree is the merged tree. In E2E, `e2e-local` passed 304 tests and `e2e-evidence` 51, with no failed, flaky, skipped or retried test, and all seven post-run verifiers passed. The lane's CI reporter prints no title for a passing test. That the amended author test ran and passed therefore rests on its spec, `e2e/author-identity.spec.ts`, being in the lane's spec list and on all 304 tests passing; it has no result line of its own. The `paper-comparison` flake seen in an earlier E2E run of this pull request did not recur; its cause is not established, and nothing here changes it. Extension did not run: on pull requests it runs only when a path it watches changes, and none did.
- **`main` CI on the merge**, all successful on attempt 1: Validate `49321593472` (TypeScript 5.8.3; lint 0 errors and 18 warnings; the three-project typecheck, then the Suggest test typecheck, `npm run typecheck:suggest-tests`, in about 1.6 s; 310 files, 10,984 tests, among them the six Suggest suites' 430 and the handler's 214; both production builds), DB Tests `49321593371` (34 files, 4,151 tests, with its residue and clean-state checks), Extension `49321592587` (30 real-browser tests; the packaged archive matches `dist-extension/`) and CodeQL `49321591200`, whose three analyses succeeded. E2E does not run on pushes to `main`; the merged tree is the tree it tested. Read after the release, the open code-scanning alerts were 1, 16, 17 and 18, as before, and no Dependabot or secret-scanning alert was open.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_6urRrhzVyAWQcKCYLJeqfKM7WeuH`, built from `b4ef9faa` on `main` and READY at 15:26:37.817 UTC, and all four Production aliases were assigned to it. Nothing was deployed or promoted by hand.
- **Served files.** The nine files served before and after the release were fetched signed-out and compared. Seven are byte-identical: the stylesheet `index-bJeleSBb.css`, both branding images, the lazy chunk `browser-BzBbrBKd.js`, the normalization Worker `normalization.worker-BMkuB9Qy.js`, `robots.txt` and `placeholder.svg`. The entry chunk changed from `index-Czl4C1i2.js` (2,005,480 bytes, SHA-256 `70a8d35f83cb2ebf7e86c03c8e7fe8be42bd16c7b37ff19b26cc5b0de7c1267f`) to `index-C9JLqryV.js` (2,005,917 bytes, SHA-256 `a4be41902bb131857a8267a86fdb21fc8b71c7d12f625344030c2d6d66f15c1f`), 437 bytes more, and `index.html` (1,176 bytes) differs only in that file name. After the release, Production answered 404 for the previous entry chunk.
- **The tested build.** Once its two client values are replaced by the placeholder values of a local production build made during 003B, the served entry chunk equals that build's entry chunk, `index-CGZ1UoVe.js` (2,005,888 bytes), byte for byte. That build's source differed from the approved head at most in docs and two code comments. The 29 bytes between the two files are the difference in length of those two values. The CI builds of the approved head, in the pull request and on `main`, report the same file name, which Vite derives from the content; their bytes were not downloaded. So the served entry chunk is the tested code with Production's two values, which does not show that every build is reproducible.
- **Environment minimization.** A structural check of the served files, derived from the [frontend environment](#merge-and-release-frontend-environment) release's, passed 15 of 15. The JavaScript holds no environment object, no `VITE_VERCEL_*` text and neither unused `VITE_SUPABASE_*` name, no file references a source map, and the new deployment's SHA, ID and host appear in none of them. The entry chunk still reads the two required names through the static `switch`: run in an isolated JavaScript context, its functions returned the two values Production served before and refused 11 other names. Both values are unchanged and each occurs as often as before. The check covers those shapes; it is not a full secret scan.
- **Smoke.** A signed-out Production smoke passed 13 of 13: `/` redirects to `/auth`, which shows the Sign In tab and the Privacy Policy link; the Privacy Policy page, back and forward, and the NotFound page work; the page loads the new entry chunk and the stylesheet, and the Worker file and both branding images are served. There was no uncaught page error, the ten requests all went to the app's own origin and none failed, and no cookie or storage entry was set. The Worker file was fetched, not run. The smoke used no account: no author name, person or Analytics view was exercised in Production, and no Production author record was read.
- **Supabase.** All seven Edge Functions were unchanged before and after the release, in version, bundle hash, update time, status and `verify_jwt`: `analyze-paper` 35, `fetch-paper-metadata` 27, `delete-account` 7, `get-gemini-provider-quota` 10, `search-consensus` 3, `search-pubmed` 7 and `suggest-paper-organization` 20 (`ezbr_sha256` `6f03ecb62f4783411a7d81a9dea1ef743f7825645c0af1777a1369a0c0da84a1`). No migration, Edge deploy or hosted database operation was part of the release. This is function metadata only; it says nothing about the migration ledger, the authentication settings or the database's contents.
- **Recovery.** The previous Production deployment, `dpl_DpkhPHBSEw73y3UMT558nEwRnHEC` (`29284693`), stayed READY as the recovery candidate. Rolling back to it would bring back the old grouping, search and list decoder. No recovery was needed or made.
- **Who checked what.** Independent review accepted the release (`PAPERLUME_CODEQL_Q3_AUTHOR_REPRESENTATION_003C_ACCEPTED`). Review verified the merge, its ancestry and tree, the `main` CI from its original logs, the deployment and its four aliases, and the Edge Function metadata; the review before the merge had verified the PR's final CI from its original logs. The served-file comparison, the environment check and the smoke are the executor's measurements, which review accepted without repeating them. The author behaviour itself rests on the tests, negative controls and local runs under [Evidence (Q3 part 3)](#evidence-q3-part-3), accepted in review before the merge, and on the CI runs above. The Vitest suites cover Analytics in its desktop and mobile layouts; the local-stack test ran the real application only in the E2E lane's desktop Chromium project.
- **What remains.** This release left the guard against HTML sinks open; [part 4](#html-sink-protection-codeql-q3-part-4), merged on 2026-12-16 as PR #400, has since added it. The CSV parser's splitting of list columns stays open, with the rest of Q3, under [What remains after part 2 (Q3)](#what-remains-after-part-2-q3). CodeQL group Q4, alerts 1, 16, 17 and 18, was separate work: it merged on 2026-12-26 as PR #413, and CodeQL's analysis of the merged commit closed the four alerts; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4).

### Limitations not changed here (Q3 part 3)

- **No data is repaired.** No stored author, alias, preferred name or link changes. Whether a doubly escaped stored name is a source's literal text or an escaping artefact cannot be told from the row, the same ambiguity as historical `raw_keywords`, so such a name keeps showing its reference as text, now on every surface named above.
- **The list's text changes for some names.** Names holding references the application does not decode now appear as written in the list, as they already did in Analytics and the identity manager. How many stored names this affects is unknown: no Production data was read.
- **Preferred names that hold a stored spelling.** Such a name, `Garc&#xED;a, Ana` for example, is compared as the text it shows and no longer matches `García, Ana` by itself; see how preferred names are compared, above. Nothing renames a person automatically.
- **Other author renderings are unchanged.** The duplicate review and comparison dialogs show stored author text as it is; the Add Papers file preview and the PubMed and Consensus search results show text before import; Edit Paper shows the stored text it edits; CSV export writes the stored text.
- **Stale tabs.** A tab loaded before the frontend deploy keeps the old grouping, search and list decoder until it reloads.

## HTML-sink protection (CodeQL Q3, part 4)

**Status: merged and live in Production** (`PAPERLUME-CODEQL-Q3-HTML-SINK-GUARD-004A`, corrected by `-004B` after an independent review, merged and released by `-004C`, all on 2026-12-16; see [Merge and release (Q3 part 4)](#merge-and-release-q3-part-4)). PR #400 merged as `573efff0`, and independent review accepted the release. It is preventive hardening: no exploitable cross-site scripting in PaperLume was demonstrated. It takes on the guard against HTML sinks that Q3 left open. It removes one unused component, which held the only raw-markup rendering in production source, and adds a source guard to the Vitest suite that the required `validate` job runs. No migration, RPC, Edge Function, dependency or workflow changes, and no value is stored, decoded or displayed differently. Its findings come from an inventory of the source, not from a CodeQL alert, and it closed no alert.

### What the sink inventory found

The 770 tracked script files on `main` at `2d6e51ce`, leaving out three that only declare types, were parsed, and every hit in production source was then read by hand, with the two HTML pages and the committed SVG files.

- **One raw-markup construct, in a component nothing uses.** `ChartStyle` in `src/components/ui/chart.tsx`, the shadcn/ui chart wrapper that came with the project's template, built a stylesheet as text from a chart's id and from the keys and colours of its configuration, escaped none of them, and gave the text to a `<style>` element through `dangerouslySetInnerHTML`.
  - **What it could do.** A value there could add CSS rules of its own, for any part of the page. It could not add elements where React renders in the browser, as PaperLume does: `</style>` inside the text does not end the element there. It would if React rendered to a string on a server, which PaperLume does not do. An isolated copy given inert markers behaved this way in jsdom and in Chromium.
  - **What could reach it.** Nothing. No file imports the module in any form, nothing refers to a name it declares, no test or document relies on it, no commit in the history ever imported it, and it is in none of the module graphs Rollup builds for the app, the Worker and the extension. So no vulnerability in PaperLume was demonstrated: it was a hazard for the next person to use the component.
- **Nothing else in production source renders markup.** Text reaches the page as React children, and as `textContent` in the extension's popup. Exports are offered as file downloads. The one `<link>` element built in code is the privacy page's canonical address, made from constants. Project and Tag colours, which users choose, reach single CSS properties only. The two HTML pages load one module each and hold no code.
- **Elsewhere.** Tests and e2e specs parse and read markup on purpose. The `fetch-paper-metadata` Edge Function reads text out of PubMed XML and the JATS in Crossref abstracts with a small lexer (`supabase/functions/_shared/xmlText.ts`) and regular expressions; it has no DOM parser and renders nothing. Two brand-asset scripts give Playwright pages built from committed SVG, fixed text and their own screenshots. None of these ships to a browser, so the guard does not cover them.

### The HTML-sink fix

- **The component is removed, not rewritten.** A safe stylesheet builder would be new code with no user. Analytics draws its charts with Recharts directly (`src/components/papers/AnalyticsContent.tsx`), so Recharts stays, unchanged.
- **The guard.** `src/test/htmlSinkGuard.ts` parses every production script under `src/` and `extension/`, and every script in `public/`, with the TypeScript compiler already in the repository, and reads `index.html` and any HTML page in those directories. `src/test/htmlSinkGuard.test.ts` runs it on the repository, so `npm test`, and with it the `validate` job, fails on a finding and names its file, line, column and rule:

  | Rule | Reports |
  |---|---|
  | `react-raw-html` | `dangerouslySetInnerHTML` and `__html`, as a JSX attribute, an object key, a property or a destructured prop |
  | `markup-write` | a write to `innerHTML`, `outerHTML` or `srcdoc` by any assignment, bracket access, destructuring or `Reflect.set`, and an object key with such a name |
  | `markup-insertion` | `insertAdjacentHTML`, `createContextualFragment`, `DOMParser`, `parseFromString`, `setHTML`, `setHTMLUnsafe`, `parseHTML`, `parseHTMLUnsafe`, `document.write`, `document.writeln`, and an editing command that is `insertHTML` or may be decided at run time |
  | `markup-attribute` | the `srcDoc` prop, and `setAttribute` with `srcdoc`, an `on…` handler or a name that may be decided at run time |
  | `style-or-script-injection` | a `<style>` or `<script>` element built in code, an element that a document creates under a name that may be decided at run time, `insertRule`, `addRule`, constructed and adopted stylesheets, and CSS text given to `cssText`, `.style` or the `style` attribute |
  | `html-page-code` | an inline script, an inline handler or `srcdoc` in an HTML page |
  | `unscanned-code` | an import, a re-export, a dynamic import or a `new URL(…, import.meta.url)`, such as a Worker's, that leads to a script the scan did not read, names no declared package, or has a path that may be decided at run time |
  | `unparsable-source` | a file with syntax errors |
  | `evaluation-limit` | a key, a name or a path that the guard stopped working out; see below |

- **What it accepts.** It judges syntax, not words. Comments, strings, types and rendered text may name any sink or hold any markup, so `p < 0.05`, `A &lt; B` and a title that contains `<b>` are never findings. Reading `innerHTML`, writing `textContent`, building other elements with `createElement`, event handlers and React `style` objects are accepted too.
- **How it reads a key.** It reads strings, template literals and `+`, each side of a conditional, `??`, `||` and `&&`, and the value a name is declared with in the same file. What a name refers to follows TypeScript's own scope rules, so two functions can use one name for different things.
- **What it knows and what it does not.** The texts a key can be are kept apart from whether it can also be something decided at run time. `wide ? "title" : name` is both. A `const` is the value it is declared with; a `let`, or a parameter or a destructured name with a default, can be that value or anything else. A sink's name among the known texts is reported whatever else is possible. One unknown possibility is enough for the rules that refuse a choice made at run time: an attribute's name, the name of an element a document creates, an editing command and a module's path. In `x[key]` and in `React.createElement(Component)` it passes, as most of those are ordinary.
- **Its evaluation is bounded.** A key is followed through at most 64 expressions and names, and to at most 64 different texts, of at most 1,000 characters where they are joined from parts. How many texts a `+` makes, and how long they are, is checked before any is built. A text defined through itself is recognized, and each name and each key is worked out once. What passes a limit, or is defined through itself, is reported as `evaluation-limit` and never taken as harmless. No key in this repository or in its installed packages was found to need more than 6 texts, 51 characters or 9 steps. These limits bound how far a key, a name or a path is followed. They do not bound the time or memory of a whole scan, which grows with the files it reads.
- **It cannot pass by reading too little.** A missing directory or page, a source directory with nothing to scan, a symbolic link, or a file type it does not know stops it with an error. In `src/` and `extension/` it leaves out `node_modules` and, by path, test files (`__tests__/`, `*.test.*`, `*.spec.*` and `src/test/`), and reports production code that imports one; a hidden file of a type it does not know, such as an editor's swap file, is passed over. In `public/` it leaves out nothing but macOS's `.DS_Store`, because Vite copies that directory to the site as it is, whatever a file is called and wherever it lies. The extension build copies no such directory (`publicDir: false`).
- **No exceptions.** Production source has no finding, and the guard has no list of excused places. A construct that must stay needs a reviewed change to the guard that names that one construct, what may reach it and why it cannot go. A path or a directory is never excused as a whole, and a comment in the code excuses nothing.

### Independent review of the guard

The first version (`004A`) passed its own tests with three defects, which an independent review found. They were corrected in the same pull request (`004B`):

- **It could run for ever.** It collected constants by their spelling, for the whole file at once, and repeated that until nothing new turned up. In a file whose functions use `key` and `name` for different things, which is ordinary code, that can form a circle which makes a longer text in every round. A scan is synchronous, so Vitest's timeout could not have ended it. None of the repository's 770 scripts has such a circle, but PaperLume's own minified bundle, where short names return in thousands of functions, was too much for the first version: it did not finish with the 10 seconds and the 1 GB of memory it was given. The corrected one reads it in about 1 second.
- **It dropped the unknown side of a choice.** `setAttribute(wide ? "title" : name, value)` was read as `title` and passed. Element names, editing commands, module paths and Worker addresses had the same gap, also through a `const` or inside a joined text.
- **It read `public/` like source.** A script or a page there with a test's name, or in a `node_modules` directory, was left out although the build ships it.

Checks of the correction found smaller gaps of the same kind, and it closes them too; these are the main ones. The value that a `let`, a parameter or a destructured name is declared with was not read. A default inside a destructuring assignment hid what else can arrive, so `({ document: { write } = other } = window)` and `({ css: element.style = {} } = theme)` passed. And a path such as `papaparse/../../scripts/tool`, which Vite follows out of the package, was taken for the package itself.

No production code and no file in `public/` had any of these forms, so the first version's answer for the repository, no finding, was right, and it is the same now.

### Evidence (Q3 part 4)

- **Tests.** `htmlSinkGuard.test.ts` (220 tests, new; 137 in the first version): the scan of the repository itself, which also compares what it read with the files in `public/`; each rule on inline source, by exact result, so a fixture that reports too much fails as well; the constructs it accepts; which declaration a name refers to; texts known only in part; both sides of every limit; HTML pages; and how it finds files, in temporary trees. Thirteen inputs made to keep a scanner busy, such as the review's example, a key with 2^40 texts and 20,000 constants in a row, are scanned in a separate process that is stopped after 30 seconds.
- **Negative controls.** Temporary changes, none committed, each run through the suite and restored byte for byte.
  - *The first version, nine.* Six add something the guard must report: the removed component as it was, a new file in the app and one in the extension, `element[TARGET] = text` with `const TARGET = "innerHTML"`, a props object with `dangerouslySetInnerHTML`, and a re-export from `supabase/functions/`. Two take the source away: with `extension/` missing, or holding nothing to scan, the suite stops with an error. One adds scientific text and passes.
  - *The correction, fourteen.* With the first version's scanner, or with only its way of finding names, the separate process never finishes its first input, which is ordinary code, and is stopped, and the suite ends and fails. With names found by spelling but the limits in place the scan ends and gives wrong answers. Without the limit on texts, on their length or on the steps, with limits that are reached in silence, with the unknown side of a choice dropped, with the exclusion of test names or of `node_modules` applied to `public/`, and with the smaller gaps opened again, the tests written for each fail. The removed component, put back as it was, fails the scan of the repository, and fails `npm test` with that one test. A component and a page in `public/` that show `p < 0.05`, `95% CI`, `R&D`, `A &lt; B`, `A < B`, an unknown reference, non-ASCII names and the text `<script>alert(1)</script>` are read and pass.
- **The claims, form by form.** The scanner gives the expected answer on 3,162 generated fragments, one for each combination of a name and a syntactic form that the rules claim, and on 104 ordinary ones that it should accept; for the first version these found two gaps and a false alarm, which were fixed. For the correction it was also run on 7,198 combinations of a place that takes a key, a way to write the key and a harmless or a prohibited text, on 957 combinations of a way to reach a document and a way to use it, and on 132 cases of a name that an inner scope declares again. On all 770 script files of `2d6e51ce`, tests and tools included, both versions report the same, and they find the same sinks as the separate scanner written for the inventory, on the same 15 lines.
- **What programs do, against what the guard reads.** 140,000 small random programs, full of names that hide each other, were generated and read as scripts or as modules, and the 100,363 valid ones were run. Every value that reached a key and every document that was written to, 434,250 in all, was one the guard knew of, unless it had said that the key can be something else or that it stopped. Another 79,079 programs, which write to a property in every kind of assignment and destructuring pattern, were run too: the guard reports the 67,708 in which a sink can get anything but an object literal for `.style`, and no other.
- **What Vite ships, against what the guard reads.** The repository's own version of Vite built a `public/` directory of 544 files with odd names in odd places. It shipped all of them, and the guard reads each of the 400 scripts and pages among them. It also built 91 paths in five kinds of import. None brings a file that the scan leaves out into the bundle unreported, apart from the redirects named under the limitations.
- **The scanner's own branches.** To check that the tests protect the scanner, 293 small changes to a copy of it, such as a name dropped from a table, a condition removed or a limit moved by one, were each run against the suite. 292 fail it. The last one gives the same answers and only takes longer when one name is declared thousands of times. An earlier round left 11 more unnoticed, and two rounds for the first version 14 and 2; each of those led to a new fixture or to simpler code.
- **Cost.** Measured here on Node 26, the first scan of the repository in a process takes about 0.6 seconds, against about 0.4 before the correction, and the suite about 2.4 seconds against 1.6, of which 0.7 is the separate process. The review's example takes less than a millisecond, and a key with 2^40 texts does too. The work grows with the size of a file and no faster: the dearest input found within the limits took 3 to 4 milliseconds per kilobyte.
- **Representation.** No existing test changed. The 46 existing files that cover the decoder and its callers, normalization, acquisition, author names, identity and display, Analytics, provider text, the extension and the other source guards, 1,757 tests, pass.
- **The build.** Built here from this branch and from `2d6e51ce`, the stylesheet loses 26 rules, 2,331 bytes, that only the removed component's class names produced and that nothing left in the app uses; it is now `index-BsvrjZnA.css`. The entry chunk keeps every byte but is renamed from `index-CGZ1UoVe.js` to `index-D86IRYWk.js`, because Vite's hash covers the stylesheet's name too, and `index.html` differs only in those two names. The other six web files and all eight extension files are identical. A release was therefore expected to serve a new stylesheet and a renamed entry chunk, with no visible change. It served both, and no computed style changed on the signed-out pages; see [Merge and release (Q3 part 4)](#merge-and-release-q3-part-4). The entry chunk names here are those of local builds with placeholder client values, not Production's. The correction changes no file of either build.
- **Local validation** on Node 26, with the CI placeholder values: lint 0 errors and 18 warnings, as before; the three-project typecheck and the Suggest test typecheck; 311 files, 11,204 tests (310 and 10,984 before this pull request); and both production builds.

### Merge and release (Q3 part 4)

- **Merge.** PR #400 merged on 2026-12-16 at 19:35:23 UTC as `573efff06b57ce4ea2f9b1e5c883295f6695b629`: one regular merge, pinned to the approved head `785d6e838469245e0b71faa32a749cf535571c1c`, with parents `2d6e51ce` and `785d6e83` and tree `603a4eebedfed5db0f71b2a7048e339b875dd75a`, the head's own tree. Its seven commits changed four files, with 1,659 lines added and 306 removed: `src/components/ui/chart.tsx`, removed; `src/test/htmlSinkGuard.ts` and `src/test/htmlSinkGuard.test.ts`, new; and this document. No dependency, workflow, compiler configuration, migration or Edge Function changed. The branch `fix/html-sink-boundary-guard` was kept.
- **PR checks** on the approved head. Validate `49828970026` (lint 0 errors and 18 warnings; the three-project typecheck and the Suggest test typecheck; 311 files, 11,204 tests, 220 of them the guard's; both production builds), DB Tests `49828970030` (34 files, 4,151 tests) and CodeQL `49828947651`, whose three analyses succeeded, all passed on attempt 1. E2E (local) `49828969858` passed only with its second attempt, below. Validate, DB Tests and E2E each tested the pull request's synthetic merge `59eba5d2`, whose tree is the merged tree; CodeQL analysed the head itself. The Vercel Preview was built and not opened. Extension did not run: no path it watches changed.
- **E2E took two attempts.**
  - *`e2e-local`, attempt 1* (job `153531500032`) was cancelled at the job's 30-minute limit and is not a pass. The download of 22.7 MB of Ubuntu packages had taken 6 min 56 s. 240 tests had passed and 64 had no result; neither of the job's two post-run verifiers ran; the generated sign-in state was left on the disposable runner; and the final clean-state check failed. The local stack was torn down.
  - *`e2e-local`, attempt 2* (job `153688479019`) was one rerun of that job alone, explicitly authorized for this case. On the same synthetic merge the download took 2 s, and all 304 tests passed in 20.1 minutes, with none failed, flaky or skipped. Both verifiers passed, the sign-in state was removed and the clean-state check passed. There was no third attempt.
  - *`e2e-evidence`* (job `153531499511`) passed on attempt 1, with 51 tests and five post-run verifiers. GitHub lists it again under attempt 2, as job `153688483743` with its original times: the result was carried forward, not run again.
  - Together, all 355 tests and all seven post-run verifiers passed on the merged tree, and no CI exception was needed.
- **`main` CI on the merge**, all successful on attempt 1: Validate `49886224968` (lint 0 errors and 18 warnings; the three-project typecheck, then the Suggest test typecheck, `npm run typecheck:suggest-tests`; 311 files, 11,204 tests, among them the guard's 220, which took 2.4 s; both production builds), DB Tests `49886225185` (34 files, 4,151 tests, with its residue, catalog and clean-state checks), Extension `49886224937` (30 real-browser tests; the packaged archive matches `dist-extension/`) and CodeQL `49886222497`, whose three analyses succeeded. E2E does not run on pushes to `main`; the merged tree is the tree it tested. Read before and after the release, the open code-scanning alerts were 1, 16, 17 and 18.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_FZRc7X6fTt7SRQLCvfZn6M1xnPx7`, built from `573efff0` on `main` and READY at 19:35:52.825 UTC, and all four Production aliases were assigned to it. Nothing was deployed or promoted by hand.
- **Served files.** The nine files served before and after the release were fetched signed-out and compared. Six are byte-identical: both branding images, the lazy chunk `browser-BzBbrBKd.js`, the normalization Worker `normalization.worker-BMkuB9Qy.js`, `robots.txt` and `placeholder.svg`. The other three:
  - **The stylesheet lost 26 rules.** It changed from `index-bJeleSBb.css` (79,834 bytes, SHA-256 `6990342ecfc3a4f7973a3142b7b2545223cc4c890a1cb18e62b3ce30fe305b31`) to `index-BsvrjZnA.css` (77,503 bytes, SHA-256 `8decac11fa7732bb04b0c1b9d09677e44df2052f4370b48c3ef4a28329cfc450`), 2,331 bytes or about 2.9% less. Of 1,114 rules, 1,088 are left, unchanged and in the same order, and none was added. The 26 belong to 28 class names that only the removed component used. The new file is byte-identical to the stylesheet of the local build under [Evidence (Q3 part 4)](#evidence-q3-part-4).
  - **The entry chunk was renamed, not changed.** `index-C9JLqryV.js` became `index-gaGz0LWs.js` with the same 2,005,917 bytes (SHA-256 `a4be41902bb131857a8267a86fdb21fc8b71c7d12f625344030c2d6d66f15c1f`). The CI builds, made with placeholder client values, name theirs `index-D86IRYWk.js`.
  - **`index.html`** (1,176 bytes) differs only in those two file names.
  - After the release, Production answered 404 for the previous entry chunk and stylesheet. Tabs opened before the release were not tested.
- **Environment minimization** carries over from [part 3's release](#merge-and-release-q3-part-3) by byte identity. The entry chunk, the lazy chunk and the Worker have the SHA-256 they had when they passed its 15 checks, so the checks were not repeated. `index.html` and the stylesheet, the two files with new bytes, were searched too: neither holds the new deployment's SHA or ID, a `VITE_VERCEL_*` name, an unused `VITE_SUPABASE_*` name or a source map reference. These are bounded checks, not a full secret scan.
- **Smoke.** The signed-out Production smoke that part 3's release used passed 13 of 13, before and after the release. Because the stylesheet changed, the sign-in, sign-up, Privacy Policy and NotFound views were also checked in a wide and a narrow window. All 10 checks passed, none of the 111 class names on those pages is among the 28, and all 458,742 computed style values of their 932 elements equal those read before the release. As a control, taking one used rule, `.rounded-lg`, out of the stylesheet inside the test browser gave 32 differences and two failed checks. No account was used, so no signed-in page, Analytics included, was exercised in Production, and the Worker file was fetched, not run.
- **Supabase.** All seven Edge Functions were unchanged, in version, bundle hash, update time, status and `verify_jwt`, at the versions listed under part 3's release. No migration, Edge deploy or hosted database operation was part of the release. This is function metadata only; it says nothing about the migration ledger, the authentication settings, secrets or the database's contents.
- **Recovery.** The previous Production deployment, `dpl_BB5AnqFQnP4cSk75WTcULqVVgL7Q` (`2d6e51ce`), stayed READY as the recovery candidate, and so did the older `dpl_6urRrhzVyAWQcKCYLJeqfKM7WeuH` (`b4ef9faa`). No recovery was needed or made.
- **Who checked what.** Independent review accepted the release (`PAPERLUME_CODEQL_Q3_HTML_SINK_GUARD_004C_ACCEPTED`). Review verified the merge, its ancestry, tree and four files, the `main` CI results with the relevant original logs, the deployment, its four aliases and both recovery deployments, and the Edge Function metadata. The list of open alerts, the served-file comparison, the smoke and the computed styles are the executor's measurements, which review accepted without repeating them. The guard itself rests on the tests and negative controls under [Evidence (Q3 part 4)](#evidence-q3-part-4) and on the CI runs above.
- **What remains.** The release does not show that PaperLume has no cross-site scripting; see the limitations below. The CSV parser's splitting of list columns stays open, with the rest of Q3, under [What remains after part 2 (Q3)](#what-remains-after-part-2-q3). CodeQL group Q4, alerts 1, 16, 17 and 18, was separate work: it merged on 2026-12-26 as PR #413, and CodeQL's analysis of the merged commit closed the four alerts; see [Test-oracle hygiene](#test-oracle-hygiene-codeql-q4). The slow package download is separate too: it also preceded the cancellation of `e2e-local` on PR #399, where the same 22.7 MB took 5 min 56 s. Its cause is not established, and no workflow or time limit was changed for it.

### Limitations not changed here (Q3 part 4)

- **A source rule, not a proof.** The guard finds the named constructs in this repository's own source. It does not follow data, so it does not see a key or a document that arrives by an assignment, out of an object's field, an array or an enum, from a function or another file, through an operator it does not read, or as text built at run time; props spread from an object built elsewhere; or an API it does not name, or knows only under its own name, such as `createElement` imported as `h`. It judges an import by its path and is not Vite's resolver, so it does not notice a `package.json` that sends a file or a directory elsewhere, or a test file beside a directory of the same name. The header of `htmlSinkGuard.ts` lists these limits in full. It is not a taint analyzer, a monitor of the running page, a scanner of dependencies or a complete URL policy. It replaces neither CodeQL, human review, a Content Security Policy nor Trusted Types, and it does not show that PaperLume has no cross-site scripting.
- **Dependencies are not read.** What a package does inside itself is not covered.
- **Nor are data files.** Stylesheets, images, SVG included, JSON and text files in the scanned directories are listed, not examined, so a script inside a committed SVG would not be reported; the inventory found none. A page or a source directory that ships from a new place has to be added to the guard's layout.
- **Addresses and code made from text are separate.** `javascript:` links, `window.open`, the plain address of a frame or a Worker, `eval` and `new Function` are not its subject. No Content Security Policy or Trusted Types enforcement is added.
- **It leans towards a report.** An object key named `innerHTML`, anything but an object literal assigned to a property named `style`, `innerHTML = ""`, and an attribute's name or a module's path that the guard cannot read are reported although some such code is harmless.

## Test-oracle hygiene (CodeQL Q4)

**Status: merged, and the four alerts are closed** (`PAPERLUME-CODEQL-Q4-REMEDIATION-001`, merged by `-001B` on 2026-12-26; see [Merge and alert outcome (Q4)](#merge-and-alert-outcome-q4)). PR #413 merged as `b201fc62`. It corrects the test code behind the four CodeQL alerts that were still open, 1, 16, 17 and 18: repair group Q4 of the [CodeQL triage outcome](#codeql-triage-outcome-2026-11-23). It changed three test files and this document, and no production source, dependency or scanning configuration.

### The four alerts (Q4)

Read on 2026-12-26 at 12:35 UTC, on `main` `34195dd5`: GitHub listed 18 CodeQL alerts, 14 fixed and 4 open, none dismissed. Each of the four has one location, which GitHub classifies as test code, and each is rated a warning. GitHub's security severity is medium for alert 1 and high for the other three.

| Alert | Rule | Location on `main` `34195dd5` | CodeQL's message |
|---|---|---|---|
| 1 | `js/identity-replacement` | `src/lib/evidence/__tests__/sources.test.ts`, line 37 | "This replaces '(n = 120)' with itself." |
| 16 | `js/incomplete-url-substring-sanitization` | `supabase/functions/_shared/__tests__/aiModelCatalogRefreshStaging.test.ts`, line 608 | "'generativelanguage.googleapis.com' can be anywhere in the URL, and arbitrary hosts may come before or after it." |
| 17 | `js/incomplete-sanitization` | `e2e/study-records.spec.ts`, line 558 | "This does not escape backslash characters in the input." |
| 18 | `js/incomplete-sanitization` | `e2e/study-records.spec.ts`, line 560 | The same message |

All three are test files: a Vitest suite of the app, a Vitest suite of the Edge Functions' shared code, and a Playwright spec.

### The corrections (Q4)

- **Alert 1, a replacement that changed nothing.** The test "keeps the saved copy by default for a typography-only change" made its changed abstract with two replacements, and the second replaced `(n = 120)` with the same text. That second call is removed. The first stays: it puts a no-break space before "were" and a thin space after it. The test's input is the same string as before, and its assertions are unchanged.
- **Alert 16, a host name looked for anywhere in a URL.** In "staging grants nobody a model", the test checked that every request made for an unentitled account went to Google, by looking for the host name as a substring of each URL. A URL with that text in its path, in its query or inside a longer host name passed as well, and so did a run that made no request. The test now requires at least one request, parses each URL, and compares its scheme (`https:`), its host name and its port (none given, which is the scheme's default) exactly. HTTPS is what the adapter sends: it builds its request address from one constant, `GEMINI_GENERATE_CONTENT_BASE` in `supabase/functions/_shared/googleAiProvider.ts`. The mocked transport, the model fixtures and the test's other assertions are unchanged, and the test sends nothing to a provider.
- **Alerts 17 and 18, a pattern built from a title.** Test 9, "a merge that would discard a paper with a study record is refused", found the two radios of a duplicate group through a regular expression built from each paper's title with only its parentheses escaped. The two titles are constants of the spec and hold no other special character, so the pattern matched what it should. As a way to quote arbitrary text it was incomplete, which is what the rule reports. The radios are now found by the title as literal text in the radio's accessible name, in the same duplicate group, so no pattern is built and nothing needs escaping. Every other step of the test is as it was.
  - **Why a part of the name, not the whole.** A radio's accessible name is its whole row. Read in Chromium during a local run, the two names were "SR-E2E Duplicate pair (complete) Doe J, Roe R 2024 Journal of Study Record Fixtur... 7/9 fields Added Dec 26, 2026 DOI: 10.5555/sr-e2e.0003" and "SR-E2E Duplicate pair (has a study record) No authors No year - 2/9 fields Added Dec 26, 2026 DOI: 10.5555/sr-e2e.0003 Keep Study record". The name holds the date the paper was added, so a test cannot write it out in full.
  - **What the literal match accepts.** Playwright looks for a literal name as a part of the accessible name and ignores letter case; the old pattern was case-sensitive. In this group each title matches exactly one of the two radios. Playwright's locators are strict, so one that matched both would fail the step instead of choosing a radio; a control in that run showed it for the assertion.

### Evidence (Q4)

All of this is local, from 2026-12-26, on Node 26. None of it is a CI result: the pull request's checks and CodeQL's analysis of its head are recorded with the pull request.

- **Alert 1.** The old and the new expression give the same string, code point for code point: 54 characters, which differ from the abstract in two places, a space that became U+00A0 and a space that became U+2009. For that string `deriveSourceState` answers `typography_only_change`; for the unchanged abstract, `current`; and for 120 changed to 118, `content_change`.
- **Alert 16.** Nineteen controls ran the old assertion and the new one on a chosen address, or on none, through the suite's own mocked transport.
  - Both accept the address the adapter builds, and the same address with port 443 written out.
  - Thirteen that the old assertion accepted, the new one rejects: no request at all; the host name only in another host's path, query or fragment, or as the user name before another host; the host name as a label of a longer domain, or as the end of a longer name; `http:`; port 8443; a dot after the host name; and three texts that are not URLs.
  - Both reject an empty text and another provider's address.
  - One goes the other way. The old assertion rejected the host name written in capitals, and the new one accepts it: the URL parser lower-cases a host name, and the address is the same.
- **Alerts 17 and 18.** One local run carried a temporary probe in test 9, which was never committed. It read the two names above from Playwright and from Chromium's accessibility tree, and they agreed. The old pattern and the new literal each resolved to one radio, the same one. Without the group scope, each title still matched one radio in the whole page. The title alone, as an exact name, matched none. The swapped claim, that the other paper's radio is the checked one, failed. A text that both titles share matched both radios and failed the assertion.
- **The suites.** The two unit files pass, 60 tests, as on `main`. `study-records.spec.ts` was then run through `npm run test:e2e:local`, on the commit that holds the three corrections and after `npm run test:e2e:local:verify-guards` had passed: 12 of 12 tests passed, in a configuration that does not retry. The lifecycle's own check of the database then reported that the refused delete and merge had left assignments, attachments and the cleanup queue unchanged, and it removed the fixture accounts and the local stack.
- **Lint and types.** `npm run lint` reports 0 errors and 18 warnings, none in a changed file, and `npm run typecheck` and `npm run typecheck:suggest-tests` pass. No CI TypeScript project covers the Edge suite or the Playwright spec, so the two files were also checked on their own, once with full `strict` and once with the application project's looser setting. Neither file had a diagnostic before or after the change, and an error planted on each corrected line was reported.

### Merge and alert outcome (Q4)

- **Merge.** PR #413 merged on 2026-12-26 at 16:14:11 UTC as `b201fc62eb546c6e5949bf9137f1367665b0e61f`: one regular merge of the head `becfaa7acb731aa8b8db77352f5887c34f63f18a`, with parents `34195dd5` and `becfaa7a` and tree `256a7105adb5a144e5b8fe656cbb4664d0800f40`, the head's own tree.
- **`main` CI on the merge**, all successful on attempt 1: Validate `51973664800`, DB Tests `51973664876`, Extension `51973664968` and CodeQL `51973664012`, whose three analyses succeeded. E2E does not run on pushes to `main`. On the pull request's head, whose tree is the merged tree, `e2e-local` and `e2e-evidence` had passed.
- **The alerts.** CodeQL's JavaScript and TypeScript analysis of the merge commit, created at 16:16:34 UTC, reported no result. GitHub marked alerts 1, 16, 17 and 18 fixed at that time. Read at 17:57 UTC that day, GitHub listed 18 CodeQL alerts, all fixed, none open and none dismissed.

### Limitations (Q4)

- **Local runs.** They used Node 26, where CI uses Node 22, and Chromium, the only browser the E2E project runs.

## Paper deletion reliability

**Status: test correction merged and released; application correction for a lost answer merged and released on 2026-12-06.**

- **The test correction** (`PAPERLUME-PAPER-DELETION-RELIABILITY-001A`, 2026-12-04) came from an investigation of the `e2e-evidence` post-run finding listed under "What remains" in [Edge metadata text extraction](#edge-metadata-text-extraction-codeql-q2). It changed `e2e/study-records.spec.ts`: test 10, a helper it uses to read the paper by id, and test 1's check of what a failed attempt left behind. No application code, migration, RPC or Edge Function changed, and the post-run check is unchanged. It merged as PR #384 and is in Production; see [Release of the test correction](#release-of-the-test-correction-paper-deletion).
- **The application correction** (`PAPERLUME-PAPER-DELETION-RELIABILITY-001C`, 2026-12-05) makes single and bulk deletion tell a lost answer from a refusal; see [Uncertain deletion outcomes](#uncertain-deletion-outcomes-paper-deletion). It merged as PR #385 and is in Production; see [Release of the application correction](#release-of-the-application-correction-paper-deletion).
- **The cause of the three CI failures** is not proven.

The 001A report numbers its findings F1–F7. Their state now:

| Finding | What it is | State |
|---|---|---|
| F1 | Test 10's last check did not show that the paper was deleted | Corrected by PR #384; released |
| F2 | A reload before the delete is sent loses it | Historical. Unchanged: no page can guarantee a request it never sent, and a warning before unloading is a product decision |
| F3 | A delete that reached the server commits even if the page goes away | Historical. It is why 001C re-reads the database instead of trusting a failed request |
| F4 | Natural timing lost no deletion locally (0 of 50) | Historical |
| F5 | A committed delete whose answer is lost is reported as failed, in single and bulk deletion | Corrected by PR #385; released |
| F6 | The Study Record protection holds | Historical; 001C keeps it and tests it |
| F7 | The CI failures match an incomplete deletion byte for byte | Historical; consistent with F1 and F2 or with a refused delete; the cause is **still unproven** |

### What was reproduced (paper deletion)

- **How.** On 2026-12-04, against a disposable local stack run by `scripts/e2e-local.mjs`, with the application in its Vite dev server and Playwright's Chromium. A scratch spec, never committed, made new synthetic papers for each run, deleted them through the UI (except in the runs that only opened the confirmation and cancelled it), and read the database directly as the local `postgres` role, counting the paper by its id and by its owner. No Production or Preview data was read or written.
- **Test 10's last check did not show that the paper was deleted.** It looked for the row's Delete button by role and expected none. While the confirmation is open or closing, Radix hides the rest of the page from the accessibility tree. So the check passed with the confirmation merely open, nothing sent and the paper stored, in 3 runs of 3. After Delete was pressed, the check returned before the app had the server's answer in 14 runs of 16 at normal CPU speed, by more than 1 ms; the other two came within 0.3 ms of the answer, closer than the clock can tell apart. With the CPU slowed four times, it did so in 2 runs of 10. In none of these 26 runs did it return before the request started.
- **The app removes the row before it sends the delete.** `deletePaper` (`src/hooks/papers/usePaperMutations.ts`) and `bulkDeletePapers` (`src/hooks/papers/useBulkMutations.ts`) cancel pending list reads, remove the row and then call the RPC, and the Supabase client waits for its session lock before it sends. Measured in the page at normal CPU speed, the row left the list 35–42 ms after the click and the request started 5–12 ms after that. With the CPU slowed four times, these took 159–227 ms and then 20–29 ms.
- **A reload before the delete is sent loses it.** The client's session lock was held from the page, so the request could not start; the app removes the row before that wait. The old check passed, and a reload showed the paper again, still stored, in 3 runs of 3. Holding the request in a Playwright route before it reached the server did the same, in 2 of 2. In the spec, test 10 is followed by C1-R1, which begins with a reload.
- **Natural timing lost no deletion locally.** Test 10's old sequence was followed at once by a reload 50 times: 20 times at normal CPU speed, 20 with the CPU slowed four times and 10 with it slowed six times. Every paper was deleted.
- **A delete that reached the server commits even if the page goes away.** In 24 of those 50 runs, the browser reported the request as aborted by the reload, and the paper was deleted all the same. A delete was also held behind the RPC's own advisory lock. After a reload it kept waiting in the database, and it committed when the lock was released, in 3 runs of 3. So a failed request in the browser does not show that nothing was deleted; only a read of the database does.
- **A committed delete whose answer is lost is reported as failed.** A Playwright route passed the delete to the local server, which committed it and answered `[{"deleted_count":1,"queued_count":0}]`. The route then failed the request in the browser. The app put the paper back in the list and showed "Error deleting paper" with "The paper could not be deleted. Please try again.", though the database no longer held it. The row stayed, and pressing Delete again showed the same error, because the server refused the delete: the paper no longer existed. Only a reload removed the row, in 2 runs of 2. Bulk delete of two papers also reported failure after a committed delete, in 1 run: it restored both rows with "Error deleting papers", and a reload removed them; how long the rows stayed, and pressing Delete again, were not tried there. Before 001C, both paths treated every error, except a missing RPC, as "nothing committed". This is not what happened in CI, where the paper was still stored.
- **The Study Record protection holds.** Test 8 refuses to delete a paper with a study record alone, in a selection and in a race. It passed on every first attempt. Its one failure was the retry with test 1's old check described under "Negative controls" below: the first attempt had left the delete-race paper linked, so the app listed both selected papers as having study records, not one, and offered no delete. Wherever the post-run check ran, it found the refused paper, its assignments, its attachments and the cleanup queue unchanged.

### The test correction (paper deletion)

- **Test 10 now waits for the deletion itself.** It reads the paper's id and deletes the paper through the UI. Then it requires:
  - a delete request that names that id alone;
  - an answer at all, since a request that failed has none;
  - a 200 answer, `[{"deleted_count":1,"queued_count":0}]`; a refusal is reported with its status and body;
  - "Paper deleted";
  - the confirmation closed and, once it has, no Delete button for that row;
  - no paper with that id when it reads the owner's papers through the app's own client. A read that fails fails the test.

  Every wait is on a condition; there is no fixed delay. Test 10 ends only after the database read, so C1-R1's reload cannot cut off the delete.
- **A retry in CI.** CI retries a failed group from test 1, against what the failed attempt left. Test 1 checked only that the main paper had no study record, and test 10 deletes that record before it deletes the paper. So after a failure in test 10 between those two deletes, which is where the new checks are, a retry would pass test 1 and fail test 8, whose race in the first attempt linked the delete-race paper to a study record. Test 1 now also requires that paper to have no study record, and it shows why a paper could not be read. The retry then stops at test 1 and points to the first attempt's error.
- **Negative controls.** These were scratch variants, never committed, each adding one fault just before Delete is pressed. In the first, Playwright answered the delete as done without it reaching the database. In the second, the delete failed in the browser. With the old test 10, every test passed in both cases. The post-run check then failed with the same list of papers as the three CI failures, byte for byte, `SR-E2E Metformin trial` included. With the corrected test 10, the first failed at its database read, which still found the paper, and the second at its check that the delete had been answered. A third control answered the delete as refused, with a 400 and the RPC's own error; the corrected test failed at its check of the answer and showed that status and error. A fourth let the delete reach the local server, which answered 200 with one paper deleted, and then failed the request in the browser, so the answer was lost (this run did not read the database; the same route in the lost-answer experiment above did, and the delete had committed); the corrected test failed at its check that the delete had been answered. Run with two retries, as in CI, the first control failed at test 10, and both retries stopped at test 1 with its pointer to the first attempt's error. With test 1's old check, the first retry instead failed test 8, at "1 of the 2 selected papers have study records", because test 8's first attempt had left the delete-race paper linked.
- **Local runs**, on 2026-12-04, of the spec as proposed. `study-records.spec.ts` passed alone, with its post-run check. Then the five specs of the `e2e-evidence` job ran together, without retries: all 51 tests passed on their first attempt, and all five post-run checks passed.

### Release of the test correction (paper deletion)

- **Merge.** PR #384 merged on 2026-12-04 at 17:03:33 UTC as `414586c6` (parents `488bcf3f` and `24310336`). It changed no application code.
- **Production.** Deployment `dpl_AkFmpMnYeCcka8Bmn573dwFRvCu6` was READY at 17:03:59 UTC; the previous one is `dpl_52TM7YqmAo9g642wbZprA7uQWGpu`. The signed-out Production smoke passed 18 of 18. The normalization Worker and the Edge Functions were unchanged. No authenticated deletion experiment was run against Production.
- **PR checks on the final head `24310336`**, E2E (local) run `47359779503`, attempt 1. `e2e-evidence` (job `145133912807`) passed 51 tests and all five post-run checks. `e2e-local` (job `145133912342`) passed 296 tests, plus one that failed and then passed on retry: the known `touch-tablet-ux.spec.ts:664` flake. That flake was accepted for PR #384 only; it is not a standing acceptance.
- **`main` CI on `414586c6`**, every run on attempt 1: Validate `47382838104` (Vitest 299 files, 10,549 tests; lint 0 errors, 18 warnings), DB Tests `47382837973` (34 files, 4,151 tests), Extension `47382838107` (30 tests; the packaged archive matches `dist-extension/`) and CodeQL `47382837147` (all three analyses succeeded).

### Uncertain deletion outcomes (paper deletion)

`PAPERLUME-PAPER-DELETION-RELIABILITY-001C`, 2026-12-05, revised by `001C1` on 2026-12-06; merged as PR #385 and released the same day (see [Release of the application correction](#release-of-the-application-correction-paper-deletion)). It corrects F5 in the application. No migration, RPC, policy, Edge Function or server code changed; the database stays the authority, and the Study Record refusal, the ownership checks and the attachment cleanup queue are unchanged.

- **One path for both.** `deletePaper` and `bulkDeletePapers` now share `usePaperDeletion` (`src/hooks/papers/usePaperDeletion.ts`). The request and the re-reads are in `src/hooks/papers/paperDeletion.ts`. The answer of `delete_papers_with_attachment_cleanup` decides the outcome:
  - **Confirmed:** exactly one row whose `deleted_count` is a whole number equal to the number of distinct papers requested. An answer with no rows, two rows or another count is not taken as success.
  - **Refused:** an error that `classifyWriteFailure` (`src/hooks/papers/writeOutcome.ts`) calls rejected, P0001 and the Study Record refusal among them, except a pre-migration database's missing-RPC error, which still takes the pre-migration path below. The rows come back (unless the list has been changed or successfully re-read since), the existing messages are shown (the Study Record one included), and nothing is retried.
  - **Uncertain:** no answer (status 0 with an empty code, which is how a lost response arrives), a request that throws, an error that `classifyWriteFailure` calls uncertain, or an answer that does not confirm. Nothing is sent again and the pre-migration direct `DELETE` is never tried. The app reads the requested papers back by exact id, scoped to the owner and only while the same user is signed in (a session lookup that reports an error counts as not signed in). It accepts that answer only if every row names one of the papers that batch asked for: a row without a string id, or naming any other paper, makes the whole read fail rather than count as "not stored". It also re-reads the library on screen, checking afterwards that every library query on screen got a fetched answer from a read that began after the check started (a read still running is restarted, a first read included); a failed, paused or unfinished re-read does not count, and neither does a cache write by another operation that cancelled the read, nor another page of a list, whose loading cancels the list's re-read and reads only the new page. Both share one 15-second limit. Whichever way the reconciliation ends (both reads answered, one failed, the limit passed, or an unexpected error), it ends its own watch on the query cache at that moment, though a re-read may still be running; a later answer only updates its own query, and changes no message or outcome. The rows are then set as described below: by the reads when they succeed, by the list as it was before the removal when the exact-id read fails, and never over a list that has changed or been successfully re-read since.
- **What the user is told after an uncertain answer.** The title is always "Deletion could not be confirmed". When both reads succeed, the rows follow what the database holds and the message says so: "Your library has been refreshed, and this paper is no longer in it.", "…still contains this paper.", or for bulk, how many of the selected papers are gone. When only the exact-id read succeeds, the rows follow it and the message is "Your library could not be refreshed. Reload the page before you try again." When the exact-id read fails or runs out of time, the list as it was before the removal is put back and the message is "Your library could not be checked. Reload the page before you try again." In both cases, rows are put back only while the list still holds what the removal wrote and has not been successfully re-read since; otherwise the newer list stands, and the library is left marked stale for the next read. (A re-read that returns the same rows can keep the same data object, as when the loaded list is one page, so the app watches for the list's own fetch results rather than comparing the object alone; a cache write that changes nothing does not count.) No message after a failed read says the library was refreshed, and the page is never reloaded for the user.
- **Counts.** Rows still leave the list at once. The app now lowers a count itself only on a confirmed answer: the total by the confirmed number, and the filtered count by how many of the deleted papers the shown filter held, each only if that number is known, the count is not marked stale, and nothing else has written or re-read it meanwhile. Otherwise the count is read again if it is on screen and marked stale if not. So is a count whose read was still running at that moment, whatever the number: that read may have started before the deletion, and it is cancelled first. Any other count with no value yet is left as it is, and so is one the deletion took nothing from, if the database returned a number. The pre-migration path returns no number, so there neither count is lowered, and a count with a value is read again or marked stale even if the deletion took nothing from it. After a refused or unconfirmed answer, a count changes only when it is re-read from the database, so deleting the last paper shows first-run onboarding only once its zero is confirmed. Before 001C, the rollback snapshot did not include the filtered count, so a refused deletion left it lowered until a later read corrected it. The filtered count used is the one for the filter the list actually shows while a new filter is still resolving.
- **Other cached reads.** After a confirmed deletion, every cached list and select-all id set loses the deleted papers, including a list read while the request ran (a new filter's, after a filter change, or the one on screen, re-read by another write). A read of one that is still running may have started before the deletion, so it is cancelled and its answer never lands; the list or set is then read again if it is on screen, or marked stale if not, and a failed new read leaves the deleted papers out. A refresh of the list on screen that the deletion put off is not requested a second time over that new read. Other filters' counts are marked stale and read again if on screen, a read of one still running cancelled first; cached lists for other filters or sort orders that nothing is showing are dropped, and author identity links are read again if on screen (marked stale if not), for bulk deletion too (before, only single deletion did that). Frozen comparison and Study Record snapshots are not re-read.
- **Sign-out or a change of user.** An answer that arrives after the Dashboard has gone, or for a different user, writes no data into the cache and shows nothing; the requesting user's cached library is only marked stale.
- **The pre-migration path** (`src/hooks/papers/deletePapersCompat.ts`) now tells apart a failed attachment read (nothing sent), a refused `DELETE` and an uncertain one. An uncertain one never removes Storage files and is reconciled like the RPC path. The `isAttachmentCleanupSchemaMissing` gate is unchanged.
- **Focus.** When the last paper's deletion is confirmed, the empty-state heading that took focus ("No papers to display", or "No papers match your current filters" while a filter is active) is replaced by the onboarding heading; focus moves to it instead of falling to the page body.
- **Tests.** Vitest: `paperDeletion.test.ts` (78) and `paperDeletionOutcomes.test.tsx` (51), which cover confirmed, refused and uncertain outcomes for single and bulk deletion, counts and membership (including lists, counts and select-all sets being read during the deletion, on screen or off it, on a first read, and after a filter change made while the request ran), the pre-migration path, reconciliation that succeeded, failed, paused offline or timed out, or whose re-read was replaced by a cache write or by loading another page of a list, a list refresh put off by the deletion (requested once, and still requested when the read the pruning replaced was another list's), sign-out and a change of user, a sign-out during a confirmed deletion's cleanup drain, and that the restore guard's cache watcher, removed in a `finally`, is gone after a confirmed, refused, unconfirmed, pre-migration and abandoned deletion; `PaperList.emptyStateFocus.test.tsx` (3); and seven existing suites updated: the two attachment-cleanup suites moved from mocked cache helpers to a real query cache, and two more now use a real query client. Forty-one negative controls, run from scratch copies and never committed, each broke one rule, and every one failed at least one test, among them restoring the old rows after a committed delete or over a newer re-read, refusing to restore them after a cache write that changed nothing, leaving the cache watcher subscribed, letting a list, count or select-all read that started before the deletion land with the deleted paper, counting a library read that began before the check, a cache write or another page of a list as the re-read, claiming the library had been refreshed after a failed read, and sending the delete a second time. `PAPERLUME-PAPER-DELETION-RELIABILITY-001C1` made the reconciliation end the re-read's cache watch and made the read-back strict, with 36 tests (33 and 3 of the counts above). They use real `QueryCache` subscriptions to check that the watch ends at the limit, after an exact-id read that fails or never answers while the re-read still runs, after an unexpected error, and after normal endings, and that a late answer neither brings it back nor adds a message. They also check that only the watched queries' answers are noted, and that a malformed or unrelated row in any batch fails the whole read-back, which the user is told as "could not be checked", never "no longer in it". Eleven more negative controls (the 001C1 report) each fail at least one of them. A real-browser spec, `e2e/paper-deletion-outcomes.spec.ts`, runs in `e2e-local`: the real UI sends the real request to the local stack, and Playwright either loses the answer after the database committed, or before it was sent. Node reads the database with a session of its own to check the outcome.

### Release of the application correction (paper deletion)

- **Merge.** PR #385 merged on 2026-12-06 at 09:02:32 UTC as `8f94c76a` (parents `414586c6` and `f3c00d12`).
- **Production.** Deployment `dpl_BPWckPnSVRfhp6tzEepBZGJSskw4` was READY at 09:02:56 UTC. Apart from its per-deployment `VITE_VERCEL_*` values and a one-to-one renaming of minifier-assigned names, its served entry chunk matches a clean build of the approved head, whose tree the merge kept. The previous Production deployment is `dpl_AkFmpMnYeCcka8Bmn573dwFRvCu6`. The signed-out Production smoke passed 18 of 18. The normalization Worker and the Edge Functions were unchanged. No authenticated deletion was run against Production.
- **PR checks on the final head `f3c00d12`**, E2E (local) run `47622427694`, attempt 1. `e2e-evidence` (job `145996276111`) passed 51 tests and all five post-run checks. `e2e-local` (job `145996276316`) passed 293 tests, among them the four paper-deletion evidence cases, plus 8 that failed and then passed on retry. Those 8 were accepted for head `f3c00d12` only; it is not a standing acceptance, and the Escape dismissal behind them is unresolved.
- **`main` CI on `8f94c76a`**, every run on attempt 1: Validate `47630990050` (Vitest 302 files, 10,687 tests; lint 0 errors, 18 warnings), DB Tests `47630990095` (34 files, 4,151 tests), Extension `47630990242` (30 tests; the packaged archive matches `dist-extension/`) and CodeQL `47630989646` (all three analyses succeeded).

### What remains (paper deletion)

- **A lost answer after a committed delete (application).** Corrected and released; see [Release of the application correction](#release-of-the-application-correction-paper-deletion). The corrected behaviour was not exercised signed in against Production; its evidence is the tests and the E2E evidence cases under [Uncertain deletion outcomes](#uncertain-deletion-outcomes-paper-deletion).
- **Limits of a re-read.** A read sees only committed data. A delete still running when the page reads (for example, waiting on another delete's lock) reads as "still there" and may commit afterwards; the message is then true of the moment it was read, and only the next load shows the later state. Nothing records an unconfirmed deletion beyond the page, so a reload or a closed tab ends the reconciliation.
- **Caches a confirmed deletion does not re-read.** Cached search results (up to 30 seconds), the storage gauge (until Settings opens) and cached abstracts are not re-read after any deletion; the next load corrects them. Keyword and study-type option lists and analytics are cached under the library's key prefix (`["papers", userId]`): a refusal or a reconciliation re-reads the ones in use and marks the rest stale, but a confirmed deletion leaves them as they were. The selection is cleared whatever the outcome, as before.
- **Select all during a filter's first read.** While a new filter's select-all set is on its first read, the list offers the previous filter's ids (TanStack placeholder data), as before 001C. After a confirmed deletion, that placeholder can still hold the deleted id until the component showing it renders again, so a bulk request made in that moment may be refused whole.
- **A reload before the delete is sent (F2).** A reload between the click and the request leaves the paper stored, and it is shown again on the next load. Here that window was about 40–53 ms at normal CPU speed, and about 180–255 ms with the CPU slowed four times. Closing the tab was not tested. No page can guarantee that a request completes once the browser is closed. Whether to warn before unloading while a delete is pending is a product decision; nothing here changes it.
- **The cause in CI (F7).** Not proven, and no trace or server log was kept. Two mechanisms fit the symptom. A delete may not have been sent, or not delivered, before C1-R1's reload. Or the server may have refused it, which the old test could not tell from success. The corrected test reports either at test 10. If the post-run check fails while test 10 passes, the cause lies elsewhere.

## Patched dependency

**Status: in Production since 2026-12-12 (`PAPERLUME-E2E-ESCAPE-DISMISSAL-RELIABILITY-001A`, revised by `001A1`; PR #391).** See [Release](#release-patched-dependency). One installed package is changed after installation: `@radix-ui/react-dismissable-layer` **1.1.10**. Every Radix overlay in the app stacks on it: Dialog (and AlertDialog and the Sheet built on it), Popover, Select, Tooltip, HoverCard, NavigationMenu, and the DropdownMenu, ContextMenu and Menubar menus. The change is one line in each of the package's two builds. The registry's tarball is not modified: npm verifies and extracts it, and the install script below then patches the two extracted files. Vercel's Production build runs it like any other install.

### The defect (patched dependency)

- **How a layer decides.** Each open layer adds itself to a shared set (`context.layers`) in an effect after it renders, and removes itself when it closes. On Escape, every open layer's `keydown` listener runs. A layer acts only if it believes it is the top one.
- **1.1.10 decides from a stale value.** It compares an index computed during the layer's last render with the set's current size (`index === context.layers.size - 1`). When the set changes, the re-render that refreshes every index is only scheduled. An Escape that arrives before it runs is judged against old indices.
- **Two outcomes, both shown deterministically in jsdom with the real package.** In the first, the **Escape is ignored**. A layer that opened in the same task still has index −1, its parent's index no longer equals size − 1, and nothing closes. In the second, the **wrong layer closes**. With three layers open, when the lowest one closes, the middle layer's old index equals the new size − 1, so the middle layer closes instead of the top one. The second outcome was shown only in jsdom.
- **The correction** makes the decision when the key is pressed, from the live set. A layer acts only if it is the last member of `context.layers`, which is the order the original index came from:

  ```js
  const isHighestLayer = node !== null && Array.from(context.layers).pop() === node;
  ```

  Everything else in both files is byte-identical. That includes listener registration and phase, the order of callbacks, `onEscapeKeyDown`, `preventDefault` handling, `onDismiss`, the pointer-down-outside and focus-outside paths, and the update scheduling.

### Attribution (patched dependency)

The investigation `PAPERLUME-E2E-ESCAPE-DISMISSAL-RELIABILITY-001` ended in a **partial diagnosis**. It showed that an Escape placed in this window is ignored in the real app in Chromium. That gives the failure signature of the `e2e/touch-tablet-ux.spec.ts:664` flake: a popover still visible after Escape. It did **not** show that the window caused any CI failure:
- CI kept no first-attempt trace of any of those failures.
- 24 natural local runs produced no failure.
- The Escape failures in `e2e/mobile-selectors.spec.ts` (line 965) and `e2e/bulk-actions.spec.ts` (line 684) were not reproduced at all.

The patch removes the one mechanism that was shown. It does not claim that every historical Escape failure had this cause.

Upstream reports describe the same render-time decision: [radix-ui/primitives#4253](https://github.com/radix-ui/primitives/issues/4253) and [#4143](https://github.com/radix-ui/primitives/issues/4143), both open on 2026-12-11. Pull request [#4147](https://github.com/radix-ui/primitives/pull/4147) is open and unmerged. These reports corroborate the mechanism; they do not prove it. On that date, none of the releases inspected decided at event time:
- 1.1.11's `dist/index.mjs` is byte-identical to 1.1.10's.
- 1.1.20, 1.2.3 and 1.2.4 (npm's `latest`) still decide from a render-time value, in a different structure.

No upgrade was therefore available as an alternative; this is not a finding about releases that were not inspected.

### The patch and its identities (patched dependency)

| File | Build | Line | SHA-256 as installed | SHA-256 patched |
|---|---|---|---|---|
| `dist/index.mjs` | ESM (`exports.import`; Vite, the app bundle, Vitest's ESM imports) | 60 | `d2d3dd4b6aa52fa4c72e8ba1eecc01f098e312faf3590ad4660d6a5909e1e92d` | `7a92d427ae5cb97db0a36ec31f73c31159071f1085990d8cfc0734d77a1c1635` |
| `dist/index.js` | CommonJS (`exports.require`) | 98 | `013b2b2519cd9d46a00a494a25e5d3bd7589708623a8fa563dd30e8bec7cf91d` | `a50cceac5ff249757f77353c058ee8985e5cade0be3cacb69f18e6000e1fe6e8` |

The replaced line ends with a comment that names the script. Line counts do not change, so the package's source maps still match every other line.

`package-lock.json` keeps the registry's integrity for the package (`sha512-IM1zzRV4W3HtVgftdQiiOmA0AdJlCtMLe00FXaHwgt3rAnNsIyDqshvkIW3hj/iu5hu8ERP7KIYki6NkqDxAwQ==`). That hash covers the downloaded tarball, which npm verifies before extracting, and it says nothing about the files after extraction. The SHA-256 values above cover the two extracted files and are what the script checks. One instance is installed, at `node_modules/@radix-ui/react-dismissable-layer`. The seven Radix packages that depend on it directly (`react-dialog`, `react-hover-card`, `react-menu`, `react-navigation-menu`, `react-popover`, `react-select` and `react-tooltip`) all declare exactly `1.1.10`.

### Install and verification (patched dependency)

- **When it runs.** `package.json`'s `postinstall` runs `node scripts/patch-radix-dismissable-layer.mjs` after every `npm ci` and `npm install`. That covers local development, `Validate`, `DB Tests`, `E2E (local)`, `Extension` and Vercel. No workflow needs a step of its own.
- **Supported layout.** An ordinary npm installation (`npm ci` or `npm install`) into the repository's own `node_modules`. In such a layout, the only symbolic links are in dot-folders such as `.bin`. npm creates other links only for workspaces, `file:` folder dependencies and `npm link`, and this repository uses none of them. The script refuses any other layout instead of resolving it: a symbolic link anywhere in `node_modules` outside dot-folders is refused. pnpm and Yarn layouts are not supported. A symbolic link above the repository root, such as macOS's `/tmp`, is fine, because the root is resolved to its real path first.
- **What the script may touch.** It uses Node built-ins only. It makes no network request and reads no environment variable. It writes only the package's two `dist` files.
- **What it checks before writing.** It writes neither file until all of these hold:
  - **Discovery.** It walks `node_modules`, skipping dot-folders such as `.bin` and `.vite`, and requires exactly one copy of the package. The walk fails closed. A package without a nested `node_modules` is normal. A folder it cannot read, something other than a folder where a nested `node_modules` belongs, or a symbolic link is a refusal, because any of them could hide a copy.
  - **The package's path.** Below the repository root, `node_modules`, `@radix-ui`, the package folder and `dist` must be real folders, and `package.json` and both targets regular files. A link on that path is refused, not followed, so every write stays inside the package as installed.
  - **The bytes.** The package's name and version, and the exact SHA-256 of both files.
- **How it writes.** Each file is replaced through a new temporary file beside it. The file has a random name and is created exclusively (`O_CREAT | O_EXCL`). If anything, a link included, already has that name, the write fails; nothing is followed or truncated. The temporary file gets the target's permission bits and is renamed over the target, which is atomic on one file system. If a step fails, only that temporary file is removed, and the script exits 1 and names the state left behind. The result is read back and verified: both files must have their patched hashes and still be regular files.
- **What it does in each state:**
  - both files as installed: patches them;
  - both already patched: writes nothing;
  - one patched and one not: completes the other;
  - anything else (another version, a second copy, a missing file, unknown contents, an unsupported layout): **exits 1 and writes nothing**, with the reason.

  Nothing is matched by pattern. A write that fails between the two files leaves one patched and one not. `--check` reports that state, the Vite guard refuses it, and the next run completes it.
- **What the checks do not cover.** They guard against an unexpected installation layout. They do not guard against another process changing these folders while the script runs.
- **`node scripts/patch-radix-dismissable-layer.mjs --check`** writes nothing. It exits 0 when patched, 2 when not yet patched, and 1 when it refuses.
- **`vite.config.ts` refuses to serve or build** unless the patched files are installed. So an install with scripts disabled (`npm ci --ignore-scripts`) cannot produce an unpatched dev server or bundle; the error names the command that applies the patch.
- **Vite's pre-bundle cache.** The guard's plugin name carries a digest of the installed files. Vite then re-optimizes its dependency cache in `node_modules/.vite` whenever they change. Without this, a dev server whose cache predates the patch keeps serving the old code.
- **The lockfile.** It gains only `"hasInstallScript": true` on the root entry, which npm writes for a project with an install script.
- **npm's script policy.** It governs dependencies' scripts, not the project's own. Under npm 11.17, `npm ci --strict-allow-scripts` objected only to `@swc/core`, `esbuild` and `fsevents`; with those approved, the root `postinstall` ran.

### Regression contract (patched dependency)

- **[`src/components/ui/__tests__/dismissableLayerEscape.test.tsx`](../src/components/ui/__tests__/dismissableLayerEscape.test.tsx), 19 tests.** They run against the installed package, in both builds (ESM through the app's imports, CommonJS through `require`). They are **deterministic controlled regressions, not reproductions of the CI failures**. The window tests open or close a layer and send Escape before any macrotask runs, so before the layers' scheduled re-render. For one Escape, they assert that:
  - only the intended top layer closes, and its parent stays open;
  - dismissal is reported once;
  - focus returns to the trigger;
  - the next Escape closes the parent.

  They also check that `onEscapeKeyDown` and `preventDefault` still cancel, that a synchronous close does not pass the Escape down, and that other keys do nothing. They cover the app's own stacks too: Add Papers (its Projects popover, its phone sheet and a three-layer stack), Edit Paper's delete confirmation, and Manage Projects. **With the patch removed, 13 of the 19 fail.** The 6 that still pass are a sanity check and steady-state cases the patch must not change.
- **[`scripts/lib/__tests__/radix-dismissable-layer-patch.test.mjs`](../scripts/lib/__tests__/radix-dismissable-layer-patch.test.mjs), 20 tests.** They run the script on scratch copies, never on `node_modules`: apply, re-run, check, another version, other contents, a missing file, a second copy, not installed, partial application and an unknown argument. They also check that the installed copy is patched. Nine of them cover the filesystem boundary:
  - a link planted at the fixed temporary name the earlier version used;
  - a linked `node_modules`, package folder, `dist` folder or target file;
  - a linked package folder that hides a second copy;
  - a nested `node_modules` that cannot be read, or is a file;
  - a write that fails between the two files.

  They compare every entry inside the scratch repository and in a separate folder standing for the outside, without following links, before and after. The unreadable folder and the failing write are injected into the script's process, not produced with file permissions, which root ignores. Run against the previous version of the script, all nine fail.
- **`e2e/touch-tablet-ux.spec.ts`.** It asserts that, after the nested Escape, the dialog is still open and focus is back on the nested trigger. This covers the Filters and Add Papers test and the Edit Paper selectors test.

### Upgrading and retiring the patch (patched dependency)

- **Any change to the installed package stops the install, by design.** Its dependents pin it exactly, so it moves only when one of them is bumped. Any of these stops it: a Radix update that brings another version, a second copy, or different file contents. `npm ci` then fails in the `postinstall` and names the reason. This also applies to Dependabot pull requests.
- **To move to another version,** read the Escape path in its `dist/index.mjs` and `dist/index.js`.
  - If it still decides from a render-time value, carry the patch forward as a reviewed change with new exact hashes, and keep both suites green. Do not loosen the checks.
  - If it decides at event time, retire the patch.
- **Retire it when** an upstream release passes `dismissableLayerEscape.test.tsx` and the overlay E2E specs without it. Then remove:
  - the `postinstall` entry;
  - `scripts/patch-radix-dismissable-layer.mjs`;
  - `scripts/lib/radix-dismissable-layer-patch.mjs` and `.d.mts`, and the patch test;
  - the guard plugin in `vite.config.ts`.

  Keep the regression suite.

### Release (patched dependency)

- **Merge.** PR #391 merged on 2026-12-12 at 08:21:06 UTC as `6ac419cc` (parents `baed7225` and `23da0bb1`), keeping the approved head's tree.
- **Production.** Deployment `dpl_8jbtqSBYFTRZrK9d7zDiz86dYgkq` was READY at 08:22:02 UTC. Vercel had no previous build cache to restore, so `npm install` started from an empty `node_modules`. The `postinstall` then patched `dist/index.mjs` and `dist/index.js` of `@radix-ui/react-dismissable-layer` 1.1.10 ("applied"), and the guarded Vite build succeeded. The release was frontend-only: no Edge Function was deployed and no migration applied, and all seven hosted Edge Functions read back unchanged. The previous Production deployment, `dpl_DB3gsnpj1uXtyWZRPrpXq86DNZeM` (`baed7225`), stayed READY as the recovery candidate.
- **Served code.** The public entry chunk makes the Escape decision from the live set, and the render-time comparison is gone. Compared token by token with the previous Production entry chunk, with the per-deployment `VITE_VERCEL_*` values set aside, it differs only in that decision. The normalization Worker and the other static assets are byte-identical, and `index.html` differs only in the entry chunk's name.
- **Smoke.** The signed-out Production smoke passed 11 of 11. It reached no overlay, so it did not exercise Escape. No signed-in overlay was tested in Production for the release, and its runtime logs were not read.
- **PR checks.** On both patched heads, `95aed4bd` (E2E (local) run `48868520608`) and the final `23da0bb1` (run `48946476399`), `e2e-local` passed 303 tests and `e2e-evidence` 51, all on the first attempt.
- **`main` CI on `6ac419cc`**, every run on attempt 1: Validate `48951759450` (Vitest 307 files, 10,874 tests; lint 0 errors, 18 warnings), DB Tests `48951759454` (34 files, 4,151 tests), Extension `48951759423` (30 tests; the packaged archive matches `dist-extension/`) and CodeQL `48951759915` (all three analyses succeeded).

### What remains (patched dependency)

- **The attribution boundary stands.** The release removes the one mechanism that was shown; see [Attribution](#attribution-patched-dependency). It does not show what caused each historical CI failure, the unreproduced `mobile-selectors` and `bulk-actions` ones included. Nor does it show that Escape flakes will not recur, or that the flake rate has fallen. The patch changes nothing in pointer-event handling.
- **A passive look at the next five scheduled E2E runs.** Read the first five scheduled `E2E (local)` runs on `main` after the release. If the daily 02:17 UTC schedule runs normally, they fall on 2026-12-13 to 2026-12-17. Record each run's id and the commit it tested, which need not be the same for all five, and every test that failed or passed only on retry, above all the Escape failures named under [Attribution](#attribution-patched-dependency). Nothing is dispatched or re-run for it. Five clean runs would be consistent with the patch, not proof that the flakes are gone.

## Frontend environment data minimization

**Status: RELEASED to Production** (`PAPERLUME-FRONTEND-ENV-DATA-MINIMIZATION-001A`, `001A1` and `001B`, 2026-12-12). PR #394 merged on 2026-12-12 at 17:50:26 UTC as `693f621a`, and Production deployment `dpl_89HWApgusH9jzMMxYzEw3dh7fTfe`, built from it, was READY at 17:50:50 UTC; see [Merge and release (frontend environment)](#merge-and-release-frontend-environment). This is a first-party finding, not a dependency advisory.

### What the bundle held (frontend environment)

- **Every `VITE_` variable reached the browser.** `requireClientEnv` in `src/lib/clientEnv.ts` read `import.meta.env[name]`. In a production build, Vite turns any use of the whole `import.meta.env` object into an object literal. That object holds Vite's five built-in values and every `VITE_`-prefixed variable in the build environment, whether or not any code reads it.
- **Production before the release.** The entry chunk Production served until the release, `index-Bnq65I0v.js` (2,006,693 bytes, from `dpl_DECB1Ztw4q2RwRWFpkYtNARFYEQr`), held one such object with 28 keys: the 5 built-ins, 4 `VITE_SUPABASE_*` and 19 `VITE_VERCEL_*`. The 19 are Vercel deployment metadata, such as:
  - the deployment ID and URLs;
  - the commit SHA, message and branch, and the commit author's name and login;
  - repository and project identifiers;
  - the observability configuration.
- **Before the release, the entry chunk changed with every deployment.** The two Production deployments before and after the docs-only `21b01927`, `dpl_BPQi7Lw82sirC7YEw1Ric4h32woh` and `dpl_DECB1Ztw4q2RwRWFpkYtNARFYEQr`, were built from the same application code. Their entry chunks differed only in four of these values: the deployment ID, the commit message, the commit SHA and the URL.
- **Classification: unnecessary exposure, corrected for data minimization.** It is not an established credential disclosure, and nothing indicates exploitation or compromise. The key names and the shapes of the values were classified without printing any value:
  - `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are the two values the client needs, public by design ([deployment.md](deployment.md) §3.1).
  - `VITE_SUPABASE_ANON_KEY` held the same value as the publishable key. `VITE_SUPABASE_PROJECT_ID` held a 20-character identifier shaped like a project ref, which is not a credential and is not the current project's ref. No application code reads either.
  - No elevated Supabase credential format was identified: no value had the form of a Supabase secret key or of a JWT whose role is not `anon`.

### The correction (frontend environment)

`requireClientEnv` now accepts only `"VITE_SUPABASE_URL" | "VITE_SUPABASE_PUBLISHABLE_KEY"` and reads each with a static `import.meta.env.<NAME>`, so Vite inlines those two values and nothing else. Another name is a compile-time error, and at run time it is refused without any environment read. The checks, the error message, the fail-fast at module load and `src/integrations/supabase/client.ts` are as before. The rule for new code is in [deployment.md](deployment.md) §3.1.

### Evidence (frontend environment)

- **Unit tests.** `src/lib/__tests__/clientEnv.test.ts` gains 14 tests of `requireClientEnv` itself:
  - each name resolves to its own value;
  - a missing, empty or whitespace-only value fails with the actionable error;
  - a valid value is returned untrimmed;
  - other names are refused.

  Its two `@ts-expect-error` lines are checked by `npm run typecheck`, not by Vitest.
- **Compiled-bundle regression.** `src/lib/__tests__/clientEnv.bundle.test.ts` builds `clientEnv.ts` with Vite in production mode. Its sentinel values cover the two variables, three unread `VITE_` variables (one `VITE_VERCEL_*`, one `VITE_SUPABASE_*`, one new name) and one unprefixed variable. It checks four things:
  - the output holds the two values, no other sentinel's value or name, and no environment object;
  - the compiled module returns each value;
  - changing only unread variables leaves the output byte-identical;
  - without either required value, the build still succeeds and the module throws the actionable error when it loads.

  Each fixture build sees only the test's synthetic variables (`PAPERLUME-FRONTEND-ENV-DATA-MINIMIZATION-001A1`). Vite copies every `VITE_` variable from `process.env` even with `envDir: false`, and Vitest copies the `VITE_` entries of the project's `.env` files into `process.env`. So the test removes the inherited `VITE_` variables for each build and restores `process.env` afterwards, also when the build throws. One test checks this with a probe build that inlines the whole object; another throws inside the fixture and checks the restore. Failure messages name the failed check and never print the compiled output.

  A source scan also fails on any non-static `import.meta.env` use in `src/` or `extension/src/`, test files aside. It is a focused regression check of direct `import.meta.env` uses in TypeScript source, not a complete analysis of environment access. Probed on Vite 7.3.8, `import.meta["env"]`, an alias of `import.meta` and the whole `import.meta` inlined nothing; other syntax and later Vite versions are not covered.

  Run against the old `clientEnv.ts`, 8 of the 27 tests in the two files fail: two unit tests, four of the five build checks and both scan checks. The two environment checks pass there, because they test the fixture rather than `clientEnv.ts`.
- **Whole-application builds** (local, synthetic values only, 22 unread `VITE_` sentinels):
  - The old code's entry chunk held a 29-key environment object carrying all 22. The new build's 17 output files hold none of them and no environment object.
  - Changing all 23 values the app does not read left the new build's 17 files byte-identical, while the old build's entry chunk changed.
  - Compared with the old build, only the entry chunk and `index.html`, which names it, differ. The other 15 files are byte-identical: the normalization Worker, the CSS, the lazy chunk, the static images and text files, and the 8 extension files.
  - The entry chunks differ in two places, token by token: the removed object and `requireClientEnv`'s new body.

### Merge and release (frontend environment)

- **Merge.** PR #394 merged on 2026-12-12 at 17:50:26 UTC as `693f621a5207d5add22db5e5640818a3aa85ca1d`: one regular merge of the approved head `6e72498fb61af74449dbf7cdb8cc25a9924ef135`, with parents `21b01927` and `6e72498f` and tree `70092cd61676e96ca2d34eba84d4d56e8198489e`, the head's own tree. It changed seven files, with 560 lines added and 29 removed: `clientEnv.ts`, its two test files and four documents. No dependency, generated Supabase client, Vite configuration, workflow, migration or Edge Function changed. The branch `fix/frontend-env-data-minimization` was kept.
- **PR checks.** On the approved head, E2E (local) run `49001347537` passed on the first attempt: `e2e-local` 303 tests and `e2e-evidence` 51, with no retry, and all seven post-run verifiers passed. E2E does not run on pushes to `main`; the merged tree is the tree it tested.
- **`main` CI on the merge**, all successful on attempt 1: Validate `49006222749` (lint 0 errors and 18 warnings; 308 files, 10,897 tests, including the 27 tests of the two `clientEnv` files, the 19 Radix behavioural regressions and the 20 installer tests), DB Tests `49006222804` (34 files, 4,151 tests), Extension `49006222751` (30 tests; the packaged archive matches `dist-extension/`) and CodeQL `49006221830`, whose three analyses succeeded and reported 0 (Actions), 4 (JavaScript/TypeScript) and 0 (Python) results: the open alerts 1, 16, 17 and 18. Each of the three jobs that install dependencies applied the Radix patch, and each install audit reported 0 vulnerabilities.
- **Frontend.** Vercel deployed the merge on its own as Production `dpl_89HWApgusH9jzMMxYzEw3dh7fTfe`, READY at 17:50:50 UTC, and all four Production aliases were assigned to it. Its build restored the cache of `dpl_BPQi7Lw82sirC7YEw1Ric4h32woh`, not of the immediately previous Production: the `postinstall` found the Radix patch already applied, `npm install` audited 469 packages with 0 vulnerabilities, and the guarded Vite build passed in 14.33 s.
- **Served files.** The nine files identified as served after the release, the build's seven outputs and the two files in `public/`, were fetched signed-out and checked without printing any value. Three are JavaScript: the entry chunk, the lazy chunk and the normalization Worker.
  - The entry chunk changed from `index-Bnq65I0v.js` (2,006,693 bytes) to `index-Czl4C1i2.js` (2,005,480 bytes). The 1,213 bytes saved, about 0.06%, are incidental: the aims are data minimization and an entry chunk that no longer changes with deployment metadata.
  - None of the inspected JavaScript files contains the former environment object or any `VITE_VERCEL_*` environment entry, nor the unused `VITE_SUPABASE_ANON_KEY` or `VITE_SUPABASE_PROJECT_ID` entry. The only `VITE_` names left in the entry chunk are the two required ones.
  - The distinctive metadata strings previously confined to that object are absent. Common strings that some metadata values share with ordinary code, and the Production hostname, which `src/pages/Privacy.tsx` uses as its canonical URL, keep their accounted-for occurrences: exactly as many as outside the object before the release.
  - The two required public values equal the previous Production values and occur once each. The publishable key's duplicate, held under `VITE_SUPABASE_ANON_KEY`, is gone; the key itself stays, because the client needs it.
  - No served file references a source map.
- **Served code.** The entry chunk holds the static `switch` over the two names and the refusal of any other name. Extracted and run in an isolated JavaScript context, the served functions returned the two values and refused 11 other names with the expected error, and the Supabase client's options are unchanged. Token by token, the old and new entry chunks differ in exactly the two places the local builds showed: the removed object and `requireClientEnv`'s new body, which replaces the dynamic accessor. The minifier's renaming had no conflict. The normalization Worker, the lazy chunk, the CSS, both images, `robots.txt` and `placeholder.svg` are byte-identical, and `index.html` differs only in the entry chunk's name. The served code still makes the Escape decision of the [patched dependency](#patched-dependency).
- **Determinism.** The two #394 Previews, of `111f00da` and `6e72498f`, and Production all report the entry chunk `index-Czl4C1i2.js`. The Preview bytes were not read, so the matching name supports Preview-to-Production identity without measuring it. Production's entry chunk equals the new local build's byte for byte once each side's two required values are replaced by the same placeholders. None of this shows that every build is reproducible.
- **Smoke.** A signed-out Production smoke passed 11 of 11: `/` redirects to `/auth` and the sign-in page renders; the Privacy Policy link, back and forward, and the NotFound page work; the new entry chunk and the Worker file are served. There was no uncaught page error; the eight requests all went to the app's own origin, none failed and none went to Supabase; and no cookie or storage entry was set. The Worker file was fetched, not run, and the lazy chunk was not loaded. The smoke made no sign-in request and used no account, so it is not an authenticated Production test.
- **Supabase.** All seven Edge Functions were unchanged; no migration or deploy was part of the release. No Supabase URL, key, Row Level Security policy, authentication setting, provider or quota policy changed.
- **Recovery.** The previous Production deployment, `dpl_DECB1Ztw4q2RwRWFpkYtNARFYEQr` (`21b01927`), stayed READY as the recovery candidate, and so did the one before it, `dpl_BPQi7Lw82sirC7YEw1Ric4h32woh` (`5eba7099`). Both were built from the original implementation, and each was observed serving the environment object while it was Production, so rolling back to either would bring the object back. Neither was changed, promoted or deleted.

### What remains (frontend environment)

- **Bundles already served keep the metadata.** The correction changes only builds of the corrected code. Deployments built from the original implementation keep the object in their entry chunks, readable by whoever can still reach them; the two recovery deployments above were observed serving it. The two #394 Previews were built from the corrected code; their build logs report the release's entry chunk name, but their bytes were not read. Copies already fetched or cached are beyond reach. Nothing here deletes, purges or rotates anything, or claims to remove what was served.
- **Production builds only.** The correction and its checks cover `vite build`. The dev server still adds the whole environment object to each module that uses `import.meta.env`, so a local `npm run dev` session's browser receives all of the developer's `VITE_` variables, as before.
- **No credential is rotated.** No elevated Supabase credential format was identified in the object. The one credential identified was the publishable key, public by design, held under two names. The correction is frontend-only. It changes no key, Row Level Security policy, Edge Function or Vercel setting, so backend authorization is as it was.
- **Signed-out checks only.** The release is recorded under [Merge and release (frontend environment)](#merge-and-release-frontend-environment). Production was checked through its served files and a signed-out smoke; no signed-in flow was tested there.

## NanoID finding — REMEDIATED

**Status: REMEDIATED.** It postdates Clusters 1–4 and was handled as a standalone bounded dependency-advisory task rather than as a cluster. The advisory is absent from **both** the full and the production audit graph.

| Field | Value |
|---|---|
| Advisory | [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8) — "custom generators can loop indefinitely when size is zero" (CWE-835) |
| Package | `nanoid` |
| Severity | **High** |
| Affected range | `<3.3.18` |
| Previously installed | `3.3.17` (vulnerable) |
| Now resolved to | **`3.3.18`** — on the existing 3.x line, **not** a major-version move |
| Graphs | No longer reported in either the full or the production graph |

### Introducing path

`nanoid` is not a declared dependency and is not imported anywhere in `src/`, `e2e/`, `scripts/`, or `supabase/functions/`. It is reached only through the CSS build toolchain:

```text
postcss 8.5.26  →  nanoid ^3.3.17  →  nanoid 3.3.18
```

In the **production** graph the chain that pulls it in is:

```text
tailwindcss-animate (root "dependencies")  →  tailwindcss (peer)  →  postcss  →  nanoid
```

That production-graph presence is a **packaging artifact**, not evidence of shipped runtime code: `tailwindcss-animate` is a build-time Tailwind plugin consumed by `tailwind.config.ts`, but it is declared under `dependencies` rather than `devDependencies`, and it declares `tailwindcss` as a peer. In the full graph `postcss` is additionally reached as a root `devDependency` and via `vite`, `autoprefixer`, and `tailwindcss`.

### Applicability

- **Established:** no first-party code calls `nanoid`. The advisory's precondition is a *custom generator* invoked with `size` 0 (`customAlphabet`/`customRandom`), which requires calling the library. Paperlume never does.
- **Established:** every path to it runs through PostCSS/Tailwind, which execute in Node at build time to process CSS.
- **Never established:** whether any tooling in the chain itself invokes a custom generator with a zero size. That question was **not** resolved, and did not need to be — low apparent exploitability is not a reason to withhold a safe, in-range patch.

The applicability notes above are therefore **not** the justification for the remediation; the availability of a compatible patched release is.

### Applied remediation

`postcss@8.5.26` declares `nanoid: ^3.3.17`, and the patched `3.3.18` **satisfies that existing range** — it is also the newest published 3.x release, so it is the newest safe version the range permits, not merely the patched floor.

The fix was applied with a name-scoped, lockfile-only update (`npm update nanoid --package-lock-only`), per the [Remediation policy](#remediation-policy):

- the dependency delta was confined to the single `nanoid` resolution in `package-lock.json` — `version`, `resolved`, and `integrity` only;
- **no other package resolution changed**;
- `package.json` was **not** modified (verified byte-identical by SHA-256), no `overrides` entry was added, `nanoid` was not made a direct dependency, and no parent package was upgraded;
- no application-source, test, config, or workflow change was required;
- `npm ci` reproduces the tree from the committed lockfile without mutating it;
- both the full and `--omit=dev` audits no longer report GHSA-2v37-7h3g-55p8.

## Advisory remediation 002 — REMEDIATED

**Status: REMEDIATED** (`DEPENDENCY-ADVISORY-REMEDIATION-002`, 2026-09-17). Like the `nanoid` fix, this was a standalone bounded task, not a cluster. It cleared every advisory from the September 2026 re-measurement that had a fix inside an existing semver range. All five advisories below are now absent from **both** the full and the production audit graph. The one advisory it left open was the [Vitest residual](#vitest-residual--remediated-by-a-major-upgrade), which a separate major upgrade has since remediated (2026-09-20).

| Package | Advisory | Severity | Affected → patched floor | Installed → resolved | Existing range that permits it | Graph |
|---|---|---|---|---|---|---|
| `browserslist` | [GHSA-c83g-rgw3-j3cx](https://github.com/advisories/GHSA-c83g-rgw3-j3cx) (CVE-2026-73089) — unbounded memory growth via distinct query results · [GHSA-73wf-gq98-2v4g](https://github.com/advisories/GHSA-73wf-gq98-2v4g) (CVE-2026-73088) — crash / prototype write via untrusted custom stats | **High** (npm package aggregate; advisory attribution differs — see note) | `<=4.28.6` → 4.28.7 | 4.25.1 → **4.29.0** | `autoprefixer@10.4.21`: `^4.24.4` (`update-browserslist-db` peer: `>= 4.21.0`) | dev only |
| `js-yaml` | [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) (CVE-2026-84375) — `maxTotalMergeKeys` does not limit CPU for empty merge sources | **High** | `>=4.0.0 <4.3.2` → 4.3.2 | 4.3.1 → **4.3.2** | `@eslint/eslintrc@3.3.1`: `^4.1.0` | dev only |
| `@humanfs/node` | [GHSA-p498-v437-472g](https://github.com/advisories/GHSA-p498-v437-472g) (no CVE) — recursive copy follows symlinked files outside the source tree | Moderate | `<0.16.8` → 0.16.8 | 0.16.6 → **0.16.8** | `eslint@9.32.0`: `^0.16.6` (i.e. `>=0.16.6 <0.17.0`) | dev only |
| `postcss-selector-parser` | [GHSA-w9m9-85wc-3x92](https://github.com/advisories/GHSA-w9m9-85wc-3x92) (CVE-2026-9358) — DoS through uncontrolled AST recursion | Low | `>=6.1.0 <6.1.3` → 6.1.3 (also `>=7.1.0 <7.1.3`) | 6.1.2 → **6.1.4** | `tailwindcss@3.4.17`: `^6.1.2` · `postcss-nested@6.2.0`: `^6.1.1` | **production graph** |

**Severity attribution for `browserslist`:** the table's **High** is the severity `npm audit` assigns to the `browserslist` package entry as a whole. The two advisories behind it are not rated the same way by every source:

- [GHSA-73wf-gq98-2v4g](https://github.com/advisories/GHSA-73wf-gq98-2v4g) is **High** in the upstream `browserslist/browserslist` repository advisory and **High** in GitHub's central Advisory Database.
- [GHSA-c83g-rgw3-j3cx](https://github.com/advisories/GHSA-c83g-rgw3-j3cx) is labelled **Moderate** by the upstream repository advisory, while GitHub's central reviewed Advisory Database rates it **High**. `npm audit`'s per-advisory entry carries the central rating.
- The remediation threshold is unaffected: both advisories affect `<=4.28.6` and are patched from `4.28.7`, and `browserslist` now resolves to `4.29.0`.

As with [GHSA-qwww-vcr4-c8h2](#advisories-cleared), both attributions are preserved rather than collapsed (as observed 2026-09-17).

Each resolution is the **newest version its existing range permits**, not the bare patched floor: 4.29.0 is the newest 4.x `browserslist` (`latest`), 4.3.2 the newest 4.x `js-yaml` (`v4-legacy`; the range excludes 5.x), 0.16.8 the newest `@humanfs/node` below 0.17.0, and 6.1.4 the newest 6.x `postcss-selector-parser` (`legacy-v6`; the range excludes 7.x). None of the four crossed a major version.

`postcss-selector-parser` is the only one in the production graph, and it has the same **packaging-artifact** path as `nanoid`: `tailwindcss-animate` (root `dependencies`) → `tailwindcss` (peer) → `postcss-selector-parser`. It is build-time CSS tooling, not shipped runtime code. A second, nested copy, **6.0.10**, is exact-pinned by `@tailwindcss/typography@0.5.16` (`"6.0.10"`). It lies outside both affected ranges, npm does not report it, and it was left unchanged.

### Applied remediation

One name-scoped, lockfile-only update per package, each diffed and re-audited before the next:

```bash
npm update browserslist --package-lock-only
npm update js-yaml --package-lock-only
npm update @humanfs/node --package-lock-only
npm update postcss-selector-parser --package-lock-only
```

`js-yaml` and `postcss-selector-parser` moved with **no collateral** (`version`, `resolved` and `integrity` only). The two other updates moved exactly eight further lockfile entries. Each move is required by the new target's own published `dependencies`, and each lands on the newest version the new range permits:

| Collateral entry | Change | Why it moved | Range now satisfied |
|---|---|---|---|
| `caniuse-lite` | 1.0.30001727 → 1.0.30001810 | `browserslist@4.29.0` raised its floor from `^1.0.30001726` | `^1.0.30001810` (and `autoprefixer`'s `^1.0.30001702`) |
| `electron-to-chromium` | 1.5.192 → 1.5.430 | floor raised from `^1.5.173` | `^1.5.427` |
| `node-releases` | 2.0.19 → 2.0.56 | floor raised from `^2.0.19`; the entry also records that release's own `engines` (`node >=18`) | `^2.0.55` |
| `update-browserslist-db` | 1.1.3 → 1.3.3 | floor raised from `^1.1.3`; its own dependencies are unchanged | `^1.3.3` |
| `baseline-browser-mapping` | *added* 2.11.24 | new dependency of `browserslist@4.29.0` | `^2.11.23` |
| `@humanfs/core` | 0.19.1 → 0.19.2 | `@humanfs/node@0.16.8` raised its floor from `^0.19.1` | `^0.19.2` |
| `@humanfs/types` | *added* 0.15.0 | new dependency of `@humanfs/node@0.16.8` and `@humanfs/core@0.19.2` | `^0.15.0` |
| `@humanfs/node/node_modules/@humanwhocodes/retry` | *removed* 0.3.1 | `@humanfs/node@0.16.8` moved its range from `^0.3.0` to `^0.4.0`, which the already-hoisted, unchanged 0.4.3 (also used by `eslint`) satisfies, so the nested duplicate is gone | `^0.4.0` |

All eight are dev-only. No new or moved entry is flagged `hasInstallScript` in the lockfile. `browserslist@4.29.0` was published on 2026-09-15. It, `update-browserslist-db@1.3.3` and `baseline-browser-mapping@2.11.24` carry npm provenance attestations.

Per the [Remediation policy](#remediation-policy):

- the dependency delta is confined to `package-lock.json`. `package.json` was **not** modified (verified byte-identical by SHA-256), no `overrides` entry was added, and no package became a direct dependency;
- no application-source, test, config or workflow change was required;
- **shipped output changed in exactly one CSS rule.** Built side by side, `main` `20b57562` and this lockfile give byte-identical `dist-extension/` output and byte-identical web JavaScript content (only its hashed file name moves, and `index.html` changes only to reference the renamed assets). In the web CSS, the refreshed `caniuse-lite` data drops the `-webkit-backdrop-filter` fallback from the Tailwind `.transition` utility's `transition-property`. The repository has no browserslist config, and autoprefixer's `defaults` query no longer includes iOS Safari 16.6–17.7. The one element using a backdrop utility (`backdrop-blur` in `BulkActionsToolbar`) keeps Tailwind's own `-webkit-backdrop-filter` declaration and does not use `.transition`;
- no blanket `npm update` and no `npm audit fix` (forced or otherwise) was run;
- after `node_modules` was removed, `npm ci` reproduced the tree from the committed lockfile without mutating it, and `npm ls --all` reports no invalid, missing or extraneous node;
- the full audit went from **6 (2 high / 3 moderate / 1 low)** to **2 moderate**, and the production audit from **1 low** to **zero**.

## Vitest residual — REMEDIATED by a major upgrade

**Status: REMEDIATED** (`VITEST-SECURITY-MAJOR-UPGRADE-001`, 2026-09-20). The advisory is absent from **both** the full and the production audit graph. **The vulnerable 3.2.7 versions are no longer installed; `vitest` and `@vitest/mocker` remain installed, at patched 4.1.11** — outside the affected range. The remediation moved the resolved versions off the affected range; it did not remove either package from the dependency graph. It was dev/test scope throughout and never appeared in the production graph.

**Why it needed a major.** Upstream states that the 2.1.x and 3.x lines "are not maintained and are not planned to receive the fix", so no in-range 3.x remediation existed. **4.1.11** was chosen over the 5.x line because it is the first patched *stable* release and the smallest security-sufficient transition — one major boundary instead of two. (At the time of the upgrade the advisory's 5.x patched version was `5.0.0-rc.2`, a release candidate.) `^3.2.4` → `^4.1.11` is the only `package.json` change.

| Field | Value |
|---|---|
| Advisory | [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) (CVE-2026-84373) — "Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock" (CWE-22) |
| Severity | Moderate (CVSS 3.1 5.9, `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N`) |
| Affected | `vitest` and `@vitest/mocker` `>=2.1.0 <4.1.11`, plus the 5.0.0 pre-releases before `5.0.0-rc.2` |
| Patched | **4.1.11** (v4 line) and **`5.0.0-rc.2`** (v5 prerelease line; later v5 releases are also patched). Upstream states that older majors (2.1.x, 3.x) "are not maintained and are not planned to receive the fix" |
| Installed **now** | `vitest` **4.1.11** (root `devDependencies`, declared `^4.1.11`; 4.1.11 is the `V4` dist-tag) · `@vitest/mocker` **4.1.11** — **both outside the affected range** |
| Installed **before** (historical) | `vitest` **3.2.7** (declared `^3.2.4`; 3.2.7 was the newest 3.x) · `@vitest/mocker` **3.2.7** (exact-pinned by `vitest`) |
| Audit representation **before** | Two moderate entries: `@vitest/mocker`, and `vitest` through it. `npm audit fix --force` proposed `vitest@5.0.1`, a breaking move across two majors, and was not used |

### Applicability — what was and was not established (2026-09-17, historical)

> **Historical — read every statement below as of 2026-09-17, against the then-installed 3.2.7.** Some of its bullets are written in the present tense of that measurement ("the vulnerable code **is** installed"); that tense refers to the 3.2.7 install, which is no longer the installed version. The analysis is retained because it records how the exposure was bounded while the residual was open, and because its method is the template for a future residual. It is **not** the reason the advisory is now absent — that reason is that `vitest` and `@vitest/mocker` now resolve to patched **4.1.11** instead of the affected 3.2.7, not that either package left the graph.

Per the advisory, the file-read sink is the `interceptorPlugin` `load` hook in `@vitest/mocker`. For a registered redirect mock it returns `readFile(mock.redirect)` with no `server.fs` boundary check. That registration is **unauthenticated** only through the public `mockerPlugin` / standalone `interceptorPlugin` exports, which listen for `vitest:interceptor:register` on Vite's HMR WebSocket. Vitest browser mode registers mocks over a token-authenticated RPC instead.

- **Established: the vulnerable code is installed.** `@vitest/mocker@3.2.7`'s `dist/node.js` contains both the `readFile(mock.redirect, …)` sink and the `server.ws.on("vitest:interceptor:register", …)` registration.
- **Established: no use of the plugin exports.** No first-party source, config, script or workflow imports `@vitest/mocker`, `mockerPlugin` or `interceptorPlugin`, and no other installed package references them. On its own node/jsdom path, Vitest 3.2.7 wires in only `hoistMocksPlugin` and `automockPlugin`.
- **Established: no browser mode, UI or API server.** `@vitest/browser` and `@vitest/ui` are not installed. `vitest.config.ts` sets no `browser`, `api` or `server` option. `npm test` is `vitest run` and `npm run test:watch` is `vitest`, and no `--browser`, `--ui` or `--api` flag appears anywhere.
- **Established: Vitest opens no network listener here.** Without an API port, Vitest 3.2.7 builds its Vite server in middleware mode with `hmr: false` and never calls `listen()`. A live probe of `vitest --watch` found no inet socket of any kind anywhere in its process tree. A positive control with `--api.port 51299` produced a `[::1]:51299` LISTEN socket, which shows the probe does detect listeners.
- **Established: the suite registers no redirect mocks.** A TypeScript AST scan found 139 `vi.mock` calls across 52 files. Every call passes an inline factory. There is no factory-less `vi.mock`, no `{ spy: true }` option, no `vi.doMock`, and no `__mocks__` directory.
- **Recorded, but not a path to this advisory:** the application dev-server config `vite.config.ts` sets `host: "::"` (port 8080), so `npm run dev` is reachable beyond loopback. That server loads only `@vitejs/plugin-react-swc`, not the interceptor plugin, so the unauthenticated registration handler is never attached to its HMR socket. Vitest itself reads `vitest.config.ts`, which takes precedence and sets no host.
- **Not established:** that the advisory can never apply. Adopting browser mode, `@vitest/browser`, the mocker plugin exports, a Vitest UI or API server, or redirect mocks would change this conclusion, and the sink stays in the installed package until the upgrade.

These findings **bounded the exposure** while the residual was open. They were never a claim that the advisory was inapplicable, and they were not why it stayed open — it stayed open because no compatible patched release existed on 3.x. That gap is now closed by the upgrade rather than by the analysis.

### Why remediation 002 did not upgrade it (historical)

- There is no in-range fix: every patched release crosses a major (`^3.2.4` → ≥ 4.1.11 or 5.x), so any fix changes `package.json`.
- Under the [Remediation policy](#remediation-policy), a major upgrade is separate bounded work. A test-runner major can require configuration and test changes and must be verified against the whole suite on its own terms. It also should not ride along with a lockfile-only fix.
- No `overrides` entry was added, and a patched 4.x `@vitest/mocker` was not forced under the 3.x `vitest`, because that would silence the finding rather than fix it.

That separately authorized Vitest-major task is the one that closed this: `VITEST-SECURITY-MAJOR-UPGRADE-001` (2026-09-20).

### The upgrade, as performed (2026-09-20)

- **Compatibility, re-verified at the time:** `vitest@4.1.11` declares a `vite` peer of `^6.0.0 || ^7.0.0 || ^8.0.0` (installed: **7.3.6**, unchanged by the upgrade) and `node` engines of `^20.0.0 || ^22.0.0 || >=24.0.0` (CI runs **22.x** on all four workflows).
- **Dependency delta:** `package.json` changed one line. The lockfile moved **26** packages, every one inside the Vitest subtree and every one `dev`: 13 version changes (`vitest` and the seven `@vitest/*` siblings to 4.1.11, plus `chai` 6.2.2, `es-module-lexer` 2.3.2, `std-env` 4.2.0, `tinyexec` 1.3.1, `tinyrainbow` 3.1.1), 3 additions (`@standard-schema/spec`, `convert-source-map`, `obug`), and 10 removals — including `vite-node`, which Vitest 4 replaces with Vite's Module Runner, and `tinypool`/`tinyspy`, which v4 restructured. No application dependency moved and `vite` stayed at 7.3.6.
- **Test migration required: none.** All 169 test files and 5,567 tests passed unchanged. The repository used none of the v4 breaking-change surfaces — no pool/worker options, no `poolMatchGlobs`/`environmentMatchGlobs`, no `deps.inline`/`deps.external`, no snapshots at all, no browser mode, no coverage config, no custom reporters, no `vite-node`/`vitest/execute` usage, and no object-form third argument to `test()`.
- **One typecheck fix was required**, in `tsconfig.extension.json`. Vitest 4 removed an accidental `@types/node` inclusion: Vitest 3's `dist/index.d.ts` imported from `node:vm`, which pulled `@types/node` into any program referencing `vitest/globals`. Three suites under `extension/src/__tests__/` import `node:fs`/`node:path`/`node:url` to read committed source, so they had always depended on that leaked type and began failing `typecheck:extension` under v4. The fix adds `"node"` to that project's `types` array, making an existing dependency explicit; `@types/node` was already a devDependency. It is a type-visibility change only — the extension's real no-Node/no-network boundary is asserted against committed source text by `extension/src/__tests__/sourceBoundary.test.ts` and is unchanged.
- **No production source, Edge function, migration or runtime configuration changed.**

## React Router Cluster 5 — COMPLETE

The Router family is installed as a single direct dependency on the v7 line:

```text
react-router 7.18.2   (declared "^7.18.2")
```

`react-router-dom` and `@remix-run/router` are **no longer installed**. The v6 architecture — `react-router-dom` as the only declared package, pinning `react-router` and `@remix-run/router` to exact versions — no longer exists.

### What was migrated

A **direct-package migration**, the path the official v6→v7 upgrade guide prescribes: "In v7 we no longer need `react-router-dom` as the packages have been simplified… Note you only need `react-router` in your `package.json`."

- `package.json`: `react-router-dom@^6.30.1` replaced by `react-router@^7.18.2`.
- `package-lock.json`: `react-router` 6.30.4 → 7.18.2; `react-router-dom` and `@remix-run/router` removed; `cookie` and `set-cookie-parser` added as `react-router@7`'s own dependencies. No other package resolution changed.
- Six source files changed **import provenance only** — `src/App.tsx` and `src/pages/{Index,Auth,Dashboard,ResetPassword,NotFound}.tsx`, each swapping `react-router-dom` for `react-router` on a single import line.

Every import targets bare `react-router`. **None** uses `react-router/dom`, whose surface is `RouterProvider`, `HydratedRouter` and RSC APIs that Paperlume does not use.

**No behavior change was intended and none was made.** The route tree, route order, the catch-all `*`, every `navigate()` target, all auth and redirect logic, and all rendering are byte-identical to the v6 tree. **React and ReactDOM remain 18.3.1** — v7 requires only `node@20+` / `react@18+` / `react-dom@18+`. No future flag was enabled: `v7_relativeSplatPath` needs a multi-segment splat (the only splat is the bare `*`), and `v7_startTransition` only matters for `React.lazy` used inside a component, which does not occur. The remaining v7 flags are data-router-only.

### Advisories cleared

All four Router advisories that bore on the decision are absent from both graphs after the migration:

| Advisory | CVE | Affected | Cleared by |
|---|---|---|---|
| [GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6) | CVE-2026-53669 | `react-router` `>=6.0.0 <7.18.0` | 7.18.2 > patched floor 7.18.0 |
| [GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg) | CVE-2026-53666 | `react-router` `>=6.4.0 <7.18.0` | 7.18.2 > patched floor 7.18.0 |
| [GHSA-jjmj-jmhj-qwj2](https://github.com/advisories/GHSA-jjmj-jmhj-qwj2) | CVE-2026-53668 | `react-router-dom` `>=6.30.2 <=6.30.4` — **no v6 patch ever published** | removing `react-router-dom` entirely |
| [GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2) | — | `react-router` `>=7.12.0 <7.18.2` | 7.18.2 is the patched release |

**7.18.2 was required, not merely preferred.** The first three are patched at 7.18.0, but GHSA-qwww-vcr4-c8h2 affects the v7 line up to but excluding 7.18.2 — so 7.18.0 or 7.18.1 would have traded three moderates for a fourth finding. That advisory does not apply to v6 and was therefore invisible to `npm audit` before the migration; it was found only by querying the advisory database for the *candidate* line.

**Severity attribution for GHSA-qwww-vcr4-c8h2:** GitHub's central Advisory Database currently rates it **High**, while the upstream `remix-run/react-router` repository advisory labels it **Moderate**. Both identify `>=7.12.0 <7.18.2` as affected and **7.18.2 as the patched v7 release**, so the discrepancy is one of labelling and did not affect target selection. Preserve both attributions rather than collapsing them.

### Why not v8

v8 remains **out of scope as a platform upgrade**. No finding required it: every advisory above is patched on v7, and 8.3.0 is simply where GHSA-qwww-vcr4-c8h2 lands on the v8 line, in parallel with 7.18.2. Per the official v7→v8 guide and npm metadata, v8 requires **`react@19.2.7+` / `react-dom@19.2.7+` and `node@22.22+`**, and `react-router-dom` is not published on that line at all. Adopting it would be a React major migration and needs a **separate owner decision**.

### Usage profile

Paperlume uses React Router in **declarative mode only**: a single `BrowserRouter` + `Routes`/`Route` tree in `src/App.tsx`, with `useNavigate` in four pages and one `useLocation`. There is no data router (`createBrowserRouter`/`RouterProvider`), no loaders or actions, and no SSR or hydration anywhere in the client-only Vite SPA. All six `navigate()` call sites pass hardcoded literals (`/`, `/auth`, `/dashboard`), and no `<Link>`/`<NavLink>`/`<Navigate>` is rendered anywhere.

This profile is what kept the migration to import provenance, and it is the thing to re-check if a future change adopts a data router, introduces SSR, or makes a navigation target depend on user input.

**Re-checked 2026-11-23 (React Router patch set).** The profile above describes Cluster 5. Since then it has changed in two ways, both still within declarative mode:
- **`<Link>` is now rendered in four places**, always with a literal internal target:
  - `/privacy`, from the account menu and from the auth page footer;
  - `/`, from the Privacy page header;
  - `/dashboard`, twice on the extension-import page.
- **There are now eight `navigate()` call sites, in six components.**
  - Most targets are literals: `/`, `/auth`, `/dashboard` and `/privacy`.
  - Two are paths the application builds itself: `/auth?returnTo=…` for the extension handoff, and the post-sign-in target from `parseSafeReturnTo`.
  - `parseSafeReturnTo` rebuilds an `/extension-import?…` path from validated fields, and otherwise falls back to `/`. Anyone can put a value in the `returnTo` query parameter, so the path is rebuilt rather than echoed.

There is still no data router, no loader or action, no `<Navigate>`, and no SSR or hydration. [Browser behaviour](#browser-behaviour) covers how 7.18.6's navigation-target validation meets these call sites.

## Remediation policy

The approach established across Clusters 1–3, to be followed by future dependency work:

- **Re-measure before mutating.** Run a clean `npm ci` and capture `npm audit --json` (full and `--omit=dev`) on the exact starting commit; advisory databases move.
- **Map advisory → dependency path** (`npm ls`, `npm explain`) before choosing a fix. Know the introducing parent and its declared semver range.
- **Prefer the smallest compatible change**: a lockfile-only resolution inside the parent's existing range. Prefer the newest safe version that range already permits over pinning the bare patched floor.
- **Bound the blast radius.** Use name-scoped `npm update <pkg>`; never a blanket `npm update`. Enumerate and justify every collateral resolution change; unrelated churn is reduced, not accepted.
- **Never `npm audit fix --force`.** Never hand-edit generated lockfile version/resolved/integrity fields, and never add an `overrides` entry merely to silence a finding.
- **Major-version upgrades are separate bounded work**, especially when they require application source changes.
- **Verify reproducibility**: `npm ci` must succeed against the committed lockfile without mutating it.
- **Keep CI green**: the required `Validate` and `DB Tests` gates, plus the non-required `E2E (local)` and `Extension` workflows, must pass on the exact head. `DB Tests` has been a required check since 2026-08-16 (decision D5 in [decisions-and-triggers.md](decisions-and-triggers.md)). Dependency PRs carry no migration and perform no Supabase mutation.

## Verification commands

```bash
npm ci                       # clean install; must not mutate package-lock.json
npm audit                    # full graph (nonzero exit is expected while findings remain)
npm audit --omit=dev         # production graph
npm ls <package> --all       # every installed occurrence
npm explain <package>        # introduction path and parent semver range
gh api "repos/<owner>/<repo>/security-advisories?state=published"   # advisories a package's own repository has published
```

On `main` `94ef1b2c` (2026-11-23) both `npm audit` and `npm audit --omit=dev` exited **nonzero**, for the `zod` finding alone (see [open findings](#open-findings-2026-11-23)). On `main` `cec11199` (2026-11-24), with the [Zod 4 migration](#zod-4-migration) merged, both exit **zero**. On `main` `74c7a168` (2026-12-01) the full audit exits **nonzero** again, for `cross-spawn` alone. On `main` `1d9c8e19` (2026-12-01), with the [cross-spawn remediation](#cross-spawn-windows-command-injection-cve-2026-137199) merged, both exit **zero**. On `main` `9a634be2` (2026-12-06), measured with `--package-lock-only`, the full audit exits **nonzero** again, for the low `minimatch` finding ([GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)) alone, and `--omit=dev` exits zero. On `main` `5eba7099` (2026-12-12), with the [`minimatch` remediation](#minimatch-low-advisories-ghsa-3924-r96c-gp9w) merged, both exit **zero**, measured after a clean `npm ci`. On `main` `ba1a9f85` (2026-12-22) both exit **nonzero** again: the full audit for `papaparse`, `parse5` and `jsdom`, and `--omit=dev` for `papaparse` alone. On `main` `2d4c73b2` (2026-12-23), with the [PapaParse upgrade](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w) merged, the full audit still exits **nonzero**, for `parse5` and `jsdom`, and `--omit=dev` exits **zero**, measured after a clean `npm ci`. Compare any entry with that list; anything not on it is new and needs investigating. `npm audit` reads only GitHub's Advisory Database. It cannot report an advisory that a package's own repository has published before GitHub lists it, as happened with the Vite RCE. *(Both commands exited zero as measured on 2026-09-20. Before that measurement, the full audit was expected to exit nonzero because of the Vitest residual.)*

## Re-evaluation triggers

Revisit this document when any of the following occurs. By 2026-11-23 the first trigger, the Vitest trigger, the React Router trigger and the Router-usage trigger had all fired. The Vite remediation and the [React Router](#react-router-patch-set--7186), [CSS and build-toolchain](#css-and-build-toolchain-patch-set) and [test and lint toolchain](#test-and-lint-toolchain-patch-set) patch sets have all merged. The last [open finding](#open-findings-2026-11-23), `zod`, was remediated by the [Zod 4 migration](#zod-4-migration), merged on 2026-11-24 as `cec11199`. As measured that day, no finding is open in either graph. On 2026-12-01 the first trigger fired again, urgently, for a critical `cross-spawn` advisory in the full graph; its remediation merged the same day as `1d9c8e19`, see [cross-spawn Windows command injection](#cross-spawn-windows-command-injection-cve-2026-137199). On 2026-12-04 it fired again, not urgently, for a low `minimatch` advisory in the full graph alone ([GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)); its remediation merged on 2026-12-12 as `5eba7099`, see [minimatch low advisories](#minimatch-low-advisories-ghsa-3924-r96c-gp9w), and as measured that day neither graph had an `npm audit` finding (see [Current audit state](#current-audit-state)). On 2026-12-21 it fired again, urgently, for a high `papaparse` advisory in both graphs and a high `parse5` advisory in the full graph alone. The fix for the first merged on 2026-12-23 as `2d4c73b2`, and the second is deferred; see [CSV import and PapaParse](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w).

- **any** advisory appears in **either** graph. This is the primary trigger, and a new high or critical fires it urgently. (Before 2026-09-20 this trigger excluded the known Vitest residual; with that remediated, there is no excluded finding.)
- the installed Vitest line falls out of support again, or a new advisory is published against the 4.x line. The 2026-09-20 upgrade moved `vitest` and `@vitest/mocker` off the affected versions onto patched 4.1.11 (both packages are still installed), so the former applicability caveats no longer gate anything. Adopting browser mode or `@vitest/browser`, `mockerPlugin`/`interceptorPlugin`, a Vitest UI/API server or a `host` on the Vitest config would still widen the runner's exposure surface, and is worth a re-measure on its own;
- a **new React Router advisory** is published, particularly one whose affected range reaches the installed version, **7.18.6** since the [React Router patch set](#react-router-patch-set--7186). That would move the floor again and require re-measuring the v7 line (and re-examining whether v8, still out of scope today, has become necessary);
- Paperlume's Router usage changes in a way that alters the exposure profile — a navigation target stops being a hardcoded literal, `<Link>`/`<NavLink>` starts being rendered, a data router is adopted, or SSR/hydration is introduced;
- a dependency upgrade requires application source changes, a workflow change, or a `package.json` change;
- a change adds `@tailwindcss/typography` back. Every release through 0.5.20 exact-pins `postcss-selector-parser` 6.0.10, which is inside GHSA-rj75-hqrm-r3gf and GHSA-67xj-gfww-g738 (see [Removing `@tailwindcss/typography`](#removing-tailwindcsstypography));
- any baseline version in [Current resolved security baseline](#current-resolved-security-baseline) regresses;
- a Zod schema starts parsing an array that comes from outside the bundle without a `.max()` bound, or `zod` resolves below 4.6.6 again. Zod's size checks protect only bounded schemas (see [Zod 4 migration](#zod-4-migration));
- `papaparse` resolves below 5.7.2, `parseCSV` starts passing PapaParse an option it does not pass today, or CSV text starts reaching the parser by another route than the Add Papers file dialog. The permanent CSV suites cover today's one call, and `npm audit` cannot tell 5.7.1 from 5.7.2 (see [CSV import and PapaParse](#csv-import-and-papaparse-ghsa-2m3w-6mh6-8j3w));
- the toolchain moves to a new major (Vite, Vitest, or Node engine), which can re-open transitive ranges;
- a package's own repository publishes an advisory that covers an installed version before GitHub's Advisory Database lists it;
- `npm ci` fails in the `postinstall`, or a new `@radix-ui/react-dismissable-layer` release is published. See [Patched dependency](#patched-dependency) for how to move or retire the patch.

## Deployment note

Dependency changes ship like any other frontend change: merging to `main` triggers the automatic Vercel Production deployment. They involve **no** Supabase deployment step — Supabase migrations and Edge Functions are deployed separately and manually per [deployment.md](deployment.md), and none of the five clusters touched them.
