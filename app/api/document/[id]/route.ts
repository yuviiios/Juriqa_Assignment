import { NextRequest, NextResponse } from "next/server";
import { getDocument, UPLOADS_DIR } from "@/lib/storage";
import { sessionId } from "@/lib/session";
import { promises as fs } from "fs";
import path from "path";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const doc = await getDocument((await params).id, sessionId(request));
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  if (new URL(request.url).searchParams.has("download")) {
    const buffer = await fs.readFile(path.join(UPLOADS_DIR, path.basename(doc.filename)));
    return new NextResponse(buffer, {
      headers: {
        "Content-Type": doc.fileType === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  return NextResponse.json({ id: doc.id, filename: doc.originalName, fileType: doc.fileType, text: doc.textContent });
}
