import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { type WhichResolver, resolveBinaryOnPath } from "../providers/registry.js";

const execFileAsync = promisify(execFile);

export const TECTONIC_VERSION = "0.17.0";
const DEFAULT_COMPILE_TIMEOUT_MS = 120_000;

export class TectonicUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TectonicUnavailableError";
  }
}

/**
 * Tectonic's XeTeX backend emits Unicode mappings itself. These two pdfTeX
 * directives in classic resume templates only apply when that primitive exists.
 */
export function tectonicSource(source: string): string {
  return source.replace(
    /^\\(?:input\{glyphtounicode\}|pdfgentounicode=1)$/gm,
    "\\ifdefined\\pdfgentounicode\n$&\n\\fi",
  );
}

export interface TectonicDownloadSpec {
  version: string;
  target: string;
  archiveName: string;
  url: string;
}

export function getTectonicDownloadSpec(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  version: string = TECTONIC_VERSION,
): TectonicDownloadSpec {
  let target: string | null = null;
  if (platform === "darwin" && arch === "arm64") {
    target = "aarch64-apple-darwin";
  } else if (platform === "darwin" && arch === "x64") {
    target = "x86_64-apple-darwin";
  } else if (platform === "linux" && arch === "x64") {
    target = "x86_64-unknown-linux-gnu";
  } else if (platform === "linux" && arch === "arm64") {
    target = "aarch64-unknown-linux-musl";
  }

  if (!target) {
    throw new TectonicUnavailableError(
      `Unsupported platform/arch for automatic Tectonic download: ${platform}/${arch}. Install tectonic manually or set NIGHTSWATCH_TECTONIC_BIN.`,
    );
  }

  const archiveName = `tectonic-${version}-${target}.tar.gz`;
  const url = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${encodeURIComponent(version)}/${archiveName}`;
  return { version, target, archiveName, url };
}

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) {
      return false;
    }
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface ResolveTectonicBinaryOptions {
  dataDir: string;
  env?: Record<string, string | undefined>;
  autoInstall?: boolean;
  whichImpl?: WhichResolver;
  fetchImpl?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
  version?: string;
}

export async function resolveTectonicBinary(
  options: ResolveTectonicBinaryOptions,
): Promise<string> {
  const env = options.env ?? process.env;
  const whichImpl = options.whichImpl ?? resolveBinaryOnPath;
  const autoInstall = options.autoInstall ?? true;

  // 1. Explicit environment override
  const envOverride = env.NIGHTSWATCH_TECTONIC_BIN?.trim();
  if (envOverride) {
    const resolvedOverride = path.resolve(envOverride);
    if (await isExecutableFile(resolvedOverride)) {
      return resolvedOverride;
    }
    throw new TectonicUnavailableError(
      `NIGHTSWATCH_TECTONIC_BIN points to "${resolvedOverride}", which does not exist or is not executable.`,
    );
  }

  // 2. System PATH
  const onPath = await whichImpl("tectonic");
  if (onPath && onPath.trim().length > 0) {
    return onPath.trim();
  }

  // 3. Managed binary inside <dataDir>/bin/tectonic
  const binDir = path.join(path.resolve(options.dataDir), "bin");
  const managedPath = path.join(binDir, "tectonic");
  if (await isExecutableFile(managedPath)) {
    return managedPath;
  }

  if (!autoInstall) {
    throw new TectonicUnavailableError(
      `Tectonic binary not found on PATH or at "${managedPath}", and auto-install is disabled.`,
    );
  }

  // 4. Auto-download official Tectonic release tarball
  const spec = getTectonicDownloadSpec(options.platform, options.arch, options.version);
  const fetchImpl = options.fetchImpl ?? fetch;

  await mkdir(binDir, { recursive: true });
  const tempDir = await mkdtemp(path.join(binDir, ".tectonic-download-"));
  try {
    const response = await fetchImpl(spec.url);
    if (!response.ok) {
      throw new TectonicUnavailableError(
        `Failed to download Tectonic from ${spec.url}: HTTP ${response.status} ${response.statusText}`,
      );
    }

    const archivePath = path.join(tempDir, spec.archiveName);
    const buffer = Buffer.from(await response.arrayBuffer());
    await writeFile(archivePath, buffer);

    await execFileAsync("tar", ["-xzf", archivePath, "-C", tempDir, "tectonic"], {
      timeout: 60_000,
    });

    const extractedPath = path.join(tempDir, "tectonic");
    await chmod(extractedPath, 0o755);
    await rename(extractedPath, managedPath);
    return managedPath;
  } catch (error) {
    if (error instanceof TectonicUnavailableError) {
      throw error;
    }
    throw new TectonicUnavailableError(
      `Failed to download or extract Tectonic (${spec.url}): ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export interface CompileLatexWithTectonicInput {
  texPath: string;
  outDir: string;
  cacheDir?: string;
  tectonicBin: string;
  timeoutMs?: number;
}

export interface CompileLatexResult {
  ok: boolean;
  pdfPath: string | null;
  log: string;
  stdout: string;
  stderr: string;
  durationMs: number;
  errors: string[];
}

export function extractLatexCompileErrors(log: string, stderr: string): string[] {
  const errors: string[] = [];

  for (const match of log.matchAll(/^!\s+([^\n]+)/gm)) {
    const message = match[1]?.trim();
    if (message) {
      errors.push(`LaTeX error: ${message}`);
    }
  }

  for (const match of stderr.matchAll(/^error:\s+([^\n]+)/gim)) {
    const message = match[1]?.trim();
    if (message) {
      errors.push(message);
    }
  }

  return [...new Set(errors)];
}

export async function compileLatexWithTectonic(
  input: CompileLatexWithTectonicInput,
): Promise<CompileLatexResult> {
  const startMs = performance.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS;
  const resolvedTexPath = path.resolve(input.texPath);
  const resolvedOutDir = path.resolve(input.outDir);
  const texDir = path.dirname(resolvedTexPath);
  const texBaseName = path.basename(resolvedTexPath);
  const texStem = texBaseName.replace(/\.tex$/i, "");

  await mkdir(resolvedOutDir, { recursive: true });

  const originalSource = await readFile(resolvedTexPath, "utf8");
  const patchedSource = tectonicSource(originalSource);

  let compileInputPath = resolvedTexPath;
  let stagingDir: string | null = null;
  if (patchedSource !== originalSource) {
    stagingDir = await mkdtemp(path.join(resolvedOutDir, ".tectonic-src-"));
    compileInputPath = path.join(stagingDir, texBaseName);
    await writeFile(compileInputPath, patchedSource, "utf8");
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  if (input.cacheDir) {
    const resolvedCache = path.resolve(input.cacheDir);
    await mkdir(resolvedCache, { recursive: true });
    env.XDG_CACHE_HOME = resolvedCache;
    env.TECTONIC_CACHE_DIR = resolvedCache;
  }
  if (stagingDir) {
    const existingInputs = env.TEXINPUTS ? `${path.delimiter}${env.TEXINPUTS}` : path.delimiter;
    env.TEXINPUTS = `${texDir}${existingInputs}`;
  }

  let stdout = "";
  let stderr = "";
  let exitOk = false;
  let execErrorMessage: string | null = null;

  try {
    const result = await execFileAsync(
      input.tectonicBin,
      ["--keep-logs", "--outdir", resolvedOutDir, compileInputPath],
      {
        cwd: texDir,
        env,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    stdout = result.stdout ?? "";
    stderr = result.stderr ?? "";
    exitOk = true;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string | null;
    };
    stdout = typeof err.stdout === "string" ? err.stdout : "";
    stderr = typeof err.stderr === "string" ? err.stderr : "";
    if (err.killed || err.signal === "SIGTERM") {
      execErrorMessage = `Tectonic compilation timed out after ${timeoutMs}ms.`;
    } else {
      execErrorMessage = err.message || "Tectonic compilation failed.";
    }
  } finally {
    if (stagingDir) {
      await rm(stagingDir, { recursive: true, force: true });
    }
  }

  const expectedPdfPath = path.join(resolvedOutDir, `${texStem}.pdf`);
  const expectedLogPath = path.join(resolvedOutDir, `${texStem}.log`);

  let log = "";
  try {
    log = await readFile(expectedLogPath, "utf8");
  } catch {
    log = "";
  }

  const errors = extractLatexCompileErrors(log, stderr);
  if (!exitOk && errors.length === 0) {
    errors.push(execErrorMessage ?? "Tectonic exited with a non-zero status.");
  }

  let pdfExists = false;
  try {
    const pdfStat = await stat(expectedPdfPath);
    pdfExists = pdfStat.isFile() && pdfStat.size > 0;
  } catch {
    pdfExists = false;
  }

  if (exitOk && !pdfExists) {
    errors.push(`Tectonic succeeded but did not produce ${expectedPdfPath}.`);
  }

  const ok = exitOk && pdfExists && errors.length === 0;
  const durationMs = Math.max(0, Math.round(performance.now() - startMs));

  return {
    ok,
    pdfPath: ok ? expectedPdfPath : null,
    log,
    stdout,
    stderr,
    durationMs,
    errors,
  };
}
