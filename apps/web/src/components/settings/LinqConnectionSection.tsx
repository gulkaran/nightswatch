import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import {
  API_ENDPOINTS,
  createLinqPairingCode,
  queryKeys,
  sendLinqTestMessage,
  setConnectionSecret,
  testLinqConnection,
} from "@/lib/api";
import {
  type LinqConnectionConfig,
  LinqRecipientSchema,
  type UpdateAppSettingsRequest,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Copy, Download, KeyRound, Save, Terminal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SettingsRow, SettingsSection, SettingsToggle } from "./SettingsPrimitives";
import { LINQ_CONNECTION_HASH } from "./settingsPages";

const tabs = [
  { id: "account", label: "Already have an account", icon: KeyRound },
  { id: "guide", label: "New to Linq", icon: Terminal },
] as const;

type LinqPatch = NonNullable<NonNullable<UpdateAppSettingsRequest["connections"]>["linq"]>;

function LinqStatus({ linq }: { linq: LinqConnectionConfig }) {
  if (!linq.enabled) return <Badge>Disconnected</Badge>;
  if (linq.status === "error") return <Badge variant="missing">Error</Badge>;
  if (linq.chatId && linq.pairedAt) return <Badge variant="matched">Paired</Badge>;
  if (linq.senderPhoneNumber && linq.status === "connected")
    return <Badge variant="matched">Connected</Badge>;
  if (linq.senderPhoneNumber) return <Badge>Not paired</Badge>;
  return <Badge>Not tested</Badge>;
}

function connectionHint(linq: LinqConnectionConfig, keySaved: boolean) {
  if (!keySaved) return "Save your key to enable Linq. Saved keys are never shown.";
  if (!linq.enabled) return "Turn on Linq to test your connection.";
  if (!linq.senderPhoneNumber) return "Test the connection to find your iMessage line.";
  if (linq.chatId && linq.pairedAt) return "Your private chat is paired.";
  return "Use a one-time code to pair your phone.";
}

