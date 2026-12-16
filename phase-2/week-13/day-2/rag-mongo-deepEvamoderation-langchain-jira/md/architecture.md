# Architecture — RAG Mongo Demo + DeepEval (with Moderation, JIRA, Memory & API Docs)

**Last updated:** 2026-12-16

End-to-end RAG test-case management + LLM evaluation app. A React (Vite) frontend talks to an
Express backend, which is fronted by a **Moderation Guardrail Gateway** (Phase 28), persists to
**MongoDB Atlas**, evaluates with a Python **DeepEval** sidecar, and now also integrates
**JIRA** (Phase 29), **LangChain-backed conversation memory** (Phase 30), and an interactive
**Swagger API reference** (Phase 31).

---

## 1. Architecture diagram (text)

```
                          ┌──────────────────────────────────────────────────────┐
                          │            Frontend — React + Vite   :3000            │
                          │  DATA PIPELINE : Convert · Embeddings · JIRA Browser  │◀─ 29
                          │  SEARCH ENGINES: Vector · BM25 · Hybrid · Score-Fusion│
                          │  AI PROCESSING : Summarize · Prompt · Memory Chat     │◀─ 30
                          │  SYSTEM CONFIG : Settings · API Docs (Swagger)        │◀─ 31
                          └───────────────────────────┬──────────────────────────┘
                                                      │  REST  /api/*   (fetch / axios)
                                                      ▼
   ┌───────────────┐   moderate(input/output)   ┌──────────────────────────────────┐   embeddings + LLM   ┌───────────────┐
   │  Moderation   │ ◀───────────────────────── │       Backend — Express  :3001    │ ───────────────────▶ │  LLM / Embed  │
   │  Gateway      │ ─────────────────────────▶ │                                   │ ◀─────────────────── │  Providers    │
   │  :3002   (28) │   ALLOW / MASK / BLOCK      │  requestLogger ─▶ logs/*.log      │   OpenAI · Groq ·    │  (OpenAI etc) │
   └───────────────┘                            │  /api/search · /api/test-prompt   │   Gemini · Anthropic └───────────────┘
                                                │  /api/jira/*        (Phase 29)    │
   ┌───────────────┐      evaluate (metrics)    │  /api/memory/*      (Phase 30)    │   fetch stories      ┌───────────────┐
   │   DeepEval     │ ◀───────────────────────── │  /api/docs  Swagger (Phase 31)   │ ───────────────────▶ │  JIRA Cloud   │
   │  FastAPI :8000 │ ─────────────────────────▶ │                                   │ ◀─────────────────── │  REST API (29)│
   └───────────────┘                            └───────────────────┬──────────────┘                      └───────────────┘
                                                                    │  MongoClient (mongodb driver)
                                                                    ▼
                                                 ┌──────────────────────────────────┐
                                                 │        MongoDB Atlas  (DB_NAME)   │
                                                 │  testcases                        │
                                                 │  user_stories      (+ JIRA, 29)   │
                                                 │  conversation_memory  (LangChain) │◀─ 30
                                                 │  generation_history   (app-level) │◀─ 30
                                                 └──────────────────────────────────┘
```

Legend: `(28)…(31)` mark which phase added that surface. Everything from Phase 28 onward is
**additive** — it extends the base RAG app without changing existing routes or data.

---

## 2. Services & ports

| Service | Port | Tech | Role |
|---|---|---|---|
| Frontend | 3000 | React + Vite + MUI | UI for the whole pipeline |
| Backend | 3001 | Node + Express | RAG API, orchestration, logging, Swagger |
| Moderation Gateway | 3002 | Node + Express | Fail-closed input/output guardrail (Phase 28) |
| DeepEval | 8000 | Python + FastAPI | LLM evaluation metrics |

All four are launched together by `scripts/start.js` (`npm start`).

---

## 3. Request flows

**Search (moderation-gated):** UI → `POST /api/search` → `moderateInput()` to gateway.
`BLOCK/ESCALATE/SAFE_RESPONSE` → retrieval skipped, `{blocked:true, moderation:{…}}` returned
(UI shows a "blocked by guardrail" alert); `MASK` → sanitized query used for retrieval; `ALLOW`
→ normal vector search in MongoDB.

