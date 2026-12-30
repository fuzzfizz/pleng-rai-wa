"use client";

import { isSongEligibleForMode } from "@/lib/song-eligibility";
import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from "react";
import { readSoloSession, saveSoloSession } from "./solo-session";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Volume2,
  VolumeX,
  Play,
  Pause,
  Bell,
  Bot,
  Scissors,
  HelpCircle,
  RotateCcw,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Square,
  Loader2,
  Disc3,
  Filter,
  Lightbulb,
  Tag,
  Calendar,
  UserCheck,
  Languages,
  FastForward,
} from "lucide-react";
import confetti from "canvas-confetti";
import {
  Song,
  GameMode,
  AnswerInputMode,
  Playlist,
  SongFilterConfig,
  HintType,
  AudioSliceType,
  HINT_COSTS,
} from "@/types";
import { HintSelectModal } from "@/components/room/hint-select-modal";
import {
  playBuzzerSound,
  playCorrectSound,
  playWrongSound,
  playCountdownTickSound,
  playClickSound,
  isMuted as isSfxMuted,
  setMuted as setSfxMuted,
} from "@/lib/sound-effects";
import {
  getMasterVolume,
  isMasterMuted,
  subscribeMasterVolume,
  toggleMasterMute,
} from "@/lib/audio-volume";
import { ttsReader, type AIVoiceGender } from "@/lib/tts-reader";
import { checkAnswer, searchSongAutocomplete } from "@/lib/answer-checker";
import { PlaylistService } from "@/lib/services/playlist-service";
import { isPlaylistPlayable } from "@/components/playlist/playlist-utils";
import { useAuth } from "@/hooks/use-auth";
import { SongSourceModal, getSongFilterLabel } from "@/components/common/song-source-modal";
import { SettingsMenu } from "@/components/common/settings-menu";
import {
  formatTime,
  getInitialHookPosition,
  clampSeekTime,
  getVinylAnimationClass,
} from "@/components/room/round-reveal-card";
import {
  PROGRESSIVE_SLICE_STEPS,
  getProgressiveStep,
  calculatePointsForSliceStep,
  calculateSliceStart,
  MAX_PROGRESSIVE_DURATION,
} from "@/lib/audio-slice-utils";
import type { SongCapabilities } from "@/lib/song-eligibility";
import { loadPublicSongLibrary, invalidateSongLibraryCache } from "@/lib/services/song-library-cache";
import { cleanLyricsForGame } from "@/lib/lyrics-cleaner";

function computeHintDeduction(hints: { genre?: string; year?: string; album?: string; artist?: string }): number {
  let deduction = 0;
  if (hints.genre) deduction += HINT_COSTS.genre;
  if (hints.year) deduction += HINT_COSTS.year;
  if (hints.album) deduction += HINT_COSTS.album;
  if (hints.artist) deduction += HINT_COSTS.artist;
  return deduction;
}

type SoloSong = Song & { capabilities?: SongCapabilities };

async function resolveSongSource(filter: SongFilterConfig, library: SoloSong[]): Promise<{
  songs: SoloSong[];
  playlist: Playlist | null;
  notice: string | null;
}> {
  if (filter.type === "playlist" && filter.playlistId) {
    try {
      const result = await PlaylistService.getPlaylistById(filter.playlistId);
      const songs = result?.songs?.filter(song => song.metadata?.playReady === true) ?? [];
      if (result && songs.length) {
        return { songs, playlist: result.playlist, notice: isPlaylistPlayable(songs.length)
          ? null : `เพลย์ลิสต์นี้มี ${songs.length} เพลง (ต่ำกว่า 5 เพลง)` };
      }
    } catch {
      return { songs: [], playlist: null, notice: "โหลดเพลย์ลิสต์ไม่ได้ กรุณาลองอีกครั้ง" };
    }
    return { songs: [], playlist: null, notice: "ไม่พบเพลงที่พร้อมเล่นในเพลย์ลิสต์" };
  }

  const artists = filter.artists?.length ? filter.artists : filter.artist ? [filter.artist] : [];
  const albums = filter.albums?.length ? filter.albums : filter.album ? [filter.album] : [];
  const songs = library.filter(song => {
    if (filter.type === "genre") return filter.genreIds?.length ? filter.genreIds.includes(song.genreId ?? "") : song.genreId === filter.genreId;
    if (filter.type === "era") return filter.eraIds?.length ? filter.eraIds.includes(song.era ?? "") : song.era === filter.era;
    if (filter.type === "artist") return artists.includes(song.artist);
    if (filter.type === "album") return albums.includes(song.album ?? "");
    return true;
  });
  return { songs, playlist: null, notice: null };
}

function SoloPlayContent() {
  const searchParams = useSearchParams();
  const queryPlaylistId = searchParams.get("playlistId");
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  const storageKey = JSON.stringify(["solo-v1", user?.id ?? null, queryPlaylistId]);
  return <SoloGame key={storageKey} storageKey={storageKey} queryPlaylistId={queryPlaylistId} userId={user?.id} />;
}

