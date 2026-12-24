import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/settings/ModelPickerPopover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { createEvalComparison, queryKeys } from "@/lib/api";
import type { EvalComparisonDetail, EvalStage, EvalTargetOption } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Plus, X } from "lucide-react";
import { useState } from "react";
import { StagePicker } from "../DatasetDialogs";
import { selectableModels, useModelChoices } from "../use-model-choices";

interface ContenderDraft {
  key: number;
  route: ModelPickerValue | null;
  prompt: string;
  promptLabel: string;
  promptOpen: boolean;
}

const BLIND_LABELS = ["A", "B", "C"] as const;

function sameRoute(a: ModelPickerValue, b: ModelPickerValue | null) {
  return b !== null && a.provider === b.provider && a.model === b.model;
}

function targetKey(option: Pick<EvalTargetOption, "kind" | "id">) {
  return `${option.kind}:${option.id}`;
}

export function ArenaSetup({
  initialStage,
  compareAppId,
  targetOptions,
  onCreated,
}: {
  initialStage: EvalStage;
  compareAppId: string | undefined;
  targetOptions: readonly EvalTargetOption[];
  onCreated: (comparison: EvalComparisonDetail) => void;
}) {
  const queryClient = useQueryClient();
  const [stage, setStage] = useState(initialStage);
  const { providers, stageRoute } = useModelChoices(stage);
  const [contenders, setContenders] = useState<ContenderDraft[]>([
    { key: 0, route: null, prompt: "", promptLabel: "", promptOpen: false },
    { key: 1, route: null, prompt: "", promptLabel: "", promptOpen: false },
  ]);
  const [blindMode, setBlindMode] = useState(true);

  const linkedApp: EvalTargetOption | null =
    compareAppId && !targetOptions.some((option) => option.id === compareAppId)
      ? {
          kind: "application",
          id: compareAppId,
          label: "This application",
          company: "",
          roleTitle: "",
          hasFormFields: true,
          openEndedCount: 0,
        }
      : null;

  const filteredTargets = [...(linkedApp ? [linkedApp] : []), ...targetOptions].filter(
    (option) => stage !== "draft_answers" || option.hasFormFields,
  );
  const targets =
    stage === "draft_answers"
      ? [...filteredTargets].sort((a, b) => {
          if (compareAppId) {
            if (a.id === compareAppId) return -1;
            if (b.id === compareAppId) return 1;
          }
          if (a.kind !== b.kind) return a.kind === "application" ? -1 : 1;
          return (b.openEndedCount ?? 0) - (a.openEndedCount ?? 0);
        })
      : filteredTargets;

  const [pickedTarget, setPickedTarget] = useState<string | null>(
    compareAppId ? `application:${compareAppId}` : null,
  );
  const target = targets.find((option) => targetKey(option) === pickedTarget) ?? targets[0] ?? null;

  const suggestions = [
    ...(stageRoute ? [stageRoute] : []),
    ...selectableModels(providers).filter((model) => !sameRoute(model, stageRoute)),
  ];
  const primaryRoute = stageRoute ?? suggestions[0] ?? null;
  const routes = contenders.map(
    (draft, index) => draft.route ?? suggestions[index] ?? primaryRoute,
  );

  const update = (key: number, patch: Partial<ContenderDraft>) =>
    setContenders((prev) =>
      prev.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)),
    );

  const create = useMutation({
    mutationFn: () =>
      createEvalComparison({
        stage,
        blindMode,
        ...(target?.kind === "application"
          ? { applicationId: target.id }
          : target?.kind === "fixture"
            ? { starterFixtureId: target.id }
            : {}),
        contenders: contenders.flatMap((draft, index) => {
          const route = routes[index];
          if (!route) return [];
          const prompt = draft.prompt.trim();
          const label = draft.promptLabel.trim();
          return [
            {
              ...route,
              ...(prompt ? { promptOverride: prompt } : {}),
              ...(label
                ? { promptLabel: label }
                : prompt
                  ? { promptLabel: `Custom prompt ${BLIND_LABELS[index]}` }
                  : {}),
            },
          ];
        }),
      }),
    onSuccess: ({ comparison }) => {
      queryClient.setQueryData(queryKeys.evalComparison(comparison.id), { comparison });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      onCreated(comparison);
    },
  });

  const ready = target !== null && routes.every((route) => route !== null);

  return (
    <form
      aria-label="Comparison setup"
      className="mx-auto max-w-3xl space-y-5 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">Stage</div>
        <StagePicker value={stage} onChange={setStage} />
      </div>
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">Target</div>
        {targets.length === 0 ? (
          <p className="text-xs text-muted-foreground">No targets fit this stage yet.</p>
        ) : (
          <Select value={target ? targetKey(target) : undefined} onValueChange={setPickedTarget}>
            <SelectTrigger variant="subtle" aria-label="Target" className="w-full">
              <SelectValue placeholder="Choose a target" />
            </SelectTrigger>
            <SelectContent>
              {targets.map((option) => (
                <SelectItem key={targetKey(option)} value={targetKey(option)}>
                  {option.company ? `${option.company} · ${option.roleTitle}` : option.label}
                  {stage === "draft_answers" && (option.openEndedCount ?? 0) > 0
                    ? ` · ${option.openEndedCount} open-ended`
                    : ""}
                  {option.kind === "fixture" ? " (starter)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Contenders</div>
        {contenders.map((draft, index) => {
          const route = routes[index];
          const label = BLIND_LABELS[index];
          return (
            <div key={draft.key} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-24 text-[13px] font-medium">Candidate {label}</span>
                {route ? (
                  <ModelPickerPopover
                    ariaLabel={`Model for candidate ${label}`}
                    value={route}
                    providers={providers}
                    onChange={(next) => update(draft.key, { route: next })}
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">Connect a provider</span>
                )}
                <span className="flex-1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-expanded={draft.promptOpen}
                  onClick={() => update(draft.key, { promptOpen: !draft.promptOpen })}
                >
                  {draft.promptLabel.trim()
                    ? draft.promptLabel.trim()
                    : draft.prompt.trim()
                      ? "Custom prompt"
                      : "Prompt"}
                </Button>
                {contenders.length > 2 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove candidate ${label}`}
                    onClick={() =>
                      setContenders((prev) => prev.filter((entry) => entry.key !== draft.key))
                    }
                  >
                    <X aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {draft.promptOpen ? (
                <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2.5">
                  <Input
                    className="h-8 max-w-xs text-xs"
                    aria-label={`Experiment label for candidate ${label}`}
                    placeholder="Label shown on reveal (e.g. Concise voice)"
                    maxLength={80}
                    value={draft.promptLabel}
                    onChange={(event) => update(draft.key, { promptLabel: event.target.value })}
                  />
                  <Textarea
                    rows={5}
                    aria-label={`Prompt override for candidate ${label}`}
                    placeholder="Optional prompt override. Leave empty to use the stage prompt."
                    value={draft.prompt}
                    onChange={(event) => update(draft.key, { prompt: event.target.value })}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
        {contenders.length < 3 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setContenders((prev) => [
                ...prev,
                {
                  key: Math.max(...prev.map((d) => d.key)) + 1,
                  route: null,
                  prompt: "",
                  promptLabel: "",
                  promptOpen: false,
                },
              ])
            }
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add a third contender
          </Button>
        ) : null}
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3">
        <input
          type="checkbox"
          className="mt-0.5 accent-primary"
          checked={blindMode}
          onChange={(event) => setBlindMode(event.target.checked)}
        />
        <span>
          <span className="flex items-center gap-1.5 text-[13px] font-medium">
            <EyeOff className="size-3.5" aria-hidden="true" />
            Blind mode
          </span>
          <span className="text-xs text-muted-foreground">
            {stage === "draft_answers"
              ? "Hide model, prompt, and automated score until you pick a winner."
              : "Hide model names until you pick a winner."}
          </span>
        </span>
      </label>
      {create.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {create.error.message}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={!ready || create.isPending}>
          {create.isPending ? "Starting" : "Run comparison"}
        </Button>
      </div>
    </form>
  );
}
