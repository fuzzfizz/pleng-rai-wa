"use client";

// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Host Settings Modal
// Host controls for Game Mode, Timing, Rounds, Input Mode & Host Transfer
// ==========================================

import React, { useState, useEffect, useMemo } from "react";
import type { Player, RoomSettings, GameMode, AnswerInputMode, LyricsType, Playlist, AIVoiceGender, SongFilterConfig } from "@/types";
import {
  X,
  Settings,
  Music,
  Bell,
  Bot,
  Clock,
  RotateCcw,
  Sparkles,
  ChevronRight,
  AlertTriangle,
  Check,
  Loader2,
  Disc3,
} from "lucide-react";
import { soundEffects } from "@/lib/sound-effects";
import { PROGRESSIVE_SLICE_STEPS } from "@/lib/audio-slice-utils";
import { PlaylistService } from "@/lib/services/playlist-service";
import { isPlaylistPlayable } from "@/components/playlist/playlist-utils";
import { getModeEligibilityConfig, isSongEligibleForMode } from "@/lib/song-eligibility";
import { useAuth } from "@/hooks/use-auth";
import { SongSourceModal, getSongFilterLabel } from "@/components/common/song-source-modal";

export interface HostSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: RoomSettings;
  players?: Player[];
  currentHostPlayerId?: string;
  onSaveSettings: (settings: Partial<RoomSettings>) => Promise<boolean | void>;
  onTransferHost?: (newHostPlayerId: string) => Promise<boolean | void>;
}

export const SLICE_DURATION_OPTIONS: { value: number; label: string }[] = [
  { value: 1.0, label: "1.0s (ยากสุด)" },
  { value: 2.0, label: "2.0s (มาตรฐาน)" },
  { value: 5.0, label: "5.0s (ง่าย)" },
  { value: 10.0, label: "10.0s (สบายๆ)" },
  { value: 15.0, label: "15.0s (ยาวขึ้น)" },
  { value: 20.0, label: "20.0s (สูงสุด)" },
];

export const TOTAL_ROUNDS_OPTIONS: { value: number; label: string }[] = [
  { value: 5, label: "5 ข้อ (เกมสั้น)" },
  { value: 10, label: "10 ข้อ (แนะนำ)" },
  { value: 15, label: "15 ข้อ (จัดเต็ม)" },
  { value: -1, label: "ตามจำนวนเพลงทั้งหมด" },
];

export const ROUND_TIMEOUT_OPTIONS: { value: number; label: string }[] = [
  { value: 10, label: "10 วินาที (ไฟลุก)" },
  { value: 15, label: "15 วินาที (มาตรฐาน)" },
  { value: 30, label: "30 วินาที (ชิวๆ)" },
  { value: 0, label: "ไม่จำกัด (Unlimited)" },
];

export const MAX_PLAYERS_OPTIONS: { value: number; label: string }[] = [
  { value: 4, label: "4 คน" },
  { value: 8, label: "8 คน (แนะนำ)" },
  { value: 12, label: "12 คน" },
];

/**
 * Validates and normalizes settings updates before saving.
 */
export function prepareSettingsPayload(draft: Partial<RoomSettings>): Partial<RoomSettings> {
  const result: Partial<RoomSettings> = { ...draft };

  if (result.gameMode && !["audio-slice", "buzzer", "ai-lyrics", "translated-lyrics"].includes(result.gameMode)) {
    result.gameMode = "audio-slice";
  }

  if (result.sliceType !== undefined) {
    if (!["progressive", "fixed"].includes(result.sliceType)) {
      result.sliceType = "progressive";
    }
  } else if (result.gameMode === "audio-slice") {
    result.sliceType = "progressive";
  }

  if (result.gameMode === "ai-lyrics") {
    if (!result.lyricsType || !["chorus", "full", "intro"].includes(result.lyricsType)) {
      result.lyricsType = "chorus";
    }
    if (!result.voiceGender || !["female", "male"].includes(result.voiceGender)) {
      result.voiceGender = "female";
    }
  } else if (result.gameMode === "translated-lyrics") {
    result.lyricsType = "full";
    delete result.voiceGender;
  }

  if (result.sliceDurationSec !== undefined) {
    const val = Number(result.sliceDurationSec);
    result.sliceDurationSec = isNaN(val) || val <= 0 ? 2.0 : Math.min(20.0, Math.max(0.5, val));
  }

  if (result.sliceRandomRegion !== undefined) {
    if (!["hook", "entire_song"].includes(result.sliceRandomRegion)) {
      result.sliceRandomRegion = "hook";
    }
  }

  if (result.buzzerPlayRegion !== undefined) {
    if (!["hook", "entire_song"].includes(result.buzzerPlayRegion)) {
      result.buzzerPlayRegion = "hook";
    }
  }

  if (result.gameMode === "buzzer" && !result.buzzerPlayRegion) {
    result.buzzerPlayRegion = "entire_song";
  }

  if (result.maxPlayers !== undefined) {
    const val = Number(result.maxPlayers);
    result.maxPlayers = isNaN(val) || val < 2 ? 8 : Math.min(20, Math.max(2, val));
  }

  if (result.totalRounds !== undefined) {
    const val = Number(result.totalRounds);
    result.totalRounds = isNaN(val) || val <= 0 ? 10 : val;
  }

  if (result.roundTimeoutSec !== undefined) {
    const val = Number(result.roundTimeoutSec);
    result.roundTimeoutSec = isNaN(val) || val < 0 ? 15 : val;
  }

  if (result.answerInputMode && !["autocomplete", "free-text", "multiple-choice"].includes(result.answerInputMode)) {
    result.answerInputMode = "autocomplete";
  }

  if (result.answerResolutionMode && !["race", "wait_all"].includes(result.answerResolutionMode)) {
    result.answerResolutionMode = "race";
  }

  if (result.maxWrongGuesses !== undefined) {
    const val = Number(result.maxWrongGuesses);
    result.maxWrongGuesses = isNaN(val) || val < 0 ? 1 : val;
    if (result.answerResolutionMode === "wait_all" && result.maxWrongGuesses === 0) {
      result.maxWrongGuesses = 1;
    }
  }

  if (result.gameMode === "buzzer" && result.maxWrongGuesses === 0) {
    result.maxWrongGuesses = 1;
  }

  if (result.answerInputMode === "multiple-choice" && (!result.roundTimeoutSec || result.roundTimeoutSec <= 0)) {
    result.roundTimeoutSec = 15;
  }

  if (result.playlistId !== undefined) {
    if (result.playlistId === null) {
      result.playlistId = null;
    } else {
      const trimmed = result.playlistId ? String(result.playlistId).trim() : undefined;
      result.playlistId = trimmed && trimmed.length > 0 ? trimmed : undefined;
    }
  }

  if (result.genreIds !== undefined) {
    if (!Array.isArray(result.genreIds) || result.genreIds.length === 0) {
      delete result.genreIds;
    }
  }

  if (result.eraIds !== undefined) {
    if (!Array.isArray(result.eraIds) || result.eraIds.length === 0) {
      delete result.eraIds;
    }
  }

  if (result.songFilter !== undefined) {
    if (result.songFilter.type === "playlist") {
      result.playlistId = result.songFilter.playlistId?.trim() || undefined;
      result.genreId = undefined;
      result.genreIds = undefined;
      result.eraIds = undefined;
    } else if (result.songFilter.type === "genre") {
      result.genreId = result.songFilter.genreId;
      result.genreIds =
        result.songFilter.genreIds && result.songFilter.genreIds.length > 0
          ? result.songFilter.genreIds
          : result.songFilter.genreId
          ? [result.songFilter.genreId]
          : undefined;
      result.playlistId = undefined;
      result.eraIds = undefined;
    } else if (result.songFilter.type === "era") {
      result.eraIds =
        result.songFilter.eraIds && result.songFilter.eraIds.length > 0
          ? result.songFilter.eraIds
          : result.songFilter.era
          ? [result.songFilter.era]
          : undefined;
      result.playlistId = undefined;
      result.genreId = undefined;
      result.genreIds = undefined;
    } else if (result.songFilter.type === "album") {
      result.playlistId = undefined;
      result.genreId = undefined;
      result.genreIds = undefined;
      result.eraIds = undefined;
    } else if (result.songFilter.type === "all") {
      result.playlistId = undefined;
      result.genreId = undefined;
      result.genreIds = undefined;
      result.eraIds = undefined;
    }
  }

  return result;
}

