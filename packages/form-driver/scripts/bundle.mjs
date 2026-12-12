// Builds the single-file browser bundle the extension and the Submit Runner inject into a page.
import { build } from "esbuild";

await build({
  entryPoints: [new URL("../src/bundle.ts", import.meta.url).pathname],
  outfile: new URL("../dist/form-driver.iife.js", import.meta.url).pathname,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  legalComments: "none",
});
