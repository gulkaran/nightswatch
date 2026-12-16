import { describe, expect, it } from "vitest";
import { launcherJob } from "../src/lib/launcher.js";

describe("job page launcher", () => {
  it.each([
    "job-boards.eu.greenhouse.io/acme/jobs/123",
    "careers.example.org/openings?gh_jid=123",
    "boards.greenhouse.io/embed/job_app?for=acme&token=123",
    "jobs.ashbyhq.com/acme/123/application",
    "jobs.eu.lever.co/acme/123/apply",
    "jobs.lever.co/acme/123/thanks",
    "job-boards.greenhouse.io/acme/jobs/123/confirmation",
    "apply.workable.com/acme/j/123/",
    "ats.rippling.com/acme/jobs/123",
    "jobs.gem.com/acme/123",
    "jobs.smartrecruiters.com/acme/123-engineer",
    "acme.wd5.myworkdayjobs.com/en-US/External/job/123/apply/autofillWithResume",
    "acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/123",
    "careers-acme.icims.com/jobs/123/engineer/job",
    "jobs.jobvite.com/acme/job/123",
    "acme.applytojob.com/apply/123/Engineer",
    "www.amazon.jobs/en/jobs/123/engineer",
    "www.google.com/about/careers/applications/jobs/results/123-engineer",
    "jobs.apple.com/en-us/details/123/engineer",
    "careers.ibm.com/en_US/careers/JobDetail?jobId=123",
    "jobs.uber.com/en/jobs/123",
    "www.metacareers.com/profile/job_details/123",
  ])("recognizes %s", (path) => {
    expect(launcherJob(new URL(`https://${path}`))).toBe("123");
  });

  it.each([
    "example.org/acme/jobs/123",
    "jobs.lever.co.example.org/acme/123",
    "jobs.ashbyhq.com/acme?department=engineering",
    "jobs.ashbyhq.com/acme/jobs",
    "jobs.lever.co/acme/",
    "job-boards.greenhouse.io/acme/jobs",
    "boards.greenhouse.io/embed/job_app?for=acme",
    "ats.rippling.com/acme/jobs",
    "acme.wd5.myworkdayjobs.com/en-US/External",
    "www.google.com/search?q=jobs",
    "careers.example.org/?gh_jid=invalid",
    "jobs.jobvite.com/acme/jobs",
  ])("leaves %s alone", (path) => {
    expect(launcherJob(new URL(`https://${path}`))).toBeNull();
  });
});
