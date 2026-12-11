/**
 * PaperLume's one dependency patch: `@radix-ui/react-dismissable-layer` 1.1.10.
 *
 * ## The defect
 *
 * DismissableLayer is the layer stack under every Radix Dialog, AlertDialog,
 * Sheet, Popover, DropdownMenu, Select and Tooltip in the app. On Escape, each
 * layer asks "am I the top layer?" with `index === context.layers.size - 1`,
 * where `index` was computed during that layer's last render. Every change to
 * the stack (a layer registering, or a lower layer leaving) makes those indices
 * stale until a re-render that Radix requests with `force({})` from a passive
 * effect. Under React 18 that re-render runs in a later Scheduler task. An
 * Escape that arrives in between is ignored by every layer (the overlay stays
 * open), or, when a layer below two others leaves, taken by the wrong layer.
 * Reported upstream as radix-ui/primitives#4253 (the ignore) and #4143 (in
 * 1.1.19, an Escape during registration closes the layer underneath instead).
 * None of the releases checked on 2026-12-11 (1.1.11, 1.1.20, 1.2.3 and 1.2.4,
 * npm's latest) decides at event time.
 *
 * ## The change
 *
 * One line in each distribution file (ESM `dist/index.mjs`, CommonJS
 * `dist/index.js`): decide "top layer" from the live layer set at event time.
 *
 *     - const isHighestLayer = index === context.layers.size - 1;
 *     + const isHighestLayer = node !== null && Array.from(context.layers).pop() === node; // …
 *
 * The replacement keeps the line count, so the package's source maps stay
 * aligned for every other line. Nothing else in the package changes: listener
 * registration and phase, `onEscapeKeyDown`, the `defaultPrevented` check,
 * `onDismiss`, pointer-down-outside, focus-outside and branch handling are as
 * shipped.
 *
 * ## Why exact hashes
 *
 * The patch is applied to bytes that were reviewed, never to whatever happens to
 * be installed. Each target file must be byte-identical to the reviewed 1.1.10
 * original (then it is patched) or to the reviewed patched file (then nothing is
 * written). Any other version, file layout, file content or number of installed
 * copies is refused before a single file is written, with a non-zero exit. The
 * installed bytes are therefore NOT the registry tarball's bytes; the lockfile
 * integrity still describes the tarball as downloaded.
 *
 * ## Who calls this
 *
 * - `scripts/patch-radix-dismissable-layer.mjs`, run by npm as `postinstall`.
 * - `vite.config.ts`, which refuses to serve or build unless the installed state
 *   is "patched", and keys Vite's dependency pre-bundle cache to the installed
 *   bytes.
 * - `scripts/lib/__tests__/radix-dismissable-layer-patch.test.mjs`.
 *
 * Retire the patch (delete this file, the CLI, the `postinstall` entry and the
 * Vite guard) only when an upstream release passes
 * `src/components/ui/__tests__/dismissableLayerEscape.test.tsx` and the overlay
 * E2E specs unpatched; see docs/dependency-security.md, "Patched dependency".
 *
 * Node built-ins only: no network access, no timestamps, no environment input.
 */

