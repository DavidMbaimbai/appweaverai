import { createReadStream } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "./prisma";
import { getProjectObjectStream } from "./project-storage";

export const PROJECT_WORKSPACE_ROOT = path.join(
  process.cwd(),
  "public",
  "project-workspace",
);

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Rejects ids/slugs that could escape the project workspace (e.g. "..", "/"). */
export function assertSafeWorkspaceSegment(value: string) {
  if (!SAFE_SEGMENT.test(value)) {
    throw new Error("Invalid project or artifact identifier.");
  }
}

export function artifactWorkspaceDir(projectId: string, artifactSlug: string) {
  assertSafeWorkspaceSegment(projectId);
  assertSafeWorkspaceSegment(artifactSlug);
  return path.join(PROJECT_WORKSPACE_ROOT, projectId, artifactSlug);
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
};

export function getMimeType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** Ensures relative asset URLs in artifact HTML resolve under the preview API path. */
export function injectPreviewBaseHref(
  html: string,
  projectId: string,
  artifactSlug: string,
  segment: "preview" | "live" | "staging" = "preview",
) {
  const baseHref = `/api/projects/${projectId}/${segment}/${artifactSlug}/`;
  const baseTag = `<base href="${baseHref}" />`;

  if (/<base\s/i.test(html)) {
    return html.replace(/<base\s[^>]*\/?>/i, baseTag);
  }

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n  ${baseTag}`);
  }

  return `${baseTag}\n${html}`;
}

/** Remove preview-only base tags so downloaded HTML works locally. */
export function stripPreviewBaseHref(html: string) {
  return html.replace(/<base\s[^>]*\/?>\s*/i, "");
}

export function normalizeRelativePath(input: string) {
  const segments = input
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..");

  return segments.join("/");
}

export function findTextSnippet(content: string, terms: string[]) {
  const normalizedTerms = terms.map((term) => term.toLowerCase()).filter(Boolean);
  const lower = content.toLowerCase();
  const term = normalizedTerms.find((candidate) => lower.includes(candidate));
  if (!term) return null;
  const matchIndex = lower.indexOf(term);
  const start = Math.max(0, matchIndex - 100);
  return content.slice(start, start + 320).replace(/\s+/g, " ").trim();
}

export function buildDbPath(artifactSlug: string, relativePath: string) {
  const normalized = normalizeRelativePath(relativePath);
  if (!normalized) {
    throw new Error("Invalid file path.");
  }

  return `${artifactSlug}/${normalized}`;
}

function getAbsolutePath(
  projectId: string,
  artifactSlug: string,
  relativePath: string,
) {
  const normalized = normalizeRelativePath(relativePath);
  if (!normalized) {
    throw new Error("Invalid file path.");
  }

  const artifactDir = artifactWorkspaceDir(projectId, artifactSlug);
  const absolute = path.resolve(artifactDir, normalized);

  if (!absolute.startsWith(path.resolve(artifactDir) + path.sep)) {
    throw new Error("Path escapes project workspace.");
  }

  return absolute;
}

export async function listProjectFiles(
  projectId: string,
  artifactSlug?: string,
) {
  const files = await prisma.projectFile.findMany({
    where: {
      projectId,
      ...(artifactSlug ? { path: { startsWith: `${artifactSlug}/` } } : {}),
    },
    orderBy: { path: "asc" },
    select: {
      id: true,
      path: true,
      artifactId: true,
      updatedAt: true,
      sizeBytes: true,
    },
  });

  return files.map((file) => ({
    ...file,
    updatedAt: file.updatedAt.toISOString(),
  }));
}

export async function readProjectFile(
  projectId: string,
  artifactSlug: string,
  relativePath: string,
) {
  const dbPath = buildDbPath(artifactSlug, relativePath);
  const record = await prisma.projectFile.findUnique({
    where: {
      projectId_path: { projectId, path: dbPath },
    },
    select: {
      path: true,
      storageKey: true,
      project: { select: { storage: true } },
    },
  });

  if (!record) {
    return null;
  }

  const absolute = getAbsolutePath(projectId, artifactSlug, relativePath);
  try {
    return await readFile(absolute, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (!record.project.storage) throw error;
    const body = await getProjectObjectStream(record.project.storage, record.storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
  }
}

/**
 * Searches a text project file without loading local files larger than the
 * stream high-water mark into memory. Object-storage files use the shared
 * private-object reader as a fallback.
 */
export async function findProjectFileMatch(
  projectId: string,
  artifactSlug: string,
  relativePath: string,
  terms: string[],
) {
  const dbPath = buildDbPath(artifactSlug, relativePath);
  const record = await prisma.projectFile.findUnique({
    where: { projectId_path: { projectId, path: dbPath } },
    select: {
      storageKey: true,
      project: { select: { storage: true } },
    },
  });
  if (!record) return null;

  const normalizedTerms = terms.map((term) => term.toLowerCase()).filter(Boolean);
  if (normalizedTerms.length === 0) return null;
  const absolute = getAbsolutePath(projectId, artifactSlug, relativePath);

  try {
    const stream = createReadStream(absolute, { encoding: "utf8", highWaterMark: 64 * 1024 });
    let carry = "";
    for await (const chunk of stream) {
      const text = carry + chunk;
      const snippet = findTextSnippet(text, normalizedTerms);
      if (snippet) return snippet;
      carry = text.slice(-127);
    }
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (!record.project.storage) throw error;
    const body = await getProjectObjectStream(record.project.storage, record.storageKey);
    let carry = "";
    for await (const chunk of body) {
      const text = carry + (Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk);
      const snippet = findTextSnippet(text, normalizedTerms);
      if (snippet) return snippet;
      carry = text.slice(-127);
    }
    return null;
  }
}

export async function writeProjectFile({
  projectId,
  artifactSlug,
  artifactId,
  relativePath,
  content,
}: {
  projectId: string;
  artifactSlug: string;
  artifactId?: string | null;
  relativePath: string;
  content: string | Buffer;
}) {
  const normalized = normalizeRelativePath(relativePath);
  if (!normalized) {
    throw new Error("Invalid file path.");
  }

  const dbPath = buildDbPath(artifactSlug, normalized);
  const absolute = getAbsolutePath(projectId, artifactSlug, normalized);
  await mkdir(path.dirname(absolute), { recursive: true });
  if (typeof content === "string") {
    await writeFile(absolute, content, "utf8");
  } else {
    await writeFile(absolute, content);
  }

  const sizeBytes = Buffer.byteLength(content);
  const mimeType = getMimeType(normalized);
  const storageKey = `workspace/${projectId}/${artifactSlug}/${normalized}`;
  const searchText =
    typeof content === "string" && Buffer.byteLength(content, "utf8") <= 2_000_000
      ? content
      : null;

  const file = await prisma.projectFile.upsert({
    where: {
      projectId_path: { projectId, path: dbPath },
    },
    create: {
      projectId,
      artifactId: artifactId ?? null,
      path: dbPath,
      storageKey,
      mimeType,
      sizeBytes,
      searchText,
      indexedAt: searchText ? new Date() : null,
    },
    update: {
      artifactId: artifactId ?? null,
      storageKey,
      mimeType,
      sizeBytes,
      searchText,
      indexedAt: searchText ? new Date() : null,
    },
    select: {
      path: true,
      updatedAt: true,
    },
  });

  return {
    path: file.path,
    relativePath: normalized,
    updatedAt: file.updatedAt.toISOString(),
  };
}

export async function deleteProjectFile({
  projectId,
  artifactSlug,
  relativePath,
}: {
  projectId: string;
  artifactSlug: string;
  relativePath: string;
}) {
  const normalized = normalizeRelativePath(relativePath);
  if (!normalized) return;

  const dbPath = buildDbPath(artifactSlug, normalized);
  const absolute = getAbsolutePath(projectId, artifactSlug, normalized);

  await prisma.projectFile
    .delete({ where: { projectId_path: { projectId, path: dbPath } } })
    .catch(() => null);

  await unlink(absolute).catch(() => null);
}
