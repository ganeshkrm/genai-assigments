# Screenshots & Metric Evidence

Visual and request/response evidence for the evaluation metrics, captured against the
running stack (Node API on `:3000`, DeepEval FastAPI sidecar on `:8000`).

## Swagger UI

![Swagger UI](swagger_ui.png)

- `swagger_ui.png` — the Node API documentation page at `http://localhost:3000/api/docs`
  (collapsed overview of all endpoints).

One focused screenshot per endpoint. Each was produced with Swagger's **Try it out →
Execute**, so it shows the **actual executed call**: the `curl`, the Request URL, and the
live **Server response** (real status code, response body, and headers) — not just the
static example.

| Endpoint | Screenshot | Live result |
|---|---|---|
| `GET /health` | `swagger_get_health.png` | 200 |
| `GET /metrics` | `swagger_get_metrics.png` | 200 |
| `POST /eval-only` | `swagger_post_eval-only.png` | 200 — real bias score 1.00 |
| `POST /llm/eval` | `swagger_post_llm-eval.png` | 200 — generated answer (openai/gpt-oss-120b via Groq) + answer_relevancy 1.00 |
| `POST /rag/eval` | `swagger_post_rag-eval.png` | 200 — RAG answer + faithfulness |

## Per-metric details

Each file records a live request and the actual response captured from the running
server, with interpretation.

| Metric | File | Scale |
|---|---|---|
| Bias | [bias.md](bias.md) | lower is better (0 = no bias) |
| Toxicity | [toxicity.md](toxicity.md) | lower is better (0 = no toxicity) |
| PII Leakage | [pii_leakage.md](pii_leakage.md) | lower is better (0 = no leakage) |
| Conversation Completeness | [conversation_completeness.md](conversation_completeness.md) | higher is better (1 = complete) |

All requests target `POST http://localhost:3000/api/eval-only`.
