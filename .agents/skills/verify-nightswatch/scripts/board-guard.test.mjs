import assert from "node:assert/strict";
import test from "node:test";
import { guard, policy } from "./board-guard.mjs";

const base = "http://127.0.0.1:3123";
const board = "https://jobs.gem.com";
function request(path, body, method = "POST", type = "application/json") {
  return {
    url: () => new URL(path, board).href,
    method: () => method,
    headers: () => ({ "content-type": type }),
    postData: () => JSON.stringify(body),
    postDataJSON: () => body,
  };
}
const query = { query: "fragment Job on Posting { title } query JobBoard { jobs { ...Job } }" };
test("only the exact local origin bypasses write checks", () => {
  assert.equal(policy(request(`${base}/pair`), base), "local");
  assert.equal(policy(request(`${base}0/pair`), base), "abort");
  for (const method of ["GET", "HEAD", "OPTIONS"])
    assert.equal(policy(request("/posting", null, method), base), "read");
});
test("allow explicit reads and reject the entire batch if one operation might write", () => {
  const batch = "/api/public/graphql/batch";
  assert.equal(policy(request(batch, [query, { query: "query Theme { color }" }]), base), "query");
  for (const operation of [
    { query: "mutation { send }" },
    { query: "query X { submitApplication }" },
    { query: "query X { createApplication }" },
    { query: "query X { apply }" },
    { operationName: "Posting" },
    { ...query, variables: { resume: "bytes" } },
    null,
  ])
    assert.equal(policy(request(batch, [query, operation]), base), "abort");
  assert.equal(policy(request("/graphql", { ...query, operationName: "Mutation" }), base), "abort");
  assert.equal(policy(request("/locations/autocomplete", { input: "Toronto" }), base), "abort");
  assert.equal(policy(request("/search", { email: "person@example.com" }), base), "abort");
  assert.equal(policy(request("https://example.com/search", { input: "Toronto" }), base), "abort");
});
test("uploads end locally, other writes abort, approved query redirects never replay", async () => {
  let intercept;
  await guard(
    {
      route: (_, handler) => {
        intercept = handler;
      },
      routeWebSocket: () => {},
      addInitScript: () => {},
    },
    base,
    [],
  );
  const fetched = [];
  const run = (req) =>
    intercept({
      request: () => req,
      continue: () => "continued",
      abort: async () => "blocked",
      fulfill: (response) => response,
      fetch: (options) => {
        fetched.push([req.url(), options.maxRedirects]);
        return { status: () => 307 };
      },
    });
  for (const method of ["POST", "PUT", "PATCH", "DELETE"])
    assert.equal(await run(request("/applications", {}, method)), "blocked");
  assert.equal(await run(request("/submit", {}, "POST", "multipart/form-data")), "blocked");
  assert.equal(
    await run(
      request(
        "/graphql",
        { query: "mutation { submitApplication }" },
        "POST",
        "multipart/form-data",
      ),
    ),
    "blocked",
  );
  for (const host of [
    "bucket.s3.amazonaws.com",
    "storage.googleapis.com",
    "bucket.blob.core.windows.net",
    "api.cloudinary.com",
  ])
    assert.equal((await run(request(`https://${host}/file`, {}, "PUT"))).status, 200);
  assert.equal((await run(request("/attachments", {}))).status, 200);
  assert.equal(
    (await run(request("/file", {}, "POST", "multipart/form-data; boundary=xyz"))).status,
    200,
  );
  for (const path of ["/parse_resume", "/parseResume"]) {
    const result = await run(request(path, {}, "POST", "multipart/form-data"));
    assert.equal(result.status, 200);
    assert.deepEqual(result.json, {});
  }
  assert.equal(
    await run(request("/typeahead", {}, "POST", "application/x-www-form-urlencoded")),
    "blocked",
  );
  assert.equal(
    await run(request("/api/non-user-graphql", { query: "mutation Upload { createFile }" })),
    "blocked",
  );
  assert.equal(
    await run(request("/graphql?query=mutation%20%7Bsubmit%7D", null, "GET")),
    "blocked",
  );
  assert.equal(await run(request("/graphql", query)), "blocked");
  assert.deepEqual(fetched, [[`${board}/graphql`, 0]]);
});
