import { useState } from 'react'

/** Draws itself on the first paint of a session, then stays still. */
export function Mark({ size }: { size: number }) {
  const [draw] = useState(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || sessionStorage.getItem('plumb:drawn')) return false
    sessionStorage.setItem('plumb:drawn', 'yes')
    return true
  })
  return (
    <svg className={draw ? 'mark draw' : 'mark'} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path className="post" d="M 3 2 L 9 30" pathLength={1} strokeWidth={3.5} fill="none" stroke="currentColor" strokeLinecap="square" opacity={0.35} />
      <path className="line" d="M 13 4 H 26" pathLength={1} strokeWidth={3} fill="none" stroke="currentColor" strokeLinecap="square" />
      <path className="line" d="M 24.5 4 V 17" pathLength={1} strokeWidth={2} fill="none" stroke="currentColor" strokeLinecap="square" />
      <path className="bob" d="M 24.5 17 L 28.5 22 L 24.5 31 L 20.5 22 Z" fill="currentColor" />
    </svg>
  )
}
