import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { extractTextFromPDF } from "@/lib/pdfExtract";
import { extractTextFromDOCX } from "@/lib/docxExtract";
import { saveDocument } from "@/lib/storage";
import { newSession, sessionId, setSession } from "@/lib/session";
import { pythonEnabled, registerDocument } from "@/lib/aiClient";

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get("content-length")) > 51 * 1024 * 1024) {
      return NextResponse.json({ error: "File exceeds the 50 MB limit" }, { status: 413 });
    }
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const fileType = file.name.toLowerCase().endsWith(".pdf") ? "pdf"
      : file.name.toLowerCase().endsWith(".docx") ? "docx" : null;
    if (!fileType) {
      return NextResponse.json(
        { error: "Only PDF and DOCX files are supported" },
        { status: 400 }
      );
    }
    if (file.size > 50 * 1024 * 1024) {
      return NextResponse.json({ error: "File exceeds the 50 MB limit" }, { status: 413 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const validSignature = fileType === "pdf"
      ? buffer.subarray(0, 5).toString() === "%PDF-"
      : buffer.subarray(0, 2).toString() === "PK";
    if (!validSignature) {
      return NextResponse.json({ error: "This file does not appear to be a valid PDF or DOCX" }, { status: 400 });
    }
    const id = randomUUID();

    let textContent: string;

    try {
      if (fileType === "pdf") {
        textContent = await extractTextFromPDF(buffer);
      } else {
        textContent = await extractTextFromDOCX(buffer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Text extraction failed";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const current = sessionId(request);
    const ownerId = current || newSession();
    await saveDocument(id, buffer, file.name, fileType, textContent, ownerId);
    const indexStatus = pythonEnabled()
      ? await registerDocument({ id, ownerId, originalName: file.name, textContent })
          .then(data => data.status).catch(() => "retry-on-chat")
      : undefined;

    const response = NextResponse.json({
      id,
      indexStatus,
      filename: file.name,
      fileType,
      fileSize: buffer.length,
      uploadedAt: new Date().toISOString(),
    });
    return current ? response : setSession(response, ownerId);
  } catch (err) {
    console.error("Upload error:", err);
    return NextResponse.json(
      { error: "Upload failed" },
      { status: 500 }
    );
  }
}
