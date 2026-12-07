import { NextRequest, NextResponse } from "next/server";
import { getDocument, UPLOADS_DIR } from "@/lib/storage";
import { sessionId } from "@/lib/session";
import { promises as fs } from "fs";
import path from "path";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const doc = await getDocument(id, sessionId(request));
    if (!doc) {
      return NextResponse.json(
        { error: "Document not found" },
        { status: 404 }
      );
    }

    if (doc.fileType !== "pdf") {
      return NextResponse.json({ error: "This document is not a PDF" }, { status: 400 });
    }
    const filepath = path.join(UPLOADS_DIR, path.basename(doc.filename));

    const buffer = await fs.readFile(filepath);

    return new NextResponse(buffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("PDF fetch error:", err);
    return NextResponse.json(
      { error: "Failed to fetch PDF" },
      { status: 500 }
    );
  }
}
