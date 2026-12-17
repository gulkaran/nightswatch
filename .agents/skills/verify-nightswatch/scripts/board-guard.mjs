// Every external request is a read, a local upload receipt or a hard failure.
// Do not forward a POST through a redirect (307/308 preserve the body).
const uploadHost =
  /(?:^|\.)(?:s3[.-][\w.-]*amazonaws\.com|storage\.googleapis\.com|blob\.core\.windows\.net|cloudinary\.com)$/i;
const uploadPath =
  /\/(?:uploads?|attachments?|file[-_]?uploads?|upload[-_]?file|presigned[-_]?url)(?:\/|$)/i;
const write =
  /mutation|subscription|submit|create[\W_]*application|apply|(?:save|update|create)[\W_]*candidate/i;
const graphql = /\/(?:non-user-)?graphql(?:\/batch)?\/?$/i;
const parser = /\/parse_?resume\/?$/i;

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
  const path = decodeURIComponent(url.pathname);
  if (graphql.test(path) && write.test(decodeURIComponent(url.search))) return "abort";
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return "read";
  if (method !== "POST" && method !== "PUT") return "abort";
  if (/submit|create[-_]?application|\/(?:apply|applications?)\/?$/i.test(path)) return "abort";
  const headers = request.headers();
  const type = headers["content-type"] ?? "";
  if (graphql.test(path)) {
    if (
      method !== "POST" ||
      url.protocol !== "https:" ||
      url.port ||
      !/^application\/json(?:;|$)/i.test(type) ||
      Object.keys(headers).some((key) => /method-override|http-method|content-encoding/i.test(key))
    )
      return "abort";
    const raw = request.postData();
    if (!raw || raw.length > 65536) return "abort";
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return "abort";
    }
    const decoded = JSON.stringify(body);
    if (
      write.test(decoded) ||
      /"(?:file|attachment|resume|_method|action|email|phone|password)"\s*:|JVBERi0/i.test(decoded)
    )
      return "abort";
    const operations = Array.isArray(body) ? body : [body];
    return operations.length && operations.every(readOperation) ? "query" : "abort";
  }
  if (method === "POST" && parser.test(path)) return "sink";
  if (uploadHost.test(url.hostname) || uploadPath.test(path) || /^multipart\/form-data/i.test(type))
    return "sink";
  return "abort";
}

export async function guard(context, baseUrl, log, sink) {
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
        if (parser.test(decodeURIComponent(url.pathname)))
          return await route.fulfill({ status: 200, headers, json: {} });
        if (sink && uploadHost.test(url.hostname) && request.method() === "POST")
          return await route.continue({ url: sink.url });
        return await route.fulfill({
          status: 200,
          headers,
          json: { id: "local-only", success: true },
        });
      }
      if (decision === "query") {
        // Send the validated body once. A redirect must never replay a POST.
        const response = await route.fetch({
          postData: JSON.stringify(request.postDataJSON()),
          maxRedirects: 0,
          timeout: 10000,
        });
        event.status = response.status();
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
