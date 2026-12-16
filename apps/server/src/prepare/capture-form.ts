import {
  type FieldOption,
  type FormField,
  type FormFieldKind,
  SOURCE_REGISTRY,
  type SchemaSource,
  type SourceId,
  fieldKeyForShape,
} from "@nightswatch/shared";
import { z } from "zod";
import { type AtsFetchOptions, fetchAtsJson } from "../ats/client.js";

/** A posting addressed the way its ATS API addresses it. */
export interface CapturablePosting {
  source: SourceId;
  boardToken: string;
  externalId: string;
}

export interface CapturedForm {
  source: SchemaSource;
  fields: FormField[];
}

const GREENHOUSE_API_BASE = "https://boards-api.greenhouse.io/v1/boards";
const ASHBY_GRAPHQL_URL = "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting";
const WORKABLE_API_BASE = "https://apply.workable.com/api/v1/jobs";

/** Greenhouse sends option values as numbers on employer questions and strings elsewhere. */
const PlatformValueSchema = z.union([z.string(), z.number()]).transform(String);

/** Trims the trailing newlines Greenhouse leaves on some labels. Display text is kept verbatim. */
function cleanLabel(label: string): string {
  return label.trim();
}

function choiceField(input: {
  key: string;
  label: string;
  kind: "single_choice" | "multi_choice";
  required: boolean;
  source: SchemaSource;
  options: FieldOption[];
}): FormField {
  return {
    key: input.key,
    label: input.label,
    kind: input.kind,
    required: input.required,
    source: input.source,
    options: { mode: "static", options: input.options },
  };
}

function plainField(input: {
  key: string;
  label: string;
  kind: Exclude<FormFieldKind, "single_choice" | "multi_choice">;
  required: boolean;
  source: SchemaSource;
}): FormField {
  return { ...input, options: null };
}

/** A choice field, or a text field when the platform listed no options for it. */
function choiceOrText(input: {
  key: string;
  label: string;
  kind: "single_choice" | "multi_choice";
  required: boolean;
  source: SchemaSource;
  options: FieldOption[];
}): FormField {
  return input.options.length > 0 ? choiceField(input) : plainField({ ...input, kind: "text" });
}

function hashedField(shape: Omit<FormField, "key">): FormField {
  return { ...shape, key: fieldKeyForShape(shape) } as FormField;
}

/**
 * The standard fields every application asks, for boards whose form the server can't read.
 * The extension, or the Form Driver's page capture, adds the rest from the live page.
 */
export function standardProfileFields(): FormField[] {
  const text = (label: string, required: boolean) =>
    hashedField({ label, kind: "text", required, source: "profile", options: null });
  return [
    text("First name", true),
    text("Last name", true),
    text("Email", true),
    hashedField({
      label: "Phone",
      kind: "phone",
      required: false,
      source: "profile",
      options: null,
    }),
    text("Location", false),
    text("LinkedIn profile", false),
    text("GitHub", false),
    text("Website", false),
    // Greenhouse, Lever, and Workday's resume section all say "Resume/CV", so the Form Driver
    // pairs this field with the page's by label.
    hashedField({
      label: "Resume/CV",
      kind: "file",
      required: true,
      source: "profile",
      options: null,
    }),
  ];
}

const GreenhouseFieldSchema = z.object({
  name: z.string().min(1),
  type: z.string(),
  values: z
    .array(z.object({ label: z.string(), value: PlatformValueSchema }))
    .nullish()
    .transform((values) => values ?? []),
});

const GreenhouseQuestionSchema = z.object({
  label: z.string(),
  required: z.boolean().nullish().transform(Boolean),
  fields: z.array(GreenhouseFieldSchema),
});
type GreenhouseQuestion = z.infer<typeof GreenhouseQuestionSchema>;

const GreenhouseQuestionListSchema = z
  .array(GreenhouseQuestionSchema)
  .nullish()
  .transform((questions) => questions ?? []);

const GreenhouseFormSchema = z.object({
  questions: GreenhouseQuestionListSchema,
  /** Mandated surveys (EEOC and similar), shaped like employer questions. */
  compliance: z
    .array(z.object({ type: z.string(), questions: GreenhouseQuestionListSchema }))
    .nullish()
    .transform((blocks) => blocks ?? []),
  /** The optional diversity survey, a third shape with answers under `answer_options`. */
  demographic_questions: z
    .object({
      questions: z.array(
        z.object({
          id: PlatformValueSchema,
          label: z.string(),
          required: z.boolean().nullish().transform(Boolean),
          type: z.string(),
          answer_options: z.array(z.object({ id: PlatformValueSchema, label: z.string() })),
        }),
      ),
    })
    .nullish(),
  location_questions: GreenhouseQuestionListSchema,
  /** `employment_required` or `employment_optional` when the form asks for the latest job. */
  employment: z.string().nullish(),
  /** `education_required` or `education_optional` when the form asks for school and degree. */
  education: z.string().nullish(),
});