**Memory generate (Phase 30):** UI (`ragPipeline.js`) → `POST /api/memory/generate` →
`loadHistoryMessages(conversationId)` → append new turn → existing `chatCompletion()` →
`parseAndRepairLlmOutput()` → `saveTurn()` + `recordGeneration()`. A reused `conversationId`
carries context across turns; history persists in MongoDB.

**JIRA ingest (Phase 29):** UI (JIRA Browser) → `GET /api/jira/projects` / `.../stories` →
select ≤25 → `POST /api/jira/ingest` → `fetchUserStoriesByKeys()` → `generateEmbedding()` →
upsert into `user_stories` with `sourceType:'jira'` → retrievable by the existing user-stories search.

---

## 4. Feature surfaces added

| Phase | Surface | Backend | Frontend |
|---|---|---|---|
| 28 | Moderation guardrail | `moderationClient.js`, gates on `/api/search`, `/api/test-prompt`; `/api/moderation/stats` | blocked-query alert in Vector Search |
| 29 | JIRA integration | `jiraService.js`; `/api/jira/projects`, `/projects/:key/stories`, `/stories`, `/ingest` | `JiraBrowser.js` (DATA PIPELINE tab) |
| 30 | LangChain memory | `memoryService.js`; `/api/memory/generate`, `/conversation/:id`, `/history`, `/history/delete` | `MemoryChat.js` + `lib/ragPipeline.js` (AI PROCESSING tab) |
| 31 | Swagger docs + logging | `openapiSpec.js` at `/api/docs`; `requestLogger.js` deltas | `ApiDocs.js` (SYSTEM CONFIG tab) |

---

## 5. MongoDB collections

- `testcases` — base RAG corpus (unchanged).
- `user_stories` — base + **JIRA-ingested** stories (`sourceType:'jira'`).
- `conversation_memory` — LangChain `MongoDBChatMessageHistory`, one session per `conversationId`.
- `generation_history` — one app-level record per generation run.

All live in the same `DB_NAME`; the two memory collections are new and never touch the originals.

---

## 6. Configuration (`.env`)

| Group | Keys |
|---|---|
| Core | `MONGODB_URI`, `DB_NAME`, `COLLECTION_NAME`, `USER_STORIES_COLLECTION_NAME`, `VECTOR_INDEX_NAME` |
| Embeddings / LLM | `EMBEDDING_PROVIDER` (default `openai`), `OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `NVIDIA_API_KEY` |
| Moderation (28) | `MODERATION_ENABLED`, `MODERATION_URL`, `MODERATION_PORT`, `MODERATION_TOKEN` |
| JIRA (29) | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY`, *(opt)* `JIRA_ACCEPTANCE_CRITERIA_FIELD` |
| Memory (30) | `MEMORY_COLLECTION_NAME`, `HISTORY_COLLECTION_NAME`, `MEMORY_WINDOW_TURNS` |

---

## 7. Design guarantees

- **Additive:** Phases 28–31 add routes, files and collections only — no existing route, schema
  or UI flow was modified. Each phase has a documented rollback (see its `md/phase*.md`).
- **Fail-closed moderation:** no `ALLOW/WARN/MASK` decision ⇒ no normal LLM call.
- **Reuse:** JIRA ingest reuses the existing embedding pipeline + `user_stories`; memory reuses
  the existing `chatCompletion()` engine; no embedding-provider swap (already OpenAI).
- **Observability:** `requestLogger.js` writes one JSON line per mapped action to
  `logs/<DD-MM-YY>_<action>.log` (secrets redacted); `/api/docs` documents every endpoint.

---

## 8. Related docs

- `md/feasibility-phase29-31.md` — feasibility analysis & decisions
- `md/phase29-jira-plan.md` · `md/phase30-langchain-plan.md` · `md/phase31-enhancements.md`
- `md/prompts.md` — the master prompts that drove this work
- `screenshots/` — validation screenshots (per-phase)
