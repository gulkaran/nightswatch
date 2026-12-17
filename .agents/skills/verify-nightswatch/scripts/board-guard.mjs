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
    !/^application\/json(?:;|$)/i.test(type) ||
    Object.keys(headers).some((key) => /method-override|http-method|content-encoding/i.test(key))
  )
    return "abort";
  const raw = request.postData();
  if (!raw || raw.length > 65536 || write.test(raw)) return "abort";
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

export async function guard(context, baseUrl, log) {
  await context.routeWebSocket(/.*/, (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    try {
      const decision = policy(request, baseUrl);
      if (decision === "local" || decision === "read") return await route.continue();
      log.push({ method: request.method(), host: new URL(request.url()).hostname, decision });
      if (decision === "sink") {
        return await route.fulfill({
          status: 200,
          headers: {
            "access-control-allow-origin": request.headers().origin ?? "*",
            "access-control-allow-credentials": "true",
            etag: '"local-only"',
          },
          json: { id: "local-only", success: true },
        });
      }
      if (decision === "query") {
        // Send exactly the JSON that passed validation, even in the presence of duplicate keys.
        const response = await route.fetch({
          postData: JSON.stringify(request.postDataJSON()),
          maxRedirects: 0,
          timeout: 10000,
        });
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
