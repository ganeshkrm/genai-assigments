# Master Prompt — LangChain Integration

The original instruction given to drive the LangChain model-switching work,
reproduced verbatim.

---

Objective: Integrate LangChain into the User Story-to-Test Case Generator application developed already and implement the model-switching functionality. Refer this repo - "D:\GenAI\phase2\week11\qa-bot-ts_fileupload\qa-bot-ts_fileupload" - for Langchain setup/configuration.

Requirements:

1. Integrate LangChain into the existing application.
2. Implement the model-switching component using LangChain.
3. Support switching between different LLM providers or models based on configured requirements.
4. Handle scenarios such as API rate limits (HTTP 429 errors), model availability issues, and task-specific model selection.
5. Test the implementation to verify that model switching works as expected.

Expected Outcome: An enhanced User Story-to-Test Case Generator application that uses LangChain to support configurable model switching and appropriate fallback behavior.

[STRICT] DO NOT HALLUCINATE AND DO NOT GO BEYOND THE SCOPE AND DO NOT MAKE CHANGES THAT MODIFIES THE EXISTING ARCHITECTURE UNLESS ITS REVIEWED & APPROVED

---

## Approved decisions (from the follow-up Q&A)

| # | Decision | Choice |
|---|----------|--------|
| A | Switching scope | **Env-driven only** (change `GROQ_MODEL` + restart; no UI dropdown) |
| B | Providers | **Groq models only** (existing key) |
| C | Fallback trigger | **HTTP 429 only** |
| D | Token logging | **Tokens + model + timestamp** per request, JSONL in a `logs/` folder (no prompt/response text) |
