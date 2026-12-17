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
const VARIANTS = new Set(["confirm", "captcha", "no_confirmation", "security_code"]);
const DEFAULT_SECURITY_CODE = "ABCD1234";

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

function wireGreenhouseSecurityCode(expectedCode) {
  let codeStepShown = false;
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target?.closest?.('form#application-form button[type="submit"]');
      if (!button) return;
      const form = document.querySelector("form#application-form");
      if (!form) return;

      if (!codeStepShown) {
        codeStepShown = true;
        setTimeout(() => {
          const inputs = Array.from({ length: 8 }, (_, index) => {
            return `<input id="security-input-${index}" name="security_input_${index}" type="text" maxlength="1" autocomplete="one-time-code" style="width:36px;height:40px;text-align:center;margin-right:6px" />`;
          }).join("");
          form.innerHTML = [
            "<h2>Security code</h2>",
            "<p>Enter the 8-character security code we emailed you to finish submitting your application.</p>",
            `<div class="security-code-inputs" style="display:flex;margin:12px 0">${inputs}</div>`,
            '<p id="security-code-error" role="alert" style="color:#c00"></p>',
            '<button type="submit">Submit application</button>',
          ].join("");
        }, 20);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const entered = Array.from({ length: 8 }, (_, index) => {
        const el = document.getElementById(`security-input-${index}`);
        return el && "value" in el ? String(el.value) : "";
      })
        .join("")
        .trim();
      const matched = entered === expectedCode;
      void fetch("/__fixture/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board: "greenhouse",
          variant: "security_code",
          page: document.location.href,
          code: entered,
          matched,
        }),
      }).then(() => {
        if (matched) {
          const basePath = document.location.pathname.replace(/\/$/, "");
          document.location.assign(`${basePath}/confirmation`);
        } else {
          const errorEl = document.getElementById("security-code-error");
          if (errorEl) {
            errorEl.textContent = "Invalid security code. Please try again.";
          }
        }
      });
    },
    true,
  );
}

// These saved pages lost their upload handlers when their client scripts were stripped.
// Only announce a filename when the browser actually delivered a nonempty file.
function wireResume() {
  const input = document.querySelector(
    'input[type="file"]:is(#_systemfield_resume, [data-ui="resume"], [data-qa="input-resume"])',
  );
  if (!input) throw new Error("Missing resume picker in saved page");
  const name = input.parentElement.querySelector(".filename") ?? document.createElement("span");
  if (!name.isConnected) input.after(name);
  input.addEventListener("change", () => {
    const file = input.files[0];
    name.textContent = file?.size ? file.name : "";
  });
}

function renderPage(board, variant, bundle, school = false, expectedCode = DEFAULT_SECURITY_CODE) {
  const spec = BOARDS[board];
  const config = {
    board,
    variant: variant === "security_code" ? "no_confirmation" : variant,
    schema: JSON.parse(readFixture(`${spec.page}.schema.json`)),
    submitUrl: "/__fixture/submit",
  };
  const script = [
    "<script>",
    bundle.replaceAll("</script", "<\\/script"),
    variant === "security_code" && board === "greenhouse"
      ? `(${wireGreenhouseSecurityCode})(${JSON.stringify(expectedCode)});`
      : "",
    `NightswatchSavedPage.playSavedPage(document, ${JSON.stringify(config).replaceAll("</", "<\\/")});`,
    board === "greenhouse" ? "" : `(${wireResume})();`,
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
  const expectedCodes = Object.fromEntries(
    Object.keys(BOARDS).map((board) => [board, DEFAULT_SECURITY_CODE]),
  );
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
        const { board, variant, code } = JSON.parse(await readBody(req));
        if (!(board in BOARDS) || !VARIANTS.has(variant)) {
          return send(
            res,
            400,
            "application/json",
            JSON.stringify({ error: "Unknown board or variant" }),
          );
        }
        variants[board] = variant;
        if (typeof code === "string" && code.trim().length > 0) {
          expectedCodes[board] = code.trim();
        }
        return send(res, 200, "application/json", JSON.stringify({ variants, expectedCodes }));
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
          renderPage(
            pageMatch[1],
            variant,
            bundle,
            url.searchParams.get("school") === "other",
            expectedCodes[pageMatch[1]],
          ),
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
            renderPage(board, variants[board], bundle, false, expectedCodes[board]),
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
