#!/usr/bin/env node
/**
 * Build a migration push tree — GEMINI-MODEL-UPGRADE-001A.
 *
 *   node scripts/build-migration-push-tree.mjs --through <version> --out <new folder> [--ref <git ref>]
 *
 * Writes `<out>/supabase/config.toml`, every migration up to and including
 * `<version>` and nothing after it, and `<out>/PUSH-TREE.sha256`, then reads
 * them back. With `--ref`, the files are the blobs committed at that ref (use
 * the merge commit for a Production push); without it, the working tree.
 *
 * It changes no database and contacts nothing. Pushing is a separate,
 * deliberate step, always previewed first:
 *
 *   supabase db push --workdir <out> --dry-run …   # must list only the staging file
 *   supabase db push --workdir <out> …
 *
 * See `scripts/lib/migration-push-tree.mjs` for why the tree exists and what it
 * refuses, and docs/deployment.md §19 for the runbook that uses it.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMigrationPushTree, gitSource, worktreeSource } from "./lib/migration-push-tree.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!["--through", "--out", "--ref"].includes(flag)) throw new Error(`unknown argument ${JSON.stringify(flag)}.`);
    const value = argv[i + 1];
    // An empty value is refused too: `--ref "$MERGE_SHA"` with the variable
    // unset must stop, not quietly build from the working tree.
    if (value === undefined || value === "" || value.startsWith("--")) throw new Error(`${flag} needs a value.`);
    if (Object.hasOwn(args, flag)) throw new Error(`${flag} was given twice.`);
    args[flag] = value;
    i += 1;
  }
  if (!args["--through"] || !args["--out"]) {
    throw new Error("usage: build-migration-push-tree.mjs --through <14-digit version> --out <new folder> [--ref <git ref>]");
  }
  return args;
}

try {
  const args = parseArgs(process.argv.slice(2));
  // Decided by the flag's presence, never by its value's truthiness.
  const source = Object.hasOwn(args, "--ref") ? gitSource(ROOT, args["--ref"]) : worktreeSource(ROOT);
  const out = path.resolve(args["--out"]);
  const tree = buildMigrationPushTree({ source, through: args["--through"], out });
  process.stdout.write(tree.manifest);
  process.stdout.write(
    `\nverified: ${tree.files.length} file(s) written to ${out} and read back intact.\n` +
      `next: supabase db push --workdir ${out} --dry-run (it must list only migrations up to ${tree.through}).\n`,
  );
} catch (err) {
  process.stderr.write(`build-migration-push-tree: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
