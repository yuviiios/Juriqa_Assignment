import type OpenAI from "openai";
import { finalizeAnswer } from "./quoteVerification";

type Source = { id: string; originalName: string; textContent: string };

export async function answerStream(
  request: Request,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  sources: Source[],
  fullyRead: boolean,
  client: OpenAI,
  model: string
) {
  const completion = await client.chat.completions.create({
    model,
    max_tokens: 1600,
    stream: true,
    messages,
  }, { signal: request.signal });
  const encoder = new TextEncoder();
  let raw = "";
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (event: object) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        for await (const chunk of completion) {
          if (request.signal.aborted) break;
          const token = chunk.choices[0]?.delta?.content || "";
          if (token) {
            raw += token;
            send({ token });
          }
        }
        if (!request.signal.aborted) {
          send({ done: true, ...finalizeAnswer(raw, sources, fullyRead) });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          console.error("Answer stream failed:", error);
          send({ error: "The answer stopped unexpectedly. Please try again." });
        }
      } finally {
        controller.close();
      }
    },
  }), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
