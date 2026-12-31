# Interview Prep

Interview Prep provides two tracks, **DSA** (`/prep/dsa`) and **System Design** (`/prep/system-design`), with nested TipTap Markdown notes, curated LeetCode/NeetCode problem import, FTS5 search, pattern and company filtering, and Excalidraw architecture diagrams persisted in SQLite.

## Sub-features

- `prep-tracks` loads each track's root page and child pages from `GET /api/prep/tracks/<dsa|system_design>` with optional `q`, `status`, `difficulty`, `pattern`, `company`, and `list` filters.
- `prep-pages` creates, updates, and deletes pages through `POST /api/prep/pages`, `GET /api/prep/pages/<id>`, `PATCH /api/prep/pages/<id>`, and `DELETE /api/prep/pages/<id>`, emitting `prep.updated`.
- `prep-diagrams` attaches, updates, and removes Excalidraw scenes on a page through `/api/prep/pages/<id>/diagrams` and `/api/prep/diagrams/<diagramId>`.
- `prep-catalog` serves the curated problem catalog from `GET /api/prep/catalog` and imports LeetCode problems through `POST /api/prep/import/leetcode`.

## How to get to it (user POV)

- Click **DSA** or **System Design** under **Interview Prep** in the sidebar, or open `/prep/dsa` and `/prep/system-design`.
- Click **New Page** on either track (or **Import Problem** on DSA) to create a note and open `/prep/<pageId>`.

## Driving it with control-nightswatch

Preconditions:

- Build and launch an isolated `manual-review` instance. Run `doctor` and set `BASE_URL` as described in [the skill](../SKILL.md).

- **Inspect track roots and catalog.** Run `curl -fsS "$BASE_URL/api/prep/tracks/dsa"` and `curl -fsS "$BASE_URL/api/prep/tracks/system_design"`. Expect HTTP `200` with `root.page.id` equal to `prep-root-dsa` and `prep-root-system-design`. Run `curl -fsS "$BASE_URL/api/prep/catalog"` and confirm curated problems load without external network calls.
- **Create, update, search, and delete a page with SSE.** Capture `prep.updated` while creating a page under `prep-root-system-design`, patch its title and status, verify FTS5 search via `GET /api/prep/tracks/system_design?q=<term>`, add and update a diagram via `POST /api/prep/pages/<id>/diagrams` and `PATCH /api/prep/diagrams/<diagramId>`, then delete the page (`DELETE /api/prep/pages/<id>`) and confirm `GET /api/prep/pages/<id>` returns HTTP `404`.

```bash
C=.agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs
node "$C" sse-probe --run-dir "$RUN_DIR" --trigger-cmd \
  'curl -fsS -X POST --json "{\"parentId\":\"prep-root-system-design\",\"title\":\"Rate Limiter\",\"withStarterTemplate\":true}" "$NIGHTSWATCH_BASE_URL/api/prep/pages"' \
  >"$EVIDENCE_DIR/prep-create.json"
```

- **Verify web UI.** Open `$BASE_URL/prep/dsa` and `$BASE_URL/prep/system-design` in Chrome, confirm headings **DSA** and **System Design**, **New Page**, and **Import Problem** (DSA only), click **New Page**, confirm navigation to `/prep/<pageId>`, and confirm persistence after reload.

## Gotchas

- `POST /api/prep/import/leetcode` fetches live LeetCode GraphQL metadata unless the slug is already in the local catalog or mocked; use `POST /api/prep/pages` or `GET /api/prep/catalog` for offline deterministic verification.
- Root pages (`prep-root-dsa`, `prep-root-system-design`) cannot be deleted (`DELETE` returns HTTP `400`).
