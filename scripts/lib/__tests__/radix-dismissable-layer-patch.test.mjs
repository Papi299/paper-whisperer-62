// @vitest-environment node
/**
 * The DismissableLayer patch script's own tests.
 *
 * The script runs on every `npm ci` / `npm install`, and a patcher that quietly
 * accepts an unreviewed package looks exactly like one that works. So each
 * refusal is exercised against a scratch copy of the package broken in that one
 * way, through the real CLI and its exit code, and checked to have written
 * nothing. The scratch packages are built from the installed reviewed bytes and
 * hash-checked, so they are exact rather than approximate; the repository's own
 * `node_modules` is only read.
 *
 * The filesystem-boundary tests add symbolic links, an unreadable folder, a file
 * where a folder belongs and a failing write. Files that stand for something
 * outside the repository live in a separate scratch folder, and both folders
 * are compared entry by entry, without following links, before and after. The
 * read and write failures are injected into the CLI process by a preload
 * module, not produced with file permissions, which root ignores.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  inspectPatch,
  PACKAGE_NAME,
  PACKAGE_PATH,
  PACKAGE_VERSION,
  REPLACEMENT,
  TARGETS,
} from "../radix-dismissable-layer-patch.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI = path.join("scripts", "patch-radix-dismissable-layer.mjs");
const LIB = path.join("scripts", "lib", "radix-dismissable-layer-patch.mjs");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The reviewed original bytes of each target, recovered exactly from the installed package. */
function reviewedOriginals() {
  return TARGETS.map((target) => {
    const installed = readFileSync(path.join(REPO_ROOT, PACKAGE_PATH, target.file), "utf8");
    const original = Buffer.from(installed.split(REPLACEMENT.patched).join(REPLACEMENT.original), "utf8");
    expect(sha256(original), `${target.file} fixture`).toBe(target.originalSha256);
    return { target, original };
  });
}

const patchedOf = (original) =>
  Buffer.from(original.toString("utf8").split(REPLACEMENT.original).join(REPLACEMENT.patched), "utf8");

