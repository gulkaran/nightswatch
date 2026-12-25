/**
 * Synthetic widget behavior. A saved page keeps a widget's real markup but none of its scripts,
 * so these reproduce what the widget's own code does with the events the Form Driver sends. Each
 * follows the DOM the live widget rendered on the posting named beside it. They take a plain
 * `Document`, so the jsdom suite and the verify harness's fixture server share them.
 */
export interface SelectOption {
  label: string;
  /** intl-tel-input region code a country picker's option shows a flag for. */
  flag?: string;
  /** What the control shows once chosen, when it differs from the label ("+1" for Canada). */
  shown?: string;
}

export interface ReactSelectBehavior {
  /** The options listed for the typed query. A promise is a network-loaded typeahead. */
  load(query: string): SelectOption[] | Promise<SelectOption[]>;
  onSelect?(option: SelectOption): void;
  closeOn?: "escape" | "blur";
}

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`The fixture has no ${what}`);
  }
  return value;
}

/**
 * react-select as Greenhouse renders it (job-boards.greenhouse.io/discord): the menu mounts after
 * the control when it opens, the input points at the listbox through `aria-controls`, a chosen
 * option shows in `.select__single-value`, and an async list shows "Loading..." until it lands.
 */
export function emulateReactSelect(doc: Document, id: string, behavior: ReactSelectBehavior): void {
  const input = required(doc.getElementById(id), `#${id}`) as HTMLInputElement;
  const control = required(input.closest(".select__control"), "react-select control");
  const values = required(control.querySelector(".select__value-container"), "value container");
  const shell = required(control.parentElement, "react-select shell");
  const listboxId = `react-select-${id}-listbox`;
  let menu: HTMLElement | null = null;
  let generation = 0;

  const close = () => {
    menu?.remove();
    menu = null;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-controls");
  };
  const render = (fillList: (list: HTMLElement) => void) => {
    if (!menu) {
      menu = doc.createElement("div");
      menu.className = "select__menu";
      shell.append(menu);
      input.setAttribute("aria-expanded", "true");
      input.setAttribute("aria-controls", listboxId);
    }
    const list = doc.createElement("div");
    list.className = "select__menu-list";
    list.setAttribute("role", "listbox");
    list.id = listboxId;
    fillList(list);
    menu.replaceChildren(list);
  };
  const notice = (kind: string, text: string) => (list: HTMLElement) => {
    const node = doc.createElement("div");
    node.className = `select__menu-notice select__menu-notice--${kind}`;
    node.textContent = text;
    list.append(node);
  };
  const choose = (option: SelectOption) => {
    values.querySelector(".select__placeholder")?.remove();
    values.querySelector(".select__single-value")?.remove();
    const shown = doc.createElement("div");
    shown.className = "select__single-value";
    if (option.flag) {
      const flag = doc.createElement("div");
      flag.className = `iti__flag iti__${option.flag}`;
      const text = doc.createElement("span");
      text.textContent = option.shown ?? option.label;
      shown.append(flag, text);
    } else {
      shown.textContent = option.shown ?? option.label;
    }
    values.prepend(shown);
    values.classList.add("select__value-container--has-value");
    input.value = "";
    close();
    behavior.onSelect?.(option);
  };
  const list = (options: SelectOption[]) =>
    render((listbox) => {
      if (options.length === 0) {
        notice("no-options", "No options")(listbox);
        return;
      }
      options.forEach((option, index) => {
        const node = doc.createElement("div");
        node.className = "select__option";
        node.id = `react-select-${id}-option-${index}`;
        node.setAttribute("role", "option");
        node.setAttribute("aria-disabled", "false");
        if (option.flag) {
          const flag = doc.createElement("div");
          flag.className = `iti__flag iti__${option.flag}`;
          node.append(flag);
        }
        node.append(option.label);
        node.addEventListener("click", () => choose(option));
        listbox.append(node);
      });
    });
  const show = (query: string) => {
    const current = ++generation;
    const result = behavior.load(query);
    if (result instanceof Promise) {
      render(notice("loading", "Loading..."));
      void result.then((options) => {
        if (current === generation && menu) {
          list(options);
        }
      });
    } else {
      list(result);
    }
  };

  input.addEventListener("mousedown", () => {
    if (!menu) {
      show(input.value);
    }
  });
  input.addEventListener("input", () => show(input.value));
  if (behavior.closeOn === "blur") {
    input.addEventListener("blur", () => {
      input.value = "";
      close();
    });
  } else {
    input.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Escape") {
        input.value = "";
        close();
      }
    });
  }
}

/** react-select's own filter: case-insensitive, anywhere in the label. */
export function filtered(options: readonly SelectOption[], query: string): SelectOption[] {
  const needle = query.trim().toLowerCase();
  return options.filter((option) => option.label.toLowerCase().includes(needle));
}

/** The intl-tel-input stylesheet rule that hides a closed dropdown. */
function addItiStylesheet(doc: Document): void {
  const style = doc.createElement("style");
  style.textContent = ".iti__hide { display: none; }";
  doc.head.append(style);
}