export function HostSettingsModal({
  isOpen,
  onClose,
  settings,
  players,
  currentHostPlayerId,
  onSaveSettings,
  onTransferHost,
}: HostSettingsModalProps): React.JSX.Element | null {
  const { user } = useAuth();
  // Local draft state
  const [draft, setDraft] = useState<RoomSettings>({ ...settings });
  const [isSongSourceModalOpen, setIsSongSourceModalOpen] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [isLoadingPlaylists, setIsLoadingPlaylists] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [filterMetadata, setFilterMetadata] = useState<{
    genres: { id: string; nameTh: string; songCount?: number }[];
    eras: { id: string; label: string; songCount?: number }[];
    albums?: { name: string; artist?: string; songCount: number }[];
    totalSongs: number;
  } | null>(null);
  const [isClampedWarning, setIsClampedWarning] = useState(false);
  const [isAllSongsOptionActive, setIsAllSongsOptionActive] = useState(false);
  const [playlistModeCompat, setPlaylistModeCompat] = useState<{
    playlistId: string;
    total: number;
    eligible: number;
  } | null>(null);

  // Sync draft only when modal transitions from closed to open, so live presence/settings updates don't reset in-progress edits
  const prevIsOpenRef = React.useRef(isOpen);
  useEffect(() => {
    if (isOpen && !prevIsOpenRef.current) {
      setDraft({
        ...settings,
        sliceType: settings.gameMode === "audio-slice" ? (settings.sliceType || "progressive") : settings.sliceType,
        buzzerPlayRegion: settings.buzzerPlayRegion ?? "entire_song",
        roundTimeoutSec:
          settings.answerInputMode === "multiple-choice" && (!settings.roundTimeoutSec || settings.roundTimeoutSec <= 0)
            ? 15
            : settings.roundTimeoutSec,
        maxWrongGuesses:
          (settings.gameMode === "buzzer" || settings.answerResolutionMode === "wait_all") && settings.maxWrongGuesses === 0
            ? 1
            : settings.maxWrongGuesses,
      });
      setIsSongSourceModalOpen(false);
      setErrorMessage(null);
      setIsClampedWarning(false);
      setIsAllSongsOptionActive(false);
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, settings]);

  // Load song filter metadata for the active mode
  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    const modeConfig = getModeEligibilityConfig(draft);
    const params = new URLSearchParams();
    params.set("gameMode", modeConfig.gameMode);
    if (modeConfig.lyricsType) params.set("lyricsType", modeConfig.lyricsType);
    if (modeConfig.sliceRandomRegion) params.set("sliceRandomRegion", modeConfig.sliceRandomRegion);
    if (modeConfig.buzzerPlayRegion) params.set("buzzerPlayRegion", modeConfig.buzzerPlayRegion);

    fetch(`/api/songs/filters?${params.toString()}`)
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data.success && data.filters) {
          setFilterMetadata({
            genres: data.filters.genres || [],
            eras: data.filters.eras || [],
            albums: data.filters.albums || [],
            totalSongs: data.filters.totalSongs || 0,
          });
        }
      })
      .catch((err) => console.warn("Failed to load song filters in host settings modal:", err));
    return () => {
      isMounted = false;
    };
  }, [
    isOpen,
    draft.gameMode,
    draft.lyricsType,
    draft.sliceRandomRegion,
    draft.buzzerPlayRegion,
  ]);

  // Normalize wait_all & buzzer maxWrongGuesses and multiple-choice timeout
  useEffect(() => {
    if (
      (draft.answerResolutionMode === "wait_all" || draft.gameMode === "buzzer") &&
      draft.maxWrongGuesses === 0
    ) {
      setDraft((prev) => ({ ...prev, maxWrongGuesses: 1 }));
    }
    if (
      draft.answerInputMode === "multiple-choice" &&
      (!draft.roundTimeoutSec || draft.roundTimeoutSec <= 0)
    ) {
      setDraft((prev) => ({ ...prev, roundTimeoutSec: 15 }));
    }
  }, [
    draft.answerResolutionMode,
    draft.gameMode,
    draft.maxWrongGuesses,
    draft.answerInputMode,
    draft.roundTimeoutSec,
  ]);

  // Load playlists when modal opens
  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setIsLoadingPlaylists(true);

    async function loadPlaylists() {
      try {
        const publicPromise = PlaylistService.getPublicPlaylists();
        const userPromise = user?.id
          ? PlaylistService.getUserPlaylists(user.id)
          : Promise.resolve([]);

        const [publicList, userList] = await Promise.all([
          publicPromise.catch(() => []),
          userPromise.catch(() => []),
        ]);

        if (!isMounted) return;

        const map = new Map<string, Playlist>();
        for (const p of userList) map.set(p.id, p);
        for (const p of publicList) {
          if (!map.has(p.id)) map.set(p.id, p);
        }
        setPlaylists(Array.from(map.values()));
      } catch (err) {
        console.warn("Could not load playlists in modal:", err);
      } finally {
        if (isMounted) setIsLoadingPlaylists(false);
      }
    }

    loadPlaylists();

    return () => {
      isMounted = false;
    };
  }, [isOpen, user?.id]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, isSaving]);

  const currentFilterConfig: SongFilterConfig = draft.songFilter || (
    draft.playlistId
      ? { type: "playlist", playlistId: draft.playlistId }
      : draft.genreIds && draft.genreIds.length > 0
      ? {
          type: "genre",
          genreIds: draft.genreIds,
          genreId: draft.genreIds[0],
          genreNames: filterMetadata?.genres
            .filter((g) => draft.genreIds?.includes(g.id))
            .map((g) => g.nameTh),
        }
      : draft.genreId
      ? {
          type: "genre",
          genreId: draft.genreId,
          genreIds: [draft.genreId],
          genreName: filterMetadata?.genres.find((g) => g.id === draft.genreId)?.nameTh,
        }
      : draft.eraIds && draft.eraIds.length > 0
      ? { type: "era", eraIds: draft.eraIds, era: draft.eraIds[0] }
      : { type: "all" }
  );

  const targetPlaylistId = currentFilterConfig.type === "playlist"
    ? currentFilterConfig.playlistId
    : draft.playlistId;

  const selectedPlaylist = playlists.find((p) => p.id === targetPlaylistId);

  const maxAvailableSongs = useMemo(() => {
    if (currentFilterConfig.type === "playlist") {
      return typeof selectedPlaylist?.songCount === "number" ? selectedPlaylist.songCount : 20;
    }
    if (currentFilterConfig.type === "genre") {
      if (filterMetadata) {
        const genreIds =
          currentFilterConfig.genreIds && currentFilterConfig.genreIds.length > 0
            ? currentFilterConfig.genreIds
            : currentFilterConfig.genreId
            ? [currentFilterConfig.genreId]
            : draft.genreIds && draft.genreIds.length > 0
            ? draft.genreIds
            : draft.genreId
            ? [draft.genreId]
            : [];
        if (genreIds.length > 0) {
          const total = filterMetadata.genres
            .filter((g) => genreIds.includes(g.id))
            .reduce((sum, g) => sum + (g.songCount || 0), 0);
          return Math.max(1, total);
        }
      }
      return 20;
    }
    if (currentFilterConfig.type === "era") {
      if (filterMetadata) {
        const eraIds =
          currentFilterConfig.eraIds && currentFilterConfig.eraIds.length > 0
            ? currentFilterConfig.eraIds
            : currentFilterConfig.era
            ? [currentFilterConfig.era]
            : draft.eraIds && draft.eraIds.length > 0
            ? draft.eraIds
            : [];
        if (eraIds.length > 0) {
          const total = filterMetadata.eras
            .filter((e) => eraIds.includes(e.id))
            .reduce((sum, e) => sum + (e.songCount || 0), 0);
          return Math.max(1, total);
        }
      }
      return 20;
    }
    if (currentFilterConfig.type === "album") {
      if (filterMetadata && (filterMetadata as any).albums) {
        const albums =
          currentFilterConfig.albums && currentFilterConfig.albums.length > 0
            ? currentFilterConfig.albums
            : currentFilterConfig.album
            ? [currentFilterConfig.album]
            : [];
        if (albums.length > 0) {
          const total = (filterMetadata as any).albums
            .filter((a: any) => albums.includes(a.name))
            .reduce((sum: number, a: any) => sum + (a.songCount || 0), 0);
          return Math.max(1, total);
        }
      }
      return 20;
    }
    if (currentFilterConfig.type === "all") {
      if (filterMetadata && filterMetadata.totalSongs > 0) {
        return filterMetadata.totalSongs;
      }
      return 100;
    }
    return 100;
  }, [
    currentFilterConfig,
    selectedPlaylist,
    filterMetadata,
    draft.genreIds,
    draft.genreId,
    draft.eraIds,
  ]);

  // Auto-clamp draft.totalRounds if it exceeds maxAvailableSongs
  useEffect(() => {
    if (maxAvailableSongs > 0 && draft.totalRounds > maxAvailableSongs) {
      setDraft((prev) => ({ ...prev, totalRounds: maxAvailableSongs }));
      setIsClampedWarning(true);
    }
  }, [
    maxAvailableSongs,
    currentFilterConfig.type,
    targetPlaylistId,
    currentFilterConfig.genreId,
    currentFilterConfig.genreIds,
    currentFilterConfig.eraIds,
    currentFilterConfig.album,
    currentFilterConfig.albums,
    draft.totalRounds,
  ]);

  // Check playlist mode compatibility when a playlist is selected in HostSettingsModal
  useEffect(() => {
    if (!isOpen || currentFilterConfig.type !== "playlist" || !targetPlaylistId) {
      setPlaylistModeCompat(null);
      return;
    }
    let isMounted = true;
    const modeConfig = getModeEligibilityConfig(draft);
    PlaylistService.getPlaylistById(targetPlaylistId)
      .then((res) => {
        if (!isMounted || !res) return;
        const total = res.songs.length;
        const eligible = res.songs.filter((s) => isSongEligibleForMode(s, modeConfig)).length;
        setPlaylistModeCompat({ playlistId: targetPlaylistId, total, eligible });
      })
      .catch(() => {
        if (isMounted) setPlaylistModeCompat(null);
      });
    return () => {
      isMounted = false;
    };
  }, [
    isOpen,
    currentFilterConfig.type,
    targetPlaylistId,
    draft.gameMode,
    draft.lyricsType,
    draft.sliceRandomRegion,
    draft.buzzerPlayRegion,
  ]);

  if (!isOpen) return null;

  const isSelectedValid = Boolean(
    selectedPlaylist && isPlaylistPlayable(selectedPlaylist.songCount || 0)
  );

  const isPlaylistMode = currentFilterConfig.type === "playlist";
  const isPlaylistModeIneligible = Boolean(
    isPlaylistMode &&
      playlistModeCompat &&
      playlistModeCompat.playlistId === targetPlaylistId &&
      playlistModeCompat.eligible === 0
  );
  const isPlaylistInvalid =
    isPlaylistMode &&
    (!selectedPlaylist || (!isLoadingPlaylists && !isSelectedValid) || isPlaylistModeIneligible);

  const isSaveDisabled =
    isSaving ||
    isLoadingPlaylists ||
    Boolean(isPlaylistInvalid);

  const handleSave = async () => {
    try {
      setIsSaving(true);
      setErrorMessage(null);
      try {
        soundEffects.click();
      } catch {}

      const effectiveFilter = currentFilterConfig;
      const effectivePlaylistId =
        effectiveFilter.type === "playlist" && effectiveFilter.playlistId
          ? effectiveFilter.playlistId.trim()
          : null;
      const effectiveGenreId =
        effectiveFilter.type === "genre" ? effectiveFilter.genreId : undefined;
      const effectiveGenreIds =
        effectiveFilter.type === "genre"
          ? effectiveFilter.genreIds && effectiveFilter.genreIds.length > 0
            ? effectiveFilter.genreIds
            : effectiveFilter.genreId
            ? [effectiveFilter.genreId]
            : undefined
          : undefined;
      const effectiveEraIds =
        effectiveFilter.type === "era"
          ? effectiveFilter.eraIds && effectiveFilter.eraIds.length > 0
            ? effectiveFilter.eraIds
            : effectiveFilter.era
            ? [effectiveFilter.era]
            : undefined
          : undefined;

      const payload = prepareSettingsPayload({
        ...draft,
        sliceType: draft.gameMode === "audio-slice" ? (draft.sliceType || "progressive") : draft.sliceType,
        buzzerPlayRegion: draft.buzzerPlayRegion ?? "entire_song",
        songFilter: effectiveFilter,
        playlistId: effectivePlaylistId,
        genreId: effectiveGenreId,
        genreIds: effectiveGenreIds,
        eraIds: effectiveEraIds,
      });
      const res = await onSaveSettings(payload);
      // If callback returns boolean false, keep modal open and display error
      if (res !== false) {
        onClose();
      } else {
        setErrorMessage("บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "ไม่สามารถบันทึกการตั้งค่าได้");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="host-settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200 overflow-y-auto"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        className="relative w-full max-w-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 sm:p-7 shadow-2xl text-left my-auto max-h-[92vh] flex flex-col overflow-hidden text-stone-900 dark:text-stone-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Ambient Top Glow */}
        <div className="absolute top-0 right-1/4 w-60 h-28 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Modal Header */}
        <div className="flex items-center justify-between pb-4 border-b border-stone-200 dark:border-stone-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h2 id="host-settings-title" className="text-lg sm:text-xl font-bold font-serif text-stone-900 dark:text-white tracking-tight">
                ตั้งค่าห้องเกม (Host Settings)
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">ปรับเปลี่ยนโหมด กติกา และเวลาสำหรับทุกคนในห้อง</p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={isSaving}
            aria-label="ปิดหน้าต่าง"
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800/80 rounded-full transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Settings Form */}
        <div className="flex-1 overflow-y-auto py-4 space-y-6 pr-1">
          {errorMessage && (
            <div className="flex items-center gap-2 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs sm:text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* 1. Game Mode Selector */}
          <div>
            <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
              🎮 โหมดเกม (Game Mode)
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {/* Audio Slice */}
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, gameMode: "audio-slice", sliceType: prev.sliceType || "progressive" }))}
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.gameMode === "audio-slice"
                    ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-base">🎧</span>
                  {draft.gameMode === "audio-slice" && <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                </div>
                <span className="font-semibold text-sm text-stone-900 dark:text-white">Audio Slice</span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 leading-tight">ตัดเสียงเสี้ยววินาที</span>
              </button>

              {/* Buzzer Battle */}
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    gameMode: "buzzer",
                    buzzerPlayRegion: prev.buzzerPlayRegion ?? "entire_song",
                  }))
                }
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.gameMode === "buzzer"
                    ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-base">🔔</span>
                  {draft.gameMode === "buzzer" && <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                </div>
                <span className="font-semibold text-sm text-stone-900 dark:text-white">Buzzer Battle</span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 leading-tight">แย่งกดกริ่งตอบ</span>
              </button>

              {/* AI Lyrics */}
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    gameMode: "ai-lyrics",
                    lyricsType: prev.lyricsType || "chorus",
                    voiceGender: prev.voiceGender === "male" ? "male" : "female",
                  }))
                }
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.gameMode === "ai-lyrics"
                    ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-base">🤖</span>
                  {draft.gameMode === "ai-lyrics" && <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                </div>
                <span className="font-semibold text-sm text-stone-900 dark:text-white">AI Lyrics</span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 leading-tight">AI อ่านเนื้อไทย</span>
              </button>

              {/* Google Translate Karaoke */}
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    gameMode: "translated-lyrics",
                    lyricsType: "full",
                  }))
                }
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.gameMode === "translated-lyrics"
                    ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-base">🌐</span>
                  {draft.gameMode === "translated-lyrics" && <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                </div>
                <span className="font-semibold text-sm text-stone-900 dark:text-white">แปลอังกฤษ</span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 leading-tight">แปลคำต่อคำสุดฮา</span>
              </button>
            </div>
          </div>

          {draft.gameMode === "buzzer" && (
            <label className="block text-sm font-semibold">
              เริ่มเล่นเพลงจาก
              <select
                className="mt-2 block w-full rounded-xl border bg-white p-3 dark:bg-stone-900"
                value={draft.buzzerPlayRegion ?? "entire_song"}
                onChange={event => setDraft(prev => ({
                  ...prev,
                  buzzerPlayRegion: event.target.value === "hook" ? "hook" : "entire_song",
                }))}
              >
                <option value="entire_song">ต้นเพลง</option>
                <option value="hook">ท่อนฮุก</option>
              </select>
            </label>
          )}

          {/* 2. Audio Slice Settings (Shown ONLY for audio-slice) */}
          {draft.gameMode === "audio-slice" && (
            <div>
              {/* Slice Type Selection: Progressive Ladder vs Fixed */}
              <div className="mb-4">
                <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                  📈 รูปแบบการตัดเสียง (Slice Mode)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* Option 1 (First & Primary): Progressive Ladder */}
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, sliceType: "progressive" }))}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                      (draft.sliceType || "progressive") === "progressive"
                        ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-stone-900 dark:text-white flex items-center gap-1.5">
                        <span>⚡</span>
                        <span>ไต่ระดับ (1s - 5s)</span>
                      </span>
                      {(draft.sliceType || "progressive") === "progressive" && (
                        <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      )}
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      สไตล์ Heardle เริ่มจาก 1s ขยายเวลาได้ 5 สเต็ป คะแนนลดหลั่นตามเวลา
                    </span>
                  </button>

                  {/* Option 2: Fixed Duration */}
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, sliceType: "fixed" }))}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                      draft.sliceType === "fixed"
                        ? "bg-amber-500/15 border-amber-500 ring-2 ring-amber-500/30 text-stone-900 dark:text-white shadow-sm"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700 hover:text-stone-900 dark:hover:text-stone-200"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-stone-900 dark:text-white flex items-center gap-1.5">
                        <span>⏱️</span>
                        <span>กำหนดเวลาคงที่</span>
                      </span>
                      {draft.sliceType === "fixed" && (
                        <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      )}
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      ตัดเสียงความยาวคงที่ตามที่กำหนด (1.0s, 2.0s, 5.0s เป็นต้น)
                    </span>
                  </button>
                </div>
              </div>

              {/* Ladder Preview or Fixed Duration Selector */}
              {(draft.sliceType || "progressive") === "progressive" ? (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <span>🪜</span>
                      <span>ขั้นบันไดเวลา 5 สเต็ป (1s ➔ 2s ➔ 3s ➔ 4s ➔ 5s)</span>
                    </span>
                    <span className="text-[11px] font-mono text-stone-500 dark:text-stone-400">
                      100 ➔ 20 แต้ม
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 text-center">
                    {PROGRESSIVE_SLICE_STEPS.map((step) => (
                      <div
                        key={step.step}
                        className="p-2 rounded-xl bg-white dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700/60 shadow-xs flex flex-col items-center justify-center gap-0.5"
                      >
                        <span className="text-[10px] font-mono text-stone-400">
                          สเต็ป {step.step}
                        </span>
                        <span className="text-xs font-bold text-stone-900 dark:text-white font-mono">
                          {step.label}
                        </span>
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          {step.points} แต้ม
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-semibold text-stone-600 dark:text-stone-300 uppercase tracking-wider">
                      ⏱️ ความยาวท่อนเสียงที่ตัดมาให้ฟัง (สูงสุด 20 วิ)
                    </label>
                    <span className="text-xs font-bold font-mono text-amber-600 dark:text-amber-400">
                      {draft.sliceDurationSec.toFixed(1)} วินาที
                    </span>
                  </div>

                  {/* Slider up to 20 seconds */}
                  <div className="flex items-center gap-3 px-1 mb-3">
                    <span className="text-[11px] font-mono text-stone-500">0.5s</span>
                    <input
                      type="range"
                      min="0.5"
                      max="20.0"
                      step="0.5"
                      value={draft.sliceDurationSec}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          sliceDurationSec: parseFloat(e.target.value),
                        }))
                      }
                      className="flex-1 accent-amber-500 cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-stone-500">20.0s</span>
                  </div>

                  {/* Quick Preset Buttons */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {SLICE_DURATION_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, sliceDurationSec: opt.value }))}
                        className={`min-h-[40px] py-2 px-2 rounded-xl border text-center transition-all cursor-pointer text-xs font-medium flex items-center justify-center ${
                          draft.sliceDurationSec === opt.value
                            ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                            : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Slice Region Selection */}
              <div className="mt-4 pt-3 border-t border-stone-200 dark:border-stone-800/80">
                <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                  ขอบเขตการสุ่มท่อนเพลง (Slice Region)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, sliceRandomRegion: "hook" }))}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                      (draft.sliceRandomRegion || "hook") === "hook"
                        ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-stone-900 dark:text-white">
                        🎯 เฉพาะท่อนฮุก (Hook Only)
                      </span>
                      {(draft.sliceRandomRegion || "hook") === "hook" && (
                        <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      )}
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      สุ่มเฉพาะในท่อนฮุก (มาตรฐาน ฟังง่าย คุ้นหู)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, sliceRandomRegion: "entire_song" }))}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                      draft.sliceRandomRegion === "entire_song"
                        ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-stone-900 dark:text-white">
                        🔥 สุ่มจากทั้งเพลง (Entire Song)
                      </span>
                      {draft.sliceRandomRegion === "entire_song" && (
                        <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      )}
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      เพลงไม่เกิน 3:30 นาที เว้นต้น 5 วิและท้าย 15 วิ เพลงที่ยาวกว่านั้นเว้นต้น 15 วิและท้าย 20 วิ
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. Lyrics Type & Voice Gender (Shown only for AI Lyrics) */}
          {draft.gameMode === "ai-lyrics" && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                  📖 รูปแบบเนื้อเพลง (Lyrics Type)
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, lyricsType: "chorus" }))}
                    className={`min-h-[44px] py-3 px-4 rounded-2xl border text-center transition-all cursor-pointer text-sm font-medium ${
                      draft.lyricsType === "chorus" || !draft.lyricsType
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    <div className="font-semibold">🎵 ท่อนฮุก (Chorus)</div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400">เนื้อเพลงท่อนจำ คุ้นหู ทายง่าย</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, lyricsType: "intro" }))}
                    className={`min-h-[44px] py-3 px-4 rounded-2xl border text-center transition-all cursor-pointer text-sm font-medium ${
                      draft.lyricsType === "intro"
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    <div className="font-semibold">🎼 ท่อนเปิด (Intro)</div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400">เนื้อเพลงท่อนขึ้นต้น ท้าทายเซียนเพลง</div>
                  </button>
                </div>
              </div>

              {/* Voice Gender Switcher */}
              <div>
                <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                  🗣️ โทนเสียง AI อ่าน
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, voiceGender: "male" }))}
                    className={`min-h-[44px] py-2.5 px-3 rounded-2xl border text-center transition-all cursor-pointer text-xs sm:text-sm font-medium flex items-center justify-center ${
                      draft.voiceGender === "male"
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    👨 เสียงชาย (Male)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, voiceGender: "female" }))}
                    className={`min-h-[44px] py-2.5 px-3 rounded-2xl border text-center transition-all cursor-pointer text-xs sm:text-sm font-medium flex items-center justify-center ${
                      draft.voiceGender === "female" || !draft.voiceGender
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    👩 เสียงหญิง (Female)
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Translated Lyrics Info Banner (No voice selection, locked to full song) */}
          {draft.gameMode === "translated-lyrics" && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <span>📖 รูปแบบเนื้อเพลง: ทั้งเพลง (Full Song)</span>
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                โหมดนี้ใช้เนื้อเพลงเต็มทั้งเพลง เพื่อให้ผู้เล่นอ่านและหาท่อนฮุกด้วยตัวเอง (เน้นการอ่านข้อความภาษาอังกฤษ ไม่ใช้เสียงสังเคราะห์)
              </p>
            </div>
          )}

          {/* Song Source Selector (Dedicated Module Modal Trigger) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 uppercase tracking-wider">
                🎵 แหล่งเพลง & การกรองเพลง (Song Source & Filter)
              </label>
              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                คลิกเพื่อเปลี่ยนและกรองเพลง
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                try {
                  soundEffects.click();
                } catch {}
                setIsSongSourceModalOpen(true);
              }}
              className="w-full p-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950/60 hover:border-amber-500/60 hover:bg-amber-500/5 transition-all text-left flex items-center justify-between gap-3 group cursor-pointer min-h-[56px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <Disc3 className="w-5 h-5 animate-[spin_10s_linear_infinite]" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm text-stone-900 dark:text-white flex items-center gap-2">
                    <span>{getSongFilterLabel(currentFilterConfig, selectedPlaylist?.title)}</span>
                  </div>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                    สุ่มทั้งหมด • ตามยุค 90s, 2000s, 2010s, 2020s • ตามแนวเพลง • ตามศิลปิน • ตามอัลบั้ม • เพลย์ลิสต์
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 text-xs font-semibold shrink-0 group-hover:bg-amber-500 group-hover:text-white transition-all">
                <span>เปลี่ยน</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </button>

            {/* Warning if playlist mode was chosen but playlist has 0 eligible songs for this mode */}
            {isPlaylistModeIneligible && playlistModeCompat && (
              <div className="mt-2.5 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  เพลย์ลิสต์ที่เลือกไม่สามารถเล่นในโหมดนี้ได้ (มีเพลงพร้อมเล่น 0/{playlistModeCompat.total} เพลง) กรุณาเปลี่ยนโหมดหรือเลือกแหล่งเพลงใหม่
                </span>
              </div>
            )}

            {/* Info if playlist has some ineligible songs for this mode */}
            {isPlaylistMode &&
              !isPlaylistModeIneligible &&
              playlistModeCompat &&
              playlistModeCompat.playlistId === targetPlaylistId &&
              playlistModeCompat.eligible < playlistModeCompat.total && (
                <div className="mt-2.5 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    ในโหมดนี้เล่นได้ {playlistModeCompat.eligible} จาก {playlistModeCompat.total} เพลงในเพลย์ลิสต์ (เพลงที่ข้อมูลไม่ครบจะไม่ถูกสุ่ม)
                  </span>
                </div>
              )}

            {/* Warning if playlist mode was chosen but playlist is invalid */}
            {isPlaylistMode && !selectedPlaylist && !isLoadingPlaylists && (
              <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>กรุณาคลิกเพื่อเลือกเพลย์ลิสต์ที่พร้อมใช้งาน</span>
              </div>
            )}
            {isPlaylistMode && selectedPlaylist && !isSelectedValid && (
              <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  เพลย์ลิสต์ &quot;{selectedPlaylist.title}&quot; มีเพียง {selectedPlaylist.songCount || 0} เพลง ไม่สามารถเริ่มเล่นได้ (ต้องมีอย่างน้อย 5 เพลง)
                </span>
              </div>
            )}
            {isPlaylistMode && selectedPlaylist && isSelectedValid && (
              <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs">
                <Check className="w-4 h-4 shrink-0" />
                <span>
                  เพลย์ลิสต์พร้อมเล่น: &quot;{selectedPlaylist.title}&quot; ({selectedPlaylist.songCount} เพลง)
                </span>
              </div>
            )}
          </div>

          {/* 4. Total Rounds */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 uppercase tracking-wider">
                🎯 จำนวนข้อทั้งหมด (Total Rounds)
              </label>
              <span className="text-[11px] text-stone-500 dark:text-stone-400">
                เพลงที่มี: {maxAvailableSongs} เพลง
              </span>
            </div>

            {/* Warning banner if user tried to enter or was clamped to max available songs */}
            {isClampedWarning && (
              <div className="mb-2.5 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-center gap-2 animate-in fade-in">
                <span>⚠️ เกินจำนวนเพลงที่เลือกไว้ (ระบบปรับเป็น {maxAvailableSongs} ข้อตามจำนวนเพลงที่มี)</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {TOTAL_ROUNDS_OPTIONS.map((opt) => {
                const isAllSongsOpt = opt.value === -1;
                const isSelected = isAllSongsOpt
                  ? isAllSongsOptionActive || draft.totalRounds === maxAvailableSongs
                  : !isAllSongsOptionActive && draft.totalRounds === opt.value;

                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      if (isAllSongsOpt) {
                        setIsAllSongsOptionActive(true);
                        setDraft((prev) => ({ ...prev, totalRounds: maxAvailableSongs }));
                        setIsClampedWarning(false);
                      } else {
                        setIsAllSongsOptionActive(false);
                        if (maxAvailableSongs > 0 && opt.value > maxAvailableSongs) {
                          setDraft((prev) => ({ ...prev, totalRounds: maxAvailableSongs }));
                          setIsClampedWarning(true);
                        } else {
                          setDraft((prev) => ({ ...prev, totalRounds: opt.value }));
                          setIsClampedWarning(false);
                        }
                      }
                    }}
                    className={`min-h-[44px] py-2.5 px-3 rounded-2xl border text-center transition-all cursor-pointer text-xs sm:text-sm font-medium flex items-center justify-center ${
                      isSelected
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Play all songs in playlist quick button if playlist selected */}
            {isPlaylistMode && selectedPlaylist && isSelectedValid && (
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsAllSongsOptionActive(true);
                    setDraft((prev) => ({ ...prev, totalRounds: selectedPlaylist.songCount }));
                    setIsClampedWarning(false);
                  }}
                  className={`w-full min-h-[40px] py-2 px-3 rounded-2xl border text-center transition-all cursor-pointer text-xs font-semibold flex items-center justify-center gap-1.5 ${
                    draft.totalRounds === selectedPlaylist.songCount
                      ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                      : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-amber-400/50"
                  }`}
                >
                  <span>🎶 เล่นทุกเพลงในเพลย์ลิสต์ ({selectedPlaylist.songCount} ข้อ)</span>
                  {draft.totalRounds === selectedPlaylist.songCount && (
                    <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                </button>
              </div>
            )}

            {/* Custom Rounds Input */}
            <div className="flex items-center gap-2.5 mt-3 pt-3 border-t border-stone-200 dark:border-stone-800/80">
              <span className="text-xs text-stone-600 dark:text-stone-400 font-medium">หรือกำหนดจำนวนข้อเอง:</span>
              <input
                type="number"
                min={1}
                max={maxAvailableSongs}
                value={draft.totalRounds || ""}
                onChange={(e) => {
                  setIsAllSongsOptionActive(false);
                  const val = parseInt(e.target.value, 10);
                  if (isNaN(val) || val <= 0) {
                    setDraft((prev) => ({ ...prev, totalRounds: 1 }));
                    setIsClampedWarning(false);
                  } else if (maxAvailableSongs > 0 && val > maxAvailableSongs) {
                    setDraft((prev) => ({ ...prev, totalRounds: maxAvailableSongs }));
                    setIsClampedWarning(true);
                  } else {
                    setDraft((prev) => ({ ...prev, totalRounds: val }));
                    setIsClampedWarning(false);
                  }
                }}
                className="w-20 px-3 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-white text-sm font-bold text-center focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <span className="text-xs text-stone-500 dark:text-stone-400">ข้อ</span>
            </div>
          </div>

          {/* 5. Buzzer Timeout (Buzzer mode or Multiple-Choice) or Unlimited Time Banner */}
          {draft.gameMode === "buzzer" || draft.answerInputMode === "multiple-choice" ? (
            <div>
              <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                {draft.gameMode === "buzzer"
                  ? "⏱️ เวลาตอบหลังกดกริ่ง (Buzzer Timeout)"
                  : "⏱️ เวลาตอบคำถาม (Countdown Timeout)"}
              </label>
              <div
                className={
                  draft.answerInputMode === "multiple-choice"
                    ? "grid grid-cols-3 gap-2"
                    : "grid grid-cols-2 sm:grid-cols-4 gap-2"
                }
              >
                {(draft.answerInputMode === "multiple-choice"
                  ? ROUND_TIMEOUT_OPTIONS.filter((opt) => opt.value !== 0)
                  : ROUND_TIMEOUT_OPTIONS
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, roundTimeoutSec: opt.value }))}
                    className={`min-h-[44px] py-2.5 px-3 rounded-2xl border text-center transition-all cursor-pointer text-xs sm:text-sm font-medium flex items-center justify-center ${
                      draft.roundTimeoutSec === opt.value
                        ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                        : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200 dark:border-stone-800 flex items-center justify-between text-xs sm:text-sm">
              <div className="flex items-center gap-2 text-stone-700 dark:text-stone-300 font-medium">
                <Clock className="w-4 h-4 text-amber-500 shrink-0" />
                <span>เวลาในการตอบ:</span>
              </div>
              <span className="font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
                ไม่จำกัดเวลา (Unlimited)
              </span>
            </div>
          )}

          {/* 6. Answer Input Mode */}
          <div>
            <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
              ✍️ รูปแบบการส่งคำตอบ (Answer Input Mode)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, answerInputMode: "autocomplete" }))}
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.answerInputMode === "autocomplete"
                    ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-stone-900 dark:text-white">Autocomplete (ค้นหาชื่อเพลง)</span>
                  {draft.answerInputMode === "autocomplete" && (
                    <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  )}
                </div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  พิมพ์คำแรกแล้วจะมีตัวเลือกขึ้นมาให้กด สะดวกบนมือถือ
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, answerInputMode: "free-text" }))}
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.answerInputMode === "free-text"
                    ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-stone-900 dark:text-white">Free-text (พิมพ์เองทั้งหมด)</span>
                  {draft.answerInputMode === "free-text" && (
                    <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  )}
                </div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  พิมพ์ชื่อเพลงแบบไม่มีตัวเลือกช่วย ท้าทายความแม่นยำ
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, answerInputMode: "multiple-choice" }))}
                className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                  draft.answerInputMode === "multiple-choice"
                    ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                    : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-stone-900 dark:text-white">Multiple Choice (ปรนัย 4 ตัวเลือก)</span>
                  {draft.answerInputMode === "multiple-choice" && (
                    <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  )}
                </div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  สุ่มเพลงหลอก 3 เพลง รวมเพลงจริงเป็น 4 ช้อยส์ กดตอบได้ทันใจ
                </span>
              </button>
            </div>
          </div>

          {/* 6.5. Answer Resolution Mode (Race vs Wait-for-All) */}
          {draft.gameMode !== "buzzer" && (
            <div>
              <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
                🏁 กติกาการเฉลยคำตอบ (Answer Resolution)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, answerResolutionMode: "race" }))}
                  className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                    (draft.answerResolutionMode || "race") === "race"
                      ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                      : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-stone-900 dark:text-white">⚡ แย่งกันตอบ (Race)</span>
                    {(draft.answerResolutionMode || "race") === "race" && (
                      <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    )}
                  </div>
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">
                    ใครตอบถูกคนแรกชนะข้อนี้ทันทีและเฉลยเพลง คนตอบผิดจะหมดสิทธิ์ตอบข้อนี้
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      answerResolutionMode: "wait_all",
                      maxWrongGuesses: prev.maxWrongGuesses === 0 ? 1 : prev.maxWrongGuesses,
                    }))
                  }
                  className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                    draft.answerResolutionMode === "wait_all"
                      ? "bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/30 text-stone-900 dark:text-white"
                      : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-stone-900 dark:text-white">👥 รอตอบให้หมดทุกคน (Wait for All)</span>
                    {draft.answerResolutionMode === "wait_all" && (
                      <Check className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    )}
                  </div>
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">
                    ทุกคนตอบได้โดยไม่จำกัดเวลา เมื่อตอบครบทุกคนหรือยอมแพ้ จึงเฉลยพร้อมกันและรวมคะแนน
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 7. Allowed Wrong Guesses */}
          <div>
            <label className="block text-xs font-semibold text-stone-600 dark:text-stone-300 mb-2 uppercase tracking-wider">
              🎯 สิทธิ์การตอบต่อข้อ (จำนวนครั้งที่ตอบได้)
            </label>
            <div
              className={
                draft.gameMode === "buzzer" || draft.answerResolutionMode === "wait_all"
                  ? "grid grid-cols-3 gap-2"
                  : "grid grid-cols-2 sm:grid-cols-4 gap-2"
              }
            >
              {(draft.gameMode === "buzzer" || draft.answerResolutionMode === "wait_all"
                ? [
                    { value: 1, label: "ตอบได้ 1 ครั้ง (ห้ามผิด)" },
                    { value: 2, label: "ตอบได้ 2 ครั้ง (ผิดได้ 1 ครั้ง)" },
                    { value: 3, label: "ตอบได้ 3 ครั้ง (ผิดได้ 2 ครั้ง)" },
                  ]
                : [
                    { value: 1, label: "ตอบได้ 1 ครั้ง (ห้ามผิด)" },
                    { value: 2, label: "ตอบได้ 2 ครั้ง (ผิดได้ 1 ครั้ง)" },
                    { value: 3, label: "ตอบได้ 3 ครั้ง (ผิดได้ 2 ครั้ง)" },
                    { value: 0, label: "ไม่จำกัดครั้ง" },
                  ]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, maxWrongGuesses: opt.value }))}
                  className={`p-3 rounded-2xl border text-center text-xs font-bold transition cursor-pointer ${
                    (draft.maxWrongGuesses ?? 1) === opt.value
                      ? "bg-amber-500 text-stone-950 border-amber-500 shadow-sm"
                      : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-stone-400 dark:text-stone-500 mt-1.5 italic">
              *หมายเหตุ: ในโหมดกดกริ่ง (Buzzer) จะให้ตอบได้ 1 ครั้งต่อการกด เพื่อเปิดโอกาสให้ผู้อื่นแย่งกดตอบ
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="pt-4 border-t border-stone-200 dark:border-stone-800/80 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-2xl bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-300 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaveDisabled}
            className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-sm font-bold shadow-md shadow-amber-500/20 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px]"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>กำลังบันทึก...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>บันทึกการตั้งค่า</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Dedicated Song Source Modal */}
      <SongSourceModal
        isOpen={isSongSourceModalOpen}
        onClose={() => setIsSongSourceModalOpen(false)}
        currentFilter={currentFilterConfig}
        playlists={playlists}
        modeConfig={getModeEligibilityConfig(draft)}
        onSelectFilter={(newFilter) => {
          setDraft((prev) => ({
            ...prev,
            songFilter: newFilter,
            playlistId: newFilter.type === "playlist" ? newFilter.playlistId : undefined,
            genreId: newFilter.type === "genre" ? newFilter.genreId : undefined,
            genreIds:
              newFilter.type === "genre"
                ? newFilter.genreIds && newFilter.genreIds.length > 0
                  ? newFilter.genreIds
                  : newFilter.genreId
                  ? [newFilter.genreId]
                  : undefined
                : undefined,
            eraIds:
              newFilter.type === "era"
                ? newFilter.eraIds && newFilter.eraIds.length > 0
                  ? newFilter.eraIds
                  : newFilter.era
                  ? [newFilter.era]
                  : undefined
                : undefined,
          }));
        }}
      />
    </div>
  );
}

export default HostSettingsModal;
