// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["needs_input", "submitted"])(
  "preserves %s through a missed probe and backoff, then honors revocation",
  async (status) => {
    vi.resetModules();
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="app"></div>';
    const listener = { addListener: vi.fn() };
    const connection = {
      engineUrl: "http://localhost:3000",
      pairing: { token: "token", deviceName: "test" },
    };
    const tabUrl = "https://jobs.lever.co/board/123/thanks";
    const sendMessage = vi.fn(async ({ kind }) => ({
      ok: true,
      value:
        kind === "frame.tab"
          ? 17
          : kind === "tab.urls"
            ? { tabUrl, frameUrls: [] }
            : kind === "tab.read"
              ? { reached: true, supported: true, forms: [], confirmed: true }
              : null,
    }));
    vi.stubGlobal("chrome", {
      runtime: { id: "ext", getURL: (path: string) => path, onMessage: listener, sendMessage },
      tabs: { sendMessage: async () => true, onUpdated: listener },
      storage: { local: { get: async () => ({ connection }) }, onChanged: listener },
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
      },
    );
    const probe = vi.fn().mockImplementation(() =>
      Response.json({
        extension: {
          id: "ext",
          deviceName: "test",
          pairedAt: "2026-01-01T00:00:00Z",
          lastUsedAt: null,
        },
      }),
    );
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/status")
        ? probe()
        : Response.json({
            match: "prepared",
            application: {
              id: "app",
              status,
              fields: [],
              resumePath: null,
              submittedAt: null,
              needsInputReason: null,
            },
            posting: {
              id: "posting",
              source: "lever",
              company: "Acme",
              title: "Engineer",
              location: "",
              remotePolicy: "",
              salaryRange: null,
              postedAt: null,
              companyLogoUrl: null,
            },
            profile: null,
          }),
    );
    await import("../src/sidepanel.js");
    await vi.advanceTimersByTimeAsync(1);
    const heading = document.querySelector("h1");
    expect(heading?.textContent).toBe("Engineer");
    if (status === "needs_input") {
      const manual = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Mark as Submitted",
      );
      expect(manual?.disabled).toBe(false);
      manual?.click();
      expect(document.body.textContent).toContain("Did you press");
    } else {
      expect(document.querySelector(".submitted svg")).toBeTruthy();
    }
    const banner = document.querySelector<HTMLElement>(".notice");
    const before = document.querySelector("h1");
    probe.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(banner?.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toBe("Reconnecting to Nightswatch…");
    await vi.advanceTimersByTimeAsync(9998);
    expect(probe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2);
    expect(banner?.hidden).toBe(true);
    expect(document.querySelector("h1")).toBe(before);
    probe.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(document.body.textContent).toContain("This browser was revoked");
  },
);

