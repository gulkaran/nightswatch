import zlib from "node:zlib";
import { eq, inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "./client.js";
import { jobPostingDescriptions, jobPostings } from "./schema.js";

const ZSTD_LEVEL = 3;
const READ_CHUNK_SIZE = 500;

export function compressDescription(description: string): Buffer {
  return zlib.zstdCompressSync(Buffer.from(description, "utf8"), {
    params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL },
  });
}

export function decompressDescription(payload: Buffer | Uint8Array): string {
  return zlib.zstdDecompressSync(payload).toString("utf8");
}

export function getPostingDescription(db: AppDatabase, postingId: string): string {
  const row = db
    .select({ descriptionZstd: jobPostingDescriptions.descriptionZstd })
    .from(jobPostingDescriptions)
    .where(eq(jobPostingDescriptions.postingId, postingId))
    .get();
  return row ? decompressDescription(row.descriptionZstd) : "";
}

export function getPostingDescriptions(
  db: AppDatabase,
  postingIds: readonly string[],
): Map<string, string> {
  const result = new Map<string, string>();
  if (postingIds.length === 0) {
    return result;
  }
  for (let start = 0; start < postingIds.length; start += READ_CHUNK_SIZE) {
    const chunk = postingIds.slice(start, start + READ_CHUNK_SIZE);
    const rows = db
      .select({
        postingId: jobPostingDescriptions.postingId,
        descriptionZstd: jobPostingDescriptions.descriptionZstd,
      })
      .from(jobPostingDescriptions)
      .where(inArray(jobPostingDescriptions.postingId, chunk))
      .all();
    for (const row of rows) {
      result.set(row.postingId, decompressDescription(row.descriptionZstd));
    }
  }
  return result;
}

export function upsertPostingDescription(
  db: AppDatabase,
  postingId: string,
  description: string,
): void {
  if (description.length === 0) {
    db.delete(jobPostingDescriptions).where(eq(jobPostingDescriptions.postingId, postingId)).run();
    return;
  }
  const compressed = compressDescription(description);
  db.insert(jobPostingDescriptions)
    .values({ postingId, descriptionZstd: compressed })
    .onConflictDoUpdate({
      target: jobPostingDescriptions.postingId,
      set: { descriptionZstd: compressed },
    })
    .run();
}

export interface PostingFtsEntry {
  postingId: string;
  title: string;
  description: string;
  filterVerdict: string;
  baselined: boolean;
  hasApplication?: boolean;
}

export function shouldIndexPostingInFts(
  entry: Pick<PostingFtsEntry, "filterVerdict" | "baselined" | "hasApplication">,
): boolean {
  return entry.filterVerdict === "passed" && (!entry.baselined || entry.hasApplication === true);
}

export function insertPostingIntoFts(db: AppDatabase, entry: PostingFtsEntry): void {
  if (shouldIndexPostingInFts(entry)) {
    db.run(
      sql`INSERT INTO job_postings_fts (posting_id, title, description) VALUES (${entry.postingId}, ${entry.title}, ${entry.description})`,
    );
  }
}

/** Keeps `job_postings_fts` aligned with active passed postings without custom SQLite triggers. */
export function syncPostingFts(db: AppDatabase, entry: PostingFtsEntry): void {
  db.run(sql`DELETE FROM job_postings_fts WHERE posting_id = ${entry.postingId}`);
  insertPostingIntoFts(db, entry);
}

export function removePostingsFromFts(db: AppDatabase, postingIds: readonly string[]): void {
  if (postingIds.length === 0) {
    return;
  }
  for (let start = 0; start < postingIds.length; start += READ_CHUNK_SIZE) {
    const chunk = postingIds.slice(start, start + READ_CHUNK_SIZE);
    const placeholders = sql.join(
      chunk.map((id) => sql`${id}`),
      sql`, `,
    );
    db.run(sql`DELETE FROM job_postings_fts WHERE posting_id IN (${placeholders})`);
  }
}

/** Inserts one posting row, stores its compressed description when non-empty, and indexes FTS atomically. */
export function insertPostingWithDescription(
  db: AppDatabase,
  row: Omit<typeof jobPostings.$inferInsert, "hasDescription">,
  description: string,
  options?: { hasApplication?: boolean; inTransaction?: boolean },
): void {
  const hasDescription = description.length > 0;
  const write = (targetDb: AppDatabase) => {
    targetDb
      .insert(jobPostings)
      .values({ ...row, hasDescription })
      .run();
    if (hasDescription) {
      upsertPostingDescription(targetDb, row.id, description);
    }
    insertPostingIntoFts(targetDb, {
      postingId: row.id,
      title: row.title,
      description,
      filterVerdict: row.filterVerdict,
      baselined: row.baselined ?? false,
      hasApplication: options?.hasApplication,
    });
  };
  if (options?.inTransaction) {
    write(db);
    return;
  }
  db.transaction((tx) => {
    write(tx as unknown as AppDatabase);
  });
}
