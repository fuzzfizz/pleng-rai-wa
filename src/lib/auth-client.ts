// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Client Auth Helpers
// ==========================================

import { supabase } from "@/lib/supabase";

/**
 * Retrieves Authorization headers for authenticated API requests using the
 * current client Supabase session access token, or `{}` if unauthenticated.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data?.session?.access_token;
    if (accessToken) {
      return { Authorization: `Bearer ${accessToken}` };
    }
  } catch {
    // Ignore client session errors and proceed without auth header
  }
  return {};
}
