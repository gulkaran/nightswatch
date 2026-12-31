# Nightswatch UI specification

This specification defines the visual system, navigation model, and interaction rules for `apps/web`.

## Visual system

Keep the interface compact, readable, and consistent across browser and Electron windows.

- Use **SF Pro** (`-apple-system`, `BlinkMacSystemFont`, `"SF Pro Text"`, `"SF Pro Display"`, sans-serif) throughout the application. Do not use Geist.
- Support light mode, dark mode, and custom themes through Tailwind CSS v4 tokens mapped in `@theme inline` inside `apps/web/src/styles/globals.css`.
- Maintain crisp density across sidebars, lists, metadata bars, and Q&A tables so high-signal rows scan cleanly without excessive whitespace.
- Build interactive controls on `shadcn/ui` components in `apps/web/src/components/ui`.

## Component and styling rules

### Primitives

Controls come from `apps/web/src/components/ui`, and those exports own their look. Pick a `variant` or `size`; do not restyle a primitive with `className`. If none fits and the look is a generic concept, add a variant to the primitive; a look that belongs to one feature stays in that feature's own component, not in `components/ui`. Layout classes (width, flex, margin, position) belong on the parent.

Do not style a raw `<button>`, `<input>`, `<select>`, or `<textarea>` to look like a control a primitive provides. Raw elements are right when the element is not that control: semantic rows, tabs, resize handles, swatches, editor surfaces, or anything whose behavior or geometry differs by design.

### Styles

Style with Tailwind classes in the component that renders the element.

- Global CSS in `apps/web/src/styles/globals.css` (or any other stylesheet) is only for what classes on the owning component cannot express: theme tokens, animations, generated Markdown or imperative DOM, custom elements, and browser or Electron integration.
- No `style={{ ... }}` or inline `<style>` for static values a class covers. Values computed at runtime are fine.
- Theme-only rules use `@variant dark` and `@variant light`, not `.dark` selectors.

### Composition

Prefer slot-based compound components over duplicating markup and classes across call sites.

- Export small composable slots that own their classes, accept `className`, spread the rest of their props, and merge classes with `cn`. Keep variants and density as props on the root component. A slot that needs an interactive control renders a primitive such as `Button`.
- Keep container components focused on behavior (ordering, expand/collapse, dismiss transitions) while delegating visual slots to the shared component.
- Compose or extend an existing component instead of copying its markup and classes. When a call site repeats a treatment another one already uses, promote it into a variant or slot on the shared component.

## Application shell and collapsible sidebar

The application shell pairs a collapsible left sidebar with a single main canvas.

- Collapse or expand the sidebar without losing navigation context.
- In the signed Mac app, show download progress at the right end of the sidebar dock. When ready, **Update** restarts the app. The collapsed dock uses icons with accessible labels. Keep the dock unchanged in browsers and when no update is pending.
- The sidebar has no search or filter.
- **Needs your action** sits directly under **Mission Control** on every page of the expanded sidebar. It is a collapsible group styled like **Candidate**, with the waiting count in the warning tone. It lists the first three waiting applications by company logo and job title, with the logo of the provider that last worked on each, and a link to the rest in Mission Control. The collapsed sidebar hides it and shows the count on **Mission Control** instead.
- **Plan headroom** sits at the bottom of the expanded sidebar with no card or background. It shows one line per enabled provider: its logo, a bar for the tightest plan window, and the share left. Below 20% the bar and share turn to the warning tone. Hovering shows the window and its reset time.
- At the top, list **Mission Control** (`/`), **Submitted** (`/submitted`), and **Gmail** (`/gmail`). **Submitted** shows its count in a muted tone.
- Below them, render the **Interview Prep**, **Candidate**, **Agents**, and **Automation** groups. Each group header has an icon and a chevron, starts open, and collapses on click. Its pages hang off a guide line, and each opens its own page:

| Group | Page | Route |
| --- | --- | --- |
| Interview Prep | DSA | `/prep/dsa` |
| Interview Prep | System Design | `/prep/system-design` |
| Candidate | Profile | `/candidate/profile` |
| Candidate | Job Discovery | `/candidate/discovery` |
| Agents | Providers | `/agents/providers` |
| Agents | Usage | `/agents/usage` |
| Automation | Schedules & Night Mode | `/automation/schedules` |
| Automation | Connections | `/automation/connections` |

