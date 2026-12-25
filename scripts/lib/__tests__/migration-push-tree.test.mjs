// @vitest-environment node
/**
 * The migration push tree — GEMINI-MODEL-UPGRADE-001A.
 *
 * `supabase db push` has no stopping version, so a staging migration that
 * ships beside its cutover is pushed alone from a tree holding only the
 * migrations up to it. These suites pin what that tree may hold and every way
 * building it refuses: against in-memory sources, a throwaway git repository,
 * and — for the one claim that matters to this change — the repository's own
 * migrations folder.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  MIGRATION_FILE_PATTERN,
  PUSH_TREE_MANIFEST,
  buildMigrationPushTree,
  gitSource,
  selectPushTreeMigrations,
  worktreeSource,
} from "../migration-push-tree.mjs";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const STAGING = "20261224230609_stage_gemini_helium_hydrogen_catalog_models.sql";
// GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model cutover with this file,
// under the same version. The staging file above is unchanged.
const CUTOVER = "20261224231518_cutover_gemini_hydrogen_only_catalog_models.sql";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const temps = [];
const temp = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "push-tree-test-"));
  temps.push(dir);
  return dir;
};
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop(), { recursive: true, force: true });
});

/** An in-memory source: a config and a name → content map. */
function memorySource(migrations, config = "project_id = \"test\"\n") {
  return {
    describe: () => "memory",
    commit: () => null,
    readConfig: () => Buffer.from(config),
    listMigrations: () => Object.keys(migrations),
    readMigration: (name) => Buffer.from(migrations[name]),
  };
}

const FILES = {
  "20260203072053_afaeac8d-946a-4cc6-84c1-506b13c8d32b.sql": "-- legacy uuid name\n",
  "20261224120807_cutover_claude_5_6_catalog_models.sql": "-- claude cutover\n",
  [STAGING]: "-- gemini staging\n",
  [CUTOVER]: "-- gemini cutover\n",
};

describe("which migrations a push tree holds", () => {
  it("holds every migration up to and including the stopping version, sorted, and nothing after it", () => {
    expect(selectPushTreeMigrations(Object.keys(FILES).reverse(), "20261224230609")).toEqual({
      selected: [
        "20260203072053_afaeac8d-946a-4cc6-84c1-506b13c8d32b.sql",
        "20261224120807_cutover_claude_5_6_catalog_models.sql",
        STAGING,
      ],
      excluded: [CUTOVER],
    });
  });

  it("holds everything when it stops at the newest migration", () => {
    expect(selectPushTreeMigrations(Object.keys(FILES), "20261224231518").excluded).toEqual([]);
  });

  it.each([["2026122423060"], ["202612242306090"], [""], ["latest"], [20261224230609], [null]])(
    "refuses the stopping version %j",
    (through) => {
      expect(() => selectPushTreeMigrations(Object.keys(FILES), through)).toThrow(/must be 14 digits/);
    },
  );

  it("refuses a stopping version no migration has", () => {
    expect(() => selectPushTreeMigrations(Object.keys(FILES), "20261224230610")).toThrow(/no migration file has version 20261224230610/);
  });

  it.each([["README.md"], [".DS_Store"], [`${STAGING}.bak`], ["2026122423060_short.sql"], ["20261224230609.sql"], ["notes"]])(
    "refuses a folder entry that is not a migration file: %s",
    (stray) => {
      expect(() => selectPushTreeMigrations([...Object.keys(FILES), stray], "20261224230609")).toThrow(/is not a migration file/);
    },
  );

  it("refuses two files with one version", () => {
    expect(() => selectPushTreeMigrations([...Object.keys(FILES), "20261224230609_other.sql"], "20261224230609")).toThrow(
      /two migration files share version 20261224230609/,
    );
  });

  it("uses the pattern migrationUpTo and the CLI rely on", () => {
    expect(MIGRATION_FILE_PATTERN.test(STAGING)).toBe(true);
    expect(MIGRATION_FILE_PATTERN.test("20260203072053_afaeac8d-946a-4cc6-84c1-506b13c8d32b.sql")).toBe(true);
    expect(MIGRATION_FILE_PATTERN.test("20261224230609_.sql")).toBe(false);
  });

  it("lets THIS repository push the Gemini staging without its cutover", () => {
    const { selected, excluded } = selectPushTreeMigrations(worktreeSource(REPO).listMigrations(), "20261224230609");
    expect(selected.at(-1)).toBe(STAGING);
    expect(excluded[0]).toBe(CUTOVER);
    expect(selected).not.toContain(CUTOVER);
  });
});

