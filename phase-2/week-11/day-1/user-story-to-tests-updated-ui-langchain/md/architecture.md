# Architecture — User Story → Test Case Generator

A full‑stack app that turns a user story (typed in, or pulled from Jira) into
structured test cases using an LLM, via **LangChain** with configurable model
switching and 429 fallback.

```
┌─────────────┐     POST /api/generate-tests      ┌──────────────┐   LangChain    ┌──────────┐
│  Frontend   │ ────────────────────────────────▶ │   Backend    │ ─────────────▶ │   Groq   │
│ React+Vite  │     GET  /api/jira/*               │  Express/TS  │  ChatGroq      │  (LLM)   │
│  :5173      │ ◀──────────────────────────────── │   :8091      │ ◀───────────── │          │
└─────────────┘     JSON { cases, tokens … }       └──────────────┘                └──────────┘
                                                          │ append JSONL
                                                          ▼
                                                   backend/logs/*.log
```

---

## Ports

| Service  | Port   | Notes |
|----------|--------|-------|
| Frontend | `5173` | Vite dev server (`frontend/vite.config.ts`). |
| Backend  | `8091` | Set in root `.env` (`PORT=8091`). **8090 is intentionally avoided** — it is permanently held by an unrelated app (Wondershare NativePush). |

Frontend → backend URL is set by `frontend/.env.local`
(`VITE_API_BASE_URL=http://localhost:8091/api`), which overrides `frontend/.env`.

Run both from the repo root: `npm run dev` (npm workspaces + concurrently), or
each workspace individually with `npm run dev --workspace=backend|frontend`.

---

## Frontend (`frontend/`)

- **Stack:** React 18 + TypeScript + Vite.
- **`src/App.tsx`** — single‑page UI (all styles inline in a `<style>` block, themed with CSS variables):
  - Story form (title / summary / description / acceptance criteria / additional info).
  - Jira panel — connect, pick a project, list Story issues, click to populate the form.
  - Results table — test cases with expandable per‑step detail; shows model + token chips.
  - **Dark mode toggle** (top‑right) — `data-theme` is set on `<html>`; a `:root[data-theme="dark"]`
    block overrides the palette (base background `#3c3c3c`); choice persists in `localStorage`.
    Label reads **“Dark mode – ON / OFF”**.
- **`src/api.ts`** — `fetch` wrappers for `generate-tests` and `jira/*`.
- **`src/types.ts`** — shared request/response types.

### Behavior note (Jira after Reset)
`handleConnectJira` does **not** auto‑select the first project. After connecting
(including after a Reset) the dropdown stays on **“Select a project”**; choosing a
project loads its stories (`handleJiraProjectChange`).

---

## Backend (`backend/`)

Express + TypeScript (run with `tsx watch` in dev; `tsc` build to `dist/`).

| File | Responsibility |
|------|----------------|
| `src/server.ts` | App setup, CORS, routes, `/api/health` (reports active model chain). |
| `src/routes/generate.ts` | Validates request → builds prompt → calls `GroqClient` → validates JSON response (Zod) → returns. **Unchanged by the LangChain work** (the LLM client keeps the same interface). |
| `src/routes/jira.ts` | Jira connect / projects / stories. |
| `src/schemas.ts` | Zod schemas: `GenerateRequest`, `TestCase`, `GenerateResponse` (`cases[]`, `model`, `promptTokens`, `completionTokens`). |
| `src/prompt.ts` | `SYSTEM_PROMPT` + `buildPrompt()` — instructs the model to return strict JSON. |
| `src/jira/jiraClient.ts` | Jira REST calls. |

### API
- `GET  /api/health` → `{ status, timestamp, llm: { provider, model, fallbackModels, temperature } }`
- `POST /api/generate-tests` → `{ cases[], model, promptTokens, completionTokens }`
- `GET  /api/jira/connection | /projects | /stories`

---

## LangChain integration (the model‑switching layer)

Contained entirely to the LLM layer — the API contract, Zod schemas, prompt, Jira
module, and the frontend were **not** changed.

**Dependencies:** `@langchain/core@0.3.78`, `@langchain/groq@0.2.4`.
> `@langchain/groq@0.0.16` (used by the reference repo) hard‑depends on an older
> `@langchain/core` and pulls a nested, incompatible copy. `0.2.x` peers core
> `0.3.x`, giving a single core and clean types.

