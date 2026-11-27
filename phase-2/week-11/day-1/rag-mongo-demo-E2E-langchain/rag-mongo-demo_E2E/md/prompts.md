# Build Prompts — RAG Testcase & User-Story Platform

> **About this document**
> This file records the phase-opening prompts used to drive development of the
> RAG pipeline (MongoDB Atlas Vector Search + multi-provider embeddings + React/MUI UI).
>
> The prompts below are **reconstructed, representative prompts** written in an
> enterprise requirements style. They are inferred from the implemented codebase
> rather than copied verbatim from the original chat sessions, so wording may
> differ from what was typed at the time, while the intent and scope match what
> was actually built.
>
> **Project:** `rag-mongo-demo`
> **Stack:** Node/Express · MongoDB Atlas (Vector + BM25) · Mistral/OpenAI/Gemini embeddings · React 19 + MUI · Vite
> **Last updated:** 2026-11-20

---

## Phase 1 — Test Cases & User Stories Ingestion

**Objective:** Stand up the first end-to-end ingestion path from a raw
spreadsheet to vector-indexed documents, for both the **test cases** and
**user stories** domains.

**Prompt:**

> Build the initial data-ingestion pipeline for our test-case and user-story
> knowledge base. Accept an Excel upload (`.xlsx`), convert each row into a
> normalized JSON document — test cases with fields `id`, `module`, `title`,
> `description`, `steps`, and `expectedResults`; user stories with their
> equivalent fields — and persist the converted output to disk. Then generate a
> `mistral-embed` (1024-dim) embedding for each document and store the document
> plus its `embedding` vector in the appropriate MongoDB Atlas collection
> (`testcases` and `user_stories`). Configure the Atlas Vector Search index for
> each collection (`numDimensions: 1024`, `path: embedding`) along with the
> filterable metadata fields. Keep the embedding provider configurable via
> environment variables (`EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`,
> `MISTRAL_API_KEY`) so we can swap providers later without code changes. Expose
> the upload and convert steps as REST endpoints the UI can call.

---

## Phase 2 — Bulk Ingestion

**Objective:** Scale ingestion from one file to many, with batching, rate-limit
resilience, progress tracking, and an additional source (Jira).

**Prompt:**

> Extend ingestion to handle bulk and multi-source loads. Add a batch
> embedding path that processes large datasets in chunks (≈50 items per batch),
> with automatic retry and exponential backoff on transient/rate-limit errors,
> per-batch success/failure logging, and an in-process job tracker exposing
> active-job status, progress, and cancellation endpoints. Support ingesting
> **user stories** into a separate `user_stories` collection (with its own
> vector and BM25 indexes) alongside test cases. Add Jira integration to browse
> projects and bulk-ingest stories directly from Jira. Ensure a single invalid
> API key or a failed batch is reported clearly and does not silently corrupt
> the run.

---

## Phase 3 — Retrieval

**Objective:** Deliver the search layer — multiple retrieval strategies plus
query preprocessing and result post-processing.

**Prompt:**

> Build the retrieval layer on top of the indexed collections. Implement
> (1) semantic **vector search** over Atlas, (2) **BM25** keyword search,
> (3) **hybrid search** combining both, and (4) a **score-fusion / reranking**
> stage to merge and re-order results. Add a query-preprocessing step
> (normalization, abbreviation mapping, synonym expansion) that runs before
> retrieval, and AI post-processing endpoints for **summarization** and
> **deduplication** of results. Make scoring weights and rerank configuration
> adjustable, support searching both the `testcases` and `user_stories`
> collections, and return clean, ranked JSON with scores and source metadata for
> the UI to render.

---

## Phase 4 — Front End

**Objective:** Provide a usable web client over the full pipeline.

**Prompt:**

> Build a React + Vite single-page front end for the whole pipeline, proxied to
> the Express API. Organize it into clear sections: **Data Pipeline**
> (Convert to JSON, Embeddings & Store, Jira browser), **Search Engines**
> (Query Preprocessing, Vector Search, BM25 Search, Hybrid Search, Score Fusion),
> **AI Processing** (Summarize & Dedup, Prompt & Schema), and **System Config**
> (Settings). Each section is its own component with forms for its inputs,
> live job/progress feedback for long-running ingestion, and a results view with
> scores and metadata. Let users manage provider keys and model/collection
> settings from the Settings screen so no `.env` editing is required for routine
> use.

---

## Phase 5 — Front End Enhancement

**Objective:** Raise the UI to an enterprise-grade standard in look and feel.

**Prompt:**

> Polish the front end to an enterprise product standard. Apply a cohesive MUI
> theme (brand palette, Inter + JetBrains Mono typography, light/dark support),
> a collapsible sidebar with grouped, icon-labeled navigation, and a stepper to
> guide users through multi-stage flows. Add notifications/toasts for success and
> error states, consistent loading and empty states, responsive layout, and
> refined data-grid result displays. Keep the component structure from the
> previous phase but improve spacing, hierarchy, and feedback so the tool reads
> as a finished internal product rather than a demo.