const scratchRoots = [];
afterEach(() => {
  for (const root of scratchRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratchFolder(prefix) {
  const folder = mkdtempSync(path.join(os.tmpdir(), prefix));
  scratchRoots.push(folder);
  return folder;
}

/**
 * A throwaway repository root: the real CLI and library, and one copy of the
 * package with each target in the requested state ("original" or "patched").
 */
function scratchRepository({ version = PACKAGE_VERSION, states = {} } = {}) {
  const root = scratchFolder("radix-dl-patch-");
  for (const relative of [CLI, LIB]) {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    copyFileSync(path.join(REPO_ROOT, relative), path.join(root, relative));
  }
  const packageDir = path.join(root, PACKAGE_PATH);
  mkdirSync(path.join(packageDir, "dist"), { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, PACKAGE_PATH, "package.json"), "utf8"));
  writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({ ...manifest, version }, null, 2));
  for (const { target, original } of reviewedOriginals()) {
    const state = states[target.file] ?? "original";
    writeFileSync(path.join(packageDir, target.file), state === "patched" ? patchedOf(original) : original);
  }
  return { root, packageDir };
}

function runCli(root, ...args) {
  const result = spawnSync(process.execPath, [path.join(root, CLI), ...args], { cwd: root, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Runs the CLI with one `fs` call failing for one exact path, arranged by a preload module. */
function runCliWithFault(root, { call, target, code }, ...args) {
  const preload = path.join(scratchFolder("radix-dl-fault-"), "fault.mjs");
  writeFileSync(
    preload,
    [
      'import fs from "node:fs";',
      'import path from "node:path";',
      'import { syncBuiltinESMExports } from "node:module";',
      `const call = ${JSON.stringify(call)}, target = ${JSON.stringify(target)}, code = ${JSON.stringify(code)};`,
      "const real = fs[call];",
      "fs[call] = function (...args) {",
      '  if (path.resolve(String(call === "renameSync" ? args[1] : args[0])) === target) {',
      "    throw Object.assign(new Error(`${code}: injected by the test`), { code });",
      "  }",
      "  return real.apply(this, args);",
      "};",
      "syncBuiltinESMExports();",
      "",
    ].join("\n"),
  );
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, path.join(root, CLI), ...args], {
    cwd: root,
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Every entry under `dir`, without following links: a link's text; a file's digest, mode and mtime. */
function tree(dir) {
  const entries = {};
  const walk = (folder) => {
    for (const name of readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      const stats = lstatSync(file);
      const key = path.relative(dir, file);
      if (stats.isSymbolicLink()) entries[key] = { link: readlinkSync(file) };
      else if (stats.isDirectory()) {
        entries[key] = { folder: true };
        walk(file);
      } else entries[key] = { sha256: sha256(readFileSync(file)), mode: stats.mode & 0o777, mtimeMs: stats.mtimeMs };
    }
  };
  walk(dir);
  return entries;
}

function snapshot(packageDir) {
  return TARGETS.map((target) => {
    const file = path.join(packageDir, target.file);
    if (!existsSync(file)) return { file: target.file, missing: true };
    return { file: target.file, sha256: sha256(readFileSync(file)), mtimeMs: statSync(file).mtimeMs };
  });
}

function states(packageDir) {
  return TARGETS.map((target) => {
    const digest = sha256(readFileSync(path.join(packageDir, target.file)));
    if (digest === target.originalSha256) return "original";
    if (digest === target.patchedSha256) return "patched";
    return "other";
  });
}

describe("the reviewed change", () => {
  it("replaces exactly one line in each distribution file and keeps the line count", () => {
    for (const { target, original } of reviewedOriginals()) {
      const before = original.toString("utf8").split("\n");
      const after = patchedOf(original).toString("utf8").split("\n");
      expect(after).toHaveLength(before.length);
      const changed = before.flatMap((line, index) => (line === after[index] ? [] : [index]));
      expect(changed, target.file).toHaveLength(1);
      expect(before[changed[0]]).toBe(REPLACEMENT.original.trimEnd());
      expect(after[changed[0]]).toBe(REPLACEMENT.patched.trimEnd());
      expect(sha256(patchedOf(original))).toBe(target.patchedSha256);
    }
  });

  it("is installed: the repository has exactly one copy, the reviewed version, both targets patched", () => {
    const state = inspectPatch(REPO_ROOT);
    expect(state.problems).toEqual([]);
    expect(state).toMatchObject({ status: "patched", version: PACKAGE_VERSION, instances: [PACKAGE_PATH] });
    expect(state.files.map((file) => [file.file, file.state])).toEqual([
      ["dist/index.mjs", "patched"],
      ["dist/index.js", "patched"],
    ]);
  });
});

describe("scripts/patch-radix-dismissable-layer.mjs", () => {
  it("patches a pristine copy, then accepts it unchanged on every later run", () => {
    const { root, packageDir } = scratchRepository();
    const distBefore = readdirSync(path.join(packageDir, "dist")).sort();

    const first = runCli(root);
    expect(first).toMatchObject({ code: 0, stderr: "" });
    expect(first.stdout).toBe(
      `radix-dismissable-layer patch: applied to ${PACKAGE_NAME}@${PACKAGE_VERSION} (dist/index.mjs, dist/index.js)\n`,
    );
    expect(states(packageDir)).toEqual(["patched", "patched"]);
    // Replaced in place: still regular files, and no temporary file is left behind.
    for (const target of TARGETS) expect(lstatSync(path.join(packageDir, target.file)).isFile()).toBe(true);
    expect(readdirSync(path.join(packageDir, "dist")).sort()).toEqual(distBefore);

    const patched = snapshot(packageDir);
    const second = runCli(root);
    expect(second).toMatchObject({ code: 0, stderr: "" });
    expect(second.stdout).toContain("already applied to");
    expect(snapshot(packageDir)).toEqual(patched);

    const check = runCli(root, "--check");
    expect(check).toMatchObject({ code: 0, stderr: "" });
    expect(check.stdout).toContain("verified on");
    expect(snapshot(packageDir)).toEqual(patched);
  });

  it("--check reports a reviewed but unpatched copy with exit 2 and writes nothing", () => {
    const { root, packageDir } = scratchRepository();
    const before = snapshot(packageDir);
    const check = runCli(root, "--check");
    expect(check.code).toBe(2);
    expect(check.stdout).toBe("");
    expect(check.stderr).toContain("NOT APPLIED");
    expect(check.stderr).toContain("ignore-scripts");
    expect(snapshot(packageDir)).toEqual(before);
  });

  it("refuses an unreviewed version and writes nothing", () => {
    const { root, packageDir } = scratchRepository({ version: "1.1.11" });
    const before = snapshot(packageDir);
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("REFUSED");
    expect(result.stderr).toContain(`${PACKAGE_NAME}@1.1.11 is not ${PACKAGE_NAME}@${PACKAGE_VERSION}`);
    expect(snapshot(packageDir)).toEqual(before);
  });

  it("refuses unreviewed content in one file and leaves the other, reviewed file untouched", () => {
    const { root, packageDir } = scratchRepository();
    const cjs = path.join(packageDir, "dist/index.js");
    writeFileSync(cjs, readFileSync(cjs, "utf8").replace("onDismiss();", "onDismiss( );"));
    const before = snapshot(packageDir);
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PACKAGE_PATH}/dist/index.js has sha256 ${before[1].sha256}`);
    expect(result.stderr).toContain("neither the reviewed original");
    expect(snapshot(packageDir)).toEqual(before);
    expect(states(packageDir)).toEqual(["original", "other"]);
  });

  it("refuses a missing distribution file and writes nothing", () => {
    const { root, packageDir } = scratchRepository();
    unlinkSync(path.join(packageDir, "dist/index.js"));
    const before = snapshot(packageDir);
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PACKAGE_PATH}/dist/index.js is missing`);
    expect(snapshot(packageDir)).toEqual(before);
  });

  it("refuses a second installed copy, which it has not reviewed, and writes nothing", () => {
    const { root, packageDir } = scratchRepository();
    const nested = path.join(root, "node_modules", "@radix-ui", "react-dialog", "node_modules", "@radix-ui", "react-dismissable-layer");
    mkdirSync(nested, { recursive: true });
    writeFileSync(path.join(nested, "package.json"), JSON.stringify({ name: PACKAGE_NAME, version: "1.2.4" }));
    const before = snapshot(packageDir);
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("found 2:");
    expect(result.stderr).toContain(path.join("@radix-ui", "react-dialog", "node_modules", "@radix-ui", "react-dismissable-layer"));
    expect(snapshot(packageDir)).toEqual(before);
  });

  it("refuses when the package is not installed at all", () => {
    const { root } = scratchRepository();
    rmSync(path.join(root, "node_modules"), { recursive: true });
    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PACKAGE_NAME} is not installed`);
  });

  it("reports an interrupted application as not applied, then completes it", () => {
    const { root, packageDir } = scratchRepository({ states: { "dist/index.mjs": "patched" } });
    expect(runCli(root, "--check").code).toBe(2);
    const result = runCli(root);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("completed a partial application on");
    expect(states(packageDir)).toEqual(["patched", "patched"]);
  });

  it("rejects unknown arguments", () => {
    const { root, packageDir } = scratchRepository();
    const before = snapshot(packageDir);
    const result = runCli(root, "--force");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown arguments: --force");
    expect(snapshot(packageDir)).toEqual(before);
  });
});

describe("the patch script's filesystem boundary", () => {
  it("a link planted at the old fixed temporary name cannot redirect a write outside the package", () => {
    const { root, packageDir } = scratchRepository();
    const outside = scratchFolder("radix-dl-outside-");
    for (const target of TARGETS) {
      const sentinel = path.join(outside, `${path.basename(target.file)}.sentinel`);
      writeFileSync(sentinel, `an unrelated file, not ${target.file}\n`);
      symlinkSync(sentinel, path.join(packageDir, `${target.file}.paperlume-patch.tmp`));
    }
    const outsideBefore = tree(outside);
    const distBefore = tree(path.join(packageDir, "dist"));

    const result = runCli(root);
    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("applied to");
    expect(tree(outside)).toEqual(outsideBefore);
    const distAfter = tree(path.join(packageDir, "dist"));
    // Nothing added or left behind; both targets are patched regular files; the planted links are untouched.
    expect(Object.keys(distAfter)).toEqual(Object.keys(distBefore));
    for (const target of TARGETS) {
      const name = path.basename(target.file);
      expect(distAfter[name]).toMatchObject({ sha256: target.patchedSha256 });
      expect(distAfter[`${name}.paperlume-patch.tmp`]).toEqual(distBefore[`${name}.paperlume-patch.tmp`]);
    }
  });

  it.each([
    ["node_modules", "node_modules"],
    ["the package folder", PACKAGE_PATH],
    ["the package's dist folder", path.join(PACKAGE_PATH, "dist")],
  ])("refuses when %s is a link to a folder outside the repository, and writes nothing there", (_, relative) => {
    const { root } = scratchRepository();
    const outside = scratchFolder("radix-dl-outside-");
    const moved = path.join(outside, path.basename(relative));
    renameSync(path.join(root, relative), moved);
    symlinkSync(moved, path.join(root, relative));
    const before = { inside: tree(root), outside: tree(outside) };

    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("REFUSED");
    expect(result.stderr).toContain(`${relative} is a symbolic link`);
    expect({ inside: tree(root), outside: tree(outside) }).toEqual(before);
  });

  it("refuses when a distribution file is a link, and leaves the link, the file it points to and the other file as they were", () => {
    const { root, packageDir } = scratchRepository();
    const outside = scratchFolder("radix-dl-outside-");
    renameSync(path.join(packageDir, "dist/index.mjs"), path.join(outside, "index.mjs"));
    symlinkSync(path.join(outside, "index.mjs"), path.join(packageDir, "dist/index.mjs"));
    const before = { inside: tree(root), outside: tree(outside) };

    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${PACKAGE_PATH}/dist/index.mjs is a symbolic link`);
    expect({ inside: tree(root), outside: tree(outside) }).toEqual(before);
  });

  it("refuses a linked package folder instead of skipping it, since it could hide a second copy", () => {
    const { root } = scratchRepository();
    const outside = scratchFolder("radix-dl-outside-");
    const hidden = path.join(outside, "react-dialog", "node_modules", "@radix-ui", "react-dismissable-layer");
    mkdirSync(hidden, { recursive: true });
    writeFileSync(path.join(hidden, "package.json"), JSON.stringify({ name: PACKAGE_NAME, version: "1.2.4" }));
    const linked = path.join("node_modules", "@radix-ui", "react-dialog");
    symlinkSync(path.join(outside, "react-dialog"), path.join(root, linked));
    const before = { inside: tree(root), outside: tree(outside) };

    const result = runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${linked} is a symbolic link`);
    expect({ inside: tree(root), outside: tree(outside) }).toEqual(before);
    expect(inspectPatch(root)).toMatchObject({ status: "refused" }); // what the Vite guard reads
  });

  it.each([
    ["cannot be read (EACCES, injected)", "EACCES"],
    ["is a file, not a folder", null],
  ])("refuses when a nested node_modules %s, instead of treating it as absent", (_, injected) => {
    const { root } = scratchRepository();
    const nested = path.join("node_modules", "@radix-ui", "react-dialog", "node_modules");
    mkdirSync(path.join(root, path.dirname(nested)), { recursive: true });
    if (injected) {
      // A second copy, which the walk would miss if the failure counted as "no node_modules".
      const hidden = path.join(root, nested, "@radix-ui", "react-dismissable-layer");
      mkdirSync(hidden, { recursive: true });
      writeFileSync(path.join(hidden, "package.json"), JSON.stringify({ name: PACKAGE_NAME, version: "1.2.4" }));
    } else {
      writeFileSync(path.join(root, nested), "not a folder\n");
    }
    const before = tree(root);

    const result = injected
      ? runCliWithFault(root, { call: "readdirSync", target: path.join(realpathSync(root), nested), code: injected })
      : runCli(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(injected ? `cannot read ${nested} (EACCES)` : `${nested} is a file, not a folder`);
    expect(tree(root)).toEqual(before);
  });

  it("a failed write removes only its own temporary file and leaves a partial state that is reported, then completed", () => {
    const { root, packageDir } = scratchRepository();
    const dist = path.join(packageDir, "dist");
    // A file this run did not create, at the name the previous version always used.
    writeFileSync(path.join(dist, "index.js.paperlume-patch.tmp"), "not this run's file\n");
    const before = tree(dist);

    const result = runCliWithFault(root, {
      call: "renameSync",
      target: path.join(realpathSync(root), PACKAGE_PATH, "dist", "index.js"),
      code: "EXDEV",
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`writing ${PACKAGE_PATH}/dist/index.js failed (EXDEV)`);
    expect(result.stderr).toContain("installed state now: partial (dist/index.mjs patched, dist/index.js original)");
    const after = tree(dist);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(after["index.js.paperlume-patch.tmp"]).toEqual(before["index.js.paperlume-patch.tmp"]);
    expect(states(packageDir)).toEqual(["patched", "original"]);

    expect(runCli(root, "--check").code).toBe(2);
    const retry = runCli(root);
    expect(retry).toMatchObject({ code: 0, stderr: "" });
    expect(retry.stdout).toContain("completed a partial application on");
    expect(Object.keys(tree(dist))).toEqual(Object.keys(before));
  });
});
