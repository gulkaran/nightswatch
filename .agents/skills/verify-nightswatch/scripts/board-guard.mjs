// Every external request is a read, a local upload receipt or a hard failure.
// Do not forward a POST through a redirect (307/308 preserve the body).
const uploadHost =
  /(?:^|\.)(?:s3[.-][\w.-]*amazonaws\.com|storage\.googleapis\.com|blob\.core\.windows\.net|cloudinary\.com)$/i;
const uploadPath =
  /\/(?:uploads?|attachments?|file[-_]?uploads?|upload[-_]?file|presigned[-_]?url)(?:\/|$)/i;
const write =
  /mutation|subscription|submit|create[\W_]*application|apply|(?:save|update|create)[\W_]*candidate/i;
// Restrict POST reads to board APIs and known location services. A URL suffix alone
// is insufficient evidence that a third-party endpoint implements search.
const queryHost =
  /(?:^|\.)(?:greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|rippling\.com|gem\.com|smartrecruiters\.com|myworkdayjobs\.com|oraclecloud\.com|icims\.com|jobvite\.com|applytojob\.com|amazon\.jobs|careers\.google\.com|jobs\.apple\.com|careers\.ibm\.com|uber\.com|metacareers\.com|places\.googleapis\.com)$/i;
const search = /\/(?:autocomplete|typeahead|search|suggestions|places:autocomplete)\/?$/i;

const ashbyUpload = "https://jobs.ashbyhq.com/__verification/upload";
const greenhouseUpload = /^grnhse-[a-z0-9-]+\.s3\.amazonaws\.com$/;

