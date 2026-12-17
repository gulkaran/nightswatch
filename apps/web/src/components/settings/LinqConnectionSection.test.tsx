import { AppSettingsSchema, type LinqConnectionConfig } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LinqConnectionSection } from "./LinqConnectionSection";
import { NotificationsSettingsPage } from "./NotificationsSettingsPage";

function renderSettings(linq: Partial<LinqConnectionConfig>) {
  const settings = AppSettingsSchema.parse({
    updatedAt: "2026-12-16T10:00:00Z",
    connections: { linq },
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <LinqConnectionSection
        linq={settings.connections.linq}
        keySaved
        isSaving={false}
        onChange={() => {}}
      />
      <NotificationsSettingsPage
        settings={settings}
        isSaving={false}
        onOpenLinq={() => {}}
        onUpdateSettings={() => {}}
      />
    </QueryClientProvider>,
  );
}

it("offers setup and all six preferences without a verified line", () => {
  const html = renderSettings({});
  expect(html).toContain("Already have an account");
  expect(html).toContain("New to Linq");
  expect(html).toContain('type="password"');
  expect(html).toContain("Set up Linq");
  for (const label of [
    "Interview",
    "Possible offer",
    "Assessment",
    "Rejection",
    "Needs review",
    "Application needs your input",
  ]) {
    expect(html).toContain(`aria-label="${label}"`);
  }
  expect(html).not.toContain("Generate pairing code");
  expect(html).not.toContain("Raven.vcf");
});

it("offers a same-origin contact after testing and only sends messages after pairing", () => {
  const line = { enabled: true, status: "connected", senderPhoneNumber: "+15550102030" } as const;
  const tested = renderSettings(line);
  expect(tested).toContain('href="/api/connections/linq/raven.vcf"');
  expect(tested).toContain("Generate pairing code");
  const restricted = renderSettings({
    ...line,
    status: "disconnected",
    recipientHandle: "+15550102031",
  });
  expect(restricted).toContain("Not paired");
  expect(restricted).not.toContain("Not tested");
  expect(tested).not.toContain("Send Test Message");
  const paired = renderSettings({
    ...line,
    chatId: "chat",
    pairedAt: "2026-12-16T10:00:00Z",
    recipientHandle: "+15550102031",
  });
  expect(paired).toContain("+15550102031");
  expect(paired).toContain("Send Test Message");
  expect(paired).not.toContain("Generate pairing code");
  expect(paired).not.toContain("Set up Linq");
});
