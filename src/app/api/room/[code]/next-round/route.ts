import { pausedResponse } from "@/lib/room-pause";
// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Next Round API Route
// Host-only round progression, song picker, slice URL generator & anti-cheat
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { RoomService, DEFAULT_ROOM_SETTINGS } from "@/lib/services/room-service";
import { SongService } from "@/lib/services/song-service";
import { canPlayPlaylist, playlistDenied, roomPlaylistId } from "@/lib/room-playlist-access";
import { RoomStateStore } from "@/lib/room-state-store";
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast";
import { RedisService } from "@/lib/services/redis-service";
import { isValidRoomCode } from "@/lib/room-code";
import { translateThaiToEnglishLiteral } from "@/lib/translate";
import { calculateSliceStart, MAX_PROGRESSIVE_DURATION, PROGRESSIVE_SLICE_STEPS } from "@/lib/audio-slice-utils";
import { cleanLyricsForGame } from "@/lib/lyrics-cleaner";
import { DEMO_SONGS } from "@/lib/constants/demo-songs";
import { getModeEligibilityConfig, isSongEligibleForMode } from "@/lib/song-eligibility";
import type { RoomSettings, Song, ChoiceOption } from "@/types";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;

    if (!code || !isValidRoomCode(code)) {
      return NextResponse.json(
        { success: false, error: "รหัสห้องไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    const cleanCode = code.trim().toUpperCase();
    const room = await RoomService.getRoomByCode(cleanCode);
    if (room?.settings?.round_state?.pausedAt) return pausedResponse();

    if (!room) {
      return NextResponse.json(
        { success: false, error: "ไม่พบห้องนี้ในระบบ" },
        { status: 404 }
      );
    }

    // Parse body for sessionToken
    let body: any = {};
    try {
      const text = await request.text();
      if (text && text.trim().length > 0) {
        body = JSON.parse(text);
      }
    } catch {
      // Empty or non-JSON body
    }

    // Host authorization check
    const authHeader = request.headers.get("authorization");
    const bearerToken = authHeader
      ? authHeader.replace(/^Bearer\s+/i, "").trim()
      : undefined;

    const candidateTokens = [
      typeof body.sessionToken === "string" ? body.sessionToken : undefined,
      typeof body.playerId === "string" ? body.playerId : undefined,
      bearerToken,
    ];

    const isHost = typeof RoomService.isCallerHost === "function"
      ? RoomService.isCallerHost(room, candidateTokens)
      : candidateTokens.some(
          (t) => Boolean(t && (t === room.host_player_id || t === room.hostPlayerId))
        );

    if (!isHost) {
      return NextResponse.json(
        {
          success: false,
          error: "ไม่มีสิทธิ์เริ่มรอบใหม่ (เฉพาะ Host เท่านั้น)",
        },
        { status: 403 }
      );
    }

    // Room settings
    const settings: RoomSettings = {
      ...DEFAULT_ROOM_SETTINGS,
      ...(room.settings && typeof room.settings === "object" ? room.settings : {}),
    };

    const filterPlaylistId = roomPlaylistId(settings);
    if (filterPlaylistId && !(await canPlayPlaylist(cleanCode, filterPlaylistId))) {
      return playlistDenied();
    }

    // Ensure round state is rehydrated if running on a fresh serverless instance
    await RoomStateStore.ensureRoundState(cleanCode, room);

    // Check if this is a request to start a new game (from lobby or play again)
    const isNewGame =
      Boolean(body.playAgain) ||
      Boolean(body.isNewGame) ||
      room.status === "game_over" ||
      room.status === "lobby";

    const existingRoundState = isNewGame ? undefined : RoomStateStore.getRoomRoundState(cleanCode);
    const playedSongIds: string[] = isNewGame
      ? []
      : Array.isArray(room.played_song_ids)
      ? [...room.played_song_ids]
      : [];
    const dbRoundState = isNewGame
      ? undefined
      : (typeof room.settings?.round_state === "object" && room.settings.round_state !== null
          ? room.settings.round_state
          : undefined) ||
        (typeof room.round_state === "object" && room.round_state !== null
          ? room.round_state
          : undefined);

    const completedRounds = isNewGame
      ? 0
      : Math.max(
          playedSongIds.length,
          typeof dbRoundState?.currentRound === "number" ? dbRoundState.currentRound : 0,
          existingRoundState?.currentRound ?? 0
        );

    if (isNewGame) {
      RoomStateStore.resetRoom(cleanCode);
      RedisService.deleteRoom(cleanCode).catch(() => {});
      await Promise.resolve(
        RoomService.updateRoomRound(cleanCode, {
          currentSongId: null,
          playedSongIds: [],
          status: "question_active",
          roundState: null,
        })
      ).catch((err) => console.warn("[NextRound] Failed to reset room round for new game:", err));
    } else {
      // Check if game has reached maximum rounds
      if (settings.totalRounds > 0 && completedRounds >= settings.totalRounds) {
        const finalScores =
          (existingRoundState?.scores && Object.keys(existingRoundState.scores).length > 0)
            ? existingRoundState.scores
            : (dbRoundState?.scores && Object.keys(dbRoundState.scores).length > 0)
            ? dbRoundState.scores
            : (room.settings?.round_state?.scores || {});

        await RoomService.updateRoomStatus(cleanCode, "game_over");
        RoomStateStore.setGameOver(cleanCode);

        await RealtimeBroadcastService.broadcast(cleanCode, "game_over", {
          gameOver: true,
          round: completedRounds,
          totalRounds: settings.totalRounds,
          finalScores,
        });

        return NextResponse.json({
          success: true,
          gameOver: true,
          message: "เกมจบแล้ว (ครบจำนวนรอบ)",
          finalScores,
        });
      }
    }

    const nextRound = completedRounds + 1;

    // Extract filter options from settings.songFilter (or fallback to legacy genreId / playlistId)
    const songFilter = settings.songFilter;
    let filterGenreId: string | undefined = undefined;
    let filterGenreIds: string[] | undefined = undefined;
    let filterEra: string | undefined = undefined;
    let filterEraIds: string[] | undefined = undefined;
    let filterArtist: string | undefined = undefined;
    let filterArtists: string[] | undefined = undefined;
    let filterAlbum: string | undefined = undefined;
    let filterAlbums: string[] | undefined = undefined;
    let filterYearStart: number | undefined = undefined;
    let filterYearEnd: number | undefined = undefined;

    if (songFilter) {
      if (songFilter.type === "genre") {
        filterGenreId = songFilter.genreId;
        filterGenreIds =
          songFilter.genreIds && songFilter.genreIds.length > 0
            ? songFilter.genreIds
            : songFilter.genreId
            ? [songFilter.genreId]
            : undefined;
      } else if (songFilter.type === "era") {
        filterEra = songFilter.era;
        filterEraIds =
          songFilter.eraIds && songFilter.eraIds.length > 0
            ? songFilter.eraIds
            : songFilter.era
            ? [songFilter.era]
            : undefined;
      } else if (songFilter.type === "artist") {
        filterArtist = songFilter.artist;
        filterArtists =
          songFilter.artists && songFilter.artists.length > 0
            ? songFilter.artists
            : songFilter.artist
            ? [songFilter.artist]
            : undefined;
      } else if (songFilter.type === "album") {
        filterAlbum = songFilter.album;
        filterAlbums =
          songFilter.albums && songFilter.albums.length > 0
            ? songFilter.albums
            : songFilter.album
            ? [songFilter.album]
            : undefined;
      }
      filterYearStart = songFilter.yearStart;
      filterYearEnd = songFilter.yearEnd;
    } else {
      filterGenreId = settings.genreId;
      filterGenreIds =
        settings.genreIds && settings.genreIds.length > 0
          ? settings.genreIds
          : settings.genreId
          ? [settings.genreId]
          : undefined;
      filterEraIds = settings.eraIds;
    }

    const isLyricsMode =
      settings.gameMode === "ai-lyrics" || settings.gameMode === "translated-lyrics";
    const modeConfig = getModeEligibilityConfig(settings);
    const hasActiveFilter = Boolean(
      filterPlaylistId ||
        filterGenreId ||
        (filterGenreIds && filterGenreIds.length > 0) ||
        filterEra ||
        (filterEraIds && filterEraIds.length > 0) ||
        filterArtist ||
        (filterArtists && filterArtists.length > 0) ||
        filterAlbum ||
        (filterAlbums && filterAlbums.length > 0) ||
        filterYearStart !== undefined ||
        filterYearEnd !== undefined
    );

    // Fetch random unplayed song strictly matching the active mode & filter
    const songs = await SongService.getRandomSongs(1, {
      genreId: filterGenreId,
      genreIds: filterGenreIds,
      era: filterEra,
      eraIds: filterEraIds,
      artist: filterArtist,
      artists: filterArtists,
      album: filterAlbum,
      albums: filterAlbums,
      yearStart: filterYearStart,
      yearEnd: filterYearEnd,
      playlistId: filterPlaylistId,
      excludeIds: playedSongIds,
      hasLyrics: isLyricsMode ? true : undefined,
      fallbackOnEmpty: false,
      modeConfig,
    });

    let song: Song | null = songs && songs.length > 0 ? songs[0] : null;

    // If total database is empty (or returned 0 songs) and we haven't played songs yet,
    // check if system can fall back to DEMO_SONGS (only when no specific filter/playlist was selected)
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL && !song && playedSongIds.length === 0 && !hasActiveFilter) {
      const demoCandidate = DEMO_SONGS.find(
        (s) => !playedSongIds.includes(s.id) && isSongEligibleForMode(s, modeConfig)
      );

      if (demoCandidate) {
        song = demoCandidate;
      }
    }

    if (!song) {
      const finalScores =
        (existingRoundState?.scores && Object.keys(existingRoundState.scores).length > 0)
          ? existingRoundState.scores
          : (dbRoundState?.scores && Object.keys(dbRoundState.scores).length > 0)
          ? dbRoundState.scores
          : (room.settings?.round_state?.scores || {});

      await RoomService.updateRoomStatus(cleanCode, "game_over");
      RoomStateStore.setGameOver(cleanCode);

      const noMoreSongsMessage =
        completedRounds === 0
          ? hasActiveFilter
            ? "ไม่พบเพลงที่มีข้อมูลพร้อมเล่นสำหรับโหมดนี้ในหมวดหมู่/เพลย์ลิสต์ที่เลือก"
            : "ไม่พบเพลงที่มีข้อมูลพร้อมเล่นสำหรับโหมดนี้ในคลังเพลง"
          : isLyricsMode
          ? `เล่นครบทุกเพลงที่มีเนื้อเพลงในคลังแล้ว (รวม ${completedRounds} ข้อ)`
          : `เล่นครบทุกเพลงในคลัง/เพลย์ลิสต์แล้ว (รวม ${completedRounds} ข้อ) สรุปคะแนนผู้ชนะ!`;

      await RealtimeBroadcastService.broadcast(cleanCode, "game_over", {
        gameOver: true,
        round: completedRounds,
        totalRounds: settings.totalRounds,
        finalScores,
        reason: "no_more_songs",
        message: noMoreSongsMessage,
      });

      return NextResponse.json({
        success: true,
        gameOver: true,
        reason: "no_more_songs",
        message: noMoreSongsMessage,
        finalScores,
      });
    }

    // Guard against ineligible songs (e.g. mocked/legacy return missing required mode content)
    if (!isSongEligibleForMode(song, modeConfig)) {
      const demoEligible = !process.env.NEXT_PUBLIC_SUPABASE_URL && !hasActiveFilter
        ? DEMO_SONGS.find(
            (s) => !playedSongIds.includes(s.id) && isSongEligibleForMode(s, modeConfig)
          )
        : undefined;

      if (demoEligible) {
        song = demoEligible;
      } else {
        // No eligible songs available - end game cleanly rather than mismatching or falling back across parts
        const finalScores =
          (existingRoundState?.scores && Object.keys(existingRoundState.scores).length > 0)
            ? existingRoundState.scores
            : (dbRoundState?.scores && Object.keys(dbRoundState.scores).length > 0)
            ? dbRoundState.scores
            : (room.settings?.round_state?.scores || {});

        await RoomService.updateRoomStatus(cleanCode, "game_over");
        RoomStateStore.setGameOver(cleanCode);

        const noMoreSongsMessage =
          completedRounds === 0
            ? hasActiveFilter
              ? "ไม่พบเพลงที่มีข้อมูลพร้อมเล่นสำหรับโหมดนี้ในหมวดหมู่/เพลย์ลิสต์ที่เลือก"
              : "ไม่พบเพลงที่มีข้อมูลพร้อมเล่นสำหรับโหมดนี้ในคลังเพลง"
            : isLyricsMode
            ? `เล่นครบทุกเพลงที่มีเนื้อเพลงในคลังแล้ว (รวม ${completedRounds} ข้อ)`
            : `เล่นครบทุกเพลงในคลัง/เพลย์ลิสต์แล้ว (รวม ${completedRounds} ข้อ) สรุปคะแนนผู้ชนะ!`;

        await RealtimeBroadcastService.broadcast(cleanCode, "game_over", {
          gameOver: true,
          round: completedRounds,
          totalRounds: settings.totalRounds,
          finalScores,
          reason: "no_more_songs",
          message: noMoreSongsMessage,
        });

        return NextResponse.json({
          success: true,
          gameOver: true,
          reason: "no_more_songs",
          message: noMoreSongsMessage,
          finalScores,
        });
      }
    }

    // Build audio slice URL & lyrics (lyrics modes never play question slice audio)
    let durationSec = settings.sliceDurationSec || 2.0;
    let startSec = 0;
    let sliceUrl: string | undefined = undefined;

    if (settings.gameMode === "buzzer") {
      if (settings.buzzerPlayRegion === "entire_song") {
        startSec = 0;
      } else {
        startSec = song.hookStartSec && song.hookStartSec > 0 ? song.hookStartSec : 0;
      }
      durationSec = typeof song.durationSec === "number" && song.durationSec > 0 ? song.durationSec : 300;
      sliceUrl = `/api/audio/slice?id=${encodeURIComponent(song.id)}&start=${startSec}&duration=${durationSec}`;
    } else if (settings.gameMode === "audio-slice") {
      const progressive = settings.sliceType === "progressive" || !settings.sliceType;
      if (progressive) {
        durationSec = PROGRESSIVE_SLICE_STEPS[0].durationSec;
      } else {
        durationSec = settings.sliceDurationSec || 2.0;
      }
      startSec = calculateSliceStart(
        song,
        progressive ? MAX_PROGRESSIVE_DURATION : durationSec,
        Math.random,
        settings.sliceRandomRegion || "hook"
      );
      sliceUrl = `/api/audio/slice?id=${encodeURIComponent(song.id)}&start=${startSec}&duration=${durationSec}`;
    }

    let rawThai = "";
    if (settings.gameMode === "translated-lyrics") {
      // Translated lyrics mode: strictly use full song lyrics
      rawThai = song.lyricsFull || "";
    } else if (settings.lyricsType === "full") {
      rawThai = song.lyricsFull || "";
    } else if (settings.lyricsType === "intro") {
      rawThai = song.lyricsIntro || "";
    } else {
      rawThai = song.lyricsChorus || "";
    }

    // Strip song title and artist header lines
    let cleanedThai = cleanLyricsForGame(rawThai);
    if (!cleanedThai.trim() && rawThai.trim()) {
      cleanedThai = rawThai.trim();
    }

    // If lyrics is empty for lyrics mode after all checks, end game cleanly instead of mismatching
    if (isLyricsMode && !cleanedThai.trim()) {
      const finalScores =
        (existingRoundState?.scores && Object.keys(existingRoundState.scores).length > 0)
          ? existingRoundState.scores
          : (dbRoundState?.scores && Object.keys(dbRoundState.scores).length > 0)
          ? dbRoundState.scores
          : (room.settings?.round_state?.scores || {});

      await RoomService.updateRoomStatus(cleanCode, "game_over");
      RoomStateStore.setGameOver(cleanCode);

      const noMoreSongsMessage = `เล่นครบทุกเพลงที่มีเนื้อเพลงในคลังแล้ว (รวม ${completedRounds} ข้อ)`;

      await RealtimeBroadcastService.broadcast(cleanCode, "game_over", {
        gameOver: true,
        round: completedRounds,
        totalRounds: settings.totalRounds,
        finalScores,
        reason: "no_more_songs",
        message: noMoreSongsMessage,
      });

      return NextResponse.json({
        success: true,
        gameOver: true,
        reason: "no_more_songs",
        message: noMoreSongsMessage,
        finalScores,
      });
    }

    let lyrics: string | undefined = undefined;
    if (settings.gameMode === "ai-lyrics") {
      lyrics = cleanedThai;
    } else if (settings.gameMode === "translated-lyrics") {
      lyrics = await translateThaiToEnglishLiteral(cleanedThai);
    }

    // Decoy choices generation for multiple-choice mode
    let choices: ChoiceOption[] | undefined = undefined;
    if (settings.answerInputMode === "multiple-choice") {
      let sameArtistDecoys: Song[] = [];
      try {
        sameArtistDecoys = await SongService.getRandomSongs(3, {
          artist: song.artist,
          excludeIds: [song.id, ...playedSongIds],
        });
      } catch (err) {
        console.warn("Failed to fetch same-artist decoys", err);
      }

      let decoys = [...sameArtistDecoys];

      if (decoys.length < 3) {
        let additionalDecoys: Song[] = [];
        const needed = 3 - decoys.length;
        const excludeIds = [song.id, ...playedSongIds, ...decoys.map((d) => d.id)];
        try {
          additionalDecoys = await SongService.getRandomSongs(needed, {
            genreId: filterGenreId,
            genreIds: filterGenreIds,
            era: filterEra,
            playlistId: filterPlaylistId,
            album: filterAlbum,
            albums: filterAlbums,
            excludeIds,
          });
        } catch (err) {
          console.warn("Failed to fetch additional decoys", err);
        }
        decoys = [...decoys, ...additionalDecoys];
      }

      if (decoys.length < 3) {
        const neededGeneral = 3 - decoys.length;
        const existingIds = [song.id, ...playedSongIds, ...decoys.map((d) => d.id)];
        try {
          const fallbackDecoys = await SongService.getRandomSongs(neededGeneral, {
            excludeIds: existingIds,
          });
          decoys = [...decoys, ...fallbackDecoys];
        } catch (fallbackErr) {
          console.warn("Failed to fetch fallback decoys", fallbackErr);
        }
      }

      const rawChoices = [
        { realId: song.id, title: song.title, artist: song.artist },
        ...decoys.map((d) => ({ realId: d.id, title: d.title, artist: d.artist })),
      ];

      // Fisher-Yates shuffle
      for (let i = rawChoices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rawChoices[i], rawChoices[j]] = [rawChoices[j], rawChoices[i]];
      }

      choices = rawChoices.map((c, idx) => ({
        id: `choice_${idx}`,
        title: c.title,
        artist: c.artist,
      }));
    }

    // Initialize round in authoritative memory store
    const roundState = RoomStateStore.initRound(
      cleanCode,
      nextRound,
      song,
      settings,
      {
        totalRounds: settings.totalRounds,
        sliceUrl,
        sliceStartSec: startSec,
        sliceDurationSec: durationSec,
        lyrics,
        choices,
      }
    );

    // Update database room row with serialized round state for serverless rehydration
    const updatedPlayedSongs = [...playedSongIds, song.id];
    const serializedRound = RoomStateStore.serializeRoundState(roundState);
    await RoomService.updateRoomRound(cleanCode, {
      currentSongId: song.id,
      playedSongIds: updatedPlayedSongs,
      status: "question_active",
      roundState: serializedRound,
    });

    // Reset buzzer lock and cache round state in Redis if available
    RedisService.releaseBuzzerLock(cleanCode).catch(() => {});
    RedisService.saveRoundState(cleanCode, serializedRound).catch(() => {});

    // Broadcast round_start event to all room participants
    // ANTI-CHEAT: NEVER leak song title or artist in broadcast or response
    const roundStartPayload = {
      round: nextRound,
      totalRounds: settings.totalRounds || 0,
      gameMode: settings.gameMode,
      sliceType: settings.gameMode === "audio-slice" ? (settings.sliceType || "progressive") : undefined,
      sliceStep: 1,
      sliceUrl,
      durationSec,
      lyrics,
      choices,
      hasAlbum: Boolean(song.album && song.album.trim().length > 0),
      startedAt: roundState.startedAt,
    };

    await RealtimeBroadcastService.broadcast(
      cleanCode,
      "round_start",
      roundStartPayload
    );

    return NextResponse.json({
      success: true,
      gameOver: false,
      round: nextRound,
      totalRounds: settings.totalRounds || 0,
      gameMode: settings.gameMode,
      sliceType: settings.gameMode === "audio-slice" ? (settings.sliceType || "progressive") : undefined,
      sliceStep: 1,
      sliceUrl,
      durationSec,
      lyrics,
      choices,
      hasAlbum: Boolean(song.album && song.album.trim().length > 0),
      startedAt: roundState.startedAt,
    });
  } catch (error) {
    console.error("Next round route error:", error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดในการเริ่มรอบใหม่",
      },
      { status: 500 }
    );
  }
}
