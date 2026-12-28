import {
  type AnswerAsset,
  type AnswerValue,
  type FieldAnswer,
  type FieldFillReport,
  type FieldOption,
  type FillReport,
  type FormField,
  describeAnswerMismatch,
} from "@nightswatch/shared";
import type { Actuator, FileRef } from "./actuator.js";
import type { BoardLayout } from "./boards.js";
import { isRendered, queryAllDeep, sleep, waitUntil } from "./dom.js";
import { type PageField, type PageForm, extract, widgetAnchor } from "./extract.js";
import { type ReconciledField, type Reconciliation, reconcile } from "./reconcile.js";
import { answersMatch } from "./values.js";
import {
  type AdapterEnv,
  DEFAULT_TIMING,
  MAX_STATIC_OPTIONS,
  type Timing,
  adapterFor,
  listOptions,
} from "./widgets.js";

/** One stored field of the application and its answer, as Prepare left it. */
export interface PlannedField {
  field: FormField;
  answer: FieldAnswer;
}

/** Drafts answers for fields the page shows that the plan has no entry for. */
export type DraftGaps = (
  gaps: FormField[],
) => Promise<readonly { key: string; answer: FieldAnswer }[]>;

/** The fill walk, for a caller that shows it: each field before it fills and once it is read back. */
export type FillStep =
  | { phase: "start"; field: FormField; anchor: HTMLElement }
  | { phase: "done"; field: FormField; anchor: HTMLElement; report: FieldFillReport };

export interface FillPlan {
  /** The frame's document that renders the application form. */
  doc: Document;
  layout: BoardLayout;
  fields: readonly PlannedField[];
  actuator: Actuator;
  files?: Partial<Record<AnswerAsset, FileRef>>;
  /** Resolve new fields and, when requested, retry previously unresolved answers. */
  draft?: DraftGaps;
  draftUnresolved?: boolean;
  /** A second pass can leave earlier writes and manual edits alone, still reporting every field. */
  shouldFill?: (entry: ReconciledField) => boolean;
  /** The most fill rounds to run while new fields keep appearing. Defaults to 5. */
  maxPasses?: number;
  timing?: Partial<Timing>;
  /** Shows the walk. A promise it returns holds the walk until it settles, to pace it for the eye. */
  onStep?: (step: FillStep) => void | Promise<void>;
}

const DEFAULT_MAX_PASSES = 5;

/** What writing one field did. A refusal means the page offered nothing that answers the value. */
type WriteOutcome =
  | { kind: "skipped" }
  | { kind: "written" }
  | { kind: "refused"; reason: string; offered?: FieldOption[] }
  | { kind: "failed"; reason: string };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function write(
  entry: ReconciledField,
  answer: FieldAnswer | undefined,
  env: AdapterEnv,
  actuator: Actuator,
): Promise<WriteOutcome> {
  if (!answer || answer.value === null) {
    return { kind: "skipped" };
  }
  const problem = describeAnswerMismatch(entry.field, answer.value);
  if (problem) {
    return { kind: "refused", reason: problem };
  }
  try {
    const result = await adapterFor(entry.page.widget, entry.field, env).write(
      answer.value,
      actuator,
    );
    return result.ok
      ? { kind: "written" }
      : { kind: "refused", reason: result.reason, offered: result.offered };
  } catch (error) {
    return { kind: "failed", reason: message(error) };
  }
}

