import { PlumbError } from '@plumb/serve'

export interface Problem { code: string; message: string; nextAction: string }
export const asProblem = (e: unknown): Problem => {
  if (e instanceof PlumbError) return e.toJSON()
  if (e instanceof DOMException && e.name === 'QuotaExceededError') return { code: 'STORAGE_FULL', message: 'This browser has no room left for more records.', nextAction: 'Clear this site’s data in the browser settings, then try again.' }
  return { code: 'UNEXPECTED', message: 'Something went wrong here.', nextAction: 'Reload the page and try again.' }
}
export const Alert = ({ problem }: { problem: Problem }) => (
  <div className="alert" role="alert"><p>{problem.message} {problem.nextAction}</p></div>
)
