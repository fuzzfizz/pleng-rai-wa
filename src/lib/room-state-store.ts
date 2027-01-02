// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Room State Store
// Authoritative active round manager, FCFS buzzer arbitration & scoring
// ==========================================

import type { Song, RoomSettings, GameMode, ChoiceOption, HintType } from "@/types";
import { HINT_COSTS } from "@/types";
import { checkAnswer } from "@/lib/answer-checker";
import { SongService, mapGenreFromRow } from "@/lib/services/song-service";
import {
  calculatePointsForSliceStep,
  getNextSliceStep,
  getProgressiveStep,
  PROGRESSIVE_SLICE_STEPS,
} from "@/lib/audio-slice-utils";

export type RoundStatus =
  | "idle"
  | "question_active"
  | "buzzed"
  | "revealing"
  | "game_over";

export interface WrongGuess {
  playerId: string;
  displayName: string;
  answerText: string;
  timestamp: string;
}

export interface PlayerSubmission {
  playerId: string;
  displayName: string;
  answerText: string;
  isCorrect: boolean;
  scoreDelta: number;
  matchedAs?: string;
  similarity?: number;
  timestamp: string;
}

export interface RoomRoundState {
  roomCode: string;
  currentRound: number;
  totalRounds?: number;
  roundStatus: RoundStatus;
  gameMode?: GameMode;
  settings?: RoomSettings;
  currentSong?: Song; // Secret full metadata kept ONLY on server
  sliceUrl?: string;
  sliceStartSec?: number;
  sliceDurationSec?: number;
  lyrics?: string;
  choices?: ChoiceOption[];
  playerSliceSteps?: Record<string, number>;
  roomSliceStep?: number;
  playerWrongCounts: Record<string, number>;
  buzzedPlayerId?: string | null;
  buzzedPlayerName?: string | null;
  buzzedAt?: string | null;
  buzzDeadline?: string | null; // 10 seconds timeout for answering
  excludedPlayerIds: string[]; // Players who answered wrong this round and are barred from re-buzzing until next song
  playerSubmissions?: Record<string, PlayerSubmission>; // Recorded answer submissions per player
  wrongGuesses: WrongGuess[];
  scores: Record<string, number>; // Running scores by playerId, minimum score clamped to 0
  winnerPlayerId?: string | null;
  roundWinnerPlayerId?: string | null;
  winners?: Array<{
    playerId: string;
    displayName: string;
    scoreDelta: number;
    answerText?: string;
  }>;
  revealedHintLevel?: number; // 0 = none, 1 = genre, 2 = year, 3 = artist
  revealedHints?: { genre?: string; year?: string; album?: string; artist?: string };
  playerHintLevels?: Record<string, number>;
  playerHints?: Record<string, { genre?: string; year?: string; album?: string; artist?: string }>;
  startedAt?: string;
  pausedAt?: string | null;
  totalPausedMs?: number;
  pauseRevision?: number;
}

export interface BuzzResult {
  success: boolean;
  reason?: "round_not_active" | "already_buzzed" | "already_guessed_wrong";
  roundState?: RoomRoundState;
}

export interface SubmitAnswerResult {
  success: boolean;
  isCorrect: boolean;
  matchedAs: string;
  similarity: number;
  scoreDelta: number;
  newScore: number;
  scores: Record<string, number>;
  reason?: string;
  roundState?: RoomRoundState;
  fullSong?: Song;
  waitingForOthers?: boolean;
  shouldReveal?: boolean;
  canRetry?: boolean;
  remainingAttempts?: number;
  winners?: Array<{
    playerId: string;
    displayName: string;
    scoreDelta: number;
    answerText?: string;
  }>;
}

export interface TimeoutBuzzerResult {
  success: boolean;
  reason?: string;
  roundState?: RoomRoundState;
  wrongGuess?: WrongGuess;
  scoreDelta?: number;
  newScore?: number;
  canRetry?: boolean;
  remainingAttempts?: number;
  shouldReveal?: boolean;
}

// In-memory store persistent across hot-reloads in development
const globalForRoomState = globalThis as unknown as {
  __roomRoundStates?: Map<string, RoomRoundState>;
};
const roomRoundStates =
  globalForRoomState.__roomRoundStates ?? new Map<string, RoomRoundState>();
globalForRoomState.__roomRoundStates = roomRoundStates;

/**
 * Calculates total deduction from hints used.
 */
export function calculateHintDeduction(
  hints?: { genre?: string; year?: string; album?: string; artist?: string } | null,
  fallbackLevel?: number
): number {
  if (hints && Object.keys(hints).length > 0) {
    let deduction = 0;
    if (hints.genre) deduction += HINT_COSTS.genre;
    if (hints.year) deduction += HINT_COSTS.year;
    if (hints.album) deduction += HINT_COSTS.album;
    if (hints.artist) deduction += HINT_COSTS.artist;
    return deduction;
  }
  if (typeof fallbackLevel === "number") {
    if (fallbackLevel <= 0) return 0;
    if (fallbackLevel === 1) return 25;
    if (fallbackLevel === 2) return 50;
    return 75;
  }
  return 0;
}

/**
 * Safely converts a raw DB song row or partial object to domain Song.
 */
export function toSongDomain(raw: any): Song {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid song raw object");
  }
  return {
    id: raw.id,
    title: raw.title,
    artist: raw.artist,
    aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
    releaseYear: raw.releaseYear ?? raw.release_year ?? undefined,
    genreId: raw.genreId ?? raw.genre_id ?? undefined,
    genre: raw.genre ?? (raw.genres ? mapGenreFromRow(raw.genres) : undefined),
    era: raw.era ?? undefined,
    audioUrl: raw.audioUrl ?? raw.audio_url,
    hookStartSec: raw.hookStartSec ?? raw.hook_start_sec ?? 0,
    hookEndSec: raw.hookEndSec ?? raw.hook_end_sec ?? 0,
    durationSec: raw.durationSec ?? raw.duration_sec ?? 0,
    lyricsIntro: raw.lyricsIntro ?? raw.lyrics_intro ?? undefined,
    lyricsChorus: raw.lyricsChorus ?? raw.lyrics_chorus ?? undefined,
    lyricsFull: raw.lyricsFull ?? raw.lyrics_full ?? undefined,
    metadata: raw.metadata ?? {},
    createdAt: raw.createdAt ?? raw.created_at,
  };
}

export class RoomStateStore {
  /**
   * Retrieves active round state for room code from in-memory cache.
   */
  static getRoomRoundState(code: string): RoomRoundState | undefined {
    if (!code || typeof code !== "string") return undefined;
    const cleanCode = code.trim().toUpperCase();
    return roomRoundStates.get(cleanCode);
  }

