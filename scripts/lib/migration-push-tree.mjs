/**
 * A migration push tree: a minimal Supabase project folder that holds
 * `supabase/config.toml` and exactly the migrations up to and including one
 * version — GEMINI-MODEL-UPGRADE-001A.
 *
 * ## Why it exists
 *
 * `supabase db push` applies every migration the target's ledger does not
 * record, and it has no flag to stop at a version (CLI 2.111: `--include-all`,
 * `--include-roles`, `--include-seed`, `--dry-run`, `--db-url`, `--linked`,
 * `--local`, `--password`). A change that ships a staging migration and its
 * cutover in one pull request — C43's stage → canary → activate, with both
 * files reviewed together — therefore needs a way to push the staging ALONE.
 * The CLI's global `--workdir` points it at another project folder; this module
 * builds that folder, holding only the migrations up to the stopping version,
 * so the push can apply nothing after it. `scripts/e2e-local.mjs`'s
 * `migrationUpTo` does the same for `migration up` on the local stack; this is
 * the reviewed, tested form an operator runs against Production.
 *
 * ## Fail-closed, by construction
 *
 *   * The stopping version must name exactly one migration file.
 *   * Every entry in `supabase/migrations/` must be a migration file
 *     (`<14 digits>_<name>.sql`), and no version may repeat. The CLI skips a
 *     file whose name does not match its pattern with only a warning; here it
 *     is a refusal, so no file is silently left out of — or slipped into — the
 *     tree.
 *   * The output folder must not exist, or be empty. Nothing is overwritten.
 *   * Every written file is read back and compared, by SHA-256, with the bytes
 *     that were meant to be written, and the tree is listed to prove it holds
 *     exactly those files and nothing else.
 *   * From a git ref, the bytes are the committed blobs (`git cat-file blob
 *     <ref>:<path>`), never the working tree, and the ref is resolved to one
 *     commit first, which the manifest records.
 *   * Only regular files are read, from either source: a symbolic link, at
 *     `supabase/`, `supabase/migrations/`, `supabase/config.toml` or any
 *     migration, is refused rather than followed, so a link cannot put another
 *     file's bytes into the tree under a reviewed name.
 *
 * The manifest (`PUSH-TREE.sha256`) sits at the tree's root, beside
 * `supabase/`, where no CLI command reads it.
 *
 * Plain `.mjs`, like the rest of `scripts/`, so the CLI wrapper and
 * `e2e-local.mjs` import it with no loader and Vitest collects
 * `__tests__/migration-push-tree.test.mjs`.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The pattern `migrationUpTo` and the CLI's migration reader both rely on. */
export const MIGRATION_FILE_PATTERN = /^(\d{14})_.+\.sql$/;

/** The manifest's file name, at the tree's root. */
export const PUSH_TREE_MANIFEST = "PUSH-TREE.sha256";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Split the entries of `supabase/migrations/` into those a tree for `through`
 * holds and those it leaves out. Pure. Throws on anything ambiguous.
 *
 * @param {readonly string[]} names every entry in the migrations folder
 * @param {string} through a 14-digit version that must name exactly one file
 * @returns {{ selected: string[], excluded: string[] }} both sorted
 */
export function selectPushTreeMigrations(names, through) {
  if (typeof through !== "string" || !/^\d{14}$/.test(through)) {
    throw new Error(`the stopping version must be 14 digits; got ${JSON.stringify(through)}.`);
  }
  const seen = new Map();
  for (const name of names) {
    const m = MIGRATION_FILE_PATTERN.exec(name);
    if (!m) {
      throw new Error(`supabase/migrations/ holds ${JSON.stringify(name)}, which is not a migration file (<14 digits>_<name>.sql); refusing to guess whether it belongs in the tree.`);
    }
    if (seen.has(m[1])) {
      throw new Error(`two migration files share version ${m[1]}: ${seen.get(m[1])} and ${name}.`);
    }
    seen.set(m[1], name);
  }
  if (!seen.has(through)) {
    throw new Error(`no migration file has version ${through}; a push tree stops at an existing migration.`);
  }
  const sorted = [...names].sort();
  return {
    selected: sorted.filter((name) => name.slice(0, 14) <= through),
    excluded: sorted.filter((name) => name.slice(0, 14) > through),
  };
}

