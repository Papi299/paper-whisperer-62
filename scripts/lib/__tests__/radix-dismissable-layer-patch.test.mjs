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
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/**
 * A throwaway repository root: the real CLI and library, and one copy of the
 * package with each target in the requested state ("original" or "patched").
 */
function scratchRepository({ version = PACKAGE_VERSION, states = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "radix-dl-patch-"));
  scratchRoots.push(root);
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

    const first = runCli(root);
    expect(first).toMatchObject({ code: 0, stderr: "" });
    expect(first.stdout).toBe(
      `radix-dismissable-layer patch: applied to ${PACKAGE_NAME}@${PACKAGE_VERSION} (dist/index.mjs, dist/index.js)\n`,
    );
    expect(states(packageDir)).toEqual(["patched", "patched"]);
    expect(TARGETS.some((target) => existsSync(path.join(packageDir, `${target.file}.paperlume-patch.tmp`)))).toBe(false);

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
