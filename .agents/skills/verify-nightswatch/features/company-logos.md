# Company logos

The server resolves every company avatar through `GET /api/logos/<domain>`. It tries logo.dev when a key is saved, then Hunter, then the site's favicon, and caches the result in `company_logos` and an in-memory LRU cache. The logo.dev key is write-only. You set it in **Automation > Connections > Company logos**, and both `GET /api/settings` and `GET /api/mission-control` report the non-secret `logoVersion` (`GET /api/settings` also reports `connectionSecrets.logo_dev` as a boolean).

## Sub-features

- `logos-resolve` serves a logo from the first provider that returns a raster image, with `Cache-Control: private, max-age=2592000`, or HTTP `404` with `Cache-Control: private, max-age=300` on a remembered miss (`no-store` when unreachable or when `?v=` is stale).
- `logos-validate` returns HTTP `400` for IP literals, `localhost`, ports, encoded paths, uppercase names, and LAN TLDs such as `.local`.
- `logos-cache` stores found logos for 30 days and misses for 7 days, and stores nothing when no provider could be reached.
- `logos-secret` saves or clears the key with `PUT /api/connections/secrets/logo_dev` and empties `company_logos`. No response contains the key.
- `logos-settings` shows **Using logo.dev** or **Using Hunter (free)** and offers **Save** and **Clear**.

## How to get to it (user POV)

- Open `/` and look at the Mission Control avatars. Each company image loads from `/api/logos/<domain>`.
- Open **Automation > Connections** from the sidebar, and use the **Company logos** section. The key field is labeled `logo.dev publishable key`.
- Call `GET /api/logos/<domain>` and `PUT /api/connections/secrets/logo_dev` against a running instance.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Start a logging CONNECT proxy so the evidence shows which hosts the server fetched. The proxy must answer `502` when it cannot reach a host. If it closes the socket instead, Node's proxy agent retries the CONNECT without end.
- Launch an isolated `active-autopilot` instance through the proxy with `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:<proxy-port> NO_PROXY=127.0.0.1,localhost control-nightswatch.mjs launch --scenario active-autopilot --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `schemaVersion >= 14`.
- The host can reach `logos.hunter.io` and `img.logo.dev`.

- **Serve a Hunter logo.** With no key saved, run `curl -sS -D - -o stripe.bin "$BASE_URL/api/logos/stripe.com"`. The response is HTTP `200` `image/avif`, and its SHA-256 matches `curl -sS https://logos.hunter.io/stripe.com`. The proxy log shows `CONNECT logos.hunter.io:443`.
- **Reject unsafe domains.** `localhost`, `127.0.0.1`, `stripe.com%3A8080`, `STRIPE.COM`, and `printer.local` each return HTTP `400`, and the proxy log shows no new CONNECT.
- **Save a fake key.** Run `curl -sS -X PUT -H 'Content-Type: application/json' -d '{"value":"pk_fake_verify"}' "$BASE_URL/api/connections/secrets/logo_dev"`. The response is `{"connectionSecrets":{"logo_dev":true}}`. `GET /api/settings` reports the same boolean, and `grep pk_fake_verify` finds nothing in either body. `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "select count(*) from company_logos"` prints `0`.
- **Fall through a rejected key.** Request `stripe.com` again. The proxy log shows `CONNECT img.logo.dev:443`, which answers a fake key with HTTP `401` JSON. The served bytes still match Hunter's, and the `company_logos` row has `provider = hunter` with a new `fetched_at`.
- **Fall through to the favicon.** Request `brutalist.report`. Hunter has no logo for it, so the server serves `https://brutalist.report/favicon.ico` as `image/vnd.microsoft.icon` and stores `provider = favicon`.
- **Remember a miss.** Request `definitely-not-a-real-company-xyz123.com` twice. Both return HTTP `404` with `Cache-Control: private, max-age=300` (and `no-store` if `?v=` does not match the current `logoVersion`). The second request adds no CONNECT, and the row has null `provider`, `content_type`, and `bytes`.
- **Drive the Settings section.** Open **Automation > Connections > Company logos**, click **Clear**, and confirm **Using Hunter (free)**. Type a key into `logo.dev publishable key`, press Enter, and confirm **Using logo.dev** with an empty field.

## Gotchas

- Hunter has a logo for most real sites, including small ones. Use `brutalist.report` for a favicon-only domain. It has no Hunter logo and serves its favicon over HTTPS.
- `neverssl.com` serves no usable HTTPS to Node `fetch`, so its favicon request times out after 5 seconds and the domain is stored as a miss.
- Some sites serve `favicon.ico` as `application/octet-stream`, for example `sqlite.org`. The server refuses that type.
- Browsers can reuse an image for 30 days. Keep the same page open and compare the provider image URL before and after saving or replacing the key. Its `v` parameter must change without a reload. Clearing the key restores `v=hunter`. Check the provider in `company_logos` because a rejected key can fall back to Hunter.
