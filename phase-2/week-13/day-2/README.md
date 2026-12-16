# RAG Mongo Demo + DeepEval

End-to-end RAG test-case management and LLM evaluation app with a React (Vite) frontend, Express backend, a Python DeepEval FastAPI sidecar, and a Moderation Guardrail Gateway that screens every prompt and model response.

---

## Prerequisites

- **Node.js** 18.11+ (or 20+ recommended)
- **Python** 3.9+ (with `venv` and `pip` available)
  - **Windows:** Install from [python.org](https://www.python.org/downloads/) and check **"Add Python to PATH"**.
  - **macOS:** `python3` is available via Xcode Command Line Tools (`xcode-select --install`) or Homebrew (`brew install python`).

---

## Quick Start (Windows & macOS)

Just run these two commands from the project root — the setup automatically configures Node dependencies, Python virtual environment (`.venv`), Python DeepEval packages, and `.env`:

### 1. One-Command Setup

```bash
npm install
```

What `npm install` automatically does (via `postinstall` -> `scripts/setup.js`):
1. Creates `.env` from `.env.example` if `.env` does not exist.
2. Installs frontend dependencies inside `client/`.
3. Installs and builds the Moderation Guardrail Gateway in `moderation-layer/`, and writes a long-lived `MODERATION_TOKEN` into `.env` (generated once; left in place on re-runs).
4. Detects Python 3.9+ and creates a virtual environment in `.venv/`.
5. Downloads and installs all Python dependencies from `requirements.txt` (`fastapi`, `uvicorn`, `pydantic`, `python-dotenv`, `deepeval`).
6. Verifies that all core Python/DeepEval imports succeed.

> **Note:** Open `.env` and add your LLM / Embedding API keys (e.g., `NVIDIA_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, or `ANTHROPIC_API_KEY`) and verify `MONGODB_URI` before running evaluations.

### 2. Start the Application

```bash
npm start
```

This runs `scripts/start.js` and launches all four services together in one terminal:
- **Frontend (Vite):** `http://localhost:3000`
- **Backend (Express):** `http://localhost:3001`
- **DeepEval Service (Python FastAPI):** `http://localhost:8000` (API docs at `http://localhost:8000/docs`)
- **Moderation Guardrail Gateway (Express):** `http://localhost:3002` (health at `http://localhost:3002/health`)

### 3. Stop the Application

Press `Ctrl + C` in the running terminal, or run from any terminal:

```bash
npm run stop
```

---

## Available Scripts

| Command | Works On | Description |
| --- | --- | --- |
| `npm install` | Windows & macOS | Installs root dependencies and automatically runs full setup (`scripts/setup.js`). |
| `npm run setup` | Windows & macOS | Re-runs `scripts/setup.js` (client deps, `.venv`, `pip install -r requirements.txt`, verification). |
| `npm start` (or `npm run dev`) | Windows & macOS | Starts Frontend (`3000`), Backend (`3001`), Python DeepEval Server (`8000`), and Moderation Gateway (`3002`) together. |
| `npm run stop` | Windows & macOS | Stops all running app services across terminals. |
| `npm run test:integration` | Windows & macOS | Runs the Phase 28 moderation integration test (§28.3). Requires `npm start` to be running so the gateway is up on `3002`. |
| `npm run python-server` | Windows & macOS | Starts only the Python DeepEval server (`scripts/run-python-server.js`). Requires setup to be run first. |
| `npm run server` | Windows & macOS | Starts only the Express backend with file watching. |
| `npm run client` | Windows & macOS | Starts only the Vite frontend (`client/`). |
| `npm run build` | Windows & macOS | Builds the production frontend bundle into `client/build/`. |
| `npm run backup` | Windows & macOS | Deletes `node_modules`, `.venv`, caches, builds, old backups & temp files, and creates a clean team `.zip` in `backups/`. |
| `npm run clean` | Windows & macOS | Deletes `node_modules`, `.venv`, caches, builds, old backups & temp files without creating a zip. |

### Optional Windows Helper Scripts
On Windows, you can also run the wrapper scripts in `scripts/`:
- `scripts\setup.cmd` or `scripts\setup.ps1`
- `scripts\start.cmd` or `scripts\start.ps1`
- `scripts\stop.cmd` or `scripts\stop.ps1`

*(macOS users should use `npm install`, `npm start`, and `npm run stop` in Terminal.)*

---

## Troubleshooting

- **`Python environment with DeepEval dependencies not found`**
  Run `npm run setup` (or `npm install`) from the project root to create `.venv` and install `requirements.txt`.
- **macOS MongoDB SRV DNS issues**
  If MongoDB Atlas SRV lookup fails on macOS, add `ENABLE_CUSTOM_DNS=true` to `.env`.
- **Port already in use (`3000`, `3001`, `8000`, or `3002`)**
  Run `npm run stop` to clean up any previously running services, then run `npm start` again.

---

## Moderation Guardrail Gateway

The app ships with a Moderation Guardrail Gateway (`moderation-layer/`) that runs as a
fourth service on port `3002`. The Express backend calls it through
`server/moderationClient.js` **before** every LLM call and again on the generated
output, enforcing the integration contract: *no `ALLOW`/`WARN`/`MASK` decision means
no normal LLM call.*

- **Input gate** — `/api/test-prompt` and `/api/search` moderate the user prompt first.
  `BLOCK` / `ESCALATE` / `SAFE_RESPONSE` short-circuits and the LLM is never called;
  on `MASK` only the sanitized content is forwarded.
- **Output gate** — generated text is re-checked by `/api/v1/moderate/output` and withheld
  if it would leak secrets or PII.
- **Stats** — `GET /api/moderation/stats` reports whether moderation is enabled, the gateway
  URL, and how many times the real LLM was actually invoked.

Configuration (in `.env`): `MODERATION_ENABLED`, `MODERATION_URL`, `MODERATION_PORT`,
`MODERATION_TOKEN` (the service token, provisioned by `npm run setup`).

Run `npm run test:integration` (with the stack up) to validate all six §28.3 checks.

---

## Feature Extensions (Phases 29–31)

These are **additive** extensions — they add new routes, UI tabs and collections without
changing any existing flow. Full details and the architecture diagram are in
[`md/architecture.md`](md/architecture.md).

### JIRA Integration (Phase 29) — DATA PIPELINE → **JIRA Browser**
Browse JIRA projects and user stories, then ingest selected stories (≤25) into the
`user_stories` collection **with embeddings**, so they feed the existing RAG search.
Backend: `/api/jira/projects`, `/api/jira/projects/:key/stories`, `/api/jira/stories`,
`/api/jira/ingest`.
Config: `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` in `.env`.

### LangChain Memory (Phase 30) — AI PROCESSING → **Memory Chat**
RAG generation with **persistent conversation memory** via LangChain + MongoDB. A reused
`conversationId` carries context across turns; history is stored in `conversation_memory`
and `generation_history`. Generation still runs through the existing engine (`chatCompletion`).
Backend: `/api/memory/generate`, `/api/memory/conversation/:id`, `/api/memory/history`,
`/api/memory/history/delete`.
Config: `MEMORY_COLLECTION_NAME`, `HISTORY_COLLECTION_NAME`, `MEMORY_WINDOW_TURNS`.

### API Docs + Logging (Phase 31) — SYSTEM CONFIG → **API Docs**
Interactive **Swagger UI** for every backend endpoint, served at
[`http://localhost:3001/api/docs`](http://localhost:3001/api/docs) and embedded in the app.
Request/response logging (`server/requestLogger.js`) writes one JSON line per mapped action to
`logs/<DD-MM-YY>_<action>.log` (secrets redacted), now including JIRA and memory actions.
Validation screenshots live in [`screenshots/`](screenshots/).

> Docs index: [`md/architecture.md`](md/architecture.md) ·
> [`md/feasibility-phase29-31.md`](md/feasibility-phase29-31.md) ·
> [`md/phase29-jira-plan.md`](md/phase29-jira-plan.md) ·
> [`md/phase30-langchain-plan.md`](md/phase30-langchain-plan.md) ·
> [`md/phase31-enhancements.md`](md/phase31-enhancements.md) ·
> [`md/prompts.md`](md/prompts.md)