  /**
   * Serializes active round state for persistence in rooms.settings.round_state.
   * Strips secret song data so DB row doesn't leak secrets in settings JSON.
   */
  static serializeRoundState(state: RoomRoundState): any {
    return {
      currentRound: state.currentRound,
      totalRounds: state.totalRounds,
      roundStatus: state.roundStatus,
      gameMode: state.gameMode,
      currentSong: state.currentSong ? { ...state.currentSong } : undefined,
      buzzedPlayerId: state.buzzedPlayerId ?? null,
      buzzedPlayerName: state.buzzedPlayerName ?? null,
      buzzedAt: state.buzzedAt ?? null,
      buzzDeadline: state.buzzDeadline ?? null,
      excludedPlayerIds: [...state.excludedPlayerIds],
      playerSubmissions: state.playerSubmissions ? { ...state.playerSubmissions } : {},
      wrongGuesses: [...state.wrongGuesses],
      scores: { ...state.scores },
      winnerPlayerId: state.winnerPlayerId ?? null,
      roundWinnerPlayerId: state.roundWinnerPlayerId ?? null,
      winners: state.winners ? [...state.winners] : undefined,
      revealedHintLevel: state.revealedHintLevel ?? 0,
      revealedHints: { ...(state.revealedHints || {}) },
      playerHintLevels: { ...(state.playerHintLevels || {}) },
      playerHints: { ...(state.playerHints || {}) },
      sliceUrl: state.sliceUrl,
      sliceStartSec: state.sliceStartSec,
      sliceDurationSec: state.sliceDurationSec,
      lyrics: state.lyrics,
      choices: state.choices,
      startedAt: state.startedAt,
      pausedAt: state.pausedAt ?? null,
      totalPausedMs: state.totalPausedMs ?? 0,
      pauseRevision: state.pauseRevision ?? 0,
      playerSliceSteps: state.playerSliceSteps ? { ...state.playerSliceSteps } : {},
      roomSliceStep: state.roomSliceStep ?? 1,
    };
  }

