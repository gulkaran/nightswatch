import type { default as PrepDiagramCanvas } from "./PrepDiagramCanvas";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

type CanvasModule = { default: typeof PrepDiagramCanvas };

// Excalidraw reads this path while its module loads. `vite.config.ts` serves the fonts here.
const assetPath = () => `${window.location.origin}/assets/excalidraw/`;

let canvasModule: Promise<CanvasModule> | null = null;

/** Loads the whiteboard once. A failed load is forgotten so the next call tries again. */
export function loadDiagramCanvas(): Promise<CanvasModule> {
  if (!canvasModule) {
    window.EXCALIDRAW_ASSET_PATH = assetPath();
    canvasModule = import("./PrepDiagramCanvas").catch((cause) => {
      canvasModule = null;
      throw cause;
    });
  }
  return canvasModule;
}

/** Loads the whiteboard once the browser is idle, so opening it is quick. Returns a cancel. */
export function preloadDiagramCanvas(): () => void {
  // A failure here is silent. Opening the whiteboard tries again and reports it.
  const load = () => void loadDiagramCanvas().catch(() => {});
  // Safari has no `requestIdleCallback`.
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(load, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(load, 200);
  return () => window.clearTimeout(id);
}

export function sceneHasElements(sceneJson: string): boolean {
  try {
    const elements: unknown = JSON.parse(sceneJson)?.elements;
    return Array.isArray(elements) && elements.some((element) => element && !element.isDeleted);
  } catch {
    return false;
  }
}

/** The Latin file of each whiteboard font, by its name in an exported SVG. */
export const PREVIEW_FONTS: Readonly<Record<string, string>> = {
  Excalifont: "Excalifont/Excalifont-Regular-a88b72a24fb54c9f94e3b5fdaa7481c9.woff2",
  Nunito: "Nunito/Nunito-Regular-XRXI3I6Li01BKofiOc5wtlZ2di8HDIkhdTQ3j6zbXWjgeg.woff2",
  "Lilita One": "Lilita/Lilita-Regular-i7dPIFZ9Zz-WBtRtedDbYEF8RXi4EwQ.woff2",
  "Comic Shanns": "ComicShanns/ComicShanns-Regular-279a7b317d12eb88de06167bd672b4b4.woff2",
  Virgil: "Virgil/Virgil-Regular.woff2",
  Cascadia: "Cascadia/CascadiaCode-Regular.woff2",
  "Liberation Sans": "Liberation/LiberationSans-Regular.woff2",
};

const fontRules = new Map<string, Promise<string>>();

function fontRule(family: string, file: string): Promise<string> {
  const cached = fontRules.get(family);
  if (cached) return cached;
  const rule = (async () => {
    const response = await fetch(`${assetPath()}fonts/${file}`);
    if (!response.ok) throw new Error(`Font request failed with ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
    return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${btoa(binary)})}`;
  })().catch(() => {
    fontRules.delete(family);
    return "";
  });
  fontRules.set(family, rule);
  return rule;
}

/**
 * Adds the fonts a stored preview uses. Previews are stored without them to stay small, and an
 * SVG shown in an image element cannot reach the fonts of the page around it.
 */
export async function embedPreviewFonts(svg: string): Promise<string> {
  if (svg.includes("@font-face")) return svg;
  const used = Object.entries(PREVIEW_FONTS).filter(([family]) =>
    svg.includes(`font-family="${family}`),
  );
  const rules = await Promise.all(used.map(([family, file]) => fontRule(family, file)));
  const css = rules.join("");
  return css ? svg.replace(/<svg[^>]*>/, (tag) => `${tag}<style>${css}</style>`) : svg;
}
