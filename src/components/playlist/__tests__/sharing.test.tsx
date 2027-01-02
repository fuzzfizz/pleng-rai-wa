import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlaylistCard } from "../playlist-card";
import { PlaylistEditor } from "../playlist-editor";
import SharedPlaylistPage from "@/app/share/[token]/page";
import { PlaylistService } from "@/lib/services/playlist-service";
import type { Song } from "@/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/components/common/nav-header", () => ({ NavHeader: () => null }));
vi.mock("@/lib/services/playlist-service", () => ({
  PlaylistService: { getSharedPlaylist: vi.fn() },
}));

const playlist = {
  id: "mix", userId: "owner", title: "Test mix", isPublic: false, shareEnabled: true,
  songCount: 5, createdAt: "2027-01-02", updatedAt: "2027-01-02",
};

describe("Playlist sharing", () => {
  it("defaults to private and preserves existing visibility", () => {
    const editor = (initialPlaylist?: typeof playlist) => renderToStaticMarkup(
      <PlaylistEditor userId="owner" initialPlaylist={initialPlaylist} />
    );
    expect(editor()).toMatch(/checked="" value="private"/);
    expect(editor(playlist)).toMatch(/checked="" value="link"/);
    expect(editor({ ...playlist, isPublic: true, shareEnabled: false })).toMatch(/checked="" value="public"/);
  });

  it("shows link management only to the owner", () => {
    const card = (user: string) => renderToStaticMarkup(
      <PlaylistCard playlist={playlist} currentUserId={user} onDisableShare={vi.fn()} />
    );
    expect(card("owner")).toContain("คัดลอกลิงก์");
    expect(card("friend")).not.toContain("คัดลอกลิงก์");
  });

  it("renders shared songs with a room link and hides revoked content", async () => {
    const token = "a".repeat(64);
    const params = Promise.resolve({ token });
    const songs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: `Song ${i}`, artist: "Artist" })) as Song[];
    vi.mocked(PlaylistService.getSharedPlaylist).mockResolvedValueOnce({ playlist, songs }).mockResolvedValueOnce(null);
    const html = renderToStaticMarkup(await SharedPlaylistPage({ params }));
    expect(html).toContain("Song 4");
    expect(html).toContain(`/?create=true&amp;playlistId=mix#shareToken=${token}`);
    const revoked = renderToStaticMarkup(await SharedPlaylistPage({ params }));
    expect(revoked).not.toContain("Song 4");
    expect(revoked).not.toContain(token);
  });
});
