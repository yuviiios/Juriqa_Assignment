export async function consumeSSE(
  response: Response,
  onEvent: (data: any) => void
) {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${response.status})`);
  }
  if (!response.body) throw new Error("No response stream received");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  while (true) {
    const { done, value } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    let boundary = pending.indexOf("\n\n");
    while (boundary >= 0) {
      const event = pending.slice(0, boundary);
      pending = pending.slice(boundary + 2);
      const line = event.split("\n").find((part) => part.startsWith("data: "));
      if (line) onEvent(JSON.parse(line.slice(6)));
      boundary = pending.indexOf("\n\n");
    }
    if (done) break;
  }
}

// Never display a model's unverified quote as a citation while it streams.
export function previewAnswer(raw: string) {
  return raw
    .replace(/\[(QUOTE(?:_DOC_\d+)?)\][\s\S]*?(?:\[\/\1\]|$)/g, "")
    .replace(/\[\/?QUOTE[\s\S]*$/i, "")
    .replace(/\[[^\]]*$/g, "")
    .trim();
}
