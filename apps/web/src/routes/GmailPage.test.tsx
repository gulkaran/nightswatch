import { queryKeys } from "@/lib/api";
import { router } from "@/router";
import { matchingApplicationsForMessage } from "@/routes/GmailPage";
import type { GmailMessage } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

async function renderGmail(path: string, enabled = true) {
  const instance = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.missionControl, {
    onboarded: true,
    logoVersion: "hunter",
    needsInput: [],
    working: [],
    submitted: [],
  });
  const gmail = {
    email: "sam+jobs@example.com",
    enabled,
    lastSyncAt: "2026-12-16T00:00:00Z",
    imapHost: "imap.gmail.com",
    imapPort: 993,
  };
  client.setQueryData(queryKeys.settings, {
    logoVersion: "hunter",
    settings: { connections: { gmail } },
    connectionSecrets: { gmail_app_password: true },
  });
  const message: GmailMessage = {
    id: "m1",
    sender: "Acme",
    subject: "Interview invitation",
    snippet: "<span>Thursday?</span>",
    receivedAt: "2026-12-16T00:00:00Z",
    threadId: "18446744073709551615",
    category: "interview",
    applicationId: "app-1",
    hidden: false,
  };
  client.setQueryData([...queryKeys.gmail, gmail.email, gmail.imapHost, gmail.imapPort], {
    applications: [{ id: "app-1", company: "Acme", title: "Engineer", status: "interviewing" }],
    messages: [
      message,
      {
        ...message,
        id: "m2",
        applicationId: null,
        subject: "SpaceX update",
        category: "rejection",
      },
      { ...message, id: "m3", subject: "Hidden receipt", hidden: true },
    ],
  });
  await instance.load();
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RouterProvider router={instance} />
    </QueryClientProvider>,
  );
}

it("renders the job inbox with category filters, escaped snippets, thread links, a hidden tab, and no review queue", async () => {
  const html = await renderGmail("/gmail");
  expect(html).toContain("sam%2Bjobs%40example.com#all/ffffffffffffffff");
  expect(html).not.toContain("<span>Thursday?</span>");
  expect(html).toContain("&lt;span&gt;Thursday?&lt;/span&gt;");
  expect(html).not.toContain("Needs review");
  expect(html).toContain("/api/logos/acme.com");
  expect(html).toContain("Acme");
  expect(html).toContain("Interview invitation");
  expect(html).toContain("Rejection");
  expect(html).not.toContain('href="/apps/app-1"');
  expect(html).toContain("Hidden");
  expect(html).not.toContain("Hidden receipt");
});

it("scopes matching applications to the email's company", () => {
  const apps = [
    { id: "app-p1", company: "Palantir", title: "Software Engineer", status: "submitted" as const },
    {
      id: "app-p2",
      company: "Palantir",
      title: "Forward Deployed Engineer",
      status: "submitted" as const,
    },
    { id: "app-s1", company: "SpaceX", title: "Security Engineer", status: "submitted" as const },
  ];
  const palantirMsg = {
    sender: "Palantir Technologies <no-reply@hire.lever.co>",
    subject: "Your application has been received!",
    snippet: "Thank you for submitting your application at Palantir.",
    applicationId: null,
  };
  expect(matchingApplicationsForMessage(palantirMsg, apps).map((a) => a.id)).toEqual([
    "app-p1",
    "app-p2",
  ]);
});

it("shows only linked messages when opened from the application", async () => {
  const html = await renderGmail("/gmail?applicationId=app-1");
  expect(html).toContain("Interview invitation");
  expect(html).not.toContain("SpaceX update");
  expect(html).toContain("Show all emails");
});

it("hides cached mail and offers setup while the connection is disabled", async () => {
  const html = await renderGmail("/gmail", false);
  expect(html).toContain("Connect Gmail");
  expect(html).not.toContain("Interview invitation");
  expect(html).not.toContain("Sync now");
});
