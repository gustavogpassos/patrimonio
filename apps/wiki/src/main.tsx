import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

// served by the auth service through nginx, not bundled
const barra = '/auth/barra.js'
void import(/* @vite-ignore */ barra)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
