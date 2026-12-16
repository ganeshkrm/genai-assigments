/**
 * RAG pipeline for the Memory Chat page.
 *
 * Runs the same retrieval + prompt-assembly steps the "Prompt & Schema" page uses,
 * so Memory Chat produces the same style of grounded test cases. Self-contained and
 * additive — it does not import or modify the existing Prompt & Schema component.
 *
 * Returns { fullPrompt, ragMeta } for POST /api/memory/generate.
 */
const API = 'http://localhost:3001';

const DEFAULT_PROMPT_TEMPLATE = `# HEALTHCARE TEST CASE GENERATION

## INSTRUCTION
Generate high-quality test cases for the user story using retrieved test case context. Each must:
- Include 5-8 detailed, numbered test steps
- Define measurable expected results
- Cover positive, negative, boundary, and edge cases
- Reference source test cases when context is available

## CONTEXT
MongoDB database with 6,000+ healthcare test cases covering Patient Registration, Laboratory, Ward Management, Billing, Prescription, Diagnostics.

## PERSONA
Senior QA Engineer with healthcare systems expertise (HIPAA, HMS, PHI/PII).

## TONE
Professional, technical. Use precise healthcare terminology. Measurable language. Compliance awareness.`;

async function postJson(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res;
}

/**
 * @param {string} userStory - the user's request / user story text
 * @param {object} opts - { count = 6, onStep(stepText) }
 * @returns {{ fullPrompt: string, ragMeta: object }}
 */
export async function runRagPipeline(userStory, opts = {}) {
  const count = opts.count || 6;
  const step = typeof opts.onStep === 'function' ? opts.onStep : () => {};

  // Step 1: preprocess the query
  step('Step 1/7: Preprocessing query (synonyms & abbreviations)...');
  let finalQuery = userStory;
  try {
    const pre = await postJson('/api/search/preprocess', {
      query: userStory,
      options: { enableAbbreviations: true, enableSynonyms: true, maxSynonymVariations: 5, smartExpansion: true, preserveTestCaseIds: true },
    });
    if (pre.ok) {
      const d = await pre.json();
      finalQuery = d.processedQuery || userStory;
    }
  } catch { /* preprocessing is best-effort */ }

  // Step 2: hybrid search over existing test cases
  step('Step 2/7: Hybrid search (BM25 + vector) over saved test cases...');
  const searchRes = await postJson('/api/search/hybrid', { query: finalQuery, limit: 50, bm25Weight: 0.4, vectorWeight: 0.6 });
  if (!searchRes.ok) throw new Error(`Search failed: ${searchRes.status}`);
  const searchData = await searchRes.json();

  // Step 3: similar user stories
  step('Step 3/7: Finding similar user stories...');
  let userStories = [];
  try {
    const us = await postJson('/api/search/user-stories', { query: finalQuery, limit: 10, bm25Weight: 0.4, vectorWeight: 0.6 });
    if (us.ok) userStories = (await us.json()).results || [];
  } catch { /* optional */ }

  // Step 4: rerank
  step('Step 4/7: Re-ranking results...');
  let reranked = [];
  try {
    const rr = await postJson('/api/search/rerank', { query: finalQuery, limit: 10, fusionMethod: 'rrf', rerankTopK: 50, bm25Weight: 0.4, vectorWeight: 0.6 });
    reranked = rr.ok ? ((await rr.json()).results || []) : (searchData.results || []).slice(0, 10);
  } catch {
    reranked = (searchData.results || []).slice(0, 10);
  }

  // Step 5: deduplicate
  step('Step 5/7: Removing near-duplicate context cases...');
  let finalResults = reranked;
  if (finalResults.length > 5) {
    try {
      const noEmb = finalResults.map(({ embedding, ...rest }) => rest);
      const dd = await postJson('/api/search/deduplicate', { results: noEmb, threshold: 0.95 });
      if (dd.ok) finalResults = (await dd.json()).deduplicated || finalResults;
    } catch { /* optional */ }
  }

  const topResults = finalResults.slice(0, 10);
  if (topResults.length === 0) throw new Error('No matching test cases found in the database for this request.');

  // Step 6: summarize retrieved context
  step('Step 6/7: Summarizing retrieved context...');
  const topForSummary = topResults.slice(0, 5).map(({ embedding, ...rest }) => rest);
  const sumRes = await postJson('/api/search/summarize', { results: topForSummary, summaryType: 'detailed', maxTokens: 800 });
  if (!sumRes.ok) throw new Error(`Summarization failed: ${sumRes.status}`);
  const summaryData = await sumRes.json();

  // Step 7: assemble the grounded prompt
  step('Step 7/7: Assembling grounded prompt...');
  let nextTestCaseId = 'TC_RAG_001';
  try {
    const idRes = await fetch(`${API}/api/testcases/latest-id`);
    if (idRes.ok) nextTestCaseId = (await idRes.json()).nextTestCaseId || nextTestCaseId;
  } catch { /* optional */ }

  const essentialTestCases = topResults.slice(0, 5).map((tc) => ({
    id: tc.id || tc.testCaseId,
    module: tc.module,
    title: tc.title || tc.testCaseTitle,
    priority: tc.priority,
    preconditions: tc.preconditions || tc.precondition || 'Hospital standard environment',
    stepsSummary: typeof tc.steps === 'string' ? tc.steps.split(/\r?\n/).slice(0, 4).join('; ') : (tc.testSteps || ''),
    expectedResults: tc.expectedResults || tc.expectedResult,
  }));
  const citationIds = essentialTestCases.map((c) => c.id).filter(Boolean);

  const fullPrompt = `${DEFAULT_PROMPT_TEMPLATE}

### USER STORY FOR TEST GENERATION:
${userStory}

### RAG CONTEXT SUMMARY (${topResults.length} similar test cases retrieved from MongoDB):
${summaryData.summary}

### REFERENCE TEST CASES FROM MONGODB (Top ${essentialTestCases.length}):
${JSON.stringify(essentialTestCases, null, 2)}

### REQUIREMENTS:
1. Start IDs from ${nextTestCaseId}, continue sequentially
2. Format testSteps with \\r\\n: "1.Step\\r\\n2.Step\\r\\n..."
3. Include 5-8 steps per test case
4. Set sourceCitations referencing retrieved MongoDB case IDs (e.g., "${citationIds.join(', ')}")
5. Generate exactly ${count} new test cases (grounded in the retrieved context)

### OUTPUT JSON:
{
  "analysis": { "userStoryTitle": "string", "userStoryModule": "string", "existingCoverageCount": ${topResults.length}, "gapsIdentified": ["string"] },
  "newTestCases": [{ "testCaseId": "${nextTestCaseId}", "module": "string", "testCaseTitle": "string", "testCaseDescription": "string", "preconditions": "string", "testSteps": "string with \\r\\n", "expectedResults": "string", "priority": "P1|P2|P3", "testType": "Integration|Functional", "riskLevel": "Critical|High|Medium|Low", "linkedUserStories": ["string"], "sourceCitations": ["string"], "complianceNotes": "string", "estimatedExecutionTime": "string" }],
  "rationale": [{"testCaseId": "string", "reason": "string"}],
  "recommendations": "string"
}`;

  const ragMeta = {
    retrievedCount: topResults.length,
    retrievedIds: citationIds,
    similarUserStories: userStories.map((u) => u.key || u.id).filter(Boolean).slice(0, 10),
    nextTestCaseId,
  };

  return { fullPrompt, ragMeta };
}
