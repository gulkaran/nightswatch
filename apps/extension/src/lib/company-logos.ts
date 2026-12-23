import { h } from "./dom.js";

interface LogoEntry {
  src: string | null;
  ready: Promise<void>;
}

function release(src: string | null): void {
  if (src?.startsWith("blob:")) URL.revokeObjectURL(src);
}

/** Loads each logo path once and shares its URL between renders. */
export function createCompanyLogos(load: (path: string) => Promise<string>) {
  const entries = new Map<string, LogoEntry>();

  function entryFor(path: string): LogoEntry {
    const known = entries.get(path);
    if (known) return known;
    const entry: LogoEntry = { src: null, ready: Promise.resolve() };
    entries.set(path, entry);
    entry.ready = load(path).then(
      (src) => {
        if (entries.get(path) === entry) entry.src = src;
        else release(src);
      },
      () => {},
    );
    return entry;
  }

  function logoImage(path: string): HTMLImageElement {
    const entry = entryFor(path);
    const image = h("img", {
      alt: "",
      hidden: entry.src === null,
      decoding: "sync",
      referrerpolicy: "no-referrer",
      onload: () => {
        image.hidden = false;
      },
      onerror: () => {
        release(entry.src);
        entry.src = null;
        image.remove();
      },
    });
    const show = () => {
      if (entry.src) image.src = entry.src;
    };
    if (entry.src) show();
    else void entry.ready.then(show);
    return image;
  }

  return {
    /** The company's initial, covered by its logo once that loads. */
    avatar(company: string, path: string | null | undefined, className = "avatar"): HTMLElement {
      return h(
        "span",
        { class: className, "aria-hidden": "true" },
        company.trim().slice(0, 1).toUpperCase(),
        path && logoImage(path),
      );
    },
    /** Frees every logo whose path is not in `paths`. */
    retain(paths: ReadonlySet<string>): void {
      for (const [path, entry] of entries) {
        if (paths.has(path)) continue;
        entries.delete(path);
        release(entry.src);
      }
    },
  };
}
