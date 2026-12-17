import { readFileSync } from "node:fs";

// 192px copy of the Nightswatch crow, shipped with the server.
const photo = readFileSync(new URL("../../assets/raven.png", import.meta.url)).toString("base64");
export function ravenVCard(senderPhoneNumber: string) {
  if (!/^\+[1-9]\d{6,14}$/.test(senderPhoneNumber)) throw new Error("Invalid sender number");
  const image = `PHOTO;ENCODING=b;TYPE=PNG:${photo}`;
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "N:;Raven;;;",
    "FN:Raven",
    "ORG:Nightswatch",
    "NOTE:Your Nightswatch job-search assistant",
    `TEL;TYPE=CELL:${senderPhoneNumber}`,
    image.match(/.{1,74}/g)?.join("\r\n "),
    "END:VCARD",
    "",
  ].join("\r\n");
}
