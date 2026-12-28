import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/settings/ModelPickerPopover";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  createEvalDataset,
  deleteEvalDataset,
  fetchEvalDataset,
  queryKeys,
  runEvalDataset,
} from "@/lib/api";
import { countOf } from "@/lib/plural";
import type { EvalStage, EvalTargetOption } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { StageOrb } from "./EvalPrimitives";
import { RunsTable } from "./RunsTable";
import { EVAL_STAGES, EVAL_STAGE_META } from "./eval-meta";
import { useModelChoices } from "./use-model-choices";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

export function StagePicker({
  value,
  onChange,
}: {
  value: EvalStage;
  onChange: (stage: EvalStage) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {EVAL_STAGES.map((stage) => (
        <Button
          key={stage}
          aria-pressed={value === stage}
          size="sm"
          variant={value === stage ? "secondary" : "ghost"}
          onClick={() => onChange(stage)}
        >
          <StageOrb stage={stage} className="size-3.5" />
          {EVAL_STAGE_META[stage].label}
        </Button>
      ))}
    </div>
  );
}

export function NewDatasetDialog({
  initialStage,
  targetOptions,
  onClose,
}: {
  initialStage: EvalStage;
  targetOptions: readonly EvalTargetOption[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [stage, setStage] = useState(initialStage);
  const [name, setName] = useState("");
  const [source, setSource] = useState<"starter" | "applications">("starter");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const applications = targetOptions.filter(
    (option) =>
      option.kind === "application" && (stage !== "draft_answers" || option.hasFormFields),
  );
  const applicationIds = applications.map((app) => app.id).filter((id) => picked.has(id));
  const create = useMutation({
    mutationFn: () =>
      createEvalDataset({
        stage,
        source,
        name: name.trim() || undefined,
        applicationIds: source === "applications" ? applicationIds : undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      onClose();
    },
  });

  return (
    <Dialog label="New dataset" title="New dataset" onClose={onClose}>
      <form
        className="space-y-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Stage">
          <StagePicker value={stage} onChange={setStage} />
        </Field>
        <Field label="Name">
          <Input
            aria-label="Dataset name"
            value={name}
            maxLength={120}
            placeholder={EVAL_STAGE_META[stage].suiteName}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Source">
          <div className="flex gap-1">
            <Button
              size="sm"
              aria-pressed={source === "starter"}
              variant={source === "starter" ? "secondary" : "ghost"}
              onClick={() => setSource("starter")}
            >
              Starter benchmark suite
            </Button>
            <Button
              size="sm"
              aria-pressed={source === "applications"}
              variant={source === "applications" ? "secondary" : "ghost"}
              onClick={() => setSource("applications")}
            >
              From my applications
            </Button>
          </div>
        </Field>
        {source === "applications" ? (
          applications.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No prepared applications fit this stage yet.
            </p>
          ) : (
            <fieldset className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
              <legend className="sr-only">Applications</legend>
              {applications.map((app) => (
                <label
                  key={app.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-accent/60"
                >
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={picked.has(app.id)}
                    disabled={!picked.has(app.id) && applicationIds.length >= 20}
                    onChange={(event) => {
                      const next = new Set(picked);
                      if (event.target.checked) next.add(app.id);
                      else next.delete(app.id);
                      setPicked(next);
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{app.company}</span>
                    <span className="text-muted-foreground"> · {app.roleTitle}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )
        ) : null}
        {create.isError ? (
          <p role="alert" className="text-xs text-error-foreground">
            {create.error.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              create.isPending || (source === "applications" && applicationIds.length === 0)
            }
          >
            {create.isPending ? "Creating" : "Create dataset"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RunDatasetForm({
  datasetId,
  stage,
  onRunStarted,
}: {
  datasetId: string;
  stage: EvalStage;
  onRunStarted: (runId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { providers, stageRoute } = useModelChoices(stage);
  const [picked, setPicked] = useState<ModelPickerValue | null>(null);
  const [prompt, setPrompt] = useState("");
  const route = picked ?? stageRoute;
  const run = useMutation({
    mutationFn: () =>
      runEvalDataset(datasetId, {
        ...route,
        promptOverride: prompt.trim() || undefined,
        promptLabel: prompt.trim() ? "Custom prompt" : undefined,
      }),
    onSuccess: ({ run }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      onRunStarted(run.id);
    },
  });
  return (
    <section aria-label="Run dataset" className="space-y-2.5 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Run with</h3>
        {route ? (
          <ModelPickerPopover
            ariaLabel="Model for this run"
            value={route}
            providers={providers}
            onChange={setPicked}
          />
        ) : (
          <span className="text-xs text-muted-foreground">Connect a provider to run</span>
        )}
      </div>
      <Textarea
        aria-label="Prompt override"
        rows={3}
        value={prompt}
        placeholder="Optional prompt override. Leave empty to use the stage prompt."
        onChange={(event) => setPrompt(event.target.value)}
      />
      {run.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {run.error.message}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button size="sm" disabled={!route || run.isPending} onClick={() => run.mutate()}>
          <Play className="size-3" aria-hidden="true" />
          {run.isPending ? "Starting" : "Run dataset"}
        </Button>
      </div>
    </section>
  );
}

export function DatasetDetailDialog({
  datasetId,
  onClose,
  onOpenRun,
}: {
  datasetId: string;
  onClose: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.evalDataset(datasetId),
    queryFn: () => fetchEvalDataset(datasetId),
  });
  const remove = useMutation({
    mutationFn: () => deleteEvalDataset(datasetId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      onClose();
    },
  });
  const dataset = query.data?.dataset;
  return (
    <Dialog
      label="Dataset"
      size="lg"
      onClose={onClose}
      title={dataset?.name ?? "Dataset"}
      subtitle={
        dataset
          ? `${dataset.code} · v${dataset.version} · ${countOf(dataset.caseCount, "case")} · ${EVAL_STAGE_META[dataset.stage].label}`
          : null
      }
      actions={
        <Button
          variant="ghost"
          size="sm"
          disabled={remove.isPending || !dataset}
          onClick={() => {
            if (window.confirm("Delete this dataset and its runs?")) remove.mutate();
          }}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          Delete
        </Button>
      }
    >
      {query.data && dataset ? (
        <div className="space-y-5 p-5">
          {dataset.description ? (
            <p className="text-[13px] text-muted-foreground">{dataset.description}</p>
          ) : null}
          <RunDatasetForm datasetId={dataset.id} stage={dataset.stage} onRunStarted={onOpenRun} />
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Cases</h3>
            <ol className="divide-y divide-border/60 rounded-xl border border-border text-[13px]">
              {query.data.cases.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="w-6 text-right text-xs text-muted-foreground tabular-nums">
                    {item.position + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {item.company} · {item.roleTitle}
                    </span>
                  </span>
                  {item.hasTrap ? (
                    <span
                      className="text-2xs text-warning-foreground"
                      title="Tests a known failure mode"
                    >
                      Trap
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Runs</h3>
            <RunsTable runs={query.data.runs} onOpen={onOpenRun} />
          </section>
        </div>
      ) : query.isError ? (
        <div className="p-5">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry dataset
          </Button>
        </div>
      ) : (
        <div className="space-y-3 p-5">
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      )}
    </Dialog>
  );
}
