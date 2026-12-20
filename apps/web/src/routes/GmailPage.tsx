import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { SETTINGS_PAGE_PATHS } from "@/components/settings/settingsPages";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchGmail, fetchSettings, queryKeys, reviewGmail, syncGmail } from "@/lib/api";
import {
  type GmailCategory,
  GmailCategorySchema,
  type GmailFeed,
  type GmailMessage,
  type GmailReview,
  formatRelativeTime,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Mail, RefreshCw, Search, Settings } from "lucide-react";
import { useMemo, useState } from "react";

const CATEGORY_LABELS: Record<GmailCategory, string> = {
  interview: "Interview",
  assessment: "Assessment",
  offer: "Offer",
  rejection: "Rejection",
  confirmation: "Confirmation",
  unknown: "Other",
};

const CATEGORY_ORDER: readonly GmailCategory[] = [
  "interview",
  "assessment",
  "offer",
  "rejection",
  "confirmation",
  "unknown",
];

const CATEGORY_BADGE_VARIANTS: Record<
  GmailCategory,
  "info" | "stretch" | "matched" | "missing" | "secondary"
> = {
  interview: "info",
  assessment: "stretch",
  offer: "matched",
  rejection: "missing",
  confirmation: "secondary",
  unknown: "secondary",
};

const UNLINKED_VALUE = "__unlinked__";

function senderDisplayName(sender: string): string {
  const display = sender.split("<")[0]?.trim().replace(/^"|"$/g, "");
  return display && display.length > 0 ? display : sender;
}

