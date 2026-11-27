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
