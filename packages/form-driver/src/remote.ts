import type { AnswerAsset, FillReport, FormField, SourceId } from "@nightswatch/shared";
import { type ActuatorBridge, type FileRef, bridgeActuator } from "./actuator.js";
import { type PageBlocker, detectBlocker } from "./blockers.js";
import {
  BOARD_LAYOUTS,
  type BoardLayout,
  type VerificationCodePrompt,
  detectVerificationCode,
  isConfirmed,
} from "./boards.js";
import { extract } from "./extract.js";
import { type DraftGaps, type PlannedField, fill } from "./fill.js";
import { type RepeatingSectionCounts, expandRepeatingSections } from "./repeating.js";

/**
 * Entry points for a driver outside the page, such as the Submit Runner. Each takes and returns
 * only serializable values, and the driver's own hands come in through two page globals: the
 * bridge for trusted input and the drafter for fields Prepare never saw.
 */
export const BRIDGE_GLOBAL = "__nightswatchBridge";
export const DRAFT_GLOBAL = "__nightswatchDraft";

function layoutFor(source: SourceId): BoardLayout {
  const layout = BOARD_LAYOUTS[source];
  if (!layout) {
    throw new Error(`The Form Driver has no layout for ${source}`);
  }
  return layout;
}

function pageGlobal<T>(name: string): T {
  const value = (globalThis as Record<string, unknown>)[name];
  if (typeof value !== "function") {
    throw new Error(`The page has no ${name}`);
  }
  return value as T;
}

/** What the page shows now: a blocker, the board's form with its fields, or neither yet. */
export interface FormProbe {
  blocker: PageBlocker | null;
  fields: FormField[] | null;
}

export function probeForm(source: SourceId): FormProbe {
  return {
    blocker: detectBlocker(document),
    fields: extract(document, layoutFor(source))?.fields.map((entry) => entry.field) ?? null,
  };
}

/** A file the driver attaches by name; it holds the bytes, so none cross into the page. */
export type RemoteFiles = Partial<Record<AnswerAsset, { name: string; type: string }>>;

/** Fills the board's form until stable, acting through the bridge and drafting through the page. */
export async function fillThroughBridge(input: {
  source: SourceId;
  fields: PlannedField[];
  files: RemoteFiles;
  repeatingCounts?: RepeatingSectionCounts;
}): Promise<FillReport | null> {
  const layout = layoutFor(input.source);
  if (input.repeatingCounts) {
    await expandRepeatingSections(document, layout, input.repeatingCounts);
  }
  const files: Partial<Record<AnswerAsset, FileRef>> = {};
  for (const [asset, file] of Object.entries(input.files) as [
    AnswerAsset,
    { name: string; type: string },
  ][]) {
    files[asset] = { name: file.name, type: file.type, bytes: new Uint8Array() };
  }
  return fill({
    doc: document,
    layout,
    fields: input.fields,
    actuator: bridgeActuator(pageGlobal<ActuatorBridge>(BRIDGE_GLOBAL)),
    files,
    draft: pageGlobal<DraftGaps>(DRAFT_GLOBAL),
  });
}

/** Whether the page confirms the employer received the application, shows a blocker, or asks for a verification code. */
export interface ConfirmationProbe {
  confirmed: boolean;
  blocker: PageBlocker | null;
  verificationCode: VerificationCodePrompt | null;
}

export function probeConfirmation(source: SourceId): ConfirmationProbe {
  const layout = layoutFor(source);
  return {
    confirmed: isConfirmed(document, layout),
    blocker: detectBlocker(document),
    verificationCode: detectVerificationCode(document, layout),
  };
}
