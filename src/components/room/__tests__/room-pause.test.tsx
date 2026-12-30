import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { useRoomRealtime } from "@/hooks/use-room-realtime";
import { RoomPause, questionElapsedMs } from "../room-pause";
import { AnswerModal } from "../answer-modal";
import { getBuzzerRemainingSeconds } from "../tv-view";

const start = "2026-12-30T00:00:00Z";
const pausedAt = "2026-12-30T00:00:06Z";
const deadline = "2026-12-30T00:00:10Z";
const resumedAt = "2026-12-30T00:01:06Z";
const extendedDeadline = "2026-12-30T00:01:10Z";

function controls(status: string, isHost: boolean, pausedAt: string | null) {
  const room = { status, isHost, pausedAt, setRoomPaused: vi.fn() } as unknown as ReturnType<typeof useRoomRealtime>;
  return renderToStaticMarkup(<RoomPause room={room} />);
}

describe("multiplayer pause", () => {
  it.each(["question_active", "buzzed"])("only lets the host control %s", status => {
    expect(controls(status, true, null)).toContain('aria-label="พักเกม"');
    expect(controls(status, false, null)).toBe("");
    expect(controls(status, true, pausedAt)).toContain("เล่นต่อ");
    const viewer = controls(status, false, pausedAt);
    expect(viewer).toContain("รอเจ้าของห้อง");
    expect(viewer).not.toContain("<button");
  });

  it.each(["lobby", "revealing", "game_over"])("hides controls during %s", status => {
    expect(controls(status, true, null)).toBe("");
  });

  it("preserves fractional question time across multiple pauses", () => {
    expect(questionElapsedMs(start, 1200, Date.parse(pausedAt))).toBe(4800);
    expect(questionElapsedMs(start, 61200, Date.parse(resumedAt))).toBe(4800);
    expect(questionElapsedMs(start, 61200, Date.parse(resumedAt) + 200)).toBe(5000);
  });

  it("keeps the TV and player buzz timers in sync during a long pause", () => {
    expect(getBuzzerRemainingSeconds(deadline, 10, Date.parse(pausedAt))).toBe(4);
    expect(getBuzzerRemainingSeconds(extendedDeadline, 10, Date.parse(resumedAt))).toBe(4);
    const modal = renderToStaticMarkup(
      <AnswerModal isOpen buzzDeadline={deadline} pausedAt={pausedAt} onSubmitAnswer={vi.fn()} />
    );
    expect(modal).toContain("inert");
    expect(modal).toContain("4.0");
  });
});
