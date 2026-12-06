import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import path from "path";
import { pathToFileURL } from "url";

// Next bundles the API route separately, so PDF.js cannot resolve its default
// worker beside the bundle. The build script copies the matching worker here.
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.join(process.cwd(), "public", "pdf.worker.min.mjs")
).href;

export async function extractTextFromPDF(buffer: Buffer): Promise<string> {
  let document: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]> | undefined;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => "str" in item ? item.str : "").join(" "));
    }
    const text = pages.join("\n\n");
    if (!/[\p{L}\p{N}]/u.test(text)) {
      throw new Error("No readable text found in PDF. This may be a scanned document; please run OCR and upload it again.");
    }
    return text;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("No readable text")) throw error;
    console.error("PDF extraction failed:", error);
    throw new Error("Could not read this PDF. Check that it is valid and not password protected.");
  } finally {
    await document?.destroy();
  }
}