const GreenhouseEducationListSchema = z.object({
  items: z.array(z.object({ id: PlatformValueSchema, text: z.string() })),
});

function greenhouseKind(field: z.infer<typeof GreenhouseFieldSchema>): FormFieldKind | null {
  switch (field.type) {
    case "input_hidden":
      // Hidden controls (latitude, longitude) are set by the page, never answered.
      return null;
    case "input_text":
      return field.name === "phone" ? "phone" : "text";
    case "textarea":
      return "textarea";
    case "input_file":
      return "file";
    case "multi_value_single_select":
      return "single_choice";
    case "multi_value_multi_select":
      return "multi_choice";
    default:
      return "text";
  }
}

function greenhouseQuestionFields(questions: readonly GreenhouseQuestion[]): FormField[] {
  const fields: FormField[] = [];
  for (const question of questions) {
    const label = cleanLabel(question.label);
    // "Resume/CV" offers an upload and a paste-the-text box; either one answers it.
    const hasUpload = question.fields.some((field) => field.type === "input_file");
    for (const field of question.fields) {
      const kind = greenhouseKind(field);
      if (kind === null || label.length === 0) {
        continue;
      }
      const required = question.required && !(hasUpload && field.type === "textarea");
      if (kind === "single_choice" || kind === "multi_choice") {
        fields.push(
          choiceOrText({
            key: field.name,
            label,
            kind,
            required,
            source: "api",
            options: field.values.map((value) => ({ id: value.value, label: value.label })),
          }),
        );
      } else {
        fields.push(plainField({ key: field.name, label, kind, required, source: "api" }));
      }
    }
  }
  return fields;
}

const MONTH_OPTIONS: FieldOption[] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
].map((label, index) => ({ id: String(index + 1), label }));

/**
 * The board's Employment section, in page order. A current role has no end date, so the end
 * fields are stored optional; the page marks them required while it renders them.
 */
function greenhouseEmploymentFields(required: boolean): FormField[] {
  const text = (label: string, isRequired: boolean) =>
    hashedField({ label, kind: "text", required: isRequired, source: "api", options: null });
  const month = (label: string, isRequired: boolean) =>
    hashedField({
      label,
      kind: "single_choice",
      required: isRequired,
      source: "api",
      options: { mode: "static", options: MONTH_OPTIONS },
    });
  return [
    text("Company name", required),
    text("Title", required),
    month("Start date month", required),
    text("Start date year", required),
    month("End date month", false),
    text("End date year", false),
    hashedField({
      label: "Current role",
      kind: "boolean",
      required: false,
      source: "api",
      options: null,
    }),
  ];
}

async function greenhouseEducationFields(
  boardToken: string,
  required: boolean,
  options: AtsFetchOptions,
): Promise<FormField[]> {
  const base = `${GREENHOUSE_API_BASE}/${encodeURIComponent(boardToken)}/education`;
  const [degrees, disciplines] = await Promise.all(
    ["degrees", "disciplines"].map((list) =>
      fetchAtsJson({
        source: "greenhouse",
        url: `${base}/${list}`,
        schema: GreenhouseEducationListSchema,
        options,
      }),
    ),
  );
  const listField = (
    label: string,
    items: z.infer<typeof GreenhouseEducationListSchema>["items"],
  ) =>
    items.length > 0
      ? hashedField({
          label,
          kind: "single_choice",
          required,
          source: "api",
          options: {
            mode: "static",
            options: items.map((item) => ({ id: item.id, label: item.text })),
          },
        })
      : hashedField({ label, kind: "text", required, source: "api", options: null });
  return [
    // Greenhouse's school list is a typeahead over thousands of schools.
    hashedField({
      label: "School",
      kind: "single_choice",
      required,
      source: "api",
      options: { mode: "search" },
    }),
    listField("Degree", degrees?.items ?? []),
    listField("Discipline", disciplines?.items ?? []),
  ];
}

