// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Public Songs API Route
// Supplies songs for client-side search & autocomplete
// Projected to avoid leaking game secrets (lyrics/hooks)
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { getSongs } from "@/lib/services/song-service";
import { getSongCapabilities } from "@/lib/song-eligibility";
import { DEMO_SONGS } from "@/lib/constants/demo-songs";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const limitParam = searchParams.get("limit");
    const limit = limitParam ? Math.min(1000, Math.max(1, Number(limitParam) || 500)) : 500;

    let songs = await getSongs({ limit, readyOnly: true });

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL && !songs.length) {
      songs = DEMO_SONGS;
    }

    // Project only fields needed for client autocomplete & search
    // Anti-cheat safe: do NOT return lyrics or hook start/end seconds
    const publicSongs = songs.map((s) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      aliases: Array.isArray(s.aliases) ? s.aliases : [],
      releaseYear: s.releaseYear,
      era: s.era,
      album: s.album,
      genreId: s.genreId,
      genre: s.genre,
      capabilities: getSongCapabilities(s),
    }));

    return NextResponse.json(
      { success: true, songs: publicSongs },
      {
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("[PublicSongsRoute] Error fetching songs:", error);
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) return NextResponse.json({ success: false, songs: [] }, { status: 503 });
    const fallbackSongs = DEMO_SONGS.map((s) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      aliases: s.aliases,
      releaseYear: s.releaseYear,
      era: s.era,
      album: s.album,
      genreId: s.genreId,
      genre: s.genre,
      capabilities: getSongCapabilities(s),
    }));
    return NextResponse.json(
      { success: true, songs: fallbackSongs, fallback: true },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
        },
      }
    );
  }
}
