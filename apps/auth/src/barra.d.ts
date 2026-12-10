// The top bar web component (loaded from /auth/barra.js).
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'intranet-barra': { app?: string; menu?: boolean }
    }
  }
}
export {}
