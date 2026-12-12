import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

import { inspectPatch } from "./scripts/lib/radix-dismissable-layer-patch.mjs";

/**
 * Serve and build only with PaperLume's patched `@radix-ui/react-dismissable-layer`
 * (Escape decides the top overlay from the live layer stack; see
 * `scripts/lib/radix-dismissable-layer-patch.mjs`).
 *
 * npm applies the patch as `postinstall`. This guard covers the two ways around
 * that. With install scripts disabled the package stays the original, so dev and
 * build stop here instead of serving the Escape defect. And Vite keys its
 * dependency pre-bundle cache on npm's lockfile and this config, not on what is
 * installed, so a cache built before the patch was applied keeps serving the
 * original code. The plugin name carries a digest of the installed bytes, which
 * puts them into that cache key.
 */
function radixDismissableLayerPatch(): Plugin {
  const state = inspectPatch(__dirname);
  return {
    name: `paperlume:radix-dismissable-layer-patch:${state.key}`,
    configResolved() {
      if (state.status !== "patched") {
        throw new Error(
          [
            `@radix-ui/react-dismissable-layer is not in PaperLume's patched state (${state.status}).`,
            ...state.problems,
            "Apply it with: node scripts/patch-radix-dismissable-layer.mjs",
          ].join("\n"),
        );
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), radixDismissableLayerPatch()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
