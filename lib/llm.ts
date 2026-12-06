import Groq from "groq-sdk";

export function getLLM() {
  const apiKey = process.env.LLM_API_KEY || process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("LLM_API_KEY is not configured");
  return new Groq({
    apiKey,
    baseURL: process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1",
  });
}

export function getModel() {
  return process.env.LLM_MODEL || "openai/gpt-oss-20b";
}