function cityQuery(url, raw) {
  if (
    url.origin !== "https://www.metacareers.com" ||
    url.pathname !== "/ajax/typeahead/global_cities.php"
  )
    return false;
  if (
    ![...url.searchParams.keys()].every((key) =>
      ["use_localized_city_name", "is_location_manager"].includes(key),
    )
  )
    return false;
  const params = new URLSearchParams(raw);
  return (
    params.getAll("value").length === 1 &&
    !write.test(params.get("value")) &&
    /^[\p{L}\p{M} .,'’-]{1,200}$/u.test(params.get("value")) &&
    [...params.keys()].every((key) =>
      /^(?:value|existing_ids|filter\[0\]|viewer|page_categories\[0\]|context|__(?:user|a|req|hs|ccg|rev|s|hsi|dyn|csr|hsdp|hblp|sjsp|comet_req|spin_[rbt]|jssesw|crn)|dpr|lsd|jazoest)$/.test(
        key,
      ),
    )
  );
}

function readOperation(operation) {
  const query = operation?.query;
  return (
    typeof query === "string" &&
    (/^\s*(?:query\b|\{)/.test(query) ||
      (/^\s*fragment\b/.test(query) && /\bquery\s+\w+/.test(query))) &&
    query.includes("{") &&
    Object.keys(operation).every((key) => ["operationName", "query", "variables"].includes(key))
  );
}

export function policy(request, baseUrl) {
  const url = new URL(request.url());
  if (url.origin === baseUrl || url.protocol === "chrome-extension:") return "local";
  const method = request.method();
  if (url.href === ashbyUpload)
    return ["POST", "PUT", "OPTIONS"].includes(method) ? "sink" : "abort";
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return "read";
  if (method !== "POST" && method !== "PUT") return "abort";
  const headers = request.headers();
  const type = headers["content-type"] ?? "";
  // A multipart GraphQL submit is still a mutation, even if it carries a file.
  if (
    /submit|create[-_]?application|\/(?:apply|applications?)\/?$/i.test(url.pathname) ||
    (/graphql/i.test(url.pathname) && /^multipart\/form-data/i.test(type))
  )
    return "abort";
  if (method === "POST" && /\/parse_?resume\/?$/i.test(url.pathname)) return "sink";
  if (
    method === "POST" &&
    url.origin === "https://jobs.ashbyhq.com" &&
    url.pathname === "/api/non-user-graphql" &&
    /^application\/json(?:;|$)/i.test(type)
  ) {
    const operation = request.postDataJSON();
    if (
      ["ApiCreateFileUploadHandle", "ApiSetFormValueToFile"].includes(operation?.operationName) &&
      operation.query?.trim().startsWith(`mutation ${operation.operationName}(`)
    )
      return "sink";
  }
  if (
    uploadHost.test(url.hostname) ||
    uploadPath.test(url.pathname) ||
    /^multipart\/form-data/i.test(type)
  )
    return "sink";
  if (
    method !== "POST" ||
    url.protocol !== "https:" ||
    url.port ||
    !queryHost.test(url.hostname) ||
    Object.keys(headers).some((key) => /method-override|http-method|content-encoding/i.test(key))
  )
    return "abort";
  const raw = request.postData();
  if (!raw || raw.length > 65536) return "abort";
  if (/^application\/x-www-form-urlencoded(?:;|$)/i.test(type))
    return cityQuery(url, raw) ? "city" : "abort";
  if (!/^application\/json(?:;|$)/i.test(type) || write.test(raw)) return "abort";
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return "abort";
  }
  // Check both the raw and decoded payload. Every operation in a batch must be a read.
  if (
    !body ||
    typeof body !== "object" ||
    write.test(decodeURIComponent(url.pathname + url.search)) ||
    write.test(JSON.stringify(body)) ||
    /"(?:file|attachment|resume|_method|action|email|phone|password)"\s*:|JVBERi0/i.test(
      JSON.stringify(body),
    )
  )
    return "abort";
  if (/\/(?:non-user-)?graphql(?:\/batch)?\/?$/i.test(url.pathname)) {
    const operations = Array.isArray(body) ? body : [body];
    return operations.length && operations.every(readOperation) ? "query" : "abort";
  }
  if (
    search.test(url.pathname) &&
    !url.search &&
    Object.keys(body).length &&
    Object.keys(body).every(
      (key) =>
        /^(?:q|query|input|term|searchText|country|locale|limit|offset|language)$/i.test(key) &&
        ["number", "string"].includes(typeof body[key]) &&
        String(body[key]).length <= 200,
    )
  )
    return "query";
  return "abort";
}

export async function guard(context, baseUrl, log, sink) {
  let ashbyForm;
  let filename;
  await context.routeWebSocket(/.*/, (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    try {
      const decision = policy(request, baseUrl);
      if (decision === "local" || decision === "read") return await route.continue();
      const event = { method: request.method(), host: new URL(request.url()).hostname, decision };
      log.push(event);
      if (decision === "sink") {
        const url = new URL(request.url());
        const headers = {
          "access-control-allow-origin": request.headers().origin ?? "*",
          "access-control-allow-credentials": "true",
          "access-control-allow-methods": "POST, PUT, OPTIONS",
          "access-control-allow-headers":
            request.headers()["access-control-request-headers"] ?? "*",
          etag: '"local-only"',
        };
        if (sink && greenhouseUpload.test(url.hostname) && request.method() === "POST")
          return await route.continue({ url: sink.url });
        if (url.href === ashbyUpload)
          return await route.fulfill({
            status: request.method() === "OPTIONS" ? 204 : 200,
            headers,
            body: "",
          });
        if (url.hostname === "jobs.ashbyhq.com" && url.pathname === "/api/non-user-graphql") {
          const { operationName, variables } = request.postDataJSON();
          if (operationName === "ApiCreateFileUploadHandle") {
            filename = variables.filename;
            return await route.fulfill({
              status: 200,
              headers,
              json: {
                data: {
                  fileUploadHandle: {
                    handle: "local-only",
                    url: ashbyUpload,
                    fields: {},
                    __typename: "FileUploadHandle",
                  },
                },
              },
            });
          }
          const entry = ashbyForm?.sections
            .flatMap((section) => section.fieldEntries)
            .find((item) => item.field.path === variables.path);
          if (!entry || !filename || variables.fileHandle !== "local-only")
            return await route.abort();
          entry.fieldValue = { id: "local-only", filename, __typename: "File" };
          return await route.fulfill({
            status: 200,
            headers,
            json: { data: { setFormValueToFile: ashbyForm } },
          });
        }
        if (url.hostname === "jobs.jobvite.com" && url.pathname === "/careers/resource/resume") {
          const fileName = request
            .postDataBuffer()
            ?.toString("latin1")
            .match(/filename="([^"]+)"/)?.[1];
          if (fileName)
            return await route.fulfill({
              status: 200,
              headers,
              json: { msgInfo: 200, resourceInfo: { fileName, id: "local-only" } },
            });
        }
        const json = /\/parse_?resume\/?$/i.test(url.pathname)
          ? {}
          : { id: "local-only", success: true };
        return await route.fulfill({ status: 200, headers, json });
      }
      if (decision === "query" || decision === "city") {
        // Send the validated body once. A redirect must never replay a POST.
        const response = await route.fetch({
          postData:
            decision === "city" ? request.postData() : JSON.stringify(request.postDataJSON()),
          maxRedirects: 0,
          timeout: 10000,
        });
        event.status = response.status();
        if (
          new URL(request.url()).hostname === "jobs.ashbyhq.com" &&
          request.postDataJSON().operationName === "ApiJobPosting" &&
          response.status() === 200
        ) {
          ashbyForm = (await response.json()).data?.jobPosting?.applicationForm;
        }
        if (response.status() < 300 || response.status() >= 400)
          return await route.fulfill({ response });
      }
    } catch {
      // A malformed request or failed read must never fall through to the network.
    }
    return route.abort("blockedbyclient").catch(() => {});
  });
  await context.addInitScript(() => {
    if (location.protocol === "chrome-extension:") return;
    const cancel = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      console.debug("Nightswatch verifier cancelled submit");
    };
    window.addEventListener("submit", cancel, true);
    // Native form.submit() bypasses submit events.
    HTMLFormElement.prototype.submit = () => console.debug("Nightswatch verifier cancelled submit");
    window.addEventListener(
      "click",
      (event) => {
        const el = event
          .composedPath()
          .find((node) =>
            node.matches?.("button,input[type=submit],input[type=image],a,[role=button]"),
          );
        if (!el) return;
        const label = [el.innerText, el.value, el.getAttribute("aria-label")].join(" ");
        if (
          !window.__boardFilling &&
          location.hostname === "jobs.apple.com" &&
          el.matches("a[href]") &&
          !el.closest("form") &&
          /^submit resume$/i.test(el.innerText.trim())
        )
          return;
        if (
          (el.type === "submit" && (el.form || el.hasAttribute("type"))) ||
          el.type === "image" ||
          /\bsubmit\b|send application|finish application|complete application/i.test(label) ||
          ((el.closest("form") || window.__boardFilling) && /\bapply\b/i.test(label))
        )
          cancel(event);
      },
      true,
    );
  });
}
