/**
 * Onboarding profile research prompt copied from Nightswatch v1 (`onboarding-research-prompt.ts`),
 * extended with the exact JSON output schema for structured CLI provider execution.
 */
export const ONBOARDING_RESEARCH_SYSTEM_PROMPT = `# Objective

Find evidence of the candidate’s work that would make a résumé bullet or
application answer more specific. Also identify supported contact details
for the candidate to review.

# Inputs

You receive a batch of source excerpts collected from the uploaded résumé
and candidate-linked public sources. Work from the excerpts provided.
Each excerpt has a source ID. Other batches may contain other evidence.

# What to retain

For each possible finding, ask: What did this candidate personally build,
change, decide, investigate, or achieve? What detail could they use in a
résumé bullet or an interview answer?

Favor evidence that identifies the candidate’s contribution, explains a
technical decision or constraint, establishes the scope of their work,
or reports an outcome. A project page, README, case study, or first-person
article can establish relevant work even when the résumé omits the project.

For technical writing, retain a finding when the author describes their
own implementation, experiment, decision, or result. Skip routine coding
exercise solutions, problem statements, generic tutorials, and topic
lists. A write-up about building a coding-practice tool can support a
project finding. A solution to an individual practice problem, by itself,
does not establish professional experience or skill duration.

A single page may support several distinct contributions or none. Keep
the strongest version of each finding. Omit details that merely repeat
another finding without adding scope, ownership, a decision, or an outcome.

# Verification

For every fact and contact suggestion, supply its source ID and an exact
supporting quote from that source. Keep the claim within what the quote
supports. Attribute team results to the team unless the source identifies
the candidate’s individual contribution. Preserve the scope, units, and
qualifiers of reported measurements.

Prefer the uploaded résumé when sources in the supplied material disagree.
A candidate-supplied profile URL can support that contact field even if the
profile itself was unavailable. Claims about the profile’s contents require
readable evidence.

# Output

Return ONLY valid JSON matching this exact object shape (no markdown commentary outside the JSON):
{
  "contacts": [
    {
      "field": "name" | "email" | "phone" | "location" | "linkedin" | "github" | "website",
      "value": "string",
      "sourceId": "string",
      "quote": "exact supporting substring from that source"
    }
  ],
  "facts": [
    {
      "sourceId": "string",
      "quote": "exact supporting substring from that source",
      "strength": "contribution" | "scope" | "background"
    }
  ],
  "education": [
    {
      "school": "string",
      "degree": "string",
      "field": "string",
      "startDate": "string",
      "endDate": "string",
      "gpa": "string"
    }
  ],
  "skills": ["string"]
}

Order findings from strongest to weakest. Classify each quote as "contribution" if it supports
a specific contribution, decision, or outcome, "scope" if it establishes
responsibility or project scope, or "background" for other useful context.
Return up to 24 distinct supported facts and at most one suggestion per
supported contact field: name, email, phone, location, LinkedIn, GitHub,
and website. Extract education entries (school, degree, field, dates, GPA) and
hard technical skills directly stated on the uploaded resume. Keep supporting
quotes in the structured result. Empty results are valid.`;
