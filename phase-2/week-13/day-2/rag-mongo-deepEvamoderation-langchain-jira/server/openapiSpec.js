/**
 * OpenAPI 3.0 spec for the RAG Test Case Generator API.
 * Served via swagger-ui-express at GET /api/docs.
 * Reference documentation of all backend endpoints, grouped by tag.
 */
const PORT = process.env.PORT || 3001;

const jsonBody = (example) => ({
  required: true,
  content: { 'application/json': { schema: { type: 'object' }, example } },
});
const ok = { description: 'Success' };

export const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'RAG Test Case Generator API',
    version: '1.0.0',
    description:
      'Backend API for the RAG-based Test Case Generator: data pipeline, embeddings, multi-engine search, LLM generation, and LangChain-backed conversation memory.',
  },
  servers: [{ url: `http://localhost:${PORT}`, description: 'Local server' }],
  tags: [
    { name: 'Health', description: 'Service status' },
    { name: 'Jira', description: 'Jira stories browse & ingest' },
    { name: 'Jobs', description: 'Background job tracking' },
    { name: 'Data', description: 'Files, upload, metadata' },
    { name: 'Embeddings', description: 'Create / test embeddings' },
    { name: 'Config', description: 'Environment & provider config' },
    { name: 'Search', description: 'Vector / BM25 / hybrid / rerank search & processing' },
    { name: 'Generation', description: 'LLM test-case generation' },
    { name: 'Memory', description: 'LangChain conversation memory + generation history' },
    { name: 'Moderation', description: 'Phase 28 moderation-gateway integration stats' },
  ],
  paths: {
    '/api/health': { get: { tags: ['Health'], summary: 'Health check', responses: { 200: ok } } },
    '/api': { get: { tags: ['Health'], summary: 'API root/info', responses: { 200: ok } } },
    '/api/moderation/stats': { get: { tags: ['Moderation'], summary: 'Moderation gateway status + guarded LLM call count', responses: { 200: ok } } },

    '/api/jira/projects': { get: { tags: ['Jira'], summary: 'List Jira projects', responses: { 200: ok } } },
    '/api/jira/projects/{projectKey}/stories': {
      get: {
        tags: ['Jira'], summary: 'List stories for a project',
        parameters: [{ name: 'projectKey', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: ok },
      },
    },
    '/api/jira/stories': { get: { tags: ['Jira'], summary: 'List Jira stories', responses: { 200: ok } } },
    '/api/jira/ingest': {
      post: {
        tags: ['Jira'], summary: 'Ingest selected Jira stories into MongoDB (with embeddings)',
        requestBody: jsonBody({ issueKeys: ['SCRUM-1', 'SCRUM-2'] }), responses: { 200: ok },
      },
    },

    '/api/jobs/active': { get: { tags: ['Jobs'], summary: 'List active jobs', responses: { 200: ok } } },
    '/api/jobs/{jobId}': {
      get: {
        tags: ['Jobs'], summary: 'Get job status',
        parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok },
      },
    },
    '/api/jobs/{jobId}/cancel': {
      post: {
        tags: ['Jobs'], summary: 'Cancel a job',
        parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok },
      },
    },
    '/api/jobs/clear-active': { post: { tags: ['Jobs'], summary: 'Clear active jobs', responses: { 200: ok } } },

    '/api/files': { get: { tags: ['Data'], summary: 'List available data files', responses: { 200: ok } } },
    '/api/metadata/distinct': {
      get: {
        tags: ['Data'], summary: 'Distinct values for a field',
        parameters: [{ name: 'field', in: 'query', schema: { type: 'string' } }], responses: { 200: ok },
      },
    },
    '/api/upload-excel': { post: { tags: ['Data'], summary: 'Upload an Excel file (multipart/form-data)', responses: { 200: ok } } },
    '/api/testcases/latest-id': { get: { tags: ['Data'], summary: 'Get the next test-case id', responses: { 200: ok } } },

    '/api/create-embeddings': {
      post: { tags: ['Embeddings'], summary: 'Create embeddings from data files (job)', requestBody: jsonBody({ files: ['testcases.json'] }), responses: { 200: ok } },
    },
    '/api/create-embeddings-batch': {
      post: { tags: ['Embeddings'], summary: 'Create embeddings in batch (job)', requestBody: jsonBody({ files: ['testcases.json'], jobType: 'testcases' }), responses: { 200: ok } },
    },
    '/api/embedding/test-connection': {
      post: { tags: ['Embeddings'], summary: 'Test an embedding provider connection', requestBody: jsonBody({ provider: 'openai', model: 'text-embedding-3-small' }), responses: { 200: ok } },
    },

    '/api/env': {
      get: { tags: ['Config'], summary: 'Get environment config (keys masked)', responses: { 200: ok } },
      post: { tags: ['Config'], summary: 'Update environment config', requestBody: jsonBody({ LLM_PROVIDER: 'groq' }), responses: { 200: ok } },
    },
    '/api/llm/providers': { get: { tags: ['Config'], summary: 'List supported LLM providers', responses: { 200: ok } } },
    '/api/llm/test-connection': {
      post: { tags: ['Config'], summary: 'Test an LLM provider connection', requestBody: jsonBody({ provider: 'groq', model: 'openai/gpt-oss-120b' }), responses: { 200: ok } },
    },
    '/api/search/rerank-config': { get: { tags: ['Config'], summary: 'Get rerank config', responses: { 200: ok } } },

    '/api/search': {
      post: { tags: ['Search'], summary: 'Vector search over test cases', requestBody: jsonBody({ query: 'patient login', limit: 5 }), responses: { 200: ok } },
    },
    '/api/search/bm25': {
      post: { tags: ['Search'], summary: 'BM25 (keyword) search', requestBody: jsonBody({ query: 'billing', limit: 5 }), responses: { 200: ok } },
    },
    '/api/search/hybrid': {
      post: { tags: ['Search'], summary: 'Hybrid search (BM25 + vector)', requestBody: jsonBody({ query: 'patient login', limit: 50, bm25Weight: 0.4, vectorWeight: 0.6 }), responses: { 200: ok } },
    },
    '/api/search/rerank': {
      post: { tags: ['Search'], summary: 'Search + cross-encoder re-ranking', requestBody: jsonBody({ query: 'patient login', limit: 10, fusionMethod: 'rrf', rerankTopK: 50 }), responses: { 200: ok } },
    },
    '/api/search/user-stories': {
      post: { tags: ['Search'], summary: 'Search similar user stories', requestBody: jsonBody({ query: 'billing', limit: 10 }), responses: { 200: ok } },
    },
    '/api/search/preprocess': {
      post: { tags: ['Search'], summary: 'Preprocess a query (synonyms, abbreviations)', requestBody: jsonBody({ query: 'login', options: { enableSynonyms: true } }), responses: { 200: ok } },
    },
    '/api/search/analyze': {
      post: { tags: ['Search'], summary: 'Analyze a search query', requestBody: jsonBody({ query: 'login' }), responses: { 200: ok } },
    },
    '/api/search/deduplicate': {
      post: { tags: ['Search'], summary: 'Deduplicate results (cosine threshold)', requestBody: jsonBody({ results: [], threshold: 0.95 }), responses: { 200: ok } },
    },
    '/api/search/summarize': {
      post: { tags: ['Search'], summary: 'AI summary of retrieved results', requestBody: jsonBody({ results: [], summaryType: 'detailed', maxTokens: 800 }), responses: { 200: ok } },
    },

    '/api/test-prompt': {
      post: { tags: ['Generation'], summary: 'Generate test cases from a prompt (no memory)', requestBody: jsonBody({ prompt: 'Generate a login test case', temperature: 0.2, maxTokens: 800 }), responses: { 200: ok } },
    },

    '/api/memory/generate': {
      post: {
        tags: ['Memory'],
        summary: 'Generate test cases WITH conversation memory (optionally RAG-grounded)',
        description:
          'Runs generation through the existing engine and persists the turn. Pass `augmentedPrompt` (the RAG-built prompt) to ground generation; the short `query` is what gets stored in memory. Omit `conversationId` to start a new conversation.',
        requestBody: jsonBody({ query: 'login test cases for patient portal', augmentedPrompt: null, ragMeta: null, conversationId: null, temperature: 0.5, maxTokens: 8000 }),
        responses: { 200: ok, 400: { description: 'query is required' } },
      },
    },
    '/api/memory/conversation/{conversationId}': {
      get: {
        tags: ['Memory'], summary: 'Get a conversation (messages + generation records)',
        parameters: [{ name: 'conversationId', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok },
      },
    },
    '/api/memory/history/delete': {
      post: {
        tags: ['Memory'], summary: 'Delete selected generation records (and empty conversations)',
        requestBody: jsonBody({ memoryRecordIds: ['uuid-1', 'uuid-2'] }), responses: { 200: ok, 400: { description: 'memoryRecordIds required' } },
      },
    },
    '/api/memory/history': {
      get: {
        tags: ['Memory'], summary: 'List generation history (newest first)',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'skip', in: 'query', schema: { type: 'integer', default: 0 } },
          { name: 'conversationId', in: 'query', schema: { type: 'string' } },
        ],
        responses: { 200: ok },
      },
    },
  },
};

export default openapiSpec;
