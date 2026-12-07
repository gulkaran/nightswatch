import { execFile } from "node:child_process";
import fs from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  TECTONIC_VERSION,
  TectonicUnavailableError,
  compileLatexWithTectonic,
  getTectonicDownloadSpec,
  resolveTectonicBinary,
  tectonicSource,
} from "./tectonic.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("tectonicSource", () => {
  it("guards pdfTeX unicode directives with \\ifdefined\\pdfgentounicode", () => {
    const source = [
      "\\documentclass[11pt]{article}",
      "\\input{glyphtounicode}",
      "\\pdfgentounicode=1",
      "\\begin{document}Hello\\end{document}",
    ].join("\n");

    const patched = tectonicSource(source);
    expect(patched).toContain("\\ifdefined\\pdfgentounicode\n\\input{glyphtounicode}\n\\fi");
    expect(patched).toContain("\\ifdefined\\pdfgentounicode\n\\pdfgentounicode=1\n\\fi");
    expect(patched).toContain("\\begin{document}Hello\\end{document}");
  });
});

describe("getTectonicDownloadSpec", () => {
  it("maps macOS and Linux targets to official release tarballs", () => {
    expect(getTectonicDownloadSpec("darwin", "arm64").url).toBe(
      `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-aarch64-apple-darwin.tar.gz`,
    );
    expect(getTectonicDownloadSpec("darwin", "x64").target).toBe("x86_64-apple-darwin");
    expect(getTectonicDownloadSpec("linux", "x64").target).toBe("x86_64-unknown-linux-gnu");
    expect(getTectonicDownloadSpec("linux", "arm64").target).toBe("aarch64-unknown-linux-musl");
    expect(() => getTectonicDownloadSpec("win32", "x64")).toThrow(TectonicUnavailableError);
  });
});

describe("resolveTectonicBinary", () => {
  it("resolves NIGHTSWATCH_TECTONIC_BIN first, then PATH, then <dataDir>/bin/tectonic", async () => {
    const dir = await makeTempDir("nw-tectonic-res-");
    const overrideBin = path.join(dir, "custom-tectonic");
    await writeFile(overrideBin, "#!/bin/sh\necho override\n", "utf8");
    await chmod(overrideBin, 0o755);

    const fromEnv = await resolveTectonicBinary({
      dataDir: dir,
      env: { NIGHTSWATCH_TECTONIC_BIN: overrideBin },
      whichImpl: () => "/usr/local/bin/tectonic",
      autoInstall: false,
    });
    expect(fromEnv).toBe(overrideBin);

    const fromPath = await resolveTectonicBinary({
      dataDir: dir,
      env: {},
      whichImpl: () => "/usr/local/bin/tectonic",
      autoInstall: false,
    });
    expect(fromPath).toBe("/usr/local/bin/tectonic");

    const managedBin = path.join(dir, "bin", "tectonic");
    fs.mkdirSync(path.dirname(managedBin), { recursive: true });
    await writeFile(managedBin, "#!/bin/sh\necho managed\n", "utf8");
    await chmod(managedBin, 0o755);

    const fromManaged = await resolveTectonicBinary({
      dataDir: dir,
      env: {},
      whichImpl: () => null,
      autoInstall: false,
    });
    expect(fromManaged).toBe(managedBin);
  });

  it("auto-downloads and extracts official tarball into <dataDir>/bin/tectonic", async () => {
    const dataDir = await makeTempDir("nw-tectonic-dl-");
    const archiveStaging = await makeTempDir("nw-tectonic-tar-");
    const fakeBin = path.join(archiveStaging, "tectonic");
    await writeFile(fakeBin, "#!/bin/sh\necho 'tectonic 0.17.0'\n", "utf8");
    await chmod(fakeBin, 0o755);

    const tarballPath = path.join(archiveStaging, "tectonic.tar.gz");
    await execFileAsync("tar", ["-czf", tarballPath, "-C", archiveStaging, "tectonic"]);
    const tarballBytes = await readFile(tarballPath);

    let requestedUrl = "";
    const fakeFetch: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return new Response(new Uint8Array(tarballBytes), { status: 200 });
    };

    const resolved = await resolveTectonicBinary({
      dataDir,
      env: {},
      whichImpl: () => null,
      fetchImpl: fakeFetch,
      autoInstall: true,
      platform: "darwin",
      arch: "arm64",
    });

    expect(requestedUrl).toContain("tectonic-0.17.0-aarch64-apple-darwin.tar.gz");
    expect(resolved).toBe(path.join(dataDir, "bin", "tectonic"));
    expect(fs.existsSync(resolved)).toBe(true);
  });
});

describe("compileLatexWithTectonic", () => {
  it("stages tectonicSource without mutating resume.tex and returns pdfPath + log", async () => {
    const dir = await makeTempDir("nw-tectonic-compile-");
    const texPath = path.join(dir, "resume.tex");
    const originalTex =
      "\\input{glyphtounicode}\n\\pdfgentounicode=1\n\\begin{document}Hi\\end{document}\n";
    await writeFile(texPath, originalTex, "utf8");

    const fakeTectonic = path.join(dir, "fake-tectonic.sh");
    await writeFile(
      fakeTectonic,
      [
        "#!/bin/sh",
        'OUT=""',
        'INPUT=""',
        "while [ $# -gt 0 ]; do",
        '  case "$1" in',
        '    --outdir) OUT="$2"; shift 2 ;;',
        "    --keep-logs) shift ;;",
        '    *) INPUT="$1"; shift ;;',
        "  esac",
        "done",
        "grep -qF '\\ifdefined\\pdfgentounicode' \"$INPUT\" || { echo 'error: missing guard' >&2; exit 1; }",
        'printf "%%PDF-1.4\\n" > "$OUT/resume.pdf"',
        'printf "Log output ok\\n" > "$OUT/resume.log"',
      ].join("\n"),
      "utf8",
    );
    await chmod(fakeTectonic, 0o755);

    const result = await compileLatexWithTectonic({
      texPath,
      outDir: dir,
      tectonicBin: fakeTectonic,
    });

    expect(result.ok).toBe(true);
    expect(result.pdfPath).toBe(path.join(dir, "resume.pdf"));
    expect(result.log).toContain("Log output ok");
    expect(result.errors).toEqual([]);
    // Original resume.tex must remain untouched.
    expect(await readFile(texPath, "utf8")).toBe(originalTex);
  });

  it("extracts LaTeX errors when compilation fails", async () => {
    const dir = await makeTempDir("nw-tectonic-fail-");
    const texPath = path.join(dir, "resume.tex");
    await writeFile(texPath, "\\begin{document}\\badcmd\\end{document}", "utf8");

    const fakeTectonic = path.join(dir, "fail-tectonic.sh");
    await writeFile(
      fakeTectonic,
      [
        "#!/bin/sh",
        'OUT=""',
        "while [ $# -gt 0 ]; do",
        '  case "$1" in',
        '    --outdir) OUT="$2"; shift 2 ;;',
        "    *) shift ;;",
        "  esac",
        "done",
        'printf "! Undefined control sequence.\\n" > "$OUT/resume.log"',
        'echo "error: halted on potentially-recoverable error as specified" >&2',
        "exit 1",
      ].join("\n"),
      "utf8",
    );
    await chmod(fakeTectonic, 0o755);

    const result = await compileLatexWithTectonic({
      texPath,
      outDir: dir,
      tectonicBin: fakeTectonic,
    });

    expect(result.ok).toBe(false);
    expect(result.pdfPath).toBeNull();
    expect(result.errors).toContain("LaTeX error: Undefined control sequence.");
  });
});
