import { z } from "zod";
import type { DesktopBrowserBridge } from "./browser.js";

export const AttentionSnapshotSchema = z.object({
  count: z.number().int().nonnegative(),
  ready: z.array(
    z.object({
      id: z.string().min(1),
      company: z.string().min(1),
      title: z.string().min(1),
    }),
  ),
});

export type AttentionSnapshot = z.infer<typeof AttentionSnapshotSchema>;

export const UpdateStateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["disabled", "idle", "checking"]) }),
  z.object({ kind: z.literal("downloading"), percent: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("available"), version: z.string().min(1) }),
  z.object({ kind: z.literal("ready"), version: z.string().min(1) }),
  z.object({ kind: z.literal("error"), message: z.string() }),
]);
export type UpdateState = z.infer<typeof UpdateStateSchema>;

export interface NightswatchDesktop {
  /** `inset` when the window hides its title bar and the page draws under the traffic lights. */
  titleBar: "inset" | "native";
  getUpdateState(): Promise<UpdateState>;
  onUpdateState(callback: (state: UpdateState) => void): () => void;
  installUpdate(): Promise<void>;
  setAttention(snapshot: AttentionSnapshot): void;
  onOpenApplication(callback: (id: string) => void): () => void;
  browser?: DesktopBrowserBridge;
}
