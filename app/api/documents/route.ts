import { NextRequest, NextResponse } from "next/server";
import { listDocuments, deleteDocument } from "@/lib/storage";
import { newSession, sessionId, setSession } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const current = sessionId(request);
    const ownerId = current || newSession();
    const docs = await listDocuments(ownerId);
    const response = NextResponse.json(
      docs.map((d) => ({
        id: d.id,
        filename: d.originalName,
        fileType: d.fileType,
        fileSize: d.fileSize,
        uploadedAt: d.uploadedAt,
      }))
    );
    response.headers.set("Cache-Control", "private, no-store");
    return current ? response : setSession(response, ownerId);
  } catch (err) {
    console.error("List error:", err);
    return NextResponse.json(
      { error: "Failed to list documents" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Document ID required" },
        { status: 400 }
      );
    }

    await deleteDocument(id, sessionId(request));

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete error:", err);
    return NextResponse.json(
      { error: "Failed to delete document" },
      { status: 500 }
    );
  }
}
