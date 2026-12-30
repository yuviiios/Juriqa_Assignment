# Juriqa — contract intelligence

Upload a text-based PDF or DOCX contract, ask questions, and open the passages behind the answer. The app is a single-user Next.js workspace with no login.

## What works

- **Library:** PDF/DOCX upload, extraction, scanned/empty document rejection, open, download, and delete. The UI shows an explicit processing state.
- **Grounded chat:** Answers stream as drafts, then the server verifies every model-supplied quote against the correct document. Unsupported quotes invalidate the final answer. Stop retains the generated draft and labels it as unverified. Chat history is saved per document.
- **Citation navigation:** Clicking a verified quote opens its document. PDF text items are searched across all pages; multi-line and page-spanning matches highlight on each affected page, and repeated matches can be cycled. DOCX citations highlight in an extracted-text reader.
- **Large documents:** Text is split into overlapping chunks. The assistant can search the full document using keyword or semantic ranking in up to five tool rounds.
- **Multiple documents:** Ask one comparative question across two to four files. Each quote is checked against its named source.
- **Version comparison:** Compare every extracted paragraph of two documents. The view shows additions, removals, revisions, changed amounts, and a rule-based priority score with filtering and sorting.

## Run the full platform

Docker Compose runs the existing Next.js interface, a private FastAPI service, an indexing worker, PostgreSQL and Qdrant. Create a root `.env` with a random `SERVICE_KEY` of at least 32 characters, a URL-safe `POSTGRES_PASSWORD` and your approved `LLM_API_KEY`. The default provider is Groq. Set `LLM_BASE_URL` and `LLM_MODEL` for a different provider. Use the same service key on the gateway and API. Keep the database, vector store and API on a private network.

```bash
docker compose up --build --wait
```

