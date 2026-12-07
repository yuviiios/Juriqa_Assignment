# Juriqa — contract intelligence

Upload a text-based PDF or DOCX contract, ask questions, and open the passages behind the answer. The app is a single-user Next.js workspace with no login.

## What works

- **Library:** PDF/DOCX upload, extraction, scanned/empty document rejection, open, download, and delete. The UI shows an explicit processing state.
- **Grounded chat:** Answers stream as drafts, then the server verifies every model-supplied quote against the correct document. Unsupported quotes invalidate the final answer. Stop retains the generated draft and labels it as unverified. Chat history is saved per document.
- **Citation navigation:** Clicking a verified quote opens its document. PDF text items are searched across all pages; multi-line and page-spanning matches highlight on each affected page, and repeated matches can be cycled. DOCX citations highlight in an extracted-text reader.
- **Large documents:** Text is split into overlapping chunks. Query terms rank the passages sent to standard chat; partial review is disclosed. Agentic research can search the full document in up to five tool rounds.
- **Multiple documents:** Ask one comparative question across two to four files. Each quote is checked against its named source.
- **Version comparison:** Compare every extracted paragraph of two documents. The view shows additions, removals, revisions, changed amounts, and a rule-based priority score with filtering and sorting.

## Run locally

Requires Node.js 22 or later. Railway uses the version in `.node-version`.

```bash
npm ci
cp .env.local.example .env.local
# Edit .env.local with your provider credentials and model
npm run dev
```

The AI provider must expose an OpenAI-compatible chat completions API with streaming and tool calls. The supplied example uses Groq:

```env
LLM_API_KEY=your_api_key_here
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=openai/gpt-oss-20b
DATA_DIR=./data
```

For Google Gemini, set the three `LLM_*` variables together. Use a key from [Google AI Studio](https://aistudio.google.com/apikey).

```env
LLM_API_KEY=your_gemini_api_key_here
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=gemini-3.5-flash-lite
```

`LLM_MODEL` selects one model for the deployment. Choose a Gemini text model that supports function calling for Research mode, such as [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). `GROQ_API_KEY` is a fallback for the Groq endpoint. Store keys in Railway service variables or a local `.env.local` file, which Git ignores.

```bash
npm run test:unit
npm run lint
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000).

## Storage and deployment

Live demo: [Juriqa on Railway](https://juriqaassignment-production.up.railway.app/). Each browser receives a private session cookie, and document listing, reading, chat, comparison, history, and deletion require that session. Files remain on the Railway volume, not on the visitor's device. Clearing cookies loses access; there is no account recovery. Use sample contracts for the public demo.

`DATA_DIR` contains uploads, extracted text, metadata and chat history. The current filesystem store is intended for a single server instance. A stateless serverless deployment without persistent storage will lose documents and is not a supported production configuration.

The Railway service deploys from `main` with one replica. Attach a persistent volume at `/app/data`; the app automatically uses Railway's `RAILWAY_VOLUME_MOUNT_PATH` when present. Configure `LLM_API_KEY`, `LLM_BASE_URL`, and `LLM_MODEL` as service variables. Set the start command to `npx next start --hostname 0.0.0.0 --port $PORT` and the healthcheck path to `/api/health`. The healthcheck verifies that the mounted data directory is writable before a deployment becomes active. Generate a public domain only when you are ready for an unauthenticated demo.

No demo video is included in this repository.

## Evidence handling

The model returns exact quotes in `[QUOTE]...[/QUOTE]` tags. Multi-document answers use `[QUOTE_DOC_1]`, `[QUOTE_DOC_2]`, and so on. The server collapses whitespace, checks the quote against the corresponding extracted text, and computes its own position. It never trusts model page numbers or offsets. If any quote is invalid or no quote is available, the final answer fails closed. Streaming text is marked as a draft and quote tags are hidden until verified.

PDF citation placement is computed again from PDF.js text items in the viewer. The renderer and extractor can disagree on layout, so in unusual PDFs a verified quote may be shown with a location warning instead of a false highlight.

## Part C: agentic document research

I chose agentic research because it gives the model a way to look beyond the initial retrieval window for targeted questions. It can call `search_document(query)`, `get_section(section_number)`, and `list_clauses()`, inspect results, and search again. The loop is capped at five research rounds. Unknown tools, invalid parameters and malformed JSON return an error observation to the model; they do not crash the request. Final quotes pass through the same verifier as standard chat.

## Limits

- Scanned PDFs need OCR before upload; OCR is not included.
- DOCX is displayed as extracted text, so the original Word formatting is available only in the downloaded file.
- Retrieval may miss a relevant passage in a large document. A partial review is never presented as an exhaustive absence finding.
- Paragraph comparison covers the full extracted text, but its priority score and descriptions are **heuristics**, not legal judgments. Reworded clauses need human review.
- Anonymous browser sessions isolate documents, but this is not a full account system. Use an access-controlled deployment if contracts are sensitive. Documents uploaded before session isolation are hidden and cannot be accessed through the app.
