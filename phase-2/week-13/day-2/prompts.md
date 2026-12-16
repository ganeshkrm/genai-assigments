# Master Prompts — RAG Mongo Demo (Extension Work)

The main/master prompts given for this workspace, in order. These cover the **extension
session** (moderation-UX refinements + Phases 29–31). The earlier base build (Phases 1–28:
RAG pipeline, DeepEval, moderation gateway) predates this session and is documented in the
codebase itself (`README.md`, `moderation-layer/`, the §28.3 integration test).

---

## A. Moderation UX refinements

**A1 — Smoke test / E2E for the UI**
> Need an example of smoke test / high-level E2E test for me to validate in UI.

**A2 — Handle the blocked-query empty page**
> 3rd test case ends up in empty page, handle the exception correctly and show it in UI.

*(Follow-up accepted: surface a human-readable moderation reason, e.g. `PROMPT_INJECTION`,
through `/api/search` to the UI alert.)*

---

## B. Feasibility of new integrations

**B1 — Feasibility analysis request**
> Few more additional integrations I need similar to those in this GitHub repo
> (`github.com/ganeshkrm/genai-assigments`). Refer the README on the main page first for context.
> - Week 8 has **JIRA integration** with RAG — `D:\GenAI\week-8\day-2\rag-mongo-demo_E2E`
> - Week 11 has **LangChain integration** with RAG — `D:\GenAI\week-11\day-1\rag-mongo-demo-E2E-langchain`
>
> Along with those, the codebases also have enhancements: **logging**, **Swagger docs link in
> UI**, a **folder for test-result screenshots**, and an **`md/` folder** for an **architecture
> md** file and a **prompt md** file.
>
> Do a feasibility analysis — can this workspace accommodate the changes **without disturbing the
> existing architecture**, purely as **extended implementations**?

**B2 — Direction after feasibility**
> Go with the recommended (additive) approach for LangChain. Do (A) write the feasibility doc
> into `md/`, then (B) produce the Phase 29 (JIRA) implementation plan.

---

## C. Execution

**C1 — Execute JIRA**
> Execute Phase 29.

**C2 — Backup checkpoint (mid-course)**
> Revert the JIRA-related changes you just started; leave the Phase-29 md file as is. I need to
> take a backup of the codebase with the implementation up to Phase 28.
> *(Resolved: no code changes had been applied yet; a non-destructive, `.env`-included zip was
> written to `backups/` without stopping the running stack.)*

**C3 — Proceed to LangChain**
> Mark Phase 29 done, and move on to Phase 30 (LangChain — additive).

**C4 — Proceed to enhancements**
> Proceed with Phase 31 (Swagger docs + UI link, logging merge, screenshots folder).

---

## D. Documentation

**D1 — README / architecture + prompts**
> Update the top-level `README.md` to document the three new features (JIRA tab, Memory Chat,
> API Docs) — but if that content is really the architecture doc, name it `architecture.md` and
> place it inside the `md/` folder. Also create `md/prompts.md` with all the main/master prompts
> for this workspace. And: where is the screenshots folder?

**D2 — Architecture diagram**
> In the architecture md file, include an **architecture diagram in text (ASCII) format**
> (example: the `user-story-to-tests-updated-ui-langchain/md/architecture.md` box-and-arrow diagram).

---

## Outcome map

| Prompt | Delivered |
|---|---|
| A1 | UI smoke-test walkthrough (happy path + 3 guardrail checks) |
| A2 | Blocked-query alert in `QuerySearch.js` + reason derivation in `moderationClient.js` |
| B1 | `md/feasibility-phase29-31.md` |
| B2 | Feasibility doc + `md/phase29-jira-plan.md` |
| C1–C4 | Phases 29 (JIRA), 30 (Memory), 31 (Swagger/logging/screenshots) — all verified |
| D1–D2 | `md/architecture.md` (with ASCII diagram), `md/prompts.md`, README feature section, `screenshots/` |
