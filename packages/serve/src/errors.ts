export type PlumbErrorCode =
  | 'EMPTY_QUESTION' | 'QUESTION_TOO_LONG' | 'UNKNOWN_ANSWER' | 'EMPTY_CORRECTION' | 'UNKNOWN_CORRECTION' | 'ALREADY_DECIDED'
  | 'SOURCE_NEEDED' | 'CHECK_QUESTION_NEEDED' | 'CHECK_QUESTION_SAME' | 'KEY_NEEDED' | 'KEY_NOT_IN_ANSWER' | 'NOTHING_TO_ROLL_BACK'
  | 'GENERAL_UNREACHABLE' | 'SPEND_CEILING'

/** Every refusal carries a code, a sentence a person can read, and what to do next. */
export class PlumbError extends Error {
  readonly code: PlumbErrorCode
  readonly nextAction: string
  constructor(code: PlumbErrorCode, message: string, nextAction: string) {
    super(message)
    this.name = 'PlumbError'
    this.code = code
    this.nextAction = nextAction
  }
  toJSON() { return { code: this.code, message: this.message, nextAction: this.nextAction } }
}
