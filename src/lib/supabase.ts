import { createClient } from '@supabase/supabase-js';

const getEnvVar = (key: string) => {
  if (typeof import.meta !== 'undefined' && (import.meta as any)?.env?.[key]) {
    return (import.meta as any).env[key];
  }
  if (typeof process !== 'undefined' && process?.env?.[key]) {
    return process.env[key];
  }
  return undefined;
};

const DEFAULT_SUPABASE_URL = 'https://fzutrlzeyystbaiueker.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ6dXRybHpleXlzdGJhaXVla2VyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzOTg1MDMsImV4cCI6MjA5ODk3NDUwM30.usJ97CqSdQOAhYC8nXGvKg42xiKrjsmlJiGSTIYSLF4';

const supabaseUrl = getEnvVar('VITE_SUPABASE_URL') || getEnvVar('SUPABASE_URL') || DEFAULT_SUPABASE_URL;
const supabaseAnonKey = getEnvVar('VITE_SUPABASE_ANON_KEY') || getEnvVar('SUPABASE_ANON_KEY') || DEFAULT_SUPABASE_ANON_KEY;

export const supabase = supabaseUrl && supabaseAnonKey 
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'studyweb-auth'
      },
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          // Route browser /rest/v1/* and /auth/v1/* calls through same-origin /sb proxy to prevent CORS blocks
          let resolvedInput = input;
          if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
            const rawUrl =
              typeof input === 'string'
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url;
            try {
              const parsed = new URL(rawUrl);
              const targetBase = new URL(supabaseUrl);
              if (
                parsed.origin === targetBase.origin &&
                targetBase.origin === DEFAULT_SUPABASE_URL &&
                (parsed.pathname.startsWith('/rest/v1/') || parsed.pathname.startsWith('/auth/v1/'))
              ) {
                const proxiedUrl = `${window.location.origin}/sb${parsed.pathname}${parsed.search}`;
                resolvedInput = input instanceof Request ? new Request(proxiedUrl, input) : proxiedUrl;
              }
            } catch {}
          }
          // Omit cookies on Supabase requests; sessions live in localStorage ('studyweb-auth')
          return fetch(resolvedInput, {
            ...init,
            credentials: 'omit'
          });
        }
      }
    })
  : null;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase URL or Anon Key is missing. Please add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment variables.');
}
