import {
  type ExtensionProfile,
  type ResumeDocument,
  parseResumeDateRange,
  stripResumeFormatting,
} from "@nightswatch/shared";
import { h } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

type SvgNode = readonly [tag: string, attrs: Record<string, string>];

const LINKEDIN_PATH =
  "M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.72v20.56C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.72V1.72C24 .77 23.2 0 22.22 0Z";
const GITHUB_PATH =
  "M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-2.16c-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.97 10.97 0 0 1 5.76 0c2.19-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.26 5.67.42.36.79 1.06.79 2.14v3.17c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z";
const X_PATH =
  "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z";

const LUCIDE_ICONS = {
  autofill: [["path", { d: "M13 2 3 14h7l-1 8 10-12h-7l1-8Z" }]],
  profile: [
    ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" }],
    ["circle", { cx: "12", cy: "7", r: "4" }],
  ],
  location: [
    [
      "path",
      {
        d: "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0",
      },
    ],
    ["circle", { cx: "12", cy: "10", r: "3" }],
  ],
  salary: [
    ["rect", { width: "20", height: "12", x: "2", y: "6", rx: "2" }],
    ["circle", { cx: "12", cy: "12", r: "2" }],
    ["path", { d: "M6 12h.01M18 12h.01" }],
  ],
  mail: [
    ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2" }],
    ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" }],
  ],
  phone: [
    [
      "path",
      {
        d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      },
    ],
  ],
  home: [
    ["path", { d: "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" }],
    [
      "path",
      {
        d: "M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
      },
    ],
  ],
  briefcase: [
    ["path", { d: "M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" }],
    ["rect", { width: "20", height: "14", x: "2", y: "6", rx: "2" }],
  ],
  graduation: [
    [
      "path",
      {
        d: "M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z",
      },
    ],
    ["path", { d: "M22 10v6" }],
    ["path", { d: "M6 12.5V16a6 3 0 0 0 12 0v-3.5" }],
  ],
  code: [
    ["polyline", { points: "16 18 22 12 16 6" }],
    ["polyline", { points: "8 6 2 12 8 18" }],
  ],
  link: [
    ["path", { d: "M9 17H7A5 5 0 0 1 7 7h2" }],
    ["path", { d: "M15 7h2a5 5 0 1 1 0 10h-2" }],
    ["line", { x1: "8", x2: "16", y1: "12", y2: "12" }],
  ],
  sparkles: [
    [
      "path",
      {
        d: "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
      },
    ],
    ["path", { d: "M20 3v4" }],
    ["path", { d: "M22 5h-4" }],
    ["path", { d: "M4 17v2" }],
    ["path", { d: "M5 18H3" }],
  ],
  globe: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "M2 12h20" }],
    [
      "path",
      {
        d: "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z",
      },
    ],
  ],
} as const satisfies Record<string, readonly SvgNode[]>;

type LucideName = keyof typeof LUCIDE_ICONS;

function lucideSvg(name: LucideName, className?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (className) svg.setAttribute("class", className);
  for (const [tag, attrs] of LUCIDE_ICONS[name]) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [attr, val] of Object.entries(attrs)) {
      node.setAttribute(attr, val);
    }
    svg.append(node);
  }
  return svg;
}

function filledSvg(pathD: string, className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("class", className);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathD);
  svg.append(path);
  return svg;
}

export function tabIcon(kind: "autofill" | "profile"): SVGSVGElement {
  return lucideSvg(kind, "tab__icon");
}

export function metadataIcon(kind: "location" | "salary"): SVGSVGElement {
  return lucideSvg(kind, "pill__icon");
}

function linkIcon(kind: "linkedin" | "github" | "x" | "website"): SVGSVGElement {
  if (kind === "linkedin") return filledSvg(LINKEDIN_PATH, "link-icon link-icon--linkedin");
  if (kind === "github") return filledSvg(GITHUB_PATH, "link-icon link-icon--github");
  if (kind === "x") return filledSvg(X_PATH, "link-icon link-icon--x");
  return lucideSvg("globe", "link-icon link-icon--website");
}

