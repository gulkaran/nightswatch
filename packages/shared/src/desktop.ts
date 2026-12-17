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

export interface NightswatchDesktop {
  setAttention(snapshot: AttentionSnapshot): void;
  onOpenApplication(callback: (id: string) => void): () => void;
}
