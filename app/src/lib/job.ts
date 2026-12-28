import type { Trigger } from '@plumb/serve'
import { useSyncExternalStore } from 'react'
import { asProblem, type Problem } from '../ui/problem.tsx'
import { changed, runtime } from './runtime.ts'

/** The adaptation run in progress. Kept outside any page, so changing route does not lose sight of it. */
export interface Job { step: string; began: number }
interface State { job: Job | null; failed: Problem | null }
let state: State = { job: null, failed: null }
const watchers = new Set<() => void>()
const set = (next: State) => { state = next; for (const w of watchers) w() }
export const useJob = () => useSyncExternalStore((w) => { watchers.add(w); return () => watchers.delete(w) }, () => state)

/** One run at a time in this browser, whichever tab starts it. The gate decides what serves. */
export async function start(trigger: Trigger) {
  if (state.job) return
  const began = Date.now()
  let failed: Problem | null = null
  set({ job: { step: 'Starting', began }, failed })
  const onStep = async (step: string) => { set({ job: { step, began }, failed: null }); await new Promise((r) => setTimeout(r, 30)) }
  try {
    await navigator.locks.request('plumb:adapt', () => (trigger === 'correction' ? runtime.adaptPending(onStep) : runtime.adapt(onStep, trigger)))
  } catch (e) { failed = asProblem(e) }
  changed(); set({ job: null, failed })
  // A correction admitted while this run was going is not in it, so it gets its own.
  if (!failed) startPending()
}

/** Starts a run if an admitted correction is waiting for one. Called on admission, and when a page opens in case an earlier run was cut off. */
export const startPending = () => { if (runtime.pending().length) void start('correction') }