describe("building a push tree", () => {
  it("writes exactly the config, the selected migrations and the manifest, byte for byte", () => {
    const out = path.join(temp(), "tree");
    const tree = buildMigrationPushTree({ source: memorySource(FILES), through: "20261224230609", out });
    const listed = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const abs = path.join(dir, name);
        if (statSync(abs).isDirectory()) walk(abs);
        else listed.push(path.relative(out, abs).split(path.sep).join("/"));
      }
    };
    walk(out);
    expect(listed.sort()).toEqual(
      [
        PUSH_TREE_MANIFEST,
        "supabase/config.toml",
        "supabase/migrations/20260203072053_afaeac8d-946a-4cc6-84c1-506b13c8d32b.sql",
        "supabase/migrations/20261224120807_cutover_claude_5_6_catalog_models.sql",
        `supabase/migrations/${STAGING}`,
      ].sort(),
    );
    for (const name of tree.included) {
      expect(readFileSync(path.join(out, "supabase", "migrations", name), "utf-8")).toBe(FILES[name]);
    }
    expect(tree.included).toHaveLength(3);
    expect(tree.excluded).toEqual([CUTOVER]);
    expect(tree.commit).toBeNull();

    const manifest = readFileSync(path.join(out, PUSH_TREE_MANIFEST), "utf-8");
    expect(manifest).toBe(tree.manifest);
    expect(manifest).toContain(`# stops at: ${STAGING}`);
    expect(manifest).toContain(`# migrations: 3 included, 1 left out (${CUTOVER})`);
    for (const f of tree.files) {
      expect(manifest).toContain(`${f.sha256}  ${f.path}`);
      expect(f.sha256).toBe(sha256(readFileSync(path.join(out, ...f.path.split("/")))));
    }
  });

  it("writes into an existing empty folder", () => {
    const out = temp();
    expect(buildMigrationPushTree({ source: memorySource(FILES), through: "20261224231518", out }).included).toHaveLength(4);
  });

  it("never writes into a folder that is not empty, and leaves it as it was", () => {
    const out = temp();
    writeFileSync(path.join(out, "keep.txt"), "mine");
    expect(() => buildMigrationPushTree({ source: memorySource(FILES), through: "20261224230609", out })).toThrow(/is not empty/);
    expect(readdirSync(out)).toEqual(["keep.txt"]);
  });

  it("refuses an output path that is a file", () => {
    const file = path.join(temp(), "a-file");
    writeFileSync(file, "x");
    expect(() => buildMigrationPushTree({ source: memorySource(FILES), through: "20261224230609", out: file })).toThrow(/is not a folder/);
  });

  it("writes nothing when the selection is refused", () => {
    const out = path.join(temp(), "tree");
    expect(() => buildMigrationPushTree({ source: memorySource({ ...FILES, "README.md": "x" }), through: "20261224230609", out })).toThrow();
    expect(existsSync(out)).toBe(false);
  });

  it("detects a file that was not written intact", () => {
    const out = path.join(temp(), "tree");
    const io = {
      exists: existsSync,
      readdir: readdirSync,
      stat: statSync,
      mkdir: (dir) => mkdirSync(dir, { recursive: true }),
      readFile: readFileSync,
      writeFile: (file, bytes) => writeFileSync(file, file.endsWith(STAGING) ? Buffer.from("-- tampered\n") : bytes),
    };
    expect(() => buildMigrationPushTree({ source: memorySource(FILES), through: "20261224230609", out, io })).toThrow(
      new RegExp(`supabase/migrations/${STAGING} was not written intact`),
    );
  });

  it("detects a file the tree should not hold", () => {
    const out = path.join(temp(), "tree");
    const io = {
      exists: existsSync,
      readdir: readdirSync,
      stat: statSync,
      mkdir: (dir) => mkdirSync(dir, { recursive: true }),
      readFile: readFileSync,
      writeFile: (file, bytes) => {
        writeFileSync(file, bytes);
        if (file.endsWith(STAGING)) writeFileSync(path.join(path.dirname(file), CUTOVER), FILES[CUTOVER]);
      },
    };
    expect(() => buildMigrationPushTree({ source: memorySource(FILES), through: "20261224230609", out, io })).toThrow(
      /the push tree holds .*expected exactly/,
    );
  });
});