it("lets users unsubmit from the submitted view and copy individual profile and tailored resume fields", async () => {
  vi.resetModules();
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="app"></div>';
  const listener = { addListener: vi.fn() };
  const connection = {
    engineUrl: "http://localhost:3000",
    pairing: { token: "token", deviceName: "test" },
  };
  let status: "submitted" | "needs_input" = "submitted";
  const tabUrl = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Engineer_JR1/apply";
  const sendMessage = vi.fn(async ({ kind }) => {
    if (kind === "tab.unsubmit") {
      status = "needs_input";
      return { ok: true, value: null };
    }
    return {
      ok: true,
      value:
        kind === "frame.tab"
          ? 17
          : kind === "tab.urls"
            ? { tabUrl, frameUrls: [] }
            : kind === "tab.read"
              ? { reached: true, supported: true, forms: [], confirmed: false }
              : null,
    };
  });
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  vi.stubGlobal("chrome", {
    runtime: { id: "ext", getURL: (path: string) => path, onMessage: listener, sendMessage },
    tabs: { sendMessage: async () => true, onUpdated: listener },
    storage: { local: { get: async () => ({ connection }) }, onChanged: listener },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith("/status")
      ? Response.json({
          extension: {
            id: "ext",
            deviceName: "test",
            pairedAt: "2026-01-01T00:00:00Z",
            lastUsedAt: null,
          },
        })
      : Response.json({
          match: "prepared",
          application: {
            id: "app-wd",
            status,
            fields: [],
            resumePath: null,
            submittedAt: status === "submitted" ? "2026-01-01T00:00:00Z" : null,
            needsInputReason: status === "submitted" ? null : "extension_required",
          },
          posting: {
            id: "posting-wd",
            source: "workday",
            company: "Acme",
            title: "Software Engineer",
            location: "Toronto, ON",
            remotePolicy: "Hybrid",
            salaryRange: null,
            postedAt: null,
            companyLogoUrl: null,
          },
          profile: {
            fullName: "Alex Rivera",
            email: "alex@example.com",
            phone: "416-555-0199",
            location: "Toronto, ON",
            linkedin: "https://linkedin.com/in/alex",
            github: "https://github.com/alex",
            twitter: "",
            website: "https://alex.dev",
            skills: ["SQL", "TypeScript"],
            education: [],
          },
          resumeSource: "tailored",
          resume: {
            header: {
              name: "Alex Rivera",
              phone: "416-555-0199",
              email: "alex@example.com",
              linkedin: "https://linkedin.com/in/alex",
              github: "https://github.com/alex",
              website: "https://alex.dev",
            },
            experience: [
              {
                id: "exp-1",
                company: "ByteKode Hackathon",
                location: "Toronto, ON, Canada",
                roles: [
                  {
                    id: "role-1",
                    title: "Software Developer & Organizer",
                    dates: "Apr 2021 - Aug 2022",
                    bullets: [{ id: "b1", text: "Led **200+ attendees** across 2 events." }],
                  },
                ],
              },
            ],
            projects: [
              {
                id: "proj-1",
                name: "Nightswatch",
                stack: "TypeScript, SQLite",
                link: "https://github.com/alex/nightswatch",
                bullets: [{ id: "pb1", text: "Built browser autofill." }],
              },
            ],
            education: [],
            skills: [{ id: "sk-1", category: "Tech", items: ["TypeScript", "Docker"] }],
          },
        }),
  );

  await import("../src/sidepanel.js");
  await vi.advanceTimersByTimeAsync(1);

  const profileTab = document.querySelector<HTMLButtonElement>('button[role="tab"]:nth-child(2)');
  expect(profileTab?.textContent).toBe("Profile");
  profileTab?.click();

  expect(document.body.textContent).not.toContain("Click any item to copy");
  expect(document.body.textContent).not.toContain("Using tailored resume");
  expect(document.body.textContent).toContain("ByteKode Hackathon");
  expect(document.body.textContent).not.toContain("**200+ attendees**");
  const cardOrder = [...document.querySelectorAll<HTMLElement>("section.profile-card")].map((el) =>
    el.getAttribute("aria-label"),
  );
  expect(cardOrder).toEqual(["Contact", "Experience", "Projects", "Links", "Skills"]);

  const clickByAria = (label: string) => {
    const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button, `Expected button "${label}"`).toBeTruthy();
    button?.click();
  };

  clickByAria("Copy first name: Alex");
  clickByAria("Copy last name: Rivera");
  clickByAria("Copy email: alex@example.com");
  clickByAria("Copy LinkedIn: https://linkedin.com/in/alex");
  clickByAria("Copy job title");
  clickByAria("Copy location");
  clickByAria("Copy start date");
  clickByAria("Copy end date");
  clickByAria("Copy Software Developer & Organizer description");
  clickByAria("Copy Docker");

  expect(writeText.mock.calls.map(([text]) => text)).toEqual([
    "Alex",
    "Rivera",
    "alex@example.com",
    "https://linkedin.com/in/alex",
    "Software Developer & Organizer",
    "Toronto, ON, Canada",
    "Apr 2021",
    "Aug 2022",
    "• Led 200+ attendees across 2 events.",
    "Docker",
  ]);

  const autofillTab = document.querySelector<HTMLButtonElement>('button[role="tab"]:nth-child(1)');
  autofillTab?.click();
  const unsubmit = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent === "Mark as not submitted",
  );
  expect(unsubmit).toBeTruthy();
  unsubmit?.click();
  await vi.advanceTimersByTimeAsync(1);
  expect(sendMessage).toHaveBeenCalledWith({
    kind: "tab.unsubmit",
    tabId: 17,
    applicationId: "app-wd",
  });
  expect(document.querySelector('button[data-action="autofill"]')).toBeTruthy();
});