- Settings pages show only the page name as their heading and save as you edit. On sidebar pages, including **Usage**, each group sits in its own outlined card with no fill. **Providers** is wider than the other settings pages. In the Settings modal, groups are separated by space and a heading only. Fields use the subtle input, a label sits above or beside each field, and actions are ghost buttons. Pages carry no explanatory captions.
- **Profile** places **Base resume** at the top above **Contact & links**, displaying the saved resume as a PDF with **Replace PDF** (or **Upload PDF** when empty). Clicking the resume row collapses or expands the compiled PDF preview (and shows live conversion steps or retry controls during or after re-upload). **Documents & stories** lists only supporting documents and stories.
- Highlight the active row with the raised row surface. The collapsed sidebar shows one icon per top item and per group, and a group icon opens its first page. Icon-only sidebar controls show their name in a tooltip to the right on hover or focus.
- Hover highlights on list rows, such as findings and Gmail, change instantly with no color fade.
- Render **Settings** in the bottom dock. It opens the Settings modal, which holds only **General**, **Appearance**, and **Notifications**. `Cmd+,` toggles it.
- **Providers** lists the providers, then **Model routing**: one row per stage with its [model picker](#model-picker). Clicking a row expands that stage's system prompt in the Markdown editor, and a **Custom prompt** tag marks stages whose prompt differs from the default.
- **Job boards** shows the first 5 matching boards in a bordered list, and **Show more** adds 20 at a time. The current rows stay on screen, dimmed, while a new search or page loads.
- At `/agents/usage`, highlight the active metric and stack the selected metric by provider. On hover, focus or tap, show the date, totals and each provider’s logo and value in a tooltip. Match provider colors across both charts. Stack the stage table above plan balances on narrow screens.
- `/submitted` lists every submitted application, most recently submitted first. Each row links to its application.
  - It shares the search, **Filters**, chips, and **Sort by** controls with Recent Findings and adds a **Status** filter. Sort by date submitted or score.
  - **Date** picks one calendar day in the time zone from **Settings > General**, through **Today**, **Yesterday**, or a month grid that dots days with submissions. The day and status filter live in the URL as `?date=YYYY-MM-DD` and `?status=...` (including `active`), and invalid values are ignored. Leaving the page resets the other filters.
  - While filtered, the heading badge reads `filtered / total`. When nothing matches, show **Clear filters**.

### Needs Your Input reasons

`describeNeedsInput` in `apps/web/src/lib/application-status.ts` writes each reason's status line. `nextApplicationAction` in `packages/shared/src/submit.ts` picks the button that **Needs Your Action** and the context card offer. An assisted board always offers **Open posting**.

| Reason | Status line | Next action on an automatic board |
| --- | --- | --- |
| `review_before_submit` | `Ready for your review` | **Submit** |
| `extension_required` | `Finish in your browser` | **Open posting** |
| `unresolved_fields` | `Answers need your input` | None until every required field has an answer |
| `blocker_captcha` | `Blocked by CAPTCHA` | **Open posting** |
| `blocker_auth` | `Sign-in required` | **Open posting** |
| `submit_unconfirmed` | `Submission not confirmed` | **Open posting** |
| `blocker_submission_error` | `Submission failed` | **Submit** |

## Mission Control layout

Mission Control renders at `/` on app launch and whenever you click **Nightswatch** in the breadcrumb. Recent Findings keeps the search query, filters, and sort order while you navigate between pages. Clearing filters, reloading the app, or ending the signed-in session resets them.

- Place the **Paste job URL** input in the top bar, with **Scan now**, **Pause** or **Resume**, and **Paste Job URL** buttons inside it.
- Show three stat cards of equal height below the top bar. On wide screens they share one row, with **Activity** taking half and the other two compact and roughly square. On medium screens **Activity** spans the row above the other two, and on narrow screens they stack. Each pairs a headline with a chart, and the whole card is a link marked by an arrow at its top right.

| Card | Headline | Chart | Opens |
| --- | --- | --- | --- |
| **Activity** | Applications sent this month, on the right | Five calendar weeks on the left, Sunday first, shaded by applications sent. The header shows the current streak, or the date range | `/submitted` |
| **Responses** | Active applications, in the center of the ring | Ring split by funnel stage | `/gmail`, or `/submitted` until Gmail is connected |
| **Usage** | Tokens, runs, and estimated cost this month | One line per provider over the last 30 days, in the Usage page's colors, above each provider's logo and token count | `/agents/usage` |

- The **Activity** count uses the gradient text treatment in `HERO_GRADIENT_TEXT_CLASS`.
- Clicking a day in **Activity** opens `/submitted?date=YYYY-MM-DD`. Arrow keys move between days, and Tab leaves the chart. Hovering or focusing a day shows its count in the card header. Hovering a tick in **Responses** shows that stage's count in the ring, and hovering **Usage** shows a day's tokens in the header.
- Use the time zone in **Settings > General** for the daily charts and monthly totals. Start each day at local midnight. Future days in **Activity** are dimmed and cannot be clicked.
- Display **Since You Last Visited** directly below the controls with compact counters for `submitted`, `needsInput`, and `matched`.
- Use equal vertical gaps below the cards and between **Needs Your Action**, **Working**, and **Recent Findings**.
- **Needs Your Action** and **Working** start open. Hide **Working** when it is empty. Each heading shows a count and a right-aligned chevron. Animate the chevron and list height when the user toggles the heading. Omit the empty action message.
- A **Working** row shows its Prepare or Submit Runner progress, such as `Queued to prepare`, `Prepare failed`, `Queued to submit`, or `Submitting`. The whole row links to the application, and its arrow moves up and right on hover or keyboard focus. Respect reduced motion for both animations.
- **Recent Findings** stays open. Place **Sort by** beside **Filters**. Let users choose time posted or match score and reverse the order with the adjacent sort icon. Pair a clock with time posted and a star with score. Default to newest first, with higher scores first for ties. Show a removable chip for any other order. Removing it restores newest first and leaves the search and filters intact.
- **Filters** opens straight to its attributes: company, location, work mode, salary, match score, and date. Only the company and location lists have a search. **Date** offers the last 24 hours, 3, 7, 14, or 30 days. Each active filter shows a chip that reopens its options when clicked and has its own remove button.
- Scores of 75 and up use the matched tone, 55 and up the info tone, and the rest the secondary tone. Hovering the badge shows the points from skills, relevance, title, and freshness.
- Clicking any row opens `/apps/$id`. A finding with no application yet gets one when you click it.
- Hovering or focusing a finding row reveals a **Dismiss** button at its right, and a company row reveals **Dismiss company** in the same column. Findings with a submitted application have none. A dismissal removes its rows at once and shows a toast at the bottom center with **Undo** for 8 seconds.
- Beside **Dismiss**, show **Prepare** on a finding that has no Prepare job or whose job failed. While a job is queued, running, or failed, the finding's badge reads `Queued`, `Preparing`, or `Prepare failed`.
- Hovering or focusing a **Needs Your Action** row replaces its badge and time with the row's next action, **Submit** or **Open posting**. **Submit** calls `POST /api/applications/<id>/submit`. **Open posting** opens the posting URL in a new tab.

## Application View layout and top breadcrumbs

Each application occupies one focused center canvas with no right-hand inspector drawer. Three nested routes map directly to the three stacked sections.

- `/apps/$id` renders **Job Posting**.
- `/apps/$id/resume` renders **Tailored Resume**.
- `/apps/$id/answers` renders **Application Answers**.

Every segment in the top breadcrumb bar is clickable and reflects the active section.

- On **Job Posting**, render `Nightswatch / [Logo] Company - Job Title`. Never append `/ Job Posting`, because that would make the job title segment appear inactive.
- On **Tailored Resume**, render `Nightswatch / [Logo] Company - Job Title / Resume`.
- On **Application Answers**, render `Nightswatch / [Logo] Company - Job Title / Answers`.
- Clicking **Nightswatch** navigates to `/`. Clicking **[Logo] Company - Job Title** navigates to `/apps/$id`.
- Do not create a `/ Trace` route or breadcrumb segment.

## Onboarding

- Fit every step in 1280x760 without scrolling. Center the heading and content as one group, and keep the footer in the same place on every step.
- Give each step one centered action. Step back with the arrow or dashes in the top bar.
- Draw every onboarding card with `STEP_CARD_CLASS`, and its fields with the `subtle` variants, so cards and fields share the `--input` border color.
- Reserve room for anything that arrives late, such as an upload chip, a status line, or an error, so nothing above or below it moves.

## Model picker

Every model choice uses `ModelPickerPopover`: a tab for starred models and one per provider, then the model list, and the thinking levels the selected model supports. A provider that cannot run is disabled, and its tooltip says why. Selecting a model without the current thinking level moves to one it has. The picker opens in the browser's top layer, on the roomier side of its trigger, so no card or dialog can clip it.

## Vertical snap transitions and URL history policy

The three Application View sections sit vertically on one canvas so switching feels continuous rather than like a page reload.

- Jumping to **Job Posting**, **Resume**, or **Answers** plays a smooth vertical scroll animation. The outgoing section moves off-screen and the target section locks into place.
- Scrolling inside a section behaves like normal document scrolling. Small overscrolls at a section boundary stay inside the current section.
- Scrolling past a deliberate boundary threshold at the top or bottom of a section snaps cleanly to the adjacent section in order (**Job Posting**, **Resume**, **Answers**).
- Scroll-triggered section snaps synchronize the browser URL with `history.replaceState` so casual scrolling does not stack back-button entries.
- Explicit clicks on top breadcrumbs, the left table of contents indicator, or the right floating context box push a new history entry. The browser Back button then returns to the previous section.

## Left table of contents indicator

Render a minimal table of contents indicator pinned to the left edge of the Application View canvas.

- List all three sections (**Job Posting**, **Resume**, and **Answers**).
- Highlight the active section as you navigate or snap between views.
- Clicking any indicator item jumps directly to that section with the vertical snap transition and pushes browser history.

## Right floating context box

Render a floating context card on the right side of the Application View canvas, visually separate from the bottom-center composer.

- Show the application's status with its source, then the actions its state allows. **Prepare** (or **Prepare again** after a failure) appears while Prepare can run, and **Submit** appears where `nextApplicationAction` offers it. While a job or run is in flight, show its progress instead. **Open original posting** is always present.
- Include a **Submission** dropdown once a Submit Runner run has finished. Show the outcome (`Confirmed`, `CAPTCHA`, `Sign-in wall`, `Unconfirmed`, `Held back`, or `Failed`), the run's detail, a **View screenshot** link, and the fill report with each field's status and observed value.
- Provide quick jump buttons for **Resume** and **Answers** that trigger the vertical snap transition and push browser history.
- Include a compact **Trace** dropdown that lists every recorded step of the eight pipeline stages (`discover`, `filter`, `capture_form`, `extract_keywords`, `tailor_resume`, `draft_answers`, `fill`, and `submit`). Show duration, provider and model name, retry count, and error text per step.
- Show a **Context window** usage indicator for the active section conversation.

## Bottom-center context-aware composer

Position the chat composer at the bottom center of the Application View canvas.

- Include an agent and model selector, per-turn file attachments, voice dictation, and a send button. Voice dictation supports the browser Web Speech API and user-installed local transcription models such as Parakeet. Do not add an extra scope pill.
- Keep three independent persisted chat threads per application keyed by section (`job_posting`, `resume`, and `answers`).
- Update the composer placeholder text to match the active section and route each message to that section's agent.
- Outside **Tailored Resume**, render replies below the active section's content as a standard conversation thread. Collapse intermediate thinking and tool calls by default so only the final response displays.

### Tailored Resume composer

On **Tailored Resume** the composer makes one surgical, validated edit per message. There is no Undo button. You undo by asking, because every committed turn is saved and replayed to the next one.

- Float the composer at the bottom center of the main column, at most 640px wide. The page reserves room below its content so nothing hides under it. The Diff, PDF, and Trace views stay where they are, and no thread renders below the PDF.
- The compact pill holds a paperclip on the left, then the textarea, then the model picker with its provider icon and the round send arrow on the right. There is no voice control. The model defaults to the `tailor_resume` route and applies per turn.
- The textarea grows from one line to about six. Once the text wraps, the pill stacks the text above its controls until the draft is cleared. Enter sends, Shift+Enter adds a line, and Escape collapses the panel.
- The paperclip attaches up to 3 `.txt`, `.md`, `.tex`, or `.json` files of at most 20,000 characters each, shown as chips above the text.
- Focusing the composer expands a panel upward with only the current turn: your instruction, then the live thinking state (the thinking grid, a `Working for 12s` shimmer, and the latest trace steps revealed one by one), then the reply and an `N changes` chip that opens the Diff in `vs last edit` mode and collapses the panel. Earlier turns fold under an `N earlier edits` row that expands in place. Clicking anywhere outside the composer collapses it to the pill.
- While a turn runs, the Diff and PDF stay visible and interactive. On success they update in place on the same tab, the PDF reloads, and the changed bullets and skill rows flash for about 1.5 seconds (a static tint with reduced motion). **Re-tailor** is disabled while a turn runs.
- The Diff tab has a small `vs base` / `vs last edit` toggle. `vs base` is the default. `vs last edit` diffs the current resume against the resume before the latest turn, with that turn's changes as the hunks. It is disabled with a tooltip until there is a turn, and the Diff returns to `vs base` on another application or after a re-tailor.
- A read-only application disables the composer with the reason as its placeholder, and so does a running full tailor (`Tailoring in progress`). Without a tailored resume the composer is hidden. A failed turn shows a one-line error in the panel and puts the instruction and its files back in the composer. A stale resume also reloads the application first.

## Read-only rules after submission

Read-only status follows `isApplicationReadOnly(status)` in `packages/shared/src/domain.ts`. Applications with status `submitted`, `screening`, `interviewing`, `post_interview`, `offer`, `rejected`, or `withdrawn` are read-only.

- Once an application is read-only, lock **Tailored Resume** edits and disable its composer.
- Once an application is read-only, render **Application Answers** as read-only text and disable its composer.
- Keep the **Job Posting** chat thread active after submission so you can use it for interview preparation.

## Interview Prep

Interview Prep uses the main canvas with clickable breadcrumbs (`nightswatch / <Track> / <Page>`) and TipTap v3 rich Markdown editing.

- `/prep/dsa` and `/prep/system-design` use a hybrid layout: a compact URL-synced filter bar (search, pattern, company, and difficulty on DSA) sits above the root document. When filters are active, the page switches to a compact list of matching child pages; clearing filters returns to the root document with inline `/page` rows.
- `/prep/$pageId` renders a page icon beside the inline editable title, a tag row under it, and the autosaving TipTap editor with live Markdown shortcuts and slash commands (`/page`, `/problem`, `/solution`, `/diagram`, `/callout`).
  - A DSA page shows its difficulty as a fixed 🟢, 🟡, or 🔴. A System Design page has a selectable Notion-style emoji. Rows, headers, and breadcrumbs show the same icon.
  - On DSA, a button at the right of the title opens the problem and carries the LeetCode or NeetCode logo.
  - The tag row is read-only: blue pattern chips, then the company logo stack. It has no labels, icons, or edit controls, and it disappears when a page has no tags.
  - Pages written by hand have **Edit tags** in the top bar, which opens a popover for patterns and companies. Imported problems bring their own tags and have no tag editing.
- Company logos on prep pages and rows are overlapping circles that fan out while pointed at or focused, each naming its company in a tooltip. The layout reserves the fanned width, so opening the stack moves nothing around it. Logos past the limit collapse into a `+N` circle.
- Embedded `/diagram` blocks render a lightweight themed SVG preview inline and load the Excalidraw whiteboard with a visible 13-component system design stencil toolbar on Edit or Fullscreen.
- Interview Prep omits voice recording and audio controls.
