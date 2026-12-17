#!/usr/bin/env node
// Install as the disposable probe's codex. Hold the real draft route until Chrome records phase one.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const args = process.argv.slice(2).join(" ");
if (args === "--version" || args === "login status") {
  console.log(args === "--version" ? "1.0.0" : "Logged in using probe");
  process.exit(0);
}

const prompt = fs.readFileSync(0, "utf8");
let reply;
if (prompt.includes("## Revision")) {
  reply = {
    text: "I built a TypeScript editor for distributed teams. At Atlas, I’d bring that experience to the tools engineers use every day.",
  };
} else if (prompt.includes("## Application form")) {
  const key = prompt.match(/- key "([^"]+)": "Why Atlas\?"/)?.[1];
  if (!key) throw new Error("Expected the Atlas question");
  const release = path.join(import.meta.dirname, "release");
  fs.writeFileSync(path.join(import.meta.dirname, "drafting"), key);
  const deadline = Date.now() + 30000;
  while (!fs.existsSync(release)) {
    if (Date.now() > deadline) throw new Error("Draft was never released");
    await delay(50);
  }
  reply = {
    answers: [
      {
        key,
        answer: "value",
        kind: "text",
        text: "I want to build TypeScript tools that help distributed teams work together.",
      },
    ],
  };
} else if (prompt.includes("Research Atlas")) {
  reply = { brief: "Atlas builds TypeScript tools for distributed teams." };
} else {
  throw new Error("Unexpected provider request");
}
console.log(
  JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: JSON.stringify(reply) },
  }),
);
