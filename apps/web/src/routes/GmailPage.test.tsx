import { queryKeys } from "@/lib/api";
import { router } from "@/router";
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
    needsReview: false,
  };
  client.setQueryData([...queryKeys.gmail, gmail.email, gmail.imapHost, gmail.imapPort], {
    applications: [{ id: "app-1", company: "Acme", title: "Engineer", status: "interviewing" }],
    messages: [
      message,
      { ...message, id: "m2", applicationId: null, subject: "Please review", needsReview: true },
    ],
  });
  await instance.load();
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RouterProvider router={instance} />
    </QueryClientProvider>,
  );
}

it("opens the right Gmail account and preserves the full thread ID, keeping details collapsed", async () => {
  const html = await renderGmail("/gmail");
  expect(html).toContain("sam%2Bjobs%40example.com#all/ffffffffffffffff");
  expect(html).not.toContain("Thursday?");
  expect(html).not.toContain("Last sync");
  expect(html).toContain("/api/logos/acme.com");
  expect(html).toContain("Acme");
  expect(html).toContain("Interview invitation");
  expect(html).toContain("Needs review 1");
  expect(html).toContain('href="/apps/app-1"');
});

it("shows only linked messages when opened from the application", async () => {
  const html = await renderGmail("/gmail?applicationId=app-1");
  expect(html).toContain("Interview invitation");
  expect(html).not.toContain("Please review");
  expect(html).toContain("Show all applications");
});

it("hides cached mail and offers setup while the connection is disabled", async () => {
  const html = await renderGmail("/gmail", false);
  expect(html).toContain("Connect Gmail");
  expect(html).not.toContain("Interview invitation");
  expect(html).not.toContain("Sync now");
});
