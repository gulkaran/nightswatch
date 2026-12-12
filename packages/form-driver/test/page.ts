import { readFileSync } from "node:fs";
import type { FieldAnswer, FillReport, FormField } from "@nightswatch/shared";
import { JSDOM } from "jsdom";

/** Real application pages saved from public postings, with the URL each was loaded from. */
export const FIXTURES = {
  greenhouse: {
    file: "greenhouse-discord-8942144002",
    url: "https://job-boards.greenhouse.io/discord/jobs/8942144002",
  },
  lever: {
    file: "lever-palantir-6ed76ce8",
    url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
  },
  ashby: {
    file: "ashby-openai-240d459b",
    url: "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b/application",
  },
  workable: {
    file: "workable-huggingface-19A136F8E2",
    url: "https://apply.workable.com/huggingface/j/19A136F8E2/apply/",
  },
} as const;
export type FixtureName = keyof typeof FIXTURES;

function fixturePath(name: string): URL {
  return new URL(`./fixtures/${name}`, import.meta.url);
}

/** A fresh window holding a saved page, at the URL it was saved from. */
export function loadPage(name: FixtureName): JSDOM {
  const fixture = FIXTURES[name];
  return new JSDOM(readFileSync(fixturePath(`${fixture.file}.html`), "utf8"), {
    url: fixture.url,
  });
}

export function loadHtml(file: string, url: string): JSDOM {
  return new JSDOM(readFileSync(fixturePath(file), "utf8"), { url });
}

/** The schema step 3's `capture_form` stores for the same posting, from its public API. */
export function storedSchema(name: FixtureName): FormField[] {
  return JSON.parse(readFileSync(fixturePath(`${FIXTURES[name].file}.schema.json`), "utf8"));
}

export function ready(value: NonNullable<FieldAnswer["value"]> | null): FieldAnswer {
  return { status: "ready", value, origin: "profile" };
}

export function fieldByKey(fields: readonly FormField[], key: string): FormField {
  const field = fields.find((entry) => entry.key === key);
  if (!field) {
    throw new Error(`No field ${key} among ${fields.map((entry) => entry.key).join(", ")}`);
  }
  return field;
}

export function reported(report: FillReport | null, key: string): FillReport["fields"][number] {
  const entry = report?.fields.find((field) => field.field.key === key);
  if (!entry) {
    throw new Error(`No report for ${key}`);
  }
  return entry;
}

/** Short waits so widget settling runs quickly against in-page timers. */
export const FAST = { pollMs: 5, quietMs: 40, timeoutMs: 1500 } as const;
