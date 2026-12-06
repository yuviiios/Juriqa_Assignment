import { normalizeWhitespace } from "./quoteVerification";
import { chunkDocument, selectRelevantChunks } from "./chunks";

export interface ToolResult {
  toolName: string;
  result: string;
}

export function searchDocument(query: string, documentText: string): string {
  const normalizedQuery = normalizeWhitespace(query).toLowerCase();
  if (normalizedQuery.length < 2 || normalizedQuery.length > 200) {
    return "Search query must contain 2 to 200 characters.";
  }
  const terms = normalizedQuery.match(/[\p{L}\p{N}]+/gu) || [];
  const words = new Set(documentText.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  if (!terms.some((term) => words.has(term))) return `No passages matched "${query}". Try a broader search.`;
  const chunks = chunkDocument(documentText);
  const selected = selectRelevantChunks(chunks, query, 3);
  if (!selected.length) return `No passages matched "${query}". Try a broader search.`;
  return selected.map((chunk, index) => {
    const lower = chunk.toLowerCase();
    const terms = normalizedQuery.split(/\s+/).filter((term) => term.length > 2);
    const first = Math.min(...terms.map((term) => {
      const at = lower.indexOf(term);
      return at < 0 ? chunk.length : at;
    }));
    const start = Math.max(0, first - 250);
    return `Passage ${index + 1}: ${chunk.slice(start, start + 1800).trim()}`;
  }).join("\n---\n");
}

export function getSection(
  sectionNumber: number,
  documentText: string
): string {
  const sections = documentText.split(/\n(?=\s*\d+(?:\.\d+)*[.)]\s+)/);

  if (sectionNumber < 1 || sectionNumber > sections.length) {
    return `Section ${sectionNumber} not found. Document has ${sections.length} sections.`;
  }

  return sections[sectionNumber - 1].substring(0, 3000);
}

export function listClauses(documentText: string): string {
  const clausePatterns = [
    "termination",
    "liability",
    "governing law",
    "confidentiality",
    "indemnification",
    "warranty",
    "payment",
    "delivery",
    "intellectual property",
    "assignment",
    "amendment",
    "force majeure",
    "entire agreement",
    "severability",
  ];

  const normalizedText = documentText.toLowerCase();
  const foundClauses = clausePatterns.filter((clause) => normalizedText.includes(clause));

  if (foundClauses.length === 0) {
    return "No standard clauses detected in document.";
  }

  return foundClauses.map((clause) => {
    const index = normalizedText.indexOf(clause);
    return `${clause}: ${documentText.slice(Math.max(0, index - 80), index + 300).trim()}`;
  }).join("\n---\n");
}

export function executeToolCall(
  toolName: string,
  args: Record<string, unknown>,
  documentText: string
): ToolResult {
  try {
    let result: string;

    switch (toolName) {
      case "search_document":
        if (typeof args.query !== "string") return { toolName, result: "Missing or invalid query (string required)." };
        result = searchDocument(args.query, documentText);
        break;
      case "get_section":
        if (!Number.isInteger(args.section_number) || Number(args.section_number) < 1) {
          return { toolName, result: "Missing or invalid section_number (positive integer required)." };
        }
        result = getSection(Number(args.section_number), documentText);
        break;
      case "list_clauses":
        result = listClauses(documentText);
        break;
      default:
        result = `Unknown tool: ${toolName}`;
    }

    return { toolName, result };
  } catch (err) {
    return {
      toolName,
      result: `Error executing ${toolName}: ${err instanceof Error ? err.message : "Unknown error"}`,
    };
  }
}
