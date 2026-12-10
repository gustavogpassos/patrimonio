import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Admin from './screens/Admin'
import Entrar from './screens/Entrar'
import Inicio from './screens/Inicio'
import TrocarSenha from './screens/TrocarSenha'

// The top bar web component, served by this app (empty until it is built).
const barraUrl = '/auth/barra.js'
void import(/* @vite-ignore */ barraUrl)

const path = location.pathname
const Screen = path === '/auth/entrar' ? Entrar : path === '/auth/trocar-senha' ? TrocarSenha : path.startsWith('/auth/admin') ? Admin : Inicio
document.title = Screen === Entrar ? 'Entrar' : Screen === TrocarSenha ? 'Trocar senha' : Screen === Admin ? 'Administração' : 'Intranet'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Screen />
  </StrictMode>,
)
