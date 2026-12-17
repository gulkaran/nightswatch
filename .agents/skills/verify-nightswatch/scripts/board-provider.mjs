#!/usr/bin/env node
// Installed as codex only in the disposable server's PATH. Never persist prompts.
import fs from "node:fs";

const args = process.argv.slice(2).join(" ");
if (args === "--version" || args === "login status") {
  console.log(args === "--version" ? "1.0.0" : "Logged in using probe");
  process.exit(0);
}

const prompt = fs.readFileSync(0, "utf8");
const answers = [];
for (const block of prompt.split(/^- key /m).slice(1)) {
  if (!block.includes("  TO DRAFT.")) continue;
  const key = JSON.parse(block.match(/^("(?:[^"\\]|\\.)*"):/)[1]);
  // Exercise the inline text editor without inventing eligibility or consent.
  answers.push(
    block.includes('"kind":"text"')
      ? {
          key,
          answer: "value",
          kind: "text",
          text: "Local verification of TypeScript and web development experience.",
        }
      : { key, answer: "unresolved" },
  );
}
const reply = prompt.includes("## Application form")
  ? { answers }
  : { brief: "Local verification fixture." };
console.log(
  JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: JSON.stringify(reply) },
  }),
);
