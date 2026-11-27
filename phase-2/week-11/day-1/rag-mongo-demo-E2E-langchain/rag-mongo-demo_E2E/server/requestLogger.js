/**
 * Request/Response logger middleware (additive, non-invasive observability).
 *
 * Logs MongoDB/search-facing API actions to  logs/<YYYY-MM-DD>_<action>.log  (project root),
 * one JSON line per request/response. Matches the token-usage log style:
 *   {"timestamp":"2026-11-27T01:28:21.314+05:30","action":"search", ...}
 *
 * Design notes:
 *  - Only the actions in ACTION_MAP are logged (others pass through untouched).
 *  - Never throws into the request path: all logging is wrapped in try/catch and
 *    file writes are async + best-effort (a logging failure never affects the response).
 *  - Secrets (apiKey, token, password, authorization, *_API_KEY) are redacted.
 *  - Large arrays (results, files) are summarized to counts, not dumped.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.resolve(__dirname, '../logs'); // project-root/logs

// method + exact path  ->  human-readable action slug (used in the filename)
const ACTION_MAP = {
  'POST /api/search': 'search',
  'POST /api/search/bm25': 'bm25-search',
  'POST /api/search/hybrid': 'hybrid-search',
  'POST /api/search/rerank': 'rerank-search',
  'POST /api/search/user-stories': 'user-stories-search',
  'POST /api/search/preprocess': 'search-preprocess',
  'POST /api/search/analyze': 'search-analyze',
  'POST /api/search/deduplicate': 'search-deduplicate',
  'POST /api/search/summarize': 'search-summarize',
  'POST /api/jira/ingest': 'jira-ingest',
  'POST /api/create-embeddings': 'create-embeddings',
  'POST /api/create-embeddings-batch': 'create-embeddings-batch',
  'GET /api/metadata/distinct': 'metadata-distinct',
  'GET /api/testcases/latest-id': 'testcases-latest-id',
  'POST /api/memory/generate': 'memory-generate',
  'GET /api/memory/history': 'memory-history',
  'POST /api/memory/history/delete': 'memory-delete',
};

const SECRET_KEYS = /(^|_)(api_?key|token|password|authorization|secret)s?$/i;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Date as DD-MMM-YYYY, e.g. 27-Nov-2026
function ddMmmYyyy(d = new Date()) {
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

// Full timestamp: "27-Nov-2026 03:13:46.842 +05:30" (DD-MMM-YYYY date, time kept, with offset)
function localISO(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const tz = -d.getTimezoneOffset();
  const sign = tz >= 0 ? '+' : '-';
  return `${ddMmmYyyy(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} ` +
    `${sign}${pad(Math.floor(Math.abs(tz) / 60))}:${pad(Math.abs(tz) % 60)}`;
}

// Log filename date: DD-MMM-YYYY
function dateStamp(d = new Date()) {
  return ddMmmYyyy(d);
}

function redact(obj, depth = 0) {
  if (obj == null || depth > 3) return obj;
  if (Array.isArray(obj)) return `[array:${obj.length}]`;
  if (typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEYS.test(k)) { out[k] = '***redacted***'; continue; }
    if (typeof v === 'string' && v.length > 300) { out[k] = v.slice(0, 300) + `…(+${v.length - 300})`; }
    else if (Array.isArray(v)) { out[k] = `[array:${v.length}]`; }
    else if (v && typeof v === 'object') { out[k] = redact(v, depth + 1); }
    else { out[k] = v; }
  }
  return out;
}

function summarizeRequest(req) {
  const src = { ...(req.query || {}), ...(req.body || {}) };
  const picked = {};
  for (const key of ['query', 'limit', 'filters', 'provider', 'model', 'projectKey',
    'jobType', 'scriptName', 'field', 'collection', 'topK', 'rerank', 'strategy']) {
    if (src[key] !== undefined) picked[key] = src[key];
  }
  if (Array.isArray(src.files)) picked.files_count = src.files.length;
  if (req.params && Object.keys(req.params).length) picked.params = req.params;
  return redact(picked);
}

function summarizeResponse(statusCode, body) {
  const summary = { httpStatus: statusCode };
  if (body == null || typeof body !== 'object') return summary;
  const resultArr = body.results || body.data || body.testcases || body.stories || body.matches;
  if (Array.isArray(resultArr)) summary.resultCount = resultArr.length;
  if (Array.isArray(body.distinct)) summary.resultCount = body.distinct.length;
  // carry through token/usage/cost context when a handler provides it (image-style detail)
  if (body.usage) summary.usage = body.usage;
  if (body.tokenUsage) summary.tokenUsage = body.tokenUsage;
  if (body.cost) summary.cost = body.cost;
  if (body.provider) summary.provider = body.provider;
  if (body.model) summary.model = body.model;
  if (body.jobId) summary.jobId = body.jobId;
  if (body.conversationId) summary.conversationId = body.conversationId;
  if (body.executionId) summary.executionId = body.executionId;
  if (body.memoryRecordId) summary.memoryRecordId = body.memoryRecordId;
  if (body.success !== undefined) summary.success = body.success;
  if (body.error) summary.error = String(body.error).slice(0, 300);
  return summary;
}

function writeLine(action, entry) {
  try {
    fs.mkdir(LOG_DIR, { recursive: true }, () => {
      const file = path.join(LOG_DIR, `${dateStamp()}_${action}.log`);
      fs.appendFile(file, JSON.stringify(entry) + '\n', () => { });
    });
  } catch { /* never let logging break a request */ }
}

export function requestLogger(req, res, next) {
  const action = ACTION_MAP[`${req.method} ${req.path}`];
  if (!action) return next(); // only log mapped MongoDB/search actions

  const start = Date.now();
  let captured;
  const originalJson = res.json.bind(res);
  res.json = (body) => { captured = body; return originalJson(body); };

  res.on('finish', () => {
    try {
      writeLine(action, {
        timestamp: localISO(),
        action,
        method: req.method,
        path: req.path,
        status: res.statusCode >= 400 ? 'error' : 'success',
        latencyMs: Date.now() - start,
        request: summarizeRequest(req),
        response: summarizeResponse(res.statusCode, captured),
      });
    } catch { /* best-effort */ }
  });

  next();
}

export default requestLogger;
