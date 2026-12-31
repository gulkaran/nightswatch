import type {
  BrowserApplicationContext,
  BrowserBlocker,
  FieldAnswer,
  FillReport,
  FormField,
  SourceId,
} from "@nightswatch/shared";
import { Directory, File, Paths } from "expo-file-system";
import type { MobileApiClient } from "./api";

const RECORDED_SOURCES = new Set<SourceId>(["greenhouse", "lever", "ashby", "workable", "workday"]);
const MAX_DRAFT_ROUNDS = 2;

export interface MobileFrameRunner {
  runInFrames(
    functionBody: string,
    argsJson: string,
    includeCrossOrigin: boolean,
  ): Promise<string[]>;
}

export interface MobileAutofillProgress {
  phase: "autofilling" | "drafting";
  filledCount: number;
  totalCount: number;
  pendingDraftCount: number;
}

export interface MobileAutofillOutcome {
  filledCount: number;
  totalCount: number;
  missingRequiredCount: number;
  blocker: BrowserBlocker | null;
  confirmed: boolean;
  resumeSavedToFiles: string | null;
  reports: FillReport[];
}

interface ProbePayload {
  blocker: BrowserBlocker | null;
  confirmed: boolean;
}

const PROBE_FRAME_BODY = `
  const args = JSON.parse(payload);
  const d = globalThis.NightswatchFormDriver;
  if (!d) return JSON.stringify({ blocker: null, confirmed: false });
  const layout = d.layoutForSource(args.source);
  const pageBlocker = d.detectBlocker(document);
  const vc = d.detectVerificationCode(document, layout);
  return JSON.stringify({
    blocker: pageBlocker || (vc ? { kind: "verification_code", detail: vc.detail } : null),
    confirmed: d.isConfirmed(document, layout),
  });
`;

const EXPAND_REPEATING_BODY = `
  const args = JSON.parse(payload);
  const d = globalThis.NightswatchFormDriver;
  if (!d || typeof d.expandRepeatingSections !== "function") return JSON.stringify(0);
  const layout = d.layoutForSource(args.source);
  const added = await d.expandRepeatingSections(document, layout, args.counts);
  return JSON.stringify(added);
`;

const PROBE_FIELDS_BODY = `
  const args = JSON.parse(payload);
  const d = globalThis.NightswatchFormDriver;
  if (!d) return JSON.stringify([]);
  const layout = d.layoutForSource(args.source);
  const fields = await d.probePageFields({
    doc: document,
    layout,
    fields: args.planned,
    actuator: d.domActuator(),
  });
  return JSON.stringify(fields);
`;

const FILL_FRAME_BODY = `
  const args = JSON.parse(payload);
  const d = globalThis.NightswatchFormDriver;
  if (!d) return JSON.stringify(null);
  const layout = d.layoutForSource(args.source);
  const files = {};
  if (args.resume) {
    const raw = atob(args.resume.base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    files.tailored_resume = { name: args.resume.name, type: args.resume.type, bytes };
  }
  const report = await d.fill({
    doc: document,
    layout,
    fields: args.planned,
    actuator: d.domActuator(),
    files,
    draft: async () => [],
  });
  return JSON.stringify(report);
`;

export function summarizeMobileFillReports(reports: readonly FillReport[]): {
  filledCount: number;
  totalCount: number;
  missingRequiredCount: number;
  hasUnverifiedFile: boolean;
} {
  const byKey = new Map<string, FillReport["fields"][number]>();
  for (const report of reports) {
    for (const entry of report.fields) {
      if (entry.status === "missing") continue;
      byKey.set(entry.field.key, entry);
    }
  }
  let filledCount = 0;
  let missingRequiredCount = 0;
  let hasUnverifiedFile = false;
  for (const entry of byKey.values()) {
    if (entry.status === "verified") {
      filledCount += 1;
    } else {
      if (entry.field.required) missingRequiredCount += 1;
      if (entry.field.kind === "file") hasUnverifiedFile = true;
    }
  }
  return { filledCount, totalCount: byKey.size, missingRequiredCount, hasUnverifiedFile };
}

