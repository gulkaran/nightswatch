import { type KnowledgeDoc, KnowledgeDocSchema } from "@nightswatch/shared";
import { z } from "zod";
import type { SqliteDatabase } from "./client.js";

const KnowledgeDocRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  content: z.string(),
  source_url: z.string().nullable(),
  updated_at: z.string(),
});

function buildFtsMatchQuery(rawQuery: string): string | null {
  const tokens = rawQuery.match(/[\p{L}\p{N}_]+/gu);
  if (!tokens || tokens.length === 0) {
    return null;
  }

  return tokens.map((token) => `"${token.replaceAll('"', '""')}"*`).join(" ");
}

export function searchKnowledgeDocs(
  sqlite: SqliteDatabase,
  query: string,
  limit = 20,
): KnowledgeDoc[] {
  const ftsQuery = buildFtsMatchQuery(query.trim());
  if (!ftsQuery) {
    return [];
  }

  const boundedLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = sqlite
    .prepare(
      `
      SELECT
        kd.id,
        kd.kind,
        kd.title,
        kd.content,
        kd.source_url,
        kd.updated_at
      FROM knowledge_docs_fts
      JOIN knowledge_docs AS kd ON kd.rowid = knowledge_docs_fts.rowid
      WHERE knowledge_docs_fts MATCH ?
      ORDER BY bm25(knowledge_docs_fts) ASC, kd.updated_at DESC
      LIMIT ?
      `,
    )
    .all(ftsQuery, boundedLimit);

  return rows.map((row) => {
    const parsedRow = KnowledgeDocRowSchema.parse(row);
    return KnowledgeDocSchema.parse({
      id: parsedRow.id,
      kind: parsedRow.kind,
      title: parsedRow.title,
      content: parsedRow.content,
      sourceUrl: parsedRow.source_url,
      updatedAt: parsedRow.updated_at,
    });
  });
}