import { createHash } from "node:crypto";
import { chmodSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const PACKAGE_NAME = "@radix-ui/react-dismissable-layer";
export const PACKAGE_VERSION = "1.1.10";
/** Where the one reviewed copy lives, relative to the repository root. */
export const PACKAGE_PATH = path.join("node_modules", "@radix-ui", "react-dismissable-layer");

/** The exact line replaced in both distribution files (indentation and newline included). */
export const REPLACEMENT = Object.freeze({
  original: "      const isHighestLayer = index === context.layers.size - 1;\n",
  patched:
    "      const isHighestLayer = node !== null && Array.from(context.layers).pop() === node; // PaperLume patch: scripts/lib/radix-dismissable-layer-patch.mjs\n",
});

/** Both distribution entry points named by the package's `exports` map. */
export const TARGETS = Object.freeze([
  Object.freeze({
    file: "dist/index.mjs",
    format: "ESM (exports.import)",
    originalSha256: "d2d3dd4b6aa52fa4c72e8ba1eecc01f098e312faf3590ad4660d6a5909e1e92d",
    patchedSha256: "7a92d427ae5cb97db0a36ec31f73c31159071f1085990d8cfc0734d77a1c1635",
  }),
  Object.freeze({
    file: "dist/index.js",
    format: "CommonJS (exports.require)",
    originalSha256: "013b2b2519cd9d46a00a494a25e5d3bd7589708623a8fa563dd30e8bec7cf91d",
    patchedSha256: "a50cceac5ff249757f77353c058ee8985e5cade0be3cacb69f18e6000e1fe6e8",
  }),
]);

const TEMP_SUFFIX = ".paperlume-patch.tmp";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Every installed copy of the package, as repository-relative paths.
 *
 * Walks `node_modules` the way npm lays it out (scoped folders, nested
 * `node_modules`), skipping dot-folders such as `.bin` and Vite's `.vite`. A
 * second copy would be a revision this script never reviewed, left unpatched;
 * reporting it is what makes partial coverage visible.
 */
export function findInstances(root) {
  const found = [];
  const pending = [path.join(root, "node_modules")];
  while (pending.length > 0) {
    const nodeModules = pending.pop();
    let entries;
    try {
      entries = readdirSync(nodeModules, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const entryPath = path.join(nodeModules, entry.name);
      if (!entry.name.startsWith("@")) {
        pending.push(path.join(entryPath, "node_modules"));
        continue;
      }
      for (const scoped of readdirSync(entryPath, { withFileTypes: true })) {
        if (!scoped.isDirectory()) continue;
        const packageDir = path.join(entryPath, scoped.name);
        if (`${entry.name}/${scoped.name}` === PACKAGE_NAME) found.push(path.relative(root, packageDir));
        pending.push(path.join(packageDir, "node_modules"));
      }
    }
  }
  return found.sort();
}

function readTarget(packageDir, target) {
  let bytes = null;
  try {
    bytes = readFileSync(path.join(packageDir, target.file));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const digest = bytes === null ? null : sha256(bytes);
  let state = "unexpected";
  if (bytes === null) state = "missing";
  else if (digest === target.originalSha256) state = "original";
  else if (digest === target.patchedSha256) state = "patched";
  return { file: target.file, format: target.format, state, sha256: digest, bytes };
}

function readState(root) {
  const problems = [];
  const instances = findInstances(root);
  if (instances.length === 0) {
    problems.push(
      `${PACKAGE_NAME} is not installed under node_modules. If it is no longer a dependency, retire this patch ` +
        `(docs/dependency-security.md, "Patched dependency").`,
    );
  } else if (instances.length > 1 || instances[0] !== PACKAGE_PATH) {
    problems.push(
      `expected exactly one installed copy of ${PACKAGE_NAME}, at ${PACKAGE_PATH}; found ${instances.length}: ` +
        `${instances.join(", ")}. A copy this patch has not reviewed would stay unpatched.`,
    );
  }

  const packageDir = path.join(root, PACKAGE_PATH);
  let version = null;
  if (instances.includes(PACKAGE_PATH)) {
    try {
      const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"));
      version = typeof manifest.version === "string" ? manifest.version : null;
      if (manifest.name !== PACKAGE_NAME || version !== PACKAGE_VERSION) {
        problems.push(
          `installed ${String(manifest.name)}@${String(manifest.version)} is not ${PACKAGE_NAME}@${PACKAGE_VERSION}, ` +
            `the only version this patch was reviewed for. Re-qualify the Escape behaviour against the new version ` +
            `and update or retire the patch (docs/dependency-security.md, "Patched dependency").`,
        );
      }
    } catch (error) {
      problems.push(`cannot read ${PACKAGE_PATH}/package.json (${error.code ?? error.name}).`);
    }
  }

  const files = TARGETS.map((target) => readTarget(packageDir, target));
  if (problems.length === 0) {
    for (const file of files) {
      const target = TARGETS.find((candidate) => candidate.file === file.file);
      if (file.state === "missing") {
        problems.push(`${PACKAGE_PATH}/${file.file} is missing; the package layout is not the reviewed one.`);
      } else if (file.state === "unexpected") {
        problems.push(
          `${PACKAGE_PATH}/${file.file} has sha256 ${file.sha256}, which is neither the reviewed original ` +
            `(${target.originalSha256}) nor the reviewed patched file (${target.patchedSha256}). Reinstall the ` +
            `package (rm -rf node_modules && npm ci); if that does not help, its content changed and the patch must ` +
            `be re-qualified.`,
        );
      }
    }
  }

  const states = new Set(files.map((file) => file.state));
  let status = "partial";
  if (problems.length > 0) status = "refused";
  else if (states.size === 1 && states.has("patched")) status = "patched";
  else if (states.size === 1 && states.has("original")) status = "original";

  // A short digest of the installed bytes of every target, for cache keys.
  const key = sha256(files.map((file) => `${file.file}=${file.sha256 ?? "missing"}`).join("\n")).slice(0, 16);
  return { status, problems, version, instances, files, key, packageDir };
}

function publicFiles(files) {
  return files.map(({ file, format, state, sha256: digest }) => ({ file, format, state, sha256: digest }));
}

/**
 * Read-only: classify the installed package.
 *
 * `status` is "patched", "original" (patch not applied; e.g. install scripts
 * were disabled), "partial" (some targets patched, some original; an earlier
 * run stopped between files), or "refused" (anything unreviewed; see
 * `problems`). `key` is a digest of the installed target bytes.
 */
export function inspectPatch(root) {
  const { status, problems, version, instances, files, key } = readState(root);
  return { status, problems, version, instances, files: publicFiles(files), key };
}

function writeAtomically(file, bytes) {
  const temp = `${file}${TEMP_SUFFIX}`;
  const mode = statSync(file).mode & 0o777;
  try {
    writeFileSync(temp, bytes, { mode });
    chmodSync(temp, mode);
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

/**
 * Apply the patch, or confirm it is already applied.
 *
 * Every target is read and classified, and every replacement is computed and
 * checked against its reviewed patched hash, before the first write. Each file
 * is then replaced atomically (temporary file + rename), and the result is read
 * back and verified. A run that stopped between the two files leaves a
 * "partial" state of exact, reviewed bytes, which the next run completes.
 *
 * `status`: "applied", "completed-partial", "already-patched" or "refused".
 */
export function applyPatch(root) {
  const before = readState(root);
  if (before.status === "refused") {
    return { status: "refused", problems: before.problems, files: publicFiles(before.files) };
  }
  if (before.status === "patched") {
    return { status: "already-patched", problems: [], files: publicFiles(before.files) };
  }

  const planned = [];
  for (const file of before.files) {
    if (file.state === "patched") continue;
    const text = file.bytes.toString("utf8");
    const occurrences = text.split(REPLACEMENT.original).length - 1;
    const target = TARGETS.find((candidate) => candidate.file === file.file);
    const next = Buffer.from(text.split(REPLACEMENT.original).join(REPLACEMENT.patched), "utf8");
    if (occurrences !== 1 || sha256(next) !== target.patchedSha256) {
      return {
        status: "refused",
        problems: [`${PACKAGE_PATH}/${file.file}: the replacement does not produce the reviewed patched file.`],
        files: publicFiles(before.files),
      };
    }
    planned.push({ path: path.join(before.packageDir, file.file), next });
  }

  for (const { path: filePath, next } of planned) writeAtomically(filePath, next);

  const after = readState(root);
  if (after.status !== "patched") {
    return {
      status: "refused",
      problems: [
        `verification after writing failed (status "${after.status}").`,
        ...after.problems,
        ...after.files.map((file) => `${file.file}: ${file.state}`),
      ],
      files: publicFiles(after.files),
    };
  }
  return {
    status: before.status === "partial" ? "completed-partial" : "applied",
    problems: [],
    files: publicFiles(after.files),
  };
}
