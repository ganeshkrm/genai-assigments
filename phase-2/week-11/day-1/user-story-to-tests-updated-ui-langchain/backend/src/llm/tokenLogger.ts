import fs from 'node:fs'
import path from 'node:path'

/**
 * Per-call token usage logger.
 * Writes one JSON line per LLM attempt to backend/logs/token-usage-YYYY-MM-DD.jsonl.
 * No prompt or response text is stored (approved: tokens + model + timestamp only).
 */

// backend/src/llm -> backend/logs  (works under tsx/dev and compiled dist/llm too)
const LOG_DIR = path.join(__dirname, '..', '..', 'logs')

export type TokenLogStatus = 'success' | 'rate_limited' | 'error'

export interface TokenLogEntry {
  provider: string
  model: string
  promptTokens: number
  completionTokens: number
  status: TokenLogStatus
  attempt: number
  error?: string
}

// IST is a fixed UTC+5:30 offset (no daylight saving).
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** ISO 8601 timestamp in IST, e.g. 2026-11-25T02:21:08.738+05:30 */
function istTimestamp(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().replace('Z', '+05:30')
}

/** IST calendar date (YYYY-MM-DD) for the daily log filename. */
function istDate(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

export function logTokenUsage(entry: TokenLogEntry): void {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })

    const now = new Date()
    const record = {
      timestamp: istTimestamp(now),
      provider: entry.provider,
      model: entry.model,
      promptTokens: entry.promptTokens,
      completionTokens: entry.completionTokens,
      totalTokens: entry.promptTokens + entry.completionTokens,
      status: entry.status,
      attempt: entry.attempt,
      ...(entry.error ? { error: entry.error } : {}),
    }

    const fileName = `token-usage-${istDate(now)}.log`
    fs.appendFileSync(path.join(LOG_DIR, fileName), JSON.stringify(record) + '\n')
  } catch (err) {
    // Logging must never break request handling.
    console.error('⚠️  Failed to write token-usage log:', err)
  }
}