async function captureGreenhouseForm(
  posting: CapturablePosting,
  options: AtsFetchOptions,
): Promise<FormField[]> {
  // The per-posting endpoint returns the form only with questions=true.
  const form = await fetchAtsJson({
    source: "greenhouse",
    url: `${GREENHOUSE_API_BASE}/${encodeURIComponent(posting.boardToken)}/jobs/${encodeURIComponent(posting.externalId)}?questions=true`,
    schema: GreenhouseFormSchema,
    options,
    notFoundContext: { boardToken: posting.boardToken, externalId: posting.externalId },
  });

  const fields = greenhouseQuestionFields(form.questions);
  // The board renders the API's text `location` as its geocoder typeahead, #candidate-location.
  for (const field of greenhouseQuestionFields(form.location_questions)) {
    fields.push(
      field.key === "location"
        ? {
            ...field,
            key: "candidate-location",
            kind: "single_choice",
            options: { mode: "search" },
          }
        : field,
    );
  }
  if (form.employment === "employment_required" || form.employment === "employment_optional") {
    fields.push(...greenhouseEmploymentFields(form.employment === "employment_required"));
  }
  if (form.education === "education_required" || form.education === "education_optional") {
    fields.push(
      ...(await greenhouseEducationFields(
        posting.boardToken,
        form.education === "education_required",
        options,
      )),
    );
  }
  for (const block of form.compliance) {
    fields.push(...greenhouseQuestionFields(block.questions));
  }
  for (const question of form.demographic_questions?.questions ?? []) {
    const kind = question.type === "multi_value_multi_select" ? "multi_choice" : "single_choice";
    fields.push(
      choiceOrText({
        // The survey's numeric question id is the platform's identifier for it.
        key: question.id,
        label: cleanLabel(question.label),
        kind,
        required: question.required,
        source: "api",
        options: question.answer_options.map((option) => ({ id: option.id, label: option.label })),
      }),
    );
  }
  return fields;
}