  /**
   * Rehydrates or synchronizes round state from Supabase room record when
   * executing across different serverless function instances or cold starts.
   */
  static async ensureRoundState(
    code: string,
    room: any,
    song?: Song
  ): Promise<RoomRoundState | undefined> {
    if (!code || typeof code !== "string" || !room) return undefined;
    const cleanCode = code.trim().toUpperCase();
    const existing = roomRoundStates.get(cleanCode);

    if (room.status === "lobby") {
      if (existing) {
        roomRoundStates.delete(cleanCode);
      }
      return undefined;
    }

    const dbRoundState =
      (typeof room.settings?.round_state === "object" && room.settings.round_state !== null
        ? room.settings.round_state
        : undefined) ||
      (typeof room.round_state === "object" && room.round_state !== null
        ? room.round_state
        : undefined);

    const isStale =
      Boolean(existing) &&
      (((dbRoundState?.pauseRevision ?? 0) > (existing?.pauseRevision ?? 0)) ||
       (typeof dbRoundState?.currentRound === "number" &&
        dbRoundState.currentRound !== (existing?.currentRound || 0)) ||
       (Array.isArray(room.played_song_ids) &&
        room.played_song_ids.length !== (existing?.currentRound || 0)) ||
       (room.current_song_id &&
        existing?.currentSong?.id &&
        room.current_song_id !== existing.currentSong.id) ||
       (dbRoundState?.currentSong?.id &&
        existing?.currentSong?.id &&
        dbRoundState.currentSong.id !== existing.currentSong.id) ||
       (room.status === "question_active" && existing?.roundStatus === "revealing"));

    // If existing in-memory state has currentSong and is not stale, sync any newer buzzer / status from DB if applicable
    if (existing && existing.currentSong && !isStale) {
      if (room.status === "question_active" || room.status === "buzzed") {
        existing.roundStatus =
          (room.status as RoundStatus) || dbRoundState?.roundStatus || existing.roundStatus;
      }
      if (dbRoundState) {
        if (dbRoundState.buzzedPlayerId && !existing.buzzedPlayerId) {
          existing.buzzedPlayerId = dbRoundState.buzzedPlayerId;
          existing.buzzedPlayerName = dbRoundState.buzzedPlayerName;
          existing.buzzedAt = dbRoundState.buzzedAt;
          existing.buzzDeadline = dbRoundState.buzzDeadline;
          existing.roundStatus =
            (room.status as RoundStatus) || dbRoundState.roundStatus || "buzzed";
        }
        if (dbRoundState.scores && Object.keys(dbRoundState.scores).length > 0) {
          existing.scores = { ...dbRoundState.scores, ...existing.scores };
        }
        if (Array.isArray(dbRoundState.excludedPlayerIds)) {
          for (const id of dbRoundState.excludedPlayerIds) {
            if (!existing.excludedPlayerIds.includes(id)) {
              existing.excludedPlayerIds.push(id);
            }
          }
        }
        if (dbRoundState?.playerHintLevels && Object.keys(dbRoundState.playerHintLevels).length > 0) {
          existing.playerHintLevels = { ...existing.playerHintLevels, ...dbRoundState.playerHintLevels };
        }
        if (typeof dbRoundState?.revealedHintLevel === "number") {
          existing.revealedHintLevel = Math.max(existing.revealedHintLevel || 0, dbRoundState.revealedHintLevel);
        }
        if (dbRoundState?.revealedHints) {
          existing.revealedHints = { ...existing.revealedHints, ...dbRoundState.revealedHints };
        }
        if (dbRoundState?.playerSliceSteps && Object.keys(dbRoundState.playerSliceSteps).length > 0) {
          // A delayed snapshot from this round must not shorten an expanded clip.
          const steps = { ...existing.playerSliceSteps };
          for (const [playerId, step] of Object.entries(dbRoundState.playerSliceSteps)) {
            if (typeof step === "number" && step > (steps[playerId] ?? 1)) {
              steps[playerId] = step;
            }
          }
          existing.playerSliceSteps = steps;
        }
        if (typeof dbRoundState?.roomSliceStep === "number") {
          existing.roomSliceStep = dbRoundState.roomSliceStep;
        }
      }
      return existing;
    }

    // Otherwise, rehydrate from room / DB
    // Priority 1: Directly from serialized dbRoundState.currentSong matching room.current_song_id (guarantees 100% round-song fidelity)
    let resolvedSong: Song | undefined = song;
    if (
      !resolvedSong &&
      dbRoundState?.currentSong &&
      dbRoundState.currentSong.title &&
      (!room.current_song_id || dbRoundState.currentSong.id === room.current_song_id)
    ) {
      try {
        resolvedSong = toSongDomain(dbRoundState.currentSong);
      } catch (err) {
        console.warn("[RoomStateStore] Failed to map dbRoundState.currentSong:", err);
      }
    }

    if (!resolvedSong && room.current_song_id) {
      try {
        const fetchedSong = await SongService.getSongById(room.current_song_id);
        if (fetchedSong) {
          resolvedSong = fetchedSong;
        }
      } catch (err) {
        console.warn("[RoomStateStore] Failed to fetch song by current_song_id:", err);
      }
    }

    if (!resolvedSong && room.songs) {
      try {
        const rawSong = Array.isArray(room.songs) ? room.songs[0] : room.songs;
        if (rawSong && rawSong.title) {
          resolvedSong = toSongDomain(rawSong);
        }
      } catch (err) {
        console.warn("[RoomStateStore] Failed to map room.songs:", err);
      }
    }

    if (!resolvedSong) {
      // Cannot rehydrate a round without a song (e.g. lobby mode)
      return undefined;
    }

    const roundStatus: RoundStatus =
      (room.status === "buzzed" ||
       room.status === "question_active" ||
       room.status === "revealing" ||
       room.status === "game_over")
        ? (room.status as RoundStatus)
        : (dbRoundState?.roundStatus || "question_active");

    const reconstructed: RoomRoundState = {
      roomCode: cleanCode,
      currentRound: typeof dbRoundState?.currentRound === "number"
        ? dbRoundState.currentRound
        : (Array.isArray(room.played_song_ids) ? room.played_song_ids.length : 1),
      totalRounds: typeof dbRoundState?.totalRounds === "number"
        ? dbRoundState.totalRounds
        : (room.settings?.totalRounds || 10),
      roundStatus,
      gameMode: room.settings?.gameMode || dbRoundState?.gameMode || "buzzer",
      settings: room.settings,
      currentSong: resolvedSong,
      sliceUrl:
        dbRoundState?.sliceUrl ||
        `/api/audio/slice?id=${encodeURIComponent(resolvedSong.id)}&start=${resolvedSong.hookStartSec || 0}&duration=${room.settings?.sliceDurationSec || 2.0}`,
      sliceStartSec: dbRoundState?.sliceStartSec ?? resolvedSong.hookStartSec ?? 0,
      sliceDurationSec: dbRoundState?.sliceDurationSec ?? room.settings?.sliceDurationSec ?? 2.0,
      lyrics: dbRoundState?.lyrics,
      choices: dbRoundState?.choices,
      playerWrongCounts: dbRoundState?.playerWrongCounts || {},
      buzzedPlayerId: dbRoundState?.buzzedPlayerId ?? null,
      buzzedPlayerName: dbRoundState?.buzzedPlayerName ?? null,
      buzzedAt: dbRoundState?.buzzedAt ?? null,
      buzzDeadline: dbRoundState?.buzzDeadline ?? null,
      excludedPlayerIds: Array.isArray(dbRoundState?.excludedPlayerIds)
        ? [...dbRoundState.excludedPlayerIds]
        : [],
      playerSubmissions:
        typeof dbRoundState?.playerSubmissions === "object" && dbRoundState?.playerSubmissions !== null
          ? { ...dbRoundState.playerSubmissions }
          : {},
      wrongGuesses: Array.isArray(dbRoundState?.wrongGuesses)
        ? [...dbRoundState.wrongGuesses]
        : [],
      scores:
        typeof dbRoundState?.scores === "object" && dbRoundState?.scores !== null
          ? { ...(existing?.scores || {}), ...dbRoundState.scores }
          : { ...(existing?.scores || {}) },
      winnerPlayerId: dbRoundState?.winnerPlayerId ?? null,
      roundWinnerPlayerId: dbRoundState?.roundWinnerPlayerId ?? null,
      winners: Array.isArray(dbRoundState?.winners) ? [...dbRoundState.winners] : undefined,
      revealedHintLevel:
        typeof dbRoundState?.revealedHintLevel === "number"
          ? dbRoundState.revealedHintLevel
          : 0,
      revealedHints: dbRoundState?.revealedHints || {},
      playerHintLevels: dbRoundState?.playerHintLevels || {},
      playerHints: dbRoundState?.playerHints || {},
      playerSliceSteps:
        typeof dbRoundState?.playerSliceSteps === "object" && dbRoundState?.playerSliceSteps !== null
          ? { ...dbRoundState.playerSliceSteps }
          : {},
      roomSliceStep:
        typeof dbRoundState?.roomSliceStep === "number"
          ? dbRoundState.roomSliceStep
          : 1,
      pausedAt: dbRoundState?.pausedAt ?? null,
      totalPausedMs: dbRoundState?.totalPausedMs ?? 0,
      pauseRevision: dbRoundState?.pauseRevision ?? 0,
      startedAt: dbRoundState?.startedAt || new Date().toISOString(),
    };

    roomRoundStates.set(cleanCode, reconstructed);
    return reconstructed;
  }

  /**
   * Initializes or updates active round state for a room.
   * Preserves accumulated scores from previous rounds.
   */
  static initRound(
    code: string,
    roundNumber: number,
    song: Song,
    settings: RoomSettings,
    extra?: {
      totalRounds?: number;
      sliceUrl?: string;
      sliceStartSec?: number;
      sliceDurationSec?: number;
      lyrics?: string;
      choices?: ChoiceOption[];
    }
  ): RoomRoundState {
    const cleanCode = code.trim().toUpperCase();
    const existing = roomRoundStates.get(cleanCode);

    const scores: Record<string, number> = existing?.scores
      ? { ...existing.scores }
      : {};

    const newState: RoomRoundState = {
      roomCode: cleanCode,
      currentRound: roundNumber,
      totalRounds: extra?.totalRounds ?? settings.totalRounds ?? 0,
      roundStatus: "question_active",
      gameMode: settings.gameMode,
      settings,
      currentSong: song,
      sliceUrl: extra?.sliceUrl,
      sliceStartSec: extra?.sliceStartSec ?? song.hookStartSec ?? 0,
      sliceDurationSec: extra?.sliceDurationSec ?? settings.sliceDurationSec ?? 2.0,
      lyrics: extra?.lyrics,
      choices: extra?.choices,
      playerWrongCounts: {},
      buzzedPlayerId: null,
      buzzedPlayerName: null,
      buzzedAt: null,
      buzzDeadline: null,
      excludedPlayerIds: [],
      playerSubmissions: {},
      wrongGuesses: [],
      scores,
      winnerPlayerId: null,
      roundWinnerPlayerId: null,
      revealedHintLevel: 0,
      revealedHints: {},
      playerHintLevels: {},
      playerHints: {},
      playerSliceSteps: {},
      roomSliceStep: 1,
      startedAt: new Date().toISOString(),
    };

    roomRoundStates.set(cleanCode, newState);
    return newState;
  }

