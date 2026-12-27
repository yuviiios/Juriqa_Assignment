import type OpenAI from "openai";
import { AGENT_TOOLS } from "./agentTools";
import type { researchModels } from "./llm";

type Provider = ReturnType<typeof researchModels>[number];
type ToolCall = OpenAI.Chat.ChatCompletionMessageFunctionToolCall;

// Tool arguments can arrive across many deltas. Keep each call's fragments
// together and return the matching IDs for the next assistant/tool exchange.
export async function researchCompletion(
  provider: Provider,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  allowTools: boolean,
  send: (event: object) => void,
  signal: AbortSignal
) {
  const stream = await provider.client.chat.completions.create({
    model: provider.model,
    messages,
    max_tokens: 2048,
    stream: true,
    ...(allowTools ? { tools: AGENT_TOOLS, tool_choice: "auto" } : {}),
  }, { signal, timeout: 60000, maxRetries: 0 });

  const calls = new Map<number, ToolCall>();
  let content = "";
  for await (const chunk of stream) {
    signal.throwIfAborted();
    const delta = chunk.choices[0]?.delta;
    for (const part of delta?.tool_calls || []) {
      const call = calls.get(part.index) ?? {
        id: part.id || `call_${part.index}`, type: "function" as const,
        function: { name: "", arguments: "" },
      };
      if (part.id) call.id = part.id;
      if (part.function?.name && part.function.name !== call.function.name) {
        call.function.name += part.function.name;
      }
      call.function.arguments += part.function?.arguments || "";
      calls.set(part.index, call);
    }
    if (delta?.content) {
      content += delta.content;
      if (!calls.size) send({ token: delta.content });
    }
  }
  if (calls.size > 10) throw new Error("Too many tool calls in a single round");
  if (calls.size && content) send({ resetDraft: true });
  if (!calls.size && !content.trim()) throw new Error("Empty model response");
  return { content, calls: Array.from(calls.values()) };
}
