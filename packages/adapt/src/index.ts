import { openAdapter } from './open.ts'
import { platformAdapter, type PlatformConfig } from './platform.ts'
import type { Adapter } from './types.ts'

export * from './types.ts'
export * from './reader.ts'
export { openAdapter } from './open.ts'
export { platformAdapter, PlatformError, type PlatformConfig } from './platform.ts'

/** The adapter is chosen by which credentials exist, and by nothing else. */
export function selectAdapter(env: { ADAPTION_API_KEY?: string | undefined }, cfg: Omit<PlatformConfig, 'apiKey'> = {}): Adapter {
  return env.ADAPTION_API_KEY ? platformAdapter({ ...cfg, apiKey: env.ADAPTION_API_KEY }) : openAdapter
}
