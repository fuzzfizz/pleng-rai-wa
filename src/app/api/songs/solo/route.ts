import { NextRequest, NextResponse } from "next/server";
import { getSongById } from "@/lib/services/song-service";

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing song ID" }, { status: 400 });

  try {
    const song = await getSongById(id);
    if (song?.metadata?.playReady !== true) {
      return NextResponse.json({ error: "Song unavailable" }, { status: 404 });
    }
    const { metadata: _metadata, ...roundSong } = song;
    return NextResponse.json({ song: roundSong }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Song unavailable" }, { status: 503 });
  }
}
