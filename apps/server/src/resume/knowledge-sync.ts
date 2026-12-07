import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CandidateProfile, KnowledgeDoc, KnowledgeDocKind } from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import { getCandidateProfile, listKnowledgeDocs } from "../db/knowledge-repo.js";

export interface SyncedKnowledgeFile {
  relativePath: string;
  kind: "profile" | KnowledgeDocKind;
  title: string;
}

export interface KnowledgeSyncResult {
  knowledgeDir: string;
  files: SyncedKnowledgeFile[];
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug.length > 0 ? slug : "doc";
}

function renderProfileMarkdown(profile: CandidateProfile): string {
  const lines = [
    `# ${profile.fullName}`,
    "",
    `- Email: ${profile.email}`,
    `- Location: ${profile.location}`,
    `- Work Authorization: ${profile.workAuthorization}`,
  ];
  if (profile.targetRoles.length > 0) {
    lines.push(`- Target Roles: ${profile.targetRoles.join(", ")}`);
  }
  lines.push("", "## Summary", "", profile.summary.trim(), "");
  return lines.join("\n");
}

function renderKnowledgeDocMarkdown(doc: KnowledgeDoc): string {
  const lines = [`# ${doc.title}`, ""];
  if (doc.sourceUrl) {
    lines.push(`Source: ${doc.sourceUrl}`, "");
  }
  lines.push(doc.content.trim(), "");
  return lines.join("\n");
}

function subdirForKind(kind: Exclude<KnowledgeDocKind, "base_resume">): string {
  switch (kind) {
    case "story":
      return "stories";
    case "uploaded_doc":
      return "uploads";
    case "portfolio_snapshot":
      return "portfolio";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

async function writeIfChanged(filePath: string, content: string): Promise<void> {
  try {
    const existing = await readFile(filePath, "utf8");
    if (existing === content) {
      return;
    }
  } catch {
    // File does not exist yet.
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

async function pruneStaleEntries(
  rootDir: string,
  expectedRelativePaths: Set<string>,
  currentDir: string = rootDir,
): Promise<boolean> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  let hasKeptChild = false;

  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, absPath).split(path.sep).join("/");

    if (entry.isDirectory()) {
      const dirHasKept = await pruneStaleEntries(rootDir, expectedRelativePaths, absPath);
      if (!dirHasKept) {
        await rm(absPath, { recursive: true, force: true });
      } else {
        hasKeptChild = true;
      }
    } else if (expectedRelativePaths.has(relPath)) {
      hasKeptChild = true;
    } else {
      await rm(absPath, { force: true });
    }
  }

  return hasKeptChild;
}

export async function syncKnowledgeToDisk(input: {
  db: AppDatabase;
  dataDir: string;
}): Promise<KnowledgeSyncResult> {
  const knowledgeDir = path.join(path.resolve(input.dataDir), "knowledge");
  await mkdir(knowledgeDir, { recursive: true });

  const profile = getCandidateProfile(input.db);
  const docs = listKnowledgeDocs(input.db);

  const desiredFiles = new Map<string, { content: string; meta: SyncedKnowledgeFile }>();

  if (profile) {
    desiredFiles.set("profile.md", {
      content: renderProfileMarkdown(profile),
      meta: {
        relativePath: "profile.md",
        kind: "profile",
        title: `${profile.fullName} Profile`,
      },
    });
  }

  let baseResumeWritten = false;
  for (const doc of docs) {
    if (doc.kind === "base_resume") {
      if (baseResumeWritten) {
        continue;
      }
      baseResumeWritten = true;
      desiredFiles.set("base-resume.tex", {
        content: doc.content,
        meta: {
          relativePath: "base-resume.tex",
          kind: "base_resume",
          title: doc.title,
        },
      });
      continue;
    }

    const subdir = subdirForKind(doc.kind);
    const baseSlug = slugifyTitle(doc.title);
    let relativePath = `${subdir}/${baseSlug}.md`;
    if (desiredFiles.has(relativePath)) {
      const suffix = doc.id.replace(/[^a-zA-Z0-9]/g, "").slice(-6) || "2";
      relativePath = `${subdir}/${baseSlug}-${suffix}.md`;
    }

    desiredFiles.set(relativePath, {
      content: renderKnowledgeDocMarkdown(doc),
      meta: {
        relativePath,
        kind: doc.kind,
        title: doc.title,
      },
    });
  }

  for (const [relativePath, entry] of desiredFiles) {
    const absPath = path.join(knowledgeDir, relativePath);
    await writeIfChanged(absPath, entry.content);
  }

  const expectedSet = new Set(desiredFiles.keys());
  await pruneStaleEntries(knowledgeDir, expectedSet);

  const files = [...desiredFiles.values()]
    .map((entry) => entry.meta)
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  return {
    knowledgeDir,
    files,
  };
}
