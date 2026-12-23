// @vitest-environment jsdom
import { DEFAULT_DEMOGRAPHICS } from "@/lib/eeo-options";
import {
  CAREER_LEVEL_PRESETS,
  DEFAULT_ONBOARDING_DISCOVERY,
  ROLE_PRESETS,
  applyCareerLevelPreset,
  applyRolePreset,
} from "@nightswatch/shared";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscoveryPresets, type DiscoveryPresetsProps } from "./DiscoveryPresets";
import { ExperienceLogisticsStep } from "./ExperienceLogisticsStep";
import { JobPreferencesStep } from "./JobPreferencesStep";
import type { ProfileFormState } from "./types";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function renderPresets(props: Partial<DiscoveryPresetsProps> = {}) {
  const onApply = props.onApply ?? vi.fn();
  await act(async () => {
    root.render(
      <DiscoveryPresets
        targetRoles={props.targetRoles ?? DEFAULT_ONBOARDING_DISCOVERY.targetRoles}
        excludedTitleKeywords={
          props.excludedTitleKeywords ?? DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords
        }
        maxRequiredExperienceYears={
          props.maxRequiredExperienceYears !== undefined
            ? props.maxRequiredExperienceYears
            : DEFAULT_ONBOARDING_DISCOVERY.maxRequiredExperienceYears
        }
        compact={props.compact}
        onApply={onApply}
        onSelectCustom={props.onSelectCustom}
        onSelectCareerLevel={props.onSelectCareerLevel}
      />,
    );
  });
  return { onApply };
}

function groupButtons(groupLabel: string): HTMLButtonElement[] {
  const group = container.querySelector(`fieldset[aria-label="${groupLabel}"]`);
  if (!group) {
    throw new Error(`Missing group ${groupLabel}`);
  }
  return Array.from(group.querySelectorAll("button"));
}

describe("DiscoveryPresets", () => {
  it("renders all role and career level presets with active aria-pressed states", async () => {
    await renderPresets();

    const roleButtons = groupButtons("Role preset");
    expect(roleButtons).toHaveLength(ROLE_PRESETS.length);
    const activeRoles = roleButtons
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);
    expect(activeRoles).toEqual(["Software Engineering"]);

    const levelButtons = groupButtons("Career level");
    expect(levelButtons).toHaveLength(CAREER_LEVEL_PRESETS.length);
    const activeLevels = levelButtons
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);
    expect(activeLevels).toEqual(["New Grad / Junior0-2 yrs"]);
  });

  it("marks Custom active and clears career level selection when rules are customized", async () => {
    await renderPresets({
      targetRoles: ["Security Engineer"],
      excludedTitleKeywords: ["Intern", "Sales"],
      maxRequiredExperienceYears: 5,
    });

    const activeRoles = groupButtons("Role preset")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);
    expect(activeRoles).toEqual(["Custom"]);

    const activeLevels = groupButtons("Career level").filter(
      (button) => button.getAttribute("aria-pressed") === "true",
    );
    expect(activeLevels).toHaveLength(0);
  });

  it("applies role presets with collision-safe exclusions without firing level selection", async () => {
    const onApply = vi.fn();
    const onSelectCareerLevel = vi.fn();
    await renderPresets({ onApply, onSelectCareerLevel });

    const pmButton = groupButtons("Role preset").find(
      (button) => button.textContent === "Product Management",
    );
    expect(pmButton).toBeDefined();

    await act(async () => {
      pmButton?.click();
    });

    const expected = applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "product_management");
    expect(onApply).toHaveBeenCalledWith(expected);
    expect(expected.excludedTitleKeywords).not.toContain("Manager");
    expect(onSelectCareerLevel).not.toHaveBeenCalled();
  });

  it("applies career level presets and notifies level selection", async () => {
    const onApply = vi.fn();
    const onSelectCareerLevel = vi.fn();
    await renderPresets({ onApply, onSelectCareerLevel });

    const seniorButton = groupButtons("Career level").find((button) =>
      button.textContent?.startsWith("Senior"),
    );
    expect(seniorButton).toBeDefined();

    await act(async () => {
      seniorButton?.click();
    });

    expect(onApply).toHaveBeenCalledWith(
      applyCareerLevelPreset(DEFAULT_ONBOARDING_DISCOVERY, "senior"),
    );
    expect(onSelectCareerLevel).toHaveBeenCalledOnce();
  });

  it("applies Custom preset and invokes onSelectCustom", async () => {
    const onApply = vi.fn();
    const onSelectCustom = vi.fn();
    await renderPresets({ onApply, onSelectCustom });

    const customButton = groupButtons("Role preset").find(
      (button) => button.textContent === "Custom",
    );
    expect(customButton).toBeDefined();

    await act(async () => {
      customButton?.click();
    });

    expect(onApply).toHaveBeenCalledWith(applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "custom"));
    expect(onSelectCustom).toHaveBeenCalledOnce();
  });
});

function makeFormState(): ProfileFormState {
  return {
    fullName: "Jordan Lee",
    email: "jordan@example.com",
    phone: "",
    location: "San Francisco",
    linkedin: "",
    github: "",
    twitter: "",
    website: "",
    yearsExperienceText: "2",
    maxRequiredExperienceYears: DEFAULT_ONBOARDING_DISCOVERY.maxRequiredExperienceYears,
    minSalaryText: "",
    salaryCurrency: "USD",
    targetRoles: [...DEFAULT_ONBOARDING_DISCOVERY.targetRoles],
    excludedKeywords: [...DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords],
    targetLocations: ["United States"],
    allowedRemotePolicies: ["remote", "hybrid"],
    citizenship: "",
    workAuthorization: "yes",
    authorizedCountries: ["United States"],
    unauthorizedCountries: [],
    sponsorshipNow: "no",
    sponsorshipLater: "no",
    willingToRelocate: "unknown",
    noticePeriod: "",
    demographics: { ...DEFAULT_DEMOGRAPHICS },
  };
}

