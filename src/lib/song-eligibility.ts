// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Song Mode Eligibility Rules
// Pure helpers to determine which game modes/sub-modes a song supports
// ==========================================

import type { GameMode, LyricsType, RoomSettings, Song } from "@/types";

export interface SongCapabilities {
  hasAudio: boolean;
  hasHook: boolean;
  hasLyricsIntro: boolean;
  hasLyricsChorus: boolean;
  hasLyricsFull: boolean;
  hasEnglishLyrics?: boolean;
}

export interface ModeEligibilityConfig {
  gameMode: GameMode;
  lyricsType?: LyricsType;
  sliceRandomRegion?: "hook" | "entire_song";
  buzzerPlayRegion?: "hook" | "entire_song";
}

export interface SongLike {
  audioUrl?: string | null;
  audio_url?: string | null;
  hookStartSec?: number | null;
  hook_start_sec?: number | null;
  hookEndSec?: number | null;
  hook_end_sec?: number | null;
  lyricsIntro?: string | null;
  lyrics_intro?: string | null;
  lyricsChorus?: string | null;
  lyrics_chorus?: string | null;
  lyricsFull?: string | null;
  lyrics_full?: string | null;
  capabilities?: SongCapabilities;
}

function hasNonEmptyText(val: unknown): boolean {
  return typeof val === "string" && val.trim().length > 0;
}

/**
 * Extracts anti-cheat safe boolean capability flags from a Song or DB row.
 * Does not expose lyrics text or hook timestamps.
 */
export function getSongCapabilities(song: SongLike | null | undefined): SongCapabilities {
  if (!song) {
    return {
      hasAudio: false,
      hasHook: false,
      hasLyricsIntro: false,
      hasLyricsChorus: false,
      hasLyricsFull: false,
    };
  }

  if (song.capabilities) {
    return song.capabilities;
  }

  const hasAudio = hasNonEmptyText(song.audioUrl) || hasNonEmptyText(song.audio_url);
  const hookStart =
    typeof song.hookStartSec === "number"
      ? song.hookStartSec
      : typeof song.hook_start_sec === "number"
      ? song.hook_start_sec
      : null;

  const hasHook = hasAudio && hookStart !== null && !Number.isNaN(hookStart) && hookStart > 0;

  return {
    hasAudio,
    hasHook,
    hasEnglishLyrics: /[a-z]/i.test(song.lyricsFull || song.lyrics_full || ""),
    hasLyricsIntro: hasNonEmptyText(song.lyricsIntro) || hasNonEmptyText(song.lyrics_intro),
    hasLyricsChorus: hasNonEmptyText(song.lyricsChorus) || hasNonEmptyText(song.lyrics_chorus),
    hasLyricsFull: hasNonEmptyText(song.lyricsFull) || hasNonEmptyText(song.lyrics_full),
  };
}

/**
 * Builds a ModeEligibilityConfig from RoomSettings or partial settings.
 */
export function getModeEligibilityConfig(
  settings: Partial<Pick<RoomSettings, "gameMode" | "lyricsType" | "sliceRandomRegion" | "buzzerPlayRegion">>
): ModeEligibilityConfig {
  return {
    gameMode: settings.gameMode || "audio-slice",
    lyricsType: settings.lyricsType,
    sliceRandomRegion: settings.sliceRandomRegion,
    buzzerPlayRegion: settings.buzzerPlayRegion,
  };
}

/**
 * Returns true if the song (or its capabilities) has all required content
 * to be played in the specified mode & sub-options.
 */
export function isSongEligibleForMode(
  songOrCaps: SongLike | SongCapabilities | null | undefined,
  config: ModeEligibilityConfig
): boolean {
  if (!songOrCaps) return false;

  const caps: SongCapabilities =
    "hasAudio" in songOrCaps && typeof songOrCaps.hasAudio === "boolean"
      ? (songOrCaps as SongCapabilities)
      : getSongCapabilities(songOrCaps as SongLike);

  switch (config.gameMode) {
    case "ai-lyrics": {
      const lyricsType = config.lyricsType || "chorus";
      if (lyricsType === "intro") return caps.hasLyricsIntro;
      if (lyricsType === "full") return caps.hasLyricsFull;
      return caps.hasLyricsChorus;
    }
    case "translated-lyrics":
      return caps.hasLyricsFull && !caps.hasEnglishLyrics;
    case "audio-slice": {
      const region = config.sliceRandomRegion || "hook";
      return region === "entire_song" ? caps.hasAudio : caps.hasHook;
    }
    case "buzzer": {
      const region = config.buzzerPlayRegion || "hook";
      return region === "entire_song" ? caps.hasAudio : caps.hasHook;
    }
    default:
      return caps.hasAudio;
  }
}

/**
 * Returns human-readable Thai labels describing missing content on a song.
 */
export function getMissingContentLabels(
  songOrCaps: SongLike | SongCapabilities | null | undefined
): string[] {
  const caps: SongCapabilities =
    songOrCaps && "hasAudio" in songOrCaps && typeof songOrCaps.hasAudio === "boolean"
      ? (songOrCaps as SongCapabilities)
      : getSongCapabilities(songOrCaps as SongLike);

  const missing: string[] = [];
  if (!caps.hasAudio) {
    missing.push("ขาดไฟล์เสียง");
  } else if (!caps.hasHook) {
    missing.push("ไม่มีช่วงท่อนฮุก");
  }
  if (!caps.hasLyricsChorus) missing.push("ขาดเนื้อท่อนฮุก");
  if (!caps.hasLyricsIntro) missing.push("ขาดเนื้อท่อนเปิด");
  if (!caps.hasLyricsFull) missing.push("ขาดเนื้อเพลงเต็ม");
  return missing;
}

/**
 * Returns a concise Thai reason why a song cannot be played in the given mode,
 * or null if it is eligible.
 */
export function getIneligibleReasonForMode(
  songOrCaps: SongLike | SongCapabilities | null | undefined,
  config: ModeEligibilityConfig
): string | null {
  if (isSongEligibleForMode(songOrCaps, config)) return null;

  const caps: SongCapabilities =
    songOrCaps && "hasAudio" in songOrCaps && typeof songOrCaps.hasAudio === "boolean"
      ? (songOrCaps as SongCapabilities)
      : getSongCapabilities(songOrCaps as SongLike);

  switch (config.gameMode) {
    case "ai-lyrics": {
      const lyricsType = config.lyricsType || "chorus";
      if (lyricsType === "intro") return "ไม่มีเนื้อเพลงท่อนเปิด (Intro)";
      if (lyricsType === "full") return "ไม่มีเนื้อเพลงเต็ม (Full)";
      return "ไม่มีเนื้อเพลงท่อนฮุก (Chorus)";
    }
    case "translated-lyrics":
      if (caps.hasEnglishLyrics) return "มีเนื้อร้องภาษาอังกฤษ";
      return "ไม่มีเนื้อเพลงเต็มสำหรับโหมดแปลเพลง";
    case "audio-slice":
    case "buzzer": {
      if (!caps.hasAudio) return "ไม่มีไฟล์เสียง";
      return "ยังไม่ได้กำหนดช่วงท่อนฮุก (Hook)";
    }
    default:
      return "ข้อมูลเพลงไม่ครบสำหรับโหมดนี้";
  }
}
