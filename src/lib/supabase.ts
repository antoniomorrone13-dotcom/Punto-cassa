import { createClient, SupabaseClient } from '@supabase/supabase-js';

declare global {
  interface Window {
    __APP_CONFIG__?: {
      VITE_SUPABASE_URL?: string;
      VITE_SUPABASE_ANON_KEY?: string;
    };
  }
}

const runtimeConfig =
  typeof window !== 'undefined' ? window.__APP_CONFIG__ : undefined;

const supabaseUrl =
  runtimeConfig?.VITE_SUPABASE_URL?.trim() ||
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ||
  '';
const supabaseAnonKey =
  runtimeConfig?.VITE_SUPABASE_ANON_KEY?.trim() ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export function requireSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Configurazione Supabase mancante. Imposta VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

export function formatSupabaseError(
  error: unknown,
  fallbackMessage: string
): string {
  if (error && typeof error === 'object') {
    const errObj = error as { code?: string; message?: string };
    if (errObj.code === '42501') {
      return 'Permessi Supabase insufficienti sul ruolo anon per leggere/scrivere le tabelle (prodotti, movimenti_cassa, dettagli_vendita). Abilita i permessi GRANT e le policy RLS su Supabase.';
    }
    if (errObj.code === 'PGRST116') {
      return 'Elemento non trovato su Supabase.';
    }
    if (errObj.message) {
      return errObj.message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallbackMessage;
}
