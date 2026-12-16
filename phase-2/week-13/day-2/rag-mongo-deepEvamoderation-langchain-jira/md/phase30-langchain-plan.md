# Phase 30 — LangChain Integration (Implementation Plan)

> ✅ **STATUS: COMPLETED & VERIFIED — 2026-12-16.**
> Added `@langchain/core` + `@langchain/mongodb`; copied `memoryService.js`, `ragPipeline.js`,
> `MemoryChat.js`; added 4 `/api/memory/*` routes + AI-PROCESSING "Memory Chat" menu item;
> memory env block. Verified live: 2-turn round-trip persisted context
> (`turnsInContext` 0 → 1, same `conversationId`), `listHistory` reads real Mongo records,
> no diagnostics errors, all services up. Embedding layer unchanged (already OpenAI).

**Date:** 2026-12-16
**Risk:** 🟢 LOW — additive subsystem. Scoped to **LangChain-backed conversation memory**.
**Source:** `D:\GenAi\week-11\day-1\rag-mongo-demo-E2E-langchain\rag-mongo-demo_E2E`
**Approach:** ADDITIVE (the recommended option from the feasibility doc).

---

## 0. Scope clarification (important)

Inspecting Week 11 showed its "LangChain integration" is **only the memory subsystem** —
persistent conversation history + generation history via `@langchain/mongodb`. The
embeddings there are still native SDK calls (mistral/openai/gemini), **not** LangChain.

This workspace **already defaults to OpenAI embeddings** with full multi-provider support
(`embeddingService.js`), so there is **nothing to change in the embedding layer**. Phase 30
therefore reduces to adding the additive memory feature. No embedding swap, no re-embed.

---

## 1. Why this is low-risk

- `memoryService.js` is self-documented as additive: it uses **new** collections
  (`conversation_memory`, `generation_history`) and never touches `testcases` / `user_stories`.
- The memory generate route reuses the **existing** generation engine
  (`chatCompletion`, `parseAndRepairLlmOutput`) — both already imported in this server.
- The client lib `ragPipeline.js` has **no npm imports** and calls only endpoints that
  **already exist** here (`/api/search/preprocess|hybrid|rerank|summarize|deduplicate|user-stories`,
  `/api/testcases/latest-id`) plus the new `/api/memory/generate`.

| Reuse point | Location (current repo) | Status |
|---|---|---|
| `chatCompletion`, `parseAndRepairLlmOutput` | `server/index.js` (llmService import) | ✅ present |
| Multi-provider OpenAI embeddings | `src/scripts/utilities/embeddingService.js` | ✅ present (default `openai`) |
| `/api/search/*`, `/api/testcases/latest-id` | `server/index.js` | ✅ present |
| MongoDB connection pattern | reused in `memoryService.js` | ✅ compatible (`mongodb@6.8`) |

---

## 2. Deliverables

### 2.1 Dependencies (root `package.json`)
- `@langchain/core@^0.3.78`
- `@langchain/mongodb@^0.1.0`

### 2.2 Server — new file (copy verbatim)
- `src/scripts/utilities/memoryService.js`
  Exports: `newConversationId`, `loadHistoryMessages`, `saveTurn`, `recordGeneration`,
  `getConversation`, `listHistory`, `deleteGenerations`, `closeMemory`,
  `MEMORY_COLLECTION_NAME`, `HISTORY_COLLECTION_NAME`.

### 2.3 Server — `server/index.js` additions (additive only)
1. `import { randomUUID } from 'crypto';` (used by the memory generate route)
2. Memory service import block (7 functions).
3. Four routes (copy from Week 11):
   - `POST /api/memory/generate` — generate WITH persistent memory (reuses `chatCompletion`)
   - `GET  /api/memory/conversation/:conversationId`
   - `GET  /api/memory/history`
   - `POST /api/memory/history/delete`
4. Add the four routes to the `GET /api` catalog.

### 2.4 Client — new files
- `client/src/lib/ragPipeline.js` (copy; orchestrates preprocess→search→rerank→summarize→memory/generate)
- `client/src/components/processing/MemoryChat.js` (copy; the Memory Chat UI)

### 2.5 Client — `App.jsx` additions
- Import `MemoryChat` + `Memory as MemoryIcon`.
- Add one item to the **AI PROCESSING** section:
  ```js
  { id: 'memory-chat', label: 'Memory Chat', icon: <MemoryIcon />, component: MemoryChat,
    description: 'RAG generation with persistent conversation memory' }
  ```

### 2.6 Environment — `.env` + `.env.example`
```
# ======================== LangChain Memory (Phase 30) ========================
MEMORY_COLLECTION_NAME="conversation_memory"
HISTORY_COLLECTION_NAME="generation_history"
MEMORY_WINDOW_TURNS="10"
```
(All have in-code defaults, so the feature works even if these are absent.)

---

## 3. Optional moderation hook (opt-in, OFF by default)

`/api/memory/generate` calls the LLM directly (ported as-is). To extend the Phase 28
contract, it could wrap the call in `guardedGenerate`. Kept **opt-in** so the memory
feature stands alone, consistent with Phase 29. **Not required for Phase 30.**

---

## 4. Execution order

1. `npm install @langchain/core@^0.3.78 @langchain/mongodb@^0.1.0`
2. Copy `memoryService.js` → `src/scripts/utilities/`.
3. Add `randomUUID` import + memory import + 4 routes + catalog entries to `server/index.js`.
4. Copy `ragPipeline.js` → `client/src/lib/`; copy `MemoryChat.js` → `client/src/components/processing/`.
5. Wire `MemoryChat` into `App.jsx` (import + icon + one AI-PROCESSING menu item).
6. Append the memory env block to `.env` + `.env.example`.
7. Restart stack; verify.

---

## 5. Validation

| # | Check | Expected |
|---|---|---|
| 1 | `GET /api` | lists the four `memory*` routes |
| 2 | `POST /api/memory/history` (empty) | `200`, empty history list (proves wiring + Mongo) |
| 3 | UI → AI PROCESSING → **Memory Chat** | panel loads |
| 4 | Send a prompt | response renders; a `conversationId` is returned |
| 5 | Send a follow-up (same conversation) | `turnsInContext` increases — memory persists |
| 6 | Reload → **history** | prior turns/generations are listed from Mongo |
| 7 | Existing search/test-prompt flows | unchanged |

---

## 6. Rollback

Additive. Revert = delete the new files, remove the import + 4 routes from `server/index.js`,
remove the menu item + import from `App.jsx`, drop the env block, and `npm uninstall`
the two `@langchain/*` packages. New Mongo collections can be dropped if desired. No existing
behavior is altered.
