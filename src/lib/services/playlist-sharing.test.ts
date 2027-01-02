import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaylistService } from "./playlist-service";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("./song-service", () => ({ mapSongFromRow: vi.fn() }));

const token = "a".repeat(64);
afterEach(() => PlaylistService.resetClient());

describe("playlist link access", () => {
  it("rejects a bare playlist ID and returns null for revoked links", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    PlaylistService.setClient({ rpc });
    expect(await PlaylistService.getSharedPlaylist("playlist-id")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(await PlaylistService.resolveShareLink(token)).toBeNull();
    expect(await PlaylistService.getSharedPlaylist(token)).toBeNull();
    expect(rpc).toHaveBeenCalledWith("resolve_playlist_link", { p_token: token });
    expect(rpc).toHaveBeenCalledWith("read_shared_playlist", { p_token: token });
  });

  it("reads the song list in RPC order and omits owner fields", async () => {
    const songs = [{ id: "b", title: "B", artist: "Y" }, { id: "a", title: "A", artist: "Z" }];
    const rpc = vi.fn().mockResolvedValue({
      data: { playlist: { id: "p", title: "Shared", user_id: "owner" }, songs },
      error: null,
    });
    PlaylistService.setClient({ rpc });
    expect(await PlaylistService.getSharedPlaylist(token)).toEqual({
      playlist: { id: "p", title: "Shared", songCount: 2 }, songs,
    });
  });

  it("never rotates on copy and rejects rotation when owner permission is absent", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: token }).mockResolvedValueOnce({ data: null });
    PlaylistService.setClient({ rpc });
    expect(await PlaylistService.getShareToken("p")).toBe(token);
    expect(rpc).toHaveBeenCalledWith("get_playlist_link", { p_id: "p" });
    await expect(PlaylistService.rotateShareLink("p")).rejects.toThrow();
    expect(rpc).toHaveBeenCalledWith("get_playlist_link", { p_id: "p", p_rotate: true });
  });
});
