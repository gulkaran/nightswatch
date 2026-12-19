import { z } from "zod";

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
  getUpdateState(): Promise<UpdateState>;
  onUpdateState(callback: (state: UpdateState) => void): () => void;
  installUpdate(): Promise<void>;
  setAttention(snapshot: AttentionSnapshot): void;
  onOpenApplication(callback: (id: string) => void): () => void;
  /** Present only in a window on the app's own local server, where resume files are on this Mac. */
  revealFile?(path: string): void;
}
