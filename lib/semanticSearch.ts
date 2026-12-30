import OpenAI from "openai";
import { researchPassages } from "./agentTools";
import { maskPII } from "./researchSources";
import type { DocumentMetadata } from "./storage";

// Keep a small, process-local index for repeat searches on the same upload.
const indexes = new Map<string, { expires: number; vectors: Float32Array[] }>();

async function embed(client: OpenAI, model: string, input: string[], signal: AbortSignal) {
  const result = await client.embeddings.create({ model, input, encoding_format: "float" }, {
    signal, timeout: 15000, maxRetries: 0,
  });
  const data = result.data.sort((a, b) => a.index - b.index);
  if (data.length !== input.length) throw new Error("Incomplete embeddings");
  return data.map(({ index, embedding }, i) => {
    if (index !== i || !embedding.length || embedding.length > 4096) throw new Error("Invalid embedding");
    const length = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0));
    if (!length || !Number.isFinite(length)) throw new Error("Invalid embedding");
    return Float32Array.from(embedding, (value) => value / length);
  });
}

export async function semanticSearch(
  doc: DocumentMetadata, query: string, topK: number, primary: OpenAI, signal: AbortSignal
) {
  const model = process.env.EMBEDDING_MODEL;
  if (!model) return null;
  const baseURL = process.env.EMBEDDING_BASE_URL || primary.baseURL;
  const apiKey = process.env.EMBEDDING_API_KEY || (baseURL === primary.baseURL ? primary.apiKey : undefined);
  if (!apiKey) throw new Error("Missing embedding credentials");
  const client = new OpenAI({ baseURL, apiKey });
  const passages = researchPassages(doc.textContent);
  if (passages.length > 2048) throw new Error("Document exceeds the semantic index limit");
  const key = JSON.stringify([doc.ownerId, doc.id, doc.uploadedAt, model, baseURL]);
  const cached = indexes.get(key);
  const [needle] = await embed(client, model, [query], signal);
  let vectors = cached && cached.expires > Date.now() ? cached.vectors : undefined;
  if (!vectors) {
    vectors = [];
    for (let start = 0; start < passages.length; start += 64) {
      signal.throwIfAborted();
      vectors.push(...await embed(client, model, passages.slice(start, start + 64).map(p => maskPII(p).query), signal));
    }
    if (indexes.size >= 4) indexes.delete(indexes.keys().next().value!);
    indexes.set(key, { vectors, expires: Date.now() + 3600000 });
  }
  return vectors.map((vector, index) => {
    if (vector.length !== needle.length) throw new Error("Inconsistent embedding dimensions");
    const score = vector.reduce((sum, value, i) => sum + value * needle[i], 0);
    return { index, text: passages[index], score: Math.max(-1, Math.min(1, score)) };
  }).sort((a, b) => b.score - a.score).slice(0, topK);
}
