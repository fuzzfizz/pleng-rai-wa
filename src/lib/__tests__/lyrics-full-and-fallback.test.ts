import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  mapSongFromRow,
  mapSongToRow,
  updateSong,
  getRandomSongs,
  songHasLyrics,
  setDbClient,
  resetDbClient,
} from "@/lib/services/song-service";
import {
  toSongDomain,
  normalizeSongForClient,
  sanitizeRoundState,
} from "@/lib/room-state-store";
import { sanitizeRoomState } from "@/app/api/room/[code]/state/sanitize-room-state";
import type { SongRow } from "@/types/database";
import type { Song, RoomSettings } from "@/types";

describe("Task 2: Lyrics Full & Next-Round Fallback Logic", () => {
  beforeEach(() => {
    resetDbClient();
  });

  afterEach(() => {
    resetDbClient();
    vi.restoreAllMocks();
  });

  describe("SongService lyricsFull mapping", () => {
    it("maps lyrics_full column from database row into lyricsFull domain property", () => {
      const mockRow: SongRow = {
        id: "song-1",
        title: "วัดใจ",
        artist: "Silly Fools",
        album: null,
        aliases: ["wat jai"],
        release_year: 2004,
        genre_id: null,
        era: "2000s",
        audio_url: "https://example.com/audio.mp3",
        hook_start_sec: 68,
        hook_end_sec: 94,
        duration_sec: 260,
        lyrics_intro: "แม้ทั้งชีวิตพังทลาย",
        lyrics_chorus: "มีแค่ใจดวงเดียวดวงนี้",
        lyrics_full: "แม้ทั้งชีวิตพังทลาย แต่ว่าใจดวงนี้ไม่เคยสลาย มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด",
        metadata: {},
        created_at: "2026-10-17T00:00:00Z",
      };

      const mapped = mapSongFromRow(mockRow);
      expect(mapped.lyricsFull).toBe(
        "แม้ทั้งชีวิตพังทลาย แต่ว่าใจดวงนี้ไม่เคยสลาย มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด"
      );
    });

    it("falls back to metadata.lyricsFull if row.lyrics_full is null", () => {
      const mockRow: SongRow = {
        id: "song-2",
        title: "ซ่อนกลิ่น",
        artist: "Palmy",
        album: null,
        aliases: [],
        release_year: 2018,
        genre_id: null,
        era: "2010s",
        audio_url: "https://example.com/audio.mp3",
        hook_start_sec: 65,
        hook_end_sec: 90,
        duration_sec: 250,
        lyrics_intro: "ลืมตาตื่นมา",
        lyrics_chorus: "คงไว้ได้แค่กลิ่น",
        lyrics_full: null,
        metadata: {
          lyricsFull: "ลืมตาตื่นมาพร้อมหยาดน้ำตา คงไว้ได้แค่กลิ่นที่ไม่เคยเลือนลา",
        },
        created_at: "2026-10-17T00:00:00Z",
      };

      const mapped = mapSongFromRow(mockRow);
      expect(mapped.lyricsFull).toBe(
        "ลืมตาตื่นมาพร้อมหยาดน้ำตา คงไว้ได้แค่กลิ่นที่ไม่เคยเลือนลา"
      );
    });

    it("maps lyricsFull to lyrics_full in mapSongToRow", () => {
      const songData: Partial<Song> & { lyricsFull?: string } = {
        title: "ขอบคุณที่รักกัน",
        artist: "Potato",
        audioUrl: "https://example.com/potato.mp3",
        lyricsFull: "เคยเกือบหมดหวัง และเคยเกือบถอดใจ ขอบคุณที่รักกัน",
      };

      const row = mapSongToRow(songData);
      expect(row.lyrics_full).toBe("เคยเกือบหมดหวัง และเคยเกือบถอดใจ ขอบคุณที่รักกัน");
    });

    it("supports snake_case lyrics_full in mapSongToRow", () => {
      const songData = {
        title: "ขอบคุณที่รักกัน",
        artist: "Potato",
        audio_url: "https://example.com/potato.mp3",
        lyrics_full: "เคยเกือบหมดหวัง ขอบคุณที่รักกัน",
      };

      const row = mapSongToRow(songData);
      expect(row.lyrics_full).toBe("เคยเกือบหมดหวัง ขอบคุณที่รักกัน");
    });

    it("updates lyrics_full in updateSong", async () => {
      let updatedPayload: any = null;
      const mockClient = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: "song-1", metadata: { playReady: true } }, error: null }),
          update: vi.fn((data: any) => {
            updatedPayload = data;
            return {
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: "song-1",
                      title: "วัดใจ",
                      artist: "Silly Fools",
                      aliases: [],
                      release_year: 2004,
                      genre_id: null,
                      era: "2000s",
                      audio_url: "https://example.com/audio.mp3",
                      hook_start_sec: 68,
                      hook_end_sec: 94,
                      duration_sec: 260,
                      lyrics_intro: null,
                      lyrics_chorus: null,
                      lyrics_full: data.lyrics_full,
                      metadata: {},
                      created_at: "2026-10-17T00:00:00Z",
                      genres: null,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }),
        }),
      };

      setDbClient(mockClient);

      await updateSong("song-1", {
        lyricsFull: "เนื้อเพลงเต็มฉบับสมบูรณ์",
      });

      expect(updatedPayload).toBeDefined();
      expect(updatedPayload.lyrics_full).toBe("เนื้อเพลงเต็มฉบับสมบูรณ์");
    });
  });

  describe("RoomStateStore & Anti-Cheat Sanitization", () => {
    it("maps lyricsFull and lyrics_full in toSongDomain", () => {
      const rawWithCamel = {
        id: "song-a",
        title: "เพลง A",
        artist: "ศิลปิน A",
        audioUrl: "https://example.com/a.mp3",
        lyricsFull: "เนื้อเพลงเต็ม A",
      };
      const domain1 = toSongDomain(rawWithCamel);
      expect(domain1.lyricsFull).toBe("เนื้อเพลงเต็ม A");

      const rawWithSnake = {
        id: "song-b",
        title: "เพลง B",
        artist: "ศิลปิน B",
        audio_url: "https://example.com/b.mp3",
        lyrics_full: "เนื้อเพลงเต็ม B",
      };
      const domain2 = toSongDomain(rawWithSnake);
      expect(domain2.lyricsFull).toBe("เนื้อเพลงเต็ม B");
    });

    it("normalizeSongForClient deletes lyricsFull and lyrics_full", () => {
      const song: any = {
        id: "song-1",
        title: "วัดใจ",
        artist: "Silly Fools",
        lyricsFull: "มีแค่ใจดวงเดียวดวงนี้...",
        lyrics_full: "มีแค่ใจดวงเดียวดวงนี้...",
      };

      normalizeSongForClient(song);
      expect(song.lyricsFull).toBeUndefined();
      expect(song.lyrics_full).toBeUndefined();
    });

    it("sanitizeRoundState strips lyricsFull when round status is revealing", () => {
      const state: any = {
        roomCode: "TEST01",
        roundStatus: "revealing",
        currentSong: {
          id: "song-1",
          title: "วัดใจ",
          artist: "Silly Fools",
          lyricsChorus: "มีแค่ใจดวงเดียว",
          lyricsFull: "เนื้อเพลงเต็มทั้งหมด...",
          lyrics_full: "เนื้อเพลงเต็มทั้งหมด...",
        },
      };

      const sanitized = sanitizeRoundState(state);
      expect(sanitized.currentSong).toBeDefined();
      expect(sanitized.currentSong.title).toBe("วัดใจ");
      expect(sanitized.currentSong.lyricsFull).toBeUndefined();
      expect(sanitized.currentSong.lyrics_full).toBeUndefined();
    });

    it("sanitizeRoomState strips lyricsFull and lyrics_full during active rounds", () => {
      const room: any = {
        code: "TEST01",
        status: "question_active",
        current_song_id: "song-1",
        song: {
          id: "song-1",
          title: "วัดใจ",
          artist: "Silly Fools",
          lyricsChorus: "มีแค่ใจดวงเดียว",
          lyricsFull: "เนื้อเพลงเต็มทั้งหมด...",
          lyrics_full: "เนื้อเพลงเต็มทั้งหมด...",
        },
      };

      const sanitized = sanitizeRoomState(room);
      expect(sanitized.current_song_id).toBeNull();
      expect(sanitized.song.title).toBeUndefined();
      expect(sanitized.song.artist).toBeUndefined();
      expect(sanitized.song.lyricsChorus).toBeUndefined();
      expect(sanitized.song.lyricsFull).toBeUndefined();
      expect(sanitized.song.lyrics_full).toBeUndefined();
    });
  });

  describe("Next-Round Fallback Logic for ai-lyrics and translated-lyrics", () => {
    function prepareRawLyrics(song: Song, settings: RoomSettings): string {
      let rawThai = "";
      if (settings.gameMode === "translated-lyrics") {
        rawThai = song.lyricsFull || song.lyricsChorus || song.lyricsIntro || "";
      } else if (settings.lyricsType === "full") {
        rawThai = song.lyricsFull || song.lyricsChorus || song.lyricsIntro || "";
      } else if (settings.lyricsType === "intro") {
        rawThai = song.lyricsIntro || song.lyricsChorus || song.lyricsFull || "";
      } else {
        // Default to chorus; if song doesn't have chorus, fallback to lyricsFull!
        rawThai = song.lyricsChorus || song.lyricsFull || song.lyricsIntro || "";
      }
      return rawThai;
    }

    it("always uses lyricsFull for translated-lyrics mode even if lyricsType is set to chorus", () => {
      const song: Song = {
        id: "song-trans-1",
        title: "วัดใจ",
        artist: "Silly Fools",
        aliases: [],
        audioUrl: "https://example.com/audio.mp3",
        lyricsChorus: "มีแค่ใจดวงเดียวดวงนี้",
        lyricsFull: "เนื้อเพลงเต็มทั้งเพลงแบบยาวๆ",
      };

      const settings: RoomSettings = {
        gameMode: "translated-lyrics",
        lyricsType: "chorus",
        answerInputMode: "autocomplete",
        answerResolutionMode: "race",
        maxPlayers: 8,
        totalRounds: 10,
        roundTimeoutSec: 30,
        sliceDurationSec: 2.0,
        targetScore: 0,
      };

      const lyrics = prepareRawLyrics(song, settings);
      expect(lyrics).toBe("เนื้อเพลงเต็มทั้งเพลงแบบยาวๆ");
    });

    it("uses lyricsFull when lyricsType === 'full'", () => {
      const song: Song = {
        id: "song-1",
        title: "วัดใจ",
        artist: "Silly Fools",
        aliases: [],
        audioUrl: "https://example.com/audio.mp3",
        lyricsIntro: "แม้ทั้งชีวิตพังทลาย",
        lyricsChorus: "มีแค่ใจดวงเดียวดวงนี้",
        lyricsFull: "แม้ทั้งชีวิตพังทลาย แต่ว่าใจดวงนี้ไม่เคยสลาย มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด",
      };

      const settings: RoomSettings = {
        gameMode: "ai-lyrics",
        lyricsType: "full",
        answerInputMode: "autocomplete",
        answerResolutionMode: "race",
        maxPlayers: 8,
        totalRounds: 10,
        roundTimeoutSec: 30,
        sliceDurationSec: 2.0,
        targetScore: 0,
      };

      const lyrics = prepareRawLyrics(song, settings);
      expect(lyrics).toBe(
        "แม้ทั้งชีวิตพังทลาย แต่ว่าใจดวงนี้ไม่เคยสลาย มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด"
      );
    });

    it("falls back to lyricsFull when lyricsType === 'chorus' and song has NO lyricsChorus", () => {
      const songWithoutChorus: Song = {
        id: "song-2",
        title: "เพลงที่ไม่มีท่อนฮุก",
        artist: "ศิลปินอินดี้",
        aliases: [],
        audioUrl: "https://example.com/indie.mp3",
        lyricsIntro: "",
        lyricsChorus: "", // Empty chorus
        lyricsFull: "กาลครั้งหนึ่งนานมาแล้ว มีบทเพลงที่ร้องยาวไปเรื่อยๆ จนจบเพลง",
      };

      const settings: RoomSettings = {
        gameMode: "ai-lyrics",
        lyricsType: "chorus",
        answerInputMode: "autocomplete",
        answerResolutionMode: "race",
        maxPlayers: 8,
        totalRounds: 10,
        roundTimeoutSec: 30,
        sliceDurationSec: 2.0,
        targetScore: 0,
      };

      const lyrics = prepareRawLyrics(songWithoutChorus, settings);
      expect(lyrics).toBe(
        "กาลครั้งหนึ่งนานมาแล้ว มีบทเพลงที่ร้องยาวไปเรื่อยๆ จนจบเพลง"
      );
    });

    it("uses lyricsChorus when lyricsType === 'chorus' and lyricsChorus is present", () => {
      const songWithChorus: Song = {
        id: "song-3",
        title: "วัดใจ",
        artist: "Silly Fools",
        aliases: [],
        audioUrl: "https://example.com/audio.mp3",
        lyricsChorus: "มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด",
        lyricsFull: "เนื้อเพลงเต็มทั้งหมด",
      };

      const settings: RoomSettings = {
        gameMode: "ai-lyrics",
        lyricsType: "chorus",
        answerInputMode: "autocomplete",
        answerResolutionMode: "race",
        maxPlayers: 8,
        totalRounds: 10,
        roundTimeoutSec: 30,
        sliceDurationSec: 2.0,
        targetScore: 0,
      };

      const lyrics = prepareRawLyrics(songWithChorus, settings);
      expect(lyrics).toBe("มีแค่ใจดวงเดียวดวงนี้ จะทุ่มเทให้ถึงที่สุด");
    });

    it("falls back to lyricsChorus or lyricsIntro if lyricsType === 'full' but lyricsFull is missing", () => {
      const songMissingFull: Song = {
        id: "song-4",
        title: "เพลงเก่า",
        artist: "ศิลปินเก่า",
        aliases: [],
        audioUrl: "https://example.com/audio.mp3",
        lyricsIntro: "เปิดเพลงมาแบบนี้",
        lyricsChorus: "ท่อนฮุกกระแทกใจ",
      };

      const settings: RoomSettings = {
        gameMode: "ai-lyrics",
        lyricsType: "full",
        answerInputMode: "autocomplete",
        answerResolutionMode: "race",
        maxPlayers: 8,
        totalRounds: 10,
        roundTimeoutSec: 30,
        sliceDurationSec: 2.0,
        targetScore: 0,
      };

      const lyrics = prepareRawLyrics(songMissingFull, settings);
      expect(lyrics).toBe("ท่อนฮุกกระแทกใจ");
    });
  });

  describe("SongService strict hasLyrics filtering", () => {
    it("songHasLyrics correctly identifies songs with lyrics in any field", () => {
      expect(songHasLyrics({ lyricsChorus: "ฮุก" })).toBe(true);
      expect(songHasLyrics({ lyricsIntro: "อินโทร" })).toBe(true);
      expect(songHasLyrics({ lyricsFull: "เต็ม" })).toBe(true);
      expect(songHasLyrics({ lyrics_chorus: "ฮุกสเนก" })).toBe(true);
      expect(songHasLyrics({ lyrics_intro: "อินโทรสเนก" })).toBe(true);
      expect(songHasLyrics({ lyrics_full: "เต็มสเนก" })).toBe(true);
      expect(songHasLyrics({ lyricsChorus: "   ", lyricsFull: "" })).toBe(false);
      expect(songHasLyrics({})).toBe(false);
    });

    it("getRandomSongs with hasLyrics: true filters out songs without lyrics in standard query", async () => {
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        then: (resolve: any) =>
          resolve({
            data: [
              {
                id: "song-no-lyrics",
                title: "ไม่มีเนื้อเพลง",
                artist: "Band A",
                audio_url: "https://example.com/a.mp3",
                lyrics_intro: null,
                lyrics_chorus: "",
                lyrics_full: null,
                metadata: {},
              },
              {
                id: "song-with-lyrics",
                title: "มีเนื้อเพลง",
                artist: "Band B",
                audio_url: "https://example.com/b.mp3",
                lyrics_intro: null,
                lyrics_chorus: "ท่อนฮุกสดใส",
                lyrics_full: null,
                metadata: {},
              },
            ],
            error: null,
          }),
      };

      const mockDb = {
        from: vi.fn().mockReturnValue(mockQueryBuilder),
      };

      setDbClient(mockDb);

      const songs = await getRandomSongs(5, {
        hasLyrics: true,
        fallbackOnEmpty: false,
      });

      expect(mockDb.from).toHaveBeenCalledWith("songs");
      expect(mockQueryBuilder.or).toHaveBeenCalledWith("lyrics_chorus.neq.'',lyrics_intro.neq.'',lyrics_full.neq.''");
      expect(songs.length).toBe(1);
      expect(songs[0].id).toBe("song-with-lyrics");
      expect(songs[0].lyricsChorus).toBe("ท่อนฮุกสดใส");
    });

    it("getRandomSongs with playlistId and hasLyrics: true filters out playlist songs without lyrics", async () => {
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        then: (resolve: any) =>
          resolve({
            data: [
              {
                order_num: 1,
                songs: {
                  id: "pl-song-1",
                  title: "เพลงเพลย์ลิสต์ไม่มีเนื้อ",
                  artist: "Artist 1",
                  audio_url: "https://example.com/1.mp3",
                  lyrics_intro: null,
                  lyrics_chorus: null,
                  lyrics_full: null,
                  metadata: {},
                },
              },
              {
                order_num: 2,
                songs: {
                  id: "pl-song-2",
                  title: "เพลงเพลย์ลิสต์มีเนื้อ",
                  artist: "Artist 2",
                  audio_url: "https://example.com/2.mp3",
                  lyrics_intro: null,
                  lyrics_chorus: null,
                  lyrics_full: "เนื้อเพลงเต็มฉบับเพลย์ลิสต์",
                  metadata: {},
                },
              },
            ],
            error: null,
          }),
      };

      const mockDb = {
        from: vi.fn().mockReturnValue(mockQueryBuilder),
      };

      setDbClient(mockDb);

      const songs = await getRandomSongs(5, {
        playlistId: "playlist-123",
        hasLyrics: true,
        fallbackOnEmpty: false,
      });

      expect(mockDb.from).toHaveBeenCalledWith("playlist_songs");
      expect(songs.length).toBe(1);
      expect(songs[0].id).toBe("pl-song-2");
      expect(songs[0].lyricsFull).toBe("เนื้อเพลงเต็มฉบับเพลย์ลิสต์");
    });

    it("preserves hasLyrics: true during fallbackOnEmpty for filtered pool", async () => {
      let callCount = 0;
      const mockQueryBuilder = {
        select: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        then: (resolve: any) => {
          callCount++;
          if (callCount === 1) {
            // First query with genre filter returns no songs
            return resolve({ data: [], error: null });
          }
          // Fallback query returns songs, some with lyrics and some without
          return resolve({
            data: [
              {
                id: "song-fallback-no-lyrics",
                title: "เพลงไม่มีเนื้อ",
                artist: "Artist X",
                audio_url: "https://example.com/x.mp3",
                lyrics_intro: null,
                lyrics_chorus: null,
                lyrics_full: null,
                metadata: {},
              },
              {
                id: "song-fallback-has-lyrics",
                title: "เพลงมีเนื้อ",
                artist: "Artist Y",
                audio_url: "https://example.com/y.mp3",
                lyrics_intro: null,
                lyrics_chorus: "ท่อนฮุกกลับมาแล้ว",
                lyrics_full: null,
                metadata: {},
              },
            ],
            error: null,
          });
        },
      };

      const mockDb = {
        from: vi.fn().mockReturnValue(mockQueryBuilder),
      };

      setDbClient(mockDb);

      const songs = await getRandomSongs(1, {
        genreId: "rock",
        hasLyrics: true,
        fallbackOnEmpty: true,
      });

      expect(callCount).toBe(2);
      expect(songs.length).toBe(1);
      expect(songs[0].id).toBe("song-fallback-has-lyrics");
      expect(songs[0].lyricsChorus).toBe("ท่อนฮุกกลับมาแล้ว");
    });
  });
});
