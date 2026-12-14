// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Song Filters API
// Returns available genres, eras, artists, and total song count
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { SongService } from "@/lib/services/song-service";
import type { ModeEligibilityConfig } from "@/lib/song-eligibility";
import type { GameMode, LyricsType } from "@/types";

export const dynamic = "force-dynamic";

const VALID_GAME_MODES: GameMode[] = ["audio-slice", "buzzer", "ai-lyrics", "translated-lyrics"];
const VALID_LYRICS_TYPES: LyricsType[] = ["chorus", "full", "intro"];

export async function GET(req?: NextRequest) {
  try {
    let modeConfig: ModeEligibilityConfig | undefined;
    if (req?.url) {
      const { searchParams } = new URL(req.url);
      const gameModeParam = searchParams.get("gameMode") as GameMode | null;
      if (gameModeParam && VALID_GAME_MODES.includes(gameModeParam)) {
        const lyricsTypeParam = searchParams.get("lyricsType") as LyricsType | null;
        const sliceRegionParam = searchParams.get("sliceRandomRegion");
        const buzzerRegionParam = searchParams.get("buzzerPlayRegion");
        modeConfig = {
          gameMode: gameModeParam,
          lyricsType:
            lyricsTypeParam && VALID_LYRICS_TYPES.includes(lyricsTypeParam)
              ? lyricsTypeParam
              : undefined,
          sliceRandomRegion:
            sliceRegionParam === "entire_song" || sliceRegionParam === "hook"
              ? sliceRegionParam
              : undefined,
          buzzerPlayRegion:
            buzzerRegionParam === "entire_song" || buzzerRegionParam === "hook"
              ? buzzerRegionParam
              : undefined,
        };
      }
    }

    const filters = await SongService.getSongFilterOptions(modeConfig);
    return NextResponse.json({
      success: true,
      filters,
    });
  } catch (error) {
    console.error("Error fetching song filters:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "ไม่สามารถโหลดตัวเลือกการกรองเพลงได้",
      },
      { status: 500 }
    );
  }
}
