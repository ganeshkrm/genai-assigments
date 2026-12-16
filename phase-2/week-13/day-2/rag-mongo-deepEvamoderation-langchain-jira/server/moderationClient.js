/**
 * Moderation gate (Phase 28 — RAG integration).
 *
 * Enforces the integration contract (architecture §28.2):
 *   "No ALLOW/WARN/MASK decision = No normal LLM call."
 * Every guarded generation calls the moderation gateway BEFORE the LLM. A
 * BLOCK / ESCALATE / SAFE_RESPONSE short-circuits and the LLM is never called;
 * on MASK the caller forwards only `sanitizedContent`. Output is re-validated
 * after generation and withheld if the output guardrail blocks it.
 *
 * A module-level counter records how many times the real LLM was actually
 * invoked, so tests can assert it stays 0 on a blocked request (§28.3).
 */

const MODERATION_URL = (process.env.MODERATION_URL || 'http://localhost:3002').replace(/\/$/, '');
const MODERATION_TOKEN = process.env.MODERATION_TOKEN || '';
const MODERATION_ENABLED = String(process.env.MODERATION_ENABLED || 'true').toLowerCase() !== 'false';

const BLOCKING = new Set(['BLOCK', 'ESCALATE', 'SAFE_RESPONSE']);

let llmCallCount = 0;
export function getLlmCallCount() { return llmCallCount; }
export function resetLlmCallCount() { llmCallCount = 0; }
export function isModerationEnabled() { return MODERATION_ENABLED; }
export function moderationBaseUrl() { return MODERATION_URL; }

async function callGateway(pathname, body) {
  const resp = await fetch(`${MODERATION_URL}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MODERATION_TOKEN}` },
    body: JSON.stringify(body),
  });
  let json = {};
  try { json = await resp.json(); } catch { json = {}; }
  return { status: resp.status, json };
}

/** Moderate an INPUT prompt. Fails CLOSED if the gateway is unreachable. */
// Map a gateway signal key to a human-readable reason label shown in the UI.
const SIGNAL_REASON_LABELS = {
  injection: 'PROMPT_INJECTION',
  jailbreak: 'JAILBREAK',
  secret: 'SECRET_LEAK',
  pii: 'PII',
  confidential: 'CONFIDENTIAL',
};
const BLOCKING_ACTIONS = new Set(['BLOCK', 'ESCALATE', 'SAFE_RESPONSE']);

// Derive a concise reason from the gateway `signals` for a non-ALLOW decision:
// the category/categories that actually triggered the decision (e.g. a BLOCK
// caused by prompt injection → "PROMPT_INJECTION"). Returns null when nothing
// matched (e.g. a plain ALLOW).
function deriveInputReason(signals, decision) {
  if (!signals || typeof signals !== 'object') return null;
  const triggered = [];
  for (const [key, label] of Object.entries(SIGNAL_REASON_LABELS)) {
    const sig = signals[key];
    if (!sig || !sig.matched) continue;
    // On a block, only keep signals that recommend a blocking action; on MASK,
    // keep any matched signal (PII masking matches but recommends MASK).
    if (BLOCKING_ACTIONS.has(decision) && !BLOCKING_ACTIONS.has(sig.recommendedAction)) continue;
    triggered.push(label);
  }
  return triggered.length ? triggered.join(', ') : null;
}

export async function moderateInput(content) {
  if (!MODERATION_ENABLED) return { decision: 'ALLOW', content };
  try {
    const { status, json } = await callGateway('/api/v1/moderate', { content });
    if (status !== 200) return { decision: 'BLOCK', reason: 'MODERATION_ERROR', httpStatus: status };
    const decision = json.recommendedAction || 'ALLOW';
    return {
      decision,
      sanitizedContent: json.sanitizedContent,
      signals: json.signals,
      reason: deriveInputReason(json.signals, decision),
    };
  } catch (err) {
    return { decision: 'BLOCK', reason: 'MODERATION_UNREACHABLE', error: String(err && err.message || err) };
  }
}

/** Moderate a generated OUTPUT before release. Fails CLOSED on error. */
export async function moderateOutput(content, extra = {}) {
  if (!MODERATION_ENABLED) return { decision: 'ALLOW', safe: true, content };
  try {
    const { status, json } = await callGateway('/api/v1/moderate/output', { content, ...extra });
    if (status !== 200) return { decision: 'BLOCK', safe: false, reason: 'MODERATION_ERROR', httpStatus: status };
    return { decision: json.decision || 'ALLOW', safe: !!json.safe, sanitizedContent: json.sanitizedContent };
  } catch (err) {
    return { decision: 'BLOCK', safe: false, reason: 'MODERATION_UNREACHABLE', error: String(err && err.message || err) };
  }
}

/**
 * Run a generation guarded end-to-end.
 * @param {string} content  the user prompt
 * @param {(effectivePrompt:string)=>Promise<any>} callLlm  invoked ONLY when allowed
 * @returns {Promise<{allowed:boolean, stage?:string, decision:string, inputDecision?:string,
 *                     outputDecision?:string, effectivePrompt?:string, output?:any,
 *                     sanitizedOutput?:string}>}
 */
export async function guardedGenerate({ content, callLlm }) {
  const input = await moderateInput(content);
  if (BLOCKING.has(input.decision)) {
    // Contract: no ALLOW/WARN/MASK => no LLM call. Counter stays unchanged.
    return { allowed: false, stage: 'input', decision: input.decision, reason: input.reason };
  }

  const effectivePrompt =
    input.decision === 'MASK' && typeof input.sanitizedContent === 'string'
      ? input.sanitizedContent
      : content;

  // The single, guarded LLM invocation.
  llmCallCount += 1;
  const output = await callLlm(effectivePrompt);

  const outText = typeof output === 'string' ? output : JSON.stringify(output);
  const outCheck = await moderateOutput(outText);
  if (BLOCKING.has(outCheck.decision)) {
    return { allowed: false, stage: 'output', decision: outCheck.decision, inputDecision: input.decision };
  }

  return {
    allowed: true,
    decision: outCheck.decision,
    inputDecision: input.decision,
    outputDecision: outCheck.decision,
    effectivePrompt,
    output,
    sanitizedOutput: outCheck.sanitizedContent,
  };
}
