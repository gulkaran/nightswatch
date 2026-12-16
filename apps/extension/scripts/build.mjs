// Bundles the extension into dist/, the folder Chrome loads unpacked: one file per entry point,
// plus the manifest, pages, and styles copied as they are.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });

const common = {
  bundle: true,
  platform: "browser",
  target: "chrome125",
  legalComments: "none",
  minify: true,
  sourcemap: "linked",
  logLevel: "warning",
};

// The service worker loads as a module; a content script must be a classic script.
await build({
  ...common,
  entryPoints: { background: path.join(root, "src/background.ts") },
  format: "esm",
  outdir: dist,
});
await build({
  ...common,
  entryPoints: {
    launcher: path.join(root, "src/launcher.ts"),
    content: path.join(root, "src/content.ts"),

    options: path.join(root, "src/options.ts"),
  },
  format: "iife",
  outdir: dist,
});
fs.cpSync(path.join(root, "static"), dist, { recursive: true });
fs.copyFileSync(
  path.join(root, "../web/public/nightswatch-crow.png"),
  path.join(dist, "nightswatch-crow.png"),
);

await build({
  ...common,
  entryPoints: { sidepanel: path.join(root, "src/sidepanel.ts") },
  format: "esm",
  outdir: dist,
});
fs.copyFileSync(
  fileURLToPath(import.meta.resolve("pdfjs-dist/build/pdf.worker.min.mjs")),
  path.join(dist, "pdf.worker.mjs"),
);
