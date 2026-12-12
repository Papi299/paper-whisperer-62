#!/usr/bin/env node
/**
 * Apply, or verify, PaperLume's reviewed patch to
 * `@radix-ui/react-dismissable-layer` 1.1.10 (Escape decides the top layer from
 * the live layer stack). What, why and how are documented in
 * `scripts/lib/radix-dismissable-layer-patch.mjs` and in
 * docs/dependency-security.md, "Patched dependency".
 *
 *   node scripts/patch-radix-dismissable-layer.mjs           apply, or confirm it is applied
 *   node scripts/patch-radix-dismissable-layer.mjs --check   verify only; writes nothing
 *
 * npm runs the first form as the `postinstall` lifecycle script, so `npm ci` and
 * `npm install` fail when the installed package is not the reviewed one.
 *
 * Exit codes:
 *   0  patched (applied now, completed, already applied, or verified)
 *   1  refused: an unreviewed version, content, layout or copy count (refused
 *      before anything is written), or a write or read-back that failed
 *   2  --check only: the reviewed package is installed but not (fully) patched,
 *      for example because install scripts were disabled
 */

import { fileURLToPath } from "node:url";

import { applyPatch, inspectPatch, PACKAGE_NAME, PACKAGE_VERSION } from "./lib/radix-dismissable-layer-patch.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PREFIX = "radix-dismissable-layer patch";
const LABEL = `${PACKAGE_NAME}@${PACKAGE_VERSION}`;

function fileList(files) {
  return files.map((file) => file.file).join(", ");
}

function refuse(problems) {
  process.stderr.write(`${PREFIX}: REFUSED\n${problems.map((problem) => `  - ${problem}\n`).join("")}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
  process.stderr.write(`${PREFIX}: unknown arguments: ${args.join(" ")}\nusage: node scripts/patch-radix-dismissable-layer.mjs [--check]\n`);
  process.exit(1);
}

if (args[0] === "--check") {
  const state = inspectPatch(REPO_ROOT);
  if (state.status === "refused") refuse(state.problems);
  if (state.status !== "patched") {
    const pending = state.files.filter((file) => file.state !== "patched");
    process.stderr.write(
      `${PREFIX}: NOT APPLIED to ${LABEL} (${fileList(pending)} still the reviewed original). Install scripts may ` +
        `have been disabled (ignore-scripts). Apply it with: node scripts/patch-radix-dismissable-layer.mjs\n`,
    );
    process.exit(2);
  }
  process.stdout.write(`${PREFIX}: verified on ${LABEL} (${fileList(state.files)})\n`);
  process.exit(0);
}

const result = applyPatch(REPO_ROOT);
if (result.status === "refused") refuse(result.problems);
const outcome = {
  applied: "applied to",
  "completed-partial": "completed a partial application on",
  "already-patched": "already applied to",
}[result.status];
process.stdout.write(`${PREFIX}: ${outcome} ${LABEL} (${fileList(result.files)})\n`);