/**
 * A source reading the working tree under `root`.
 *
 * @param {string} root the repository root
 */
export function worktreeSource(root) {
  const migrations = path.join(root, "supabase", "migrations");
  // lstat, never stat: a symbolic link is refused, not followed, as the git
  // source refuses mode 120000. `supabase/` is checked too, because a link
  // there would redirect every path below it.
  const kind = (st) => (st.isSymbolicLink() ? "a symbolic link" : st.isDirectory() ? "a folder" : "not a regular file");
  const folder = (rel) => {
    const st = lstatSync(path.join(root, rel));
    if (!st.isDirectory()) throw new Error(`${rel} is ${kind(st)}, not a folder.`);
  };
  const regularFile = (rel) => {
    const st = lstatSync(path.join(root, rel));
    if (!st.isFile()) throw new Error(`${rel} is ${kind(st)}, not a regular file.`);
    return path.join(root, rel);
  };
  return {
    describe: () => `working tree at ${root}`,
    commit: () => null,
    readConfig: () => {
      folder("supabase");
      return readFileSync(regularFile("supabase/config.toml"));
    },
    listMigrations: () => {
      folder("supabase");
      folder("supabase/migrations");
      const names = readdirSync(migrations);
      for (const name of names) regularFile(`supabase/migrations/${name}`);
      return names;
    },
    readMigration: (name) => readFileSync(regularFile(`supabase/migrations/${name}`)),
  };
}

/**
 * A source reading the blobs committed at `ref` in the repository at `root`,
 * never its working tree. The ref is resolved to one commit up front, so every
 * read is from that commit even if the ref moves meanwhile.
 *
 * @param {string} root the repository root
 * @param {string} ref any git revision that names a commit
 * @param {(args: string[]) => Buffer} [git] injected by tests
 */
export function gitSource(
  root,
  ref,
  git = (args) => execFileSync("git", ["-C", root, ...args], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }),
) {
  if (typeof ref !== "string" || ref === "" || ref.startsWith("-")) {
    throw new Error(`refusing git ref ${JSON.stringify(ref)}.`);
  }
  const commit = git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).toString("utf-8").trim();
  // SHA-1 or SHA-256 object names.
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error(`${ref} does not resolve to one commit.`);
  const blob = (rel) => git(["cat-file", "blob", `${commit}:${rel}`]);
  return {
    describe: () => `commit ${commit} (${ref})`,
    commit: () => commit,
    readConfig: () => {
      // The same mode check as each migration's, so a committed symlink is
      // refused rather than copied as its target's path.
      const entry = git(["ls-tree", "-z", "--full-tree", commit, "--", "supabase/config.toml"]).toString("utf-8").split("\0")[0] ?? "";
      const m = /^(\d{6}) (\w+) (?:[0-9a-f]{40}|[0-9a-f]{64})\tsupabase\/config\.toml$/.exec(entry);
      if (!m) throw new Error(`commit ${commit} holds no supabase/config.toml.`);
      if (m[2] !== "blob" || m[1] !== "100644") {
        throw new Error(`supabase/config.toml at ${commit} is a ${m[2]} with mode ${m[1]}, not a regular file.`);
      }
      return blob("supabase/config.toml");
    },
    listMigrations: () => {
      // `-z`: names exactly as stored. Mode and type are checked, so a
      // symlink or a folder in the migrations directory is refused.
      const out = git(["ls-tree", "-z", "--full-tree", commit, "--", "supabase/migrations/"]).toString("utf-8");
      const names = [];
      for (const entry of out.split("\0").filter(Boolean)) {
        const m = /^(\d{6}) (\w+) (?:[0-9a-f]{40}|[0-9a-f]{64})\t(.+)$/.exec(entry);
        if (!m) throw new Error(`could not read the git tree entry ${JSON.stringify(entry)}.`);
        if (m[2] !== "blob" || m[1] !== "100644") {
          throw new Error(`${m[3]} at ${commit} is a ${m[2]} with mode ${m[1]}, not a regular file.`);
        }
        names.push(m[3].slice("supabase/migrations/".length));
      }
      if (names.length === 0) throw new Error(`commit ${commit} holds no supabase/migrations/.`);
      return names;
    },
    readMigration: (name) => blob(`supabase/migrations/${name}`),
  };
}

