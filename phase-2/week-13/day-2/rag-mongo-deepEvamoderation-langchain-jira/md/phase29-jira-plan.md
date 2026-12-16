# Phase 29 — JIRA Integration (Implementation Plan)

> ✅ **STATUS: COMPLETED & VERIFIED — 2026-12-16.**
> Added `jiraService.js` + `JiraBrowser.js`; 4 `/api/jira/*` routes; DATA-PIPELINE menu item;
> `JIRA_*` env block. Routes registered and execute; no diagnostics errors; all 4 services up;
> zero new npm dependencies. Awaiting real JIRA credentials in `.env` for live story ingest.

**Date:** 2026-12-16
**Risk:** 🟢 LOW — purely additive. No existing route or module is modified.
**Source:** `D:\GenAI\week-8\day-2\rag-mongo-demo_E2E`
**Goal:** Browse JIRA projects/stories in the UI and ingest selected stories into the
existing `user_stories` MongoDB collection (with embeddings), so they feed the existing
RAG search/retrieval unchanged.

---

## 0. Why this is low-risk

Every downstream dependency the JIRA code needs **already exists** in this workspace:

| Reuse point | Location (current repo) | Status |
|---|---|---|
| `generateEmbedding()` | `src/scripts/utilities/embeddingService.js:99` | ✅ present |
| `createUserStoryInputText()` | `server/index.js:1003` | ✅ present |
| `user_stories` collection + `USER_STORIES_COLLECTION_NAME` | `server/index.js:925` | ✅ present |
| `MongoClient` | `server/index.js:11` | ✅ present |
| `/api/search/user-stories` retrieval | `server/index.js` | ✅ present (consumes ingested rows) |
| `axios` dependency | `package.json` | ✅ present |
| Sidebar **DATA PIPELINE** section | `client/src/App.jsx:632` | ✅ extend here |

So Phase 29 is **copy service files + add 4 routes + add 1 UI component + 1 menu entry + env vars**. No new npm dependency.

---

## 1. Deliverables

### 1.1 Server — new files (copy from Week 8, verbatim)
- `src/scripts/utilities/jiraService.js`
  Exports: `fetchUserStories`, `fetchUserStoriesByKeys`, `getJiraConfig`,
  `jiraTextToPlainText`, `transformUserStory`.
- `src/scripts/data-conversion/fetch-jira-stories.js` (CLI/helper; optional but keep for parity)
- `src/scripts/search/search-jira-stories.js` (CLI/helper; optional)

### 1.2 Server — `server/index.js` additions (additive only)
1. Import block:
   ```js
   import {
     fetchUserStories,
     fetchUserStoriesByKeys,
     getJiraConfig,
     jiraTextToPlainText,
     transformUserStory,
   } from '../src/scripts/utilities/jiraService.js';
   ```
2. Helpers `createJiraApiClient()` and `getJiraAcceptanceCriteriaField()` (copy from Week 8).
3. Four new routes (copy from Week 8):
   - `GET  /api/jira/projects`
   - `GET  /api/jira/projects/:projectKey/stories`
   - `GET  /api/jira/stories`
   - `POST /api/jira/ingest`  → embeds each story via `generateEmbedding(createUserStoryInputText(story))`, `bulkWrite` upsert into `user_stories` with `sourceType: 'jira'`.
4. Add the four routes to the `GET /api` endpoint catalog object (documentation only).

### 1.3 Client — new file
- `client/src/components/data/JiraBrowser.js` (copy from Week 8; ~276 lines).
  Calls `${API_BASE}/jira/projects`, `/jira/projects/:key/stories`, `/jira/ingest`.

### 1.4 Client — `client/src/App.jsx` additions
- Import `JiraBrowser` and an icon (e.g. `BugReport as JiraIcon` from `@mui/icons-material`).
- Add one item to the **DATA PIPELINE** `items` array (`sidebarSections`, ~line 633):
  ```js
  {
    id: 'jira',
    label: 'JIRA Browser',
    icon: <JiraIcon />,
    component: JiraBrowser,
    description: 'Browse & ingest JIRA user stories',
  },
  ```

### 1.5 Environment — `.env` + `.env.example`
```
# ======================== Jira Integration ========================
JIRA_BASE_URL="https://your-site.atlassian.net"
JIRA_EMAIL="your-jira-email@example.com"
JIRA_API_TOKEN="your_jira_api_token"
JIRA_PROJECT_KEY="YOURPROJECT"
# optional: skip the field-discovery call
# JIRA_ACCEPTANCE_CRITERIA_FIELD="customfield_XXXXX"
```

### 1.6 Dependencies
**None.** `axios` is already a dependency.

---

## 2. Optional moderation hook (opt-in, recommended OFF by default)

To extend the Phase 28 guard to JIRA without changing its contract, the `/api/jira/ingest`
route may pass each story's text through `moderateInput()` before embedding, skipping or
flagging any story that returns a blocking decision. Keep it behind a flag
(e.g. `MODERATE_JIRA_INGEST=true`) so the integration stands alone. **Not required for Phase 29.**

---

## 3. Step-by-step execution order

1. Copy `jiraService.js` (+ the two helper scripts) into `src/scripts/...`.
2. Add the import block, the two helper functions, and the four routes to `server/index.js`.
3. Add the four entries to the `/api` catalog object.
4. Copy `JiraBrowser.js` into `client/src/components/data/`.
5. Wire `JiraBrowser` into `App.jsx` (import + icon + one menu item).
6. Append the `JIRA_*` block to `.env` and `.env.example`.
7. Restart the stack (`node --watch` + Vite HMR pick most of it up; a full `npm start`
   restart is cleanest for the new server imports).

---

## 4. Validation (manual + smoke)

| # | Check | Expected |
|---|---|---|
| 1 | `GET /api` | lists the four `jira*` routes |
| 2 | UI → DATA PIPELINE → **JIRA Browser** | panel loads, lists JIRA projects |
| 3 | Select a project | its user stories render |
| 4 | Select ≤25 stories → **Ingest** | success; rows upserted into `user_stories` with `sourceType:'jira'` |
| 5 | SEARCH ENGINES → **Vector Search / user-stories** | ingested JIRA stories are now retrievable |
| 6 | Missing/invalid `JIRA_*` env | route returns a clear 4xx/502 with a config message (handled by `getJiraConfig`) |

Config errors are already surfaced cleanly by `jiraService.getJiraConfig()` (throws a
descriptive error listing missing vars), so no credentials are needed to prove the wiring —
an unconfigured call returns a clean error rather than crashing.

---

## 5. Rollback

Every change is additive. To revert: delete the new files, remove the import block +
four routes from `server/index.js`, remove the one menu item + import from `App.jsx`,
and drop the `JIRA_*` env block. No existing behavior is altered.
