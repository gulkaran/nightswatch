#!/usr/bin/env node
import { createServer } from "node:net";
import { createInterface } from "node:readline";

const host = "127.0.0.1";
const email = "candidate@example.test";
const password = "abcdefghijklmnop";
const inbox = [
  [
    "jobs@greenhouse-mail.io",
    "Vercel Design Engineer assessment",
    "Please complete the coding assessment.",
  ],
  ["riley@example.test", "Your application", "Could we talk this Thursday?"],
  [
    "jobs@greenhouse-mail.io",
    "Vercel Design Engineer update",
    "We will not be moving forward with your application.",
  ],
  ["news@example.test", "Weekly digest", "Your reading list."],
];

function fetchMessage(uid, headersOnly) {
  const [from, subject, body] = inbox[uid - 1];
  const headers = `From: ${from}\r\nSubject: ${subject}\r\n\r\n`;
  const auth = `Authentication-Results: mx.google.com; dmarc=pass header.from=${from.split("@")[1]}\r\n`;
  const raw = headersOnly ? headers : auth + headers + body;
  const received = new Date(Date.now() - (inbox.length - uid) * 60000)
    .toUTCString()
    .slice(5)
    .replace(/^(\d+) (\w+) (\d+)/, "$1-$2-$3")
    .replace("GMT", "+0000");
  return `* ${uid} FETCH (UID ${uid} X-GM-MSGID 100${uid} X-GM-THRID 200${uid} INTERNALDATE "${received}" BODY[${headersOnly ? "HEADER" : ""}] {${Buffer.byteLength(raw)}}\r\n${raw})\r\n`;
}

const server = createServer((socket) => {
  socket.write("* OK local mailbox\r\n");
  createInterface({ input: socket }).on("line", (line) => {
    const tag = line.split(" ")[0];
    const command = line.slice(tag.length + 1);
    if (!command.startsWith("LOGIN")) console.error(command);
    if (command === "SELECT INBOX") {
      socket.write(`* ${inbox.length} EXISTS\r\n* OK [UIDVALIDITY 1] valid\r\n`);
    } else if (command.startsWith("UID SEARCH")) {
      const start = Number(command.match(/UID (\d+):/)?.[1] ?? 1);
      const uids = inbox.map((_, index) => index + 1).filter((uid) => uid >= start);
      socket.write(`* SEARCH ${uids.join(" ")}\r\n`);
    } else if (command.startsWith("UID FETCH")) {
      for (const uid of command.split(" ")[2].split(",")) {
        socket.write(fetchMessage(Number(uid), command.includes("HEADER.FIELDS")));
      }
    } else if (command !== `LOGIN "${email}" "${password}"` && command !== "LOGOUT") {
      socket.write(`${tag} NO unsupported command or wrong credentials\r\n`);
      return;
    }
    socket.write(`${tag} OK done\r\n`);
  });
});
server.listen(0, host, () => {
  console.log(
    JSON.stringify({ pid: process.pid, host, port: server.address().port, email, password }),
  );
});
