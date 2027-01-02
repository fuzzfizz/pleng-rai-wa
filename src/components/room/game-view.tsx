"use client";

// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Game View Component
// Main in-game arena view coordinating Audio/TTS playback, FCFS buzzer duel,
// answer modal, wrong guess alert banner, and round reveal card
// ==========================================

import { animateChoice, revealSuggestion } from "./answer-interactions";
import { useAnswerViewport } from "@/hooks/use-answer-viewport";
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Volume2,
  VolumeX,
  LogOut,
  Trophy,
  Crown,
  Music,
  Sparkles,
  Zap,
  Radio,
  Bot,
  Search,
  Send,
  Loader2,
  Lightbulb,
  Tag,
  Calendar,
  Disc3,
  UserCheck,
  Flag,
  RotateCcw,
  Play,
  Pause,
  Clock,
  Users,
} from "lucide-react";
import type { useRoomRealtime } from "@/hooks/use-room-realtime";
import type { Song, GameMode, Player, HintType } from "@/types";
import { ttsReader } from "@/lib/tts-reader";
import { searchSongAutocomplete } from "@/lib/answer-checker";
import { soundEffects } from "@/lib/sound-effects";
import {
  PROGRESSIVE_SLICE_STEPS,
  getProgressiveStep,
  calculatePointsForSliceStep,
} from "@/lib/audio-slice-utils";
import { BuzzerButton, resolveBuzzerStatus } from "./buzzer-button";
import { AnswerModal } from "./answer-modal";
import { WrongGuessBanner } from "./wrong-guess-banner";
import { RoundRevealCard } from "./round-reveal-card";
import { VinylRecord } from "@/components/common/vinyl-record";
import { RoomPause, useQuestionCountdown, questionElapsedMs } from "./room-pause";
import { TranslatedLyricsTeleprompter } from "./translated-lyrics-teleprompter";
import { HintSelectModal } from "./hint-select-modal";
import { getDeterministicAvatar } from "./player-card";
import { getMasterVolume, isMasterMuted, subscribeMasterVolume } from "@/lib/audio-volume";
import { SettingsMenu } from "@/components/common/settings-menu";
import { DEMO_SONGS } from "@/lib/constants/demo-songs";
import { loadPublicSongLibrary } from "@/lib/services/song-library-cache";

export interface GameViewProps {
  roomRealtime: ReturnType<typeof useRoomRealtime>;
  songLibrary?: Song[];
  onLeaveRoom?: () => void;
  onSkipRound?: () => Promise<boolean>;
  onBackToLobby?: () => void;
}

/**
 * Returns Thai display label for GameMode.
 */
export function getGameModeLabel(mode: GameMode): string {
  switch (mode) {
    case "buzzer":
      return "โหมด แย่งกดกริ่ง";
    case "ai-lyrics":
      return "โหมด AI อ่านเนื้อเพลง";
    case "translated-lyrics":
      return "โหมด แปลไทย-อังกฤษ (Google Karaoke)";
    case "audio-slice":
    default:
      return "โหมด ตัดเสียงเสี้ยววินาที";
  }
}

/**
 * Determines whether a game mode uses direct answer typing instead of the buzzer button.
 */
export function isDirectInputMode(mode: GameMode): boolean {
  return mode !== "buzzer";
}

/**
 * Determines whether the audio snippet should loop automatically.
 * Songs play continuously or single slice without looping.
 */
export function shouldLoopAudio(mode: GameMode): boolean {
  return false;
}

/**
 * Replays audio from the beginning (currentTime = 0).
 */
export function replayAudio(
  audioEl: HTMLAudioElement | null,
  setIsAudioPlaying?: (playing: boolean) => void
): boolean {
  if (!audioEl) return false;
  audioEl.currentTime = 0;
  audioEl.volume = getMasterVolume();
  audioEl.muted = isMasterMuted() || audioEl.volume === 0;
  try {
    const playPromise = audioEl.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((err) => {
        if (err?.name === "AbortError") return;
        console.warn("[GameView] Audio replay error:", err);
        setIsAudioPlaying?.(false);
      });
    }
  } catch (err) {
    console.warn("[GameView] Audio replay sync error:", err);
    setIsAudioPlaying?.(false);
  }
  setIsAudioPlaying?.(true);
  return true;
}

/**
 * Toggles playback: pauses if currently playing, or replays from start if stopped/ended.
 */
export function toggleOrReplayAudio(
  audioEl: HTMLAudioElement | null,
  isPlaying: boolean,
  setIsAudioPlaying?: (playing: boolean) => void
): boolean {
  if (!audioEl) return false;
  if (isPlaying) {
    audioEl.pause();
    setIsAudioPlaying?.(false);
    return false;
  }
  return replayAudio(audioEl, setIsAudioPlaying);
}

/**
 * Builds a progressive slice URL for a given duration while preserving id and start params.
 */
