import { describe, it, expect } from "vitest";
import {
  getSongCapabilities,
  isSongEligibleForMode,
  getMissingContentLabels,
  getIneligibleReasonForMode,
} from "../song-eligibility";

describe("song-eligibility", () => {
  const fullSong = {
    id: "1",
    title: "Full Song",
    artist: "Artist",
    audioUrl: "https://example.com/a.mp3",
    hookStartSec: 45,
    hookEndSec: 75,
    lyricsIntro: "intro line",
    lyricsChorus: "chorus line",
    lyricsFull: "เพลงภาษาไทย",
  };

  it("detects capabilities for both camelCase and snake_case fields", () => {
    expect(getSongCapabilities(fullSong)).toEqual({
      hasAudio: true,
      hasHook: true,
      hasLyricsIntro: true,
      hasLyricsChorus: true,
      hasLyricsFull: true,
      hasEnglishLyrics: false,
    });

    expect(
      getSongCapabilities({
        audio_url: "https://example.com/b.mp3",
        hook_start_sec: 0,
        lyrics_intro: "  ",
        lyrics_chorus: "chorus",
        lyrics_full: null,
      })
    ).toEqual({
      hasAudio: true,
      hasHook: false,
      hasLyricsIntro: false,
      hasLyricsChorus: true,
      hasLyricsFull: false,
      hasEnglishLyrics: false,
    });
  });

  it("checks ai-lyrics strictly by lyricsType without cross-part fallback", () => {
    const chorusOnly = { ...fullSong, lyricsIntro: "", lyricsFull: "" };
    expect(isSongEligibleForMode(chorusOnly, { gameMode: "ai-lyrics", lyricsType: "chorus" })).toBe(true);
    expect(isSongEligibleForMode(chorusOnly, { gameMode: "ai-lyrics", lyricsType: "intro" })).toBe(false);
    expect(isSongEligibleForMode(chorusOnly, { gameMode: "ai-lyrics", lyricsType: "full" })).toBe(false);
  });

  it("checks translated-lyrics requires lyricsFull", () => {
    const mixed = { ...fullSong, lyricsFull: "ทดสอบ English" };
    expect(isSongEligibleForMode(mixed, { gameMode: "translated-lyrics" })).toBe(false);
    expect(isSongEligibleForMode(getSongCapabilities(mixed), { gameMode: "translated-lyrics" })).toBe(false);
    expect(isSongEligibleForMode(mixed, { gameMode: "ai-lyrics", lyricsType: "full" })).toBe(true);
    const noFull = { ...fullSong, lyricsFull: "   " };
    expect(isSongEligibleForMode(noFull, { gameMode: "translated-lyrics" })).toBe(false);
    expect(isSongEligibleForMode(fullSong, { gameMode: "translated-lyrics" })).toBe(true);
  });

  it("checks audio-slice and buzzer by region (hook vs entire_song)", () => {
    const noHook = { ...fullSong, hookStartSec: 0 };
    expect(isSongEligibleForMode(noHook, { gameMode: "audio-slice", sliceRandomRegion: "hook" })).toBe(false);
    expect(isSongEligibleForMode(noHook, { gameMode: "audio-slice", sliceRandomRegion: "entire_song" })).toBe(true);
    expect(isSongEligibleForMode(noHook, { gameMode: "buzzer", buzzerPlayRegion: "hook" })).toBe(false);
    expect(isSongEligibleForMode(noHook, { gameMode: "buzzer", buzzerPlayRegion: "entire_song" })).toBe(true);

    const noAudio = { ...fullSong, audioUrl: "" };
    expect(isSongEligibleForMode(noAudio, { gameMode: "audio-slice", sliceRandomRegion: "entire_song" })).toBe(false);
  });

  it("returns Thai missing labels and mode reason", () => {
    const partial = { audioUrl: "a.mp3", hookStartSec: 0, lyricsChorus: "c" };
    expect(getMissingContentLabels(partial)).toEqual([
      "ไม่มีช่วงท่อนฮุก",
      "ขาดเนื้อท่อนเปิด",
      "ขาดเนื้อเพลงเต็ม",
    ]);
    expect(getIneligibleReasonForMode(partial, { gameMode: "ai-lyrics", lyricsType: "intro" })).toBe(
      "ไม่มีเนื้อเพลงท่อนเปิด (Intro)"
    );
    expect(getIneligibleReasonForMode(partial, { gameMode: "ai-lyrics", lyricsType: "chorus" })).toBeNull();
  });
});
