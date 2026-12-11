/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** LOT 18 — version de la console (commit), injectée à la construction (vite.config.ts). */
declare const __APP_VERSION__: string;
declare const __APP_BUILT_AT__: string;
/** LOT 24 — numéro de version lisible (numéro d'exécution du workflow), « » hors CI. */
declare const __APP_BUILD__: string;
