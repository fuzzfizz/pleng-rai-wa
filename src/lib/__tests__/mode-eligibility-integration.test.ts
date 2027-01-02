import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import {
  getRandomSongs,
  getSongFilterOptions,
  setDbClient,
  resetDbClient,
  SongService,
} from "@/lib/services/song-service";
import { GET as publicSongsHandler } from "@/app/api/songs/route";
import { GET as filtersHandler } from "@/app/api/songs/filters/route";
import { POST as nextRoundHandler } from "@/app/api/room/[code]/next-round/route";
import { RoomService } from "@/lib/services/room-service";
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast";
import type { Song } from "@/types";

describe("Mode-Aware Song Eligibility Integration", () => {
  beforeEach(() => {
    resetDbClient();
  });

  afterEach(() => {
    resetDbClient();
    vi.restoreAllMocks();
  });

  describe("SongService.getRandomSongs with modeConfig", () => {
    it("filters out songs missing lyricsIntro when mode is ai-lyrics intro and does not fallback to general pool", async () => {
      const mockPlaylistRows = [
        {
          order_num: 1,
          songs: {
            id: "s-chorus-only",
            title: "Chorus Only",
            artist: "Artist A",
            aliases: [],
            audio_url: "https://example.com/a.mp3",
            hook_start_sec: 50,
            lyrics_intro: null,
            lyrics_chorus: "มีแต่ฮุก",
            lyrics_full: null,
            metadata: {},
            created_at: "2026-01-01T00:00:00Z",
          },
        },
      ];

      const mockClient = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({ data: mockPlaylistRows, error: null }),
          }),
        }),
      };

      setDbClient(mockClient);

      const songs = await getRandomSongs(1, {
        playlistId: "pl-1",
        modeConfig: { gameMode: "ai-lyrics", lyricsType: "intro" },
      });

      expect(songs).toEqual([]);
    });

    it("filters standard query by modeConfig and does not fall back to general pool when filtered pool has 0 eligible songs", async () => {
      const mockSongRows = [
        {
          id: "s-no-hook",
          title: "No Hook",
          artist: "Artist B",
          aliases: [],
          genre_id: "g-rock",
          audio_url: "https://example.com/b.mp3",
          hook_start_sec: 0,
          lyrics_intro: "intro",
          lyrics_chorus: "chorus",
          lyrics_full: "full",
          metadata: {},
          created_at: "2026-01-01T00:00:00Z",
        },
      ];

      const eqChain = {
        then: (resolve: any) => resolve({ data: mockSongRows, error: null }),
      };

      const mockClient = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({ eq: () => eqChain }),
          }),
        }),
      };

      setDbClient(mockClient);

      const songs = await getRandomSongs(1, {
        genreId: "g-rock",
        modeConfig: { gameMode: "audio-slice", sliceRandomRegion: "hook" },
      });

      expect(songs).toEqual([]);
      // Ensure it did not trigger a second fallback query
      expect(mockClient.from).toHaveBeenCalledTimes(1);
    });
  });

  describe("SongService.getSongFilterOptions with modeConfig", () => {
    it("excludes genres/eras/artists that have 0 eligible songs in the requested mode", async () => {
      const mockGenres = [
        { id: "g-rock", name_th: "ร็อค", name_en: "Rock", slug: "rock", icon: "🎸" },
        { id: "g-pop", name_th: "ป็อป", name_en: "Pop", slug: "pop", icon: "🎤" },
      ];

      const mockSongs = [
        {
          artist: "Rock Artist",
          genre_id: "g-rock",
          era: "2000s",
          release_year: 2005,
          album: "Rock Album",
          audio_url: "https://example.com/1.mp3",
          hook_start_sec: 45,
          lyrics_intro: null,
          lyrics_chorus: "chorus",
          lyrics_full: null,
        },
        {
          artist: "Pop Artist",
          genre_id: "g-pop",
          era: "2020s",
          release_year: 2022,
          album: "Pop Album",
          audio_url: "https://example.com/2.mp3",
          hook_start_sec: 30,
          lyrics_intro: "intro",
          lyrics_chorus: "chorus",
          lyrics_full: "เพลงภาษาไทย",
        },
      ];

      const mockClient = {
        from: (table: string) => {
          if (table === "genres") {
            return {
              select: () => ({
                order: () => Promise.resolve({ data: mockGenres, error: null }),
              }),
            };
          }
          if (table === "songs") {
            return {
              select: (_cols: string, opts?: any) => {
                if (opts?.head) {
                  return { eq: () => Promise.resolve({ count: mockSongs.length, data: null, error: null }) };
                }
                return {
                  eq: vi.fn().mockReturnThis(),
                  order: () => Promise.resolve({ data: mockSongs, error: null }),
                };
              },
            };
          }
          return {};
        },
      };

      setDbClient(mockClient);

      const options = await getSongFilterOptions({ gameMode: "translated-lyrics" });

      expect(options.totalSongs).toBe(1);
      expect(options.genres.map((g) => g.id)).toEqual(["g-pop"]);
      expect(options.eras.map((e) => e.id)).toEqual(["2020s"]);
      expect(options.artists).toEqual(["Pop Artist"]);
      expect(options.albums?.map((a) => a.name)).toEqual(["Pop Album"]);
    });
  });

  describe("Public API routes", () => {
    it("serves only a ready solo round without internal metadata", async () => {
      const { GET } = await import("@/app/api/songs/solo/route");
      const row = { id: "s1", title: "title", artist: "artist", metadata: { playReady: false, internal: true } };
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: row, error: null }),
      };
      setDbClient({ from: () => query });
      const req = new NextRequest("http://localhost/api/songs/solo?id=s1");
      expect((await GET(req)).status).toBe(404);
      row.metadata.playReady = true;
      const result = await GET(req);
      expect(result.status).toBe(200);
      const body = await result.json();
      expect(body.song.title).toBe("title");
      expect(body.song.metadata).toBeUndefined();
    });

    it("GET /api/songs includes capabilities without leaking lyrics or hookStartSec", async () => {
      const mockRows = [
        {
          id: "s1",
          title: "Song 1",
          artist: "Artist 1",
          album: null,
          aliases: [],
          release_year: 2020,
          genre_id: null,
          era: "2020s",
          audio_url: "https://example.com/1.mp3",
          hook_start_sec: 45,
          hook_end_sec: 75,
          duration_sec: 200,
          lyrics_intro: "secret intro",
          lyrics_chorus: "secret chorus",
          lyrics_full: null,
          metadata: {},
          created_at: "2026-01-01T00:00:00Z",
          genres: null,
        },
      ];

      const mockClient = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnThis(),
              limit: vi.fn().mockResolvedValue({ data: mockRows, error: null }),
            }),
          }),
        }),
      };
      setDbClient(mockClient);

      const req = new NextRequest("http://localhost:3000/api/songs");
      const res = await publicSongsHandler(req);
      const body = await res.json();

      expect(body.success).toBe(true);
      expect(body.songs[0].capabilities).toEqual({
        hasAudio: true,
        hasHook: true,
        hasLyricsIntro: true,
        hasLyricsChorus: true,
        hasLyricsFull: false,
        hasEnglishLyrics: false,
      });
      expect(body.songs[0].lyricsIntro).toBeUndefined();
      expect(body.songs[0].lyricsChorus).toBeUndefined();
      expect(body.songs[0].hookStartSec).toBeUndefined();
    });

    it("GET /api/songs/filters passes modeConfig from query params", async () => {
      const spy = vi.spyOn(SongService, "getSongFilterOptions").mockResolvedValue({
        genres: [],
        eras: [],
        artists: [],
        albums: [],
        totalSongs: 0,
      });

      const req = new NextRequest(
        "http://localhost:3000/api/songs/filters?gameMode=ai-lyrics&lyricsType=intro"
      );
      const res = await filtersHandler(req);
      const body = await res.json();

      expect(body.success).toBe(true);
      expect(spy).toHaveBeenCalledWith({
        gameMode: "ai-lyrics",
        lyricsType: "intro",
        sliceRandomRegion: undefined,
        buzzerPlayRegion: undefined,
      });
    });
  });

  describe("next-round strict mode notification", () => {
    it("ends round 0 with clear Thai message when selected playlist has no eligible songs for the mode", async () => {
      vi.spyOn(RoomService, "getClient").mockReturnValue({
        rpc: async () => ({ data: true, error: null }),
      } as any);
      const roomCode = "NOELIG";
      const hostToken = "host-token-abc";

      vi.spyOn(RoomService, "getRoomByCode").mockResolvedValue({
        id: "room-noelig",
        code: roomCode,
        host_player_id: hostToken,
        hostPlayerId: hostToken,
        status: "lobby",
        current_round: 0,
        played_song_ids: [],
        settings: {
          gameMode: "ai-lyrics",
          lyricsType: "intro",
          playlistId: "pl-missing-intro",
          totalRounds: 5,
        },
      } as any);

      vi.spyOn(SongService, "getRandomSongs").mockResolvedValue([]);
      vi.spyOn(RoomService, "updateRoomStatus").mockResolvedValue({} as any);
      vi.spyOn(RealtimeBroadcastService, "broadcast").mockResolvedValue(undefined as any);

      const req = new NextRequest(`http://localhost:3000/api/room/${roomCode}/next-round`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionToken: hostToken }),
      });

      const res = await nextRoundHandler(req, {
        params: Promise.resolve({ code: roomCode }),
      });
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.gameOver).toBe(true);
      expect(data.reason).toBe("no_more_songs");
      expect(data.message).toBe(
        "ไม่พบเพลงที่มีข้อมูลพร้อมเล่นสำหรับโหมดนี้ในหมวดหมู่/เพลย์ลิสต์ที่เลือก"
      );
    });
  });
});
