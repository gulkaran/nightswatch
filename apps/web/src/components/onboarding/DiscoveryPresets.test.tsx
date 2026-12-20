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
  it("focuses target roles on Custom and reports experience limit touches on step 4", async () => {
    const onChange = vi.fn();
    const onExperienceLimitTouched = vi.fn();
    await act(async () => {
      root.render(
        <JobPreferencesStep
          form={makeFormState()}
          onChange={onChange}
          onExperienceLimitTouched={onExperienceLimitTouched}
        />,
      );
    });

    expect(container.querySelector('input[type="range"]')).not.toBeNull();

    const customButton = groupButtons("Role preset").find(
      (button) => button.textContent === "Custom",
    );
    await act(async () => {
      customButton?.click();
    });
    expect(document.activeElement?.id).toBe("onboard-target-roles");
    expect(onExperienceLimitTouched).not.toHaveBeenCalled();

    const midButton = groupButtons("Career level").find((button) =>
      button.textContent?.startsWith("Mid-level"),
    );
    await act(async () => {
      midButton?.click();
    });
    expect(onExperienceLimitTouched).toHaveBeenCalledOnce();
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
