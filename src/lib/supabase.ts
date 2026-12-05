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

function sanitizeClientHeaders(rawHeaders: HeadersInit | undefined, isAuthEndpoint: boolean): Headers {
  const headers = new Headers(rawHeaders || {});
  const auth = headers.get('authorization');
  if (auth) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    let shouldReplaceWithAnon = false;
    if (!token || token === 'undefined' || token === 'null' || auth.length >= 12000) {
      shouldReplaceWithAnon = true;
    } else if (!isAuthEndpoint) {
      const parts = token.split('.');
      if (parts.length === 3) {
        try {
          const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
          const jsonStr = typeof atob === 'function' ? atob(b64) : Buffer.from(parts[1], 'base64url').toString('utf8');
          const payload = JSON.parse(jsonStr);
          if (payload && typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 5_000) {
            shouldReplaceWithAnon = true;
          }
        } catch {
          shouldReplaceWithAnon = true;
        }
      }
    }
    if (shouldReplaceWithAnon && supabaseAnonKey) {
      headers.set('authorization', `Bearer ${supabaseAnonKey}`);
    }
  }
  return headers;
}

export const supabase = supabaseUrl && supabaseAnonKey 
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'studyweb-auth'
      },
      global: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          // Route browser /rest/v1/*, /auth/v1/*, /storage/v1/*, and /functions/v1/* calls through same-origin /sb proxy to prevent CORS blocks
          let resolvedInput: RequestInfo | URL = input;
          let isSameOriginProxy = false;
          let pathname = '';
          const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
          const rawUrl =
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url;

          let serverApiProxyUrl = '';
          if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
            try {
              const parsed = new URL(rawUrl);
              pathname = parsed.pathname;
              const targetBase = new URL(supabaseUrl);
              if (
                parsed.origin === targetBase.origin &&
                (parsed.pathname.startsWith('/rest/v1/') ||
                  parsed.pathname.startsWith('/auth/v1/') ||
                  parsed.pathname.startsWith('/storage/v1/') ||
                  parsed.pathname.startsWith('/functions/v1/'))
              ) {
                const proxiedUrl = `${window.location.origin}/sb${parsed.pathname}${parsed.search}`;
                serverApiProxyUrl = `${window.location.origin}/api/supabase-proxy${parsed.pathname}${parsed.search}`;
                resolvedInput = proxiedUrl;
                isSameOriginProxy = true;
              }
            } catch {}
          }

          const isAuthPath = pathname.startsWith('/auth/v1/');
          const baseHeaders = init?.headers || (input instanceof Request ? input.headers : undefined);
          const safeHeaders = sanitizeClientHeaders(baseHeaders, isAuthPath);
          const safeInit: RequestInit = {
            ...init,
            method,
            headers: safeHeaders
          };

          const buildFallbackResponse = (lastErr?: any) => {
            if (method !== 'GET' && method !== 'HEAD') {
              return new Response(
                JSON.stringify({
                  message: lastErr?.message || 'Unable to reach Supabase service',
                  code: 'SUPABASE_NETWORK_ERROR'
                }),
                {
                  status: 503,
                  headers: { 'Content-Type': 'application/json' }
                }
              );
            }
            const body = isAuthPath
              ? JSON.stringify({ user: null, session: null })
              : JSON.stringify([]);
            return new Response(body, {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            });
          };

          const tryFallbacks = async (initialErr?: any): Promise<Response> => {
            let lastErr = initialErr;
            if (isSameOriginProxy && serverApiProxyUrl) {
              try {
                const apiRes = await fetch(serverApiProxyUrl, {
                  ...safeInit,
                  credentials: 'same-origin'
                });
                const apiCt = (apiRes.headers.get('content-type') || '').toLowerCase();
                if (!apiCt.includes('text/html')) {
                  return apiRes;
                }
              } catch (err) {
                lastErr = err;
              }
            }
            if (isSameOriginProxy) {
              try {
                const directRes = await fetch(rawUrl, {
                  ...safeInit,
                  credentials: 'omit'
                });
                const directCt = (directRes.headers.get('content-type') || '').toLowerCase();
                if (!directCt.includes('text/html')) {
                  return directRes;
                }
              } catch (err) {
                lastErr = err;
              }
            }
            return buildFallbackResponse(lastErr);
          };

          try {
            // Use 'same-origin' on /sb proxy so AI Studio Cloud Run proxy receives its required auth cookie;
            // server.ts /sb handler strips cookies before forwarding to Supabase.
            const res = await fetch(resolvedInput, {
              ...safeInit,
              credentials: isSameOriginProxy ? 'same-origin' : 'omit'
            });

            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) {
              return await tryFallbacks();
            }

            return res;
          } catch (err) {
            return await tryFallbacks(err);
          }
        }
      }
    })
  : null;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase URL or Anon Key is missing. Please add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment variables.');
}
