import '../styles/fonts.css'
import '../styles/tokens.css'
import '../styles/base.css'
import './instrument.css'
import { createRoot } from 'react-dom/client'
import { startPending } from '../lib/job.ts'
import { Instrument } from './shell.tsx'

createRoot(document.getElementById('root')!).render(<Instrument />)
startPending()
