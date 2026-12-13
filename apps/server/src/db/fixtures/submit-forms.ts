import type { FieldAnswer, FormField } from "@nightswatch/shared";

/**
 * Prepared forms for the saved real postings the verify harness's ATS fixture server serves
 * (`packages/form-driver/test/fixtures`). Each lists the board API's fields as Prepare captures
 * them, plus any field only the page renders, with a ready answer for every one, so the Submit
 * Runner passes every gate without a model call. Option lists past twelve keep their first eight
 * and the chosen ones; Prepare's capture restores the rest.
 */
export interface SeededFormEntry {
  field: FormField;
  answer: FieldAnswer;
}

export const GREENHOUSE_DISCORD_FORM: readonly SeededFormEntry[] = [
  {
    field: {
      key: "first_name",
      label: "First Name",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: { kind: "text", text: "Alex" }, origin: "profile" },
  },
  {
    field: {
      key: "last_name",
      label: "Last Name",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: { kind: "text", text: "Rivera" }, origin: "profile" },
  },
  {
    field: {
      key: "email",
      label: "Email",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "alex.rivera@example.com" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "phone",
      label: "Phone",
      kind: "phone",
      required: true,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "phone", e164: "+14155550134", region: "US" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "resume",
      label: "Resume/CV",
      kind: "file",
      required: false,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "file", asset: "tailored_resume" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "resume_text",
      label: "Resume/CV",
      kind: "textarea",
      required: false,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "cover_letter",
      label: "Cover Letter",
      kind: "file",
      required: false,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "cover_letter_text",
      label: "Cover Letter",
      kind: "textarea",
      required: false,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_39233357002",
      label: "Why do you want to work at Discord?",
      kind: "textarea",
      required: true,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: {
        kind: "text",
        text: "Discord is where my friends and I have built communities for a decade, and I want to work on the data platform that keeps those conversations fast and safe at Discord's scale.",
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_39233358002",
      label: "LinkedIn Profile",
      kind: "text",
      required: false,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "https://www.linkedin.com/in/alex-rivera-dev" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_39233359002",
      label: "Website",
      kind: "text",
      required: false,
      source: "api",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_39233360002",
      label: "How did you hear about this job?",
      kind: "text",
      required: false,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "Discord's careers page" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_39233361002",
      label: "Are you legally authorized to work in the United States for our Company?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "1", label: "Yes" },
          { id: "0", label: "No" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["1"] }, origin: "ai" },
  },
  {
    field: {
      key: "question_39233362002",
      label: "Are you currently located in the US?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "1", label: "Yes" },
          { id: "0", label: "No" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["1"] }, origin: "ai" },
  },
  {
    field: {
      key: "question_39233363002",
      label: "Are you currently based in or willing to relocate to the Bay Area for this position?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "1", label: "Yes" },
          { id: "0", label: "No" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["1"] }, origin: "ai" },
  },
  {
    field: {
      key: "location",
      label: "Location",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "San Francisco, CA" },
      origin: "profile",
    },
  },
  {
    field: {
      label: "School",
      kind: "single_choice",
      required: false,
      source: "api",
      options: { mode: "search" },
      key: "f_9f9c02162a6ae191",
    },
    answer: {
      status: "ready",
      value: {
        kind: "search_choice",
        query: "University of California",
        accept: ["University of California, Berkeley"],
        fallbackOptionLabel: "Other",
      },
      origin: "ai",
    },
  },
  {
    field: {
      label: "Degree",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4331006002", label: "Associate's Degree" },
          { id: "4331007002", label: "Bachelor's Degree" },
          { id: "4331011002", label: "Doctor of Medicine (M.D.)" },
          { id: "4331012002", label: "Doctor of Philosophy (Ph.D.)" },
          { id: "4331013002", label: "Engineer's Degree" },
          { id: "4331005002", label: "High School" },
          { id: "4331010002", label: "Juris Doctor (J.D.)" },
          { id: "4331009002", label: "Master of Business Administration (M.B.A.)" },
          { id: "4331008002", label: "Master's Degree" },
          { id: "4331014002", label: "Other" },
        ],
      },
      key: "f_43161bec90ea9393",
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4331007002"] }, origin: "ai" },
  },
  {
    field: {
      label: "Discipline",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4331015002", label: "Accounting" },
          { id: "4331016002", label: "African Studies" },
          { id: "4331017002", label: "Agriculture" },
          { id: "4331018002", label: "Anthropology" },
          { id: "4331019002", label: "Applied Health Services" },
          { id: "4331020002", label: "Architecture" },
          { id: "4331021002", label: "Art" },
          { id: "4331022002", label: "Asian Studies" },
          { id: "4331029002", label: "Computer Science" },
        ],
      },
      key: "f_4d8ecb9872068e39",
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4331029002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033064002",
      label: "Gender",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196776002", label: "Male" },
          { id: "4196777002", label: "Female" },
          { id: "4196778002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196778002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033065002",
      label: "Race and Ethnicity",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196779002", label: "American Indian or Alaska Native" },
          { id: "4196780002", label: "I don't wish to answer" },
          { id: "4196781002", label: "Asian" },
          { id: "4196782002", label: "Black or African American" },
          { id: "4196783002", label: "Hispanic or Latino" },
          { id: "4196784002", label: "Native Hawaiian or Other Pacific Islander" },
          { id: "4196785002", label: "Two or More Races" },
          { id: "4196786002", label: "White" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196780002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033066002",
      label: "Veteran Status",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196787002", label: "I am not a protected veteran" },
          {
            id: "4196788002",
            label: "I identify as one or more of the classifications of a protected veteran",
          },
          { id: "4196789002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196789002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033067002",
      label: "Disability Status",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196790002", label: "Yes, I have a disability, or have had one in the past" },
          {
            id: "4196791002",
            label: "No, I do not have a disability and have not had one in the past",
          },
          { id: "4196792002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196792002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033068002",
      label: "Gender Identity (optional)",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196793002", label: "Man" },
          { id: "4196794002", label: "Woman" },
          { id: "4196795002", label: "Non-binary or third gender" },
          { id: "4196796002", label: "Genderqueer" },
          { id: "4196797002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196797002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033069002",
      label: "Race or Ethnicity (optional)",
      kind: "multi_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196798002", label: "Black or of African descent" },
          { id: "4196799002", label: "East Asian" },
          { id: "4196800002", label: "Hispanic, Latine or of Spanish Origin" },
          { id: "4196801002", label: "Indigenous, American Indian or Alaska Native" },
          { id: "4196802002", label: "Middle Eastern or North African Native" },
          { id: "4196803002", label: "Hawaiian or Pacific Islander" },
          { id: "4196804002", label: "South Asian" },
          { id: "4196805002", label: "Southeast Asian" },
          { id: "4196806002", label: "White or European" },
          { id: "4196807002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196807002"] }, origin: "ai" },
  },
  {
    field: {
      key: "4033070002",
      label: "I consider myself a member of the LGBTQ+ community. (optional)",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "4196808002", label: "Yes" },
          { id: "4196809002", label: "No" },
          { id: "4196810002", label: "I don't wish to answer" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["4196810002"] }, origin: "ai" },
  },
  {
    field: {
      key: "candidate-location",
      label: "Location (City)",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    },
    answer: {
      status: "ready",
      value: {
        kind: "search_choice",
        query: "San Francisco",
        accept: ["San Francisco, California, United States"],
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "gdpr_demographic_data_consent_given",
      label:
        "By checking this box, I consent to Discord collecting, storing, and processing my responses to the demographic data surveys above.",
      kind: "boolean",
      required: true,
      source: "page",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
];

export const ASHBY_OPENAI_FORM: readonly SeededFormEntry[] = [
  {
    field: {
      key: "_systemfield_name",
      label: "Name",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: { kind: "text", text: "Alex Rivera" }, origin: "profile" },
  },
  {
    field: {
      key: "_systemfield_email",
      label: "Email",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "alex.rivera@example.com" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "_systemfield_resume",
      label: "Resume",
      required: true,
      source: "api",
      kind: "file",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "file", asset: "tailored_resume" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "phone",
      label: "Phone",
      required: false,
      source: "api",
      kind: "phone",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "phone", e164: "+14155550134", region: "US" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "cover_letter",
      label: "Cover Letter",
      required: false,
      source: "api",
      kind: "file",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174608004",
      label: "LinkedIn Profile",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "https://www.linkedin.com/in/alex-rivera-dev" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174609004",
      label: "Website",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174610004",
      label: "What is your most significant technical achievement?",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: {
        kind: "text",
        text: "I rebuilt a collaborative editor's sync engine so 450K weekly developers saw edits land in under 100 ms.",
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174611004",
      label: "Please provide an example or evidence of your exceptional ability.",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: {
        kind: "text",
        text: "I led the TypeScript state engine behind a real-time workspace used by 450K weekly developers, cutting sync conflicts by 90%.",
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174612004",
      label: "Where can we find samples of your code?",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "https://github.com/alex-rivera" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174613004",
      label: "Where can we find your publications, papers or research?",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174614004",
      label:
        "Are there areas of research you are particularly interested in? If so, please let us know which areas.",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174615004",
      label: "How many years of relevant experience do you have outside internships/academia?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "32770960004", label: "7+" },
          { id: "32770959004", label: "5-7" },
          { id: "32770958004", label: "2-4" },
          { id: "32770957004", label: "0-1" },
        ],
      },
    },
    answer: {
      status: "ready",
      value: { kind: "choice", optionIds: ["32770959004"] },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174616004[]",
      label: "How did you hear about OpenAI?",
      kind: "multi_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "32770983004", label: "Other source (indicate in Additional Information)" },
          { id: "32770982004", label: "Wonder Women Tech" },
          { id: "32770981004", label: "Underdog" },
          { id: "32770980004", label: "Twitter" },
          { id: "32770979004", label: "The Plug - TP Insights" },
          { id: "32770978004", label: "Techqueria" },
          { id: "32770977004", label: "OpenAI Employee" },
          { id: "32770976004", label: "OpenAI Blog" },
        ],
      },
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174617004",
      label: "Are you authorized to work lawfully in the US?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "32770986004", label: "Other" },
          { id: "32770985004", label: "No" },
          { id: "32770984004", label: "Yes" },
        ],
      },
    },
    answer: {
      status: "ready",
      value: { kind: "choice", optionIds: ["32770984004"] },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174618004",
      label: "When can you start a new role?",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "Two weeks after an offer" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "question_10174619004",
      label: "Are you able to work from our San Francisco HQ 3 days per week?",
      required: true,
      source: "api",
      kind: "boolean",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
  {
    field: {
      key: "question_10174620004",
      label: "Where can we learn more about you?",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "question_10174621004",
      label: "Additional Information",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "a90e16d2-baaf-4c31-b3e5-70b53f261040",
      label: "Applicant Arbitration Agreement Acknowledgement",
      kind: "multi_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          {
            id: "I acknowledge that I have opened, read, and understood the Arbitration Agreement. I understand that by submitting my application, I am agreeing to be bound by the terms of the Arbitration Agreement.",
            label:
              "I acknowledge that I have opened, read, and understood the Arbitration Agreement. I understand that by submitting my application, I am agreeing to be bound by the terms of the Arbitration Agreement.",
          },
        ],
      },
    },
    answer: {
      status: "ready",
      value: {
        kind: "choice",
        optionIds: [
          "I acknowledge that I have opened, read, and understood the Arbitration Agreement. I understand that by submitting my application, I am agreeing to be bound by the terms of the Arbitration Agreement.",
        ],
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "7fe82de7-a1d7-4d8a-95a5-e5cc9adc84ea",
      label:
        "I hereby certify that I have not knowingly withheld any information that might adversely affect my chances for employment and that the answers given by me are true and correct to the best of my knowledge. I further certify that I, the undersigned applicant, have personally completed this application. I understand that, to the extent permitted by applicable law, any omission or misstatement of material fact on this application or on any document used to secure employment shall be grounds for rejection of this application or for immediate discharge if I am employed, regardless of the time elapsed before discovery.",
      kind: "multi_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "I confirm I have read the above.", label: "I confirm I have read the above." },
        ],
      },
    },
    answer: {
      status: "ready",
      value: { kind: "choice", optionIds: ["I confirm I have read the above."] },
      origin: "ai",
    },
  },
  {
    field: {
      key: "e12ab27d-8b91-4297-9f6b-1de415c76ba7",
      label: "Veteran Status",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          {
            id: "I identify as one or more of the classifications of protected veteran listed above",
            label:
              "I identify as one or more of the classifications of protected veteran listed above",
          },
          { id: "I am not a protected veteran", label: "I am not a protected veteran" },
          { id: "I decline to self-identify", label: "I decline to self-identify" },
        ],
      },
    },
    answer: {
      status: "ready",
      value: { kind: "choice", optionIds: ["I decline to self-identify"] },
      origin: "ai",
    },
  },
];

