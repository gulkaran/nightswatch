import {
  type ApplicationSummary,
  type AttentionSnapshot,
  type NightswatchDesktop,
  nextApplicationAction,
} from "@nightswatch/shared";

declare global {
  interface Window {
    nightswatchDesktop?: NightswatchDesktop;
  }
}

type AttentionApplication = Pick<
  ApplicationSummary,
  "id" | "company" | "title" | "source" | "status" | "needsInputReason"
>;

export function attentionSnapshot(needsInput: AttentionApplication[]): AttentionSnapshot {
  return {
    count: needsInput.length,
    ready: needsInput
      .filter(
        (app) =>
          app.needsInputReason === "review_before_submit" &&
          nextApplicationAction(app) === "submit",
      )
      .map(({ id, company, title }) => ({ id, company, title })),
  };
}