export function buildProgressiveSliceUrl(
  baseSliceUrl: string | undefined | null,
  durationSec: number
): string | null {
  if (!baseSliceUrl || typeof baseSliceUrl !== "string") return null;
  try {
    const isAbsolute = /^https?:\/\//i.test(baseSliceUrl);
    const parsed = new URL(baseSliceUrl, "http://localhost");
    const id = parsed.searchParams.get("id");
    if (!id) return null;
    parsed.searchParams.set("duration", String(durationSec));
    if (isAbsolute) {
      return parsed.toString();
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Calculates remaining playback seconds for audio slice preview.
 */
export function calculateSliceRemainingTime(
  currentTime: number,
  durationSec: number
): number {
  if (typeof durationSec !== "number" || isNaN(durationSec) || durationSec <= 0) {
    return 0;
  }
  const curr = typeof currentTime === "number" && !isNaN(currentTime) && currentTime >= 0 ? currentTime : 0;
  return Math.max(0, durationSec - curr);
}

/**
 * Determines whether the player is allowed to submit an answer this round.
 */
export function canSubmitAnswer(isExcludedFromBuzz: boolean): boolean {
  return !isExcludedFromBuzz;
}

/**
 * Calculates score delta available for a player based on their hint level or revealed hints.
 * Progressive hints fallback: 0 = 100, 1 = 75, 2 = 50, 3 = 25.
 * A La Carte hints: genre: -15, year: -20, album: -20, artist: -35. Guaranteed min floor: 20 pts.
 */
export function calculatePointsAvailable(
  hintLevelOrHints: number | { genre?: any; year?: any; album?: any; artist?: any }
): number {
  if (typeof hintLevelOrHints === "number") {
    if (hintLevelOrHints <= 0) return 100;
    if (hintLevelOrHints === 1) return 75;
    if (hintLevelOrHints === 2) return 50;
    return 25;
  }
  if (hintLevelOrHints && typeof hintLevelOrHints === "object") {
    let deduction = 0;
    if (hintLevelOrHints.genre) deduction += 15;
    if (hintLevelOrHints.year) deduction += 20;
    if (hintLevelOrHints.album) deduction += 20;
    if (hintLevelOrHints.artist) deduction += 35;
    return Math.max(20, 100 - deduction);
  }
  return 100;
}

/**
 * Resolves the active hint level for a specific player.
 * Checks playerHintLevels first, falls back to room revealedHints level, or defaults to 0.
 */
export function resolvePlayerHintLevel(
  playerId?: string | null,
  playerHintLevels?: Record<string, number>,
  roomRevealedLevel?: number
): number {
  if (playerId && playerHintLevels && typeof playerHintLevels[playerId] === "number") {
    return playerHintLevels[playerId];
  }
  return 0;
}

/**
 * Determines whether the hint button should be visible.
 * Visible for ANY player (host or non-host) as long as status is "question_active"
 * and the player has not yet unlocked all available hints.
 */
export function shouldShowHintButton(
  hintLevelOrHints: number | { genre?: any; year?: any; album?: any; artist?: any },
  status: string,
  hasAlbum: boolean = false
): boolean {
  if (status !== "question_active") return false;
  if (typeof hintLevelOrHints === "number") {
    return hintLevelOrHints < 3;
  }
  if (hintLevelOrHints && typeof hintLevelOrHints === "object") {
    const totalPossible = hasAlbum ? 4 : 3;
    const count = ["genre", "year", hasAlbum ? "album" : null, "artist"]
      .filter(Boolean)
      .filter((k) => !!hintLevelOrHints[k as keyof typeof hintLevelOrHints]).length;
    return count < totalPossible;
  }
  return true;
}

/**
 * Determines whether the surrender / skip button should be displayed.
 * Visible for all players when status is "question_active" or "buzzed".
 */
export function shouldShowSurrenderButton(status: string): boolean {
  return status === "question_active" || status === "buzzed";
}

/**
 * Returns the button label and action type for surrender/skip.
 * Host & non-host alike surrender this round; round only advances when all players surrender or guess wrong.
 */
export function getSurrenderButtonConfig(isHost: boolean) {
  return {
    label: "ยอมแพ้ข้อนี้",
    actionType: "surrender_player" as const,
    tooltip: "ยอมแพ้ข้อนี้ (รอเล่นข้อถัดไปหรือรอคนอื่นตอบครบ)",
  };
}

/**
 * Executes the surrender action.
 */
export async function executeSurrender({
  isHost,
  skipRound,
  surrender,
  onSkipRound,
  reason = "surrendered",
}: {
  isHost: boolean;
  skipRound?: () => Promise<boolean>;
  surrender?: (reason?: "surrendered" | "timed_out") => Promise<{ success: boolean; error?: string }>;
  onSkipRound?: () => Promise<boolean>;
  reason?: "surrendered" | "timed_out";
}): Promise<{ success: boolean; error?: string }> {
  if (surrender) {
    return surrender(reason);
  }
  if (isHost && onSkipRound) {
    const ok = await onSkipRound();
    return { success: ok };
  }
  if (isHost && skipRound) {
    const ok = await skipRound();
    return { success: ok };
  }
  return { success: false, error: "no_surrender_handler" };
}

/**
 * Determines whether the "Return to Lobby" button should be displayed for a player.
 * Only the room host can cancel/abort a game and return everyone to the lobby.
 */
export function shouldShowReturnToLobbyButton(isHost: boolean): boolean {
  return Boolean(isHost);
}

/**
 * Returns labels and descriptions for the abort game confirmation modal.
 */
export function getAbortModalTexts() {
  return {
    title: "ยกเลิกเกมและกลับสู่ล็อบบี้?",
    description:
      "คุณต้องการยกเลิกเกมรอบนี้และพาทุกคนกลับไปที่หน้า Lobby หรือไม่? (คะแนนในรอบปัจจุบันจะถูกรีเซ็ต)",
    cancelLabel: "เล่นต่อ",
    confirmLabel: "ยืนยันกลับล็อบบี้",
  };
}

/**
 * Executes resetting room to lobby.
 */
export async function executeResetToLobby(
  resetToLobbyFn?: (options?: { reason?: string }) => Promise<{ success: boolean; error?: string }>,
  options?: { reason?: string }
): Promise<{ success: boolean; error?: string }> {
  if (!resetToLobbyFn) {
    return { success: false, error: "no_reset_handler" };
  }
  return await resetToLobbyFn(options);
}

export interface WaitAllPlayerStatusResult {
  submittedPlayers: Player[];
  pendingPlayers: Player[];
  summaryText: string;
}

/**
 * Resolves submitted and pending players in wait_all resolution mode,
 * taking into account roomRealtime.excludedPlayerIds and personal submitted_waiting state.
 */
export function getWaitAllPlayerStatus(
  players: Player[] = [],
  excludedPlayerIds: string[] = [],
  myPlayerId?: string | null,
  myExclusionReason?: string | null
): WaitAllPlayerStatusResult {
  const isSubmitted = (p: Player) => {
    if (excludedPlayerIds.includes(p.id)) return true;
    if (myPlayerId && p.id === myPlayerId && myExclusionReason === "submitted_waiting") {
      return true;
    }
    return false;
  };

  const submittedPlayers = players.filter(isSubmitted);
  const pendingPlayers = players.filter((p) => !isSubmitted(p));

  let summaryText = "";
  if (pendingPlayers.length > 0) {
    const names = pendingPlayers.map((p) => p.displayName).join(", ");
    summaryText = `กำลังรออีก ${pendingPlayers.length} คน: ${names}`;
  } else {
    summaryText = "ทุกคนตอบครบแล้ว กำลังประมวลผล...";
  }

  return {
    submittedPlayers,
    pendingPlayers,
    summaryText,
  };
}

export function GameView({
  roomRealtime,
  songLibrary = [],
  onLeaveRoom,
  onSkipRound,
  onBackToLobby,
}: GameViewProps): React.JSX.Element {
  const {
    roomCode,
    status,
    currentRound,
    totalRounds,
    gameMode,
    room,
    activeQuestion,
    buzzedPlayer,
    isMyBuzz,
    isExcludedFromBuzz,
    revealedSong,
    roundWinner,
    lastWrongGuess,
    wrongGuesses = [],
    players,
    myPlayer,
    isHost,
    isMuted,
    isAudioPlaying: realtimeIsAudioPlaying,
    setIsAudioPlaying: realtimeSetIsAudioPlaying,
    revealedHints,
    playerHintLevels,
    excludedPlayerIds = [],
    buzz,
    submitAnswer,
    nextRound,
    skipRound,
    surrender,
    resetToLobby,
    requestHint,
    toggleMute,
    playAudio,
    pauseAudio,
  } = roomRealtime;

  const isPaused = Boolean(roomRealtime.pausedAt);
  const cleanCode = (roomCode || "").trim().toUpperCase();

  const myHintLevel = resolvePlayerHintLevel(
    myPlayer?.id,
    playerHintLevels,
    revealedHints?.level
  );
  const surrenderButtonConfig = getSurrenderButtonConfig(isHost);

  // Hints resolution strictly per player
  const myPlayerHints =
    myPlayer?.id && roomRealtime.playerHints ? roomRealtime.playerHints[myPlayer.id] : undefined;
  const myHints = myPlayerHints || (myHintLevel > 0 ? revealedHints : undefined);

  // Progressive Audio Slice Mode: step tracking & custom URL override
  const isProgressiveSlice =
    gameMode === "audio-slice" &&
    (room?.settings?.sliceType === "progressive" ||
      roomRealtime.room?.settings?.sliceType === "progressive" ||
      !room?.settings?.sliceType);

  const [mySliceStep, setMySliceStep] = useState<number>(1);
  const [customSliceUrl, setCustomSliceUrl] = useState<string | null>(null);
  const [isExpandingSlice, setIsExpandingSlice] = useState<boolean>(false);

  const currentStepConfig = getProgressiveStep(mySliceStep);
  const effectiveSliceUrl = customSliceUrl || activeQuestion?.sliceUrl;

  const hintDeduction = useMemo(() => {
    let deduction = 0;
    if (myHints && typeof myHints === "object") {
      if (myHints.genre) deduction += 15;
      if (myHints.year) deduction += 20;
      if (myHints.album) deduction += 20;
      if (myHints.artist) deduction += 35;
    }
    return deduction;
  }, [myHints]);

  const pointsAvailable = isProgressiveSlice
    ? calculatePointsForSliceStep(mySliceStep, hintDeduction)
    : calculatePointsAvailable(myHints || myHintLevel);

  const [isHintModalOpen, setIsHintModalOpen] = useState(false);

  // Fallback song library fetch if not supplied by parent or if only demo songs passed
  const [internalSongs, setInternalSongs] = useState<Song[]>(
    songLibrary && songLibrary.length > 0 ? songLibrary : DEMO_SONGS
  );

  useEffect(() => {
    if (songLibrary && songLibrary.length > 0) {
      setInternalSongs(songLibrary);
      return;
    }
    let isMounted = true;
    loadPublicSongLibrary()
      .then((songs) => {
        if (isMounted && Array.isArray(songs) && songs.length > 0) {
          setInternalSongs(songs);
        }
      })
      .catch((err) => console.warn("[GameView] Public songs fetch failed:", err));
    return () => {
      isMounted = false;
    };
  }, [songLibrary]);

  const effectiveSongLibrary =
    songLibrary && songLibrary.length > 0
      ? songLibrary
      : internalSongs && internalSongs.length > 0
      ? internalSongs
      : DEMO_SONGS;

  // Answer countdown timer (0 = unlimited time)
  const rawTimeoutSec =
    roomRealtime.room?.settings?.roundTimeoutSec ??
    roomRealtime.room?.settings?.answerTimeLimit ??
    15;
  const isUnlimitedTimeout = rawTimeoutSec === 0;
  const answerTimeLimit = isUnlimitedTimeout ? 0 : rawTimeoutSec;

  const answerInputMode = roomRealtime.room?.settings?.answerInputMode || "autocomplete";

  const [firstPlayEndMs, setFirstPlayEndMs] = useState<number | null>(null);
  const countdownRemaining = useQuestionCountdown(
    roomRealtime,
    !isUnlimitedTimeout && (gameMode === "buzzer" || answerInputMode === "multiple-choice"),
    answerTimeLimit,
    answerInputMode === "multiple-choice" ? 0 : firstPlayEndMs ?? ((activeQuestion?.durationSec || 2) + 1.5) * 1000
  );
  const [sliceCurrentTime, setSliceCurrentTime] = useState<number>(0);
  const [myExclusionReason, setMyExclusionReason] = useState<
    "surrendered" | "timed_out" | "wrong_guess" | "submitted_waiting" | null
  >(null);
  const [playerAttemptResult, setPlayerAttemptResult] = useState<
    "correct" | "wrong_exhausted" | null
  >(null);
  const [lastCorrectScoreDelta, setLastCorrectScoreDelta] = useState<number>(100);

  const isWaitAll = room?.settings?.answerResolutionMode === "wait_all";
  const waitAllStatus = useMemo(
    () =>
      getWaitAllPlayerStatus(
        players,
        excludedPlayerIds,
        myPlayer?.id,
        myExclusionReason
      ),
    [players, excludedPlayerIds, myPlayer?.id, myExclusionReason]
  );

  const sliceDurationSec = isProgressiveSlice
    ? currentStepConfig.durationSec
    : activeQuestion?.durationSec || room?.settings?.sliceDurationSec || 2.0;
  const sliceSecondsRemaining = calculateSliceRemainingTime(
    sliceCurrentTime,
    sliceDurationSec
  );
  const sliceProgressPercent = Math.min(
    100,
    Math.max(0, (sliceCurrentTime / sliceDurationSec) * 100)
  );

  // Reset countdown and playback timer on new round or status change
  useEffect(() => {
    setFirstPlayEndMs(null);
    setSliceCurrentTime(0);
  }, [currentRound, status]);

  // Reset per-round player state only when round changes or returning to lobby/game_over
  // (preserves playerAttemptResult & myExclusionReason when transitioning to "revealing")
  const prevRoundForResetRef = useRef<number>(currentRound);
  useEffect(() => {
    const roundChanged = prevRoundForResetRef.current !== currentRound;
    if (roundChanged || status === "lobby" || status === "game_over") {
      prevRoundForResetRef.current = currentRound;
      setMyExclusionReason(null);
      setPlayerAttemptResult(null);
      setMySliceStep(1);
      setCustomSliceUrl(null);
      setClickedWrongChoices([]);
      setWrongAttemptFeedback(null);
      setMyLastWrongGuess(null);
    }
  }, [currentRound, status]);

  // On reconnect, the score and clip length must use the same server step.
  const restoredStep = activeQuestion?.playerSliceSteps?.[myPlayer?.id ?? ""] ?? 1;
  useEffect(() => {
    if (!isProgressiveSlice || !activeQuestion?.sliceUrl || restoredStep <= mySliceStep || restoredStep > 5) return;
    const url = buildProgressiveSliceUrl(activeQuestion.sliceUrl, getProgressiveStep(restoredStep).durationSec);
    setMySliceStep(restoredStep);
    setCustomSliceUrl(url);
  }, [activeQuestion?.sliceUrl, currentRound, isProgressiveSlice, restoredStep, mySliceStep]);

  // Preload/warm the next progressive slice step in the background
  useEffect(() => {
    if (
      !isProgressiveSlice ||
      status !== "question_active" ||
      !activeQuestion?.sliceUrl ||
      mySliceStep >= 5 ||
      typeof window === "undefined" ||
      typeof fetch !== "function"
    ) {
      return;
    }

    const nextStepConfig = getProgressiveStep(mySliceStep + 1);
    const nextStepUrl = buildProgressiveSliceUrl(
      activeQuestion.sliceUrl,
      nextStepConfig.durationSec
    );
    if (!nextStepUrl) return;

    const timer = setTimeout(() => {
      try {
        fetch(nextStepUrl, { priority: "low" } as RequestInit).catch(() => {});
      } catch {
        // Ignore environments that reject priority fetch option
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [isProgressiveSlice, status, activeQuestion?.sliceUrl, mySliceStep]);

  const markFirstPlayEnd = useCallback(() => {
    if (isPaused || !activeQuestion?.startedAt) return;
    const elapsed = questionElapsedMs(activeQuestion.startedAt, roomRealtime.totalPausedMs ?? 0, Date.now());
    setFirstPlayEndMs(previous => previous ?? elapsed);
  }, [isPaused, activeQuestion?.startedAt, roomRealtime.totalPausedMs]);

  const [isAudioPlaying, setIsAudioPlaying] = useState(Boolean(realtimeIsAudioPlaying));
  const [recordSpinning, setRecordSpinning] = useState(false);

  useEffect(() => {
    setIsAudioPlaying(Boolean(realtimeIsAudioPlaying));
  }, [realtimeIsAudioPlaying]);

  const handleSetIsAudioPlaying = useCallback(
    (playing: boolean) => {
      setIsAudioPlaying(playing);
      if (realtimeSetIsAudioPlaying) {
        realtimeSetIsAudioPlaying(playing);
      } else if (playing) {
        playAudio?.();
      } else {
        pauseAudio?.();
      }
    },
    [realtimeSetIsAudioPlaying, playAudio, pauseAudio]
  );

  const handleAudioEnded = useCallback(() => {
    handleSetIsAudioPlaying(false);
    markFirstPlayEnd();
    setSliceCurrentTime(0);
  }, [handleSetIsAudioPlaying, markFirstPlayEnd]);

  const handleExpandSliceStep = useCallback(async () => {
    if (isExpandingSlice || mySliceStep >= 5 || status !== "question_active") return;

    const prevStep = mySliceStep;
    const prevCustomSliceUrl = customSliceUrl;
    const nextStep = Math.min(5, prevStep + 1);
    const nextStepConfig = getProgressiveStep(nextStep);
    const optimisticUrl = buildProgressiveSliceUrl(
      activeQuestion?.sliceUrl,
      nextStepConfig.durationSec
    );

    try {
      setIsExpandingSlice(true);
      try {
        soundEffects.click();
      } catch {}

      // Optimistically advance step & slice URL immediately; the coordinated audio useEffect handles load/play once
      if (optimisticUrl) {
        setMySliceStep(nextStep);
        setCustomSliceUrl(optimisticUrl);
      }

      const res = await fetch(`/api/room/${cleanCode}/slice-step`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: myPlayer?.id }),
      });

      const data = await res.json();
      if (prevRoundForResetRef.current !== currentRound) return;
      if (res.ok && data.success && typeof data.step === "number") {
        if (!optimisticUrl || data.step !== nextStep) {
          setMySliceStep(data.step);
        }
        if (data.sliceUrl && (!optimisticUrl || data.sliceUrl !== optimisticUrl)) {
          setCustomSliceUrl(data.sliceUrl);
        }
      } else if (optimisticUrl) {
        setMySliceStep(prevStep);
        setCustomSliceUrl(prevCustomSliceUrl);
      }
    } catch (err) {
      console.error("Failed to advance slice step:", err);
      if (optimisticUrl && prevRoundForResetRef.current === currentRound) {
        setMySliceStep(prevStep);
        setCustomSliceUrl(prevCustomSliceUrl);
      }
    } finally {
      setIsExpandingSlice(false);
    }
  }, [cleanCode, currentRound, isExpandingSlice, mySliceStep, status, myPlayer?.id, customSliceUrl, activeQuestion?.sliceUrl]);

  const handleToggleOrReplayAudio = useCallback(() => {
    setSliceCurrentTime(0);
    toggleOrReplayAudio(audioRef.current, isAudioPlaying, handleSetIsAudioPlaying);
  }, [isAudioPlaying, handleSetIsAudioPlaying]);

  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
  const [isLoadingNext, setIsLoadingNext] = useState(false);
  const [isBuzzing, setIsBuzzing] = useState(false);
  const [isRequestingHint, setIsRequestingHint] = useState(false);
  const [clickedWrongChoices, setClickedWrongChoices] = useState<string[]>([]);
  const [wrongAttemptFeedback, setWrongAttemptFeedback] = useState<string | null>(null);
  const [myLastWrongGuess, setMyLastWrongGuess] = useState<{
    playerId: string;
    displayName: string;
    answerText: string;
    reason?: string;
  } | null>(null);
  const [isSurrendering, setIsSurrendering] = useState(false);
  const [isAbortModalOpen, setIsAbortModalOpen] = useState(false);
  const [isSubmittingAbort, setIsSubmittingAbort] = useState(false);
  const [singlePlayerAbortNotice, setSinglePlayerAbortNotice] = useState<string | null>(null);
  const hadMultiplePlayersRef = useRef<boolean>(false);
  const isSkipping = isSurrendering;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isAITalking, setIsAITalking] = useState(false);

  // Solo mode score and accuracy tracking
  const isSolo = Boolean(roomRealtime.room?.settings?.isSolo);
  const [soloCorrect, setSoloCorrect] = useState(0);
  const [soloWrong, setSoloWrong] = useState(0);
  const recordedRoundsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (!isSolo) return;
    if (status === "revealing" && !recordedRoundsRef.current.has(currentRound)) {
      recordedRoundsRef.current.add(currentRound);
      const isWinner = roundWinner?.playerId === myPlayer?.id || playerAttemptResult === "correct";
      if (isWinner) {
        setSoloCorrect((prev) => prev + 1);
      } else {
        setSoloWrong((prev) => prev + 1);
      }
    } else if (status === "lobby") {
      recordedRoundsRef.current.clear();
      setSoloCorrect(0);
      setSoloWrong(0);
    }
  }, [status, currentRound, isSolo, myPlayer?.id, playerAttemptResult, roundWinner?.playerId]);

  useEffect(() => {
    if (!isSolo) return;
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(
          "pleng_solo_stats",
          JSON.stringify({ correct: soloCorrect, wrong: soloWrong })
        );
      } catch {}
    }
  }, [isSolo, soloCorrect, soloWrong]);

  const handleReplayAILyrics = useCallback(() => {
    if (!activeQuestion?.lyrics) return;
    if (isAITalking) {
      ttsReader.stopSpeaking();
      setIsAITalking(false);
    } else {
      setIsAITalking(true);
      ttsReader.speakLyrics(activeQuestion.lyrics, {
        gender: roomRealtime.room?.settings?.voiceGender,
        lang: "th-TH",
        volume: getMasterVolume(),
        onStart: () => setIsAITalking(true),
        onEnd: () => setIsAITalking(false),
        onError: () => setIsAITalking(false),
      });
    }
  }, [activeQuestion?.lyrics, isAITalking, roomRealtime.room?.settings?.voiceGender]);

  // Issue 4 (Option 4A): Single-player auto-abort when remaining players <= 1
  const activeHumanPlayers = players.filter(
    (p) => p.avatarUrl !== "📺" && !p.displayName?.includes("(TV)")
  );

  useEffect(() => {
    if (activeHumanPlayers.length >= 2) {
      hadMultiplePlayersRef.current = true;
    }
  }, [activeHumanPlayers.length]);

  useEffect(() => {
    // Never abort if this is a solo room!
    if (roomRealtime.room?.settings?.isSolo) return;

    const isGameActive =
      status === "question_active" || status === "buzzed" || status === "revealing";

    if (
      hadMultiplePlayersRef.current &&
      isGameActive &&
      activeHumanPlayers.length <= 1 &&
      !singlePlayerAbortNotice
    ) {
      // 1. Stop audio immediately
      try {
        if (audioRef.current) {
          audioRef.current.pause();
        }
        handleSetIsAudioPlaying(false);
      } catch {}

      // 2. Set notice
      const notice =
        "ผู้เล่นคนอื่นออกจากห้องหมดแล้ว (เหลือคุณเพียงคนเดียว) ระบบได้ยุติเกมและพาท่านกลับสู่ล็อบบี้";
      setSinglePlayerAbortNotice(notice);

      // 3. If host, call reset-lobby API
      if (isHost) {
        if (resetToLobby) {
          resetToLobby({ reason: "single_player_abort" }).catch(() => {});
        } else {
          fetch(`/api/room/${roomCode}/reset-lobby`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "single_player_abort" }),
          }).catch(() => {});
        }
      }

      // 4. Trigger onBackToLobby callback if provided
      onBackToLobby?.();
    }
  }, [
    activeHumanPlayers.length,
    status,
    singlePlayerAbortNotice,
    isHost,
    resetToLobby,
    roomCode,
    onBackToLobby,
    handleSetIsAudioPlaying,
  ]);

  // Close abort modal on Escape key
  useEffect(() => {
    if (!isAbortModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmittingAbort) {
        setIsAbortModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAbortModalOpen, isSubmittingAbort]);

  // Sync wrong guess to clickedWrongChoices and exclusion reason
  useEffect(() => {
    if (myPlayer && lastWrongGuess?.playerId === myPlayer.id && lastWrongGuess.answerText) {
      if (isExcludedFromBuzz) {
        setMyExclusionReason((prev) => prev || "wrong_guess");
      }
      setClickedWrongChoices((prev) => {
        if (!prev.includes(lastWrongGuess.answerText)) {
          return [...prev, lastWrongGuess.answerText];
        }
        return prev;
      });
    }
  }, [lastWrongGuess, myPlayer, isExcludedFromBuzz]);

  const handleSurrender = useCallback(async () => {
    if (isSurrendering || isExcludedFromBuzz) return;
    setMyExclusionReason("surrendered");
    setIsSurrendering(true);
    try {
      await executeSurrender({
        isHost,
        onSkipRound,
        surrender,
        skipRound,
        reason: "surrendered",
      });
    } finally {
      setIsSurrendering(false);
    }
  }, [isSurrendering, isExcludedFromBuzz, isHost, onSkipRound, surrender, skipRound]);

  const handleTimeout = useCallback(async () => {
    if (isSurrendering) return;
    setMyExclusionReason("timed_out");
    setIsSurrendering(true);
    try {
      await executeSurrender({
        isHost,
        onSkipRound,
        surrender,
        skipRound,
        reason: "timed_out",
      });
    } finally {
      setIsSurrendering(false);
    }
  }, [isSurrendering, isHost, onSkipRound, surrender, skipRound]);

  const handleTimeoutRef = useRef(handleTimeout);
  useEffect(() => {
    handleTimeoutRef.current = handleTimeout;
  });

  const handleSkipQuestion = handleSurrender;

  const timeoutRound = useRef<number | null>(null);
  useEffect(() => {
    if (countdownRemaining !== 0) {
      timeoutRound.current = null;
      return;
    }
    if (isPaused || status !== "question_active" || timeoutRound.current === currentRound) return;
    timeoutRound.current = currentRound;
    void handleTimeoutRef.current();
  }, [countdownRemaining, isPaused, currentRound, status]);

  // Watchdog: If countdown hit 0 but status is still question_active after 2.5s, trigger state refetch & host safety finish
  useEffect(() => {
    if (isPaused || countdownRemaining !== 0 || status !== "question_active") return;
    const watchdogTimer = setTimeout(async () => {
      if (status === "question_active") {
        if (isHost) {
          if (onSkipRound) {
            await onSkipRound();
          } else if (skipRound) {
            await skipRound();
          }
        }
        roomRealtime.refetchState?.();
      }
    }, 2500);

    return () => clearTimeout(watchdogTimer);
  }, [isPaused, countdownRemaining, status, isHost, onSkipRound, skipRound, roomRealtime]);

  const handleRequestHint = useCallback(async (hintType?: HintType) => {
    if (isRequestingHint) return;
    setIsRequestingHint(true);
    try {
      await requestHint(hintType);
    } finally {
      setIsRequestingHint(false);
      setTimeout(() => {
        directInputRef.current?.focus();
      }, 50);
    }
  }, [isRequestingHint, requestHint]);

  // 1. Master Volume Synchronization
  useEffect(() => {
    const applyVolume = (vol: number) => {
      if (audioRef.current) {
        audioRef.current.volume = Math.max(0, Math.min(1, vol));
        audioRef.current.muted = vol === 0 || isMasterMuted();
      }
    };
    applyVolume(getMasterVolume());
    return subscribeMasterVolume(applyVolume);
  }, []);

  // 1.5. Coordinated Audio / TTS Playback & Clean Buffer Reload
  const prevSliceKeyRef = useRef<string | null>(null);

  useEffect(() => {
    // Mode: AI Lyrics (speaks Thai via TTS)
    if (gameMode === "ai-lyrics") {
      if (status === "question_active" && activeQuestion?.lyrics && !isMasterMuted() && getMasterVolume() > 0) {
        setIsAITalking(true);
        ttsReader.speakLyrics(activeQuestion.lyrics, {
          gender: roomRealtime.room?.settings?.voiceGender,
          lang: "th-TH",
          volume: getMasterVolume(),
          onStart: () => setIsAITalking(true),
          onEnd: () => setIsAITalking(false),
          onError: () => setIsAITalking(false),
        });
      } else {
        ttsReader.stopSpeaking();
        setIsAITalking(false);
      }
      return;
    }

    // Mode: Translated Lyrics is reading-only (no TTS voice audio)
    if (gameMode === "translated-lyrics") {
      ttsReader.stopSpeaking();
      return;
    }

  }, [gameMode, status, activeQuestion?.lyrics, room?.settings?.voiceGender]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (gameMode === "ai-lyrics" || gameMode === "translated-lyrics") {
      audio.pause();
      prevSliceKeyRef.current = null;
      return;
    }
    if (isPaused) {
      audio.pause();
      return;
    }

    if (status !== "question_active") {
      audio.pause();
      if (status === "lobby" || status === "game_over") {
        prevSliceKeyRef.current = null;
      }
      return;
    }

    if (!effectiveSliceUrl) {
      audio.pause();
      return;
    }

    // Question is active and sliceUrl is present:
    const currentSliceKey = `${currentRound}:${effectiveSliceUrl}`;
    const isNewSlice = prevSliceKeyRef.current !== currentSliceKey;

    if (isNewSlice) {
      prevSliceKeyRef.current = currentSliceKey;
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.volume = getMasterVolume();
        audio.muted = isMasterMuted() || getMasterVolume() === 0;
        audio.load();
      } catch (err) {
        console.warn("[GameView] Failed to cleanly reload audio buffer:", err);
      }

      // Automatically play 1 round once (respecting master volume)
      handleSetIsAudioPlaying(true);
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch((err) => {
          if (err?.name === "AbortError") return;
          console.warn("[GameView] Audio autoplay error (browser autoplay policy):", err);
          handleSetIsAudioPlaying(false);
          markFirstPlayEnd();
        });
      }
    } else {
      // Not a new slice: synchronize playback state with isAudioPlaying toggle
      audio.volume = getMasterVolume();
      audio.muted = isMasterMuted() || getMasterVolume() === 0;
      if (isAudioPlaying) {
        if (audio.paused) {
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch((err) => {
              if (err?.name === "AbortError") return;
              console.warn("[GameView] Audio play error:", err);
              handleSetIsAudioPlaying(false);
            });
          }
        }
      } else {
        if (!audio.paused) {
          audio.pause();
        }
      }
    }
  }, [
    status,
    gameMode,
    currentRound,
    effectiveSliceUrl,
    isPaused,
    markFirstPlayEnd,
    isAudioPlaying,
    handleSetIsAudioPlaying,
  ]);

  useEffect(() => {
    if (gameMode === "ai-lyrics") ttsReader.setSpeechPaused(isPaused);
  }, [gameMode, isPaused, status, activeQuestion?.lyrics, room?.settings?.voiceGender]);

  // Clean up audio & TTS on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      ttsReader.stopSpeaking();
    };
  }, []);

  // Handle buzzer press with in-flight guard (disabled for non-buzzer modes)
  const handleBuzzPress = useCallback(async () => {
    if (isPaused || gameMode !== "buzzer" || isBuzzing) return;
    setIsBuzzing(true);
    try {
      await buzz();
    } finally {
      setIsBuzzing(false);
    }
  }, [buzz, isBuzzing, gameMode, isPaused]);

  // Handle answer submission
  const handleSubmitAnswer = useCallback(
    async (answerText: string) => {
      if (isPaused || !canSubmitAnswer(isExcludedFromBuzz)) return;
      setIsSubmittingAnswer(true);
      try {
        const res = await submitAnswer(answerText);
        if (res) {
          if (res.isCorrect === false) {
            setMyLastWrongGuess({
              playerId: myPlayer?.id || "",
              displayName: myPlayer?.displayName || "คุณ",
              answerText,
              reason: res.canRetry ? "retry" : "wrong_guess",
            });
            setClickedWrongChoices((prev) =>
              prev.includes(answerText) ? prev : [...prev, answerText]
            );
          }

          if (res.isCorrect === false && res.canRetry) {
            setWrongAttemptFeedback(
              `❌ ยังไม่ถูกต้อง! (เหลือสิทธิ์ตอบอีก ${res.remainingAttempts ?? 0} ครั้ง)`
            );
            setDirectAnswer("");
            setShowSuggestions(false);
            if (isProgressiveSlice && answerInputMode !== "multiple-choice") {
              setTimeout(() => {
                directInputRef.current?.focus();
              }, 0);
            }
          } else {
            setWrongAttemptFeedback(null);
            if (res.isCorrect === true) {
              setPlayerAttemptResult("correct");
              setLastCorrectScoreDelta(typeof res.scoreDelta === "number" ? res.scoreDelta : 100);
            } else if (res.isCorrect === false && !res.canRetry) {
              setPlayerAttemptResult("wrong_exhausted");
            }
            if (res.waitingForOthers) {
              setMyExclusionReason("submitted_waiting");
            } else if (res.isCorrect === false) {
              setMyExclusionReason("wrong_guess");
            }
          }
        }
      } finally {
        setIsSubmittingAnswer(false);
      }
    },
    [isPaused, submitAnswer, isExcludedFromBuzz, myPlayer?.id, myPlayer?.displayName, isProgressiveSlice, answerInputMode]
  );

  // Direct answer state for AI Lyrics mode
  const [directAnswer, setDirectAnswer] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const directInputRef = useRef<HTMLInputElement | null>(null);
  useAnswerViewport(directInputRef);
  const directSuggestionsRef = useRef<(HTMLButtonElement | null)[]>([]);

  // Scroll highlighted autocomplete suggestion into view smoothly
  useEffect(() => {
    revealSuggestion(directSuggestionsRef.current[highlightedIndex]);
  }, [highlightedIndex]);

  // Clear direct answer input on round or status change
  useEffect(() => {
    setDirectAnswer("");
    setHighlightedIndex(-1);
    setShowSuggestions(false);
  }, [currentRound, status]);

  // Autocomplete suggestions for direct answer mode
  const directSuggestions = useMemo(() => {
    if (answerInputMode !== "autocomplete" || !effectiveSongLibrary || effectiveSongLibrary.length === 0) {
      return [];
    }
    const query = directAnswer.trim();
    if (!query) {
      return [];
    }
    return searchSongAutocomplete(query, effectiveSongLibrary, 20);
  }, [answerInputMode, directAnswer, effectiveSongLibrary]);

  const handleSelectSuggestion = useCallback(
    (title: string) => {
      if (!canSubmitAnswer(isExcludedFromBuzz) || (countdownRemaining !== null && countdownRemaining <= 0)) return;
      setDirectAnswer(title);
      setShowSuggestions(false);
      setHighlightedIndex(-1);
      handleSubmitAnswer(title);
    },
    [handleSubmitAnswer, isExcludedFromBuzz, countdownRemaining]
  );

  const handleChoiceSubmit = useCallback(
    async (choiceTitle: string) => {
      if (
        isExcludedFromBuzz ||
        isSubmittingAnswer ||
        clickedWrongChoices.includes(choiceTitle) ||
        status !== "question_active" ||
        (countdownRemaining !== null && countdownRemaining <= 0)
      ) {
        return;
      }
      await handleSubmitAnswer(choiceTitle);
    },
    [isExcludedFromBuzz, isSubmittingAnswer, clickedWrongChoices, status, countdownRemaining, handleSubmitAnswer]
  );

  const handleDirectAnswerSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (countdownRemaining !== null && countdownRemaining <= 0) return;
      if (highlightedIndex >= 0 && directSuggestions[highlightedIndex]) {
        const selectedTitle = directSuggestions[highlightedIndex].title;
        setDirectAnswer(selectedTitle);
        setShowSuggestions(false);
        setHighlightedIndex(-1);
        handleSubmitAnswer(selectedTitle);
      } else {
        const trimmed = directAnswer.trim();
        if (!trimmed || isSubmittingAnswer || isExcludedFromBuzz || status !== "question_active") return;
        setShowSuggestions(false);
        setHighlightedIndex(-1);
        handleSubmitAnswer(trimmed);
      }
    },
    [directAnswer, directSuggestions, highlightedIndex, handleSubmitAnswer, isSubmittingAnswer, isExcludedFromBuzz, status, countdownRemaining]
  );

  const handleDirectInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (answerInputMode === "autocomplete" && directSuggestions.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setShowSuggestions(true);
          setHighlightedIndex((prev) => (prev + 1) % directSuggestions.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setShowSuggestions(true);
          setHighlightedIndex((prev) => (prev - 1 + directSuggestions.length) % directSuggestions.length);
          return;
        }
        if (e.key === "Escape") {
          setShowSuggestions(false);
          setHighlightedIndex(-1);
          return;
        }
      }
    },
    [answerInputMode, directSuggestions.length]
  );

  // Handle next round trigger
  const handleNextRound = useCallback(async () => {
    setIsLoadingNext(true);
    try {
      await nextRound();
    } finally {
      setIsLoadingNext(false);
    }
  }, [nextRound]);

  // Buzzer status mapping
  const buzzerButtonStatus = resolveBuzzerStatus({
    status,
    isMyBuzz,
    buzzedPlayer,
    isExcludedFromBuzz,
  });

  // Sorted leaderboard for top ribbon
  const sortedPlayers = useMemo(() => {
    return [...players].sort((a, b) => b.score - a.score);
  }, [players]);

  const modeLabel = getGameModeLabel(gameMode);
  const roundText = totalRounds > 0 ? `ข้อที่ ${currentRound}/${totalRounds}` : `ข้อที่ ${currentRound}`;
  const isLastRound = Boolean(
    totalRounds && totalRounds > 0 && currentRound && currentRound >= totalRounds
  );

  return (
    <div className="min-h-screen bg-[#FAF7F2] dark:bg-[#0c0a09] text-stone-900 dark:text-white flex flex-col justify-between selection:bg-amber-500 selection:text-stone-950 relative overflow-hidden transition-colors duration-200">
      {/* Background warm ambient gradients */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-1/4 w-96 h-96 bg-amber-500/10 dark:bg-amber-600/10 rounded-full blur-3xl pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="fixed bottom-0 right-1/4 w-96 h-96 bg-orange-500/10 dark:bg-orange-700/08 rounded-full blur-3xl pointer-events-none"
      />

      {/* Hidden Audio Player for question slice */}
      {effectiveSliceUrl && gameMode !== "ai-lyrics" && gameMode !== "translated-lyrics" && (
        <audio
          ref={(el) => {
            audioRef.current = el;
            if (el) {
              el.volume = getMasterVolume();
              el.muted = isMasterMuted() || el.volume === 0;
            }
          }}
          src={effectiveSliceUrl}
          preload="auto"
          loop={shouldLoopAudio(gameMode)}
          onPlaying={() => setRecordSpinning(true)}
          onWaiting={() => setRecordSpinning(false)}
          onPause={() => setRecordSpinning(false)}
          onEmptied={() => setRecordSpinning(false)}
          onTimeUpdate={(e) => {
            setSliceCurrentTime(e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setRecordSpinning(false);
            handleAudioEnded();
          }}
          onError={() => {
            setRecordSpinning(false);
            handleSetIsAudioPlaying(false);
            markFirstPlayEnd();
            setSliceCurrentTime(0);
          }}
        />
      )}

      {/* ==================================================== */}
      {/* TOP HEADER: Round info, game mode badge, sound mute  */}
      {/* ==================================================== */}
      <header className="[position:var(--answer-header-position,sticky)] top-0 z-30 bg-white/80 dark:bg-stone-950/80 backdrop-blur-md border-b border-stone-200 dark:border-stone-800/80 px-2 py-2 sm:px-6 md:py-3 lg:py-4">
        <div className="max-w-6xl lg:max-w-7xl mx-auto grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 md:flex md:justify-between md:gap-3">
          {/* Round Indicator & Mode Badge */}
          <div className="flex min-w-0 items-center gap-2.5 md:shrink-0">
            <span className="truncate px-2 sm:px-3 py-1 lg:px-4 lg:py-1.5 bg-amber-500 rounded-full font-black text-xs sm:text-sm lg:text-base text-stone-950 shadow-md shadow-amber-500/20">
              {roundText}
            </span>
            <span className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1 lg:px-4 lg:py-1.5 bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-full text-xs font-semibold text-stone-700 dark:text-stone-300">
              <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              {modeLabel}
            </span>
          </div>

          {/* Quick Player Scores Ribbon / Solo Stats Counter */}
          {isSolo ? (
            <div className="col-span-2 row-start-2 mx-auto md:mx-0 flex items-center gap-2 px-3 py-1 lg:px-4 lg:py-1.5 rounded-full bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 shadow-xs text-xs sm:text-sm font-semibold">
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓ ถูก: {soloCorrect}</span>
              <span className="text-stone-300 dark:text-stone-700">|</span>
              <span className="text-rose-600 dark:text-rose-400 font-bold">✗ ผิด: {soloWrong}</span>
              {soloCorrect + soloWrong > 0 && (
                <>
                  <span className="text-stone-300 dark:text-stone-700">|</span>
                  <span className="text-amber-600 dark:text-amber-400 font-mono font-bold">
                    {Math.round((soloCorrect / (soloCorrect + soloWrong)) * 100)}%
                  </span>
                </>
              )}
            </div>
          ) : status === "revealing" && isLastRound ? (
            <div className="col-span-2 row-start-2 mx-auto md:mx-0 flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-bold">
              <span>🏁 ลุ้นคะแนนสรุปบนแท่นรับรางวัล!</span>
            </div>
          ) : (
            <div className="col-span-2 row-start-2 flex min-w-0 items-center gap-2 overflow-x-auto md:max-w-md lg:max-w-xl py-1 no-scrollbar">
              {sortedPlayers.slice(0, 4).map((p, idx) => {
                const isMe = myPlayer && p.id === myPlayer.id;
                const avatar = getDeterministicAvatar({ id: p.id, avatarUrl: p.avatarUrl });
                return (
                  <div
                    key={p.id}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold shrink-0 transition ${
                      isMe
                        ? "bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-400/50 shadow-sm"
                        : "bg-white/80 dark:bg-stone-900/90 text-stone-700 dark:text-stone-300 border border-stone-200 dark:border-stone-800"
                    }`}
                  >
                    <span className="text-[13px] lg:text-base">{avatar}</span>
                    <span className="truncate max-w-[70px] sm:max-w-[90px] lg:max-w-[130px] lg:text-sm">{p.displayName}</span>
                    {idx === 0 && <Crown className="w-3 h-3 text-amber-500 shrink-0" />}
                    <span className="px-1.5 lg:px-2 py-0.2 rounded bg-stone-100 dark:bg-stone-950 text-amber-600 dark:text-amber-400 font-mono text-[11px] lg:text-xs">
                      {p.score}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Settings Menu, Return to Lobby & Exit Button */}
          <div style={{ gridArea: "1 / 2" }} className="flex items-center gap-1 sm:gap-2 shrink-0">
            {status === "question_active" && <RoomPause room={roomRealtime} />}
            {shouldShowReturnToLobbyButton(isHost) && (
              <button
                type="button"
                onClick={() => {
                  try {
                    soundEffects.click();
                  } catch {}
                  setIsAbortModalOpen(true);
                }}
                title="กลับล็อบบี้"
                aria-label="กลับล็อบบี้"
                className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 font-medium text-xs sm:text-sm flex items-center gap-1.5 transition active:scale-95 touch-manipulation cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">กลับล็อบบี้</span>
              </button>
            )}

            <SettingsMenu />

            {onLeaveRoom && (
              <button
                type="button"
                onClick={onLeaveRoom}
                aria-label="ออกจากห้องเล่นเกม"
                className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-500 hover:text-rose-500 hover:border-rose-500/40 transition flex items-center justify-center touch-manipulation cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ==================================================== */}
      {/* CENTER STAGE: Gameplay arena                         */}
      {/* ==================================================== */}
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8 max-w-4xl lg:max-w-5xl mx-auto w-full z-10">
        {/* Wrong Guess Feedback Banner */}
        {gameMode === "audio-slice" ? (
          (() => {
            const activeMyWrongGuess =
              myLastWrongGuess ||
              (lastWrongGuess?.playerId === myPlayer?.id ? lastWrongGuess : null);
            return activeMyWrongGuess ? (
              <WrongGuessBanner
                wrongGuess={activeMyWrongGuess}
                showResumeCue={false}
                gameMode={gameMode}
                currentPlayerId={myPlayer?.id}
              />
            ) : null;
          })()
        ) : (
          <WrongGuessBanner
            wrongGuess={lastWrongGuess}
            showResumeCue={gameMode === "buzzer"}
            gameMode={gameMode}
            currentPlayerId={myPlayer?.id}
          />
        )}

        {/* 1. Revealing state -> Show Round Reveal Card */}
        {status === "revealing" && (
          <RoundRevealCard
            song={revealedSong}
            winner={roundWinner}
            winners={roomRealtime.roundWinners}
            wrongGuesses={wrongGuesses}
            playerAttemptResult={playerAttemptResult}
            myExclusionReason={myExclusionReason}
            playerSubmissions={roomRealtime.roundPlayerSubmissions}
            players={players}
            currentPlayerId={myPlayer?.id}
            isHost={isHost}
            onNextRound={handleNextRound}
            isLoadingNext={isLoadingNext}
            currentRound={currentRound}
            totalRounds={totalRounds}
          />
        )}

        {/* 2. Question Active or Buzzed state -> Buzzer Arena */}
        {(status === "question_active" || status === "buzzed") && (
          <div className="w-full flex flex-col items-center justify-center gap-4">
            {/* Vinyl / Lyrics Reading Visualization */}
            <div className="flex flex-col items-center gap-2 my-2 text-center">
              {gameMode === "translated-lyrics" ? (
                <TranslatedLyricsTeleprompter
                  paused={isPaused}
                  lyrics={activeQuestion?.lyrics || ""}
                  roundKey={currentRound}
                />
              ) : gameMode === "ai-lyrics" ? (
                <div className="flex flex-col items-center justify-center p-5 sm:p-7 rounded-3xl bg-white/90 dark:bg-stone-900/90 border border-amber-500/30 shadow-xl text-center max-w-md w-full animate-in fade-in duration-200">
                  <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-2.5">
                    <Bot className={`w-7 h-7 sm:w-8 sm:h-8 text-amber-600 dark:text-amber-400 ${isAITalking ? "animate-bounce" : ""}`} />
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-stone-900 dark:text-white mb-0.5">
                    🤖 AI กำลังอ่านท่อนเนื้อเพลง
                  </h3>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mb-3">
                    ฟังเสียง AI สังเคราะห์ แล้วทายชื่อเพลง (โหมดนี้ซ่อนเนื้อเพลง)
                  </p>

                  <div className="flex items-center gap-1.5 h-8 px-4 py-1.5 bg-stone-100 dark:bg-stone-800/80 rounded-full mb-3.5">
                    <Volume2 className="w-4 h-4 text-amber-500 mr-1 shrink-0" />
                    <span className="text-xs font-medium text-stone-600 dark:text-stone-300 mr-1.5">
                      {isAITalking ? "กำลังอ่าน..." : "อ่านจบแล้ว"}
                    </span>
                    {[0.4, 0.9, 0.6, 1.0, 0.7, 0.3, 0.8].map((scale, i) => (
                      <span
                        key={i}
                        className={`w-1 rounded-full transition-all duration-300 ${
                          isAITalking
                            ? "bg-gradient-to-t from-amber-500 to-orange-400 animate-pulse"
                            : "bg-stone-300 dark:bg-stone-700 h-2"
                        }`}
                        style={{
                          height: isAITalking ? `${Math.round(scale * 18)}px` : "5px",
                          animationDelay: `${i * 120}ms`,
                        }}
                      />
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleReplayAILyrics}
                    aria-label={isAITalking ? "หยุดเสียง AI" : "ฟังอีกครั้ง"}
                    className="min-h-[44px] px-5 py-2 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs sm:text-sm shadow-md shadow-amber-500/25 flex items-center gap-2 cursor-pointer transition active:scale-95 touch-manipulation"
                  >
                    {isAITalking ? (
                      <>
                        <Pause className="w-4 h-4" />
                        <span>หยุดชั่วคราว</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-4 h-4" />
                        <span>ฟังอีกครั้ง</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {gameMode === "buzzer" && <VinylRecord playing={recordSpinning && !isPaused && status === "question_active"} />}
                  <span className="sr-only" aria-live="polite">
                    {isAudioPlaying && !isPaused && status === "question_active" ? "กำลังเปิดเสียงตัวอย่าง..." : "เพลงหยุดชั่วคราว"}
                  </span>

                  {/* Live countdown & progress badge when audio is playing in audio-slice mode */}
                  {isAudioPlaying && !isPaused && gameMode === "audio-slice" && (
                    <div className="flex items-center gap-2 h-10 lg:h-12 px-3.5 py-2 bg-amber-500/15 border border-amber-500/40 rounded-full shadow-sm text-amber-800 dark:text-amber-200 animate-in fade-in duration-200">
                      <span className="text-xs lg:text-sm font-bold font-mono">
                        🔊 เล่นตัวอย่าง: {sliceSecondsRemaining.toFixed(1)}s
                      </span>
                      <div className="w-12 sm:w-16 h-2 bg-stone-200 dark:bg-stone-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-amber-500 to-orange-500 rounded-full transition-all duration-100"
                          style={{ width: `${sliceProgressPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {gameMode === "audio-slice" && (
                    <button
                      type="button"
                      onClick={handleToggleOrReplayAudio}
                      aria-label={isAudioPlaying ? "หยุดเสียงตัวอย่างชั่วคราว" : "ฟังเสียงตัวอย่างซ้ำ"}
                      className="min-h-[44px] px-3.5 py-2 inline-flex items-center gap-1.5 bg-white/90 dark:bg-stone-900/90 hover:bg-amber-500/15 active:scale-95 border border-stone-200 dark:border-stone-800 hover:border-amber-500/40 text-stone-700 dark:text-stone-200 hover:text-amber-700 dark:hover:text-amber-300 font-bold text-xs lg:text-sm rounded-full shadow-sm transition touch-manipulation cursor-pointer"
                    >
                      <VinylRecord playing={recordSpinning && !isPaused && status === "question_active"} />
                      {isAudioPlaying ? (
                        <>
                          <Pause className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>หยุดชั่วคราว</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>ฟังซ้ำ</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Answer Countdown Timer Bar (Buzzer mode or Multiple-Choice mode) */}
            {(gameMode === "buzzer" || answerInputMode === "multiple-choice") &&
              countdownRemaining !== null &&
              status === "question_active" &&
              !isExcludedFromBuzz && (
              <div className="w-full max-w-sm sm:max-w-md mx-auto my-1 px-4 py-2 rounded-2xl bg-white/90 dark:bg-stone-900/90 border border-stone-200 dark:border-stone-800 shadow-sm flex flex-col gap-1.5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="flex items-center gap-1.5 text-stone-600 dark:text-stone-300">
                    <Clock
                      className={`w-3.5 h-3.5 ${
                        countdownRemaining <= 5 ? "text-rose-500 animate-pulse" : "text-amber-500"
                      }`}
                    />
                    <span>เวลาตอบคำถาม</span>
                  </span>
                  <span
                    className={`font-mono text-xs sm:text-sm font-black ${
                      countdownRemaining <= 5 ? "text-rose-500 animate-bounce" : "text-amber-500"
                    }`}
                  >
                    {countdownRemaining} วินาที
                  </span>
                </div>
                {/* Progress Bar */}
                <div className="w-full h-1.5 sm:h-2 bg-stone-100 dark:bg-stone-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-1000 rounded-full ${
                      countdownRemaining <= 5
                        ? "bg-gradient-to-r from-rose-500 to-red-600"
                        : "bg-gradient-to-r from-amber-400 to-amber-500"
                    }`}
                    style={{
                      width: `${Math.max(0, Math.min(100, (countdownRemaining / answerTimeLimit) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Progressive Hint Bar & Player Actions */}
            <div className="w-full max-w-lg lg:max-w-2xl flex flex-col items-center gap-2">
              {/* Revealed Hints Badges (Isolated for this player) */}
              {(myHints?.genre || myHints?.year || myHints?.album || myHints?.artist) && (
                <div className="flex flex-wrap items-center justify-center gap-2 animate-in fade-in zoom-in-95 duration-200">
                  {myHints?.genre && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300">
                      <Tag className="w-3.5 h-3.5 text-emerald-500" />
                      <span>แนวเพลง: {myHints.genre}</span>
                    </span>
                  )}
                  {myHints?.year && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/15 border border-blue-500/30 text-blue-800 dark:text-blue-300">
                      <Calendar className="w-3.5 h-3.5 text-blue-500" />
                      <span>{myHints.year}</span>
                    </span>
                  )}
                  {myHints?.album && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300">
                      <Disc3 className="w-3.5 h-3.5 text-amber-500" />
                      <span>อัลบั้ม: {myHints.album}</span>
                    </span>
                  )}
                  {myHints?.artist && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-purple-500/15 border border-purple-500/30 text-purple-800 dark:text-purple-300">
                      <UserCheck className="w-3.5 h-3.5 text-purple-500" />
                      <span>ศิลปิน: {myHints.artist}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Points Available & Player Actions */}
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] sm:text-xs font-bold text-stone-500 dark:text-stone-400">
                  คะแนนตอบถูกรอบนี้:{" "}
                  <span className="text-amber-500 font-extrabold font-mono text-xs sm:text-sm">
                    {`+${pointsAvailable}`}
                  </span>
                </span>

                {shouldShowHintButton(
                  myHints || myHintLevel,
                  status,
                  Boolean(activeQuestion?.hasAlbum || myHints?.album)
                ) && (
                  <button
                    type="button"
                    onClick={() => setIsHintModalOpen(true)}
                    disabled={isRequestingHint}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 transition cursor-pointer disabled:opacity-50 touch-manipulation shadow-sm"
                  >
                    {isRequestingHint ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                    )}
                    <span>💡 ขอคำใบ้</span>
                  </button>
                )}

                {shouldShowSurrenderButton(status) && (
                  <button
                    type="button"
                    onClick={handleSurrender}
                    disabled={isSurrendering || isExcludedFromBuzz}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-700 dark:text-rose-300 transition cursor-pointer touch-manipulation disabled:opacity-50 disabled:cursor-not-allowed"
                    title={surrenderButtonConfig.tooltip}
                  >
                    <Flag className="w-3.5 h-3.5 text-rose-500" />
                    <span>
                      {isSurrendering
                        ? "กำลังยอมแพ้..."
                        : surrenderButtonConfig.label}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {gameMode !== "buzzer" ? (
              <div className="w-full max-w-lg lg:max-w-2xl bg-white/95 dark:bg-stone-900/95 border-2 border-amber-500/50 rounded-3xl p-5 sm:p-6 lg:p-7 shadow-xl flex flex-col gap-3.5 animate-in fade-in zoom-in-95 duration-200">
                {/* Instructions cue */}
                <p className="text-xs lg:text-sm font-semibold text-amber-700 dark:text-amber-300/90 text-center flex items-center justify-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500 shrink-0 animate-pulse" />
                  <span>
                    {roomRealtime.room?.settings?.answerResolutionMode === "wait_all"
                      ? "ฟังเสียงเสี้ยววินาทีแล้วเลือกหรือพิมพ์ชื่อเพลง ตอบให้ครบทุกคนเพื่อเก็บคะแนน!"
                      : gameMode === "audio-slice"
                      ? "ฟังเสียงเสี้ยววินาทีแล้วพิมพ์ชื่อเพลงได้ทันที ใครตอบถูกคนแรกชนะ!"
                      : "พิมพ์ชื่อเพลงและส่งคำตอบได้ทันที ใครตอบถูกคนแรกชนะ!"}
                  </span>
                </p>

                {/* Progressive Audio Slice 5-step Segmented Bar & Controls */}
                {isProgressiveSlice && (status === "question_active" || status === "buzzed") && (
                  <div className="w-full bg-amber-500/5 dark:bg-stone-950/60 border border-amber-500/25 rounded-2xl p-3 sm:p-4 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-amber-500 font-bold">⚡</span>
                        <span className="text-xs sm:text-sm font-extrabold text-stone-900 dark:text-white">
                          สเต็ป {mySliceStep}/5 (สูงสุด {pointsAvailable} แต้ม)
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-amber-700 dark:text-amber-300">
                        {currentStepConfig.label}
                      </span>
                    </div>

                    {/* Heardle-style 5-block Segmented Bar */}
                    <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                      {PROGRESSIVE_SLICE_STEPS.map((s) => {
                        const isCurrent = s.step === mySliceStep;
                        const isPassed = s.step < mySliceStep;
                        return (
                          <div
                            key={s.step}
                            className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl border text-center transition-all ${
                              isCurrent
                                ? "bg-amber-500 text-stone-950 border-amber-400 ring-2 ring-amber-500/40 shadow-sm font-bold scale-[1.02]"
                                : isPassed
                                ? "bg-amber-500/20 text-amber-900 dark:text-amber-200 border-amber-500/35 font-semibold"
                                : "bg-stone-100 dark:bg-stone-800/50 text-stone-400 dark:text-stone-500 border-stone-200 dark:border-stone-800"
                            }`}
                          >
                            <span className="text-[10px] font-mono leading-none opacity-80">
                              ขั้น {s.step}
                            </span>
                            <span className="text-xs sm:text-sm font-extrabold font-mono mt-0.5">
                              {s.label}
                            </span>
                            <span className="text-[10px] opacity-75">
                              {s.points}p
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Expand duration button */}
                    <div className="flex items-center justify-between pt-1 border-t border-amber-500/15">
                      <span className="text-[11px] text-stone-500 dark:text-stone-400">
                        {mySliceStep < 5
                          ? `ถัดไป: ${PROGRESSIVE_SLICE_STEPS[mySliceStep].label} (รับ ${PROGRESSIVE_SLICE_STEPS[mySliceStep].points} แต้ม)`
                          : "ความยาวสูงสุดแล้ว (5s)"}
                      </span>

                      {mySliceStep < 5 ? (
                        <button
                          type="button"
                          onClick={handleExpandSliceStep}
                          disabled={isExpandingSlice || isExcludedFromBuzz || status !== "question_active"}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-sm active:scale-95 transition cursor-pointer disabled:opacity-50 touch-manipulation"
                        >
                          {isExpandingSlice ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>ขยายเวลา (+วิ) / ฟังเพิ่ม</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-400">
                          ✓ ความยาวสูงสุดแล้ว (5s)
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Excluded feedback banner */}
                {isExcludedFromBuzz && (
                  myExclusionReason === "timed_out" ? (
                    <div className="w-full p-3 lg:p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 text-center shadow-sm animate-in fade-in">
                      <Clock className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>⏰ คุณตอบไม่ทันในข้อนี้ (หมดเวลา)</span>
                    </div>
                  ) : myExclusionReason === "submitted_waiting" ? (
                    <div
                      className={`w-full p-3.5 sm:p-4 rounded-2xl border text-xs sm:text-sm font-bold flex flex-col gap-2.5 shadow-sm animate-in fade-in ${
                        playerAttemptResult === "wrong_exhausted"
                          ? "bg-rose-500/15 border-rose-500/40 text-rose-800 dark:text-rose-200"
                          : "bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-200"
                      }`}
                    >
                      {playerAttemptResult === "correct" ? (
                        <div className="flex items-center justify-center gap-2 text-center text-emerald-700 dark:text-emerald-300 font-extrabold text-sm sm:text-base">
                          <span>🎉 ตอบถูกต้อง! (+{lastCorrectScoreDelta} คะแนน) (รอเพื่อนๆ ตอบครบทุกคน...)</span>
                        </div>
                      ) : playerAttemptResult === "wrong_exhausted" ? (
                        <div className="flex items-center justify-center gap-2 text-center text-rose-600 dark:text-rose-400 font-extrabold text-sm sm:text-base">
                          <span>❌ ยังไม่ถูกต้อง และหมดสิทธิ์ตอบในข้อนี้แล้ว (รอเพื่อนๆ ตอบครบทุกคน...)</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2 text-center">
                          <Loader2 className="w-4 h-4 text-emerald-500 animate-spin shrink-0" />
                          <span>✓ บันทึกคำตอบแล้ว รอเพื่อนๆ ตอบครบทุกคน...</span>
                        </div>
                      )}
                      {waitAllStatus.pendingPlayers.length > 0 ? (
                        <p className="text-center font-semibold text-xs sm:text-sm text-stone-700 dark:text-stone-300">
                          {waitAllStatus.summaryText}
                        </p>
                      ) : (
                        <p className="text-center font-semibold text-xs sm:text-sm text-emerald-600 dark:text-emerald-400">
                          ✓ ทุกคนตอบครบแล้ว กำลังประมวลผล...
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2 border-t border-emerald-500/20">
                        {players.map((p) => {
                          const isSubmitted =
                            (excludedPlayerIds || []).includes(p.id) ||
                            (p.id === myPlayer?.id && myExclusionReason === "submitted_waiting");
                          return (
                            <span
                              key={p.id}
                              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                                isSubmitted
                                  ? "bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 border border-emerald-500/40 shadow-xs"
                                  : "bg-stone-200/80 dark:bg-stone-800/80 text-stone-600 dark:text-stone-400 border border-stone-300 dark:border-stone-700 animate-pulse"
                              }`}
                            >
                              <span
                                className={
                                  isSubmitted
                                    ? "text-emerald-600 dark:text-emerald-400 font-bold"
                                    : "text-amber-500 font-bold"
                                }
                              >
                                {isSubmitted ? "✓" : "⏳"}
                              </span>
                              <span className="truncate max-w-[120px]">{p.displayName}</span>
                              <span className="text-[10px] opacity-75">
                                {isSubmitted ? "(ตอบแล้ว)" : "(ยังไม่ตอบ)"}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ) : myExclusionReason === "surrendered" ? (
                    <div className="w-full p-3 lg:p-3.5 rounded-2xl bg-stone-500/15 border border-stone-400/40 text-stone-700 dark:text-stone-300 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 text-center shadow-sm animate-in fade-in">
                      <span>🏳️ คุณยอมแพ้ในข้อนี้แล้ว (รอข้อถัดไป)</span>
                    </div>
                  ) : myExclusionReason === "wrong_guess" ||
                    playerAttemptResult === "wrong_exhausted" ||
                    lastWrongGuess?.playerId === myPlayer?.id ||
                    wrongGuesses.some(
                      (g) => g.playerId === myPlayer?.id && g.answerText !== "(ยอมแพ้)"
                    ) ? (
                    <div className="w-full p-3 lg:p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 text-center shadow-sm animate-in fade-in">
                      <span>❌ คุณตอบผิดในข้อนี้แล้ว (รอข้อถัดไป)</span>
                    </div>
                  ) : (
                    <div className="w-full p-3 lg:p-3.5 rounded-2xl bg-stone-500/15 border border-stone-400/40 text-stone-700 dark:text-stone-300 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 text-center shadow-sm animate-in fade-in">
                      <span>🏳️ คุณยอมแพ้ในข้อนี้แล้ว (รอข้อถัดไป)</span>
                    </div>
                  )
                )}

                {!isExcludedFromBuzz && wrongAttemptFeedback && (
                  <div className="w-full p-3 lg:p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs sm:text-sm font-bold flex flex-col sm:flex-row items-center justify-between gap-2 shadow-sm animate-in fade-in">
                    <span>{wrongAttemptFeedback}</span>
                    {isProgressiveSlice && mySliceStep < 5 && (
                      <button
                        type="button"
                        onClick={handleExpandSliceStep}
                        disabled={isExpandingSlice}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 shrink-0 shadow-xs active:scale-95 transition cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>ฟังเพิ่มเป็น {PROGRESSIVE_SLICE_STEPS[mySliceStep].label} (+วิ)</span>
                      </button>
                    )}
                  </div>
                )}

                {answerInputMode === "multiple-choice" ? (
                  <div className="w-full max-w-lg lg:max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-3 animate-in fade-in zoom-in-95 duration-200">
                    {(activeQuestion?.choices || []).map((choice, idx) => {
                      const choiceLetter = ["A", "B", "C", "D"][idx] || `${idx + 1}`;
                      const isWrong = clickedWrongChoices.includes(choice.title);
                      return (
                        <button
                          key={choice.id || idx}
                          type="button"
                          disabled={
                            isExcludedFromBuzz ||
                            isSubmittingAnswer ||
                            isWrong ||
                            status !== "question_active" ||
                            (countdownRemaining !== null && countdownRemaining <= 0)
                          }
                          onClick={(event) => {
                            animateChoice(event.currentTarget);
                            handleChoiceSubmit(choice.title);
                          }}
                          className={`min-h-[58px] sm:min-h-[66px] p-4 rounded-2xl border-2 text-left flex items-center gap-3.5 transition-all cursor-pointer touch-manipulation shadow-md ${
                            isWrong
                              ? "bg-rose-500/10 border-rose-500/40 text-rose-400 line-through opacity-60 cursor-not-allowed"
                              : "bg-white/95 dark:bg-stone-900/95 border-stone-200 dark:border-stone-800 hover:border-amber-500 hover:bg-amber-500/10 active:scale-[0.98] text-stone-900 dark:text-white"
                          } disabled:cursor-not-allowed disabled:active:scale-100`}
                        >
                          <span
                            className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 shadow-inner ${
                              isWrong
                                ? "bg-rose-500 text-white"
                                : "bg-amber-500 text-stone-950"
                            }`}
                          >
                            {isWrong ? "✕" : choiceLetter}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm sm:text-base truncate">{choice.title}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  /* Input form */
                  <form onSubmit={handleDirectAnswerSubmit} className="relative space-y-3">
                    <div className="relative">
                      <div className="absolute top-0 left-0 h-12 lg:h-[54px] pl-3.5 lg:pl-4 flex items-center pointer-events-none text-stone-400">
                        {answerInputMode === "autocomplete" ? (
                          <Search className="w-5 h-5 lg:w-6 lg:h-6" />
                        ) : (
                          <Music className="w-5 h-5 lg:w-6 lg:h-6" />
                        )}
                      </div>

                      <input
                        ref={directInputRef}
                        type="text"
                        value={directAnswer}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDirectAnswer(val);
                          setHighlightedIndex(-1);
                          setShowSuggestions(val.trim().length > 0);
                        }}
                        onFocus={() => {
                          if (directAnswer.trim().length > 0) {
                            setShowSuggestions(true);
                          }
                        }}
                        onBlur={() => {
                          setTimeout(() => setShowSuggestions(false), 200);
                        }}
                        onKeyDown={handleDirectInputKeyDown}
                        disabled={
                          isExcludedFromBuzz ||
                          isSubmittingAnswer ||
                          status !== "question_active" ||
                          (countdownRemaining !== null && countdownRemaining <= 0)
                        }
                        placeholder={
                          isExcludedFromBuzz
                            ? "คุณหมดสิทธิ์ตอบในข้อนี้แล้ว"
                            : answerInputMode === "autocomplete"
                            ? "พิมพ์ชื่อเพลง ศิลปิน หรือคำร้อง..."
                            : "พิมพ์ชื่อเพลงที่คิดว่าใช่..."
                        }
                        autoComplete="off"
                        className="w-full min-h-[48px] lg:min-h-[54px] pl-11 lg:pl-12 pr-4 py-3 bg-stone-50 dark:bg-stone-950/90 border-2 border-stone-300 dark:border-stone-700 focus:border-amber-500 rounded-2xl text-stone-900 dark:text-white placeholder-stone-400 dark:placeholder-stone-500 font-medium focus:outline-none focus:ring-4 focus:ring-amber-500/20 text-base lg:text-lg transition disabled:opacity-50 disabled:cursor-not-allowed shadow-inner"
                      />

                      {/* Autocomplete Dropdown List (anchored directly under input) */}
                      {answerInputMode === "autocomplete" && showSuggestions && directSuggestions.length > 0 && !isExcludedFromBuzz && (
                        <div
                          className="relative z-30 mt-1 bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 rounded-2xl p-1.5 overflow-y-auto overscroll-contain space-y-1 shadow-2xl"
                          style={{ maxHeight: "var(--answer-options-height, 15rem)" }}
                        >
                          {directSuggestions.map((song, idx) => {
                            const isHighlighted = idx === highlightedIndex;
                            return (
                              <button
                                key={song.id || idx}
                                ref={(el) => {
                                  directSuggestionsRef.current[idx] = el;
                                }}
                                type="button"
                                disabled={
                                  isExcludedFromBuzz ||
                                  isSubmittingAnswer ||
                                  (countdownRemaining !== null && countdownRemaining <= 0)
                                }
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => handleSelectSuggestion(song.title)}
                                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between text-sm lg:text-base transition cursor-pointer ${
                                  isHighlighted
                                    ? "bg-amber-500 text-stone-950 font-bold"
                                    : "hover:bg-stone-100 dark:hover:bg-stone-800/80 text-stone-800 dark:text-stone-200"
                                } disabled:opacity-50 disabled:cursor-not-allowed`}
                              >
                                <div className="truncate pr-2">
                                  <div className="font-semibold truncate">{song.title}</div>
                                  <div
                                    className={`text-xs truncate ${
                                      isHighlighted ? "text-stone-900" : "text-stone-500 dark:text-stone-400"
                                    }`}
                                  >
                                    {song.artist}
                                  </div>
                                </div>
                                <span
                                  className={`text-[11px] px-2 py-0.5 rounded-full uppercase font-medium shrink-0 ${
                                    isHighlighted
                                      ? "bg-stone-950/20 text-stone-950"
                                      : "bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400"
                                  }`}
                                >
                                  เลือก
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Submit Button */}
                    <button
                      type="submit"
                      disabled={
                        !directAnswer.trim() ||
                        isExcludedFromBuzz ||
                        isSubmittingAnswer ||
                        status !== "question_active" ||
                        (countdownRemaining !== null && countdownRemaining <= 0)
                      }
                      className="w-full min-h-[46px] lg:min-h-[52px] py-3 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-stone-950 font-bold text-base lg:text-lg shadow-md shadow-amber-500/20 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-amber-500 touch-manipulation"
                    >
                      {isSubmittingAnswer ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>กำลังตรวจสอบ...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-5 h-5" />
                          <span>ส่งคำตอบ</span>
                        </>
                      )}
                    </button>
                  </form>
                )}
              </div>
            ) : (
              /* Giant Circular Buzzer Button */
              <BuzzerButton
                status={buzzerButtonStatus}
                buzzedPlayerName={buzzedPlayer?.displayName}
                onBuzz={handleBuzzPress}
                disabled={isPaused || status !== "question_active" || isExcludedFromBuzz || isBuzzing}
                exclusionReason={myExclusionReason}
                remainingAttempts={
                  roomRealtime.remainingAttempts ??
                  (room?.settings?.maxWrongGuesses && room.settings.maxWrongGuesses > 1
                    ? Math.max(
                        0,
                        room.settings.maxWrongGuesses -
                          wrongGuesses.filter((g) => g.playerId === myPlayer?.id).length
                      )
                    : undefined)
                }
                maxWrongGuesses={room?.settings?.maxWrongGuesses}
              />
            )}
          </div>
        )}

        {/* 3. Game Over Screen */}
        {status === "game_over" && (
          <div className="w-full max-w-lg lg:max-w-2xl bg-white/95 dark:bg-stone-900/95 border-2 border-amber-400 rounded-3xl p-7 lg:p-9 text-center shadow-2xl flex flex-col items-center gap-5 animate-in zoom-in-95 duration-200">
            <div className="p-3 bg-amber-500/20 rounded-full text-amber-600 dark:text-amber-300">
              <Trophy className="w-12 h-12 animate-bounce" />
            </div>
            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-amber-600 dark:text-amber-300 tracking-wide">
                จบการแข่งขัน!
              </h2>
              <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">สรุปคะแนนผู้ชนะประจำห้อง</p>
            </div>

            <div className="w-full space-y-2">
              {sortedPlayers.map((p, rank) => {
                const isWinner = rank === 0;
                const avatar = getDeterministicAvatar({ id: p.id, avatarUrl: p.avatarUrl });
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between px-4 py-2.5 rounded-2xl border ${
                      isWinner
                        ? "bg-amber-500/15 border-amber-400/80 text-amber-800 dark:text-amber-200 shadow-sm"
                        : "bg-stone-50 dark:bg-stone-950/80 border-stone-200 dark:border-stone-800 text-stone-700 dark:text-stone-300"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-sm w-5 text-stone-400">
                        #{rank + 1}
                      </span>
                      <span className="text-xl">{avatar}</span>
                      <span className="font-bold text-sm truncate max-w-[140px]">
                        {p.displayName}
                      </span>
                    </div>
                    <span className="font-mono font-black text-base text-amber-600 dark:text-amber-400">
                      {p.score} แต้ม
                    </span>
                  </div>
                );
              })}
            </div>

            {onLeaveRoom && (
              <button
                type="button"
                onClick={onLeaveRoom}
                className="w-full min-h-[44px] py-3.5 px-6 rounded-2xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800/60 font-bold text-base shadow-md transition active:scale-95 cursor-pointer mt-2 touch-manipulation flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>ออกจากห้อง (Leave Room)</span>
              </button>
            )}
          </div>
        )}
      </main>

      {/* ==================================================== */}
      {/* HINT SELECT MODAL: A La Carte hint selection popup   */}
      {/* ==================================================== */}
      <HintSelectModal
        isOpen={Boolean(isHintModalOpen && status === "question_active")}
        onClose={() => {
          setIsHintModalOpen(false);
          setTimeout(() => {
            directInputRef.current?.focus();
          }, 50);
        }}
        currentSong={revealedSong ? revealedSong : undefined}
        hasAlbum={Boolean(activeQuestion?.hasAlbum || myHints?.album)}
        revealedHints={myHints}
        pointsAvailable={pointsAvailable}
        onRequestHint={handleRequestHint}
        isLoading={isRequestingHint}
      />

      {/* ==================================================== */}
      {/* ANSWER MODAL: Opened when current player buzzes      */}
      {/* ==================================================== */}
      {status === "buzzed" && <RoomPause room={roomRealtime} />}
      <AnswerModal
        pausedAt={roomRealtime.pausedAt}
        isOpen={Boolean(gameMode === "buzzer" && isMyBuzz && status === "buzzed")}
        onSubmitAnswer={handleSubmitAnswer}
        inputMode={answerInputMode}
        choices={activeQuestion?.choices}
        songLibrary={effectiveSongLibrary}
        isSubmitting={isSubmittingAnswer}
        timeRemainingSec={room?.settings?.roundTimeoutSec ?? 15}
        buzzDeadline={roomRealtime.buzzDeadline || roomRealtime.buzzedPlayer?.buzzDeadline || null}
        onTimeout={async () => {
          // Auto-submit timeout immediately
          if (isMyBuzz && status === "buzzed" && !isSubmittingAnswer) {
            await handleSubmitAnswer("(หมดเวลา)");
          }
        }}
      />

      {/* ==================================================== */}
      {/* ABORT GAME TO LOBBY CONFIRMATION MODAL (Host only)  */}
      {/* ==================================================== */}
      {isAbortModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="abort-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => !isSubmittingAbort && setIsAbortModalOpen(false)}
        >
          <div
            className="relative w-full max-w-sm sm:max-w-md bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-7 shadow-2xl text-center overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Ambient decorative glow */}
            <div className="absolute -top-12 -left-12 w-32 h-32 bg-amber-500/15 rounded-full blur-2xl pointer-events-none" />
            <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-rose-500/15 rounded-full blur-2xl pointer-events-none" />

            <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500 mb-4">
              <RotateCcw className="w-6 h-6" />
            </div>

            <h3
              id="abort-modal-title"
              className="text-lg sm:text-xl font-black text-stone-900 dark:text-stone-100 mb-2"
            >
              ยกเลิกเกมและกลับสู่ล็อบบี้?
            </h3>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mb-6 leading-relaxed">
              คุณต้องการยกเลิกเกมรอบนี้และพาทุกคนกลับไปที่หน้า Lobby หรือไม่? (คะแนนในรอบปัจจุบันจะถูกรีเซ็ต)
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={isSubmittingAbort}
                onClick={() => {
                  try {
                    soundEffects.click();
                  } catch {}
                  setIsAbortModalOpen(false);
                }}
                className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-bold text-sm hover:bg-stone-200 dark:hover:bg-stone-700 transition active:scale-95 touch-manipulation cursor-pointer disabled:opacity-50"
              >
                เล่นต่อ
              </button>

              <button
                type="button"
                disabled={isSubmittingAbort}
                onClick={async () => {
                  try {
                    soundEffects.click();
                  } catch {}
                  setIsSubmittingAbort(true);
                  try {
                    await resetToLobby();
                    setIsAbortModalOpen(false);
                  } catch (err) {
                    console.error("[GameView] Failed to reset lobby:", err);
                  } finally {
                    setIsSubmittingAbort(false);
                  }
                }}
                className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-stone-950 font-bold text-sm shadow-md shadow-amber-500/20 transition active:scale-95 touch-manipulation cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {isSubmittingAbort ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังกลับ...</span>
                  </>
                ) : (
                  <span>ยืนยันกลับล็อบบี้</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* SINGLE PLAYER AUTO-ABORT NOTICE MODAL (1 player left)*/}
      {/* ==================================================== */}
      {singlePlayerAbortNotice && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="single-player-abort-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div className="relative w-full max-w-sm sm:max-w-md bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-7 shadow-2xl text-center overflow-hidden">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500 mb-4">
              <Users className="w-6 h-6" />
            </div>
            <h3
              id="single-player-abort-title"
              className="text-lg sm:text-xl font-black text-stone-900 dark:text-stone-100 mb-2"
            >
              เหลือผู้เล่นคนเดียวในห้อง
            </h3>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mb-6 leading-relaxed">
              {singlePlayerAbortNotice}
            </p>
            <button
              type="button"
              onClick={async () => {
                setSinglePlayerAbortNotice(null);
                if (isHost && resetToLobby) {
                  try {
                    await resetToLobby({ reason: "single_player_abort" });
                  } catch {}
                }
                onBackToLobby?.();
              }}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-stone-950 font-bold text-sm shadow-md shadow-amber-500/20 transition active:scale-95 touch-manipulation cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>รับทราบและกลับสู่ล็อบบี้</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* BOTTOM BAR: Status cue pill                          */}
      {/* ==================================================== */}
      <footer className="p-3 lg:p-4 pb-safe text-center text-xs lg:text-sm text-stone-500 border-t border-stone-200 dark:border-stone-900 bg-white/80 dark:bg-stone-950/80">
        <p>
          ห้อง: <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{roomCode}</span> •{" "}
          {status === "question_active"
            ? gameMode === "audio-slice"
              ? "ฟังเสียงเสี้ยววินาทีแล้วพิมพ์ชื่อเพลงได้ทันที ใครตอบถูกคนแรกชนะ!"
              : gameMode === "ai-lyrics" || gameMode === "translated-lyrics"
              ? "พิมพ์ชื่อเพลงและส่งคำตอบได้ทันที ใครตอบถูกคนแรกชนะ!"
              : "แตะกริ่งหรือกด Spacebar เพื่อแย่งตอบ"
            : status === "buzzed"
            ? "กำลังตอบคำถาม..."
            : status === "revealing"
            ? "เฉลยเพลงและผู้ชนะรอบ"
            : "รอเริ่มรอบถัดไป"}
        </p>
      </footer>
    </div>
  );
}

export default GameView;