function report(
  entry: ReconciledField,
  answer: FieldAnswer | undefined,
  outcome: WriteOutcome | undefined,
  env: AdapterEnv,
  note: string | null,
): FieldFillReport {
  let observed: AnswerValue | null = null;
  let readError: string | null = null;
  const readEnv =
    answer?.value?.kind === "phone" ? { ...env, phoneRegion: answer.value.region } : env;
  try {
    observed = adapterFor(entry.page.widget, entry.field, readEnv).read();
  } catch (error) {
    readError = `Reading the field failed: ${message(error)}`;
  }
  const expected = answer?.value ?? null;
  const base = { field: entry.field, expected, observed };

  if (!answer || answer.status === "unresolved") {
    return {
      ...base,
      status: "unresolved",
      detail: note ?? (entry.gap ? "Prepare never saw this field" : "The field has no answer yet"),
    };
  }
  if (outcome?.kind === "refused") {
    return { ...base, status: "unresolved", detail: outcome.reason };
  }
  if (expected === null) {
    // An unticked lone checkbox is blank: it submits nothing.
    const blank =
      observed === null ||
      (entry.page.widget.kind === "checkbox_group" &&
        observed.kind === "boolean" &&
        !observed.value);
    return blank
      ? { ...base, status: "verified", detail: null }
      : { ...base, status: "mismatch", detail: "The page holds a value nobody chose" };
  }
  if (answersMatch(expected, observed, entry.field)) {
    return { ...base, status: "verified", detail: null };
  }
  const detail =
    outcome === undefined
      ? "The field appeared after the last fill round"
      : outcome.kind === "failed"
        ? `Filling the field failed: ${outcome.reason}`
        : readError;
  return { ...base, status: "mismatch", detail };
}

/**
 * Fills one frame's application form until it is stable: fill every field, re-read the page, and
 * fill the fields the writes revealed (an "If your school isn't listed" box after "Other"), up to
 * the pass cap. Gaps are drafted through `plan.draft`. Every field the page renders ends with a
 * status from a final read; one field failing never stops the rest. Null when this frame doesn't
 * render the board's form.
 */