---

### Phase → Feature Map (as implemented)

| Phase | Key backend endpoints | Key UI components |
|-------|----------------------|-------------------|
| Test Cases & User Stories Ingestion | `/api/upload-excel`, `/api/create-embeddings` | `data/ConvertToJson`, `data/EmbeddingsStore` |
| Bulk Ingestion | `/api/create-embeddings-batch`, `/api/jira/*`, `/api/jobs/*` | `data/EmbeddingsStore`, `data/JiraBrowser` |
| Retrieval | `/api/search`, `/api/search/bm25`, `/api/search/hybrid`, `/api/search/rerank`, `/api/search/preprocess` | `search/*`, `processing/QueryPreprocessing`, `processing/SummarizationDedup` |
| Front End | (consumes all of the above) | `App.jsx`, all `components/*` |
| Front End Enhancement | — | `App.jsx` theme/layout, `settings/Settings` |

---

## Session: 2026-11-27 — Embeddings, Logging, Memory & API Docs

> These are the **actual master/bulk prompts** issued in the 2026-11-27 working
> session (captured close to verbatim), unlike the reconstructed prompts above.

### Prompt A — Embedding provider switch (Mistral → OpenAI)

> The Mistral embedding key kept failing (402 then 401). I've added an OpenAI key
> in the env file — configure it in code as an alternate to Mistral, with as few
> code changes as possible.

*Outcome:* embeddings moved to OpenAI `text-embedding-3-small`, pinned to **1024
dims** (`EMBEDDING_DIMENSIONS`) to stay compatible with the existing 1024-dim
Atlas indexes. All 6,354 test cases + 193 user stories were re-embedded in place.

### Prompt B — Request/response logging

> Create a `logs` folder in the root (like `backend/logs/token-usage-<date>.log`),
> but the log name should be the timestamp plus the action the user did in the
> UI/MongoDB, with additional context inside each log entry (JSON like the token
> log), for each request/response between MongoDB and the UI. First tell me if
> this is a major or minor change and whether it impacts the existing architecture.

*Outcome:* additive `server/requestLogger.js` middleware → `logs/<DD-MMM-YYYY>_<action>.log`,
one JSON line per MongoDB/search action, secrets redacted.

### Prompt C — LangChain conversation memory (master prompt)

> **Objective:** Integrate LangChain's memory functionality with the existing
> RAG-based Test Case Generator to store and retrieve conversation history using
> MongoDB.
>
> **Requirements:**
> 1. LangChain Integration — integrate LangChain into the existing app.
> 2. MongoDB Collection — a separate collection for memory and generation history.
> 3. Persistent Memory — maintain conversation context across sessions.
> 4. Unique Identifiers — conversation IDs, execution IDs, memory record IDs.
> 5. Generation Metadata — store query, generated test cases, conversation/execution
>    details, and date/time in MongoDB.
>
> After the 5 steps, create an understandable `architecture.md` under the `md` folder.
>
> **[STRICT]** Do not hallucinate, do not go beyond scope, and do not modify the
> existing architecture unless reviewed & approved. Do a feasibility analysis first.

*Outcome:* memory-only LangChain integration (`@langchain/mongodb`), new
`conversation_memory` + `generation_history` collections, new endpoints
`POST /api/memory/generate`, `GET /api/memory/conversation/:id`, `GET /api/memory/history`.
Generation engine left unchanged.

### Prompt D — Memory Chat UI (RAG + memory), API Docs, footer, log date

> 1. After RAG + memory implementation & validation, create Swagger API docs in the
>    UI with all necessary endpoints, placed as an **"API Docs"** option under Settings.
> 2. Fix the incorrect "Enterprise AI Stack" text at the bottom of the left menu to
>    match the current implementation.
> 3. Change the log date format to **DD-MMM-YYYY** (filename and the date inside the log).
> 4. Update `architecture.md` and `prompts.md` under `md` to reflect the new changes.
>
> **[STRICT]** Do not hallucinate, do not go beyond scope, do not modify existing
> architecture unless reviewed & approved. Feasibility analysis first.

*Outcome:* new **Memory Chat** page (AI Processing) that runs the same retrieval
steps as Prompt & Schema and remembers the conversation; **API Docs** page
(Swagger UI served at `/api/docs`); footer corrected to
`MongoDB Atlas • OpenAI • Groq • LangChain`; log date format changed to DD-MMM-YYYY.

### Phase → Feature Map (this session)

| Prompt | Key backend | Key UI |
|--------|-------------|--------|
| A — OpenAI embeddings | `embeddingService.js` (dimensions) | — |
| B — Logging | `server/requestLogger.js` | — |
| C — Memory | `memoryService.js`, `/api/memory/*` | — |
| D — Memory Chat + Docs | `/api/memory/generate` (RAG), `/api/docs` | `processing/MemoryChat`, `lib/ragPipeline`, `settings/ApiDocs` |
