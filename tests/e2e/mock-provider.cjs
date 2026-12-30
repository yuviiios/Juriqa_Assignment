const http = require("node:http");
const quote = "Every answer must be supported by quotes from the document.";
const server = http.createServer(async (request, response) => {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = JSON.parse(raw);
  const messages = body.messages;
  const prompt = messages[0].content;
  const renewal = messages[1].content === "What is the renewal deadline?";
  const reply = { role: "assistant", content: "Ready" };
  if (prompt.startsWith("Resolve references")) reply.content = JSON.parse(messages[1].content).question;
  else if (prompt.startsWith("You are an independent")) reply.content = "SUPPORTED";
  else if (body.tools && messages.length === 2) {
    reply.content = null;
    reply.tool_calls = [{ id: "search_1", type: "function",
      function: renewal
        ? { name: "get_section", arguments: '{"section":"1"}' }
        : { name: "search_contract", arguments: '{"query":"supported by quotes"}' } }];
  } else if (body.stream) {
    const found = JSON.parse(messages.find(m => m.role === "tool").content);
    const citationText = renewal ? "Written notice must arrive within 45 days." : quote;
    const matches = found.filter(row => row.text.includes(citationText) && (!renewal || row.referenced_by));
    const numbers = [...new Set(matches.map(row => row.document))];
    const citations = numbers.map(n => "[QUOTE_DOC_" + n + "]" + citationText + "[/QUOTE_DOC_" + n + "]").join(" ");
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (content, reason = null) => response.write("data: " + JSON.stringify({
      id: "chatcmpl-demo", object: "chat.completion.chunk", model: body.model, created: 1,
      choices: [{ index: 0, delta: { content }, finish_reason: reason }],
    }) + "\n\n");
    send(renewal ? "The deadline is 45 days. " : "Answers need quotes. ");
    await new Promise(resolve => setTimeout(resolve, messages[1].content.includes("stop") ? 4000 : 300));
    send(citations);
    send("", "stop");
    response.end("data: [DONE]\n\n");
    return;
  }
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion", model: body.model, created: 1,
    choices: [{ index: 0, message: reply, finish_reason: reply.tool_calls ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }));
});
server.listen(3417, "127.0.0.1");