describe("building from a git ref", () => {
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=push-tree-test", "-c", "user.email=push-tree-test@example.invalid", ...args]);

  function repoWith(files) {
    const dir = temp();
    git(dir, "init", "-q");
    mkdirSync(path.join(dir, "supabase", "migrations"), { recursive: true });
    writeFileSync(path.join(dir, "supabase", "config.toml"), "project_id = \"committed\"\n");
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, "supabase", "migrations", name), text);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "fixture");
    return dir;
  }

  it("reads the committed blobs, not the working tree, and records the commit", () => {
    const dir = repoWith(FILES);
    const head = git(dir, "rev-parse", "HEAD").toString().trim();
    // Edits after the commit: a changed staging file and an untracked new migration.
    writeFileSync(path.join(dir, "supabase", "migrations", STAGING), "-- edited, uncommitted\n");
    writeFileSync(path.join(dir, "supabase", "migrations", "20261224230000_untracked.sql"), "-- untracked\n");
    writeFileSync(path.join(dir, "supabase", "config.toml"), "project_id = \"edited\"\n");

    const out = path.join(temp(), "tree");
    const tree = buildMigrationPushTree({ source: gitSource(dir, "HEAD"), through: "20261224230609", out });
    expect(tree.commit).toBe(head);
    expect(tree.manifest).toContain(`# source: commit ${head} (HEAD)`);
    expect(readFileSync(path.join(out, "supabase", "migrations", STAGING), "utf-8")).toBe(FILES[STAGING]);
    expect(readFileSync(path.join(out, "supabase", "config.toml"), "utf-8")).toBe("project_id = \"committed\"\n");
    expect(tree.included).not.toContain("20261224230000_untracked.sql");
    expect(tree.excluded).toEqual([CUTOVER]);

    // The working-tree source, by contrast, sees the edits — and the stray file.
    const fromWorktree = buildMigrationPushTree({ source: worktreeSource(dir), through: "20261224230609", out: path.join(temp(), "wt") });
    expect(fromWorktree.included).toContain("20261224230000_untracked.sql");
  });

  it.each([["--output=/tmp/x"], ["-x"], [""]])("refuses the ref %j before running git", (ref) => {
    expect(() => gitSource(temp(), ref, () => {
      throw new Error("git must not run");
    })).toThrow(/refusing git ref/);
  });

  it("refuses a ref that names no commit", () => {
    const dir = repoWith(FILES);
    expect(() => gitSource(dir, "no-such-branch")).toThrow();
  });

  it("refuses an executable migration file at the ref", () => {
    const dir = repoWith(FILES);
    chmodSync(path.join(dir, "supabase", "migrations", STAGING), 0o755);
    git(dir, "add", "-A");
    git(dir, "-c", "core.fileMode=true", "commit", "-q", "-m", "exec");
    const mode = git(dir, "ls-tree", "HEAD", `supabase/migrations/${STAGING}`).toString().split(" ")[0];
    // A filesystem that records no execute bit cannot make this fixture.
    if (mode !== "100755") return;
    expect(() => gitSource(dir, "HEAD").listMigrations()).toThrow(/not a regular file/);
  });

  it("refuses a symlink in the migrations folder at the ref", () => {
    const dir = repoWith(FILES);
    symlinkSync(STAGING, path.join(dir, "supabase", "migrations", "20261224239999_link.sql"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "link");
    expect(() => gitSource(dir, "HEAD").listMigrations()).toThrow(/mode 120000, not a regular file/);
  });

  it("refuses a committed config.toml that is a symlink", () => {
    const dir = repoWith(FILES);
    writeFileSync(path.join(dir, "other.toml"), "project_id = \"elsewhere\"\n");
    rmSync(path.join(dir, "supabase", "config.toml"));
    symlinkSync("../other.toml", path.join(dir, "supabase", "config.toml"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "linked config");
    expect(() => gitSource(dir, "HEAD").readConfig()).toThrow(/supabase\/config\.toml at [0-9a-f]+ is a blob with mode 120000, not a regular file/);
  });

  // The working-tree source refuses what the git source refuses: a link is
  // never followed, so another file's bytes cannot enter the tree under a
  // reviewed name. Each case swaps one path for a link to a real copy.
  describe("the working tree refuses a symbolic link", () => {
    const linked = (dir, rel) => {
      const abs = path.join(dir, rel);
      const real = path.join(temp(), "real");
      execFileSync("cp", ["-R", abs, real]);
      rmSync(abs, { recursive: true, force: true });
      symlinkSync(real, abs);
    };

    it("as a migration", () => {
      const dir = repoWith(FILES);
      linked(dir, `supabase/migrations/${STAGING}`);
      expect(() => worktreeSource(dir).listMigrations()).toThrow(new RegExp(`supabase/migrations/${STAGING} is a symbolic link, not a regular file`));
      expect(() => worktreeSource(dir).readMigration(STAGING)).toThrow(/is a symbolic link, not a regular file/);
    });

    it("as config.toml", () => {
      const dir = repoWith(FILES);
      linked(dir, "supabase/config.toml");
      expect(() => worktreeSource(dir).readConfig()).toThrow(/supabase\/config\.toml is a symbolic link, not a regular file/);
    });

    it("as the migrations folder", () => {
      const dir = repoWith(FILES);
      linked(dir, "supabase/migrations");
      expect(() => worktreeSource(dir).listMigrations()).toThrow(/supabase\/migrations is a symbolic link, not a folder/);
    });

    it("as the supabase folder", () => {
      const dir = repoWith(FILES);
      linked(dir, "supabase");
      expect(() => worktreeSource(dir).listMigrations()).toThrow(/supabase is a symbolic link, not a folder/);
      expect(() => worktreeSource(dir).readConfig()).toThrow(/supabase is a symbolic link, not a folder/);
    });

    it("and the same build succeeds once the link is gone (control)", () => {
      const dir = repoWith(FILES);
      const tree = buildMigrationPushTree({ source: worktreeSource(dir), through: "20261224230609", out: path.join(temp(), "tree") });
      expect(tree.excluded).toEqual([CUTOVER]);
    });
  });
});