function cardHeading(icon: LucideName, title: string, trailing?: Node | null): HTMLElement {
  return h(
    "div",
    { class: "card__title" },
    h("h2", { class: "card__heading" }, lucideSvg(icon, "card__icon"), h("span", {}, title)),
    trailing ?? null,
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand inside sandboxed/cross-origin iframes.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

const copyTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function flashCopied(el: HTMLElement): void {
  const previous = copyTimers.get(el);
  if (previous) clearTimeout(previous);
  el.dataset.copied = "true";
  copyTimers.set(
    el,
    setTimeout(() => {
      delete el.dataset.copied;
      copyTimers.delete(el);
    }, 1100),
  );
}

function copyButton(
  value: string,
  options: {
    className: string;
    label?: string;
    display?: string | Node;
    ariaLabel?: string;
  },
): HTMLButtonElement {
  const btn = h(
    "button",
    {
      type: "button",
      class: options.className,
      title: `Copy ${options.ariaLabel ?? options.label ?? value}`,
      "aria-label": `Copy ${options.ariaLabel ?? options.label ?? value}`,
      onclick: () => {
        void copyText(value).then((ok) => {
          if (ok) flashCopied(btn);
        });
      },
    },
    options.display ?? value,
  );
  return btn;
}

function normalizeUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: parts[0] ?? "", last: "" };
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

interface LinePart {
  token: HTMLElement;
  /** Punctuation kept tight against the token when another part follows. */
  after?: string;
}

/** Copy tokens that read as one line of text, with punctuation attached to the token before it. */
function tokenLine(...parts: (LinePart | "" | false)[]): HTMLElement {
  const shown = parts.filter((part) => part !== "" && part !== false);
  return h(
    "div",
    { class: "token-line" },
    ...shown.flatMap(({ token, after }, index) =>
      index === shown.length - 1
        ? [token]
        : [h("span", { class: "token-line__part" }, token, after), " "],
    ),
  );
}

function renderDateParts(dates: string): HTMLElement | null {
  const trimmed = dates.trim();
  if (!trimmed) return null;
  const parsed = parseResumeDateRange(trimmed);
  const dateToken = (value: string, ariaLabel: string) =>
    copyButton(value, { className: "copy-token copy-token--muted", ariaLabel });
  if (!parsed.start || !parsed.end) {
    return tokenLine({ token: dateToken(trimmed, "dates") });
  }
  return tokenLine(
    { token: dateToken(parsed.start, "start date"), after: " –" },
    { token: dateToken(parsed.end, "end date") },
  );
}

function renderAddress(address: ExtensionProfile["address"]): HTMLElement | null {
  if (!address) return null;
  const part = (value: string, ariaLabel: string, after = ",") =>
    value && {
      token: copyButton(value, {
        className: "copy-token copy-token--contact",
        ariaLabel: `${ariaLabel}: ${value}`,
      }),
      after,
    };
  const lines = [
    [part(address.line1, "address line 1"), part(address.line2, "address line 2")],
    [
      part(address.city, "city"),
      part(address.region, "state or province", address.postalCode ? "" : ","),
      part(address.postalCode, "postal code"),
      part(address.country, "country"),
    ],
  ].filter((line) => line.some(Boolean));
  if (lines.length === 0) return null;
  return h("div", { class: "contact-address" }, ...lines.map((line) => tokenLine(...line)));
}

function renderContactCard(
  profile: ExtensionProfile | null,
  resume: ResumeDocument | null,
): HTMLElement | null {
  const fullName = profile?.fullName?.trim() || resume?.header.name?.trim() || "";
  const { first, last } = splitName(fullName);
  const email = profile?.email?.trim() || resume?.header.email?.trim() || "";
  const phone = profile?.phone?.trim() || resume?.header.phone?.trim() || "";
  const location = profile?.location?.trim() || "";
  const address = renderAddress(profile?.address);

  const rows: HTMLElement[] = [];
  if (first) {
    const nameToken = (value: string, ariaLabel: string) =>
      copyButton(value, {
        className: "copy-token copy-token--name",
        ariaLabel: `${ariaLabel}: ${value}`,
      });
    rows.push(
      tokenLine(
        { token: nameToken(first, "first name") },
        last && { token: nameToken(last, "last name") },
      ),
    );
  }
  if (email) {
    rows.push(
      h(
        "div",
        { class: "contact-row" },
        lucideSvg("mail", "contact-row__icon"),
        copyButton(email, {
          className: "copy-token copy-token--contact",
          ariaLabel: `email: ${email}`,
        }),
      ),
    );
  }
  if (phone) {
    rows.push(
      h(
        "div",
        { class: "contact-row" },
        lucideSvg("phone", "contact-row__icon"),
        copyButton(phone, {
          className: "copy-token copy-token--contact",
          ariaLabel: `phone: ${phone}`,
        }),
      ),
    );
  }
  if (location) {
    rows.push(
      h(
        "div",
        { class: "contact-row" },
        lucideSvg("location", "contact-row__icon"),
        copyButton(location, {
          className: "copy-token copy-token--contact",
          ariaLabel: `location: ${location}`,
        }),
      ),
    );
  }
  if (address) {
    rows.push(
      h(
        "div",
        { class: "contact-row contact-row--top" },
        lucideSvg("home", "contact-row__icon"),
        address,
      ),
    );
  }

  if (rows.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Contact" },
    cardHeading("profile", "Contact"),
    h("div", { class: "contact-list" }, ...rows),
  );
}

function renderLinksCard(
  profile: ExtensionProfile | null,
  resume: ResumeDocument | null,
): HTMLElement | null {
  const links: Array<{
    kind: "linkedin" | "github" | "x" | "website";
    label: string;
    url: string;
  }> = [];
  const linkedin = normalizeUrl(profile?.linkedin || resume?.header.linkedin);
  const github = normalizeUrl(profile?.github || resume?.header.github);
  const twitter = normalizeUrl(profile?.twitter);
  const website = normalizeUrl(profile?.website || resume?.header.website);

  if (linkedin) links.push({ kind: "linkedin", label: "LinkedIn", url: linkedin });
  if (github) links.push({ kind: "github", label: "GitHub", url: github });
  if (twitter) links.push({ kind: "x", label: "X", url: twitter });
  if (website) links.push({ kind: "website", label: "Portfolio", url: website });

  if (links.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Links" },
    cardHeading("link", "Links"),
    h(
      "div",
      { class: "link-list" },
      ...links.map(({ kind, label, url }) => {
        const btn = h(
          "button",
          {
            type: "button",
            class: "copy-link",
            title: `Copy ${label}`,
            "aria-label": `Copy ${label}: ${url}`,
            onclick: () => {
              void copyText(url).then((ok) => {
                if (ok) flashCopied(btn);
              });
            },
          },
          h("span", { class: "copy-link__head" }, linkIcon(kind), h("span", {}, label)),
          h("span", { class: "copy-link__url" }, url),
        );
        return btn;
      }),
    ),
  );
}

function renderExperienceCard(
  resume: ResumeDocument | null,
  companyAvatar: (company: string) => HTMLElement,
): HTMLElement | null {
  if (!resume || resume.experience.length === 0) return null;

  const entries: HTMLElement[] = [];
  for (const exp of resume.experience) {
    const location = exp.location.trim();
    for (const role of exp.roles) {
      const bullets = role.bullets
        .map((bullet) => stripResumeFormatting(bullet.text))
        .filter(Boolean);
      const description = bullets.map((line) => `• ${line}`).join("\n");
      entries.push(
        h(
          "article",
          { class: "entry" },
          h(
            "header",
            { class: "entry__header" },
            companyAvatar(exp.company),
            h(
              "div",
              { class: "entry__heading" },
              copyButton(role.title, {
                className: "copy-token copy-token--title",
                ariaLabel: "job title",
              }),
              tokenLine(
                {
                  token: copyButton(exp.company, {
                    className: "copy-token copy-token--company",
                    ariaLabel: "company",
                  }),
                  after: " ·",
                },
                location && {
                  token: copyButton(location, {
                    className: "copy-token copy-token--muted",
                    ariaLabel: "location",
                  }),
                },
              ),
              renderDateParts(role.dates),
            ),
          ),
          bullets.length > 0 &&
            h(
              "ul",
              { class: "entry__bullets" },
              ...bullets.map((bullet) =>
                h(
                  "li",
                  {},
                  copyButton(bullet, {
                    className: "copy-bullet",
                    ariaLabel: "bullet",
                  }),
                ),
              ),
            ),
          description &&
            copyButton(description, {
              className: "copy-action",
              display: "Copy description",
              ariaLabel: `${role.title} description`,
            }),
        ),
      );
    }
  }

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Experience" },
    cardHeading("briefcase", "Experience"),
    h("div", { class: "entry-list" }, ...entries),
  );
}

