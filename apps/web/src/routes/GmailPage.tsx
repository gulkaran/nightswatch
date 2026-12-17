import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { OpenSettingsContext } from "@/components/settings/SettingsModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Ellipsis, Mail, RefreshCw, Settings } from "lucide-react";
import { useContext, useState } from "react";

const labels: Record<GmailCategory, string> = {
  confirmation: "Confirmation",
  assessment: "Assessment",
  interview: "Interview",
  rejection: "Rejection",
  offer: "Offer",
  unknown: "Other",
};

function ReviewForm({
  message,
  applications,
  onClose,
}: {
  message: GmailMessage;
  applications: GmailFeed["applications"];
  onClose: () => void;
}) {
  const [applicationId, setApplicationId] = useState(message.applicationId ?? "");
  const [category, setCategory] = useState(message.category);
  const client = useQueryClient();
  const review = useMutation({
    mutationFn: (input: GmailReview) => reviewGmail(message.id, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.gmail });
      onClose();
    },
  });
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-muted p-3">
      <div className="space-y-1 wrap-anywhere text-xs text-muted-foreground">
        <p className="font-medium text-foreground">{message.subject || "(No subject)"}</p>
        <p>{message.sender}</p>
        <p>{message.snippet}</p>
      </div>
      <div className="grid grid-cols-1 gap-2 @lg:grid-cols-[minmax(0,1fr)_auto]">
        <Select value={applicationId} onValueChange={setApplicationId} disabled={review.isPending}>
          <SelectTrigger className="min-w-0 w-full" size="sm" aria-label="Application">
            <SelectValue
              placeholder={applications.length ? "Choose application" : "No submitted applications"}
            />
          </SelectTrigger>
          <SelectContent>
            {applications.map((app) => (
              <SelectItem key={app.id} value={app.id}>
                {app.company} · {app.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={category}
          onValueChange={(value) => setCategory(GmailCategorySchema.parse(value))}
          disabled={review.isPending}
        >
          <SelectTrigger className="min-w-0 w-full" size="sm" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GmailCategorySchema.options.map((value) => (
              <SelectItem key={value} value={value}>
                {labels[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">
        Saving can update the application stage. Dismiss removes this email and its effect on the
        stage.
      </p>
      {review.error && (
        <p role="alert" className="text-xs text-error-foreground">
          {review.error.message}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          disabled={!applicationId || review.isPending}
          onClick={() => review.mutate({ action: "link", applicationId, category })}
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" disabled={review.isPending} onClick={onClose}>
          Cancel
        </Button>
        <div className="ml-auto">
          <Button
            size="sm"
            variant="ghost"
            disabled={review.isPending}
            onClick={() => review.mutate({ action: "dismiss" })}
          >
            Dismiss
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
}: { feed: GmailFeed; email: string; applicationId?: string }) {
  const [reviewOnly, setReviewOnly] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const applications = new Map(feed.applications.map((app) => [app.id, app]));
  const selected = applicationId && applications.get(applicationId);
  const messages = applicationId
    ? feed.messages.filter((message) => message.applicationId === applicationId)
    : feed.messages;
  const needsReview = messages.filter((message) => message.needsReview);
  const visible = reviewOnly ? needsReview : messages;
  return (
    <section aria-label="Recruiting emails">
      {applicationId && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">
            {selected ? `${selected.company} · ${selected.title}` : "Linked emails"}
          </span>
          <Link to="/gmail" search={{}} className="text-xs text-muted-foreground hover:underline">
            Show all applications
          </Link>
        </div>
      )}
      <div className="flex gap-1 pb-2">
        <Button
          variant={!reviewOnly ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={!reviewOnly}
          onClick={() => setReviewOnly(false)}
        >
          All {messages.length}
        </Button>
        <Button
          variant={reviewOnly ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={reviewOnly}
          onClick={() => setReviewOnly(true)}
        >
          Needs review {needsReview.length}
        </Button>
      </div>
      {!visible.length && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {reviewOnly
            ? "No emails need review."
            : applicationId
              ? "No emails linked to this application."
              : "No recruiting emails yet."}
        </p>
      )}
      <ul className="space-y-0.5">
        {visible.map((message) => {
          const app = message.applicationId && applications.get(message.applicationId);
          const thread = BigInt(message.threadId).toString(16);
          return (
            <li key={message.id}>
              <div className="flex items-center gap-2 rounded-xl py-2 pl-1 pr-1 text-[13px] transition-colors hover:bg-accent/70 focus-within:bg-accent/50 @lg:gap-3 @lg:pl-3">
                {app ? (
                  <Link
                    to="/apps/$id"
                    params={{ id: app.id }}
                    title={`${app.company} · ${app.title}`}
                    className="flex w-[34%] max-w-40 shrink-0 items-center gap-2 font-medium hover:underline @lg:gap-3"
                  >
                    <CompanyAvatar company={app.company} className="size-7 rounded-lg text-xs" />
                    <span className="truncate">{app.company}</span>
                  </Link>
                ) : (
                  <div
                    className="flex w-[34%] max-w-40 shrink-0 items-center gap-2 font-medium @lg:gap-3"
                    title={message.sender}
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sidebar-row-active text-icon-muted">
                      <Mail className="size-4" aria-hidden="true" />
                    </span>
                    <span className="truncate">
                      {message.sender.split("<")[0]?.trim().replace(/^"|"$/g, "") || message.sender}
                    </span>
                  </div>
                )}
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${thread}`}
                  className="min-w-0 flex-1 truncate text-muted-foreground hover:text-foreground hover:underline"
                  title={message.subject || "Open in Gmail"}
                >
                  {message.subject || "(No subject)"}
                </a>
                <div className="hidden @lg:block">
                  <Badge variant={message.needsReview ? "stretch" : "secondary"}>
                    {labels[message.category]}
                  </Badge>
                </div>
                <div className="flex shrink-0 justify-end @sm:w-16">
                  {editing !== message.id && (
                    <Button
                      size="sm"
                      variant={message.needsReview ? "outline" : "ghost"}
                      onClick={() => setEditing(message.id)}
                    >
                      <span className="sr-only @sm:not-sr-only">
                        {message.needsReview ? "Review" : "Edit"}
                      </span>
                      <Ellipsis aria-hidden="true" className="size-4 @sm:hidden" />
                    </Button>
                  )}
                </div>
              </div>
              {editing === message.id && (
                <ReviewForm
                  message={message}
                  applications={feed.applications}
                  onClose={() => setEditing(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function GmailPage() {
  const { applicationId } = useSearch({ from: "/gmail" });
  const openSettings = useContext(OpenSettingsContext);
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
        {configured && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Gmail settings"
              onClick={() => openSettings("connections")}
            >
              <Settings aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />{" "}
              {sync.isPending ? "Syncing…" : "Sync now"}
            </Button>
          </div>
        )}
      </header>
      {(error || gmail?.error) && (
        <p role="alert" className="text-sm text-error-foreground">
          {error?.message ?? gmail?.error}
        </p>
      )}
      {settings.isPending ? (
        <Skeleton className="h-32" />
      ) : !settings.data ? (
        <Button onClick={() => void settings.refetch()}>Retry</Button>
      ) : !configured ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border py-12 px-4 text-center">
          <Mail className="size-6 text-icon-muted" aria-hidden="true" />
          <p className="text-sm">
            Connect Gmail to see recruiting emails and update your applications.
          </p>
          <Button size="sm" onClick={() => openSettings("connections")}>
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
