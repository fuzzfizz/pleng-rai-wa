// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Server Auth Helpers
// Verifies Supabase user identity from Bearer token or SSR cookies
// ==========================================

import { createServerClient } from "@supabase/ssr";
import { supabase } from "@/lib/supabase";

type AuthUserResolver = (
  req: Request
) => Promise<string | null> | string | null;

let authUserResolverOverride: AuthUserResolver | undefined = undefined;

/**
 * Test helper to override server-side auth user resolution deterministically.
 * Pass `undefined` to restore normal Supabase Auth verification.
 */
export function setAuthUserResolverForTests(
  resolver: AuthUserResolver | undefined
): void {
  authUserResolverOverride = resolver;
}

function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return false;
  if (
    url.includes("placeholder-project") ||
    key.includes("placeholder-anon-key")
  ) {
    return false;
  }
  return true;
}

/**
 * Extracts and verifies the authenticated Supabase user ID from an incoming request.
 * Supports `Authorization: Bearer <token>` header and Supabase SSR cookies.
 * Returns null if unauthenticated or if Supabase is not configured.
 */
export async function resolveVerifiedUserId(
  req: Request
): Promise<string | null> {
  if (authUserResolverOverride !== undefined) {
    return await authUserResolverOverride(req);
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  // 1. Check Authorization Bearer header
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const { data, error } = await supabase.auth.getUser(token);
        if (!error && data?.user?.id) {
          return data.user.id;
        }
      } catch {
        // Ignore invalid token errors and fall back to cookies/null
      }
    }
  }

  // 2. Check Supabase SSR cookies
  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    try {
      const serverClient = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookies: {
            getAll() {
              return cookieHeader
                .split(";")
                .map((c) => {
                  const [name, ...val] = c.trim().split("=");
                  return { name, value: val.join("=") };
                })
                .filter((c) => c.name && c.value);
            },
            setAll() {},
          },
        }
      );
      const { data, error } = await serverClient.auth.getUser();
      if (!error && data?.user?.id) {
        return data.user.id;
      }
    } catch {
      // Ignore cookie parse/auth errors
    }
  }

  return null;
}
