import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { RoomService } from "@/lib/services/room-service";
import { RoomStateStore } from "@/lib/room-state-store";
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast";
import { createInitialRoomRealtimeState, reduceRoomRealtimeEvent } from "@/hooks/use-room-realtime";
import { POST } from "../[code]/pause/route";
import { POST as skip } from "../[code]/skip/route";

vi.mock("@/lib/services/redis-service", () => ({
  RedisService: { saveRoundState: vi.fn().mockResolvedValue(true) },
}));

const code = "ABC123";
const context = { params: Promise.resolve({ code }) };
const startedAt = "2026-12-30T10:00:00.000Z";
function request(paused: boolean, pauseRevision: number, token = "host-token") {
  return new NextRequest("http://localhost/api/room/ABC123/pause", {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
    body: JSON.stringify({ paused, pauseRevision, startedAt, sessionToken: token }),
  });
}

describe("host pause and resume", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    RoomStateStore.clearAll();
  });

  function setup() {
    const room = {
      status: "buzzed",
      host_player_id: "host",
      settings: {
        players: [{ id: "host", sessionToken: "host-token", isHost: true }],
        round_state: {
          currentRound: 2, startedAt, roundStatus: "buzzed", buzzedPlayerId: "p1",
          buzzDeadline: "2026-12-30T10:00:12.000Z",
          playerSliceSteps: { p1: 3 }, playerHints: { p1: { year: "2022" } },
          scores: { p1: 80 }, currentSong: { id: "song", title: "hidden", artist: "hidden", audioUrl: "/a" },
        } as Record<string, unknown>,
      },
    };
    vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue(room);
    vi.spyOn(RoomService, "savePauseClock").mockImplementation(async (_, __, round) => {
      room.settings.round_state = round;
      return true;
    });
    vi.spyOn(RealtimeBroadcastService, "broadcast").mockResolvedValue(true);
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(startedAt) + 5000);
    return room;
  }

  it("blocks non-hosts, stale tabs and game actions during a pause", async () => {
    setup();
    expect((await POST(request(true, 0, "guest"), context)).status).toBe(403);
    expect((await POST(request(true, 0), context)).status).toBe(200);
    expect((await POST(request(false, 0), context)).status).toBe(409);
    expect((await skip(request(true, 1), context)).status).toBe(409);
    expect(RoomService.savePauseClock).toHaveBeenCalledTimes(1);
  });

  it("restores a paused round and extends the buzzer once without exposing the answer", async () => {
    const room = setup();
    const paused = await (await POST(request(true, 0), context)).json();
    expect(paused.clock.currentSong).toBeUndefined();
    const state = createInitialRoomRealtimeState(code);
    const hydrated = reduceRoomRealtimeEvent(state, {
      type: "init_room", room: { status: room.status, roundState: room.settings.round_state },
    });
    expect(hydrated.pausedAt).toBeTruthy();
    expect(hydrated.scores).toEqual({ p1: 80 });
    expect(hydrated.activeQuestion?.playerSliceSteps?.p1).toBe(3);
    expect(hydrated.playerHints?.p1).toEqual({ year: "2022" });
    expect(hydrated.buzzedPlayer?.id).toBe("p1");
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(startedAt) + 65000);
    const resumed = await (await POST(request(false, 1), context)).json();
    expect(resumed.clock.buzzDeadline).toBe("2026-12-30T10:01:12.000Z");
    expect(resumed.clock.totalPausedMs).toBe(60000);
    const active = reduceRoomRealtimeEvent(hydrated, {
      type: "broadcast", event: "round_pause", payload: resumed.clock,
    });
    expect(active.pausedAt).toBeNull();
    expect(active.buzzDeadline).toBe(resumed.clock.buzzDeadline);
    expect(reduceRoomRealtimeEvent(active, {
      type: "broadcast", event: "round_pause", payload: paused.clock,
    })).toBe(active);
    const restored = await RoomStateStore.ensureRoundState(code, room);
    expect(restored?.totalPausedMs).toBe(60000);
    expect(restored?.buzzDeadline).toBe(resumed.clock.buzzDeadline);
  });

  it("does not publish a rejected clock update", async () => {
    setup();
    vi.mocked(RoomService.savePauseClock).mockResolvedValue(false);
    expect((await POST(request(true, 0), context)).status).toBe(409);
    expect(RealtimeBroadcastService.broadcast).not.toHaveBeenCalled();
  });
});
