import { submissionUrl } from "@nightswatch/shared/submission-url";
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
    ["stripe.com/careers/listing/ai-engineer/8144196", "8144196"],
    ["stripe.com/careers/apply/ai-engineer/8144196", "8144196"],
    ["www.anthropic.com/careers/jobs/4461450008", "4461450008"],
    ["job-boards.greenhouse.io/acme/jobs/107/confirmation", "107"],
    ["apply.workable.com/acme/j/108/", "108"],
    ["ats.rippling.com/acme/jobs/109", "109"],
    ["jobs.gem.com/acme/110", "110"],
    ["jobs.smartrecruiters.com/acme/111-engineer", "111"],
    [
      "jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/c6cb1b81-4a45-4a51-89b0-ef47adf97efa?dcr_ci=Acme",
      "c6cb1b81-4a45-4a51-89b0-ef47adf97efa",
    ],
    [
      "careers.smartrecruiters.com/oneclick-ui/company/Acme/publication/c6cb1b81-4a45-4a51-89b0-ef47adf97efa/apply",
      "c6cb1b81-4a45-4a51-89b0-ef47adf97efa",
    ],
    [
      "jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/c6cb1b81-4a45-4a51-89b0-ef47adf97efa/confirmation",
      "c6cb1b81-4a45-4a51-89b0-ef47adf97efa",
    ],
    ["jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/111/", "111"],
    ["acme.wd5.myworkdayjobs.com/en-US/External/job/112/apply/autofillWithResume", "112"],
    ["acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/113", "113"],
    ["careers-acme.icims.com/jobs/114/engineer/job", "114"],
    ["jobs.jobvite.com/acme/job/115", "115"],
    ["acme.applytojob.com/apply/116/Engineer", "116"],
    ["amii.bamboohr.com/careers/251", "251"],
    ["amii.bamboohr.com/jobs/view.php?id=251", "251"],
    ["acme.breezy.hr/p/b3601a63cde601-engineer", "b3601a63cde601"],
    ["acme.breezy.hr/p/b3601a63cde6-engineer/apply", "b3601a63cde6"],
    [
      "acme.pinpointhq.com/en/postings/5709f6dc-0c75-4a91-9234-0b7d73735fe6/applications/new",
      "5709f6dc-0c75-4a91-9234-0b7d73735fe6",
    ],
    [
      "jobs.dover.com/acme/f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4",
      "f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4",
    ],
    [
      "app.dover.com/apply/acme/f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4",
      "f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4",
    ],
    ["www.ycombinator.com/companies/acme/jobs/1dDz2Be-engineer", "1dDz2Be"],
    ["apply.careers.microsoft.com/careers/job/1234567", "1234567"],
    ["tesla.avature.net/Careers/ApplicationMethods?jobId=224501", "224501"],
    ["www.tesla.com/en_CA/careers/search/job/software-engineer--266315", "266315"],
    ["jobs.intuit.com/job/toronto/software-developer-1/27595/104435986688", "104435986688"],
    ["bloomberg.avature.net/careers/JobDetail/Senior-Software-Engineer-BQuant/46578", "46578"],
    ["bloomberg.avature.net/careers/Login?jobId=46578", "46578"],
    ["jobs.ea.com/en_US/careers/JobDetail/Software-Engineer/216024", "216024"],
    ["jobs.ea.com/fr_CA/careers/ApplicationMethods?jobId=216024", "216024"],
    ["explore.jobs.netflix.net/careers?pid=123456", "123456"],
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
    "jobs.ea.com/en_US/careers/SearchJobs?jobId=123",
    "jobs.ea.com.evil.test/en_US/careers/JobDetail/123",
    "other.avature.net/careers/Login?jobId=123",
    "bloomberg.avature.net/careers/JobDetail/wrong/1/2",
    "jobs.intuit.com/job/toronto/engineer/111/222",
    "www.tesla.com/careers/search?jobId=123",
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

it("preserves only job identity on query-based careers links", () => {
  for (const url of [
    "https://apply.careers.microsoft.com/careers?pid=123",
    "https://explore.jobs.netflix.net/careers?pid=456",
    "https://amii.bamboohr.com/jobs/view.php?id=2",
  ]) {
    expect(submissionUrl(`${url}&utm_source=search#apply`)).toBe(url);
  }
  expect(submissionUrl("https://example.com/?pid=123&id=2")).toBe("https://example.com/");
});