function renderEducationCard(
  profile: ExtensionProfile | null,
  resume: ResumeDocument | null,
): HTMLElement | null {
  const items =
    resume && resume.education.length > 0
      ? resume.education.map((ed) => ({
          school: ed.school,
          degree: ed.degree,
          field: "",
          location: ed.location,
          dates: ed.dates,
          gpa: ed.gpa ?? "",
        }))
      : (profile?.education ?? []).map((ed) => ({
          school: ed.school,
          degree: ed.degree,
          field: ed.field,
          location: "",
          dates: [ed.startDate, ed.endDate].filter(Boolean).join(" - "),
          gpa: ed.gpa,
        }));

  if (items.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Education" },
    cardHeading("graduation", "Education"),
    h(
      "div",
      { class: "entry-list" },
      ...items.map((ed) =>
        h(
          "article",
          { class: "entry" },
          copyButton(ed.school, {
            className: "copy-token copy-token--title",
            ariaLabel: "school",
          }),
          (ed.degree || ed.field) &&
            tokenLine(
              ed.degree && {
                token: copyButton(ed.degree, {
                  className: "copy-token copy-token--muted",
                  ariaLabel: "degree",
                }),
                after: " ·",
              },
              ed.field && {
                token: copyButton(ed.field, {
                  className: "copy-token copy-token--muted",
                  ariaLabel: "field of study",
                }),
              },
            ),
          ed.location &&
            tokenLine({
              token: copyButton(ed.location, {
                className: "copy-token copy-token--muted",
                ariaLabel: "education location",
              }),
            }),
          renderDateParts(ed.dates),
          ed.gpa &&
            tokenLine({
              token: copyButton(ed.gpa, {
                className: "copy-token copy-token--muted",
                display: `GPA ${ed.gpa}`,
                ariaLabel: "GPA",
              }),
            }),
        ),
      ),
    ),
  );
}