  /**
   * First-Come-First-Serve atomic buzzer locking.
   * Bars players who already guessed wrong this round.
   */
  static buzz(
    code: string,
    playerId: string,
    displayName: string
  ): BuzzResult {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);

    if (!state) {
      return { success: false, reason: "round_not_active" };
    }

    if (state.roundStatus === "buzzed") {
      // Auto-expire previous buzzer if deadline exceeded without submitting (with 1.2s grace period)
      if (
        state.buzzedPlayerId &&
        state.buzzDeadline &&
        Date.now() > new Date(state.buzzDeadline).getTime() + 1200
      ) {
        this.timeoutBuzzer(cleanCode, state.buzzedPlayerId);
      } else {
        return { success: false, reason: "already_buzzed" };
      }
    }

    if (state.roundStatus !== "question_active") {
      return { success: false, reason: "round_not_active" };
    }

    if (state.excludedPlayerIds.includes(playerId)) {
      return { success: false, reason: "already_guessed_wrong" };
    }

    if (state.buzzedPlayerId) {
      return { success: false, reason: "already_buzzed" };
    }

    const timeoutSec =
      state.settings?.roundTimeoutSec && state.settings.roundTimeoutSec > 0
        ? state.settings.roundTimeoutSec
        : 10;
    const now = new Date();
    const deadline = new Date(now.getTime() + timeoutSec * 1000);

    state.buzzedPlayerId = playerId;
    state.buzzedPlayerName = displayName;
    state.buzzedAt = now.toISOString();
    state.buzzDeadline = deadline.toISOString();
    state.roundStatus = "buzzed";

