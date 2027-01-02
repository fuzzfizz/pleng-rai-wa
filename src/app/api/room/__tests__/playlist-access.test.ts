import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as create } from "../create/route";
import { POST as settings } from "../[code]/settings/route";
import { POST as nextRound } from "../[code]/next-round/route";
import { RoomService } from "@/lib/services/room-service";
import { PlaylistService } from "@/lib/services/playlist-service";
import { resolveVerifiedUserId } from "@/lib/auth-server";

vi.mock("@/lib/auth-server", () => ({ resolveVerifiedUserId: vi.fn() }));
vi.mock("@/lib/services/playlist-service", () => ({ PlaylistService: { resolveShareLink: vi.fn() } }));

const rpc = vi.fn();
const playlist = { playlistId: "private-list" };
const context = { params: Promise.resolve({ code: "ABC123" }) };
const room = { host_player_id: "host", settings: playlist };
const request = (body: object) => new NextRequest("http://localhost/api/room/create", {
  method: "POST",
  body: JSON.stringify({ hostDisplayName: "Friend", sessionToken: "host", ...body }),
});

describe("playlist access in rooms", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(resolveVerifiedUserId).mockResolvedValue(null);
    vi.mocked(PlaylistService.resolveShareLink).mockResolvedValue("private-list");
    rpc.mockReset().mockResolvedValue({ data: false, error: null });
    const maybeSingle = async () => ({ data: { is_public: false, user_id: "owner" }, error: null });
    const eq = () => ({ maybeSingle });
    const select = () => ({ eq });
    vi.spyOn(RoomService, "getClient").mockReturnValue({ rpc, from: () => ({ select }) } as any);
    vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue(room);
    vi.spyOn(RoomService, "isCallerHost").mockReturnValue(true);
    vi.spyOn(RoomService, "createRoom").mockResolvedValue({
      roomCode: "ABC123", playerId: "host", sessionToken: "host", room,
    } as any);
  });

  it("denies bare private IDs and mismatched links before inserting rooms", async () => {
    expect((await create(request({ settings: playlist }))).status).toBe(403);
    const songFilter = { type: "playlist", playlistId: "other-list" };
    expect((await create(request({ settings: { songFilter }, shareToken: "link" }))).status).toBe(403);
    expect(RoomService.createRoom).not.toHaveBeenCalled();
  });

  it("grants anonymous link access without broadcasting the token", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    const response = await create(request({ settings: playlist, shareToken: "secret-link" }));
    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith("grant_room_playlist", {
      p_room_code: "ABC123", p_playlist_id: "private-list", p_user_id: null, p_token: "secret-link",
    });
    expect(JSON.stringify(vi.mocked(RoomService.createRoom).mock.calls)).not.toContain("secret-link");
  });

  it("blocks switching the playlist through settings without a grant", async () => {
    const response = await settings(request({ settings: { playlistId: "other-list" } }), context);
    expect(response.status).toBe(403);
    expect(rpc).toHaveBeenCalledWith("grant_room_playlist", expect.objectContaining({
      p_playlist_id: "other-list", p_user_id: null,
    }));
  });

  it("checks revoked access before each new round even for a host", async () => {
    const response = await nextRound(request({}), context);
    expect(response.status).toBe(403);
    expect(rpc).toHaveBeenCalledWith("authorize_room_playlist", {
      p_room_code: "ABC123", p_playlist_id: "private-list",
    });
  });
});
