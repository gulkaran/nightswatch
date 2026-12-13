#!/usr/bin/env node

// Serves saved real Greenhouse, Lever, Ashby, and Workable application pages on loopback, with
// their stripped widget scripts played by packages/form-driver/test/saved-page.ts, so the Submit
// Runner can submit without reaching an employer. The submit button posts the form here and the
// page then shows the board's real confirmation marker. A board's variant switches that to a
// CAPTCHA challenge after the click (`captcha`) or to no recognizable confirmation
// (`no_confirmation`). Point a Nightswatch instance at it with the NIGHTSWATCH_SUBMIT_URL_MAP
// this script prints.

import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const FORM_DRIVER = path.join(REPO_ROOT, "packages/form-driver");
const FIXTURES = path.join(FORM_DRIVER, "test/fixtures");

/** Each board's saved page, the public URL prefix it stands in for, and its route shape. */
const BOARDS = {
  greenhouse: {
    origin: "https://job-boards.greenhouse.io/",
    page: "greenhouse-discord-8942144002",
    // /<board>/jobs/<id>, then /confirmation after the submit.
    form: /^\/[^/]+\/jobs\/\d+\/?$/,
    confirmation: /^\/[^/]+\/jobs\/\d+\/confirmation\/?$/,
  },
  lever: {
    origin: "https://jobs.lever.co/",
    page: "lever-palantir-6ed76ce8",
    form: /^\/[^/]+\/[0-9a-f-]+\/apply\/?$/,
    confirmation: /^\/[^/]+\/[0-9a-f-]+\/thanks\/?$/,
  },
  ashby: {
    origin: "https://jobs.ashbyhq.com/",
    page: "ashby-openai-240d459b",
    form: /^\/[^/]+\/[0-9a-f-]+\/application\/?$/,
    confirmation: null,
  },
  workable: {
    origin: "https://apply.workable.com/",
    page: "workable-huggingface-19A136F8E2",
    form: /^\/[^/]+\/j\/[0-9A-F]+\/apply\/?$/,
    confirmation: null,
  },
};
const VARIANTS = new Set(["confirm", "captcha", "no_confirmation"]);

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new Error(`Expected --flag value pairs, got ${argv.slice(i).join(" ")}`);
    }
    flags[key.slice(2)] = value;
  }
  return flags;
}

async function bundleSavedPage() {
  const require = createRequire(path.join(FORM_DRIVER, "package.json"));
  const { build } = require("esbuild");
  const result = await build({
    entryPoints: [path.join(FORM_DRIVER, "test/saved-page.ts")],
    bundle: true,
    format: "iife",
    globalName: "NightswatchSavedPage",
    platform: "browser",
    target: "es2022",
    write: false,
    legalComments: "none",
  });
  return result.outputFiles[0].text;
}

function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), "utf8");
}

/** The saved page with its scripts played, ready to serve or to hand the extension driver. */
// Synthetic conditional question from the Form Driver test, only on the opt-in saved page.
function revealSchool() {
  document.addEventListener(
    "click",
    (event) => {
      const option = event.target.closest('[role="option"]');
      if (
        !option?.id.startsWith("react-select-school--0-option-") ||
        option.textContent !== "Other"
      )
        return;
      const key = "question_70000001";
      if (document.getElementById(key)) return;
      const copy = document
        .querySelector("#question_39233360002")
        .closest(".field-wrapper")
        .cloneNode(true);
      const label = copy.querySelector("label");
      label.id = `${key}-label`;
      label.htmlFor = key;
      label.textContent = "If your school isn't listed, enter its name";
      const input = copy.querySelector("input");
      input.id = key;
      input.value = "";
      input.setAttribute("aria-label", label.textContent);
      document.querySelector("#school--0").closest(".education--container").after(copy);
    },
    true,
  );
}

function renderPage(board, variant, bundle, school = false) {
  const spec = BOARDS[board];
  const config = {
    board,
    variant,
    schema: JSON.parse(readFixture(`${spec.page}.schema.json`)),
    submitUrl: "/__fixture/submit",
  };
  const script = [
    "<script>",
    bundle.replaceAll("</script", "<\\/script"),
    `NightswatchSavedPage.playSavedPage(document, ${JSON.stringify(config).replaceAll("</", "<\\/")});`,
    school && board === "greenhouse" ? `(${revealSchool})();` : "",
    "</script>",
  ].join("\n");
  const html = readFixture(`${spec.page}.html`);
  const at = html.lastIndexOf("</body>");
  return at === -1 ? `${html}${script}` : `${html.slice(0, at)}${script}${html.slice(at)}`;
}

function confirmationPage(board) {
  if (board === "lever") {
    return readFixture("lever-palantir-6ed76ce8-thanks.html");
  }
  return "<!doctype html><title>Thank you for applying</title><h1>Thank you for applying.</h1><p>Your application has been received.</p>";
}

function send(res, status, type, body) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const evidence = flags["evidence-dir"] ? path.resolve(flags["evidence-dir"]) : null;
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
  }
  const bundle = await bundleSavedPage();
  const variants = Object.fromEntries(Object.keys(BOARDS).map((board) => [board, "confirm"]));
  const submissions = [];

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://fixture");
      if (url.pathname === "/__fixture/submit" && req.method === "POST") {
        const received = { at: new Date().toISOString(), ...JSON.parse(await readBody(req)) };
        submissions.push(received);
        if (evidence) {
          fs.appendFileSync(
            path.join(evidence, "submissions.jsonl"),
            `${JSON.stringify(received)}\n`,
          );
        }
        return send(res, 200, "application/json", JSON.stringify({ ok: true }));
      }
      if (url.pathname === "/__fixture/variant" && req.method === "POST") {
        const { board, variant } = JSON.parse(await readBody(req));
        if (!(board in BOARDS) || !VARIANTS.has(variant)) {
          return send(
            res,
            400,
            "application/json",
            JSON.stringify({ error: "Unknown board or variant" }),
          );
        }
        variants[board] = variant;
        return send(res, 200, "application/json", JSON.stringify({ variants }));
      }
      if (url.pathname === "/__fixture/submissions") {
        return send(res, 200, "application/json", JSON.stringify({ submissions, variants }));
      }
      const pageMatch = /^\/__fixture\/page\/(\w+)$/.exec(url.pathname);
      if (pageMatch && pageMatch[1] in BOARDS) {
        const variant = url.searchParams.get("variant") ?? variants[pageMatch[1]];
        return send(
          res,
          200,
          "text/html; charset=utf-8",
          renderPage(pageMatch[1], variant, bundle, url.searchParams.get("school") === "other"),
        );
      }
      const [, board, ...rest] = url.pathname.split("/");
      const spec = BOARDS[board];
      const inner = `/${rest.join("/")}`;
      if (spec && req.method === "GET") {
        if (spec.form.test(inner)) {
          return send(
            res,
            200,
            "text/html; charset=utf-8",
            renderPage(board, variants[board], bundle),
          );
        }
        if (spec.confirmation?.test(inner)) {
          return send(res, 200, "text/html; charset=utf-8", confirmationPage(board));
        }
      }
      return send(res, 404, "text/plain", "Not a fixture page");
    } catch (error) {
      return send(res, 500, "text/plain", String(error));
    }
  });

  const port = Number(flags.port ?? 0);
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = {
    pid: process.pid,
    baseUrl: base,
    urlMap: Object.fromEntries(
      Object.entries(BOARDS).map(([board, spec]) => [spec.origin, `${base}/${board}/`]),
    ),
  };
  if (flags.state) {
    fs.writeFileSync(flags.state, `${JSON.stringify(state, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(state)}\n`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
