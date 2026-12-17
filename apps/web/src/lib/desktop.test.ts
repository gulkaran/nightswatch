import { matchesSidebarCriteria } from "@/components/sidebar/AppSidebar";
import { expect, it } from "vitest";
import { attentionSnapshot } from "./desktop";

const application = {
  id: "ramp",
  company: "Ramp",
  title: "Engineer",
  source: "greenhouse",
  status: "needs_input",
  needsInputReason: "review_before_submit",
} as const;

it("counts assisted postings and blockers without calling them ready", () => {
  expect(
    attentionSnapshot([
      application,
      { ...application, id: "assisted", source: "gem" },
      { ...application, id: "retry", needsInputReason: "blocker_submission_error" },
      { ...application, id: "verification", needsInputReason: "blocker_verification_code" },
      { ...application, id: "missing", needsInputReason: "unresolved_fields" },
    ]),
  ).toEqual({ count: 5, ready: [{ id: "ramp", company: "Ramp", title: "Engineer" }] });
});

it("includes ready rows hidden by the sidebar company filter", () => {
  const needsInput = [
    application,
    {
      ...application,
      id: "other",
      company: "Other",
      needsInputReason: "unresolved_fields" as const,
    },
  ];
  const visible = needsInput.filter((app) =>
    matchesSidebarCriteria(
      app,
      "",
      { companies: ["Other"], statuses: [], source: [] },
      "needs_input",
    ),
  );
  expect(visible.map((app) => app.id)).toEqual(["other"]);
  expect(attentionSnapshot(needsInput)).toEqual({
    count: 2,
    ready: [{ id: "ramp", company: "Ramp", title: "Engineer" }],
  });
});
