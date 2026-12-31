import { describe, expect, it } from "vitest";
import { type Candidate, analyze, shouldFetch } from "./rules.js";

const role: Candidate = {
  id: "backend",
  company: "Acme",
  domain: "acme.com",
  title: "Backend Engineer",
  url: "https://jobs.lever.co/acme/42",
  submittedAt: "2026-09-01T00:00:00Z",
};
const receivedAt = new Date(role.submittedAt);
const roles = [
  role,
  { ...role, id: "design", title: "Designer", url: "https://jobs.lever.co/acme/43" },
];
const auth = "Authentication-Results: mx.google.com;\r\n dmarc=pass (p=NONE) header.from=lever.co";
function email(body: string, subject = "Acme application update", from = "Acme <jobs@lever.co>") {
  return [auth, `From: ${from}`, `Subject: ${subject}`, "", body].join("\r\n");
}

describe("recruiting headers", () => {
  it("keeps explicit application receipts even when the sender offers unsubscribe", () => {
    const mail = (subject: string) =>
      `List-Unsubscribe: <mailto:remove@example.test>\r\nSubject: ${subject}`;
    expect(shouldFetch(mail("Thank you for applying to Acme"), roles, false)).toBe(true);
    expect(shouldFetch(mail("Thank you for your application to Acme"), roles, false)).toBe(true);
    expect(shouldFetch(mail("Improve your application today"), roles, false)).toBe(false);
  });

  it("fetches tracked threads, companies, ATS domains and recruiting subjects", () => {
    expect(shouldFetch("From: Someone <x@personal.test>", roles, true)).toBe(true);
    expect(shouldFetch("From: x@hire.acme.com", roles, false)).toBe(true);
    expect(shouldFetch("From: x@us.greenhouse-mail.io", roles, false)).toBe(true);
    expect(shouldFetch("From: team@codesignal.com", roles, false)).toBe(true);
    expect(
      shouldFetch("Subject: Interview tips\r\nList-Unsubscribe: <https://news.test>", roles, false),
    ).toBe(false);
    expect(shouldFetch("Subject: =?UTF-8?Q?Interview_invitation?=", roles, false)).toBe(true);
    expect(shouldFetch("From: jobs@lever.co <x@fakeacme.com>", roles, false)).toBe(false);
    expect(shouldFetch("From: x@lever.co.fake.test", roles, false)).toBe(false);
  });
});

