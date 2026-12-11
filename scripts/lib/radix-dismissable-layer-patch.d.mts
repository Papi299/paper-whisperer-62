/** Types for `radix-dismissable-layer-patch.mjs`, which `vite.config.ts` imports. */

export declare const PACKAGE_NAME: string;
export declare const PACKAGE_VERSION: string;
export declare const PACKAGE_PATH: string;
export declare const REPLACEMENT: Readonly<{ original: string; patched: string }>;
export declare const TARGETS: ReadonlyArray<
  Readonly<{ file: string; format: string; originalSha256: string; patchedSha256: string }>
>;

export interface PatchFileState {
  file: string;
  format: string;
  state: "original" | "patched" | "missing" | "unexpected";
  sha256: string | null;
}

export interface PatchInspection {
  status: "patched" | "original" | "partial" | "refused";
  problems: string[];
  version: string | null;
  instances: string[];
  files: PatchFileState[];
  key: string;
}

export interface PatchResult {
  status: "applied" | "completed-partial" | "already-patched" | "refused";
  problems: string[];
  files: PatchFileState[];
}

export declare function findInstances(root: string): string[];
export declare function inspectPatch(root: string): PatchInspection;
export declare function applyPatch(root: string): PatchResult;