export async function fill(plan: FillPlan): Promise<FillReport | null> {
  const env: AdapterEnv = {
    files: plan.files ?? {},
    timing: { ...DEFAULT_TIMING, ...plan.timing },
  };
  const maxPasses = Math.max(1, plan.maxPasses ?? DEFAULT_MAX_PASSES);
  const schema = plan.fields.map((entry) => entry.field);
  const answers = new Map(plan.fields.map((entry) => [entry.field.key, entry.answer]));
  const outcomes = new Map<string, { outcome: WriteOutcome; anchor: HTMLElement }>();
  const drafted = new Map<string, FormField["kind"]>();
  const notes = new Map<string, string>();
  const outcomeOf = (key: string) => outcomes.get(key)?.outcome;
  const isSettled = (entry: ReconciledField) => {
    const recorded = outcomes.get(entry.field.key);
    if (!recorded) return false;
    if (entry.field.kind === "file" && recorded.outcome.kind === "written") return true;
    return recorded.anchor.isConnected && recorded.anchor === widgetAnchor(entry.page.widget);
  };

  /**
   * A gap needs a draft when the plan has no answer for it, or holds one of a kind the page's
   * field can't take, such as a phone answer for the plain text box Ashby renders.
   */
  const needsDraft = (entry: ReconciledField) => {
    if (drafted.get(entry.field.key) === entry.field.kind) {
      return false;
    }
    const answer = answers.get(entry.field.key);
    if (
      plan.layout.generic &&
      plan.draftUnresolved &&
      answer?.origin !== "user" &&
      entry.field.kind !== "file"
    )
      return true;
    if (plan.draftUnresolved && answer?.status === "unresolved") return true;
    if (!entry.gap) return false;
    const value = answer?.value;
    return (
      value === undefined || (value !== null && describeAnswerMismatch(entry.field, value) !== null)
    );
  };
  const draftFields = async (gaps: FormField[]) => {
    if (!plan.draft || gaps.length === 0) {
      return;
    }
    const keys = new Set(gaps.map((field) => field.key));
    for (const field of gaps) {
      drafted.set(field.key, field.kind);
      const index = schema.findIndex((existing) => existing.key === field.key);
      if (index >= 0 && schema[index]?.kind !== field.kind) {
        schema[index] = field;
      }
    }
    try {
      for (const { key, answer } of await plan.draft(gaps)) {
        if (keys.has(key)) {
          answers.set(key, answer);
        }
      }
    } catch (error) {
      for (const key of keys) {
        notes.set(key, `Drafting the field failed: ${message(error)}`);
      }
    }
  };

  const probeStaticComboboxes = async (pending: readonly ReconciledField[], redraft: boolean) => {
    if (!plan.draft) return;
    const discovered: ReconciledField[] = [];
    for (const entry of pending) {
      if (
        entry.page.widget.kind !== "combobox" ||
        entry.field.kind !== "single_choice" ||
        entry.field.options.mode !== "search" ||
        entry.field.source === "api" ||
        listed.has(entry.field.key)
      ) {
        continue;
      }
      const answer = answers.get(entry.field.key);
      const refreshSearch =
        plan.draftUnresolved && answer?.origin === "ai" && answer.value?.kind === "search_choice";
      if (answer?.origin === "user" || (answer && answer.status !== "unresolved" && !refreshSearch))
        continue;
      let options: FieldOption[] = [];
      try {
        options = await listOptions(entry.page.widget, plan.actuator, env.timing);
      } catch {
        options = [];
      }
      listed.set(entry.field.key, options);
      if (options.length > 0 && options.length <= MAX_STATIC_OPTIONS) {
        entry.field = { ...entry.field, options: { mode: "static", options } };
        const index = schema.findIndex((field) => field.key === entry.field.key);
        if (index >= 0) schema[index] = entry.field;
        else schema.push(entry.field);
        answers.delete(entry.field.key);
        drafted.delete(entry.field.key);
        discovered.push(entry);
      }
    }
    if (redraft && discovered.length > 0) {
      await draftFields(discovered.map((entry) => entry.field));
    }
  };

  const draftGaps = async (pending: readonly ReconciledField[]) => {
    if (!plan.layout.generic) {
      await probeStaticComboboxes(pending, false);
    }
    const gaps = pending.filter(needsDraft);
    for (const entry of gaps) {
      const live = entry.page.field;
      if (live.helpText) entry.field = { ...entry.field, helpText: live.helpText };
      if (
        plan.draft &&
        live.key === entry.field.key &&
        entry.field.options?.mode === "search" &&
        live.options?.mode === "static"
      ) {
        entry.field = { ...live, required: entry.field.required };
        const index = schema.findIndex((field) => field.key === live.key);
        if (index >= 0) schema[index] = entry.field;
      }
    }
    await draftFields(gaps.map((entry) => entry.field));
    if (plan.layout.generic) {
      await probeStaticComboboxes(pending, true);
    }
  };

  const step = async (event: FillStep) => {
    try {
      await plan.onStep?.(event);
    } catch {
      // The walk is a view of the fill; a failing view never stops it.
    }
  };

  /** Preserve popup options across the confirming read, after the menu closes. */
  const listed = new Map<string, FieldOption[]>();
  const withOptions = async (entry: PageField): Promise<PageField> => {
    const { field, widget } = entry;
    if (
      field.kind !== "single_choice" ||
      (widget.kind !== "list_button" && widget.kind !== "combobox")
    ) {
      return entry;
    }
    let options = listed.get(field.key);
    if (!options) {
      if (widget.kind === "combobox") {
        if (
          widget.input.matches(
            'input:is([aria-autocomplete="list"], [aria-autocomplete="both"]):not([readonly])',
          )
        )
          return entry;
        const answer = answers.get(field.key);
        const refresh =
          plan.draftUnresolved &&
          answer?.origin !== "user" &&
          answer?.value?.kind === "search_choice";
        if (!plan.layout.generic || !plan.draft || (answer?.value && !refresh)) return entry;
      }
      try {
        options = await listOptions(widget, plan.actuator, env.timing);
      } catch {
        // The field stays a search, which a drafted label can still answer.
        options = [];
      }
      listed.set(field.key, options);
    }
    return options.length > 0
      ? { ...entry, field: { ...field, options: { mode: "static", options } } }
      : entry;
  };
  const read = async (): Promise<PageForm | null> => {
    const page = extract(plan.doc, plan.layout);
    if (!page) {
      return null;
    }
    const fields: PageField[] = [];
    for (const entry of page.fields) {
      fields.push(await withOptions(entry));
    }
    return { ...page, fields };
  };

  const fillEntry = async (entry: ReconciledField) => {
    const key = entry.field.key;
    const anchor = widgetAnchor(entry.page.widget);
    if (plan.shouldFill && !plan.shouldFill(entry)) {
      outcomes.set(key, { outcome: { kind: "skipped" }, anchor });
      return;
    }
    await step({ phase: "start", field: entry.field, anchor });
    let outcome = await write(entry, answers.get(key), env, plan.actuator);
    if (
      outcome.kind === "refused" &&
      outcome.offered &&
      outcome.offered.length > 0 &&
      outcome.offered.length <= MAX_STATIC_OPTIONS &&
      (plan.layout.generic ||
        entry.page.widget.kind === "prompt" ||
        entry.page.widget.kind === "combobox") &&
      plan.draft &&
      entry.field.kind === "single_choice" &&
      entry.field.options.mode === "search" &&
      answers.get(key)?.origin !== "user"
    ) {
      listed.set(key, outcome.offered);
      entry.field = { ...entry.field, options: { mode: "static", options: outcome.offered } };
      const index = schema.findIndex((field) => field.key === key);
      if (index >= 0) schema[index] = entry.field;
      else schema.push(entry.field);
      answers.delete(key);
      drafted.delete(key);
      await draftFields([entry.field]);
      if (!plan.shouldFill || plan.shouldFill(entry))
        outcome = await write(entry, answers.get(key), env, plan.actuator);
    }
    outcomes.set(key, { outcome, anchor });
    await step({
      phase: "done",
      field: entry.field,
      anchor,
      report: report(entry, answers.get(key), outcome, env, notes.get(key) ?? null),
    });
  };

  let form: PageForm | null = await read();
  if (!form) {
    return null;
  }
  const frameUrl = form.frameUrl;
  const reconcileOptions = { aliases: plan.layout.generic === true };
  let passes = 0;
  for (;;) {
    const pending = reconcile(schema, form.fields, reconcileOptions).fields.filter(
      (entry) => !isSettled(entry),
    );
    if (pending.length === 0 || passes === maxPasses) {
      break;
    }
    passes += 1;
    await draftGaps(pending);
    const files = pending.filter((entry) => entry.page.widget.kind === "file");
    for (const entry of files) await fillEntry(entry);
    let others = pending.filter((entry) => entry.page.widget.kind !== "file");
    if (others.length && files.some((entry) => outcomeOf(entry.field.key)?.kind === "written")) {
      // Resume parsers can disable, clear or replace the controls we just enumerated.
      await sleep(env.timing.quietMs);
      await waitUntil(
        () =>
          others.every(
            ({ page }) => !widgetAnchor(page.widget).matches(':disabled,[aria-disabled="true"]'),
          ),
        env.timing,
      );
      const refreshed = await read();
      others = reconcile(schema, refreshed?.fields ?? [], reconcileOptions).fields.filter(
        (entry) => entry.page.widget.kind !== "file" && !isSettled(entry),
      );
      await draftGaps(others);
    }
    const hasVisibleSpinner = () =>
      queryAllDeep(plan.doc, '[aria-busy="true"], .inline-spinner--loading').some(isRendered);
    for (const entry of others) {
      if (!widgetAnchor(entry.page.widget).isConnected) {
        await sleep(env.timing.quietMs);
        if (hasVisibleSpinner()) {
          await waitUntil(() => !hasVisibleSpinner(), env.timing);
        }
        break;
      }
      await fillEntry(entry);
    }
    form = (await read()) ?? { frameUrl, fields: [] };
  }

  // The confirming read: a later write can reset an earlier field, or hide a conditional one.
  const final = reconcile(schema, form.fields, reconcileOptions);
  return {
    frameUrl,
    passes,
    stable: final.fields.every((entry) => isSettled(entry)),
    fields: reportFields(final, answers, outcomeOf, env, notes),
  };
}