export async function saveResumeToDocuments(options: {
  client: MobileApiClient;
  resumeUrl: string;
  fileName: string;
}): Promise<string | null> {
  try {
    const folder = new Directory(Paths.document, "Nightswatch");
    folder.create({ intermediates: true, idempotent: true });
    const fullUrl = options.resumeUrl.startsWith("http")
      ? options.resumeUrl
      : `${options.client.serverUrl}${options.resumeUrl}`;
    const saved = await File.downloadFileAsync(fullUrl, new File(folder, options.fileName), {
      headers: options.client.buildAuthorizedHeaders(),
      idempotent: true,
    });
    return saved.uri;
  } catch {
    return null;
  }
}

async function probeFrames(runner: MobileFrameRunner, source: SourceId): Promise<ProbePayload> {
  const rawResults = await runner.runInFrames(
    PROBE_FRAME_BODY,
    JSON.stringify({ source }),
    RECORDED_SOURCES.has(source),
  );
  let blocker: BrowserBlocker | null = null;
  let confirmed = false;
  for (const raw of rawResults) {
    try {
      const parsed = JSON.parse(raw) as ProbePayload;
      if (!blocker && parsed.blocker) blocker = parsed.blocker;
      if (parsed.confirmed) confirmed = true;
    } catch {
      // Ignore malformed frame reply.
    }
  }
  return { blocker, confirmed };
}

async function probeFieldsToResolve(
  runner: MobileFrameRunner,
  source: SourceId,
  planned: ReadonlyArray<{ field: FormField; answer: FieldAnswer }>,
): Promise<FormField[]> {
  const rawResults = await runner.runInFrames(
    PROBE_FIELDS_BODY,
    JSON.stringify({ source, planned }),
    RECORDED_SOURCES.has(source),
  );
  const fields: FormField[] = [];
  const seen = new Set<string>();
  for (const raw of rawResults) {
    try {
      const parsed = JSON.parse(raw) as FormField[];
      for (const field of parsed ?? []) {
        if (!seen.has(field.key)) {
          seen.add(field.key);
          fields.push(field);
        }
      }
    } catch {}
  }
  return fields;
}