Open [Juriqa](http://localhost:3000). The image build downloads local embedding, BM25 and reranking assets. The API applies Alembic migrations at startup. The worker indexes uploads asynchronously. Pending documents use keyword search. Only the frontend binds a host port. For an external deployment, terminate TLS at the reverse proxy and disable buffering for the chat routes.

### Research and confidentiality

The gateway checks ownership and derives a hashed session scope. FastAPI stores canonical extracted text and conversation turns in PostgreSQL. Qdrant stores dense and sparse vectors, passage IDs and scope metadata. Each search filters by owner, document and version. Local FastEmbed ONNX models run BGE embeddings and a MiniLM cross-encoder on CPU. Hybrid retrieval uses BM25 and reciprocal rank fusion, then combines the reranker and retrieval ranks.

The shared chat lets LangGraph choose tools, inspect evidence and retry within five rounds and twelve calls. Follow-ups use up to four verified turns. LiteLLM routes model calls and supports an explicitly configured fallback. A bounded process-local cache stores verified results for one hour. The model receives selected excerpts with pattern-based masking. Configure providers authorized to handle the underlying contract data. Masking and injection screening are heuristic.

The verifier checks each claim's citations against retrieved passages, document identity, exact text and numeric facts. A separate model call checks support. Next.js verifies the final quotes again. Confidence is a heuristic based on evidence coverage and retries. It is uncalibrated. Workflow shows actual actions and outcomes. The authenticated `/metrics` endpoint exposes counts and timing. Set `OTEL_EXPORTER_OTLP_ENDPOINT` to export traces.

### Contract assistant

Upload a contract or open one from the document library. Select up to four contracts in **Knowledge base**. Each question runs through the same agentic workflow. Select two files in original-to-revised order to compare versions. **New chat** starts a separate conversation for the current selection. The conversation menu preserves the original chat and remembers new thread IDs in local browser storage. The server checks ownership on every request.

An empty chat offers up to three questions based on topics detected in the selected contracts. The server checks the extracted text locally, prioritizing shared topics and numbered headings. Suggestions refresh when the selection changes. Choose one to edit it in the composer before sending. If no topic matches, enter your own question.

**Workflow** streams each action, including the PII check, retrieval, clause traversal and verification. **Citations** filters contract quotes and public web results. Select an inline citation or a quote card to highlight it in the source reader. **Preview request** shows the settings and a masked question. **Workflow diagram** outlines the stages.

The guardrail uses patterns for email, phone, SSN, card, Aadhaar, PAN, IBAN and some names, companies, addresses and passport numbers. Both research backends mask recognized values in questions and retrieved passages before model calls. Standalone semantic search masks passages before remote embedding. The trace reports detected identifiers in the question. Exact quotes can contain original values because Juriqa restores source text locally. Uploaded files and verified quotes remain in storage. Pattern matching can miss identifiers.

The full platform follows this flow.

```mermaid
flowchart TD
    UI[Research workspace] --> Gateway[Next.js session and document checks]
    Gateway --> API[FastAPI screening and conversation context]
    API -->|On| Web
    API --> Planner[LangGraph planner]
    Planner --> Tools[Scoped contract tools]
    Tools --> Retrieval[Hybrid retrieval or keyword fallback]
    Retrieval --> Links[Follow linked clauses]
    Links --> Planner
    Planner --> Draft[Stream draft]
    Draft --> Verify[Verify quotes and claim support]
    Verify -->|Retry within budget| Planner
    Verify --> Result[Verified answer or abstention]
    Result -->|Auto and insufficient evidence| Web[Allowlisted public background]
    Result --> Desk[Gateway quote check and evidence desk]
    Web --> Desk
```

### Adaptive contract research

Ask a question such as “What notice do we have to give to stop renewal?” A matching renewal clause may delegate the actual deadline to another section. When a retrieved passage names a section, clause or article, Juriqa looks up its numbered heading in the same contract and adds the opening passage to the evidence. It follows up to two hops per lookup and adds at most three linked passages per document per question. **Workflow** shows each link. Missing targets and duplicate headings require further inspection. The resolver handles explicit numbered references such as `clause 7.2(b)`. It does not resolve every drafting convention.

In the full platform’s multi-document chat, if the planner is ready to answer after retrieving evidence from only some selected files, it searches the remaining files individually while the tool budget permits. The verifier still requires a correctly attributed quote from every selected contract before accepting a comparison.

**Web background** adapts the conditional-search idea from the [IT Support Agentic RAG project](https://github.com/shrinivask007/IT-Support-Agentic-RAG-ChatBot). Choose a setting in the left sidebar.

| Setting | When Juriqa requests public background |
| --- | --- |
| Off (default) | Never. |
| Auto | After the contract answer fails citation verification, including when retrieval yields no usable answer. |
| On | For each question with a supported public topic and jurisdiction. |

Set `ENABLE_WEB_SEARCH=true` and `TAVILY_API_KEY` in the full platform to enable the integration. Only fixed topic and jurisdiction terms reach Tavily. Supported jurisdictions include UAE, UK and India. Public results appear in Citations and cannot supply contract citations. Workflow records the Auto decision. The shared /api/agentic-chat endpoint accepts documentIds, an optional threadId, maxWebResults (1–3), topK (1–10) and a question. API clients can pass `webSearchMode` as `off`, `auto` or `on`. Existing `useWebSearch` booleans still work. An explicit mode takes precedence.

### Migration and recovery

Back up the original upload volume and PostgreSQL before rollout. Keep the existing Next.js data volume mounted at `/app/data`. Existing documents register on first history access or chat. To queue all owned documents in advance, run `docker compose exec frontend node scripts/reindex.cjs`. Repeating the command is safe. Legacy history remains readable from the original volume. New turns are server-managed. Keep a single frontend replica while using filesystem storage.

Compose selects `AI_BACKEND=python`. For rollback, set `AI_BACKEND=typescript` in the Next.js environment and restart the frontend. Python conversation history is available again when Python mode resumes. Preserve the original files, database and vector volumes. Deleting a document in Python mode revokes access and clears its conversation data, then the worker removes its vectors.

### Validation and release

```bash
npm run test:unit
npm run lint
npm run build
cd backend
uv sync --locked --python 3.12
uv run pytest -q
uv run python -m evals.benchmark --local-models
cd ..
npx playwright install chromium
npm run test:e2e
```

The browser suite uses a local simulated model. The synthetic benchmark covers 50 queries across 25 provisions. The measured Recall@5 was 0.54 for keyword search and 1.00 for dense, hybrid and reranked retrieval. Reranked mean reciprocal rank was 0.886. These results measure passage retrieval on the included fixture.

GitHub Actions tests pushes and pull requests. Successful main builds publish commit-tagged images to GHCR. For SSH deployments, set the repository variable `COMPOSE_DEPLOY_ENABLED=true` and configure separate staging and production environments with `DEPLOY_HOST`, `DEPLOY_KEY` and `KNOWN_HOSTS`. Each host needs Docker Compose, registry access, and a `~/juriqa/.env` file. Configure production reviewers in GitHub. The deployment script checks service readiness and records the release tag. To roll back, redeploy the previous image pair with the corresponding Compose file.

## Run the standalone TypeScript version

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

`LLM_MODEL` selects one model for the deployment. Choose a Gemini text model that supports function calling for chat, such as [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). `GROQ_API_KEY` is a fallback for the Groq endpoint. Store keys in Railway service variables or a local `.env.local` file, which Git ignores.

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

The Railway service deploys from `main` with one replica using the root Dockerfile. Attach a persistent volume at `/app/data` and configure `LLM_API_KEY`, `LLM_BASE_URL` and `LLM_MODEL` as service variables. In the Railway service's Deploy settings, set the custom start command to `node scripts/start-frontend.cjs` and the healthcheck path to `/api/health`. The startup script prepares the mounted data directories, drops privileges and starts Next.js on Railway's assigned port. The healthcheck verifies that the volume is writable before deployment.

No demo video is included in this repository.

## Evidence handling

The model returns exact quotes in `[QUOTE]...[/QUOTE]` tags. Multi-document answers use `[QUOTE_DOC_1]`, `[QUOTE_DOC_2]`, and so on. The server collapses whitespace, checks the quote against the corresponding extracted text, and computes its own position. It never trusts model page numbers or offsets. If any quote is invalid or no quote is available, the final answer fails closed. Streaming text is marked as a draft and quote tags are hidden until verified.

PDF citation placement is computed again from PDF.js text items in the viewer. The renderer and extractor can disagree on layout, so in unusual PDFs a verified quote may be shown with a location warning instead of a false highlight.

## Part C: standalone TypeScript research

Select one or more contracts. Choose how many passages to retrieve per search (1–10, default 4). The model can call `search_document(query)`, `get_section(section_number)` and `list_clauses()`, inspect the results and search again. After five tool rounds the model gets a final turn with tools disabled. Invalid calls return an error observation that the model can use to retry.

**Stop** saves any visible draft with an unverified label.

The server caches verified contract-only answers for one hour by session, document, question, retrieval settings and model. The cache and semantic indexes are process-local. Restarting the server clears both. Existing documents work without re-uploading.

### Optional Research configuration

- **Semantic search** — Set `EMBEDDING_MODEL` to use an OpenAI-compatible embeddings endpoint. Research ranks 800-character passages with a 150-character overlap by cosine similarity. The embedding provider receives the selected contract's passages and search terms. If the endpoint is unavailable or the document exceeds 2,048 passages, Research uses keyword ranking.
- **Model fallback** — Set `LLM_FALLBACK_MODEL` to retry failed Research turns with a second tool-capable model. Both models must support streaming tool calls.
- **Web background** — Set `TAVILY_API_KEY` to enable the same Off, Auto and On settings described above. Standalone Auto uses the local quote checker. Research saves up to three public results alongside the answer. Web snippets stay outside the contract prompt and quote verifier. Without a working key, Research records the search failure and continues with the contract.

Embeddings and the fallback model use the primary endpoint and key by default. For a different provider, set both `EMBEDDING_BASE_URL` and `EMBEDDING_API_KEY`, or both `LLM_FALLBACK_BASE_URL` and `LLM_FALLBACK_API_KEY`. Use the provider's API base URL, without the endpoint path.

## Limits

- Scanned PDFs need OCR before upload; OCR is not included.
- DOCX is displayed as extracted text, so the original Word formatting is available only in the downloaded file.
- Retrieval may miss a relevant passage in a large document. A partial review is never presented as an exhaustive absence finding.
- Paragraph comparison covers the full extracted text, but its priority score and descriptions are **heuristics**, not legal judgments. Reworded clauses need human review.
- Anonymous browser sessions isolate documents, but this is not a full account system. Use an access-controlled deployment if contracts are sensitive. Documents uploaded before session isolation are hidden and cannot be accessed through the app.
