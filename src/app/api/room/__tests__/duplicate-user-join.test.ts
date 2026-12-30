import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { POST as createHandler } from "../create/route";
import { POST as joinHandler } from "../join/route";
import { RoomService, findDuplicateUserInRoom } from "@/lib/services/room-service";
import { setAuthUserResolverForTests } from "@/lib/auth-server";
import { shouldAutoJoinRoom } from "@/app/room/[code]/room-screen";

describe("Duplicate User Account Join Prevention", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setAuthUserResolverForTests(undefined);
  });

  afterEach(() => {
    setAuthUserResolverForTests(undefined);
    vi.restoreAllMocks();
  });

  it("stores userId on host player when creating a room as an authenticated user", async () => {
    const authUserId = "user-host-123";
    setAuthUserResolverForTests(() => authUserId);

    let insertedRow: any = null;
    const singleMock = vi.fn().mockImplementation(async () => ({
      data: {
        id: "room-db-1",
        ...insertedRow,
      },
      error: null,
    }));
    const selectMock = vi.fn(() => ({ single: singleMock }));
    const insertMock = vi.fn((row: any) => {
      insertedRow = row;
      return { select: selectMock };
    });
    const fromMock = vi.fn(() => ({ insert: insertMock }));

    vi.spyOn(RoomService, "getClient").mockReturnValue({ from: fromMock } as any);
    vi.spyOn(RoomService, "cleanupStaleRooms").mockResolvedValue(0 as any);

    const req = new NextRequest("http://localhost:3000/api/room/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer fake-token",
      },
      body: JSON.stringify({
        hostDisplayName: "ดีเจเอ",
        hostAvatar: "🎧",
      }),
    });

    const res = await createHandler(req);
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(insertedRow).toBeTruthy();
    expect(insertedRow.settings.players).toHaveLength(1);
    expect(insertedRow.settings.players[0]).toMatchObject({
      id: data.playerId,
      sessionToken: data.sessionToken,
      displayName: "ดีเจเอ",
      isHost: true,
      userId: authUserId,
    });
  });

  it("returns 409 with isDuplicateUser: true when same userId joins from a second device", async () => {
    const userId = "user-abc-1";
    setAuthUserResolverForTests(() => userId);

    vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue({
      id: "room-uuid-1",
      room_code: "DUP123",
      host_player_id: "host-player-id",
      status: "lobby",
      settings: {
        maxPlayers: 8,
        playerCount: 2,
        players: [
          {
            id: "host-player-id",
            displayName: "Host",
            avatarUrl: "👑",
            isHost: true,
            sessionToken: "host-player-id",
            userId: "other-host-user",
          },
          {
            id: "player-device-1",
            displayName: "ผู้เล่นเครื่องแรก",
            avatarUrl: "🦊",
            isHost: false,
            sessionToken: "session-device-1",
            userId,
          },
        ],
      },
    });
    const updateSpy = vi.spyOn(RoomService, "updateRoomSettings").mockResolvedValue({});

    const req = new NextRequest("http://localhost:3000/api/room/join", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer second-device-token",
      },
      body: JSON.stringify({
        roomCode: "DUP123",
        displayName: "ผู้เล่นเครื่องสอง",
        avatar: "🐼",
      }),
    });

    const res = await joinHandler(req);
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data.success).toBe(false);
    expect(data.isDuplicateUser).toBe(true);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("allows reconnecting from the same device when existingPlayerId or existingSessionToken matches", async () => {
    const userId = "user-abc-1";
    setAuthUserResolverForTests(() => userId);

    vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue({
      id: "room-uuid-1",
      room_code: "DUP123",
      host_player_id: "host-player-id",
      status: "lobby",
      settings: {
        maxPlayers: 8,
        playerCount: 2,
        players: [
          {
            id: "host-player-id",
            displayName: "Host",
            avatarUrl: "👑",
            isHost: true,
            sessionToken: "host-player-id",
            userId: "other-host-user",
          },
          {
            id: "player-device-1",
            displayName: "ผู้เล่นเครื่องแรก",
            avatarUrl: "🦊",
            isHost: false,
            sessionToken: "session-device-1",
            userId,
          },
        ],
      },
    });
    vi.spyOn(RoomService, "updateRoomSettings").mockResolvedValue({});

    const req = new NextRequest("http://localhost:3000/api/room/join", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer same-device-token",
      },
      body: JSON.stringify({
        roomCode: "DUP123",
        displayName: "ผู้เล่นเครื่องแรก",
        avatar: "🦊",
        existingPlayerId: "player-device-1",
        existingSessionToken: "session-device-1",
      }),
    });

    const res = await joinHandler(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.playerId).toBe("player-device-1");
    expect(data.sessionToken).toBe("session-device-1");
  });

  it("allows joining with a different userId and records userId on the joining player", async () => {
    setAuthUserResolverForTests(() => "user-new-999");

    vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue({
      id: "room-uuid-1",
      room_code: "DUP123",
      host_player_id: "host-player-id",
      status: "lobby",
      settings: {
        maxPlayers: 8,
        playerCount: 1,
        players: [
          {
            id: "host-player-id",
            displayName: "Host",
            avatarUrl: "👑",
            isHost: true,
            sessionToken: "host-player-id",
            userId: "user-host-111",
          },
        ],
      },
    });
    const updateSpy = vi.spyOn(RoomService, "updateRoomSettings").mockResolvedValue({});

    const req = new NextRequest("http://localhost:3000/api/room/join", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer other-user-token",
      },
      body: JSON.stringify({
        roomCode: "DUP123",
        displayName: "ผู้เล่นคนใหม่",
        avatar: "🐯",
      }),
    });

    const res = await joinHandler(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(
      "DUP123",
      expect.objectContaining({
        players: expect.arrayContaining([
          expect.objectContaining({
            displayName: "ผู้เล่นคนใหม่",
            userId: "user-new-999",
            sessionToken: data.sessionToken,
          }),
        ]),
      })
    );
  });

  it("ignores TV spectator entries in findDuplicateUserInRoom", () => {
    const players = [
      {
        id: "tv-1",
        displayName: "ทีวีจอปาร์ตี้ (TV)",
        avatarUrl: "📺",
        userId: "user-tv-1",
        sessionToken: "tv-token",
      },
    ];

    expect(findDuplicateUserInRoom(players, "user-tv-1")).toBeNull();
  });

  it("shouldAutoJoinRoom returns false when viewMode is 'tv'", () => {
    const baseParams = {
      isHydrated: true,
      isAuthLoading: false,
      isCodeValid: true,
      hasStoredSession: false,
      hasRealtimePlayer: false,
      isAuthenticated: true,
      hasDisplayName: true,
    };

    expect(shouldAutoJoinRoom({ ...baseParams, viewMode: "tv" })).toBe(false);
    expect(shouldAutoJoinRoom({ ...baseParams, viewMode: "player" })).toBe(true);
    expect(shouldAutoJoinRoom(baseParams)).toBe(true);
  });
});
