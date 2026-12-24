import {
  type ApplicationSummary,
  type AttentionSnapshot,
  type NightswatchDesktop,
  type UpdateState,
  nextApplicationAction,
} from "@nightswatch/shared";
import { useEffect, useState } from "react";

declare global {
  interface Window {
    nightswatchDesktop?: NightswatchDesktop;
  }
}

/** True in the macOS app, where the page draws under the window's traffic lights. */
export const insetTitleBar =
  typeof window !== "undefined" && window.nightswatchDesktop?.titleBar === "inset";

/** The embedded browser, present only in a macOS app build that ships it. */
export function desktopBrowser() {
  return typeof window === "undefined" ? undefined : window.nightswatchDesktop?.browser;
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

export function useDesktopUpdate() {
  const desktop = typeof window === "undefined" ? undefined : window.nightswatchDesktop;
  const [state, setState] = useState<UpdateState>({ kind: "disabled" });
  useEffect(() => {
    if (!desktop) return;
    let pending = true;
    const unsubscribe = desktop.onUpdateState((next) => {
      pending = false;
      setState(next);
    });
    void desktop.getUpdateState().then((initial) => {
      if (pending) setState(initial);
    });
    return () => {
      pending = false;
      unsubscribe();
    };
  }, [desktop]);
  return { state, onUpdate: () => desktop?.installUpdate() };
}
