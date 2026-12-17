import { describe, expect, it } from "vitest";
import { launcherJob } from "../src/lib/launcher.js";

describe("job page launcher", () => {
  it.each([
    ["job-boards.eu.greenhouse.io/acme/jobs/101", "101"],
    ["careers.example.org/openings?gh_jid=102", "102"],
    ["boards.greenhouse.io/embed/job_app?for=acme&token=103", "103"],
    ["jobs.ashbyhq.com/acme/104/application", "104"],
    ["jobs.eu.lever.co/acme/105/apply", "105"],
    ["jobs.lever.co/acme/106/thanks", "106"],
    ["job-boards.greenhouse.io/acme/jobs/107/confirmation", "107"],
    ["apply.workable.com/acme/j/108/", "108"],
    ["ats.rippling.com/acme/jobs/109", "109"],
    ["jobs.gem.com/acme/110", "110"],
    ["jobs.smartrecruiters.com/acme/111-engineer", "111"],
    [
      "jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/c6cb1b81-4a45-4a51-89b0-ef47adf97efa?dcr_ci=Acme",
      "c6cb1b81-4a45-4a51-89b0-ef47adf97efa",
    ],
    ["jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/111/", "111"],
    ["acme.wd5.myworkdayjobs.com/en-US/External/job/112/apply/autofillWithResume", "112"],
    ["acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/113", "113"],
    ["careers-acme.icims.com/jobs/114/engineer/job", "114"],
    ["jobs.jobvite.com/acme/job/115", "115"],
    ["acme.applytojob.com/apply/116/Engineer", "116"],
    ["www.amazon.jobs/en/jobs/117/engineer", "117"],
    ["www.google.com/about/careers/applications/jobs/results/118-engineer", "118"],
    ["jobs.apple.com/en-us/details/119/engineer", "119"],
    ["careers.ibm.com/en_US/careers/JobDetail?jobId=120", "120"],
    ["jobs.uber.com/en/jobs/121", "121"],
    ["www.metacareers.com/profile/job_details/122", "122"],
    ["www.metacareers.com/profile/create_application/122/", "122"],
    ["atoz.amazon/en-us/jobs/job/117", "117"],
    ["atoz.amazon/jobs/job/117", "117"],
  ])("recognizes %s", (path, expectedId) => {
    expect(launcherJob(new URL(`https://${path}`))).toBe(expectedId);
  });

  it.each([
    "example.org/acme/jobs/123",
    "jobs.lever.co.example.org/acme/123",
    "jobs.ashbyhq.com/acme?department=engineering",
    "jobs.ashbyhq.com/acme/jobs",
    "jobs.lever.co/acme/",
    "jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/",
    "jobs.smartrecruiters.com.invalid/oneclick-ui/company/Acme/publication/111",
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
