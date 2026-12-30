import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type { VerifiedQuote } from "./quoteVerification";
import type { ResearchStep, WebResult } from "./researchSources";

// Railway provides this path when a persistent volume is attached.
export const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(process.cwd(), "data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const METADATA_DIR = path.join(DATA_DIR, "metadata");
const HISTORY_DIR = path.join(DATA_DIR, "history");

export interface DocumentMetadata {
  id: string;
  filename: string;
  originalName: string;
  uploadedAt: string;
  fileType: "pdf" | "docx";
  textContent: string;
  fileSize: number;
  ownerId: string;
}

async function ensureDirs() {
  await Promise.all([
    fs.mkdir(UPLOADS_DIR, { recursive: true }),
    fs.mkdir(METADATA_DIR, { recursive: true }),
    fs.mkdir(HISTORY_DIR, { recursive: true }),
  ]);
}

export function validId(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function saveDocument(
  id: string,
  buffer: Buffer,
  originalName: string,
  fileType: "pdf" | "docx",
  textContent: string,
  ownerId: string
): Promise<void> {
  await ensureDirs();

  const filename = `${id}.${fileType}`;
  const filepath = path.join(UPLOADS_DIR, filename);

  await fs.writeFile(filepath, buffer);

  const metadata: DocumentMetadata = {
    id,
    filename,
    originalName,
    uploadedAt: new Date().toISOString(),
    fileType,
    textContent,
    fileSize: buffer.length,
    ownerId,
  };

  const metaPath = path.join(METADATA_DIR, `${id}.json`);
  await fs.writeFile(metaPath, JSON.stringify(metadata, null, 2));
}

export async function getDocument(id: string, ownerId: string | null): Promise<DocumentMetadata | null> {
  if (!validId(id) || !ownerId) return null;
  try {
    const metaPath = path.join(METADATA_DIR, `${id}.json`);
    const data = await fs.readFile(metaPath, "utf-8");
    const doc: DocumentMetadata = JSON.parse(data);
    return doc.ownerId === ownerId ? doc : null;
  } catch {
    return null;
  }
}

export async function listDocuments(ownerId: string): Promise<DocumentMetadata[]> {
  await ensureDirs();

  try {
    const files = await fs.readdir(METADATA_DIR);
    const docs: DocumentMetadata[] = [];

    for (const file of files) {
      if (file.endsWith(".json")) {
        try {
          const data = await fs.readFile(path.join(METADATA_DIR, file), "utf-8");
          const doc: DocumentMetadata = JSON.parse(data);
          if (doc.ownerId === ownerId) docs.push(doc);
        } catch (error) {
          console.error("Skipping unreadable document metadata:", file, error);
        }
      }
    }

    return docs.sort(
      (a, b) =>
        new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteDocument(id: string, ownerId: string | null): Promise<void> {
  if (!validId(id)) throw new Error("Invalid document ID");
  const metaPath = path.join(METADATA_DIR, `${id}.json`);
  const meta = await getDocument(id, ownerId);

  if (meta) {
    const filepath = path.join(UPLOADS_DIR, path.basename(meta.filename));
    await fs.unlink(filepath).catch(() => {});
    await fs.unlink(metaPath).catch(() => {});
    const histories = await fs.readdir(HISTORY_DIR);
    for (const name of histories) {
      if (name.split(".").slice(0, -1).includes(id)) {
        await fs.unlink(path.join(HISTORY_DIR, name)).catch(() => {});
      }
    }
  }
}

export interface SavedMessage {
  role: "user" | "assistant";
  content: string;
  quotes?: VerifiedQuote[];
  workflow?: ResearchStep[];
  webResults?: WebResult[];
  incomplete?: boolean;
  confidence?: { label: string; score: number };
  coverage?: { sections: number; passages: number };
}

async function ownsSelection(key: string, owner: string | null) {
  const ids = key.split(".");
  return ids.length <= 4 && (await Promise.all(ids.map(id => getDocument(id, owner)))).every(Boolean);
}

function historyPath(id: string, threadId?: string) {
  if (threadId !== undefined && !validId(threadId)) throw new Error("Invalid thread");
  return path.join(HISTORY_DIR, threadId ? `${id}.thread-${threadId}.json` : `${id}.json`);
}

export async function getHistory(id: string, ownerId: string | null, threadId?: string): Promise<SavedMessage[]> {
  if (!(await ownsSelection(id, ownerId))) return [];
  try {
    const data = await fs.readFile(historyPath(id, threadId), "utf-8");
    const parsed: unknown = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveHistory(id: string, messages: SavedMessage[], ownerId: string | null, threadId?: string): Promise<void> {
  if (!(await ownsSelection(id, ownerId))) throw new Error("Document not found");
  await ensureDirs();
  const file = historyPath(id, threadId);
  const next = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(next, JSON.stringify(messages), "utf-8");
  await fs.rename(next, file);
}