function normalizeWords(value: string): string {
  return ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

export function matchingApplicationsForMessage(
  message: Pick<GmailMessage, "sender" | "subject" | "snippet" | "applicationId">,
  applications: GmailFeed["applications"],
): GmailFeed["applications"] {
  const haystack = normalizeWords(`${message.sender} ${message.subject} ${message.snippet}`);
  const senderDomain =
    /(?:^|<)[^<>\s@]+@([\w.-]+)>?$/i.exec(message.sender)?.[1]?.toLowerCase() ?? "";

  return applications.filter((app) => {
    if (message.applicationId === app.id) return true;
    const companyWords = normalizeWords(app.company);
    if (companyWords.trim().length > 1 && haystack.includes(companyWords)) {
      return true;
    }
    const slug = app.company.toLowerCase().replace(/[^a-z0-9]/g, "");
    return slug.length >= 3 && senderDomain.includes(slug);
  });
}

function EditEmailForm({
  message,
  applications,
  onClose,
}: {
  message: GmailMessage;
  applications: GmailFeed["applications"];
  onClose: () => void;
}) {
  const matchedApps = useMemo(
    () => matchingApplicationsForMessage(message, applications),
    [message, applications],
  );
  const [showAllApps, setShowAllApps] = useState(false);
  const [applicationId, setApplicationId] = useState(message.applicationId ?? UNLINKED_VALUE);
  const [category, setCategory] = useState(message.category);
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: (input: GmailReview) => reviewGmail(message.id, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.gmail });
      onClose();
    },
  });

  const visibleApps = showAllApps ? applications : matchedApps;
  const hasMoreApps = !showAllApps && applications.length > matchedApps.length;

  return (
    <div className="mt-2 space-y-2.5 rounded-lg bg-muted p-3">
      <div className="grid grid-cols-1 gap-2 @lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1">
          <Select
            value={applicationId}
            onValueChange={setApplicationId}
            disabled={update.isPending}
          >
            <SelectTrigger className="min-w-0 w-full" size="sm" aria-label="Linked application">
              <SelectValue placeholder="No linked application" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNLINKED_VALUE}>No linked application</SelectItem>
              {visibleApps.map((app) => (
                <SelectItem key={app.id} value={app.id}>
                  {app.company} · {app.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasMoreApps ? (
            <button
              type="button"
              onClick={() => setShowAllApps(true)}
              className="text-2xs text-muted-foreground hover:text-foreground hover:underline"
            >
              {matchedApps.length === 0
                ? `No matching company jobs found · Show all ${applications.length} applications`
                : `Show all ${applications.length} applications`}
            </button>
          ) : null}
        </div>
        <Select
          value={category}
          onValueChange={(value) => setCategory(GmailCategorySchema.parse(value))}
          disabled={update.isPending}
        >
          <SelectTrigger className="min-w-0 w-full" size="sm" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CATEGORY_ORDER.map((value) => (
              <SelectItem key={value} value={value}>
                {CATEGORY_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {update.error ? (
        <p role="alert" className="text-xs text-error-foreground">
          {update.error.message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          disabled={update.isPending}
          onClick={() =>
            update.mutate({
              action: "link",
              applicationId: applicationId === UNLINKED_VALUE ? null : applicationId,
              category,
            })
          }
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" disabled={update.isPending} onClick={onClose}>
          Cancel
        </Button>
        <div className="ml-auto">
          <Button
            size="sm"
            variant="ghost"
            disabled={update.isPending}
            onClick={() => update.mutate({ action: "dismiss" })}
          >
            Hide
          </Button>
        </div>
      </div>
    </div>
  );
}

function MessageList({
  feed,
  email,
  applicationId,
}: {
  feed: GmailFeed;
  email: string;
  applicationId?: string;
}) {
  const [selectedCategory, setSelectedCategory] = useState<GmailCategory | "all" | "hidden">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const client = useQueryClient();
  const restore = useMutation({
    mutationFn: (id: string) => reviewGmail(id, { action: "restore" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.gmail }),
  });

  const applications = useMemo(
    () => new Map(feed.applications.map((app) => [app.id, app])),
    [feed.applications],
  );
  const selected = applicationId ? applications.get(applicationId) : undefined;
  const scopedAll = useMemo(
    () =>
      applicationId
        ? feed.messages.filter((message) => message.applicationId === applicationId)
        : feed.messages,
    [applicationId, feed.messages],
  );
  const scopedMessages = useMemo(() => scopedAll.filter((m) => !m.hidden), [scopedAll]);
  const hiddenMessages = useMemo(() => scopedAll.filter((m) => m.hidden), [scopedAll]);
  const showingHidden = selectedCategory === "hidden" && hiddenMessages.length > 0;

  const categoryCounts = useMemo(() => {
    const counts = new Map<GmailCategory, number>();
    for (const message of scopedMessages) {
      counts.set(message.category, (counts.get(message.category) ?? 0) + 1);
    }
    return counts;
  }, [scopedMessages]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visible = useMemo(
    () =>
      (showingHidden ? hiddenMessages : scopedMessages).filter((message) => {
        if (
          !showingHidden &&
          selectedCategory !== "all" &&
          selectedCategory !== "hidden" &&
          message.category !== selectedCategory
        ) {
          return false;
        }
        if (normalizedQuery.length === 0) return true;
        const app = message.applicationId ? applications.get(message.applicationId) : undefined;
        const haystack =
          `${message.sender} ${message.subject} ${message.snippet} ${app?.company ?? ""} ${app?.title ?? ""}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      }),
    [
      applications,
      hiddenMessages,
      normalizedQuery,
      scopedMessages,
      selectedCategory,
      showingHidden,
    ],
  );

  return (
    <section aria-label="Recruiting emails" className="space-y-3">
      {applicationId ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">
            {selected ? `${selected.company} · ${selected.title}` : "Linked emails"}
          </span>
          <Link to="/gmail" search={{}} className="text-xs text-muted-foreground hover:underline">
            Show all emails
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant={selectedCategory === "all" ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={selectedCategory === "all"}
            onClick={() => setSelectedCategory("all")}
          >
            All <span className="tabular-nums opacity-70">{scopedMessages.length}</span>
          </Button>
          {CATEGORY_ORDER.filter((cat) => (categoryCounts.get(cat) ?? 0) > 0).map((cat) => (
            <Button
              key={cat}
              variant={selectedCategory === cat ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={selectedCategory === cat}
              onClick={() => setSelectedCategory(cat)}
            >
              {CATEGORY_LABELS[cat]}{" "}
              <span className="tabular-nums opacity-70">{categoryCounts.get(cat)}</span>
            </Button>
          ))}
          {hiddenMessages.length > 0 ? (
            <Button
              variant={showingHidden ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={showingHidden}
              onClick={() => setSelectedCategory("hidden")}
            >
              Hidden <span className="tabular-nums opacity-70">{hiddenMessages.length}</span>
            </Button>
          ) : null}
        </div>

        <div className="w-full @md:w-56">
          <Input
            variant="subtle"
            size="sm"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search emails…"
            aria-label="Search emails"
            startIcon={<Search className="size-3.5" />}
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {applicationId
            ? "No emails linked to this application."
            : normalizedQuery.length > 0 || (selectedCategory !== "all" && !showingHidden)
              ? "No matching job emails."
              : "No job emails yet."}
        </p>
      ) : (
        <ul className="space-y-0.5">
          {visible.map((message) => {
            const app = message.applicationId ? applications.get(message.applicationId) : undefined;
            const thread = BigInt(message.threadId).toString(16);
            const senderLabel = senderDisplayName(message.sender);
            const isEditing = editing === message.id;

            return (
              <li key={message.id}>
                <div className="group relative flex items-center gap-2 rounded-xl py-2 pl-1.5 pr-1 text-[13px] hover:bg-foreground/[0.06] focus-within:bg-foreground/[0.04] @lg:gap-3 @lg:pl-3">
                  <div
                    className="flex w-[34%] max-w-44 shrink-0 items-center gap-2.5 font-medium"
                    title={app ? `${app.company} · ${app.title}` : message.sender}
                  >
                    {app ? (
                      <CompanyAvatar
                        company={app.company}
                        logoUrl={app.companyLogoUrl}
                        postingUrl={app.postingUrl}
                        className="size-7 rounded-lg text-xs"
                      />
                    ) : (
                      <CompanyAvatar company={senderLabel} className="size-7 rounded-lg text-xs" />
                    )}
                    <span className="truncate">{app?.company ?? senderLabel}</span>
                  </div>

                  {/* The link stretches over the whole row, so a click anywhere opens the thread. */}
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${thread}`}
                    className="min-w-0 flex-1 rounded-xl after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
                    aria-label={`Open ${message.subject || "email"} in Gmail`}
                  >
                    <div className="truncate font-medium text-foreground">
                      {message.subject || "(No subject)"}
                    </div>
                    {message.snippet ? (
                      <div className="truncate text-xs text-muted-foreground">
                        {message.snippet}
                      </div>
                    ) : null}
                  </a>

                  <div className="hidden shrink-0 items-center gap-2 @md:flex">
                    <Badge variant={CATEGORY_BADGE_VARIANTS[message.category]}>
                      {CATEGORY_LABELS[message.category]}
                    </Badge>
                    <span className="min-w-10 text-right tabular-nums text-xs text-secondary-label">
                      {formatRelativeTime(message.receivedAt)}
                    </span>
                  </div>

                  <div className="relative z-10 flex shrink-0 justify-end">
                    {message.hidden ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={restore.isPending}
                        onClick={() => restore.mutate(message.id)}
                      >
                        Unhide
                      </Button>
                    ) : !isEditing ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Edit ${message.subject || "email"}`}
                        onClick={() => setEditing(message.id)}
                      >
                        <Ellipsis aria-hidden="true" className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </div>

                {isEditing ? (
                  <EditEmailForm
                    message={message}
                    applications={feed.applications}
                    onClose={() => setEditing(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function GmailPage() {
  const { applicationId } = useSearch({ from: "/gmail" });
  const navigate = useNavigate();
  const openConnections = () => void navigate({ to: SETTINGS_PAGE_PATHS.connections });
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => fetchSettings(),
    staleTime: 30_000,
  });
  const gmail = settings.data?.settings.connections.gmail;
  const configured =
    gmail?.enabled && gmail.email && settings.data?.connectionSecrets.gmail_app_password;
  const mailbox = [...queryKeys.gmail, gmail?.email, gmail?.imapHost, gmail?.imapPort];
  const feed = useQuery({
    queryKey: mailbox,
    queryFn: () => fetchGmail(),
    enabled: !!configured,
  });
  const sync = useMutation({
    mutationFn: () => syncGmail(),
    onSuccess: (data) => client.setQueryData(mailbox, data),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.settings }),
  });
  const error = settings.error ?? feed.error ?? sync.error;
  return (
    <div className="@container mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">Gmail</h1>
        {configured ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Gmail settings"
              onClick={openConnections}
            >
              <Settings aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
            >
              <RefreshCw
                className={sync.isPending ? "size-3.5 animate-spin" : "size-3.5"}
                aria-hidden="true"
              />{" "}
              {sync.isPending ? "Syncing…" : "Sync now"}
            </Button>
          </div>
        ) : null}
      </header>
      {error || gmail?.error ? (
        <p role="alert" className="text-sm text-error-foreground">
          {error?.message ?? gmail?.error}
        </p>
      ) : null}
      {settings.isPending ? (
        <Skeleton className="h-32" />
      ) : !settings.data ? (
        <Button onClick={() => void settings.refetch()}>Retry</Button>
      ) : !configured ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border py-12 px-4 text-center">
          <Mail className="size-6 text-icon-muted" aria-hidden="true" />
          <p className="text-sm">
            Connect Gmail to see job emails and automatically update application status.
          </p>
          <Button size="sm" onClick={openConnections}>
            Connect Gmail
          </Button>
        </div>
      ) : feed.data ? (
        <MessageList
          key={applicationId}
          feed={feed.data}
          email={gmail.email}
          applicationId={applicationId}
        />
      ) : feed.isPending ? (
        <Skeleton className="h-32" />
      ) : (
        <Button onClick={() => void feed.refetch()}>Retry</Button>
      )}
    </div>
  );
}
