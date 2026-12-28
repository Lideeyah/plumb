export interface Price { inputPerM: number; outputPerM: number; source: string }

export interface Reply {
  text: string
  model: string
  tokensIn: number
  tokensOut: number
  latencyMs: number
}

export interface Provider {
  id: string
  label: string
  model: string
  /** List price, used for cost comparison and for the spend ceiling. */
  price: Price
  /** What was actually billed per call. Zero for keyless and local providers. */
  billed: boolean
  minIntervalMs: number
  complete(system: string, user: string, opts?: { maxTokens?: number; signal?: AbortSignal }): Promise<Reply>
}

export class ProviderError extends Error {
  readonly code: 'RATE_LIMITED' | 'QUOTA_USED' | 'UNREACHABLE' | 'BAD_REPLY'
  readonly retryAfterMs: number | null
  constructor(code: ProviderError['code'], message: string, retryAfterMs: number | null = null) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

export function costOf(price: Price, tokensIn: number, tokensOut: number): number {
  return (tokensIn * price.inputPerM + tokensOut * price.outputPerM) / 1e6
}

export function openAiCompatible(cfg: {
  id: string; label: string; model: string; url: string; key?: string
  price: Price; billed: boolean; minIntervalMs?: number; extra?: Record<string, unknown>; fetchImpl?: typeof fetch
}): Provider {
  const doFetch = cfg.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  return {
    id: cfg.id, label: cfg.label, model: cfg.model, price: cfg.price, billed: cfg.billed,
    minIntervalMs: cfg.minIntervalMs ?? 0,
    async complete(system, user, opts = {}) {
      const started = performance.now()
      let res: Response
      try {
        res = await doFetch(cfg.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) },
          body: JSON.stringify({
            model: cfg.model, temperature: 0, seed: 7, max_tokens: opts.maxTokens ?? 700,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...cfg.extra,
          }),
          signal: opts.signal ?? AbortSignal.timeout(120_000),
        })
      } catch (e) {
        throw new ProviderError('UNREACHABLE', `${cfg.label} could not be reached: ${(e as Error).message}`)
      }
      if (!res.ok) {
        const wait = Number(res.headers.get('retry-after'))
        const retry = Number.isFinite(wait) && wait > 0 ? wait * 1000 : null
        if (res.status === 402) throw new ProviderError('QUOTA_USED', `${cfg.label} has no free replies left today.`, retry)
        if (res.status === 429) throw new ProviderError('RATE_LIMITED', `${cfg.label} asked us to slow down.`, retry)
        throw new ProviderError('UNREACHABLE', `${cfg.label} answered with HTTP ${res.status}.`, retry)
      }
      const body = await res.json() as {
        model?: string
        choices?: { message?: { content?: string } }[]
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      const text = body.choices?.[0]?.message?.content?.trim() ?? ''
      if (!text) throw new ProviderError('BAD_REPLY', `${cfg.label} returned an empty reply.`)
      return {
        text, model: (body.model ?? cfg.model).replace(/^\/.*\//, ''), // local servers report a file path
        tokensIn: body.usage?.prompt_tokens ?? 0, tokensOut: body.usage?.completion_tokens ?? 0,
        latencyMs: Math.round(performance.now() - started),
      }
    },
  }
}

/**
 * The keyless public tier: one reply at a time, 45 seconds apart, 100 a day per
 * address. List price is what the same model costs on a metered gateway.
 */
export function keylessGeneral(fetchImpl?: typeof fetch): Provider {
  return openAiCompatible({
    id: 'pollinations', label: 'The general model', model: 'openai-fast',
    url: 'https://text.pollinations.ai/openai', billed: false, minIntervalMs: 46_000,
    price: { inputPerM: 0.06, outputPerM: 0.16, source: 'ai-gateway.vercel.sh/v1/models, nvidia/nemotron-3.5-lightning, 2026-12-28' },
    ...(fetchImpl ? { fetchImpl } : {}),
  })
}
