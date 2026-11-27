import { SystemMessage, HumanMessage, BaseMessageLike } from '@langchain/core/messages'
import { createGroqModel, getModelConfig } from './model'
import { logTokenUsage } from './tokenLogger'

/**
 * Some models (e.g. reasoning models like gpt-oss) may wrap the JSON in a
 * markdown code fence or add surrounding prose. Extract the JSON object so
 * the downstream JSON.parse in the route stays reliable. If the content is
 * already clean JSON this is a no-op.
 */
export function extractJsonContent(raw: string): string {
  let s = (raw || '').trim()
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) {
    s = fenced[1].trim()
  }
  if (!s.startsWith('{')) {
    const first = s.indexOf('{')
    const last = s.lastIndexOf('}')
    if (first !== -1 && last !== -1 && last > first) {
      s = s.slice(first, last + 1)
    }
  }
  return s
}

interface GroqResponse {
  content: string
  model?: string
  promptTokens: number
  completionTokens: number
}

/** Minimal shape of a model attempt result (text + token usage). */
export interface AttemptResult {
  content: string
  promptTokens: number
  completionTokens: number
}

/** A single model attempt — named so it can be logged, and injectable for tests. */
export interface ModelAttempt {
  model: string
  run: () => Promise<AttemptResult>
}

/**
 * Detect an HTTP 429 (rate limit) from a variety of error shapes that the
 * Groq SDK / LangChain may surface.
 */
export function isRateLimitError(err: any): boolean {
  if (!err) return false
  const status =
    err.status ??
    err.statusCode ??
    err.code ??
    err?.response?.status ??
    err?.cause?.status
  if (status === 429 || status === '429') return true
  const msg = String(err.message ?? err).toLowerCase()
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  )
}

/**
 * Run attempts in order. Falls over to the next attempt ONLY on a 429
 * (approved: 429-only). Any other error is thrown immediately.
 * Each attempt is logged (success / rate_limited / error) with its token usage.
 */
export async function invokeWithFallback(
  attempts: ModelAttempt[],
  provider: string
): Promise<GroqResponse> {
  let lastError: unknown

  for (let i = 0; i < attempts.length; i++) {
    const { model, run } = attempts[i]
    const attemptNumber = i + 1
    const hasMore = i < attempts.length - 1

    try {
      const result = await run()

      logTokenUsage({
        provider,
        model,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        status: 'success',
        attempt: attemptNumber,
      })

      return {
        content: result.content,
        model,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      }
    } catch (err: any) {
      lastError = err
      const rateLimited = isRateLimitError(err)

      logTokenUsage({
        provider,
        model,
        promptTokens: 0,
        completionTokens: 0,
        status: rateLimited ? 'rate_limited' : 'error',
        attempt: attemptNumber,
        error: err?.message ?? String(err),
      })

      if (rateLimited && hasMore) {
        console.warn(
          `⚠️  Model "${model}" rate-limited (429). Falling over to next model...`
        )
        continue
      }

      // Non-429 error, or 429 with no models left: surface it.
      throw err
    }
  }

  throw lastError
}

/**
 * TEST HOOK (temporary): when SIMULATE_429 is set, force a 429 for matching
 * model attempts so the fallback cascade can be exercised from the UI without
 * waiting on a real provider rate limit.
 *   SIMULATE_429=primary       -> only the first model in the chain 429s
 *   SIMULATE_429=all           -> every model 429s (tests chain exhaustion)
 *   SIMULATE_429=<model-name>  -> only that model 429s
 * Unset/empty -> no effect (normal behavior).
 */
function maybeSimulateRateLimit(modelName: string, isPrimary: boolean): void {
  const sim = (process.env.SIMULATE_429 || '').trim().toLowerCase()
  if (!sim) return
  const hit =
    sim === 'all' ||
    sim === modelName.toLowerCase() ||
    (sim === 'primary' && isPrimary)
  if (hit) {
    const err: any = new Error(
      `Simulated 429 rate limit for model "${modelName}" (SIMULATE_429=${sim})`
    )
    err.status = 429
    throw err
  }
}

export class GroqClient {
  async generateTests(systemPrompt: string, userPrompt: string): Promise<GroqResponse> {
    const cfg = getModelConfig()
    const modelNames = [cfg.primaryModel, ...cfg.fallbackModels]

    const messages: BaseMessageLike[] = [
      new SystemMessage(systemPrompt),
      new HumanMessage(userPrompt),
    ]

    console.log(
      `🤖 Model chain: ${modelNames.join(' → ')} (provider: ${cfg.provider}, temp: ${cfg.temperature})`
    )

    const attempts: ModelAttempt[] = modelNames.map((modelName, idx) => ({
      model: modelName,
      run: async (): Promise<AttemptResult> => {
        maybeSimulateRateLimit(modelName, idx === 0)
        const model = createGroqModel(modelName, cfg.temperature)
        const message: any = await model.invoke(messages)

        // Guard against a truncated response (output token cap hit): the JSON
        // would be cut off and fail to parse downstream. Fail loudly instead.
        const finishReason = message?.response_metadata?.finish_reason
        if (finishReason === 'length') {
          throw new Error(
            `Response from "${modelName}" was truncated (finish_reason=length). Increase MAX_TOKENS.`
          )
        }

        const rawContent =
          typeof message?.content === 'string' ? message.content : ''
        const content = extractJsonContent(rawContent)

        if (!content) {
          throw new Error(`No content received from Groq model "${modelName}"`)
        }

        // Token usage lives on the message: response_metadata.tokenUsage
        // (promptTokens/completionTokens) with usage_metadata as a fallback.
        const tokenUsage = message?.response_metadata?.tokenUsage
        const usageMeta = message?.usage_metadata
        const promptTokens =
          tokenUsage?.promptTokens ?? usageMeta?.input_tokens ?? 0
        const completionTokens =
          tokenUsage?.completionTokens ?? usageMeta?.output_tokens ?? 0

        return { content, promptTokens, completionTokens }
      },
    }))

    return invokeWithFallback(attempts, cfg.provider)
  }
}
