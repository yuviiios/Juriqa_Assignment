const CHUNK_SIZE = 8000;
const OVERLAP = 500;

export function chunkDocument(text: string): string[] {
  if (text.length <= CHUNK_SIZE) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + CHUNK_SIZE, text.length);

    if (end < text.length) {
      const lastNewline = text.lastIndexOf("\n", end);
      if (lastNewline > start + CHUNK_SIZE / 2) {
        end = lastNewline;
      }
    }

    chunks.push(text.substring(start, end));

    // Last chunk reaches the end of the document. Stepping back by OVERLAP
    // here would leave start < text.length and re-emit the same tail forever.
    if (end >= text.length) break;

    start = end - OVERLAP;
  }

  return chunks;
}

const STOP_WORDS = new Set([
  "what", "which", "when", "where", "why", "how", "does", "this", "that",
  "with", "from", "about", "there", "their", "contract", "document",
  "have", "has", "are", "was", "were", "and", "the", "for", "its",
]);

export function selectRelevantChunks(
  chunks: string[],
  query: string,
  maxChunks: number = 3
): string[] {
  if (chunks.length <= maxChunks) return chunks;
  const queryTerms = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length > 2 && !STOP_WORDS.has(term)))];
  if (queryTerms.length === 0) {
    return Array.from({ length: maxChunks }, (_, index) =>
      chunks[Math.round(index * (chunks.length - 1) / Math.max(1, maxChunks - 1))]);
  }
  const tokenized: string[][] = chunks.map((chunk) => chunk.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const frequencies = queryTerms.map((term) =>
    tokenized.filter((words) => words.includes(term)).length);

  const scored = chunks.map((chunk, index) => {
    const words = tokenized[index];
    const score = queryTerms.reduce((sum, term, termIndex) => {
      const count = words.filter((word) => word === term).length;
      return sum + Math.min(4, count) * Math.log(1 + chunks.length / (1 + frequencies[termIndex]));
    }, 0);
    return { chunk, index, score };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .filter((item) => item.score > 0)
    .slice(0, maxChunks)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.chunk);
}
