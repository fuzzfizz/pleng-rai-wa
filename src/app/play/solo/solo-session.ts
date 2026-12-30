import type { AnswerInputMode, AudioSliceType, GameMode, SongFilterConfig } from "@/types";

export interface SoloSession {
  songId: string;
  filter: SongFilterConfig;
  gameMode: GameMode;
  inputMode: AnswerInputMode;
  sliceType: AudioSliceType;
  sliceStep: number;
  sliceDuration: number;
  roundSliceStartSec: number;
  lyricsType: "intro" | "chorus" | "full";
  voiceGender: "female" | "male" | "random";
  buzzerPlayRegion: "hook" | "entire_song";
  totalScore: number;
  revealedHints: Partial<Record<"genre" | "artist" | "album" | "year", string>>;
  userGuess: string;
  isRevealed: boolean;
  isBuzzed: boolean;
  buzzerCountdown: number | null;
}

function validFilter(filter: SongFilterConfig) {
  if (!["all", "artist", "album", "era", "genre", "playlist"].includes(filter.type)) return false;
  if (filter.type === "playlist" && !filter.playlistId) return false;
  const fields = [filter.genreId, filter.genreName, filter.era, filter.artist, filter.album, filter.playlistId];
  const lists = [filter.artists, filter.albums, filter.genreIds, filter.genreNames, filter.eraIds];
  return fields.every(value => value === undefined || typeof value === "string") &&
    lists.every(items => items === undefined || (Array.isArray(items) && items.every(v => typeof v === "string")));
}

export function readSoloSession(key: string): SoloSession | null {
  try {
    const value = localStorage.getItem(key);
    if (!value) return null;
    const saved: SoloSession = JSON.parse(value);
    if (
      typeof saved.songId !== "string" || !saved.songId ||
      !validFilter(saved.filter) ||
      !["audio-slice", "ai-lyrics", "translated-lyrics", "buzzer"].includes(saved.gameMode) ||
      !["autocomplete", "free-text"].includes(saved.inputMode) ||
      !["progressive", "fixed"].includes(saved.sliceType) ||
      !["intro", "chorus", "full"].includes(saved.lyricsType) ||
      !["male", "female", "random"].includes(saved.voiceGender) ||
      !["hook", "entire_song"].includes(saved.buzzerPlayRegion) ||
      !Number.isInteger(saved.sliceStep) || saved.sliceStep < 1 || saved.sliceStep > 5 ||
      !Number.isFinite(saved.sliceDuration) || saved.sliceDuration < 0.5 || saved.sliceDuration > 20 ||
      !Number.isFinite(saved.roundSliceStartSec) || saved.roundSliceStartSec < 0 ||
      !Number.isSafeInteger(saved.totalScore) || saved.totalScore < 0 ||
      typeof saved.userGuess !== "string" || typeof saved.isRevealed !== "boolean" ||
      typeof saved.isBuzzed !== "boolean" ||
      (saved.buzzerCountdown !== null && (!Number.isInteger(saved.buzzerCountdown) ||
        saved.buzzerCountdown < 0 || saved.buzzerCountdown > 15)) ||
      !saved.revealedHints || typeof saved.revealedHints !== "object" ||
      !Object.entries(saved.revealedHints).every(([name, value]) =>
        ["genre", "artist", "album", "year"].includes(name) && typeof value === "string")
    ) return null;
    return saved;
  } catch {
    return null;
  }
}

export function saveSoloSession(key: string, state: SoloSession | null) {
  try {
    if (state) localStorage.setItem(key, JSON.stringify(state));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
