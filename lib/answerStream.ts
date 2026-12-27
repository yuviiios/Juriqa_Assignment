import type OpenAI from "openai";
import { finalizeAnswer } from "./quoteVerification";

type Source = { id: string; originalName: string; textContent: string };

export function eventStream(
  request: Request,
  run: (send: (event: object) => void, signal: AbortSignal) => Promise<void>
) {
  const encoder = new TextEncoder();
  const cancellation = new AbortController();
  const signal = AbortSignal.any([request.signal, cancellation.signal]);
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (event: object) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        await run(send, signal);
      } catch {
        send({ error: "The answer stopped unexpectedly. Please try again." });
      } finally {
        if (!cancellation.signal.aborted) controller.close();
      }
    },
    cancel() { cancellation.abort(); },
  }), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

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
  return eventStream(request, async (send, signal) => {
    let raw = "";
    for await (const chunk of completion) {
      if (signal.aborted) return;
      const token = chunk.choices[0]?.delta?.content || "";
      if (token) {
        raw += token;
        send({ token });
      }
    }
    if (!signal.aborted) send({ done: true, ...finalizeAnswer(raw, sources, fullyRead) });
  });
}