function CopyButton({ value, label = value }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <>
      {state === "failed" ? (
        <span role="alert" className="text-xs text-error-foreground">
          Copy manually
        </span>
      ) : null}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={state === "copied" ? "Copied" : `Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState("copied");
          } catch {
            setState("failed");
          }
        }}
      >
        {state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
    </>
  );
}

function Command({ text }: { text: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 pl-2.5">
      <code className="break-all select-all">{text}</code>
      <CopyButton value={text} />
    </div>
  );
}

function SetupGuide({ onContinue }: { onContinue: () => void }) {
  return (
    <ol className="list-decimal space-y-3 px-4 py-3 pl-8 text-xs marker:text-muted-foreground">
      <li className="space-y-1.5">
        <p>Install the Linq CLI on the machine running Nightswatch. Choose one command.</p>
        <Command text="npm i -g @linqapp/cli" />
        <Command text="brew install linq-team/tap/linq" />
      </li>
      <li className="space-y-1.5">
        <p>Sign up for a free account and copy your API token.</p>
        <Command text="linq signup" />
      </li>
      <li className="space-y-1.5">
        <p>Add your iMessage number, including the country code.</p>
        <Command text="linq contacts add <your-number>" />
      </li>
      <li className="space-y-1.5">
        <p>Save the token as your API key, enable Linq and test your connection.</p>
        <Button size="sm" onClick={onContinue}>
          Enter API key <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </li>
    </ol>
  );
}

function PairPhone({
  line,
  recipient,
  disabled,
  onChange,
}: {
  line: string;
  recipient: string;
  disabled: boolean;
  onChange: (patch: LinqPatch) => void;
}) {
  const [phone, setPhone] = useState(recipient);
  const code = useMutation({ mutationFn: () => createLinqPairingCode() });
  const { data, reset } = code;
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(reset, Date.parse(data.expiresAt) - Date.now());
    return () => clearTimeout(timer);
  }, [data, reset]);

  if (data) {
    const expiry = new Date(data.expiresAt).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    return (
      <SettingsRow
        label="One-time pairing code"
        description={`Send this code to ${line} in a private iMessage${recipient ? ` from ${recipient}` : ""} before ${expiry}.`}
      >
        <output
          aria-label="Linq pairing code"
          className="rounded-md border border-border bg-muted px-2.5 py-1 font-mono text-base tracking-[0.2em] text-foreground"
        >
          {data.code}
        </output>
        <CopyButton value={data.code} label="pairing code" />
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => code.mutate()}>
          New code
        </Button>
      </SettingsRow>
    );
  }
  const number = LinqRecipientSchema.safeParse(phone);
  const changed = !number.success || number.data !== recipient;
  return (
    <div className="space-y-2 px-4 py-3">
      <label className="text-xs font-medium" htmlFor="linq-recipient">
        Pair your phone
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="linq-recipient"
          size="sm"
          type="tel"
          className="min-w-0 flex-1"
          placeholder="Restrict to your number (optional)"
          value={phone}
          disabled={disabled || code.isPending}
          onChange={(event) => setPhone(event.target.value)}
        />
        {changed ? (
          <Button
            size="sm"
            disabled={disabled || !number.success}
            onClick={() => number.success && onChange({ recipientHandle: number.data })}
          >
            Save number
          </Button>
        ) : (
          <Button size="sm" disabled={disabled || code.isPending} onClick={() => code.mutate()}>
            Generate pairing code
          </Button>
        )}
      </div>
      <p className="text-2xs text-muted-foreground">
        {number.success
          ? "Leave blank to pair the first private chat that sends the code."
          : "Include the country code, starting with +."}
      </p>
      {code.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {code.error.message}
        </p>
      ) : null}
    </div>
  );
}

function PairedPhone({ recipient, disabled }: { recipient: string; disabled: boolean }) {
  const send = useMutation({ mutationFn: () => sendLinqTestMessage() });
  return (
    <SettingsRow
      label={`Private chat paired with ${recipient}`}
      description="Turning off Linq or changing the API key unpairs this chat."
    >
      {send.error ? (
        <span role="alert" className="text-xs text-error-foreground">
          {send.error.message}
        </span>
      ) : send.isSuccess ? (
        <output className="text-xs text-success-foreground">Sent</output>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || send.isPending}
        onClick={() => send.mutate()}
      >
        {send.isPending ? "Sending…" : "Send Test Message"}
      </Button>
    </SettingsRow>
  );
}

export function LinqConnectionSection({
  linq,
  keySaved,
  isSaving,
  onChange,
}: {
  linq: LinqConnectionConfig;
  keySaved: boolean;
  isSaving: boolean;
  onChange: (patch: LinqPatch) => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("account");
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.settings });
  const test = useMutation({ mutationFn: () => testLinqConnection(), onSettled: refresh });
  const secret = useMutation({
    mutationFn: (action: "save" | "clear") =>
      setConnectionSecret("linq_api_key", action === "clear" ? null : draft.trim()),
    onSuccess: () => {
      setDraft("");
      test.reset();
      return refresh();
    },
  });
  const busy = isSaving || secret.isPending || test.isPending;
  const paired = linq.enabled && linq.chatId && linq.pairedAt;
  const line = linq.senderPhoneNumber;
  const error = secret.error?.message ?? test.error?.message ?? linq.error;
  return (
    <div id={LINQ_CONNECTION_HASH} tabIndex={-1} className="outline-none">
      <SettingsSection title="Linq (iMessage)">
        <div className="px-4 py-3">
          <SegmentedTabs label="Linq setup" tabs={tabs} value={tab} onChange={setTab} />
        </div>
        {tab === "guide" ? (
          <SetupGuide
            onContinue={() => {
              setTab("account");
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          />
        ) : null}
        <div hidden={tab !== "account"} className="divide-y divide-border">
          <SettingsRow
            label="Enable Linq"
            description="Receive alerts and chat with Raven over iMessage."
          >
            <LinqStatus linq={linq} />
            <SettingsToggle
              checked={linq.enabled}
              ariaLabel="Enable Linq iMessage"
              disabled={busy || (!keySaved && !linq.enabled)}
              onChange={(enabled) => onChange({ enabled })}
            />
          </SettingsRow>
          <form
            className="space-y-2 px-4 py-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim() && !busy) secret.mutate("save");
            }}
          >
            <label htmlFor="linq-key" className="text-xs font-medium">
              Linq API key
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                ref={inputRef}
                id="linq-key"
                size="sm"
                type="password"
                autoComplete="off"
                maxLength={512}
                disabled={busy}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  keySaved
                    ? "Key saved. Paste a new key to replace it."
                    : "Paste your Linq API token"
                }
                className="min-w-0 flex-1"
              />
              <Button size="sm" type="submit" disabled={busy || !draft.trim()}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !keySaved}
                onClick={() => secret.mutate("clear")}
              >
                Clear
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              {error ? (
                <p role="alert" className="text-error-foreground">
                  {error}
                </p>
              ) : (
                <output className="text-muted-foreground">{connectionHint(linq, keySaved)}</output>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !keySaved || !linq.enabled || !!draft.trim()}
                onClick={() => test.mutate()}
              >
                {test.isPending ? "Testing…" : "Test connection"}
              </Button>
            </div>
          </form>
          {line ? (
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <NightswatchLogo className="h-9 w-9" />
              <div className="flex-1">
                <p className="text-[13px] font-medium">Raven</p>
                <p className="text-xs text-muted-foreground">{line}</p>
              </div>
              <a
                className={buttonVariants({ variant: "outline", size: "sm" })}
                href={API_ENDPOINTS.ravenVCard}
                download="Raven.vcf"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" /> Add Raven to Contacts
              </a>
            </div>
          ) : null}
          {paired ? (
            <PairedPhone key={linq.chatId} recipient={linq.recipientHandle} disabled={busy} />
          ) : linq.enabled && line ? (
            <PairPhone
              key={`${line}:${linq.recipientHandle}`}
              line={line}
              recipient={linq.recipientHandle}
              disabled={busy}
              onChange={onChange}
            />
          ) : null}
          <SettingsRow
            label="Raven Assistant"
            description="Let Raven reply to questions in your paired chat. Alerts work independently."
          >
            <SettingsToggle
              ariaLabel="Raven Assistant"
              checked={linq.assistantEnabled}
              disabled={busy}
              onChange={(assistantEnabled) => onChange({ assistantEnabled })}
            />
          </SettingsRow>
        </div>
      </SettingsSection>
    </div>
  );
}