describe("recruiting mail", () => {
  it("matches authenticated Meta recruiting mail only to Meta roles", () => {
    const meta = { ...role, id: "meta", company: "Meta", domain: "metacareers.com" };
    const raw = email(
      "Thanks for applying to Meta for the Backend Engineer role.",
      "Next steps",
      "Meta <jobs@recruiting.facebook.com>",
    ).replace("header.from=lever.co", "header.from=recruiting.facebook.com");
    expect(shouldFetch(raw, [meta], false)).toBe(true);
    expect(analyze(receivedAt, raw, [role, meta], null)?.applicationId).toBe(meta.id);
    expect(
      analyze(receivedAt, raw.replace("dmarc=pass", "dmarc=fail"), [meta], null)?.applicationId,
    ).toBeNull();
    expect(
      analyze(receivedAt, raw.replaceAll("recruiting.facebook.com", "facebook.com"), [meta], null)
        ?.applicationId,
    ).toBeNull();
  });

  it("allows early receipts but not early invitations for the same role", () => {
    const early = new Date(receivedAt.getTime() - 16_000);
    const subject = "Acme - Backend Engineer";
    expect(analyze(early, email("Thanks for applying.", subject), roles, null)?.applicationId).toBe(
      role.id,
    );
    expect(
      analyze(early, email("Please schedule an interview.", subject), roles, null)?.applicationId,
    ).toBeNull();
  });
  it.each([
    ["We have received your application.", "confirmation"],
    ["Thank you for your application", "confirmation"],
    ["Please complete the following coding assessment.", "assessment"],
    ["We would like to schedule an interview.", "interview"],
    ["Thank you for applying. We will not be moving forward with your application.", "rejection"],
    ["We are pleased to extend an offer of employment.", "offer"],
    ["If selected, we will contact you to schedule an interview.", "unknown"],
    ["We are unable to schedule an interview.", "unknown"],
    ["We cannot invite you to an interview.", "unknown"],
    ["We're catching up!\nOn Mon, Dana wrote:\nPlease schedule an interview.", "unknown"],
    ["No change.\n> We have decided to pursue other candidates.", "unknown"],
  ])("classifies the current message: %s", (body, category) => {
    expect(analyze(receivedAt, email(body, "Acme - Backend Engineer"), roles, null)).toMatchObject({
      category,
      applicationId: role.id,
    });
  });

  it.each([
    "This interview has been cancelled.",
    "Your interview invitation has been withdrawn.",
    "Please schedule an interview only if you are selected.",
  ])("queues an uncertain invitation for review: %s", (body) => {
    expect(
      analyze(receivedAt, email(body, "Interview invitation - Acme Backend Engineer"), roles, null)
        ?.category,
    ).toBe("unknown");
  });

  it("keeps a recruiting follow-up from a known employer for review", () => {
    const raw = email(
      "Could you share your availability?",
      "Next steps",
      "recruiting@acme.com",
    ).replace("header.from=lever.co", "header.from=acme.com");
    expect(analyze(receivedAt, raw, roles, null)).toMatchObject({
      category: "unknown",
      applicationId: null,
    });
  });

  it("reads HTML without quoted content or link tracking in the snippet", () => {
    const raw = email(
      '<p>Please schedule an interview.</p><a href="https://jobs.lever.co/acme/42">Role</a><blockquote>We will not be moving forward.</blockquote>',
      "Acme application update\r\nContent-Type: text/html",
    );
    expect(analyze(receivedAt, raw, roles, null)).toMatchObject({
      snippet: "Please schedule an interview. Role",
      category: "interview",
      applicationId: role.id,
    });
  });

  it("ignores text attachments and malformed entities do not block sync", () => {
    const raw = email(
      [
        "--parts",
        "Content-Type: text/html",
        "",
        "<p>We received your application. &#1114112;</p>",
        "--parts",
        "Content-Type: text/plain",
        "Content-Disposition: attachment",
        "",
        "Please schedule an interview.",
        "--parts--",
      ].join("\r\n"),
      "Acme application update\r\nContent-Type: multipart/mixed; boundary=parts",
    );
    expect(analyze(receivedAt, raw, roles, null)).toMatchObject({
      category: "confirmation",
      snippet: "We received your application. �",
    });
  });

  it("leaves a generic rejection unresolved unless the thread identifies the role", () => {
    const raw = email("We have decided to pursue other candidates.");
    expect(analyze(receivedAt, raw, roles, null)).toMatchObject({
      category: "rejection",
      applicationId: null,
    });
    expect(analyze(receivedAt, raw, roles, "design")?.applicationId).toBe("design");
    expect(
      analyze(
        receivedAt,
        email("Please schedule an interview for Backend Engineer"),
        roles,
        "design",
      )?.applicationId,
    ).toBeNull();
  });

  it("trusts only a matching authenticated employer or ATS domain", () => {
    const raw = email("Please schedule an interview for Backend Engineer");
    expect(
      analyze(
        receivedAt,
        raw.replace(
          auth,
          `Authentication-Results: mx.google.com; dmarc=fail header.from=lever.co\r\n${auth}`,
        ),
        roles,
        null,
      )?.applicationId,
    ).toBeNull();
    expect(
      analyze(receivedAt, raw.replace("jobs@lever.co", "x@other.test"), roles, role.id)
        ?.applicationId,
    ).toBeNull();
    expect(
      analyze(receivedAt, raw.replaceAll("lever.co", "acme.com"), roles, null)?.applicationId,
    ).toBe(role.id);
    expect(
      analyze(receivedAt, raw.replaceAll("lever.co", "fakeacme.com"), roles, null)?.applicationId,
    ).toBeNull();
  });

  it("auto-maps single-application company rejections like SpaceX and Lever subdomain DMARC receipts like Palantir", () => {
    const spacex: Candidate = {
      id: "app-spacex",
      company: "SpaceX",
      domain: "spacex.com",
      title: "Software Security Engineer, Access Control and Secrets (Starlink)",
      url: "https://boards.greenhouse.io/spacex/jobs/8989836002",
      submittedAt: "2026-12-17T02:00:00Z",
    };
    const palantir: Candidate = {
      id: "app-palantir",
      company: "Palantir",
      domain: "palantir.com",
      title: "Software Engineer - Connectivity Platform and Product",
      url: "https://jobs.lever.co/palantir/3fad64c5",
      submittedAt: "2026-12-18T01:30:00Z",
    };

    const spacexRejection = [
      "Authentication-Results: mx.google.com; dmarc=pass header.from=spacex.com",
      "List-Unsubscribe: <mailto:unsub@spacex.com>",
      "From: SpaceX Recruiting <no-reply-recruiting@spacex.com>",
      "Subject: Update on your SpaceX application",
      "",
      "Hi Gulkaran, Thank you for applying to SpaceX. Unfortunately, we have decided not to move forward with your candidacy at this time.",
    ].join("\r\n");
    expect(shouldFetch(spacexRejection, [spacex, palantir], false)).toBe(true);
    expect(
      analyze(new Date("2026-12-18T05:00:00Z"), spacexRejection, [spacex, palantir], null),
    ).toMatchObject({
      category: "rejection",
      applicationId: "app-spacex",
    });

    const palantirReceipt = [
      "Authentication-Results: mx.google.com; dmarc=pass header.from=lever.co",
      "From: Palantir Technologies <no-reply@hire.lever.co>",
      "Subject: Your application has been received!",
      "",
      "Hi Gulkaran, Thank you for submitting your application to be a Software Engineer - Connectivity Platform and Product at Palantir.",
    ].join("\r\n");
    expect(
      analyze(new Date("2026-12-18T01:35:00Z"), palantirReceipt, [spacex, palantir], null),
    ).toMatchObject({
      category: "confirmation",
      applicationId: "app-palantir",
    });
  });

  it("classifies multi-word interview invitations and confirmed interview schedules like January", () => {
    const january: Candidate = {
      id: "app-january",
      company: "January",
      domain: "january.com",
      title: "Software Engineer",
      url: "https://jobs.ashbyhq.com/january/bcd14f2d-c954-48ef-9df8-411a4b794e9f",
      submittedAt: "2026-12-22T08:31:56.782Z",
    };

    const receiptMail = [
      "Authentication-Results: mx.google.com; dmarc=pass header.from=ashbyhq.com",
      "From: January Hiring Team <no-reply@ashbyhq.com>",
      "Subject: We've Received Your Application | January",
      "",
      "Hello Gulkaran, Lucky us! Your application to January has been received. We're currently reviewing applications for this role. If the team believes you're a great fit, we'll reach out.",
    ].join("\r\n");
    expect(analyze(new Date("2026-12-22T08:32:01Z"), receiptMail, [january], null)).toMatchObject({
      category: "confirmation",
      applicationId: "app-january",
    });

    const nextStepsInvite = [
      "Authentication-Results: mx.google.com; dmarc=pass header.from=january.com",
      "From: Christina Sartuche <christina.sartuche@january.com>",
      "Subject: Next Steps at January - Software Engineer",
      "",
      "Hi Gulkaran, Thank you for your interest in the Software Engineer role at January! We would like to invite you for an initial 30-minute Zoom interview with me. Please use this direct booking link to schedule time for us to chat.",
    ].join("\r\n");
    expect(shouldFetch(nextStepsInvite, [january], false)).toBe(true);
    expect(
      analyze(new Date("2026-12-30T20:42:03Z"), nextStepsInvite, [january], null),
    ).toMatchObject({
      category: "interview",
      applicationId: "app-january",
    });

    const confirmedSchedule = [
      "Authentication-Results: mx.google.com; dmarc=pass header.from=january.com",
      "From: Kelley Lantigua <kelley@january.com>",
      "Subject: Confirmed: Interview(s) with January | Software Engineer",
      "",
      "Hi Gulkaran, Thank you so much for sharing your availability! We're happy to confirm your interview schedule. Below you'll find all the details, including your interviewer and Zoom information. Monday, January 11, 2027 - 3:00 PM - 3:30 PM",
    ].join("\r\n");
    expect(shouldFetch(confirmedSchedule, [january], false)).toBe(true);
    expect(
      analyze(new Date("2026-12-31T06:27:50Z"), confirmedSchedule, [january], null),
    ).toMatchObject({
      category: "interview",
      applicationId: "app-january",
    });

    const conditionalReceipt = email(
      "Thank you for applying. If the team believes you are a fit, we will invite you for an initial 30-minute Zoom interview.",
      "Acme - Backend Engineer",
    );
    expect(analyze(receivedAt, conditionalReceipt, roles, null)?.category).toBe("unknown");
  });

  it("keeps verification codes and unrelated mail out of the feed", () => {
    expect(
      analyze(receivedAt, email("Your verification code is 234567"), roles, role.id),
    ).toBeNull();
    expect(
      analyze(
        receivedAt,
        email("Your receipt is attached.", "Payment received", "sales@acme.com"),
        roles,
        null,
      ),
    ).toBeNull();
    const receipt = email(
      "Thanks for your purchase. Your order total was $9.99.",
      "Your Acme Store order receipt",
      "Acme Store <store-noreply@acme.com>",
    ).replace("header.from=lever.co", "header.from=acme.com");
    expect(analyze(receivedAt, receipt, [role], null)).toBeNull();
  });
});