describe("the command an operator runs", () => {
  const cli = (...args) =>
    spawnSync(process.execPath, [path.join(REPO, "scripts", "build-migration-push-tree.mjs"), ...args], { encoding: "utf-8" });

  it("builds the staging-only tree from this repository and prints its manifest", () => {
    const out = path.join(temp(), "tree");
    const r = cli("--through", "20261224230609", "--out", out);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`# stops at: ${STAGING}`);
    expect(r.stdout).toContain(CUTOVER); // named as left out
    expect(r.stdout).not.toMatch(new RegExp(`[0-9a-f]{64}  supabase/migrations/${CUTOVER}`));
    expect(existsSync(path.join(out, "supabase", "migrations", STAGING))).toBe(true);
    expect(existsSync(path.join(out, "supabase", "migrations", CUTOVER))).toBe(false);
    expect(r.stdout).toContain(`next: supabase db push --workdir ${out} --dry-run`);
  });

  it("builds from a git ref when --ref is given, and records the commit", () => {
    const out = path.join(temp(), "tree");
    // A version every checkout of this branch has committed, so the test does
    // not depend on whether the new migrations are committed yet.
    const r = cli("--through", "20261224120807", "--out", out, "--ref", "HEAD");
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/# source: commit [0-9a-f]{40,64} \(HEAD\)/);
    expect(existsSync(path.join(out, "supabase", "migrations", "20261224120807_cutover_claude_5_6_catalog_models.sql"))).toBe(true);
    expect(existsSync(path.join(out, "supabase", "migrations", STAGING))).toBe(false);
  });

  it("refuses an empty --ref instead of building from the working tree", () => {
    // `--ref "$MERGE_SHA"` with the variable unset.
    const out = path.join(temp(), "tree");
    const r = cli("--through", "20261224230609", "--out", out, "--ref", "");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--ref needs a value/);
    expect(existsSync(out)).toBe(false);
  });

  it.each([
    [["--through", "20261224230609"], /usage:/],
    [["--out", "x"], /usage:/],
    [["--through", "", "--out", "x"], /--through needs a value/],
    [["--through", "20261224230609", "--out", ""], /--out needs a value/],
    [["--through"], /--through needs a value/],
    [["--through", "--out", "x"], /--through needs a value/],
    [["--through", "1", "--through", "2", "--out", "x"], /--through was given twice/],
    [["--stop", "20261224230609"], /unknown argument "--stop"/],
  ])("refuses %j", (args, message) => {
    const r = cli(...args);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(message);
  });
});