function renderProjectsCard(resume: ResumeDocument | null): HTMLElement | null {
  if (!resume || resume.projects.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Projects" },
    cardHeading("code", "Projects"),
    h(
      "div",
      { class: "entry-list" },
      ...resume.projects.map((project) => {
        const bullets = project.bullets
          .map((bullet) => stripResumeFormatting(bullet.text))
          .filter(Boolean);
        const description = bullets.map((line) => `• ${line}`).join("\n");
        return h(
          "article",
          { class: "entry" },
          copyButton(project.name, {
            className: "copy-token copy-token--title",
            ariaLabel: "project name",
          }),
          project.stack &&
            tokenLine({
              token: copyButton(project.stack, {
                className: "copy-token copy-token--muted",
                ariaLabel: "project stack",
              }),
            }),
          project.link &&
            tokenLine({
              token: copyButton(project.link, {
                className: "copy-token copy-token--link",
                ariaLabel: "project link",
              }),
            }),
          bullets.length > 0 &&
            h(
              "ul",
              { class: "entry__bullets" },
              ...bullets.map((bullet) =>
                h(
                  "li",
                  {},
                  copyButton(bullet, {
                    className: "copy-bullet",
                    ariaLabel: "project bullet",
                  }),
                ),
              ),
            ),
          description &&
            copyButton(description, {
              className: "copy-action",
              display: "Copy description",
              ariaLabel: `${project.name} description`,
            }),
        );
      }),
    ),
  );
}

function renderSkillsCard(
  profile: ExtensionProfile | null,
  resume: ResumeDocument | null,
): HTMLElement | null {
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const raw of [
    ...(resume?.skills.flatMap((group) => group.items) ?? []),
    ...(profile?.skills ?? []),
  ]) {
    const cleaned = raw.trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    skills.push(cleaned);
  }
  if (skills.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Skills" },
    cardHeading(
      "sparkles",
      "Skills",
      copyButton(skills.join(", "), {
        className: "copy-action",
        display: "Copy all",
        ariaLabel: "all skills",
      }),
    ),
    h(
      "div",
      { class: "skill-chips" },
      ...skills.map((skill) =>
        copyButton(skill, {
          className: "skill-chip",
          ariaLabel: skill,
        }),
      ),
    ),
  );
}

export function renderProfileTab(input: {
  profile: ExtensionProfile | null;
  resume: ResumeDocument | null;
  companyAvatar: (company: string) => HTMLElement;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}): HTMLElement {
  if (input.loading) {
    return h("p", { class: "text text--muted" }, "Loading profile…");
  }
  if (input.error) {
    return h(
      "section",
      { class: "card", "aria-label": "Profile" },
      h("h2", { class: "card__title" }, "Could not load profile"),
      h("p", { class: "text" }, input.error),
      input.onRetry &&
        h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "button", onclick: input.onRetry }, "Try again"),
        ),
    );
  }

  const cards = [
    renderContactCard(input.profile, input.resume),
    renderExperienceCard(input.resume, input.companyAvatar),
    renderEducationCard(input.profile, input.resume),
    renderProjectsCard(input.resume),
    renderLinksCard(input.profile, input.resume),
    renderSkillsCard(input.profile, input.resume),
  ].filter((card): card is HTMLElement => card !== null);

  if (cards.length === 0) {
    return h(
      "section",
      { class: "card", "aria-label": "Profile" },
      h("h2", { class: "card__title" }, "No profile details yet"),
      h(
        "p",
        { class: "text text--muted" },
        "Save your profile and base resume in Nightswatch Settings to quick-copy fields here.",
      ),
    );
  }

  return h("div", { class: "profile-view" }, ...cards);
}
