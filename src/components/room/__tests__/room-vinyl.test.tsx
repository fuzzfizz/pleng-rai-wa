import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameView, type GameViewProps } from "../game-view";
import { TVView } from "../tv-view";

vi.mock("@/components/common/settings-menu", () => ({ SettingsMenu: () => null }));

function question(gameMode: string, pausedAt: string | null = null) {
  return {
    gameMode,
    pausedAt,
    status: "question_active",
    currentRound: 1,
    totalRounds: 3,
    players: [],
    roomCode: "ABCDEF",
    room: { settings: { answerInputMode: "autocomplete" } },
    activeQuestion: { sliceUrl: "/audio/sample", lyrics: "sample", durationSec: 4 },
    isAudioPlaying: true,
  } as unknown as GameViewProps["roomRealtime"];
}

describe("multiplayer record visual", () => {
  it.each(["buzzer", "audio-slice"])("renders a record for %s on both displays", mode => {
    const roomRealtime = question(mode);
    const game = renderToStaticMarkup(<GameView roomRealtime={roomRealtime} />);
    const tv = renderToStaticMarkup(<TVView roomRealtime={roomRealtime} />);
    // Both displays wait for the media element even if the room requested playback.
    expect(game).toContain('data-playing="false"');
    expect(tv).toContain('data-playing="false"');
  });

  it("freezes the record when a room is paused", () => {
    const roomRealtime = question("audio-slice", "2026-12-30T00:00:00Z");
    expect(renderToStaticMarkup(<GameView roomRealtime={roomRealtime} />)).toContain('data-playing="false"');
  });

  it.each(["translated-lyrics", "ai-lyrics"])("keeps %s focused on lyrics", mode => {
    const roomRealtime = question(mode);
    expect(renderToStaticMarkup(<GameView roomRealtime={roomRealtime} />)).not.toContain("data-playing=");
    expect(renderToStaticMarkup(<TVView roomRealtime={roomRealtime} />)).not.toContain("data-playing=");
  });
});
