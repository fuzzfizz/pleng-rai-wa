import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSoloSession, saveSoloSession, type SoloSession } from "../solo-session";

const game: SoloSession = {
  filter: { type: "playlist", playlistId: "test" },
  songId: "song-2",
  gameMode: "buzzer",
  inputMode: "autocomplete",
  sliceType: "progressive",
  sliceStep: 3,
  sliceDuration: 1,
  roundSliceStartSec: 65.2,
  lyricsType: "intro",
  voiceGender: "female",
  buzzerPlayRegion: "hook",
  totalScore: 160,
  revealedHints: { year: "2020" },
  userGuess: "คำตอบ",
  isRevealed: false,
  isBuzzed: true,
  buzzerCountdown: 8,
};

describe("solo session storage", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: (key: string, value: string) => items.set(key, value),
      getItem: (key: string) => items.get(key),
      removeItem: (key: string) => items.delete(key),
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("keeps song identity, timer, hints and slice progress across reloads until abandoned", () => {
    expect(saveSoloSession("one", game)).toBe(true);
    expect(readSoloSession("one")).toEqual(game);
    expect(readSoloSession("two")).toBeNull();
    saveSoloSession("one", null);
    expect(readSoloSession("one")).toBeNull();
  });

  it("rejects corrupt saves and invalid settings", () => {
    for (const invalid of ["{", null, { ...game, buzzerCountdown: -5 }, { ...game, sliceStep: 9 },
      { ...game, filter: { type: "playlist" } }, { ...game, filter: { type: "era", eraIds: 12 } }]) {
      localStorage.setItem("solo", JSON.stringify(invalid));
      expect(readSoloSession("solo")).toBeNull();
    }
  });

  it("keeps the game usable when browser storage is blocked", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(saveSoloSession("solo", game)).toBe(false);
    expect(readSoloSession("solo")).toBeNull();
  });
});
