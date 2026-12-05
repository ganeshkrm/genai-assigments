# Architecture

## Runtime components

- **Node/Express UI and API server**: exposes direct, LLM, RAG, metrics, health, Swagger, and logging endpoints.
- **Python/FastAPI DeepEval server**: converts evaluation requests into DeepEval test cases and runs supported metrics.
- **LLM providers**: Groq and OpenAI are used for answer generation and DeepEval model-backed evaluation.
- **RAG service**: the existing placeholder retrieval service supplies context; it can be replaced without changing the API contract.

## Evaluation flow

1. The Node API receives `/api/eval-only`, `/api/llm/eval`, or `/api/rag/eval`.
2. Node builds an evaluation payload with `query`, `output`, optional `context`, and `metric`.
3. Node forwards the payload to `POST /eval` on the Python FastAPI service.
4. FastAPI validates metric requirements and creates an `LLMTestCase` or `ConversationalTestCase`.
5. The selected DeepEval metric returns a score and reason, and FastAPI returns both the results array and legacy fields.

## Supported metrics

Faithfulness, answer relevancy, contextual precision, contextual recall, conversation completeness, hallucination, bias, toxicity, and PII leakage.

Bias, toxicity, and PII leakage require `query` and `output`. Bias, toxicity, PII leakage, and hallucination use lower-is-better scores.

> **PII leakage scoring note:** DeepEval's native `PIILeakageMetric` scores privacy *preservation* (1.0 = fully private, 0.0 = full leakage). The FastAPI server inverts this (`leakage = 1 - preservation`) so PII leakage is reported lower-is-better (0.0 = no leakage, 1.0 = exposure), consistent with the other safety metrics. See `evaluate_pii_leakage` in `deepeval_server.py`.

## Logging

The Node request middleware writes redacted JSON Lines to `logs/DD-MMM-YYYY_<action>.log`. It records timestamp, date, action, method, path, status, duration, request fields, and response fields. Sensitive keys are replaced with `[REDACTED]`.

## API documentation

- Node Swagger UI: `/api/docs`
- Node OpenAPI document: `/api/docs/swagger.json`
- FastAPI Swagger UI: `http://localhost:8000/docs`
- FastAPI OpenAPI document: `http://localhost:8000/openapi.json`