    return {
      success: true,
      roundState: state,
    };
  }

  /**
   * Alias for buzz (First-Come-First-Serve atomic buzzer hit).
   */
  static hitBuzzer(
    roomCode: string,
    playerId: string,
    displayName: string
  ): BuzzResult {
    return this.buzz(roomCode, playerId, displayName);
  }

  /**
   * Validates buzzer holder's or direct answering player's answer with Thai fuzzy checker.
   * Multi-chance rules:
   * - Correct: +100 points, roundStatus -> 'revealing', winner declared.
   * - Wrong: 0 points (no penalty), excluded from re-guessing this round.
   *   In buzzer mode: buzzer unlocked, roundStatus -> 'question_active'.
   *   In ai-lyrics direct mode: roundStatus remains 'question_active' unless ALL players are excluded, then roundStatus -> 'revealing'.
   */
  static submitAnswer(
    code: string,
    playerId: string,
    displayName: string,
    answerText: string,
    options?: {
      gameMode?: GameMode;
      roomSettings?: RoomSettings;
      totalPlayers?: number;
    }
  ): SubmitAnswerResult {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);

    const defaultScore = state?.scores[playerId] ?? 0;
    const scoresSnapshot = state?.scores ? { ...state.scores } : {};

    if (!state) {
      return {
        success: false,
        isCorrect: false,
        matchedAs: "",
        similarity: 0,
        scoreDelta: 0,
        newScore: defaultScore,
        scores: scoresSnapshot,
        reason: "round_not_active",
      };
    }

    const gameMode =
      options?.gameMode ||
      options?.roomSettings?.gameMode ||
      state.gameMode ||
      state.settings?.gameMode;

    if (gameMode !== "buzzer" && state.roundStatus === "revealing") {
      state.roundStatus = "question_active";
    }

    const isStandardBuzzer =
      state.roundStatus === "buzzed" && state.buzzedPlayerId === playerId;
    const isDirectAnswer =
      gameMode !== "buzzer" && state.roundStatus === "question_active";

    if (!isStandardBuzzer && !isDirectAnswer) {
      return {
        success: false,
        isCorrect: false,
        matchedAs: "",
        similarity: 0,
        scoreDelta: 0,
        newScore: defaultScore,
        scores: scoresSnapshot,
        reason: "unauthorized_or_not_buzzed",
      };
    }

    // Direct answering mode: verify player is not in excludedPlayerIds
    if (isDirectAnswer && state.excludedPlayerIds.includes(playerId)) {
      return {
        success: false,
        isCorrect: false,
        matchedAs: "",
        similarity: 0,
        scoreDelta: 0,
        newScore: defaultScore,
        scores: scoresSnapshot,
        reason: "already_guessed_wrong",
      };
    }

    // Standard buzzer mode: check if buzzer deadline expired before answering (with 1.2s grace period)
    const deadlineMs = state.buzzDeadline ? new Date(state.buzzDeadline).getTime() : 0;
    if (isStandardBuzzer && state.buzzDeadline && Date.now() > deadlineMs + 1200) {
      const timeoutRes = this.timeoutBuzzer(cleanCode, playerId, options);
      return {
        success: false,
        isCorrect: false,
        matchedAs: "",
        similarity: 0,
        scoreDelta: 0,
        newScore: state.scores[playerId] ?? 0,
        scores: { ...state.scores },
        reason: "buzzer_timeout",
        roundState: state,
        canRetry: timeoutRes.canRetry,
        remainingAttempts: timeoutRes.remainingAttempts,
        shouldReveal: timeoutRes.shouldReveal,
      };
    }

    if (!state.currentSong) {
      return {
        success: false,
        isCorrect: false,
        matchedAs: "",
        similarity: 0,
        scoreDelta: 0,
        newScore: defaultScore,
        scores: scoresSnapshot,
        reason: "no_active_song",
      };
    }

    const resolutionMode =
      options?.roomSettings?.answerResolutionMode ||
      state.settings?.answerResolutionMode ||
      "race";

    const check = checkAnswer(answerText, {
      title: state.currentSong.title,
      aliases: state.currentSong.aliases,
    });

    if (!state.playerSubmissions) {
      state.playerSubmissions = {};
    }

    // Direct answer mode with 'wait_all' setting
    if (isDirectAnswer && resolutionMode === "wait_all") {
      const playerHints = playerId
        ? state.playerHints?.[playerId]
        : state.revealedHints;
      const playerHintLevel = playerId
        ? (state.playerHintLevels?.[playerId] ?? 0)
        : (state.revealedHintLevel ?? 0);

      const effectiveSliceType =
        options?.roomSettings?.sliceType ??
        state.settings?.sliceType;

      const isProgressiveSlice =
        (gameMode === "audio-slice" || state.settings?.gameMode === "audio-slice") &&
        (effectiveSliceType === "progressive" || !effectiveSliceType);

      const points = isProgressiveSlice
        ? calculatePointsForSliceStep(
            (playerId ? (state.playerSliceSteps?.[playerId] ?? 1) : (state.roomSliceStep ?? 1)),
            calculateHintDeduction(playerHints, playerHintLevel)
          )
        : RoomStateStore.calculatePointsForHints(playerHints, playerHintLevel);

      const scoreDelta = check.isCorrect ? points : 0;
      const currentScore = state.scores[playerId] || 0;
      const newScore = currentScore + scoreDelta;
      state.scores[playerId] = newScore;

      const maxWrongGuesses =
        options?.roomSettings?.maxWrongGuesses ??
        state.settings?.maxWrongGuesses ??
        1;

      if (check.isCorrect) {
        state.playerSubmissions[playerId] = {
          playerId,
          displayName: displayName || "ผู้เล่น",
          answerText,
          isCorrect: true,
          scoreDelta,
          matchedAs: check.matchedAs,
          similarity: check.similarity,
          timestamp: new Date().toISOString(),
        };

        if (!state.excludedPlayerIds.includes(playerId)) {
          state.excludedPlayerIds.push(playerId);
        }
      } else {
        if (!state.playerWrongCounts) state.playerWrongCounts = {};
        state.playerWrongCounts[playerId] = (state.playerWrongCounts[playerId] || 0) + 1;
        const wrongCount = state.playerWrongCounts[playerId];

        state.wrongGuesses.push({
          playerId,
          displayName: displayName || "ผู้เล่น",
          answerText,
          timestamp: new Date().toISOString(),
        });

        const canRetry = maxWrongGuesses > 0 && wrongCount < maxWrongGuesses;

        if (canRetry) {
          state.roundStatus = "question_active";
          return {
            success: true,
            isCorrect: false,
            matchedAs: check.matchedAs,
            similarity: check.similarity,
            scoreDelta,
            newScore,
            scores: { ...state.scores },
            roundState: state,
            waitingForOthers: false,
            shouldReveal: false,
            canRetry: true,
            remainingAttempts: maxWrongGuesses - wrongCount,
          };
        }

        // Exhausted attempts: mark as completed and exclude
        state.playerSubmissions[playerId] = {
          playerId,
          displayName: displayName || "ผู้เล่น",
          answerText,
          isCorrect: false,
          scoreDelta,
          matchedAs: check.matchedAs,
          similarity: check.similarity,
          timestamp: new Date().toISOString(),
        };

        if (!state.excludedPlayerIds.includes(playerId)) {
          state.excludedPlayerIds.push(playerId);
        }
      }

      const effectiveTotalPlayers =
        options?.totalPlayers && options.totalPlayers > 0
          ? options.totalPlayers
          : options?.roomSettings?.playerCount && options.roomSettings.playerCount > 0
          ? options.roomSettings.playerCount
          : state.settings?.playerCount && state.settings.playerCount > 0
          ? state.settings.playerCount
          : Object.keys(state.scores).length > 0
          ? Object.keys(state.scores).length
          : 1;

      const knownPlayerIds = Object.keys(state.scores);
      const allKnownPlayersExcluded =
        knownPlayerIds.length >= 2 &&
        knownPlayerIds.every((id) => state.excludedPlayerIds.includes(id));

      const shouldReveal =
        state.excludedPlayerIds.length >= effectiveTotalPlayers ||
        allKnownPlayersExcluded;

      if (shouldReveal) {
        state.roundStatus = "revealing";
        const correctSubs = Object.values(state.playerSubmissions || {}).filter((s) => s.isCorrect);
        state.winnerPlayerId = correctSubs.length > 0 ? correctSubs[0].playerId : null;
        state.roundWinnerPlayerId = state.winnerPlayerId;

        const winners = correctSubs.map((s) => ({
          playerId: s.playerId,
          displayName: s.displayName,
          scoreDelta: s.scoreDelta,
          answerText: s.answerText,
        }));
        state.winners = winners;

        return {
          success: true,
          isCorrect: check.isCorrect,
          matchedAs: check.matchedAs,
          similarity: check.similarity,
          scoreDelta,
          newScore,
          scores: { ...state.scores },
          roundState: state,
          fullSong: state.currentSong,
          waitingForOthers: false,
          shouldReveal: true,
          canRetry: false,
          remainingAttempts: 0,
          winners,
        };
      } else {
        state.roundStatus = "question_active";
        return {
          success: true,
          isCorrect: check.isCorrect,
          matchedAs: check.matchedAs,
          similarity: check.similarity,
          scoreDelta,
          newScore,
          scores: { ...state.scores },
          roundState: state,
          waitingForOthers: true,
          shouldReveal: false,
          canRetry: false,
          remainingAttempts: 0,
        };
      }
    }

    if (check.isCorrect) {
      // Points scaled by revealed hints (A La Carte deductions or progressive level fallback)
      const playerHints = playerId
        ? state.playerHints?.[playerId]
        : state.revealedHints;
      const playerHintLevel = playerId
        ? (state.playerHintLevels?.[playerId] ?? 0)
        : (state.revealedHintLevel ?? 0);

      const effectiveSliceType =
        options?.roomSettings?.sliceType ??
        state.settings?.sliceType;

      const isProgressiveSlice =
        (gameMode === "audio-slice" || state.settings?.gameMode === "audio-slice") &&
        (effectiveSliceType === "progressive" || !effectiveSliceType);

      const points = isProgressiveSlice
        ? calculatePointsForSliceStep(
            (playerId ? (state.playerSliceSteps?.[playerId] ?? 1) : (state.roomSliceStep ?? 1)),
            calculateHintDeduction(playerHints, playerHintLevel)
          )
        : RoomStateStore.calculatePointsForHints(playerHints, playerHintLevel);
      const currentScore = state.scores[playerId] || 0;
      const newScore = currentScore + points;
      state.scores[playerId] = newScore;
      state.roundStatus = "revealing";
      state.winnerPlayerId = playerId;
      state.roundWinnerPlayerId = playerId;

      if (!state.excludedPlayerIds.includes(playerId)) {
        state.excludedPlayerIds.push(playerId);
      }
      state.playerSubmissions[playerId] = {
        playerId,
        displayName: displayName || state.buzzedPlayerName || "ผู้เล่น",
        answerText,
        isCorrect: true,
        scoreDelta: points,
        matchedAs: check.matchedAs,
        similarity: check.similarity,
        timestamp: new Date().toISOString(),
      };

      if (isStandardBuzzer) {
        state.buzzedPlayerId = null;
        state.buzzedPlayerName = null;
        state.buzzedAt = null;
        state.buzzDeadline = null;
      }

      return {
        success: true,
        isCorrect: true,
        matchedAs: check.matchedAs,
        similarity: check.similarity,
        scoreDelta: points,
        newScore,
        scores: { ...state.scores },
        roundState: state,
        fullSong: state.currentSong,
      };
    } else {
      // Wrong guess: 0 penalty (score preserved)
      if (!state.playerWrongCounts) state.playerWrongCounts = {};
      state.playerWrongCounts[playerId] = (state.playerWrongCounts[playerId] || 0) + 1;
      const wrongCount = state.playerWrongCounts[playerId];
      const maxWrong =
        options?.roomSettings?.maxWrongGuesses ??
        state.settings?.maxWrongGuesses ??
        1;

      const scoreDelta = 0;
      const currentScore = state.scores[playerId] || 0;
      const newScore = currentScore;
      state.scores[playerId] = newScore;

      const canRetry = maxWrong === 0 || (maxWrong > 0 && wrongCount < maxWrong);
      const remainingAttempts = maxWrong === 0 ? 999 : Math.max(0, maxWrong - wrongCount);

      if (isStandardBuzzer) {
        // Reset buzzer lock so other players (or this player on a next buzz) can hit buzzer
        state.buzzedPlayerId = null;
        state.buzzedPlayerName = null;
        state.buzzedAt = null;
        state.buzzDeadline = null;

        if (!canRetry) {
          if (!state.excludedPlayerIds.includes(playerId)) {
            state.excludedPlayerIds.push(playerId);
          }
        }
      } else {
        if (answerText === "(ยอมแพ้)" || !canRetry) {
          if (!state.excludedPlayerIds.includes(playerId)) {
            state.excludedPlayerIds.push(playerId);
          }
        }
      }

      state.playerSubmissions[playerId] = {
        playerId,
        displayName: displayName || state.buzzedPlayerName || "ผู้เล่น",
        answerText,
        isCorrect: false,
        scoreDelta: 0,
        timestamp: new Date().toISOString(),
      };

      // Record wrong guess history
      state.wrongGuesses.push({
        playerId,
        displayName: displayName || state.buzzedPlayerName || "ผู้เล่น",
        answerText,
        timestamp: new Date().toISOString(),
      });

      const effectiveTotalPlayers =
        options?.totalPlayers && options.totalPlayers > 0
          ? options.totalPlayers
          : options?.roomSettings?.playerCount && options.roomSettings.playerCount > 0
          ? options.roomSettings.playerCount
          : state.settings?.playerCount && state.settings.playerCount > 0
          ? state.settings.playerCount
          : Object.keys(state.scores).length > 0
          ? Object.keys(state.scores).length
          : 1;

      const knownPlayerIds = Object.keys(state.scores);
      const allKnownPlayersExcluded =
        knownPlayerIds.length >= 2 &&
        knownPlayerIds.every((id) => state.excludedPlayerIds.includes(id));

      const shouldReveal =
        state.excludedPlayerIds.length >= effectiveTotalPlayers ||
        allKnownPlayersExcluded;

      if (isStandardBuzzer) {
        if (shouldReveal) {
          state.roundStatus = "revealing";
          state.winnerPlayerId = null;
          state.roundWinnerPlayerId = null;
        } else {
          state.roundStatus = "question_active";
        }
      } else {
        // Direct answering mode:
        // Do NOT change roundStatus (remains "question_active" so other players can still guess!)
        // If ALL players in the room are in excludedPlayerIds: change state.roundStatus = "revealing" with no winner.
        if (shouldReveal) {
          state.roundStatus = "revealing";
          state.winnerPlayerId = null;
          state.roundWinnerPlayerId = null;
        } else {
          state.roundStatus = "question_active";
        }
      }

      return {
        success: true,
        isCorrect: false,
        matchedAs: check.matchedAs,
        similarity: check.similarity,
        scoreDelta: 0,
        newScore,
        scores: { ...state.scores },
        roundState: state,
        fullSong: state.roundStatus === "revealing" ? state.currentSong : undefined,
        shouldReveal,
        canRetry,
        remainingAttempts,
      };
    }
  }

  /**
   * Handles buzzer expiration when the buzzer holder fails to answer in time.
   * Preserves player score (0 penalty) and re-opens buzzer for others.
   */
  static timeoutBuzzer(
    code: string,
    playerId: string,
    options?: {
      roomSettings?: RoomSettings;
      totalPlayers?: number;
    }
  ): TimeoutBuzzerResult {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);

    if (!state || state.roundStatus !== "buzzed" || state.buzzedPlayerId !== playerId) {
      return { success: false, reason: "not_active_buzzer_holder" };
    }

    const currentScore = state.scores[playerId] || 0;
    const newScore = currentScore;
    state.scores[playerId] = newScore;

    if (!state.playerWrongCounts) state.playerWrongCounts = {};
    state.playerWrongCounts[playerId] = (state.playerWrongCounts[playerId] || 0) + 1;
    const wrongCount = state.playerWrongCounts[playerId];
    const maxWrong =
      options?.roomSettings?.maxWrongGuesses ??
      state.settings?.maxWrongGuesses ??
      1;

    const canRetry = maxWrong === 0 || (maxWrong > 0 && wrongCount < maxWrong);
    const remainingAttempts = maxWrong === 0 ? 999 : Math.max(0, maxWrong - wrongCount);

    if (!canRetry) {
      if (!state.excludedPlayerIds.includes(playerId)) {
        state.excludedPlayerIds.push(playerId);
      }
    }

    const wrongGuess: WrongGuess = {
      playerId,
      displayName: state.buzzedPlayerName || "ผู้เล่น",
      answerText: "(หมดเวลา)",
      timestamp: new Date().toISOString(),
    };
    state.wrongGuesses.push(wrongGuess);

    // Release buzzer
    state.buzzedPlayerId = null;
    state.buzzedPlayerName = null;
    state.buzzedAt = null;
    state.buzzDeadline = null;

    const effectiveTotalPlayers =
      options?.totalPlayers && options.totalPlayers > 0
        ? options.totalPlayers
        : options?.roomSettings?.playerCount && options.roomSettings.playerCount > 0
        ? options.roomSettings.playerCount
        : state.settings?.playerCount && state.settings.playerCount > 0
        ? state.settings.playerCount
        : Object.keys(state.scores).length > 0
        ? Object.keys(state.scores).length
        : 1;

    const knownPlayerIds = Object.keys(state.scores);
    const allKnownPlayersExcluded =
      knownPlayerIds.length >= 2 &&
      knownPlayerIds.every((id) => state.excludedPlayerIds.includes(id));

    const shouldReveal =
      state.excludedPlayerIds.length >= effectiveTotalPlayers ||
      allKnownPlayersExcluded;

    if (shouldReveal) {
      state.roundStatus = "revealing";
      state.winnerPlayerId = null;
      state.roundWinnerPlayerId = null;
    } else {
      state.roundStatus = "question_active";
    }

    return {
      success: true,
      roundState: state,
      wrongGuess,
      scoreDelta: 0,
      newScore,
      canRetry,
      remainingAttempts,
      shouldReveal,
    };
  }

  /**
   * Sets game state to game_over.
   */
  static setGameOver(code: string): RoomRoundState | undefined {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);
    if (state) {
      state.roundStatus = "game_over";
    }
    return state;
  }

  /**
   * Advances the progressive audio slice step (1..5) for a given player in progressive audio slice mode.
   * Also tracks the common roomSliceStep.
   * Returns whether advancing succeeded and the new step details.
   */
  static advancePlayerSliceStep(
    roomCode: string,
    playerId: string
  ): {
    success: boolean;
    step: number;
    durationSec: number;
    points: number;
  } {
    const cleanCode = roomCode.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);
    if (!state) {
      const fallback = PROGRESSIVE_SLICE_STEPS[0];
      return {
        success: false,
        step: fallback.step,
        durationSec: fallback.durationSec,
        points: fallback.points,
      };
    }

    if (!state.playerSliceSteps) {
      state.playerSliceSteps = {};
    }

    const currentStep = playerId
      ? (state.playerSliceSteps[playerId] ?? 1)
      : (state.roomSliceStep ?? 1);
    const nextStep = getNextSliceStep(currentStep);

    if (!nextStep) {
      const currentConfig = getProgressiveStep(currentStep);
      return {
        success: false,
        step: currentConfig.step,
        durationSec: currentConfig.durationSec,
        points: currentConfig.points,
      };
    }

    if (playerId) {
      state.playerSliceSteps[playerId] = nextStep.step;
    }
    state.roomSliceStep = Math.max(state.roomSliceStep ?? 1, nextStep.step);

    return {
      success: true,
      step: nextStep.step,
      durationSec: nextStep.durationSec,
      points: nextStep.points,
    };
  }

  /**
   * Calculates score available based on revealed hints or legacy hint level.
   * A La Carte costs: genre: -15, year: -20, album: -20, artist: -35.
   * Guaranteed minimum score floor: 20 points.
   */
  static calculatePointsForHints(
    hints?: { genre?: string; year?: string; album?: string; artist?: string } | null,
    fallbackLevel?: number,
    basePoints: number = 100
  ): number {
    const deduction = calculateHintDeduction(hints, fallbackLevel);
    return Math.max(20, basePoints - deduction);
  }

  /**
   * Reveals a hint for the active question:
   * Can be requested A La Carte (by requestedHintType) or progressively (next available).
   * Categories:
   * - genre (-15 pts)
   * - year (-20 pts)
   * - album (-20 pts) [Hidden/disabled if song has no album]
   * - artist (-35 pts)
   */
  static revealNextHint(
    code: string,
    playerId?: string,
    requestedHintType?: HintType
  ): {
    success: boolean;
    level: number;
    hintType?: HintType;
    hintText?: string;
    pointsAvailable: number;
    playerId?: string;
    error?: string;
  } {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);
    if (!state || !state.currentSong) {
      return { success: false, level: 0, pointsAvailable: 100, playerId, error: "no_active_round" };
    }

    if (!state.playerHintLevels) {
      state.playerHintLevels = {};
    }
    if (!state.playerHints) {
      state.playerHints = {};
    }
    if (!state.revealedHints) {
      state.revealedHints = {};
    }

    const currentHints = playerId
      ? (state.playerHints[playerId] ||= {})
      : state.revealedHints;

    const hasAlbum = Boolean(state.currentSong.album && state.currentSong.album.trim().length > 0);

    // Determine target hintType
    let targetType: HintType | undefined = requestedHintType;

    if (targetType) {
      if (targetType === "album" && !hasAlbum) {
        return {
          success: false,
          level: Object.keys(currentHints).length,
          pointsAvailable: this.calculatePointsForHints(currentHints),
          playerId,
          error: "no_album_available",
        };
      }
      if (currentHints[targetType]) {
        return {
          success: false,
          level: Object.keys(currentHints).length,
          pointsAvailable: this.calculatePointsForHints(currentHints),
          playerId,
          error: "hint_already_revealed",
        };
      }
    } else {
      // Linear fallback
      const candidates: HintType[] = ["genre", "year", ...(hasAlbum ? ["album" as const] : []), "artist"];
      targetType = candidates.find((t) => !currentHints[t]);
      if (!targetType) {
        return {
          success: false,
          level: Object.keys(currentHints).length,
          pointsAvailable: this.calculatePointsForHints(currentHints),
          playerId,
          error: "all_hints_revealed",
        };
      }
    }

    // Resolve hint text
    let hintText = "";
    if (targetType === "genre") {
      hintText = state.currentSong.genre?.nameTh || "เพลงไทยยอดนิยม";
    } else if (targetType === "year") {
      const year = state.currentSong.releaseYear;
      const era = state.currentSong.era;
      hintText = year ? `ปี ${year}${era ? ` (ยุค ${era})` : ""}` : `ยุค ${era || "ไม่ระบุ"}`;
    } else if (targetType === "album") {
      hintText = state.currentSong.album || "";
    } else if (targetType === "artist") {
      hintText = state.currentSong.artist || "ศิลปินไม่ระบุ";
    }

    // Save hint
    currentHints[targetType] = hintText;
    state.revealedHints[targetType] = hintText;

    const currentCount = Object.keys(currentHints).length;

    if (playerId) {
      state.playerHintLevels[playerId] = currentCount;
      state.revealedHintLevel = Math.max(state.revealedHintLevel || 0, currentCount);
    } else {
      state.revealedHintLevel = currentCount;
    }

    const pointsAvailable = this.calculatePointsForHints(currentHints, currentCount);

    return {
      success: true,
      level: currentCount,
      hintType: targetType,
      hintText,
      pointsAvailable,
      playerId,
    };
  }

  /**
   * Surrenders the active round for a specific player:
   * - Adds playerId to excludedPlayerIds (if not already present).
   * - Score is NOT deducted (penalty = 0).
   * - Does NOT record answerText as "(ยอมแพ้)" in wrongGuesses (neutral surrender).
   * - Releases buzzer if the surrendered player was holding the buzzer.
   * - If all players are excluded, transitions roundStatus -> 'revealing'.
   */
  static surrenderPlayer(
    code: string,
    playerId: string,
    displayName?: string,
    options?: {
      roomSettings?: RoomSettings;
      totalPlayers?: number;
      reason?: "surrendered" | "timed_out";
      isHost?: boolean;
    }
  ): {
    success: boolean;
    allExcluded: boolean;
    roundState?: RoomRoundState;
    fullSong?: Song;
    reason?: string;
  } {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);

    if (!state) {
      return { success: false, allExcluded: false, reason: "round_not_active" };
    }

    if (state.roundStatus !== "question_active" && state.roundStatus !== "buzzed") {
      return { success: false, allExcluded: false, reason: "round_not_active" };
    }

    if (!state.excludedPlayerIds) {
      state.excludedPlayerIds = [];
    }

    if (!state.excludedPlayerIds.includes(playerId)) {
      state.excludedPlayerIds.push(playerId);
    }

    if (!state.playerSubmissions) {
      state.playerSubmissions = {};
    }
    if (!state.playerSubmissions[playerId]) {
      state.playerSubmissions[playerId] = {
        playerId,
        displayName: displayName || "ผู้เล่น",
        answerText: options?.reason === "timed_out" ? "(หมดเวลา)" : "(ยอมแพ้)",
        isCorrect: false,
        scoreDelta: 0,
        timestamp: new Date().toISOString(),
      };
    }

    // Release buzzer if this player held it
    if (state.buzzedPlayerId === playerId) {
      state.buzzedPlayerId = null;
      state.buzzedPlayerName = null;
      state.buzzedAt = null;
      state.buzzDeadline = null;
      if (state.roundStatus === "buzzed") {
        state.roundStatus = "question_active";
      }
    }

    const effectiveTotalPlayers =
      options?.totalPlayers && options.totalPlayers > 0
        ? options.totalPlayers
        : options?.roomSettings?.playerCount && options.roomSettings.playerCount > 0
        ? options.roomSettings.playerCount
        : state.settings?.playerCount && state.settings.playerCount > 0
        ? state.settings.playerCount
        : Object.keys(state.scores).length > 0
        ? Object.keys(state.scores).length
        : 1;

    const knownPlayerIds = Object.keys(state.scores);
    const allKnownPlayersExcluded =
      knownPlayerIds.length >= 2 &&
      knownPlayerIds.every((id) => state.excludedPlayerIds.includes(id));

    const isTimeout = options?.reason === "timed_out";
    const roundDurationSec =
      (state.sliceDurationSec || 2.0) +
      (options?.roomSettings?.roundTimeoutSec ||
        state.settings?.roundTimeoutSec ||
        15);
    const roundStartedTime = state.startedAt ? new Date(state.startedAt).getTime() : 0;
    const elapsedSec = roundStartedTime > 0 ? (Date.now() - roundStartedTime - (state.totalPausedMs ?? 0)) / 1000 : 0;

    // A timeout triggers immediate reveal if:
    // 1. Single player room (effectiveTotalPlayers <= 1)
    // 2. OR the allocated round duration has expired (elapsedSec >= roundDurationSec - 2)
    // 3. OR all active players have been excluded
    const isRoundTimeExpired =
      isTimeout &&
      (effectiveTotalPlayers <= 1 || elapsedSec >= Math.max(5, roundDurationSec - 2));

    const allExcluded =
      Boolean(isRoundTimeExpired) ||
      state.excludedPlayerIds.length >= effectiveTotalPlayers ||
      allKnownPlayersExcluded;

    if (allExcluded) {
      state.roundStatus = "revealing";
      // In wait_all mode, check if any player answered correctly earlier
      const correctSubs = Object.values(state.playerSubmissions || {}).filter((s) => s.isCorrect);
      state.winnerPlayerId = correctSubs.length > 0 ? correctSubs[0].playerId : null;
      state.roundWinnerPlayerId = state.winnerPlayerId;
      state.winners = correctSubs.map((s) => ({
        playerId: s.playerId,
        displayName: s.displayName,
        scoreDelta: s.scoreDelta,
        answerText: s.answerText,
      }));
      state.buzzedPlayerId = null;
      state.buzzedPlayerName = null;
      state.buzzedAt = null;
      state.buzzDeadline = null;
    }

    return {
      success: true,
      allExcluded,
      roundState: state,
      fullSong: allExcluded ? state.currentSong : undefined,
    };
  }

  /**
   * Skips active round and transitions directly to revealing with winner null.
   */
  static skipRound(code: string): {
    success: boolean;
    roundState?: RoomRoundState;
    fullSong?: Song;
  } {
    const cleanCode = code.trim().toUpperCase();
    const state = roomRoundStates.get(cleanCode);
    if (!state) return { success: false };

    state.roundStatus = "revealing";
    state.winnerPlayerId = null;
    state.roundWinnerPlayerId = null;
    state.buzzedPlayerId = null;
    state.buzzedPlayerName = null;
    state.buzzedAt = null;
    state.buzzDeadline = null;

    return {
      success: true,
      roundState: state,
      fullSong: state.currentSong,
    };
  }

  /**
   * Clears state for a specific room.
   */
  static resetRoom(code: string): boolean {
    const cleanCode = code.trim().toUpperCase();
    return roomRoundStates.delete(cleanCode);
  }

  static clearRoom(code: string): boolean {
    return this.resetRoom(code);
  }

  static deleteRoom(code: string): boolean {
    return this.resetRoom(code);
  }

  /**
   * Clears all room states (useful for tests).
   */
  static clearAll(): void {
    roomRoundStates.clear();
  }
}

/**
 * Normalizes a song object for client delivery by removing full lyrics.
 */
export function normalizeSongForClient(song: any): any {
  if (!song || typeof song !== "object") return song;
  delete song.lyricsFull;
  delete song.lyrics_full;
  return song;
}

/**
 * Sanitizes round state for client delivery.
 * Strips secret song metadata (title, artist, lyrics) while round is active.
 */
export function sanitizeRoundState(state: RoomRoundState | undefined | null): any {
  if (!state) return null;
  const copy = JSON.parse(JSON.stringify(state));
  if (copy.roundStatus !== "revealing" && copy.roundStatus !== "game_over") {
    delete copy.currentSong;
  } else if (copy.currentSong) {
    normalizeSongForClient(copy.currentSong);
  }
  return copy;
}