export async function runBestEffortMobileAutofill(options: {
  client: MobileApiClient;
  runner: MobileFrameRunner;
  applicationId: string;
  onProgress?: (progress: MobileAutofillProgress) => void;
  saveFallbackPdf?: (context: BrowserApplicationContext) => Promise<string | null>;
}): Promise<MobileAutofillOutcome> {
  const { client, runner, applicationId, onProgress } = options;
  const context = await client.getBrowserContext(applicationId);
  const includeCrossOrigin = RECORDED_SOURCES.has(context.source);

  onProgress?.({ phase: "autofilling", filledCount: 0, totalCount: 0, pendingDraftCount: 0 });

  const resumeBase64 =
    context.resumeUrl && context.resumeFileName
      ? await client.fetchResumeBase64(context.resumeUrl).catch(() => null)
      : null;
  const resume =
    resumeBase64 && context.resumeFileName
      ? { name: context.resumeFileName, type: "application/pdf", base64: resumeBase64 }
      : null;

  const initialProbe = await probeFrames(runner, context.source);
  if (initialProbe.confirmed) {
    return {
      filledCount: 0,
      totalCount: 0,
      missingRequiredCount: 0,
      blocker: null,
      confirmed: true,
      resumeSavedToFiles: null,
      reports: [],
    };
  }

  const storedByKey = new Map(context.application.fields.map((entry) => [entry.field.key, entry]));
  const toPlanned = () => [...storedByKey.values()].map(({ field, answer }) => ({ field, answer }));

  const repeatingCounts = {
    employment: context.employmentCount ?? 0,
    education: context.educationCount ?? 0,
  };
  if (repeatingCounts.employment > 1 || repeatingCounts.education > 1) {
    await runner
      .runInFrames(
        EXPAND_REPEATING_BODY,
        JSON.stringify({ source: context.source, counts: repeatingCounts }),
        includeCrossOrigin,
      )
      .catch(() => {});
  }

  const pageFieldsByKey = new Map<string, FormField>();
  let pendingAiKeys: string[] = [];
  if (context.application.status !== "submitted") {
    const fieldsToResolve = await probeFieldsToResolve(runner, context.source, toPlanned());
    for (const field of fieldsToResolve) {
      pageFieldsByKey.set(field.key, field);
    }
    if (fieldsToResolve.length > 0) {
      try {
        const resolved = await client.resolveBrowserProfile(applicationId, fieldsToResolve);
        for (const entry of resolved.fields) {
          storedByKey.set(entry.field.key, entry);
        }
        pendingAiKeys = resolved.pendingAiKeys;
      } catch {}
    }
  }

  const runFillPass = async (): Promise<FillReport[]> => {
    const planned = toPlanned();
    const rawResults = await runner.runInFrames(
      FILL_FRAME_BODY,
      JSON.stringify({ source: context.source, planned, resume }),
      includeCrossOrigin,
    );
    const reports: FillReport[] = [];
    for (const raw of rawResults) {
      try {
        const parsed = JSON.parse(raw) as FillReport | null;
        if (parsed) reports.push(parsed);
      } catch {
        // Ignore non-JSON frame output.
      }
    }
    return reports;
  };

  let reports = await runFillPass();

  for (let round = 0; round < MAX_DRAFT_ROUNDS; round += 1) {
    const toDraft: FormField[] = [];
    for (const key of pendingAiKeys) {
      const entry = storedByKey.get(key);
      if (entry && entry.answer.origin !== null) continue;
      const field = entry?.field ?? pageFieldsByKey.get(key);
      if (field) {
        toDraft.push({ ...field, source: "page" });
      }
    }
    if (toDraft.length > 0) {
      const partial = summarizeMobileFillReports(reports);
      onProgress?.({
        phase: "drafting",
        filledCount: partial.filledCount,
        totalCount: partial.totalCount,
        pendingDraftCount: toDraft.length,
      });

      try {
        const drafted = await client.draftBrowserFields(applicationId, toDraft);
        for (const entry of drafted.fields) {
          storedByKey.set(entry.field.key, entry);
        }
        reports = await runFillPass();
      } catch {
        break;
      }
      pendingAiKeys = [];
    }

    if (context.application.status === "submitted") break;
    const nextFields = await probeFieldsToResolve(runner, context.source, toPlanned());
    const newlyAppeared = nextFields.filter((field) => {
      const previous = pageFieldsByKey.get(field.key);
      return !previous || previous.kind !== field.kind;
    });
    if (newlyAppeared.length === 0) break;
    for (const field of newlyAppeared) {
      pageFieldsByKey.set(field.key, field);
    }
    try {
      const resolved = await client.resolveBrowserProfile(applicationId, newlyAppeared);
      for (const entry of resolved.fields) {
        storedByKey.set(entry.field.key, entry);
      }
      pendingAiKeys = resolved.pendingAiKeys;
      const anyReady = resolved.fields.some((entry) => entry.answer.status === "ready");
      if (anyReady) {
        reports = await runFillPass();
      }
      if (pendingAiKeys.length === 0 && !anyReady) {
        break;
      }
    } catch {
      break;
    }
  }

  const finalProbe = await probeFrames(runner, context.source);
  const summary = summarizeMobileFillReports(reports);

  let resumeSavedToFiles: string | null = null;
  if (summary.hasUnverifiedFile && context.resumeUrl && context.resumeFileName) {
    const saver =
      options.saveFallbackPdf ??
      ((ctx: BrowserApplicationContext) =>
        ctx.resumeUrl && ctx.resumeFileName
          ? saveResumeToDocuments({
              client,
              resumeUrl: ctx.resumeUrl,
              fileName: ctx.resumeFileName,
            })
          : Promise.resolve(null));
    const saved = await saver(context);
    if (saved) {
      resumeSavedToFiles = context.resumeFileName;
    }
  }

  return {
    filledCount: summary.filledCount,
    totalCount: summary.totalCount,
    missingRequiredCount: summary.missingRequiredCount,
    blocker: finalProbe.blocker,
    confirmed: finalProbe.confirmed,
    resumeSavedToFiles,
    reports,
  };
}