/** `field` is typed `JSON!` in Ashby's schema, so it is selected as a scalar and parsed here. */
const ASHBY_FORM_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    applicationForm { sections { isHidden fieldEntries { isRequired isHidden field } } }
    surveyForms { sections { isHidden fieldEntries { isRequired isHidden field } } }
  }
}`;

const AshbySectionSchema = z.object({
  isHidden: z.boolean().nullish(),
  fieldEntries: z.array(
    z.object({
      isRequired: z.boolean().nullish().transform(Boolean),
      isHidden: z.boolean().nullish(),
      field: z.object({
        /** What Ashby keys a submitted answer on: `_systemfield_email`, or a uuid. */
        path: z.string().min(1),
        title: z.string(),
        type: z.string(),
        selectableValues: z
          .array(z.object({ label: z.string(), value: PlatformValueSchema }))
          .nullish()
          .transform((values) => values ?? []),
      }),
    }),
  ),
});

const AshbyFormResponseSchema = z.object({
  data: z.object({
    jobPosting: z
      .object({
        applicationForm: z.object({ sections: z.array(AshbySectionSchema) }).nullish(),
        surveyForms: z
          .array(z.object({ sections: z.array(AshbySectionSchema) }))
          .nullish()
          .transform((forms) => forms ?? []),
      })
      .nullable(),
  }),
});

function ashbyKind(type: string, path: string): FormFieldKind {
  switch (type) {
    case "LongText":
      return "textarea";
    case "ValueSelect":
      return "single_choice";
    case "MultiValueSelect":
      return "multi_choice";
    case "Boolean":
      return "boolean";
    case "File":
      return "file";
    case "Date":
      return "date";
    case "Phone":
      return "phone";
    case "Location":
      return "single_choice";
    default:
      return path === "phone" ? "phone" : "text";
  }
}

function ashbySectionFields(sections: readonly z.infer<typeof AshbySectionSchema>[]): FormField[] {
  const fields: FormField[] = [];
  for (const section of sections) {
    if (section.isHidden) {
      continue;
    }
    for (const entry of section.fieldEntries) {
      const label = cleanLabel(entry.field.title);
      if (entry.isHidden || label.length === 0) {
        continue;
      }
      const kind = ashbyKind(entry.field.type, entry.field.path);
      const base = {
        key: entry.field.path,
        label,
        required: entry.isRequired,
        source: "api" as const,
      };
      if (entry.field.type === "Location") {
        fields.push({ ...base, kind: "single_choice", options: { mode: "search" } });
      } else if (kind === "single_choice" || kind === "multi_choice") {
        fields.push(
          choiceOrText({
            ...base,
            kind,
            options: entry.field.selectableValues.map((value) => ({
              id: value.value,
              label: value.label,
            })),
          }),
        );
      } else {
        fields.push(plainField({ ...base, kind }));
      }
    }
  }
  return fields;
}

async function captureAshbyForm(
  posting: CapturablePosting,
  options: AtsFetchOptions,
): Promise<FormField[]> {
  const response = await fetchAtsJson({
    source: "ashby",
    url: ASHBY_GRAPHQL_URL,
    body: {
      operationName: "ApiJobPosting",
      variables: {
        organizationHostedJobsPageName: posting.boardToken,
        jobPostingId: posting.externalId,
      },
      query: ASHBY_FORM_QUERY,
    },
    schema: AshbyFormResponseSchema,
    options,
  });
  const jobPosting = response.data.jobPosting;
  if (!jobPosting) {
    throw new Error(`Ashby has no posting ${posting.boardToken}/${posting.externalId}`);
  }
  return [
    ...ashbySectionFields(jobPosting.applicationForm?.sections ?? []),
    ...jobPosting.surveyForms.flatMap((form) => ashbySectionFields(form.sections)),
  ];
}

const WorkableFormSchema = z.array(
  z.object({
    fields: z.array(
      z.object({
        id: z.string().min(1),
        label: z
          .string()
          .nullish()
          .transform((label) => label ?? ""),
        type: z.string(),
        required: z.boolean().nullish().transform(Boolean),
        /** Workable names an option's id `name` and its text `value`. */
        options: z
          .array(z.object({ name: PlatformValueSchema, value: z.string() }))
          .nullish()
          .transform((options) => options ?? []),
      }),
    ),
  }),
);

function workableKind(type: string): FormFieldKind | null {
  switch (type) {
    case "group":
      // Education and Experience are repeatable groups. Page capture handles them.
      return null;
    case "paragraph":
      return "textarea";
    case "phone":
      return "phone";
    case "date":
      return "date";
    case "boolean":
      return "boolean";
    case "file":
      return "file";
    case "dropdown":
      return "single_choice";
    case "multiple":
      return "multi_choice";
    default:
      return "text";
  }
}

async function captureWorkableForm(
  posting: CapturablePosting,
  options: AtsFetchOptions,
): Promise<FormField[]> {
  const sections = await fetchAtsJson({
    source: "workable",
    url: `${WORKABLE_API_BASE}/${encodeURIComponent(posting.externalId)}/form`,
    schema: WorkableFormSchema,
    options,
    notFoundContext: { boardToken: posting.boardToken, externalId: posting.externalId },
  });
  const fields: FormField[] = [];
  for (const section of sections) {
    for (const field of section.fields) {
      const kind = workableKind(field.type);
      const label = cleanLabel(field.label);
      if (kind === null || label.length === 0) {
        continue;
      }
      const base = { key: field.id, label, required: field.required, source: "api" as const };
      if (kind === "single_choice" || kind === "multi_choice") {
        fields.push(
          choiceOrText({
            ...base,
            kind,
            options: field.options.map((option) => ({
              id: option.name,
              label: option.value.trim(),
            })),
          }),
        );
      } else {
        fields.push(plainField({ ...base, kind }));
      }
    }
  }
  return fields;
}

type ApiCapture = (posting: CapturablePosting, options: AtsFetchOptions) => Promise<FormField[]>;

/**
 * Boards whose ATS publishes the form as data. Lever is absent: its public postings API has no
 * questions, and its server-rendered apply page (`jobs.lever.co/<board>/<id>/apply`) is read by
 * the Form Driver's `extract()` page capture.
 */
const API_CAPTURES: Partial<Record<SourceId, ApiCapture>> = {
  greenhouse: captureGreenhouseForm,
  ashby: captureAshbyForm,
  workable: captureWorkableForm,
};

/**
 * Builds a posting's form schema. Automatic boards with a form API get every question the API
 * lists, conditional ones included. Every other board starts from the standard profile fields.
 */
export async function captureFormSchema(
  posting: CapturablePosting,
  options: AtsFetchOptions = {},
): Promise<CapturedForm> {
  const capture =
    SOURCE_REGISTRY[posting.source].submitMode === "automatic"
      ? API_CAPTURES[posting.source]
      : undefined;
  if (!capture) {
    return { source: "profile", fields: standardProfileFields() };
  }
  const fields = await capture(posting, options);
  // A platform may repeat a field id across sections; the first one wins.
  const seen = new Set<string>();
  return {
    source: "api",
    fields: fields.filter((field) => !seen.has(field.key) && seen.add(field.key)),
  };
}
