import { NextResponse } from "next/server";
import type { RoomRoundState } from "@/lib/room-state-store";

export function pausedResponse() {
  return NextResponse.json({ success: false, error: "เกมกำลังพักอยู่" }, { status: 409 });
}

export function changePauseClock(round: RoomRoundState, paused: boolean, now: number) {
  const elapsed = round.pausedAt ? Math.max(0, now - Date.parse(round.pausedAt)) : 0;
  return {
    currentRound: round.currentRound,
    startedAt: round.startedAt,
    pausedAt: paused ? new Date(now).toISOString() : null,
    totalPausedMs: (round.totalPausedMs ?? 0) + elapsed,
    pauseRevision: (round.pauseRevision ?? 0) + 1,
    buzzDeadline: round.buzzDeadline
      ? new Date(Date.parse(round.buzzDeadline) + elapsed).toISOString()
      : null,
  };
}