function formatNanp(input: HTMLInputElement): void {
  const digits = input.value.replace(/\D/g, "");
  if (digits.length === 10) {
    input.value = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
}

/**
 * intl-tel-input v24 as Workable renders it (apply.workable.com/huggingface): the selected-country
 * button opens a dropdown, each country is an `li` carrying its region and dial code, and picking
 * one swaps the button's flag class and its "+1" dial code. Typing a North American number formats
 * it as "(416) 555-0134".
 */
export function emulateIntlTelInput(doc: Document, iti: Element): void {
  addItiStylesheet(doc);
  const button = required(iti.querySelector<HTMLElement>(".iti__selected-country"), "iti button");
  const dropdown = required(
    doc.getElementById(button.getAttribute("aria-controls") ?? ""),
    "iti dropdown",
  );
  const input = required(iti.querySelector<HTMLInputElement>('input[type="tel"]'), "tel input");
  button.addEventListener("click", () => {
    const open = !dropdown.classList.toggle("iti__hide");
    button.setAttribute("aria-expanded", String(open));
  });
  for (const item of dropdown.querySelectorAll<HTMLElement>(".iti__country")) {
    item.addEventListener("click", () => {
      const region = item.dataset.countryCode ?? item.dataset.iso2 ?? "";
      const dial = item.dataset.dialCode ?? "";
      const name = item.querySelector(".iti__country-name")?.firstChild?.textContent?.trim() ?? "";
      selectItiCountry(iti, region, dial, name);
      for (const other of dropdown.querySelectorAll(".iti__country")) {
        other.setAttribute("aria-selected", String(other === item));
      }
      dropdown.classList.add("iti__hide");
      button.setAttribute("aria-expanded", "false");
    });
  }
  input.addEventListener("input", () => formatNanp(input));
}

/** What intl-tel-input's `setCountry` does to the selected-country button. */
export function selectItiCountry(iti: Element, region: string, dial: string, name: string): void {
  const button = required(iti.querySelector<HTMLElement>(".iti__selected-country"), "iti button");
  const flag = required(button.querySelector(".iti__flag"), "iti flag");
  flag.className = `iti__flag iti__${region}`;
  const dialCode = button.querySelector(".iti__selected-dial-code");
  if (dialCode) {
    dialCode.textContent = `+${dial}`;
  }
  button.title = name;
  button.setAttribute("aria-label", `Change country, selected ${name} (+${dial})`);
}

/**
 * Greenhouse's phone (job-boards.greenhouse.io/discord): intl-tel-input's own button is hidden and
 * the board's "Country" react-select drives it. Its options read "Canada +1" with a flag, the
 * chosen one shows only the flag and "+1", and choosing calls `setCountry` on the phone widget.
 */
export function emulateGreenhousePhone(doc: Document): void {
  addItiStylesheet(doc);
  const iti = required(doc.querySelector("#application-form .iti"), "Greenhouse phone widget");
  const input = required(iti.querySelector<HTMLInputElement>("#phone"), "#phone");
  const countries: SelectOption[] = Array.from(
    iti.querySelectorAll<HTMLElement>(".iti__country"),
    (item) => {
      const name = item.querySelector(".iti__country-name")?.textContent?.trim() ?? "";
      const dial = item.dataset.dialCode ?? "";
      return { label: `${name} +${dial}`, flag: item.dataset.countryCode ?? "", shown: `+${dial}` };
    },
  );
  const byLabel = new Map(countries.map((country) => [country.label, country]));
  emulateReactSelect(doc, "country", {
    load: (query) => filtered(countries, query),
    onSelect: (option) => {
      const dial = option.shown?.slice(1) ?? "";
      const name = byLabel.get(option.label)?.label.replace(/ \+\d+$/, "") ?? "";
      selectItiCountry(iti, option.flag ?? "", dial, name);
    },
  });
  input.addEventListener("input", () => formatNanp(input));
}

/** Ashby's Yes and No buttons (jobs.ashbyhq.com/openai): pressing one sets `aria-pressed`. */
export function emulateAshbyYesNo(doc: Document, container: Element): void {
  const yes = required(container.querySelector<HTMLElement>('[data-option="yes"]'), "Yes button");
  const no = required(container.querySelector<HTMLElement>('[data-option="no"]'), "No button");
  const box = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  for (const button of [yes, no]) {
    button.addEventListener("click", () => {
      yes.setAttribute("aria-pressed", String(button === yes));
      no.setAttribute("aria-pressed", String(button === no));
      if (box) {
        box.checked = button === yes;
      }
    });
  }
}

/**
 * Greenhouse's uploader (job-boards.greenhouse.io/discord, markup read from the board's client
 * bundle): choosing a file swaps the buttons and the input for a progress bar while the file
 * uploads to S3, then shows the file's name with a "Remove file" button. `land` gets the callback
 * that finishes the upload, so a test decides when it lands, or that it never does.
 */
export function emulateGreenhouseUpload(
  doc: Document,
  key: string,
  land: (finish: () => void) => void,
): void {
  const input = required(doc.getElementById(key), `#${key}`) as HTMLInputElement;
  const container = required(input.closest(".file-upload"), "uploader");
  const wrapper = required(container.querySelector(".file-upload__wrapper"), "uploader wrapper");
  input.addEventListener("change", () => {
    const name = input.files?.[0]?.name ?? "";
    const progress = doc.createElement("div");
    progress.className = "file-upload__progressbar";
    progress.setAttribute("role", "progressbar");
    wrapper.replaceChildren(progress);
    land(() => {
      const shown = doc.createElement("div");
      shown.className = "file-upload__filename";
      const text = doc.createElement("p");
      text.textContent = name;
      const remove = doc.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove file");
      remove.textContent = "Remove file";
      shown.append(doc.createElementNS("http://www.w3.org/2000/svg", "svg"), text, remove);
      wrapper.replaceChildren(shown);
    });
  });
}
