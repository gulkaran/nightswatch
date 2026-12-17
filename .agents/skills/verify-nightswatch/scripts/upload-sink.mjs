import { execFileSync } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

/**
 * An HTTPS server on loopback that answers like S3's form upload. The browser really sends the
 * file, so the page's upload progress reaches 100%, and the bytes stay on this machine.
 */
export async function serveUploadSink(dir) {
  const key = path.join(dir, "sink.key");
  const cert = path.join(dir, "sink.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  const received = [];
  const server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (request, response) => {
      const cors = {
        "access-control-allow-origin": request.headers.origin ?? "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "POST, OPTIONS",
      };
      if (request.method === "OPTIONS") {
        response.writeHead(204, cors);
        response.end();
        return;
      }
      let bytes = 0;
      request.on("data", (chunk) => {
        bytes += chunk.length;
      });
      request.on("end", () => {
        received.push({ method: request.method, bytes, at: new Date().toISOString() });
        response.writeHead(201, { ...cors, "content-type": "application/xml" });
        response.end(
          [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<PostResponse><Location>sink</Location><Bucket>sink</Bucket>",
            '<Key>sink</Key><ETag>"sink"</ETag></PostResponse>',
          ].join(""),
        );
      });
    },
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const keyDer = new X509Certificate(fs.readFileSync(cert)).publicKey.export({
    type: "spki",
    format: "der",
  });
  const fingerprint = createHash("sha256").update(keyDer).digest("base64");
  return { server, received, fingerprint, url: `https://127.0.0.1:${server.address().port}/` };
}
