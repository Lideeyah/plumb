import '../styles/fonts.css'
import '../styles/tokens.css'
import '../styles/base.css'
import './ask.css'
import { createRoot } from 'react-dom/client'
import { startPending } from '../lib/job.ts'
import { Ask } from './ask.tsx'

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (e.matches) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
})
createRoot(document.getElementById('root')!).render(<Ask />)
startPending()
