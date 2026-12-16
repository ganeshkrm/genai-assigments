/**
 * Request/Response logger middleware (additive, non-invasive observability).
 *
 * Logs UI/DB-facing API actions to  logs/<DD-MMM-YYYY>_<action>.log  (project root),
 * one JSON line per request/response between the UI and the backend/DB/DeepEval.
 * Example line:
 *   {"timestamp":"05-Dec-2026 16:40:21.314 +05:30","action":"metric-eval", ...}
 *
 * Design notes:
 *  - Only the actions in ACTION_MAP are logged (all other routes pass through untouched).
 *  - Never throws into the request path: all logging is wrapped in try/catch and
 *    file writes are async + best-effort (a logging failure never affects the response).
 *  - Secrets (apiKey, token, password, authorization, *_API_KEY, *_URI) are redacted.
 *  - Large payloads (output, context, results) are summarized to counts/compact views,
 *    not dumped verbatim, so logs stay readable and small.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.resolve(__dirname, '../logs'); // project-root/logs

// method + exact path  ->  human-readable action slug (used in the filename)
const ACTION_MAP = {
  'POST /api/eval': 'metric-eval',
  'GET /api/eval/health': 'eval-health',
  'POST /api/search': 'search',
  'POST /api/search/bm25': 'bm25-search',
  'POST /api/search/hybrid': 'hybrid-search',
  'POST /api/search/rerank': 'rerank-search',
  'POST /api/search/user-stories': 'user-stories-search',
  'POST /api/search/preprocess': 'search-preprocess',
  'POST /api/search/analyze': 'search-analyze',
  'POST /api/search/deduplicate': 'search-deduplicate',
  'POST /api/search/summarize': 'search-summarize',
  'POST /api/test-prompt': 'test-prompt',
  'POST /api/create-embeddings': 'create-embeddings',
  'POST /api/create-embeddings-batch': 'create-embeddings-batch',
  'POST /api/upload-excel': 'upload-excel',
  'GET /api/metadata/distinct': 'metadata-distinct',
  'GET /api/testcases/latest-id': 'testcases-latest-id',
  'POST /api/env': 'env-update',
  // Phase 29/30: JIRA ingest + LangChain memory actions.
  'POST /api/jira/ingest': 'jira-ingest',
  'POST /api/memory/generate': 'memory-generate',
  'GET /api/memory/history': 'memory-history',
  'POST /api/memory/history/delete': 'memory-delete',
};

const SECRET_KEYS = /(^|_)(api_?key|token|password|authorization|secret|uri)s?$/i;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Date as DD-MMM-YYYY, e.g. 05-Dec-2026 (used in the per-entry timestamp)
function ddMmmYyyy(d = new Date()) {
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

// Filename stamp as DD-MMM-YY_HH-MM, e.g. 05-Dec-26_17-06 (one file per minute per action).
// ':' is illegal in Windows filenames, so the time uses '-' separators.
function fileStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${pad(d.getDate())}-${MONTHS[d.getMonth()]}-${yy}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

// Full timestamp inside each entry: "05-Dec-2026 16:40:21.314 +05:30"
function localTimestamp(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const tz = -d.getTimezoneOffset();
  const sign = tz >= 0 ? '+' : '-';
  return `${ddMmmYyyy(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} ` +
    `${sign}${pad(Math.floor(Math.abs(tz) / 60))}:${pad(Math.abs(tz) % 60)}`;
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

  // Short, descriptive scalar context worth keeping verbatim.
  for (const key of ['query', 'limit', 'filters', 'provider', 'model', 'projectKey',
    'collection', 'topK', 'rerank', 'strategy', 'field', 'summaryType', 'mode']) {
    if (src[key] !== undefined) picked[key] = src[key];
  }

  // Metric evaluation: keep the metric name(s) so each "practice a metric" run is
  // identifiable. Join arrays to a short string so they survive array summarization.
  if (src.metric !== undefined) {
    picked.metric = Array.isArray(src.metric) ? src.metric.join(',') : src.metric;
  }

  // Large fields -> summarize instead of dumping full payloads.
  if (typeof src.output === 'string') {
    picked.output_length = src.output.length;
    picked.output_preview = src.output.length > 200
      ? src.output.slice(0, 200) + `…(+${src.output.length - 200})`
      : src.output;
  }
  if (Array.isArray(src.context)) picked.context_items = src.context.length;
  if (typeof src.expected_output === 'string') {
    picked.expected_output = src.expected_output.length > 160
      ? src.expected_output.slice(0, 160) + `…(+${src.expected_output.length - 160})`
      : src.expected_output;
  }
  if (Array.isArray(src.files)) picked.files_count = src.files.length;
  if (req.file) picked.upload = { name: req.file.originalname, size: req.file.size };
  if (req.params && Object.keys(req.params).length) picked.params = req.params;

  return redact(picked);
}

function summarizeResponse(statusCode, body) {
  const summary = { httpStatus: statusCode };
  if (body == null || typeof body !== 'object') return summary;

  // DeepEval metric evaluation: expand per-metric scores/verdicts (the key DB<->UI context).
  if (Array.isArray(body.results) && body.results.length && body.results[0] &&
    typeof body.results[0] === 'object' && 'metric_name' in body.results[0]) {
    summary.metrics = body.results.map((r) => ({
      metric_name: r.metric_name,
      score: r.score,
      verdict: r.verdict,
      ...(r.explanation ? { reason: String(r.explanation).slice(0, 600) } : {}),
      ...(r.error ? { error: String(r.error).slice(0, 160) } : {}),
    }));
    summary.metricCount = body.results.length;
  } else {
    const resultArr = body.results || body.data || body.testcases || body.stories || body.matches;
    if (Array.isArray(resultArr)) summary.resultCount = resultArr.length;
  }

  if (Array.isArray(body.distinct)) summary.resultCount = body.distinct.length;
  // Carry through token/usage/cost context when a handler provides it.
  if (body.usage) summary.usage = body.usage;
  if (body.tokenUsage) summary.tokenUsage = body.tokenUsage;
  // Some handlers (memory-generate, test-prompt) name the usage object `tokens`.
  if (body.tokens) summary.tokens = body.tokens;
  if (body.cost) summary.cost = body.cost;
  if (body.provider) summary.provider = body.provider;
  if (body.model) summary.model = body.model;
  if (body.jobId) summary.jobId = body.jobId;
  if (body.status) summary.serviceStatus = body.status;
  // Phase 30: LangChain memory identifiers (link a log line to a conversation/run).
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
      const file = path.join(LOG_DIR, `${fileStamp()}_${action}.log`);
      fs.appendFile(file, JSON.stringify(entry) + '\n', () => { });
    });
  } catch { /* never let logging break a request */ }
}

export function requestLogger(req, res, next) {
  const action = ACTION_MAP[`${req.method} ${req.path}`];
  if (!action) return next(); // only log mapped UI/DB actions

  const start = Date.now();
  let captured;
  const originalJson = res.json.bind(res);
  res.json = (body) => { captured = body; return originalJson(body); };

  res.on('finish', () => {
    try {
      writeLine(action, {
        timestamp: localTimestamp(),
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
