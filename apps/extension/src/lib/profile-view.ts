import {
  type ExtensionProfile,
  type ResumeDocument,
  parseResumeDateRange,
  stripResumeFormatting,
} from "@nightswatch/shared";
import { h } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const LINKEDIN_PATH =
  "M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.72v20.56C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.72V1.72C24 .77 23.2 0 22.22 0Z";
const GITHUB_PATH =
  "M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-2.16c-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.97 10.97 0 0 1 5.76 0c2.19-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.26 5.67.42.36.79 1.06.79 2.14v3.17c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z";
const X_PATH =
  "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z";

function iconSvg(
  paths: readonly string[],
  options: { className?: string; fill?: boolean; viewBox?: string } = {},
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", options.viewBox ?? "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (options.className) svg.setAttribute("class", options.className);
  if (options.fill) {
    svg.setAttribute("fill", "currentColor");
  } else {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

export function tabIcon(kind: "autofill" | "profile"): SVGSVGElement {
  if (kind === "autofill") {
    return iconSvg(["M13 2 3 14h7l-1 8 10-12h-7l1-8Z"], { className: "tab__icon" });
  }
  return iconSvg(["M20 21a8 8 0 0 0-16 0", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"], {
    className: "tab__icon",
  });
}

function linkIcon(kind: "linkedin" | "github" | "x" | "website"): SVGSVGElement {
  if (kind === "linkedin") {
    return iconSvg([LINKEDIN_PATH], { className: "link-icon link-icon--linkedin", fill: true });
  }
  if (kind === "github") {
    return iconSvg([GITHUB_PATH], { className: "link-icon link-icon--github", fill: true });
  }
  if (kind === "x") {
    return iconSvg([X_PATH], { className: "link-icon link-icon--x", fill: true });
  }
  return iconSvg(
    [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z",
      "M2 12h20",
      "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z",
    ],
    { className: "link-icon link-icon--website" },
  );
}

function badgeIcon(kind: "briefcase" | "graduation" | "code"): HTMLElement {
  const paths =
    kind === "briefcase"
      ? [
          "M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16",
          "M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
        ]
      : kind === "graduation"
        ? ["M22 10 12 5 2 10l10 5 10-5Z", "M6 12v5c3 3 9 3 12 0v-5"]
        : ["m16 18 6-6-6-6", "m8 6-6 6 6 6"];
  return h("span", { class: "entry-badge", "aria-hidden": "true" }, iconSvg(paths));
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

function renderDateParts(dates: string): HTMLElement | null {
  const trimmed = dates.trim();
  if (!trimmed) return null;
  const parsed = parseResumeDateRange(trimmed);
  if (!parsed.start || !parsed.end) {
    return h(
      "div",
      { class: "entry__dates" },
      copyButton(trimmed, { className: "copy-token copy-token--muted", ariaLabel: "dates" }),
    );
  }
  return h(
    "div",
    { class: "entry__dates" },
    copyButton(parsed.start, {
      className: "copy-token copy-token--muted",
      ariaLabel: "start date",
    }),
    h("span", { class: "entry__sep", "aria-hidden": "true" }, "–"),
    copyButton(parsed.end, {
      className: "copy-token copy-token--muted",
      ariaLabel: "end date",
    }),
  );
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
  const address = profile?.address;

  const pairs: Array<{ label: string; value: string; wide?: boolean }> = [
    ...(first ? [{ label: "First name", value: first }] : []),
    ...(last ? [{ label: "Last name", value: last }] : []),
    ...(email ? [{ label: "Email", value: email, wide: true }] : []),
    ...(phone ? [{ label: "Phone", value: phone, wide: true }] : []),
    ...(location ? [{ label: "Location", value: location, wide: true }] : []),
    ...(address?.line1 ? [{ label: "Address", value: address.line1, wide: true }] : []),
    ...(address?.line2 ? [{ label: "Apt / Suite", value: address.line2, wide: true }] : []),
    ...(address?.city ? [{ label: "City", value: address.city }] : []),
    ...(address?.region ? [{ label: "State / Province", value: address.region }] : []),
    ...(address?.postalCode ? [{ label: "Postal code", value: address.postalCode }] : []),
    ...(address?.country ? [{ label: "Country", value: address.country }] : []),
  ];

  if (pairs.length === 0) return null;

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Contact" },
    h("h2", { class: "card__title" }, "Contact"),
    h(
      "div",
      { class: "copy-grid" },
      ...pairs.map(({ label, value, wide }) => {
        const btn = h(
          "button",
          {
            type: "button",
            class: wide ? "copy-field copy-field--wide" : "copy-field",
            title: `Copy ${label}`,
            "aria-label": `Copy ${label}: ${value}`,
            onclick: () => {
              void copyText(value).then((ok) => {
                if (ok) flashCopied(btn);
              });
            },
          },
          h("span", { class: "copy-field__label" }, label),
          h("span", { class: "copy-field__value" }, value),
        );
        return btn;
      }),
    ),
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
    h("h2", { class: "card__title" }, "Links"),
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

function renderExperienceCard(resume: ResumeDocument | null): HTMLElement | null {
  if (!resume || resume.experience.length === 0) return null;

  const entries: HTMLElement[] = [];
  for (const exp of resume.experience) {
    for (const role of exp.roles) {
      const bullets = role.bullets
        .map((bullet) => stripResumeFormatting(bullet.text))
        .filter(Boolean);
      const description = bullets.map((line) => `• ${line}`).join("\n");
      entries.push(
        h(
          "article",
          { class: "entry" },
          badgeIcon("briefcase"),
          h(
            "div",
            { class: "entry__body" },
            copyButton(role.title, {
              className: "copy-token copy-token--title",
              ariaLabel: "job title",
            }),
            h(
              "div",
              { class: "entry__sub" },
              copyButton(exp.company, {
                className: "copy-token copy-token--muted",
                ariaLabel: "company",
              }),
              exp.location.trim() && h("span", { class: "entry__sep", "aria-hidden": "true" }, "·"),
              exp.location.trim() &&
                copyButton(exp.location.trim(), {
                  className: "copy-token copy-token--muted",
                  ariaLabel: "location",
                }),
            ),
            renderDateParts(role.dates),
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
        ),
      );
    }
  }

  return h(
    "section",
    { class: "card profile-card", "aria-label": "Experience" },
    h("h2", { class: "card__title" }, "Experience"),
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
    h("h2", { class: "card__title" }, "Education"),
    h(
      "div",
      { class: "entry-list" },
      ...items.map((ed) =>
        h(
          "article",
          { class: "entry" },
          badgeIcon("graduation"),
          h(
            "div",
            { class: "entry__body" },
            copyButton(ed.school, {
              className: "copy-token copy-token--title",
              ariaLabel: "school",
            }),
            (ed.degree || ed.field) &&
              h(
                "div",
                { class: "entry__sub" },
                ed.degree &&
                  copyButton(ed.degree, {
                    className: "copy-token copy-token--muted",
                    ariaLabel: "degree",
                  }),
                ed.degree &&
                  ed.field &&
                  h("span", { class: "entry__sep", "aria-hidden": "true" }, "·"),
                ed.field &&
                  copyButton(ed.field, {
                    className: "copy-token copy-token--muted",
                    ariaLabel: "field of study",
                  }),
              ),
            ed.location &&
              h(
                "div",
                { class: "entry__sub" },
                copyButton(ed.location, {
                  className: "copy-token copy-token--muted",
                  ariaLabel: "education location",
                }),
              ),
            renderDateParts(ed.dates),
            ed.gpa &&
              h(
                "div",
                { class: "entry__sub" },
                copyButton(ed.gpa, {
                  className: "copy-token copy-token--muted",
                  display: `GPA ${ed.gpa}`,
                  ariaLabel: "GPA",
                }),
              ),
          ),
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
    h("h2", { class: "card__title" }, "Projects"),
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
          badgeIcon("code"),
          h(
            "div",
            { class: "entry__body" },
            copyButton(project.name, {
              className: "copy-token copy-token--title",
              ariaLabel: "project name",
            }),
            project.stack &&
              h(
                "div",
                { class: "entry__sub" },
                copyButton(project.stack, {
                  className: "copy-token copy-token--muted",
                  ariaLabel: "project stack",
                }),
              ),
            project.link &&
              h(
                "div",
                { class: "entry__sub" },
                copyButton(project.link, {
                  className: "copy-token copy-token--link",
                  ariaLabel: "project link",
                }),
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
          ),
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
    h(
      "div",
      { class: "card__title" },
      h("span", {}, "Skills"),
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
    renderExperienceCard(input.resume),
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
