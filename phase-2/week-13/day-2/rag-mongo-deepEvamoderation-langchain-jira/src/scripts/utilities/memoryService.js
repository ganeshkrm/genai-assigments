/**
 * LangChain-backed persistent conversation memory + generation history (MongoDB).
 *
 * ADDITIVE subsystem — does not touch the existing RAG/search/LLM layers.
 *   - Conversation memory : LangChain MongoDBChatMessageHistory stores chat
 *     messages per conversationId in the `conversation_memory` collection.
 *   - Generation history   : one app-level record per generation run in the
 *     `generation_history` collection (query, test cases, IDs, metadata).
 *
 * Unique IDs (crypto.randomUUID, built-in — no extra dependency):
 *   conversationId  – one per conversation/session (reused across turns)
 *   executionId     – one per generation run
 *   memoryRecordId  – one per stored generation_history document
 *
 * All collections live in the SAME database (DB_NAME); existing collections
 * (testcases / user_stories) and their indexes are never touched.
 */
import { MongoClient } from 'mongodb';
import { MongoDBChatMessageHistory } from '@langchain/mongodb';
import { randomUUID } from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const MEMORY_COLLECTION = process.env.MEMORY_COLLECTION_NAME || 'conversation_memory';
const HISTORY_COLLECTION = process.env.HISTORY_COLLECTION_NAME || 'generation_history';
const DEFAULT_WINDOW_TURNS = parseInt(process.env.MEMORY_WINDOW_TURNS, 10) || 10;

// Reused connection for the memory subsystem (lazy, same pattern as the rest of the app).
let _client = null;
async function getClient() {
  if (_client && _client.topology?.isConnected?.()) return _client;
  _client = new MongoClient(process.env.MONGODB_URI, {
    ssl: true,
    tlsAllowInvalidCertificates: true,
    tlsAllowInvalidHostnames: true,
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 30000,
    socketTimeoutMS: 30000,
  });
  await _client.connect();
  return _client;
}

async function collectionFor(name) {
  const client = await getClient();
  return client.db(process.env.DB_NAME).collection(name);
}

/** Generate a brand-new conversation id. */
export function newConversationId() {
  return randomUUID();
}

function chatHistory(conversationId, collection) {
  return new MongoDBChatMessageHistory({ collection, sessionId: conversationId });
}

/** Map a LangChain message to the {role, content} shape chatCompletion expects. */
function toRoleContent(msg) {
  const type = (msg.getType ? msg.getType() : msg._getType?.()) || 'human';
  const role = type === 'ai' ? 'assistant' : type === 'system' ? 'system' : 'user';
  const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
  return { role, content };
}

/**
 * Load prior conversation messages as {role, content}, limited to the last
 * `windowTurns` turns (1 turn = user + assistant message). Empty for a new id.
 */
export async function loadHistoryMessages(conversationId, windowTurns = DEFAULT_WINDOW_TURNS) {
  if (!conversationId) return [];
  const collection = await collectionFor(MEMORY_COLLECTION);
  const history = chatHistory(conversationId, collection);
  const messages = await history.getMessages();
  const mapped = messages.map(toRoleContent);
  const maxMessages = Math.max(1, windowTurns) * 2;
  return mapped.slice(-maxMessages);
}

/** Append one user+assistant turn to the conversation's memory. */
export async function saveTurn(conversationId, userText, aiText) {
  const collection = await collectionFor(MEMORY_COLLECTION);
  const history = chatHistory(conversationId, collection);
  await history.addUserMessage(userText);
  await history.addAIMessage(aiText);
}

/** Insert one generation_history record; returns the new memoryRecordId. */
export async function recordGeneration({
  conversationId,
  executionId,
  query,
  systemPrompt = null,
  generatedTestCases,
  rawContent = null,
  provider,
  model,
  tokenUsage = null,
  fallbackUsed = false,
  ragUsed = false,
  ragMeta = null,
}) {
  const col = await collectionFor(HISTORY_COLLECTION);
  const memoryRecordId = randomUUID();
  await col.insertOne({
    memoryRecordId,
    conversationId,
    executionId,
    query,
    systemPrompt,
    generatedTestCases,
    rawContent,
    provider,
    model,
    tokenUsage,
    fallbackUsed,
    ragUsed,
    ragMeta,
    createdAt: new Date(),
  });
  return memoryRecordId;
}

/** Full conversation view: all messages + all generation records for an id. */
export async function getConversation(conversationId) {
  const messages = await loadHistoryMessages(conversationId, Number.MAX_SAFE_INTEGER);
  const col = await collectionFor(HISTORY_COLLECTION);
  const generations = await col
    .find({ conversationId }, { projection: { _id: 0 } })
    .sort({ createdAt: 1 })
    .toArray();
  return { conversationId, messageCount: messages.length, messages, generations };
}

/** List generation_history records (most recent first), optionally by conversation. */
export async function listHistory({ limit = 20, skip = 0, conversationId = null } = {}) {
  const col = await collectionFor(HISTORY_COLLECTION);
  const q = conversationId ? { conversationId } : {};
  const total = await col.countDocuments(q);
  const items = await col
    .find(q, { projection: { _id: 0, rawContent: 0 } })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();
  return { total, limit, skip, items };
}

/**
 * Delete generation_history records by id, and remove the conversation_memory doc
 * for any conversation left with no remaining records. Returns counts.
 */
export async function deleteGenerations(memoryRecordIds = []) {
  if (!Array.isArray(memoryRecordIds) || memoryRecordIds.length === 0) {
    return { deletedRecords: 0, removedConversations: 0 };
  }
  const histCol = await collectionFor(HISTORY_COLLECTION);
  const affected = await histCol
    .find({ memoryRecordId: { $in: memoryRecordIds } }, { projection: { conversationId: 1 } })
    .toArray();
  const convIds = [...new Set(affected.map((d) => d.conversationId).filter(Boolean))];

  const del = await histCol.deleteMany({ memoryRecordId: { $in: memoryRecordIds } });

  const memCol = await collectionFor(MEMORY_COLLECTION);
  let removedConversations = 0;
  for (const cid of convIds) {
    const remaining = await histCol.countDocuments({ conversationId: cid });
    if (remaining === 0) {
      await memCol.deleteMany({ sessionId: cid });
      removedConversations += 1;
    }
  }
  return { deletedRecords: del.deletedCount, removedConversations };
}

export async function closeMemory() {
  if (_client) {
    try { await _client.close(); } catch { /* ignore */ }
    _client = null;
  }
}

export const MEMORY_COLLECTION_NAME = MEMORY_COLLECTION;
export const HISTORY_COLLECTION_NAME = HISTORY_COLLECTION;
