import { NextRequest, NextResponse } from "next/server";
import { getDocument } from "@/lib/storage";
import { sessionId } from "@/lib/session";
import { compareDocuments } from "@/lib/comparison";

export async function POST(request: NextRequest) {
  try {
    const { doc1Id, doc2Id } = await request.json();
    if (typeof doc1Id !== "string" || typeof doc2Id !== "string" || doc1Id === doc2Id) {
      return NextResponse.json({ error: "Select two different documents" }, { status: 400 });
    }
    const ownerId = sessionId(request);
    const [original, revised] = await Promise.all([getDocument(doc1Id, ownerId), getDocument(doc2Id, ownerId)]);
    if (!original || !revised) {
      return NextResponse.json({ error: "One or both documents were not found" }, { status: 404 });
    }
    const changes = compareDocuments(original.textContent, revised.textContent);
    return NextResponse.json({ changes, comparedAllText: true });
  } catch (error) {
    console.error("Comparison failed:", error);
    return NextResponse.json({ error: "Comparison failed" }, { status: 500 });
  }
}