/** Every regular file under `dir`, as POSIX paths relative to it. */
function listTree(dir, io, base = dir) {
  const out = [];
  for (const name of io.readdir(dir)) {
    const abs = path.join(dir, name);
    if (io.stat(abs).isDirectory()) out.push(...listTree(abs, io, base));
    else out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out.sort();
}

const NODE_IO = {
  exists: existsSync,
  readdir: readdirSync,
  stat: statSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true }),
  writeFile: writeFileSync,
  readFile: readFileSync,
};

/**
 * Build a push tree at `out` from `source`, stopping at `through`, and verify
 * it. Returns the manifest's facts; throws, naming the problem, on any failure.
 *
 * @param {{ source: ReturnType<typeof worktreeSource>, through: string, out: string, io?: typeof NODE_IO }} options
 */
export function buildMigrationPushTree({ source, through, out, io = NODE_IO }) {
  if (typeof out !== "string" || out === "") throw new Error("an output folder is required.");
  if (io.exists(out)) {
    if (!io.stat(out).isDirectory()) throw new Error(`${out} exists and is not a folder.`);
    if (io.readdir(out).length !== 0) throw new Error(`${out} is not empty; a push tree is only ever written into a new, empty folder.`);
  }

  const { selected, excluded } = selectPushTreeMigrations(source.listMigrations(), through);
  const planned = [
    { rel: "supabase/config.toml", bytes: source.readConfig() },
    ...selected.map((name) => ({ rel: `supabase/migrations/${name}`, bytes: source.readMigration(name) })),
  ].map((f) => ({ ...f, sha256: sha256(f.bytes) }));

  for (const f of planned) {
    const abs = path.join(out, ...f.rel.split("/"));
    io.mkdir(path.dirname(abs));
    io.writeFile(abs, f.bytes);
  }

  const lines = planned.map((f) => `${f.sha256}  ${f.rel}`);
  const manifest =
    `# PaperLume migration push tree — supabase db push --workdir <this folder> applies nothing after ${through}\n` +
    `# source: ${source.describe()}\n` +
    `# stops at: ${selected[selected.length - 1]}\n` +
    `# migrations: ${selected.length} included, ${excluded.length} left out` +
    (excluded.length > 0 ? ` (${excluded.join(", ")})` : "") + "\n" +
    lines.join("\n") + "\n";
  io.writeFile(path.join(out, PUSH_TREE_MANIFEST), manifest);

  // Read every file back, and prove the tree holds exactly what was planned.
  for (const f of planned) {
    const got = sha256(io.readFile(path.join(out, ...f.rel.split("/"))));
    if (got !== f.sha256) throw new Error(`${f.rel} was not written intact (sha256 ${got}, expected ${f.sha256}).`);
  }
  const want = [...planned.map((f) => f.rel), PUSH_TREE_MANIFEST].sort();
  const have = listTree(out, io);
  if (have.length !== want.length || have.some((rel, i) => rel !== want[i])) {
    throw new Error(`the push tree holds ${have.join(", ")}; expected exactly ${want.join(", ")}.`);
  }

  return Object.freeze({
    through,
    commit: source.commit(),
    source: source.describe(),
    files: Object.freeze(planned.map((f) => Object.freeze({ path: f.rel, sha256: f.sha256, bytes: f.bytes.length }))),
    included: Object.freeze(selected),
    excluded: Object.freeze(excluded),
    manifest,
  });
}