function SoloGame({ storageKey, queryPlaylistId, userId }: {
  storageKey: string;
  queryPlaylistId: string | null;
  userId?: string;
}) {
  const [isPaused, setIsPaused] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const restoredStart = useRef<number | null>(null);

  // Playlists State
  const [availablePlaylists, setAvailablePlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>("all");
  const [activePlaylist, setActivePlaylist] = useState<Playlist | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<SongFilterConfig>({ type: "all" });
  const [isSongSourceModalOpen, setIsSongSourceModalOpen] = useState<boolean>(false);
  const [isLoadingPlaylists, setIsLoadingPlaylists] = useState<boolean>(true);
  const [isLoadingSongs, setIsLoadingSongs] = useState<boolean>(true);
  const [playlistNotice, setPlaylistNotice] = useState<string | null>(null);
  const defaultLibrarySongsRef = useRef<Song[]>([]);

  // Game Setup State
  const [sourceSongs, setSongsPool] = useState<SoloSong[]>([]);
  const [currentSongIndex, setCurrentSongIndex] = useState(0);
  const [gameMode, setGameMode] = useState<GameMode>("audio-slice");
  const [inputMode, setInputMode] = useState<AnswerInputMode>("autocomplete");
  const [sliceType, setSliceType] = useState<AudioSliceType>("progressive");
  const [sliceStep, setSliceStep] = useState<number>(1);
  const [totalScore, setTotalScore] = useState<number>(0);
  const [sliceDuration, setSliceDuration] = useState<number>(1.0);
  const [lyricsType, setLyricsType] = useState<"chorus" | "full" | "intro">("chorus");
  const [voiceGender, setVoiceGender] = useState<AIVoiceGender>("female");
  const [roundSliceStartSec, setRoundSliceStartSec] = useState<number>(0);

  // Effective slice duration based on sliceType (progressive Heardle ladder vs fixed)
  const effectiveSliceDuration =
    sliceType === "progressive"
      ? (PROGRESSIVE_SLICE_STEPS[sliceStep - 1]?.durationSec ?? PROGRESSIVE_SLICE_STEPS[0].durationSec)
      : sliceDuration;

  // Gameplay State
  const [hintLevel, setHintLevel] = useState<number>(0);
  const [revealedHints, setRevealedHints] = useState<{ genre?: string; year?: string; album?: string; artist?: string }>({});

  const currentStepConfig =
    PROGRESSIVE_SLICE_STEPS[sliceStep - 1] || PROGRESSIVE_SLICE_STEPS[0];
  const currentHintDeduction = computeHintDeduction(revealedHints ?? {});
  const potentialPoints = calculatePointsForSliceStep(sliceStep, currentHintDeduction);
  const [isHintModalOpen, setIsHintModalOpen] = useState(false);
  const answerInputRef = useRef<HTMLInputElement | null>(null);
  const [isRevealed, setIsRevealed] = useState(false);
  const [userGuess, setUserGuess] = useState("");
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState<Song[]>([]);
  const [feedback, setFeedback] = useState<{ isCorrect: boolean; message: string } | null>(null);

  // Audio / Buzzer / AI Lyrics State
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isBuzzed, setIsBuzzed] = useState(false);
  const [buzzerCountdown, setBuzzerCountdown] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isAITalking, setIsAITalking] = useState(false);
  const [translatedLyrics, setTranslatedLyrics] = useState<string>("");
  const [isLoadingTranslation, setIsLoadingTranslation] = useState<boolean>(false);
  const [revealCurrentTime, setRevealCurrentTime] = useState<number>(0);
  const [revealDuration, setRevealDuration] = useState<number>(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pausedAudio = useRef<HTMLAudioElement | null>(null);

  // Sync audio element volume with master volume in real-time
  useEffect(() => {
    const unsubscribe = subscribeMasterVolume((newVol) => {
      if (audioRef.current) {
        audioRef.current.volume = Math.max(0, Math.min(1, newVol));
        audioRef.current.muted = newVol === 0 || isMasterMuted();
      }
      setIsMuted(newVol === 0 || isMasterMuted());
    });
    return () => unsubscribe();
  }, []);

  const [buzzerPlayRegion, setBuzzerPlayRegion] = useState<"hook" | "entire_song">("entire_song");
  const songsPool = useMemo(() => sourceSongs.filter(song =>
    isSongEligibleForMode(song.capabilities ?? song, {
      gameMode, lyricsType, buzzerPlayRegion, sliceRandomRegion: "entire_song",
    })
  ), [sourceSongs, gameMode, lyricsType, buzzerPlayRegion]);

  const selectedSong = songsPool[currentSongIndex] ?? songsPool[0];
  const [roundSong, setRoundSong] = useState<Song | null>(null);
  const [roundRetry, setRoundRetry] = useState(0);
  const [failedSongId, setFailedSongId] = useState<string | null>(null);
  const currentSong = selectedSong?.id === roundSong?.id ? roundSong : null;
  const roundFailed = Boolean(selectedSong && failedSongId === selectedSong.id);
  const loadingRound = selectedSong && !currentSong && !roundFailed;

  useEffect(() => {
    if (!selectedSong) {
      setRoundSong(null);
      return;
    }
    const controller = new AbortController();
    setFailedSongId(null);
    setRoundSong(null);
    fetch(`/api/songs/solo?id=${encodeURIComponent(selectedSong.id)}`, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error("Song unavailable");
        return res.json();
      })
      .then(({ song }) => {
        if (song?.id !== selectedSong.id) throw new Error("Unexpected song");
        if (!controller.signal.aborted) setRoundSong(song);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedSongId(selectedSong.id);
      });
    return () => controller.abort();
  }, [selectedSong?.id, roundRetry]);

  // Recalculate randomized slice start whenever the current song/round changes
  useEffect(() => {
    if (currentSong) {
      const maxDur = sliceType === "progressive" ? MAX_PROGRESSIVE_DURATION : sliceDuration;
      const start = restoredStart.current;
      setRoundSliceStartSec(start !== null && start + maxDur <= (currentSong.durationSec ?? Infinity)
        ? start : calculateSliceStart(currentSong, maxDur));
      restoredStart.current = null;
    }
  }, [currentSongIndex, currentSong, sliceType, sliceDuration]);

  // Helper to reset round sounds & answers
  const resetRoundState = () => {
    audioRef.current?.pause();
    ttsReader.stopSpeaking();

    setIsPlayingAudio(false);
    setIsBuzzed(false);
    setBuzzerCountdown(null);
    setIsRevealed(false);
    setRevealCurrentTime(0);
    setRevealDuration(0);
    setHintLevel(0);
    setRevealedHints({});
    setIsHintModalOpen(false);
    setUserGuess("");
    setFeedback(null);
    setAutocompleteSuggestions([]);
    setIsAITalking(false);
    setTranslatedLyrics("");
    setIsLoadingTranslation(false);
    setSliceStep(1);
  };

  // Initial load: library songs + playlists + optional query param playlist
  useEffect(() => {
    setIsMuted(isMasterMuted());
    let isMounted = true;
    const saved = readSoloSession(storageKey);

    async function initialize() {
      setIsLoadingPlaylists(true);

      let librarySongs: Song[] = [];
      try {
        const res = await fetch("/api/songs?limit=1000");
        if (!res.ok) throw new Error("Catalog unavailable");
        const data = await res.json();
        if (data.success && Array.isArray(data.songs)) {
          librarySongs = data.songs;
        }
      } catch {
        if (isMounted) setPlaylistNotice("โหลดคลังเพลงไม่ได้ กรุณาลองอีกครั้ง");
      }
      if (!isMounted) return;
      defaultLibrarySongsRef.current = librarySongs;
      const filter = saved?.filter ?? (queryPlaylistId
        ? { type: "playlist" as const, playlistId: queryPlaylistId }
        : { type: "all" as const });
      const loadSource = async () => {
        const source = await resolveSongSource(filter, librarySongs);
        if (!isMounted) return;
        setSongsPool(source.songs);
        setActivePlaylist(source.playlist);
        setSelectedFilter(filter);
        setSelectedPlaylistId(filter.playlistId ?? "all");
        if (source.notice) setPlaylistNotice(source.notice);

        if (saved) {
          setGameMode(saved.gameMode);
          setInputMode(saved.inputMode);
          setSliceType(saved.sliceType);
          setSliceDuration(saved.sliceDuration);
          setLyricsType(saved.lyricsType);
          setVoiceGender(saved.voiceGender);
          setBuzzerPlayRegion(saved.buzzerPlayRegion);
          setTotalScore(saved.totalScore);
          const playable = source.songs.filter(song => isSongEligibleForMode(song.capabilities ?? song, {
            gameMode: saved.gameMode, lyricsType: saved.lyricsType,
            buzzerPlayRegion: saved.buzzerPlayRegion, sliceRandomRegion: "entire_song",
          }));
          const index = playable.findIndex(song => song.id === saved.songId);
          if (index >= 0) {
            restoredStart.current = saved.roundSliceStartSec;
            setCurrentSongIndex(index);
            setSliceStep(saved.sliceStep);
            setRevealedHints(saved.revealedHints);
            setHintLevel(Object.keys(saved.revealedHints).length);
            setUserGuess(saved.userGuess);
            setIsRevealed(saved.isRevealed);
            setIsBuzzed(saved.isBuzzed);
            setBuzzerCountdown(saved.buzzerCountdown);
            setIsPaused(true);
          }
        }
        setIsLoadingSongs(false);
      };
      const loadingSource = loadSource();

      // 2. Fetch playlists
      try {
        const publicPromise = PlaylistService.getPublicPlaylists();
        const userPromise = userId
          ? PlaylistService.getUserPlaylists(userId)
          : Promise.resolve([]);

        const [publicList, userList] = await Promise.all([
          publicPromise.catch(() => []),
          userPromise.catch(() => []),
        ]);

        const map = new Map<string, Playlist>();
        for (const p of userList) map.set(p.id, p);
        for (const p of publicList) {
          if (!map.has(p.id)) map.set(p.id, p);
        }
        const merged = Array.from(map.values());
        if (isMounted) {
          setAvailablePlaylists(merged);
        }
      } catch (err) {
        console.warn("Could not load playlists for solo play:", err);
      } finally {
        if (isMounted) setIsLoadingPlaylists(false);
      }

      await loadingSource;
    }

    initialize();

    return () => {
      isMounted = false;
      ttsReader.stopSpeaking();
      audioRef.current?.pause();
    };
  }, [storageKey, userId, queryPlaylistId]);

  // Autoplay hook audio when answer is revealed in Solo mode
  useEffect(() => {
    if (!isPaused && isRevealed && currentSong?.audioUrl) {
      audioRef.current?.pause();
      const audio = new Audio(currentSong.audioUrl);
      const startSec = getInitialHookPosition(currentSong.hookStartSec);
      audio.currentTime = startSec;
      setRevealCurrentTime(startSec);
      audio.loop = true;
      audio.volume = getMasterVolume();
      audio.muted = isMasterMuted();
      audio.ontimeupdate = () => {
        setRevealCurrentTime(audio.currentTime);
      };
      audio.onloadedmetadata = () => {
        if (!isNaN(audio.duration) && audio.duration > 0) {
          setRevealDuration(audio.duration);
        }
      };
      audio.ondurationchange = () => {
        if (!isNaN(audio.duration) && audio.duration > 0) {
          setRevealDuration(audio.duration);
        }
      };
      audio.onplay = () => setIsPlayingAudio(true);
      audio.onpause = () => setIsPlayingAudio(false);
      audio.onended = () => setIsPlayingAudio(false);
      audioRef.current = audio;
      setIsPlayingAudio(true);
      audio.play().catch(() => {
        setIsPlayingAudio(false);
      });

      return () => {
        audio.pause();
        audio.ontimeupdate = null;
        audio.onloadedmetadata = null;
        audio.ondurationchange = null;
        audio.onplay = null;
        audio.onpause = null;
        audio.onended = null;
      };
    }
  }, [isPaused, isRevealed, currentSong?.audioUrl, currentSong?.hookStartSec]);

  // Handle seeking in solo reveal player
  const handleRevealSeek = (newTime: number) => {
    const clamped = clampSeekTime(newTime, revealDuration || 100);
    setRevealCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  // Handle play/pause toggle in solo reveal player
  const handleToggleRevealAudio = () => {
    if (!audioRef.current) return;
    if (isPlayingAudio) {
      audioRef.current.pause();
      setIsPlayingAudio(false);
    } else {
      audioRef.current.volume = getMasterVolume();
      audioRef.current.muted = isMasterMuted();
      audioRef.current
        .play()
        .then(() => setIsPlayingAudio(true))
        .catch(() => setIsPlayingAudio(false));
    }
  };

  // Handler for user applying filters from SongSourceModal
  const handleApplyFilter = async (filter: SongFilterConfig) => {
    resetRoundState();
    setSelectedFilter(filter);
    setIsLoadingSongs(true);
    setPlaylistNotice(null);

    const source = await resolveSongSource(filter, defaultLibrarySongsRef.current);
    setSongsPool(source.songs);
    setActivePlaylist(source.playlist);
    setSelectedPlaylistId(filter.playlistId ?? "all");
    setPlaylistNotice(source.notice);
    setCurrentSongIndex(0);
    setIsLoadingSongs(false);
  };

  // Handler for user switching playlist in dropdown (legacy backward compatibility)
  const handleSelectPlaylist = async (playlistId: string) => {
    if (playlistId === "all" || !playlistId) {
      await handleApplyFilter({ type: "all" });
    } else {
      await handleApplyFilter({ type: "playlist", playlistId });
    }
  };

  useEffect(() => {
    if (!currentSong || isLoadingSongs || isPaused) return;
    setSaveFailed(!saveSoloSession(storageKey, {
      songId: currentSong.id, filter: selectedFilter, gameMode, inputMode, sliceType, sliceStep,
      sliceDuration, roundSliceStartSec, lyricsType, voiceGender, buzzerPlayRegion, totalScore,
      revealedHints, userGuess, isRevealed, isBuzzed, buzzerCountdown,
    }));
  }, [storageKey, currentSong, isLoadingSongs, isPaused, selectedFilter, gameMode, inputMode,
    sliceType, sliceStep, sliceDuration, roundSliceStartSec, lyricsType, voiceGender,
    buzzerPlayRegion, totalScore, revealedHints, userGuess, isRevealed, isBuzzed, buzzerCountdown]);

  const pauseGame = useCallback(() => {
    pausedAudio.current = isPlayingAudio && !isRevealed ? audioRef.current : null;
    audioRef.current?.pause();
    ttsReader.stopSpeaking();
    setIsAITalking(false);
    setIsPlayingAudio(false);
    setIsPaused(true);
  }, [isPlayingAudio, isRevealed]);

  useEffect(() => {
    if (!currentSong || isPaused) return;
    const onVisibilityChange = () => {
      if (document.hidden) pauseGame();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [currentSong, isPaused, pauseGame]);

  const resumeGame = () => {
    setIsPaused(false);
    const audio = pausedAudio.current;
    pausedAudio.current = null;
    if (audio && !audio.ended) {
      setIsPlayingAudio(true);
      audio.play().catch(() => setIsPlayingAudio(false));
    }
  };

  const startOver = () => {
    setSaveFailed(!saveSoloSession(storageKey, null));
    resetRoundState();
    pausedAudio.current = null;
    setTotalScore(0);
    setCurrentSongIndex(songsPool.length > 1 ? (currentSongIndex + 1) % songsPool.length : 0);
    setIsPaused(false);
  };

  // Keyboard shortcut for Buzzer (Spacebar)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isPaused && e.code === "Space" && gameMode === "buzzer" && isPlayingAudio && !isBuzzed && !isRevealed) {
        e.preventDefault();
        handleBuzz();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [gameMode, isPlayingAudio, isBuzzed, isRevealed, isPaused]);

  // Clean up sounds and speech on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      ttsReader.stopSpeaking();

    };
  }, []);

  // Sound Mute Toggle
  const toggleMute = () => {
    const isNowMuted = toggleMasterMute();
    setIsMuted(isNowMuted);
    if (audioRef.current) {
      audioRef.current.muted = isNowMuted;
      audioRef.current.volume = isNowMuted ? 0 : getMasterVolume();
    }
  };

  // Play Audio Slice
  const handlePlaySlice = async (customDuration?: number) => {
    if (!currentSong) return;
    playClickSound();
    audioRef.current?.pause();

    const duration =
      typeof customDuration === "number" && customDuration > 0
        ? customDuration
        : effectiveSliceDuration;

    // Use randomized slice start calculated for this round
    const startSec = roundSliceStartSec;
    const sliceUrl = `/api/audio/slice?id=${currentSong.id}&start=${startSec}&duration=${duration}`;

    const audio = new Audio(sliceUrl);
    audio.volume = getMasterVolume();
    audio.muted = isMasterMuted();
    audioRef.current = audio;
    setIsPlayingAudio(true);

    audio.onended = () => setIsPlayingAudio(false);
    audio.onerror = () => {
      if (audioRef.current !== audio || pausedAudio.current === audio) return;
      // Fallback: If slice route fails, play direct song audio from hook timestamp
      if (currentSong.audioUrl && currentSong.audioUrl.startsWith("http")) {
        try {
          const fallbackAudio = new Audio(currentSong.audioUrl);
          fallbackAudio.currentTime = startSec;
          fallbackAudio.volume = getMasterVolume();
          fallbackAudio.muted = isMasterMuted();
          audioRef.current = fallbackAudio;
          fallbackAudio.onended = () => setIsPlayingAudio(false);
          fallbackAudio.ontimeupdate = () => {
            if (fallbackAudio.currentTime >= startSec + duration) {
              fallbackAudio.pause();
              if (audioRef.current === fallbackAudio) setIsPlayingAudio(false);
            }
          };
          fallbackAudio
            .play()
            .catch(() => {
              setIsPlayingAudio(false);
              playCountdownTickSound(5);
            });
          return;
        } catch {
          // Continue to error indicator
        }
      }
      setIsPlayingAudio(false);
      // Play a short synth tone indicator if audio file isn't uploaded yet
      playCountdownTickSound(5);
    };

    try {
      await audio.play();
    } catch {
      setIsPlayingAudio(false);
    }
  };

  // Advance progressive slice step to reveal longer audio snippet and play immediately
  const handleAdvanceStep = () => {
    if (sliceStep >= 5) return;
    const nextStepNum = sliceStep + 1;
    setSliceStep(nextStepNum);
    const nextStepConfig = PROGRESSIVE_SLICE_STEPS[nextStepNum - 1];
    if (nextStepConfig) {
      handlePlaySlice(nextStepConfig.durationSec);
    }
  };

  // Start Buzzer Game Mode song stream
  const handleToggleBuzzerSong = () => {
    if (!currentSong) return;
    if (isPlayingAudio) {
      audioRef.current?.pause();
      setIsPlayingAudio(false);
    } else {
      playClickSound();
      const audio = new Audio(currentSong.audioUrl);
      if (buzzerPlayRegion === "hook") audio.currentTime = currentSong.hookStartSec ?? 0;
      audio.volume = getMasterVolume();
      audio.muted = isMasterMuted();
      audioRef.current = audio;
      audio.onended = () => setIsPlayingAudio(false);
      audio.onerror = () => {
        setIsPlayingAudio(false);
        playCountdownTickSound(3);
      };
      audio.play().catch(() => {
        // Simulated tone if audio file is offline
        setIsPlayingAudio(false);
        playCountdownTickSound(3);
      });
      setIsPlayingAudio(true);
    }
  };

  // Hit Buzzer!
  const handleBuzz = () => {
    if (!currentSong) return;
    if (isBuzzed || isRevealed) return;
    audioRef.current?.pause();
    setIsPlayingAudio(false);
    setIsBuzzed(true);
    playBuzzerSound();
    if (typeof window !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate?.([45]);
    }

    // Start 15-second answer countdown
    setBuzzerCountdown(15);
  };

  useEffect(() => {
    if (isPaused || isRevealed || buzzerCountdown === null) return;
    if (buzzerCountdown === 0) {
      playWrongSound();
      setFeedback({ isCorrect: false, message: "หมดเวลาตอบคำถาม!" });
      setIsRevealed(true);
      return;
    }
    const timer = setTimeout(() => {
      if (buzzerCountdown <= 3) playCountdownTickSound(buzzerCountdown);
      setBuzzerCountdown(buzzerCountdown - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [isPaused, isRevealed, buzzerCountdown]);

  // Play AI Lyrics
  const handleSpeakLyrics = () => {
    if (!currentSong) return;
    playClickSound();
    const rawLyrics =
      lyricsType === "full"
        ? currentSong.lyricsFull || currentSong.lyricsChorus || currentSong.lyricsIntro || ""
        : lyricsType === "chorus"
        ? currentSong.lyricsChorus || currentSong.lyricsFull || currentSong.lyricsIntro || ""
        : currentSong.lyricsIntro || currentSong.lyricsChorus || currentSong.lyricsFull || "";

    const cleaned = cleanLyricsForGame(rawLyrics);
    const lyrics = cleaned.trim().length > 0 ? cleaned : "ไม่มีเนื้อเพลง";

    setIsAITalking(true);
    ttsReader.speakLyrics(lyrics, {
      gender: voiceGender,
      onEnd: () => setIsAITalking(false),
      onError: () => setIsAITalking(false),
    });
  };

  const handleStopSpeaking = () => {
    ttsReader.stopSpeaking();
    setIsAITalking(false);
  };

  // Fetch translated lyrics (always full song so player reads and finds chorus themselves)
  useEffect(() => {
    if (gameMode !== "translated-lyrics" || !currentSong) return;

    const rawText =
      currentSong.lyricsFull || currentSong.lyricsChorus || currentSong.lyricsIntro || "";
    const sourceText = cleanLyricsForGame(rawText);

    if (!sourceText || !sourceText.trim()) {
      setTranslatedLyrics("ไม่พบเนื้อเพลงของเพลงนี้");
      return;
    }

    let isMounted = true;
    setIsLoadingTranslation(true);

    fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: sourceText }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && (data.translation || data.translated)) {
          setTranslatedLyrics(data.translation || data.translated);
        } else {
          setTranslatedLyrics(sourceText);
        }
      })
      .catch(() => {
        if (isMounted) setTranslatedLyrics(sourceText);
      })
      .finally(() => {
        if (isMounted) setIsLoadingTranslation(false);
      });

    return () => {
      isMounted = false;
    };
  }, [gameMode, currentSong?.id, currentSong?.lyricsFull, currentSong?.lyricsChorus, currentSong?.lyricsIntro]);

  // Autocomplete search
  const handleInputChange = (text: string) => {
    setUserGuess(text);
    if (inputMode === "autocomplete" && text.trim().length > 0) {
      const results = searchSongAutocomplete(text, songsPool, 20);
      setAutocompleteSuggestions(results);
    } else {
      setAutocompleteSuggestions([]);
    }
  };

  // Submit Answer
  const handleSubmitAnswer = (answerToSubmit?: string) => {
    if (!currentSong || isPaused || isRevealed) return;
    const finalAnswer = (answerToSubmit ?? userGuess).trim();
    if (!finalAnswer) return;

    setBuzzerCountdown(null);

    const result = checkAnswer(finalAnswer, currentSong);

    if (result.isCorrect) {
      playCorrectSound();
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });

      let pointsAwarded: number | null = null;
      if (gameMode === "audio-slice" && sliceType === "progressive") {
        const hintDeduction = computeHintDeduction(revealedHints);
        const pts = calculatePointsForSliceStep(sliceStep, hintDeduction);
        pointsAwarded = pts;
        setTotalScore((prev) => prev + pts);
      }

      setFeedback({
        isCorrect: true,
        message:
          pointsAwarded !== null
            ? `ถูกต้อง! เพลง "${currentSong.title}" โดย ${currentSong.artist} (+${pointsAwarded} คะแนน)`
            : `ถูกต้อง! เพลง "${currentSong.title}" โดย ${currentSong.artist} (ตรงกับ: ${result.matchedAs})`,
      });
      setIsRevealed(true);
    } else {
      playWrongSound();
      setFeedback({
        isCorrect: false,
        message: `ยังไม่ถูกนะ ลองฟังอีกรอบ หรือเดาใหม่!`,
      });
    }
  };

  // A La Carte Hint handler
  const handleRequestHint = (type: HintType) => {
    if (!currentSong) return;
    playClickSound();
    let text = "";
    if (type === "genre") {
      text = currentSong.genre?.nameTh || "เพลงไทยยอดนิยม";
    } else if (type === "year") {
      const year = currentSong.releaseYear;
      const era = currentSong.era;
      text = year ? `ปี ${year}${era ? ` (${era})` : ""}` : `ยุค ${era || "ไม่ระบุ"}`;
    } else if (type === "album") {
      text = currentSong.album || "";
    } else if (type === "artist") {
      text = currentSong.artist || "ศิลปินไม่ระบุ";
    }

    setRevealedHints((prev) => ({ ...prev, [type]: text }));
    setHintLevel((l) => Math.min(4, l + 1));
    setTimeout(() => {
      answerInputRef.current?.focus();
    }, 50);
  };

  // Next Question
  const handleNextSong = () => {
    playClickSound();
    resetRoundState();

    // Pick next random song
    if (songsPool.length === 0) return;
    const nextIdx = (currentSongIndex + 1) % songsPool.length;
    setCurrentSongIndex(nextIdx);
    const nextSong = songsPool[nextIdx];
    if (nextSong) {
      const maxDur = sliceType === "progressive" ? MAX_PROGRESSIVE_DURATION : sliceDuration;
      setRoundSliceStartSec(calculateSliceStart(nextSong, maxDur));
    }
  };

  if (isPaused && currentSong) {
    return (
      <main className="min-h-[100dvh] grid place-content-center gap-4 text-center p-6">
        <h1 className="text-2xl font-bold">พักเกมอยู่</h1>
        <p>เพลงที่ {currentSongIndex + 1} จาก {songsPool.length}</p>
        {saveFailed && <p role="alert">บันทึกเกมไม่ได้ หากปิดหน้านี้อาจเสียความคืบหน้า</p>}
        <button className="rounded-xl bg-amber-500 text-stone-950 font-bold p-3" onClick={resumeGame}>เล่นต่อ</button>
        <button className="p-3 underline" onClick={startOver}>เริ่มเกมใหม่</button>
        <Link href="/" className="p-3">กลับหน้าหลัก</Link>
      </main>
    );
  }

  return (
    <div className="min-h-screen min-h-[100dvh] bg-[var(--background)] text-stone-900 dark:text-stone-100 flex flex-col font-sans bg-radial-glow overflow-x-hidden pt-safe pb-safe">
      {/* Top Bar */}
      <header className="border-b border-stone-200 dark:border-stone-800/80 bg-stone-50/80 dark:bg-stone-900/60 backdrop-blur-md px-4 sm:px-8 lg:px-12 py-3 lg:py-4 sticky top-0 z-30 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="w-11 h-11 min-h-[44px] min-w-[44px] p-2.5 shrink-0 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 flex items-center justify-center text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white transition-colors touch-manipulation cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-sm sm:text-base lg:text-lg font-bold font-serif text-stone-900 dark:text-white flex items-center gap-2">
              <span>โหมดเล่นคนเดียว</span>
              <span className="text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded-full font-semibold">
                Solo Play
              </span>
              {gameMode === "audio-slice" && sliceType === "progressive" && (
                <span className="text-[11px] sm:text-xs bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 px-2.5 py-0.5 rounded-full font-bold ml-1">
                  ⭐ {totalScore} แต้ม
                </span>
              )}
            </h1>
          </div>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2">
          <button type="button" disabled={!currentSong || isLoadingSongs} onClick={pauseGame}
            aria-label="พักเกม" title="พักเกม"
            className="min-h-11 min-w-11 flex items-center justify-center gap-1 rounded-xl border border-stone-300 dark:border-stone-700 disabled:opacity-50">
            <Pause className="w-4 h-4" /><span className="hidden sm:inline text-xs">พักเกม</span>
          </button>
          <SettingsMenu />
          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? "เปิดเสียง" : "ปิดเสียง"}
            className={`w-11 h-11 min-h-[44px] min-w-[44px] p-2.5 shrink-0 rounded-xl border flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${
              isMuted
                ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                : "border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
            }`}
            title={isMuted ? "เปิดเสียง" : "ปิดเสียง"}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Arena */}
      <main className="flex-1 max-w-3xl lg:max-w-5xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col justify-center gap-6 lg:gap-8">
        {/* Song Source Filter Card */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3.5 sm:px-4 sm:py-3 bg-white/70 dark:bg-stone-900/70 border border-stone-200 dark:border-stone-800 rounded-2xl backdrop-blur-md shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 shrink-0">
              <Disc3 className="w-4 h-4 animate-[spin_8s_linear_infinite]" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-stone-400 uppercase tracking-wider">
                แหล่งเพลงสำหรับเล่นคนเดียว
              </div>
              <div className="text-xs sm:text-sm font-bold text-stone-900 dark:text-white truncate">
                {getSongFilterLabel(selectedFilter, activePlaylist?.title)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isLoadingSongs && (
              <span className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>กำลังโหลด...</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsSongSourceModalOpen(true)}
              className="w-full sm:w-auto px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer min-h-[38px]"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>เลือกแหล่งเพลง / กรองเพลง</span>
            </button>
          </div>
        </div>

        {playlistNotice && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span>{playlistNotice}</span>
          </div>
        )}

        {/* Mode Selector Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-stone-100 dark:bg-stone-900/80 p-1.5 rounded-2xl border border-stone-200 dark:border-stone-800">
          <button
            onClick={() => {
              resetRoundState();
              setCurrentSongIndex(0);
              setGameMode("audio-slice");
            }}
            className={`min-h-[44px] lg:min-h-[50px] py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl text-xs lg:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              gameMode === "audio-slice" ? "bg-amber-500 text-stone-950 shadow-sm" : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Audio Slice</span>
          </button>

          <button
            onClick={() => {
              resetRoundState();
              setCurrentSongIndex(0);
              setGameMode("buzzer");
            }}
            className={`min-h-[44px] lg:min-h-[50px] py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl text-xs lg:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              gameMode === "buzzer" ? "bg-amber-500 text-stone-950 shadow-sm" : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Buzzer แย่งตอบ</span>
          </button>

          <button
            onClick={() => {
              resetRoundState();
              setCurrentSongIndex(0);
              setGameMode("ai-lyrics");
            }}
            className={`min-h-[44px] lg:min-h-[50px] py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl text-xs lg:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              gameMode === "ai-lyrics" ? "bg-amber-500 text-stone-950 shadow-sm" : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>AI อ่านเนื้อเพลง</span>
          </button>

          <button
            onClick={() => {
              resetRoundState();
              setCurrentSongIndex(0);
              setGameMode("translated-lyrics");
            }}
            className={`min-h-[44px] lg:min-h-[50px] py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl text-xs lg:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              gameMode === "translated-lyrics" ? "bg-amber-500 text-stone-950 shadow-sm" : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
            }`}
          >
            <Languages className="w-3.5 h-3.5" />
            <span>แปลไทย-อังกฤษ</span>
          </button>
        </div>

        {/* Game Mode Interactive Play Area */}
        <div className="bg-white/80 dark:bg-stone-900/90 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 lg:p-10 shadow-sm dark:shadow-2xl backdrop-blur-xl relative overflow-hidden">
          {gameMode === "buzzer" && (
            <label className="flex items-center justify-center gap-3 py-3 text-sm">
              เริ่มเล่นเพลงจาก
              <select
                className="rounded-lg border bg-white p-2 dark:bg-stone-900"
                disabled={isPlayingAudio || isBuzzed}
                value={buzzerPlayRegion}
                onChange={event => {
                  resetRoundState();
                  setBuzzerPlayRegion(event.target.value === "hook" ? "hook" : "entire_song");
                  setCurrentSongIndex(0);
                }}
              >
                <option value="entire_song">ต้นเพลง</option>
                <option value="hook">ท่อนฮุก</option>
              </select>
            </label>
          )}

          {gameMode === "ai-lyrics" && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    resetRoundState();
                    setCurrentSongIndex(0);
                    setLyricsType("chorus");
                  }}
                  className={`min-h-[44px] lg:min-h-[48px] px-4 lg:px-5 py-2 lg:py-2.5 rounded-xl text-xs lg:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center touch-manipulation ${
                    lyricsType === "chorus" || !lyricsType
                      ? "bg-amber-500 text-stone-950 shadow-sm"
                      : "bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                  }`}
                >
                  🎵 ท่อนฮุก (Chorus)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetRoundState();
                    setCurrentSongIndex(0);
                    setLyricsType("intro");
                  }}
                  className={`min-h-[44px] lg:min-h-[48px] px-4 lg:px-5 py-2 lg:py-2.5 rounded-xl text-xs lg:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center touch-manipulation ${
                    lyricsType === "intro"
                      ? "bg-amber-500 text-stone-950 shadow-sm"
                      : "bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                  }`}
                >
                  🎼 ท่อนเปิด (Intro)
                </button>
              </div>
          )}

          {isLoadingSongs || loadingRound ? (
            <div className="flex flex-col items-center justify-center py-20 space-y-4 text-center">
              <Loader2 className="w-10 h-10 animate-spin text-amber-500" />
              <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
                กำลังโหลดคลังเพลง...
              </p>
            </div>
          ) : !currentSong || songsPool.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 space-y-4 text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <HelpCircle className="w-6 h-6" />
              </div>
              <div className="max-w-md">
                <h4 className="text-base font-bold text-stone-900 dark:text-white mb-1">
                  {roundFailed ? "โหลดเพลงนี้ไม่สำเร็จ" : "ไม่พบเพลงที่ตรงกับตัวกรอง"}
                </h4>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  {roundFailed ? "ลองโหลดอีกครั้งหรือเปลี่ยนแหล่งเพลง" : playlistNotice || "ไม่พบเพลงในเงื่อนไขที่เลือก กรุณาเลือกแหล่งเพลงหรือตัวกรองอื่น"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => roundFailed ? setRoundRetry(value => value + 1) : handleApplyFilter({ type: "all" })}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs transition-all shadow-sm cursor-pointer"
              >
                {roundFailed ? "ลองอีกครั้ง" : "ดูเพลงทั้งหมด"}
              </button>
            </div>
          ) : (
            <>
              {/* Track counter badge */}
              <div className="flex items-center justify-between mb-6">
                <span className="text-xs lg:text-sm font-medium text-stone-500 dark:text-stone-400">
                  ข้อที่ {currentSongIndex + 1} จาก {songsPool.length} เพลง
                </span>

                {currentSong.era && (
                  <span className="text-xs lg:text-sm bg-stone-100 dark:bg-stone-800/80 text-amber-700 dark:text-amber-300 border border-amber-500/20 px-2.5 lg:px-3 py-0.5 lg:py-1 rounded-full">
                    เพลงยุค {currentSong.era}
                  </span>
                )}
              </div>

          {/* MODE 1: Audio Slice */}
          {gameMode === "audio-slice" && (
            <div className="flex flex-col items-center text-center py-4 space-y-6">
              <div>
                <h3 className="text-xl lg:text-2xl font-bold font-serif text-stone-900 dark:text-white mb-1">
                  ทายเสี้ยววินาที {sliceType === "progressive" ? "(Heardle ไต่ระดับ)" : "(เวลาคงที่)"}
                </h3>
                <p className="text-xs lg:text-sm text-stone-500 dark:text-stone-400">
                  {sliceType === "progressive"
                    ? "ฟังเสียงตัวอย่างสั้นๆ เริ่มต้นที่ 1 วินาที ยิ่งฟังน้อย ยิ่งได้คะแนนเยอะ!"
                    : "เลือกระยะเวลาที่ต้องการฟัง แล้วกดปุ่มเพื่อฟังเสียงสั้นๆ"}
                </p>
              </div>

              {/* Mode Type Selector (Progressive is FIRST and DEFAULT!) */}
              <div className="flex items-center justify-center gap-1.5 p-1 bg-stone-100 dark:bg-stone-950/80 rounded-2xl border border-stone-200 dark:border-stone-800 max-w-md w-full">
                <button
                  type="button"
                  onClick={() => setSliceType("progressive")}
                  className={`flex-1 py-2 sm:py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    sliceType === "progressive"
                      ? "bg-amber-500 text-stone-950 shadow-sm"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
                  }`}
                >
                  <span>⚡ ไต่ระดับ (1s - 5s)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSliceType("fixed")}
                  className={`flex-1 py-2 sm:py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    sliceType === "fixed"
                      ? "bg-amber-500 text-stone-950 shadow-sm font-bold"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
                  }`}
                >
                  <span>⏱️ กำหนดเวลาคงที่</span>
                </button>
              </div>

              {/* Option 1: Progressive Mode UI */}
              {sliceType === "progressive" ? (
                <div className="w-full max-w-lg flex flex-col items-center gap-3">
                  {/* Heardle-style 5-step ladder / Segmented Progress Bar */}
                  <div className="w-full grid grid-cols-5 gap-1.5 sm:gap-2">
                    {PROGRESSIVE_SLICE_STEPS.map((stepItem) => {
                      const isCurrent = stepItem.step === sliceStep;
                      const isPassed = stepItem.step < sliceStep;
                      return (
                        <div
                          key={stepItem.step}
                          className={`flex flex-col items-center justify-center py-2 px-1 sm:px-2 rounded-xl border text-center transition-all ${
                            isCurrent
                              ? "bg-amber-500/20 border-amber-500 text-amber-700 dark:text-amber-300 ring-2 ring-amber-500/40 shadow-sm font-bold scale-[1.02]"
                              : isPassed
                              ? "bg-stone-200/80 dark:bg-stone-800/80 border-stone-300 dark:border-stone-700 text-stone-500 dark:text-stone-400 font-medium"
                              : "bg-stone-100/60 dark:bg-stone-900/40 border-stone-200/60 dark:border-stone-800/60 text-stone-400 dark:text-stone-600 opacity-60"
                          }`}
                        >
                          <span className="text-xs sm:text-sm font-mono font-bold">{stepItem.label}</span>
                          <span className="text-[10px] sm:text-[11px] opacity-80">{stepItem.points} แต้ม</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Step status and Available Points */}
                  <div className="w-full flex items-center justify-between px-1 text-xs sm:text-sm text-stone-600 dark:text-stone-400">
                    <span>
                      สเต็ป <strong className="text-amber-600 dark:text-amber-400">{sliceStep}/5</strong>: {currentStepConfig.durationSec}s
                    </span>
                    <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-full">
                      ⭐ คะแนนที่จะได้รับ: {potentialPoints} แต้ม
                    </span>
                  </div>
                </div>
              ) : (
                /* Option 2: Fixed Duration UI */
                <div className="w-full max-w-md flex flex-col items-center gap-3">
                  <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                    {[1.0, 2.0, 5.0, 10.0, 15.0, 20.0].map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        onClick={() => setSliceDuration(dur)}
                        className={`min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center ${
                          sliceDuration === dur
                            ? "bg-amber-500 text-stone-950 shadow-sm font-bold"
                            : "bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                        }`}
                      >
                        {dur.toFixed(0)} วินาที
                      </button>
                    ))}
                  </div>

                  {/* Slider for custom duration up to 20s */}
                  <div className="w-full flex items-center gap-3 px-2">
                    <span className="text-[11px] font-mono text-stone-500">0.5s</span>
                    <input
                      type="range"
                      min="0.5"
                      max="20.0"
                      step="0.5"
                      value={sliceDuration}
                      onChange={(e) => setSliceDuration(parseFloat(e.target.value))}
                      className="flex-1 accent-amber-500 cursor-pointer"
                    />
                    <span className="text-xs font-bold font-mono text-amber-600 dark:text-amber-400 w-12 text-right">
                      {sliceDuration.toFixed(1)}s
                    </span>
                  </div>
                </div>
              )}

              {/* Big Play Button & Advance Step Button Container */}
              <div className="flex flex-col items-center gap-4">
                <button
                  type="button"
                  onClick={() => handlePlaySlice()}
                  disabled={isPlayingAudio}
                  aria-label="ฟังเสียงตัวอย่างเสี้ยววินาที"
                  className={`w-28 h-28 sm:w-32 sm:h-32 lg:w-40 lg:h-40 rounded-full flex flex-col items-center justify-center gap-1 transition-transform duration-75 active:scale-95 touch-manipulation [touch-action:manipulation] cursor-pointer ${
                    isPlayingAudio
                      ? "bg-amber-500 text-stone-950 scale-105 shadow-2xl shadow-amber-500/40 animate-pulse"
                      : "bg-amber-500 hover:bg-amber-400 hover:scale-105 text-stone-950 shadow-lg shadow-amber-500/25"
                  }`}
                >
                  {isPlayingAudio ? (
                    <>
                      <Volume2 className="w-8 h-8 lg:w-10 lg:h-10 animate-bounce text-stone-950" />
                      <span className="text-[11px] lg:text-xs font-bold">
                        กำลังเล่น... ({effectiveSliceDuration.toFixed(1)}s)
                      </span>
                    </>
                  ) : (
                    <>
                      <Play className="w-8 h-8 lg:w-10 lg:h-10 ml-1 text-stone-950" />
                      <span className="text-[11px] lg:text-xs font-bold">
                        {sliceType === "progressive"
                          ? `ฟัง ${currentStepConfig.durationSec}s`
                          : "ฟังเสี้ยววิ"}
                      </span>
                    </>
                  )}
                </button>

                {/* Advance Step Button for Progressive Audio Slice */}
                {sliceType === "progressive" && (
                  <div className="flex flex-col items-center gap-2">
                    {sliceStep < 5 ? (
                      <button
                        type="button"
                        onClick={handleAdvanceStep}
                        disabled={isPlayingAudio}
                        className="px-4 py-2 sm:px-5 sm:py-2.5 rounded-2xl bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 text-xs sm:text-sm font-bold flex items-center gap-2 transition-all shadow-xs cursor-pointer active:scale-95 disabled:opacity-50"
                      >
                        <FastForward className="w-4 h-4 text-amber-500" />
                        <span>
                          ฟังเพิ่ม (+วิ) ➔ {PROGRESSIVE_SLICE_STEPS[sliceStep].durationSec}s (-20 แต้ม)
                        </span>
                      </button>
                    ) : (
                      <div className="px-4 py-1.5 rounded-xl bg-stone-100 dark:bg-stone-800/50 text-stone-400 dark:text-stone-500 text-xs font-medium">
                        ความยาวสูงสุดแล้ว (5s)
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODE 2: Buzzer Battle */}
          {gameMode === "buzzer" && (
            <div className="flex flex-col items-center text-center py-4 space-y-6">
              <div>
                <h3 className="text-xl lg:text-2xl font-bold font-serif text-stone-900 dark:text-white mb-1">โหมดกดกริ่งแย่งตอบ</h3>
                <p className="text-xs lg:text-sm text-stone-500 dark:text-stone-400">
                  {isPlayingAudio
                    ? "เพลงกำลังเล่นอยู่... เมื่อมั่นใจให้กดกริ่งหรือกด SPACEBAR ทันที!"
                    : isBuzzed
                    ? "คุณกดกริ่งแล้ว! รีบตอบภายในเวลาที่กำหนด"
                    : "กดปุ่มเริ่มเล่นเพลง เพื่อเริ่มฟัง"}
                </p>
              </div>

              {/* Buzzer Button */}
              <div className="relative">
                {buzzerCountdown !== null && (
                  <div className="text-3xl font-black text-amber-500 dark:text-amber-400 mb-2 font-mono animate-pulse">
                    เหลือเวลา {buzzerCountdown} วิ
                  </div>
                )}

                <button
                  type="button"
                  onClick={isPlayingAudio ? handleBuzz : handleToggleBuzzerSong}
                  aria-label={isBuzzed ? "กดกริ่งแล้ว" : isPlayingAudio ? "กดกริ่งแย่งตอบ" : "เริ่มเปิดเพลง"}
                  className={`w-36 h-36 sm:w-44 sm:h-44 md:w-52 md:h-52 lg:w-64 lg:h-64 rounded-full flex flex-col items-center justify-center gap-1 transition-transform duration-75 active:scale-95 touch-manipulation [touch-action:manipulation] cursor-pointer ${
                    isBuzzed
                      ? "bg-amber-400 text-stone-950 scale-105 shadow-2xl shadow-amber-500/50 ring-4 ring-amber-300"
                      : isPlayingAudio
                      ? "bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-2xl shadow-amber-500/40 ring-4 ring-amber-400/50 animate-pulse active:scale-95"
                      : "bg-stone-800 hover:bg-stone-700 text-amber-400 shadow-xl border-2 border-stone-700"
                  }`}
                >
                  {isBuzzed ? (
                    <>
                      <Bell className="w-10 h-10 sm:w-12 sm:h-12 lg:w-16 lg:h-16 text-stone-950" />
                      <span className="text-xs sm:text-sm lg:text-base font-black">กดกริ่งแล้ว!</span>
                    </>
                  ) : isPlayingAudio ? (
                    <>
                      <Bell className="w-12 h-12 sm:w-14 sm:h-14 lg:w-16 lg:h-16 animate-wiggle text-stone-950" />
                      <span className="text-xs sm:text-sm lg:text-base font-black">กดกริ่งแย่งตอบ!</span>
                      <span className="text-[10px] lg:text-xs opacity-80">(Spacebar)</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-10 h-10 sm:w-12 sm:h-12 lg:w-16 lg:h-16 ml-1 text-amber-400" />
                      <span className="text-xs sm:text-sm lg:text-base font-bold text-stone-100">เริ่มเปิดเพลง</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* MODE 3: AI Deadpan Lyrics */}
          {gameMode === "ai-lyrics" && (
            <div className="flex flex-col items-center text-center py-4 space-y-6">
              <div>
                <h3 className="text-xl lg:text-2xl font-bold font-serif text-stone-900 dark:text-white mb-1">โหมด AI อ่านเนื้อเพลง</h3>
                <p className="text-xs lg:text-sm text-stone-500 dark:text-stone-400">
                  เสียงหุ่นยนต์จะอ่านเนื้อเพลงภาษาไทยแบบเรียบนิ่ง ไร้อารมณ์ ไร้เมโลดี้
                </p>
              </div>

              {/* Voice Gender Switcher */}
              <div className="flex flex-col items-center gap-1.5 w-full max-w-sm">
                <span className="text-xs text-stone-500 dark:text-stone-400 font-medium">
                  โทนเสียง AI
                </span>
                <div className="grid grid-cols-2 gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => setVoiceGender("male")}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center justify-center ${
                      voiceGender === "male"
                        ? "bg-amber-500 text-stone-950 shadow-sm font-bold"
                        : "bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    👨 เสียงชาย (Male)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoiceGender("female")}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center justify-center ${
                      voiceGender === "female" || !voiceGender
                        ? "bg-amber-500 text-stone-950 shadow-sm font-bold"
                        : "bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    👩 เสียงหญิง (Female)
                  </button>
                </div>
              </div>

              {/* Speak Button */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={isAITalking ? handleStopSpeaking : handleSpeakLyrics}
                  aria-label={isAITalking ? "หยุดพูด" : "ให้ AI อ่านเนื้อเพลง"}
                  className={`w-28 h-28 sm:w-32 sm:h-32 lg:w-40 lg:h-40 rounded-full flex flex-col items-center justify-center gap-1 transition-transform duration-75 active:scale-95 touch-manipulation [touch-action:manipulation] cursor-pointer ${
                    isAITalking
                      ? "bg-amber-500 text-stone-950 shadow-2xl shadow-amber-500/50 scale-105 animate-pulse"
                      : "bg-amber-500 hover:bg-amber-400 hover:scale-105 text-stone-950 shadow-lg shadow-amber-500/25"
                  }`}
                >
                  {isAITalking ? (
                    <>
                      <Square className="w-8 h-8 lg:w-10 lg:h-10 fill-stone-950 text-stone-950" />
                      <span className="text-[11px] lg:text-xs font-bold">หยุดพูด</span>
                    </>
                  ) : (
                    <>
                      <Bot className="w-8 h-8 lg:w-10 lg:h-10 text-stone-950" />
                      <span className="text-[11px] lg:text-xs font-bold">ให้ AI อ่าน</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* MODE 4: Translated Lyrics (Google Translate Karaoke) */}
          {gameMode === "translated-lyrics" && (
            <div className="flex flex-col items-center text-center py-4 space-y-6">
              <div>
                <h3 className="text-xl lg:text-2xl font-bold font-serif text-stone-900 dark:text-white mb-1">
                  🌐 โหมดแปลไทยเป็นอังกฤษ (Google Translate Karaoke)
                </h3>
                <p className="text-xs lg:text-sm text-stone-500 dark:text-stone-400 max-w-lg mx-auto">
                  เนื้อเพลงไทยทั้งเพลงถูกแปลเป็นอังกฤษแบบตรงตัวคำต่อคำ (Literal Translation) อ่านเนื้อเพลงแล้วหาท่อนฮุกด้วยตัวเองเพื่อทายชื่อเพลง! (โหมดนี้เน้นการอ่านข้อความ ไม่ใช้เสียงสังเคราะห์)
                </p>
              </div>

              {/* Translated Lyrics Card */}
              <div className="w-full max-w-xl p-5 sm:p-7 rounded-3xl bg-stone-50 dark:bg-stone-950/90 border border-amber-500/30 text-center shadow-md">
                <div className="flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-3">
                  <Languages className="w-4 h-4" />
                  <span>Google Translate Literal Lyrics (ทั้งเพลง)</span>
                </div>
                {isLoadingTranslation ? (
                  <div className="flex items-center justify-center py-6 gap-2 text-stone-400 text-sm">
                    <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                    <span>กำลังแปลเนื้อเพลงภาษาไทยทั้งเพลง...</span>
                  </div>
                ) : (
                  <div className="max-h-[220px] sm:max-h-[280px] overflow-y-auto custom-scrollbar">
                    <blockquote className="text-lg sm:text-xl lg:text-2xl font-extrabold font-serif text-stone-900 dark:text-white leading-relaxed italic whitespace-pre-line break-words">
                      &quot;{translatedLyrics || "ไม่มีเนื้อเพลงสำหรับเพลงนี้"}&quot;
                    </blockquote>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Feedback & Song Reveal Banner */}
          {feedback && (
            <div
              className={`mt-4 p-4 lg:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
                feedback.isCorrect
                  ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200"
                  : "bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200"
              }`}
            >
              <div className="flex items-center gap-3">
                {feedback.isCorrect ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <p className="text-sm lg:text-base font-medium">{feedback.message}</p>
              </div>

              {!feedback.isCorrect && !isRevealed && gameMode === "audio-slice" && sliceType === "progressive" && sliceStep < 5 && (
                <button
                  type="button"
                  onClick={handleAdvanceStep}
                  disabled={isPlayingAudio}
                  className="self-start sm:self-auto px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs flex items-center gap-1.5 transition shadow-sm cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <FastForward className="w-3.5 h-3.5" />
                  <span>ฟังเพิ่ม ({PROGRESSIVE_SLICE_STEPS[sliceStep].durationSec}s)</span>
                </button>
              )}
            </div>
          )}

          {/* Answer Revealed Card with Spinning Vinyl & Scrubbable Seek Bar */}
          {isRevealed && (
            <div className="mt-4 p-5 lg:p-6 rounded-2xl bg-stone-50 dark:bg-stone-950/80 border-2 border-amber-500/40 shadow-lg flex flex-col md:flex-row items-center gap-5 justify-between">
              <div className="flex flex-col sm:flex-row items-center gap-4 w-full md:w-auto flex-1 min-w-0">
                {/* Spinning Vinyl Record Disc */}
                <div
                  className={`w-20 h-20 sm:w-24 sm:h-24 lg:w-28 lg:h-28 rounded-full bg-stone-900 border-4 border-stone-700 shadow-xl relative flex items-center justify-center overflow-hidden shrink-0 select-none animate-[spin_6s_linear_infinite] ${getVinylAnimationClass(
                    isPlayingAudio
                  )}`}
                  aria-hidden="true"
                >
                  {/* Concentric vinyl groove rings */}
                  <div className="absolute inset-2 rounded-full border border-stone-800" />
                  <div className="absolute inset-4 rounded-full border border-stone-800/80" />
                  <div className="absolute inset-6 rounded-full border border-stone-800/60" />
                  <div className="absolute inset-0 bg-gradient-to-tr from-white/5 via-transparent to-white/10 pointer-events-none" />

                  {/* Center sticker label */}
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-amber-500 flex items-center justify-center shadow-md relative">
                    <Disc3 className="w-5 h-5 text-stone-950/80" />
                    {/* Center spindle hole */}
                    <div className="absolute w-2 h-2 rounded-full bg-stone-950 shadow-inner" />
                  </div>
                </div>

                {/* Song Info & Interactive Scrubbable Seek Bar */}
                <div className="text-center sm:text-left flex-1 min-w-0 w-full">
                  <div className="text-[11px] lg:text-xs text-amber-700 dark:text-amber-400 font-semibold mb-0.5">
                    เฉลยเพลงนี้:
                  </div>
                  <h4 className="text-base sm:text-lg lg:text-xl font-bold font-serif text-stone-900 dark:text-white truncate">
                    {currentSong.title}
                  </h4>
                  <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 truncate">
                    {currentSong.artist} • ปี {currentSong.releaseYear || "ไม่ระบุ"}
                  </p>

                  {/* Seek Bar & Audio Controls */}
                  {currentSong?.audioUrl && (
                    <div className="mt-3 p-2.5 sm:p-3 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex items-center gap-3 shadow-xs">
                      <button
                        type="button"
                        onClick={handleToggleRevealAudio}
                        aria-label={isPlayingAudio ? "หยุดเสียงเพลง" : "เล่นเสียงเพลง"}
                        className={`inline-flex items-center justify-center w-9 h-9 min-w-[36px] min-h-[36px] rounded-xl text-xs font-bold transition shadow-sm active:scale-95 touch-manipulation cursor-pointer shrink-0 ${
                          isPlayingAudio
                            ? "bg-rose-500 hover:bg-rose-600 text-white shadow-rose-500/30"
                            : "bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-amber-500/20"
                        }`}
                      >
                        {isPlayingAudio ? (
                          <Pause className="w-4 h-4 fill-white text-white" />
                        ) : (
                          <Play className="w-4 h-4 fill-stone-950 text-stone-950 ml-0.5" />
                        )}
                      </button>

                      <div className="flex-1 flex flex-col gap-1 min-w-[140px]">
                        <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-mono">
                          <span className="font-bold text-amber-600 dark:text-amber-400">
                            {formatTime(revealCurrentTime)}
                          </span>
                          <span className="text-stone-500 dark:text-stone-400">
                            {revealDuration > 0 ? formatTime(revealDuration) : "--:--"}
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max={revealDuration > 0 ? revealDuration : 100}
                          step="0.5"
                          value={Math.min(revealCurrentTime, revealDuration > 0 ? revealDuration : 100)}
                          onChange={(e) => handleRevealSeek(parseFloat(e.target.value))}
                          onInput={(e) => handleRevealSeek(parseFloat((e.target as HTMLInputElement).value))}
                          aria-label="แถบเลื่อนเวลาเพลง"
                          className="w-full accent-amber-500 cursor-pointer h-2 bg-stone-200 dark:bg-stone-800 rounded-lg appearance-none touch-manipulation"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Next Song Button */}
              <button
                onClick={handleNextSong}
                className="w-full md:w-auto bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs lg:text-sm px-5 py-3 min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md shadow-amber-500/20 shrink-0"
              >
                <span>เพลงถัดไป</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
          </>
          )}
        </div>

        {/* Answer Input Section */}
        {!isLoadingSongs && currentSong && !isRevealed && (
          <div className="bg-white/80 dark:bg-stone-900/90 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 lg:p-8 shadow-sm dark:shadow-xl space-y-4 lg:space-y-5">
            {/* Progressive Hint Bar */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200 dark:border-stone-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-stone-500 dark:text-stone-400">
                  คำใบ้:
                </span>
                {!revealedHints.genre && !revealedHints.year && !revealedHints.album && !revealedHints.artist && (
                  <span className="text-xs text-stone-400 dark:text-stone-500 italic">
                    ยังไม่มีการเปิดคำใบ้
                  </span>
                )}
                {revealedHints.genre && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 animate-in fade-in">
                    <Tag className="w-3 h-3 text-emerald-500" />
                    <span>แนวเพลง: {revealedHints.genre}</span>
                  </span>
                )}
                {revealedHints.year && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/15 border border-blue-500/30 text-blue-800 dark:text-blue-300 animate-in fade-in">
                    <Calendar className="w-3 h-3 text-blue-500" />
                    <span>{revealedHints.year}</span>
                  </span>
                )}
                {revealedHints.album && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 animate-in fade-in">
                    <Disc3 className="w-3 h-3 text-amber-500" />
                    <span>อัลบั้ม: {revealedHints.album}</span>
                  </span>
                )}
                {revealedHints.artist && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-500/15 border border-purple-500/30 text-purple-800 dark:text-purple-300 animate-in fade-in">
                    <UserCheck className="w-3 h-3 text-purple-500" />
                    <span>ศิลปิน: {revealedHints.artist}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setIsHintModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 transition cursor-pointer touch-manipulation"
                >
                  <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                  <span>💡 ขอคำใบ้</span>
                </button>
              </div>
            </div>

            {/* Input Mode Toggle */}
            <div className="flex items-center justify-between">
              <label className="text-xs lg:text-sm font-semibold text-stone-700 dark:text-stone-300">ตอบคำถาม (ชื่อเพลง):</label>
              <div className="flex bg-stone-100 dark:bg-stone-950 p-1 rounded-xl border border-stone-200 dark:border-stone-800 text-[11px] lg:text-xs">
                <button
                  onClick={() => setInputMode("autocomplete")}
                  className={`px-3 lg:px-4 py-2 min-h-[44px] rounded-lg transition-colors cursor-pointer flex items-center justify-center ${
                    inputMode === "autocomplete" ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-white font-medium shadow-xs" : "text-stone-500 dark:text-stone-400"
                  }`}
                >
                  Autocomplete (มีตัวช่วย)
                </button>
                <button
                  onClick={() => setInputMode("free-text")}
                  className={`px-3 lg:px-4 py-2 min-h-[44px] rounded-lg transition-colors cursor-pointer flex items-center justify-center ${
                    inputMode === "free-text" ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-white font-medium shadow-xs" : "text-stone-500 dark:text-stone-400"
                  }`}
                >
                  พิมพ์เอง (ท้าทาย)
                </button>
              </div>
            </div>

            {/* Input Field with Dropdown */}
            <div className="relative">
              <div className="flex gap-2">
                <input
                  ref={answerInputRef}
                  type="text"
                  placeholder="พิมพ์ชื่อเพลงที่คิดว่าเป็น..."
                  value={userGuess}
                  onChange={(e) => handleInputChange(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSubmitAnswer()}
                  className="flex-1 bg-stone-50 dark:bg-stone-950 border border-stone-300 dark:border-stone-800 rounded-2xl px-4 py-3 lg:px-5 lg:py-3.5 min-h-[44px] lg:min-h-[52px] text-base sm:text-sm lg:text-base text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-stone-600 focus:outline-none focus:border-amber-500 transition-colors"
                />
                <button
                  onClick={() => handleSubmitAnswer()}
                  disabled={!userGuess.trim()}
                  className="bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-bold px-6 lg:px-8 min-h-[44px] lg:min-h-[52px] rounded-2xl text-base sm:text-sm lg:text-base transition-colors cursor-pointer shadow-md shadow-amber-500/20 flex items-center justify-center"
                >
                  ตอบ
                </button>
              </div>

              {/* Autocomplete Dropdown List */}
              {inputMode === "autocomplete" && autocompleteSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-2 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-1.5 shadow-2xl z-20 space-y-1 max-h-60 sm:max-h-72 overflow-y-auto">
                  {autocompleteSuggestions.map((song) => (
                    <button
                      key={song.id}
                      onClick={() => {
                        setUserGuess(song.title);
                        setAutocompleteSuggestions([]);
                        handleSubmitAnswer(song.title);
                      }}
                      className="w-full text-left px-3.5 py-2.5 lg:px-4.5 lg:py-3 min-h-[44px] rounded-xl text-xs lg:text-sm hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors flex items-center justify-between text-stone-800 dark:text-stone-200 cursor-pointer"
                    >
                      <span className="font-semibold text-stone-900 dark:text-white">{song.title}</span>
                      <span className="text-stone-500 text-[11px] lg:text-xs">{song.artist}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Skip / Give up Button */}
            <div className="flex justify-between items-center pt-1 text-xs lg:text-sm">
              <button
                onClick={() => {
                  playClickSound();
                  setIsRevealed(true);
                  setFeedback({
                    isCorrect: false,
                    message: `เฉลย: เพลง "${currentSong.title}" โดย ${currentSong.artist}`,
                  });
                }}
                className="text-stone-500 hover:text-stone-800 dark:hover:text-stone-300 transition-colors flex items-center gap-1 cursor-pointer min-h-[44px] py-2 px-1"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>ยอมแพ้ / ดูเฉลย</span>
              </button>

              <button
                onClick={handleNextSong}
                className="text-stone-500 hover:text-stone-900 dark:hover:text-white transition-colors flex items-center gap-1 cursor-pointer min-h-[44px] py-2 px-1"
              >
                <span>ข้ามไปเพลงถัดไป</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Hint Select Modal (A La Carte) */}
      <HintSelectModal
        isOpen={isHintModalOpen}
        onClose={() => {
          setIsHintModalOpen(false);
          setTimeout(() => {
            answerInputRef.current?.focus();
          }, 50);
        }}
        currentSong={currentSong}
        revealedHints={revealedHints}
        onRequestHint={handleRequestHint}
        isSolo={true}
      />

      {/* Song Source & Multi-filtering Modal */}
      <SongSourceModal
        isOpen={isSongSourceModalOpen}
        onClose={() => setIsSongSourceModalOpen(false)}
        currentFilter={selectedFilter}
        playlists={availablePlaylists}
        modeConfig={{ gameMode, lyricsType, buzzerPlayRegion }}
        onSelectFilter={handleApplyFilter}
      />
    </div>
  );
}

export default function SoloPlayPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--background)] text-stone-900 dark:text-stone-100 flex items-center justify-center font-sans">
          <div className="flex items-center gap-3 text-amber-500">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-sm font-medium">กำลังโหลดโหมดเล่นคนเดียว...</span>
          </div>
        </div>
      }
    >
      <SoloPlayContent />
    </Suspense>
  );
}