/** Every field the page renders, read back, then each answered field the page doesn't render. */
function reportFields(
  final: Reconciliation,
  answers: ReadonlyMap<string, FieldAnswer>,
  outcomeOf: (key: string) => WriteOutcome | undefined,
  env: AdapterEnv,
  notes: ReadonlyMap<string, string>,
): FieldFillReport[] {
  const fields = final.fields.map((entry) =>
    report(
      entry,
      answers.get(entry.field.key),
      outcomeOf(entry.field.key),
      env,
      notes.get(entry.field.key) ?? null,
    ),
  );
  for (const field of final.absent) {
    const expected = answers.get(field.key)?.value ?? null;
    if (expected !== null) {
      fields.push({
        field,
        status: "missing",
        expected,
        observed: null,
        detail: "The page doesn't render this field",
      });
    }
  }
  return fields;
}

export type ProbePageFieldsPlan = Pick<
  FillPlan,
  "doc" | "layout" | "fields" | "actuator" | "timing"
>;

/**
 * Reconciles the rendered form against the stored plan and returns only fields that need
 * profile resolution or drafting, probing closed non-API comboboxes and list buttons for static
 * options without touching ready stored schemas.
 */
export async function probePageFields(plan: ProbePageFieldsPlan): Promise<FormField[]> {
  const form = extract(plan.doc, plan.layout);
  if (!form) {
    return [];
  }
  const timing: Timing = { ...DEFAULT_TIMING, ...plan.timing };
  const answers = new Map(plan.fields.map((entry) => [entry.field.key, entry.answer]));
  const reconciled = reconcile(
    plan.fields.map((entry) => entry.field),
    form.fields,
    { aliases: plan.layout.generic === true },
  );
  const result: FormField[] = [];
  for (const entry of reconciled.fields) {
    const existing = answers.get(entry.field.key);
    const needsResolve =
      entry.gap ||
      !existing ||
      existing.status === "unresolved" ||
      (plan.layout.generic === true && existing.origin !== "user" && entry.field.kind !== "file") ||
      (existing.origin === "ai" && existing.value?.kind === "search_choice");
    if (!needsResolve) {
      continue;
    }
    let field =
      !entry.field.helpText && entry.page.field.helpText
        ? { ...entry.field, helpText: entry.page.field.helpText }
        : entry.field;
    if (
      field.kind === "single_choice" &&
      field.options.mode === "search" &&
      field.source !== "api" &&
      (entry.page.widget.kind === "combobox" || entry.page.widget.kind === "list_button")
    ) {
      let options: FieldOption[] = [];
      try {
        options = await listOptions(entry.page.widget, plan.actuator, timing);
      } catch {
        options = [];
      }
      if (options.length > 0 && options.length <= MAX_STATIC_OPTIONS) {
        field = { ...field, options: { mode: "static", options } };
      }
    }
    result.push({ ...field, source: "page" });
  }
  return result;
}

/** What `check` reads a field against: the plan without the hands or the walk. */
export type CheckPlan = Pick<FillPlan, "doc" | "layout" | "fields" | "files">;

/**
 * Reads every field this frame renders and reports it against the plan's answers, writing
 * nothing: the form's state before a fill, after a person edits it, or as it is submitted. Null
 * when this frame doesn't render the board's form.
 */
export function check(plan: CheckPlan): FillReport | null {
  const form = extract(plan.doc, plan.layout);
  if (!form) {
    return null;
  }
  const env: AdapterEnv = { files: plan.files ?? {}, timing: DEFAULT_TIMING };
  const answers = new Map(plan.fields.map((entry) => [entry.field.key, entry.answer]));
  const final = reconcile(
    plan.fields.map((entry) => entry.field),
    form.fields,
    { aliases: plan.layout.generic === true },
  );
  // Nothing is written, so a field holding another value holds the page's own.
  const unwritten: WriteOutcome = { kind: "skipped" };
  return {
    frameUrl: form.frameUrl,
    passes: 0,
    stable: true,
    fields: reportFields(final, answers, () => unwritten, env, new Map()),
  };
}
