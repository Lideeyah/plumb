/** US dollars. The ceiling covers the whole build, counted at list price. */
export const SPEND_CEILING_USD = 5

export class SpendCeilingError extends Error {
  readonly code = 'SPEND_CEILING'
  readonly spent: number
  constructor(spent: number, ceiling: number) {
    super(`Spend of $${spent.toFixed(4)} would pass the $${ceiling.toFixed(2)} ceiling, so the run stopped.`)
    this.name = 'SpendCeilingError'
    this.spent = spent
  }
}

/**
 * Hard stop. A call is refused before it is made when its worst case would pass
 * the ceiling. Free calls are counted at list price too, so the stop is real
 * even when nobody is billed.
 */
export class SpendGuard {
  readonly ceiling: number
  private total: number
  constructor(alreadySpent = 0, ceiling = SPEND_CEILING_USD) { this.total = alreadySpent; this.ceiling = ceiling }
  get spent() { return this.total }
  reserve(worstCase: number) {
    if (this.total + worstCase > this.ceiling) throw new SpendCeilingError(this.total + worstCase, this.ceiling)
  }
  record(cost: number) { this.total += cost }
}
