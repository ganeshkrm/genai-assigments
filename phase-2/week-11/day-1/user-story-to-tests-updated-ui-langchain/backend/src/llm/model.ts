import { ChatGroq } from '@langchain/groq'

/**
 * LangChain model configuration — env-driven.
 *
 * Scope (approved): Groq provider only. Switching happens by changing
 * GROQ_MODEL in .env and restarting. GROQ_FALLBACK_MODELS defines the
 * ordered list of models to fall over to on an HTTP 429 (rate limit).
 *
 * Back-compat: the original app used lowercase env vars (groq_API_KEY,
 * groq_MODEL). Those are still honored so nothing breaks.
 */
export interface ModelConfig {
  provider: string
  primaryModel: string
  fallbackModels: string[]
  temperature: number
}

const DEFAULT_MODEL = 'openai/gpt-oss-120b'
const DEFAULT_TEMPERATURE = 0.2

export function getModelConfig(): ModelConfig {
  const provider = (process.env.MODEL_PROVIDER || 'groq').toLowerCase().trim()

  const rawTemp = process.env.TEMPERATURE
  let temperature = rawTemp === undefined ? DEFAULT_TEMPERATURE : Number(rawTemp)
  if (isNaN(temperature) || temperature < 0 || temperature > 2) {
    temperature = DEFAULT_TEMPERATURE
  }

  const primaryModel =
    process.env.GROQ_MODEL || process.env.groq_MODEL || DEFAULT_MODEL

  const fallbackModels = (process.env.GROQ_FALLBACK_MODELS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .filter(m => m !== primaryModel)

  return { provider, primaryModel, fallbackModels, temperature }
}

/**
 * Create a LangChain ChatGroq model for a specific model name.
 * maxRetries is 0 so a 429 surfaces immediately and the caller can
 * fall over to the next model instead of waiting on internal backoff.
 */
export function createGroqModel(model: string, temperature: number): ChatGroq {
  const apiKey = process.env.GROQ_API_KEY || process.env.groq_API_KEY
  if (!apiKey) {
    throw new Error('GROQ_API_KEY (or groq_API_KEY) is required to use the Groq provider')
  }

  // Default output cap is low (2048) and truncates the JSON — especially for
  // reasoning models (gpt-oss) that spend completion tokens on reasoning.
  // Raise it so complete JSON always fits. Configurable via MAX_TOKENS.
  const maxTokens = Number(process.env.MAX_TOKENS) || 8192

  return new ChatGroq({
    apiKey,
    model,
    temperature,
    maxRetries: 0,
    maxTokens,
  })
}

/** Summary of the active model configuration (used by the health endpoint). */
export function getModelInfo(): {
  provider: string
  model: string
  fallbackModels: string[]
  temperature: number
} {
  const cfg = getModelConfig()
  return {
    provider: cfg.provider,
    model: cfg.primaryModel,
    fallbackModels: cfg.fallbackModels,
    temperature: cfg.temperature,
  }
}