export const WORKABLE_HUGGINGFACE_FORM: readonly SeededFormEntry[] = [
  {
    field: {
      key: "firstname",
      label: "First name",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: { kind: "text", text: "Alex" }, origin: "profile" },
  },
  {
    field: {
      key: "lastname",
      label: "Last name",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: { kind: "text", text: "Rivera" }, origin: "profile" },
  },
  {
    field: {
      key: "email",
      label: "Email",
      required: true,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "alex.rivera@example.com" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "phone",
      label: "Phone",
      required: false,
      source: "api",
      kind: "phone",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "phone", e164: "+14155550134", region: "US" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "resume",
      label: "Resume",
      required: true,
      source: "api",
      kind: "file",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "file", asset: "tailored_resume" },
      origin: "profile",
    },
  },
  {
    field: {
      key: "CA_47143",
      label: "Github profile",
      required: true,
      source: "api",
      kind: "textarea",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "https://github.com/alex-rivera" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "CA_47383",
      label: "Linkedin",
      required: true,
      source: "api",
      kind: "textarea",
      options: null,
    },
    answer: {
      status: "ready",
      value: { kind: "text", text: "https://www.linkedin.com/in/alex-rivera-dev" },
      origin: "ai",
    },
  },
  {
    field: {
      key: "cover_letter",
      label: "Cover letter",
      required: false,
      source: "api",
      kind: "textarea",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "CA_10626",
      label: "Expected salary",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "CA_10627",
      label: "Notice period / availability",
      kind: "single_choice",
      required: false,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "139527", label: "Available immediately" },
          { id: "139528", label: "1 week" },
          { id: "139529", label: "2 weeks" },
          { id: "139530", label: "3 weeks" },
          { id: "139531", label: "1 month" },
          { id: "139532", label: "2 months" },
          { id: "139533", label: "3 months or more" },
        ],
      },
    },
    answer: { status: "ready", value: { kind: "choice", optionIds: ["139529"] }, origin: "ai" },
  },
  {
    field: {
      key: "CA_10628",
      label: "Are you eligible to work in the country you are applying?",
      required: false,
      source: "api",
      kind: "boolean",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
  {
    field: {
      key: "CA_10629",
      label: "How did you hear about us?",
      required: false,
      source: "api",
      kind: "text",
      options: null,
    },
    answer: { status: "ready", value: null, origin: "ai" },
  },
  {
    field: {
      key: "QA_11844065",
      label:
        "Can you confirm that everything in this application is true and your own, including your experience and identity?",
      required: true,
      source: "api",
      kind: "boolean",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
  {
    field: {
      key: "QA_11844066",
      label:
        "Did you start your first written answer below with the exact phrase we asked for in the job description?",
      required: true,
      source: "api",
      kind: "boolean",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
  {
    field: {
      key: "QA_11857991",
      label:
        "Do you have a public track record of open-source contributions, such as merged pull requests to libraries, or projects you've authored or actively maintain?",
      required: true,
      source: "api",
      kind: "boolean",
      options: null,
    },
    answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "ai" },
  },
  {
    field: {
      key: "QA_11844067",
      label:
        "Why Hugging Face, and where would you make the biggest difference in this role? Write it yourself, in your own words. We read every answer and we're after the specifics only you could give us, so generic or copy-pasted ones won't get far. 🤗",
      required: true,
      source: "api",
      kind: "textarea",
      options: null,
    },
    answer: {
      status: "ready",
      value: {
        kind: "text",
        text: "Open source is how I learned to ship: I want to make the Hugging Face libraries I use daily faster to adopt in TypeScript-heavy production stacks.",
      },
      origin: "ai",
    },
  },
  {
    field: {
      key: "QA_11857992",
      label:
        "Share 2–3 of your open-source contributions with links (GitHub PRs, issues, or projects you maintain), and a quick note on your role and what each one involved.\nThis one really matters to us, so please give it a real go. Blank or \"N/A\" answers won't move forward. Don't overthink it though, small or in-progress work is genuinely welcome, we just want to see something real.",
      required: true,
      source: "api",
      kind: "textarea",
      options: null,
    },
    answer: {
      status: "ready",
      value: {
        kind: "text",
        text: "1. github.com/alex-rivera/sqlite-sync, which I maintain: offline-first sync for SQLite. 2. A merged pull request to a React table library that halved re-renders.",
      },
      origin: "ai",
    },
  },
];
