import { normalizeWhitespace } from "./quoteVerification";
import { chunkDocument, rankPassages } from "./chunks";
import type OpenAI from "openai";

export const AGENT_TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "search_document",
      description: "Find ranked contract passages relevant to a term, concept or phrase.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Search phrase (2 to 200 characters)" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_section",
      description: "Read up to 3000 characters from a numbered contract section.",
      parameters: {
        type: "object",
        properties: { section_number: { type: "integer", description: "1-based section number" } },
        required: ["section_number"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_clauses",
      description: "Find references to standard clauses such as termination, liability and governing law.",
      parameters: { type: "object", properties: {} },
    },
  },
];

export interface ToolResult {
  toolName: string;
  result: string;
}

export function searchDocument(query: string, documentText: string, topK = 3): string {
  const normalizedQuery = normalizeWhitespace(query).toLowerCase();
  if (normalizedQuery.length < 2 || normalizedQuery.length > 200) {
    return "Search query must contain 2 to 200 characters.";
  }
  return describeHits(query, keywordHits(normalizedQuery, documentText, topK));
}

export function keywordHits(query: string, documentText: string, topK: number) {
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return rankPassages(researchPassages(documentText), terms).slice(0, topK)
    .map(({ chunk, index }) => ({ text: chunk, index }));
}

export function describeHits(query: string, hits: { text: string; index: number }[]) {
  if (!hits.length) return `No passages matched "${query}". Try a broader search.`;
  return hits.map(({ text, index }) => `Passage ${index + 1}: ${text.trim()}`).join("\n---\n");
}

export function researchPassages(text: string) {
  return chunkDocument(text, 800, 150);
}

export function getSection(
  sectionNumber: number,
  documentText: string
): string {
  const headings = Array.from(documentText.matchAll(/^[ \t]*(?:section\s+)?(\d+)(?:[.)])?[ \t]+/gim));
  const matches = headings.filter((heading) => Number(heading[1]) === sectionNumber);
  if (matches.length !== 1) return matches.length
    ? `Section ${sectionNumber} is ambiguous. Search for the heading instead.`
    : `Section ${sectionNumber} not found. Search for the heading instead.`;
  const start = matches[0].index;
  const end = headings[headings.indexOf(matches[0]) + 1]?.index;
  return documentText.slice(start, end).trim().slice(0, 3000);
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
  documentText: string,
  topK = 3
): ToolResult {
  try {
    let result: string;

    switch (toolName) {
      case "search_document":
        if (typeof args.query !== "string") return { toolName, result: "Missing or invalid query (string required)." };
        result = searchDocument(args.query, documentText, topK);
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