describe("onboarding step 4 & 5 preset integration", () => {
  async function renderStep(form: ProfileFormState, onChange = vi.fn()) {
    await act(async () => {
      root.render(<JobPreferencesStep form={form} onChange={onChange} />);
    });
    return onChange;
  }

  function profileToggle(): HTMLButtonElement {
    const toggle = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Your filter profile"),
    );
    if (!toggle) {
      throw new Error("Missing filter profile toggle");
    }
    return toggle;
  }

  it("renders Role and Career level selectors with a unified pill cloud and no slider", async () => {
    const form = makeFormState();
    await renderStep(form);

    expect(container.querySelector('input[type="range"]')).toBeNull();
    const role = container.querySelector("#onboard-role-preset");
    const level = container.querySelector("#onboard-career-level");
    expect(role?.textContent).toContain("Software Engineering");
    expect(level?.textContent).toContain("New Grad / Junior (0-2 yrs)");
    expect(container.querySelector('label[for="onboard-role-preset"]')?.textContent).toBe("Role");
    expect(container.querySelector('label[for="onboard-career-level"]')?.textContent).toBe(
      "Career level",
    );

    expect(profileToggle().getAttribute("aria-expanded")).toBe("true");
    expect(profileToggle().textContent).toContain(
      `(${form.targetRoles.length} included, ${form.excludedKeywords.length} excluded)`,
    );
    expect(profileToggle().textContent).toContain("Up to 4 yrs");

    const pills = Array.from(container.querySelectorAll<HTMLElement>("[data-pill]"));
    expect(pills.map((pill) => pill.textContent)).toEqual([
      ...form.targetRoles,
      ...form.excludedKeywords,
    ]);
    expect(pills.every((pill) => pill.parentElement === pills[0]?.parentElement)).toBe(true);
    const excluded = pills.filter((pill) => pill.dataset.pill === "excluded");
    expect(excluded.every((pill) => pill.className.includes("line-through"))).toBe(true);
    expect(pills.some((pill) => pill.querySelector("button"))).toBe(false);
    expect(container.querySelector("#onboard-custom-roles")).toBeNull();

    expect(container.textContent).toContain(
      "We'll accept jobs requiring up to 4 years of experience. You can adjust roles, exclusions, and limits later in Settings.",
    );
  });

  it("describes any experience level when the cap is null", async () => {
    await renderStep({ ...makeFormState(), maxRequiredExperienceYears: null });

    expect(profileToggle().textContent).toContain("Any experience");
    expect(container.textContent).toContain(
      "We'll accept jobs at any experience level. You can adjust roles, exclusions, and limits later in Settings.",
    );
  });

  it("toggles the filter profile card", async () => {
    await renderStep(makeFormState());

    await act(async () => {
      profileToggle().click();
    });
    expect(profileToggle().getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      profileToggle().click();
    });
    expect(profileToggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("adds and removes custom roles when no preset matches", async () => {
    const form = { ...makeFormState(), targetRoles: [] };
    const onChange = await renderStep(form);

    expect(container.textContent).toContain("Add one or more job titles above.");
    const input = container.querySelector<HTMLInputElement>("#onboard-custom-roles");
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "Senior Security Engineer, senior security engineer");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const patch = onChange.mock.lastCall?.[0] as Partial<ProfileFormState>;
    expect(patch.targetRoles).toEqual(["Senior Security Engineer"]);
    expect(patch.excludedKeywords).not.toContain("Senior");
    expect(patch.excludedKeywords).toContain("Staff");

    onChange.mockClear();
    await renderStep({ ...form, ...patch }, onChange);
    const remove = container.querySelector<HTMLButtonElement>(
      '[aria-label="Remove Senior Security Engineer"]',
    );
    expect(remove).not.toBeNull();
    await act(async () => {
      remove?.click();
    });
    expect(onChange).toHaveBeenCalledWith({ targetRoles: [] });
  });

  it("keeps Staff excluded when adding Member of Technical Staff as a custom role", async () => {
    const form = { ...makeFormState(), targetRoles: [] };
    const onChange = await renderStep(form);

    const input = container.querySelector<HTMLInputElement>("#onboard-custom-roles");
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "Member of Technical Staff");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const patch = onChange.mock.lastCall?.[0] as Partial<ProfileFormState>;
    expect(patch.targetRoles).toEqual(["Member of Technical Staff"]);
    expect(patch.excludedKeywords).toContain("Staff");
  });

  it("omits the slider on step 5 and preserves step 4 experience limit when requested", async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(
        <ExperienceLogisticsStep
          form={makeFormState()}
          preserveExperienceLimit
          onChange={onChange}
        />,
      );
    });

    expect(container.querySelector('input[type="range"]')).toBeNull();
    const minSalary = container.querySelector<HTMLInputElement>("#onboard-min-salary");
    expect(minSalary?.placeholder).toBe("Optional");

    const yoeInput = container.querySelector<HTMLInputElement>("#onboard-yoe");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(yoeInput, "8");
      yoeInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ yearsExperienceText: "8" });
  });
});
