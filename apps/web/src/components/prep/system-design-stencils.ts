import type {
  ExcalidrawElementSkeleton,
  convertToExcalidrawElements,
} from "@excalidraw/excalidraw/data/transform";
import type { LibraryItems } from "@excalidraw/excalidraw/types";

const WIDTH = 160;
const HEIGHT = 80;

const COLORS = {
  blue: ["#1971c2", "#a5d8ff"],
  green: ["#2f9e44", "#b2f2bb"],
  violet: ["#6741d9", "#d0bfff"],
  orange: ["#e8590c", "#ffd8a8"],
  red: ["#e03131", "#ffc9c9"],
  yellow: ["#f08c00", "#ffec99"],
  gray: ["#343a40", "#e9ecef"],
} as const;

type Color = keyof typeof COLORS;

const paint = (color: Color) => ({
  strokeColor: COLORS[color][0],
  backgroundColor: COLORS[color][1],
  fillStyle: "solid" as const,
  strokeWidth: 2,
});

type BoxShape = "rectangle" | "ellipse" | "diamond";

function box(
  text: string,
  color: Color,
  shape: BoxShape = "rectangle",
  [width, height] = [WIDTH, HEIGHT],
): ExcalidrawElementSkeleton {
  return {
    type: shape,
    x: 0,
    y: 0,
    width,
    height,
    ...paint(color),
    // Type 3 is Excalidraw's adaptive corner radius.
    ...(shape === "rectangle" ? { roundness: { type: 3 } } : {}),
    label: { text, fontSize: 18, strokeColor: "#1e1e1e" },
  };
}

function stroke(color: Color, points: [number, number][]): ExcalidrawElementSkeleton {
  return {
    type: "line",
    x: 0,
    y: 0,
    points: points as never,
    ...paint(color),
    backgroundColor: "transparent",
  };
}

/** A box with vertical dividers at its right end, like messages waiting in line. */
function queue(text: string, color: Color): ExcalidrawElementSkeleton[] {
  const width = 200;
  return [
    box(text, color, "rectangle", [width, HEIGHT]),
    ...[12, 24, 36].map((inset) =>
      stroke(color, [
        [width - inset, 10],
        [width - inset, HEIGHT - 10],
      ]),
    ),
  ];
}

/** A labeled body with an elliptical lid, which is how whiteboards draw storage. */
function cylinder(text: string, color: Color): ExcalidrawElementSkeleton[] {
  return [
    { ...box(text, color, "rectangle", [140, 100]), roundness: null } as ExcalidrawElementSkeleton,
    { type: "ellipse", x: 0, y: -16, width: 140, height: 32, ...paint(color) },
  ];
}

/** A window with a title bar. */
function browser(text: string, color: Color): ExcalidrawElementSkeleton[] {
  return [
    box(text, color, "rectangle", [WIDTH, 100]),
    stroke(color, [
      [0, 20],
      [WIDTH, 20],
    ]),
    ...[12, 24, 36].map(
      (x): ExcalidrawElementSkeleton => ({
        type: "ellipse",
        x,
        y: 7,
        width: 7,
        height: 7,
        ...paint(color),
        strokeWidth: 1,
      }),
    ),
  ];
}

interface Stencil {
  id: string;
  name: string;
  parts: ExcalidrawElementSkeleton[];
}

export const SYSTEM_DESIGN_STENCILS: readonly Stencil[] = [
  { id: "client", name: "Client / Browser", parts: browser("Client", "gray") },
  { id: "dns", name: "DNS", parts: [box("DNS", "gray", "ellipse", [120, HEIGHT])] },
  { id: "cdn", name: "CDN", parts: [box("CDN", "yellow", "ellipse", [140, HEIGHT])] },
  {
    id: "load-balancer",
    name: "Load Balancer",
    parts: [box("Load\nBalancer", "violet", "diamond", [180, 130])],
  },
  { id: "api-gateway", name: "API Gateway", parts: [box("API Gateway", "violet")] },
  {
    id: "rate-limiter",
    name: "Rate Limiter",
    parts: [box("Rate\nLimiter", "red", "diamond", [170, 120])],
  },
  { id: "app-server", name: "App Server", parts: [box("App Server", "blue")] },
  {
    id: "worker",
    name: "Worker Service",
    parts: [{ ...box("Worker", "blue"), strokeStyle: "dashed" } as ExcalidrawElementSkeleton],
  },
  { id: "sql", name: "SQL Database", parts: cylinder("SQL DB", "green") },
  { id: "nosql", name: "NoSQL Database", parts: cylinder("NoSQL DB", "orange") },
  { id: "cache", name: "Cache (Redis)", parts: cylinder("Cache\n(Redis)", "red") },
  { id: "queue", name: "Message Queue / Kafka", parts: queue("Queue / Kafka", "yellow") },
  {
    id: "object-storage",
    name: "Object Storage (S3)",
    parts: cylinder("Object\nStore (S3)", "gray"),
  },
];

let library: LibraryItems | null = null;

/**
 * Builds the library once. Excalidraw drops duplicates by element id and version nonce, so every
 * canvas has to receive the same elements or the stencils would pile up on each open.
 */
export function systemDesignLibrary(convert: typeof convertToExcalidrawElements): LibraryItems {
  library ??= SYSTEM_DESIGN_STENCILS.map(({ id, name, parts }) => {
    const elements = convert(parts);
    return {
      id: `nightswatch-${id}`,
      name,
      status: "published" as const,
      created: 1,
      elements:
        parts.length > 1
          ? elements.map((element) => ({ ...element, groupIds: [`nightswatch-${id}`] }))
          : elements,
    };
  });
  return library;
}
