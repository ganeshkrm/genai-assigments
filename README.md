# genai-assigments

Assignment submissions for the TestLeaf GenAI course. Work is organised as
`phase-<n>/week-<n>/day-<n>/`, each folder holding the code, prompts and result
screenshots for that session's assignment.

---

## Phase 1 - ML basics, prompting and AI-assisted testing (weeks 1-4)

**Week 1 - Machine learning and model landscape**
A classification exercise on the TestLeaf ML playground (linear regression over a
multiclass election-preference dataset, 672/168 train-test split). Then a survey
of open-weight models by provider and their context windows via OpenRouter, plus
a hallucination comparison running the same unanswerable prompt across DeepSeek,
Qwen, ChatGPT and Gemini.

**Week 2 - Prompt engineering and the Groq API**
A promptathon reworking weak prompts with the ICEPOT framework across scenarios
such as API testing, role-based access control and shopping cart, with weak vs
ICEPOT output compared side by side. Day 2 moves to direct Groq API calls in
Postman: text extraction from a base64 image, text-to-speech, and translation.

**Week 3 - AI-assisted automation and Jira**
An AI browser extension that generates Playwright + TypeScript page objects and
feature files from a live page, with switchable LLM provider and model and live
token/cost tracking. Day 2 is the first build of the "User Story to Tests" app,
pulling stories from a Jira SCRUM project and generating categorised test cases.

**Week 4 - API test generation from Swagger**
An API Testcase Generator driven by an OpenAPI/Swagger spec, supplied either as
an uploaded file or a URL, following an upload - validate - generate - export
flow. Cases are grounded in the validated spec, classified Smoke / Sanity /
Regression / Functional with priority, and exported to JSON, Excel, Swagger or a
Postman collection. Day 2 covers a no-code Playwright run against the Leaftaps CRM.

---

## Phase 2 - Agents, RAG and production patterns (weeks 5-13)

**Week 5 - n8n Document QA agent**
An n8n workflow that reads a PDF from disk, extracts its text and answers
questions about it through a Groq chat model, exposed as a chat widget.

**Week 6 - n8n agent with a custom UI**
The n8n "GitHub Code Reviewer" workflow reworked from a form trigger and email
output to a Webhook entry and Respond to Webhook exit, driven by a custom React +
Vite front end (CodeLens) with an Express backend.

**Week 7 - Ingestion and embeddings**
The data-ingestion backend for the RAG project, exercised through Postman: upload
test cases and user stories from Excel, convert to JSON, and run batched Mistral
embedding jobs into MongoDB collections.

**Week 8 - End-to-end RAG pipeline**
`rag-mongo-demo_E2E`, a full RAG application on MongoDB Atlas with Mistral and
Groq. Covers query preprocessing, vector search, BM25, hybrid search and score
fusion, then summarisation and deduplication before test case generation. Runs
with-RAG and without-RAG side by side for comparison, shows the retrieved context
and linked user stories, and integrates with Jira.

**Week 9 - Resume RAG: ingestion**
A Node + TypeScript + Express + MongoDB ingestion pipeline for resumes, built
phase by phase from an architecture spec, including a batch workflow for bulk
ingestion and strict error handling (415, 413, 422).

**Week 10 - Resume RAG: retrieval and front end**
The same codebase extended with retrieval - vector search, BM25, hybrid search,
and reranking with deduplication - plus a React front end with candidate profile
views and ingestion validation.

**Week 11 - LangChain migration**
Both applications migrated to LangChain:
- `user-story-to-tests-updated-ui-langchain` - model switching layer, ordered
  fallback chain on rate limits, and per-call token usage logging.
- `rag-mongo-demo-E2E-langchain` - embedding provider switched from Mistral to
  OpenAI, request/response logging, persistent conversation memory with a Memory
  Chat UI, and Swagger API docs.

**Week 12 - LLM evaluation with DeepEval**
`deepeval-demo-assignment`, a Node/Express API fronting a Python/FastAPI DeepEval
service that scores generated answers across direct, LLM and RAG evaluation flows.
Adds safety metrics - bias, toxicity and PII leakage (all lower-is-better, with
leakage inverted from DeepEval's privacy-preservation score) - alongside
conversation completeness, plus per-action request logging and Swagger API docs.

**Week 13 - Moderation guardrails, JIRA ingestion and LangChain memory**
`rag-mongo-deepEvamoderation-langchain-jira` extends the RAG + DeepEval app with
four additive phases. A TypeScript Moderation Guardrail Gateway runs as a fourth
service and screens every prompt and generated response fail-closed - no
ALLOW/WARN/MASK decision means no LLM call - with detectors for PII, secrets,
confidential content, prompt injection, jailbreak and content safety, plus
normalization, a severity-based decision engine, masking, token auth and RBAC,
RAG groundedness and tool-authorization checks, output schema validation, a
review queue and an audit trail. On top of that: JIRA project and story browsing
with embedded ingestion into the user-stories collection, persistent
conversation memory through LangChain and MongoDB, and an interactive Swagger
reference over the whole backend.
