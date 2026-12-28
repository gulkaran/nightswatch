import type {
  ExcalidrawElementSkeleton,
  convertToExcalidrawElements,
} from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import {
  Archive,
  Cpu,
  Database,
  Gauge,
  GitFork,
  Globe,
  HardDrive,
  Layers,
  type LucideIcon,
  Monitor,
  Radio,
  Server,
  Shield,
  Zap,
} from "lucide-react";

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

function stroke(
  color: Color,
  [fromX, fromY]: [number, number],
  [toX, toY]: [number, number],
): ExcalidrawElementSkeleton {
  const [width, height] = [toX - fromX, toY - fromY];
  return {
    type: "line",
    x: fromX,
    y: fromY,
    width,
    height,
    // Excalidraw draws nothing for a line whose points do not start at its own origin.
    points: [
      [0, 0],
      [width, height],
    ] as never,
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
      stroke(color, [width - inset, 10], [width - inset, HEIGHT - 10]),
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
    stroke(color, [0, 20], [WIDTH, 20]),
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

export interface Stencil {
  id: string;
  /** Full name, shown in Excalidraw's library. */
  name: string;
  /** Short name, shown in the Components strip. */
  label: string;
  icon: LucideIcon;
  /** The body comes first. */
  parts: ExcalidrawElementSkeleton[];
}

export const SYSTEM_DESIGN_STENCILS: readonly Stencil[] = [
  {
    id: "client",
    name: "Client / Browser",
    label: "Client",
    icon: Monitor,
    parts: browser("Client", "gray"),
  },
  {
    id: "dns",
    name: "DNS",
    label: "DNS",
    icon: Radio,
    parts: [box("DNS", "gray", "ellipse", [120, HEIGHT])],
  },
  {
    id: "cdn",
    name: "CDN",
    label: "CDN",
    icon: Globe,
    parts: [box("CDN", "yellow", "ellipse", [140, HEIGHT])],
  },
  {
    id: "load-balancer",
    name: "Load Balancer",
    label: "Load Balancer",
    icon: GitFork,
    parts: [box("Load\nBalancer", "violet", "diamond", [180, 130])],
  },
  {
    id: "api-gateway",
    name: "API Gateway",
    label: "API Gateway",
    icon: Shield,
    parts: [box("API Gateway", "violet")],
  },
  {
    id: "rate-limiter",
    name: "Rate Limiter",
    label: "Rate Limiter",
    icon: Gauge,
    parts: [box("Rate\nLimiter", "red", "diamond", [170, 120])],
  },
  {
    id: "app-server",
    name: "App Server",
    label: "App Server",
    icon: Server,
    parts: [box("App Server", "blue")],
  },
  {
    id: "worker",
    name: "Worker Service",
    label: "Worker",
    icon: Cpu,
    parts: [{ ...box("Worker", "blue"), strokeStyle: "dashed" } as ExcalidrawElementSkeleton],
  },
  {
    id: "sql",
    name: "SQL Database",
    label: "SQL DB",
    icon: Database,
    parts: cylinder("SQL DB", "green"),
  },
  {
    id: "nosql",
    name: "NoSQL Database",
    label: "NoSQL",
    icon: HardDrive,
    parts: cylinder("NoSQL DB", "orange"),
  },
  {
    id: "cache",
    name: "Cache (Redis)",
    label: "Cache",
    icon: Zap,
    parts: cylinder("Cache\n(Redis)", "red"),
  },
  {
    id: "queue",
    name: "Message Queue / Kafka",
    label: "Queue",
    icon: Layers,
    parts: queue("Queue / Kafka", "yellow"),
  },
  {
    id: "object-storage",
    name: "Object Storage (S3)",
    label: "Object Store",
    icon: Archive,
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

const STAMP_STEP = 24;

interface Point {
  x: number;
  y: number;
}

const centerOf = ({
  x,
  y,
  width,
  height,
}: Pick<ExcalidrawElement, "x" | "y" | "width" | "height">) => ({
  x: x + width / 2,
  y: y + height / 2,
});

/**
 * Makes a new copy of a stencil centered on a point. It steps diagonally past anything already
 * centered there, so repeated clicks never stack copies out of sight.
 */
export function stampStencil(
  { id, parts }: Stencil,
  convert: typeof convertToExcalidrawElements,
  center: Point,
  existing: readonly ExcalidrawElement[],
) {
  const taken = existing.filter((element) => !element.isDeleted).map(centerOf);
  const spot = { ...center };
  const near = (point: Point) =>
    Math.abs(point.x - spot.x) < STAMP_STEP / 2 && Math.abs(point.y - spot.y) < STAMP_STEP / 2;
  while (taken.some(near)) {
    spot.x += STAMP_STEP;
    spot.y += STAMP_STEP;
  }
  const elements = convert(parts);
  const [body] = elements;
  if (!body) return { groupId: null, elements };
  const from = centerOf(body);
  const groupId = `${id}-${crypto.randomUUID()}`;
  return {
    groupId,
    elements: elements.map((element) => ({
      ...element,
      x: element.x + spot.x - from.x,
      y: element.y + spot.y - from.y,
      groupIds: [groupId],
    })),
  };
}
