import { readFileSync } from "node:fs";
import { E164PhoneSchema } from "@nightswatch/shared";

const photo = readFileSync(new URL("../../assets/raven.png", import.meta.url)).toString("base64");
export function ravenVCard(senderPhoneNumber: string) {
  E164PhoneSchema.parse(senderPhoneNumber);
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
