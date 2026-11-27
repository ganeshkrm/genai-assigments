/**
 * In-place re-embedding migration (Mistral 1024 -> OpenAI text-embedding-3-small @ 1024).
 *
 * Safely regenerates the `embedding` field of EXISTING documents without inserting
 * or deleting anything (no duplicates). Uses the unified, env-driven embedding service,
 * so it honors EMBEDDING_PROVIDER / EMBEDDING_MODEL / EMBEDDING_DIMENSIONS from .env.
 *
 * Usage (from project root):
 *   node src/scripts/embeddings/reembed-inplace-openai.mjs                 # DRY RUN, both collections
 *   node src/scripts/embeddings/reembed-inplace-openai.mjs --limit 20      # dry run, first 20 only
 *   node src/scripts/embeddings/reembed-inplace-openai.mjs --apply --limit 20   # WRITE first 20 (canary)
 *   node src/scripts/embeddings/reembed-inplace-openai.mjs --apply         # WRITE all, both collections
 *   node src/scripts/embeddings/reembed-inplace-openai.mjs --apply --collection testcases
 */
import { MongoClient } from 'mongodb';
import dotenv from 'dotenv';
import { generateBatchEmbeddings, getEmbeddingConfig } from '../utilities/embeddingService.js';

dotenv.config();

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const limitIdx = args.indexOf('--limit');
const LIMIT = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : null;
const colIdx = args.indexOf('--collection');
const ONLY = colIdx !== -1 ? args[colIdx + 1] : null;

const EXPECTED_DIM = 1024;
const BATCH_SIZE = 100;

const str = (v) => (v == null ? '' : String(v));
const nameOf = (v) => (v && typeof v === 'object' ? (v.name || v.displayName || v.value || '') : str(v));
const joinArr = (v) => (Array.isArray(v) ? v.join(', ') : str(v));

function testcaseText(tc) {
  return [
    `ID: ${str(tc.id)}`,
    `Module: ${str(tc.module)}`,
    `Title: ${str(tc.title)}`,
    `Description: ${str(tc.description)}`,
    `Steps: ${str(tc.steps)}`,
    `Expected Result: ${str(tc.expectedResults)}`,
  ].join('\n');
}

function storyText(s) {
  return [
    `Story Key: ${str(s.key)}`,
    `Summary: ${str(s.summary)}`,
    `Description: ${str(s.description)}`,
    `Status: ${nameOf(s.status)}`,
    `Priority: ${nameOf(s.priority)}`,
    `Assignee: ${nameOf(s.assignee)}`,
    `Reporter: ${nameOf(s.reporter)}`,
    `Project: ${str(s.project)}`,
    `Epic: ${str(s.epic)}`,
    `Story Points: ${str(s.storyPoints)}`,
    `Components: ${joinArr(s.components)}`,
    `Labels: ${joinArr(s.labels)}`,
    `Fix Versions: ${joinArr(s.fixVersions)}`,
    `Acceptance Criteria: ${str(s.acceptanceCriteria)}`,
    `Business Value: ${str(s.businessValue)}`,
    `Dependencies: ${str(s.dependencies)}`,
    `Notes: ${str(s.notes)}`,
  ].join('\n');
}

const TARGETS = [
  { name: process.env.COLLECTION_NAME || 'testcases', build: testcaseText, label: 'TEST CASES' },
  { name: process.env.USER_STORIES_COLLECTION_NAME || 'user_stories', build: storyText, label: 'USER STORIES' },
].filter((t) => !ONLY || t.name === ONLY);

const client = new MongoClient(process.env.MONGODB_URI, {
  ssl: true, tlsAllowInvalidCertificates: true, tlsAllowInvalidHostnames: true,
  serverSelectionTimeoutMS: 30000,
});

async function reembedCollection(db, target) {
  const col = db.collection(target.name);
  const query = {};
  const totalAll = await col.countDocuments(query);
  const cursor = col.find(query).project({ embedding: 0 }); // don't pull old vectors over the wire
  if (LIMIT) cursor.limit(LIMIT);

  const cfg = getEmbeddingConfig();
  console.log(`\n===== ${target.label} (${target.name}) =====`);
  console.log(`  provider=${cfg.provider} model=${cfg.model} dimensions=${cfg.dimensions}`);
  console.log(`  docs in collection: ${totalAll}${LIMIT ? ` (processing up to ${LIMIT})` : ''}`);
  console.log(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}`);

  const docs = await cursor.toArray();
  if (docs.length === 0) { console.log('  nothing to do.'); return; }

  // Dry run: show one sample text + confirm one embedding is 1024-dim, write nothing.
  if (!APPLY) {
    console.log(`\n  --- sample embedding text (doc _id=${docs[0]._id}) ---`);
    console.log(target.build(docs[0]).split('\n').map((l) => '    ' + l).join('\n'));
    const probe = await generateBatchEmbeddings([target.build(docs[0])]);
    const dim = probe.embeddings[0].length;
    console.log(`\n  probe embedding dim: ${dim} ${dim === EXPECTED_DIM ? 'OK' : '!! MISMATCH'}`);
    console.log(`  would update ${docs.length} doc(s). Re-run with --apply to write.`);
    return;
  }

  let updated = 0, failed = 0, tokens = 0;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = docs.slice(i, i + BATCH_SIZE);
    const inputs = batch.map(target.build);
    let res;
    try {
      res = await generateBatchEmbeddings(inputs);
    } catch (e) {
      console.error(`  batch @${i} embedding failed: ${e.message}`);
      failed += batch.length;
      continue;
    }
    tokens += res.usage?.total_tokens || 0;

    const ops = [];
    for (let j = 0; j < batch.length; j++) {
      const emb = res.embeddings[j];
      if (!Array.isArray(emb) || emb.length !== EXPECTED_DIM) {
        console.error(`  SKIP _id=${batch[j]._id}: bad dim ${emb?.length}`);
        failed++;
        continue;
      }
      ops.push({
        updateOne: {
          filter: { _id: batch[j]._id },
          update: {
            $set: {
              embedding: emb,
              embeddingMetadata: {
                model: res.model,
                provider: 'openai',
                dimension: EXPECTED_DIM,
                apiSource: 'openai-reembed',
                reEmbeddedAt: new Date(),
              },
            },
          },
        },
      });
    }
    if (ops.length) {
      const r = await col.bulkWrite(ops, { ordered: false });
      updated += r.modifiedCount;
    }
    console.log(`  progress: ${Math.min(i + BATCH_SIZE, docs.length)}/${docs.length} (updated so far: ${updated})`);
  }
  const est = (tokens / 1_000_000) * 0.02;
  console.log(`  DONE: updated=${updated} failed=${failed} tokens=${tokens} est_cost=$${est.toFixed(4)}`);
}

try {
  await client.connect();
  const db = client.db(process.env.DB_NAME);
  for (const t of TARGETS) await reembedCollection(db, t);
  console.log(`\n${APPLY ? '✅ Re-embedding complete.' : 'ℹ️  Dry run complete — no data changed.'}`);
} catch (e) {
  console.error('FATAL:', e.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
