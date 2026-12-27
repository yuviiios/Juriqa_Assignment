import OpenAI from "openai";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

export function getLLM() {
  const baseURL = (process.env.LLM_BASE_URL || GROQ_BASE_URL).replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY ||
    (baseURL === GROQ_BASE_URL ? process.env.GROQ_API_KEY : undefined);
  if (!apiKey) throw new Error("LLM_API_KEY is not configured");
  return new OpenAI({ apiKey, baseURL });
}

export function getModel() {
  return process.env.LLM_MODEL || "openai/gpt-oss-20b";
}

export function researchModels() {
  const primary = { client: getLLM(), model: getModel() };
  const model = process.env.LLM_FALLBACK_MODEL;
  if (!model) return [primary];
  const baseURL = process.env.LLM_FALLBACK_BASE_URL || primary.client.baseURL;
  const apiKey = process.env.LLM_FALLBACK_API_KEY ||
    (baseURL === primary.client.baseURL ? primary.client.apiKey : undefined);
  if (!apiKey) throw new Error("Set LLM_FALLBACK_API_KEY for the fallback provider.");
  return [primary, { client: new OpenAI({ baseURL, apiKey }), model }];
}
