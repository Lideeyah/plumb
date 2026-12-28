import checks from '../../../results/source-checks.json' with { type: 'json' }
import { buildAll } from './build.ts'
import type { SourceCheck } from './types.ts'

export * from './types.ts'
export * from './build.ts'
export { RAW_ITEMS } from './items.ts'

const built = buildAll(checks as { checkedAt: string; checks: SourceCheck[] })
/** Every verified item, including held-out ones. Only the bench and the gate may read this. */
export const GROUND_TRUTH = built.items
/** The only thing the adaptation layer is given. */
export const CORPUS = built.corpus
export const SOURCES_CHECKED_AT = (checks as { checkedAt: string }).checkedAt
