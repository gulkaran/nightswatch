#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bundlePath = resolve(here, "../../../packages/form-driver/dist/form-driver.iife.js");
const outPath = resolve(here, "../src/lib/form-driver-bundle.generated.ts");

const code = readFileSync(bundlePath, "utf8");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(
  outPath,
  `// Generated from packages/form-driver/dist/form-driver.iife.js by scripts/sync-form-driver.mjs\nexport const FORM_DRIVER_BUNDLE: string = ${JSON.stringify(code)};\n`,
  "utf8",
);