### `src/llm/model.ts`
- `getModelConfig()` — reads env: `MODEL_PROVIDER` (groq), `GROQ_MODEL` (primary,
  falls back to legacy `groq_MODEL`), `GROQ_FALLBACK_MODELS` (ordered list),
  `TEMPERATURE`, `MAX_TOKENS`.
- `createGroqModel(model, temperature)` — builds a `ChatGroq` with
  `maxRetries: 0` (so a 429 surfaces immediately instead of internal backoff) and
  `maxTokens` (default **8192**) to prevent JSON truncation.
- `getModelInfo()` — summary for `/api/health`.

### `src/llm/groqClient.ts`
Keeps the original `GroqClient.generateTests(system, user)` signature and return
shape `{ content, model, promptTokens, completionTokens }` — so `generate.ts` is
untouched. Internally:
- Builds the model chain `[primary, ...fallbacks]`.
- `invokeWithFallback()` tries each model in order, **falling over only on HTTP 429**
  (`isRateLimitError`). Any other error is thrown immediately (429‑only policy).
- Reads tokens off the message (`response_metadata.tokenUsage`, with
  `usage_metadata` fallback) — not `llmOutput` (undefined with this core).
- `extractJsonContent()` strips markdown fences / surrounding prose (reasoning
  models like `gpt-oss` sometimes wrap the JSON).
- Guards truncation: a `finish_reason === "length"` response is treated as an
  explicit, logged failure (prevents a cut‑off JSON from reaching the parser).
- `maybeSimulateRateLimit()` — a **temporary test hook** gated by `SIMULATE_429`
  (`primary` | `all` | `<model>`) used to demo the 429 cascade. No effect when unset.

### `src/llm/tokenLogger.ts`
Appends one JSON line per LLM attempt to `backend/logs/token-usage-YYYY-MM-DD.log`
(JSON Lines content, `.log` extension).
Timestamps and the daily filename are in **IST (UTC+5:30)**. No prompt/response text
is stored — only tokens, model, status, attempt.

Example line:
```json
{"timestamp":"2026-11-25T02:29:03.510+05:30","provider":"groq","model":"openai/gpt-oss-120b","promptTokens":383,"completionTokens":1403,"totalTokens":1786,"status":"success","attempt":1}
```

### How the 5 requirements are met
1. **LangChain integrated** — all LLM calls go through `ChatGroq`.
2. **Model switching** — env‑driven (`GROQ_MODEL` + restart); active chain visible at `/api/health`.
3. **Configurable switching** — `GROQ_MODEL` + `GROQ_FALLBACK_MODELS`.
4. **429 / availability / task selection** — 429 fallback chain; `maxTokens` guards truncation; truncation guarded explicitly; single text‑generation task so one tuned chain.
5. **Tested** — unit‑simulated 429 cascade (11/11 assertions), all chain models verified available, and a live end‑to‑end 429 cascade driven from the UI.

---

## Configuration (root `.env`)

| Var | Purpose |
|-----|---------|
| `PORT` | Backend port (8091). |
| `CORS_ORIGIN` | Allowed frontend origin. |
| `groq_API_KEY` / `GROQ_API_KEY` | Groq API key (either casing works). |
| `MODEL_PROVIDER` | `groq`. |
| `GROQ_MODEL` | Primary model (default `openai/gpt-oss-120b`). |
| `GROQ_FALLBACK_MODELS` | Ordered fallbacks, 429‑only (`openai/gpt-oss-20b,qwen/qwen3.8-27b`). |
| `TEMPERATURE` | Sampling temperature (default 0.2). |
| `MAX_TOKENS` | Max output tokens (default 8192). |
| `SIMULATE_429` | **Temporary** test hook; leave unset in normal use. |
| `JIRA_*` | Jira base URL, email, API token, field mapping. |

**Available Groq text models on this account:** `openai/gpt-oss-120b`,
`openai/gpt-oss-20b`, `qwen/qwen3.8-27b`. (The `llama-3.x` models are **not**
available here.)

`backend/logs/` is git‑ignored.
