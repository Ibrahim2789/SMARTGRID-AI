import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseClientConfig {
  configured: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigPromise: Promise<SupabaseClientConfig> | null = null;

function isPlaceholderValue(val: string): boolean {
  const low = val.trim().toLowerCase();
  if (!low) return true;
  return (
    low.startsWith('your-') ||
    low.includes('[your-') ||
    low.includes('your-project-ref') ||
    low.includes('your-anon-key') ||
    low.includes('your-supabase') ||
    low.includes('example.com') ||
    low.includes('example-key') ||
    low.includes('placeholder')
  );
}

function readViteSupabaseEnv(): SupabaseClientConfig | null {
  const envUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const envKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (
    envUrl &&
    envKey &&
    envUrl.startsWith('http') &&
    !isPlaceholderValue(envUrl) &&
    !isPlaceholderValue(envKey)
  ) {
    return {
      configured: true,
      supabaseUrl: envUrl,
      supabaseAnonKey: envKey
    };
  }
  return null;
}

export async function fetchSupabaseAuthConfig(): Promise<SupabaseClientConfig> {
  const viteCfg = readViteSupabaseEnv();
  if (viteCfg) {
    return viteCfg;
  }
  if (!cachedConfigPromise) {
    cachedConfigPromise = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch('/api/auth/config', {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin'
          });
          if (res.ok) {
            const data = (await res.json()) as Partial<SupabaseClientConfig>;
            const url = String(data.supabaseUrl || '').trim().replace(/\/+$/, '');
            const key = String(data.supabaseAnonKey || '').trim();
            if (data.configured && url && key) {
              return { configured: true, supabaseUrl: url, supabaseAnonKey: key };
            }
            return { configured: false, supabaseUrl: '', supabaseAnonKey: '' };
          }
          if (res.status !== 502 && res.status !== 503) {
            break;
          }
        } catch {
          // Retry briefly during server startup
        }
        await new Promise(resolve => window.setTimeout(resolve, 700));
      }
      cachedConfigPromise = null;
      return { configured: false, supabaseUrl: '', supabaseAnonKey: '' };
    })();
  }
  return cachedConfigPromise;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) {
    return cachedClient;
  }
  const cfg = await fetchSupabaseAuthConfig();
  if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
  }
  return cachedClient;
}

export async function isSupabaseAuthEnabled(): Promise<boolean> {
  const client = await getSupabaseClient();
  return client !== null;
}

export async function getCurrentSupabaseSession(): Promise<Session | null> {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) return null;

  const expiresAt = data.session.expires_at ?? 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (expiresAt > 0 && expiresAt - nowSec <= 45) {
    const refreshed = await client.auth.refreshSession();
    if (refreshed.error || !refreshed.data.session) {
      return null;
    }
    return refreshed.data.session;
  }
  return data.session;
}

export async function getFreshSupabaseAccessToken(): Promise<string | null> {
  const session = await getCurrentSupabaseSession();
  return session?.access_token || null;
}

export async function refreshSupabaseAccessToken(): Promise<string | null> {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.refreshSession();
  if (error || !data.session?.access_token) {
    return null;
  }
  return data.session.access_token;
}

export async function signOutSupabase(): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) return;
  try {
    await client.auth.signOut();
  } catch {
    // Ignore client sign-out network errors and clear local session anyway
  }
}

export async function subscribeSupabaseAuthChanges(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): Promise<() => void> {
  const client = await getSupabaseClient();
  if (!client) {
    return () => {};
  }
  const { data } = client.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => {
    data.subscription.unsubscribe();
  };
}
