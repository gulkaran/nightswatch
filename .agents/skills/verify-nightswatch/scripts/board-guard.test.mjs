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
  assert.equal(policy(request("/locations/autocomplete", { input: "Toronto" }), base), "query");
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
      fulfill: (response) => response.status,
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
    assert.equal(await run(request(`https://${host}/file`, {}, "PUT")), 200);
  assert.equal(await run(request("/attachments", {})), 200);
  assert.equal(await run(request("/file", {}, "POST", "multipart/form-data; boundary=xyz")), 200);
  assert.equal(await run(request("/graphql", query)), "blocked");
  assert.deepEqual(fetched, [[`${board}/graphql`, 0]]);
});

test("only Meta's city lookup accepts form-encoded search traffic", () => {
  const endpoint = "https://www.metacareers.com/ajax/typeahead/global_cities.php";
  const lookup = (url, raw) =>
    policy(
      {
        ...request(url, null, "POST", "application/x-www-form-urlencoded"),
        postData: () => raw,
      },
      base,
    );
  assert.equal(
    lookup(
      `${endpoint}?use_localized_city_name=1`,
      "value=San+Francisco&filter%5B0%5D=city&__crn=CreateApplication",
    ),
    "city",
  );
  for (const body of [
    "value=SF&email=test",
    "value=SF&_method=PUT",
    "value=SF&value=second",
    "value=person%40example.org",
  ])
    assert.equal(lookup(endpoint, body), "abort");
  assert.equal(lookup(endpoint.replace("www.metacareers.com", "example.org"), "value=SF"), "abort");
  assert.equal(lookup(`${endpoint}?action=send`, "value=SF"), "abort");
});

test("upload handles, file assignments and parser calls never reach a board", async () => {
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
  const graphql = "https://jobs.ashbyhq.com/api/non-user-graphql";
  const operation = (operationName, variables) =>
    request(graphql, {
      operationName,
      variables,
      query: `mutation ${operationName}($path:String!) { upload }`,
    });
  const sent = [];
  const run = (req) =>
    intercept({
      request: () => req,
      abort: async () => "blocked",
      fulfill: (result) => result,
      fetch: () => {
        sent.push(req.url());
        return {
          status: () => 200,
          json: async () => ({
            data: {
              jobPosting: {
                applicationForm: { sections: [{ fieldEntries: [{ field: { path: "resume" } }] }] },
              },
            },
          }),
        };
      },
    });
  await run(
    request(graphql, { query: "query ApiJobPosting { title }", operationName: "ApiJobPosting" }),
  );
  const response = await run(operation("ApiCreateFileUploadHandle", { filename: "Resume.pdf" }));
  const { handle, url } = response.json.data.fileUploadHandle;
  for (const method of ["POST", "PUT"])
    assert.equal((await run(request(url, {}, method, "application/pdf"))).status, 200);
  const receipt = await run(
    operation("ApiSetFormValueToFile", { path: "resume", fileHandle: handle }),
  );
  assert.equal(
    receipt.json.data.setFormValueToFile.sections[0].fieldEntries[0].fieldValue.filename,
    "Resume.pdf",
  );
  assert.equal(await run(operation("ApiSubmitApplication", {})), "blocked");
  for (const path of ["/parse_resume", "/parseResume"])
    assert.deepEqual((await run(request(path, {}, "POST", "multipart/form-data"))).json, {});
  assert.deepEqual(sent, [graphql]);
});
