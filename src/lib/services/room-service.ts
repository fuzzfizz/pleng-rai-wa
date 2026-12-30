// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Room Service
// ==========================================

import { supabase, getServiceSupabase } from "@/lib/supabase";
import { generateRoomCode } from "@/lib/room-code";
import { RoomStateStore } from "@/lib/room-state-store";
import { RedisService } from "@/lib/services/redis-service";
import type { RoomSettings, RoomRow, RoomUpdate, Json } from "@/types";

export interface CreateRoomResult {
  roomCode: string;
  sessionToken: string;
  playerId: string;
  room: RoomRow | null;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  gameMode: "audio-slice",
  sliceType: "progressive",
  answerInputMode: "autocomplete",
  answerResolutionMode: "race",
  lyricsType: "intro",
  voiceGender: "female",
  sliceDurationSec: 2.0,
  sliceRandomRegion: "hook",
  buzzerPlayRegion: "hook",
  maxPlayers: 8,
  roundTimeoutSec: 15,
  totalRounds: 10,
  targetScore: 0,
};

/**
 * Finds an active human player entry in a room that belongs to the same authenticated
 * `userId` but from a different player session (different device/tab/browser).
 * Ignores TV spectator entries (`avatarUrl === "📺"` or `displayName` containing `"(TV)"`).
 */
export function findDuplicateUserInRoom(
  players: any[],
  userId: string,
  existingPlayerId?: string,
  existingSessionToken?: string
): any | null {
  if (!Array.isArray(players) || !userId) return null;
  return (
    players.find((p: any) => {
      if (!p || typeof p !== "object") return false;
      if (
        p.avatarUrl === "📺" ||
        (typeof p.displayName === "string" && p.displayName.includes("(TV)"))
      ) {
        return false;
      }
      if (p.userId !== userId) return false;
      const isSameSession =
        (Boolean(existingPlayerId) && p.id === existingPlayerId) ||
        (Boolean(existingSessionToken) && p.sessionToken === existingSessionToken);
      return !isSameSession;
    }) ?? null
  );
}

export class RoomService {
  /**
   * Resolves the appropriate Supabase client.
   * Uses service role client in server environment when SUPABASE_SERVICE_ROLE_KEY is present,
   * otherwise falls back to public anon client.
   */
  static getClient() {
    if (typeof window === "undefined" && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      try {
        return getServiceSupabase();
      } catch {
        return supabase;
      }
    }
    return supabase;
  }

  /**
   * Creates a new multiplayer room in the database.
   * Generates a unique 6-character room code, host player ID, and session token.
   */
  static async createRoom(
    hostDisplayName: string,
    initialSettings?: Partial<RoomSettings>,
    hostUserId?: string
  ): Promise<CreateRoomResult> {
    const client = this.getClient();
    const playerId = crypto.randomUUID();
    const sessionToken = playerId;
    const roomCode = generateRoomCode();

    // Auto-cleanup stale/abandoned rooms in the background (fire-and-forget, non-blocking)
    this.cleanupStaleRooms().catch(() => {});

    const hostAvatar = initialSettings?.hostAvatar || "🎧";
    const mergedSettings: RoomSettings = {
      ...DEFAULT_ROOM_SETTINGS,
      ...initialSettings,
      hostDisplayName: hostDisplayName.trim(),
      hostAvatar,
      playerCount: 1,
      players: [
        {
          id: playerId,
          displayName: hostDisplayName.trim(),
          avatarUrl: hostAvatar,
          isHost: true,
          isReady: true,
          score: 0,
          sessionToken,
          lastSeenAt: new Date().toISOString(),
          ...(hostUserId ? { userId: hostUserId } : {}),
        },
      ],
    };

    const { data, error } = await client
      .from("rooms")
      .insert({
        room_code: roomCode.trim().toUpperCase(),
        host_player_id: playerId,
        status: "lobby",
        settings: mergedSettings as unknown as Json,
        played_song_ids: [],
      })
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to create room: ${error.message}`);
    }

    return {
      roomCode: roomCode.trim().toUpperCase(),
      sessionToken,
      playerId,
      room: data,
    };
  }

  /**
   * Retrieves room information by 6-character room code.
   */
  static async getRoomByCode(code: string): Promise<any> {
    if (!code || typeof code !== "string") return null;
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const { data, error } = await client
      .from("rooms")
      .select("*, songs(*)")
      .eq("room_code", cleanCode)
      .single();

    if (error) return null;
    return data;
  }

  /**
   * Updates settings for a room identified by code.
   */
  static async updateRoomSettings(
    code: string,
    settings: Partial<RoomSettings>,
    fallbackHost?:
      | string
      | {
          hostPlayerId?: string;
          playerId?: string;
          sessionToken?: string;
          hostDisplayName?: string;
          hostAvatar?: string;
        }
  ): Promise<any> {
    if (!code || typeof code !== "string") throw new Error("Invalid room code");
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    let current = await this.getRoomByCode(cleanCode);

    if (!current) {
      const hostId =
        (typeof fallbackHost === "string"
          ? fallbackHost.trim()
          : fallbackHost?.hostPlayerId?.trim() ||
            fallbackHost?.playerId?.trim() ||
            fallbackHost?.sessionToken?.trim()) ||
        (Array.isArray(settings?.players) &&
          settings.players.find((p: any) => p?.isHost)?.id) ||
        null;

      if (hostId) {
        const hostDisplayName =
          (typeof fallbackHost === "object"
            ? fallbackHost.hostDisplayName
            : undefined) ||
          settings.hostDisplayName ||
          "หัวหน้าห้อง";
        const hostAvatar =
          (typeof fallbackHost === "object"
            ? fallbackHost.hostAvatar
            : undefined) ||
          settings.hostAvatar ||
          "🎧";

        const mergedSettings: Record<string, any> = {
          ...DEFAULT_ROOM_SETTINGS,
          ...settings,
          hostDisplayName,
          hostAvatar,
          playerCount:
            typeof settings.playerCount === "number"
              ? settings.playerCount
              : 1,
        };

        if (
          !mergedSettings.players ||
          !Array.isArray(mergedSettings.players) ||
          mergedSettings.players.length === 0
        ) {
          mergedSettings.players = [
            {
              id: hostId,
              displayName: hostDisplayName,
              avatarUrl: hostAvatar,
              isHost: true,
              isReady: true,
              score: 0,
              sessionToken:
                typeof fallbackHost === "object" && fallbackHost.sessionToken
                  ? fallbackHost.sessionToken
                  : hostId,
              lastSeenAt: new Date().toISOString(),
            },
          ];
        }

        const { data: createdRoom, error: insertError } = await client
          .from("rooms")
          .upsert(
            {
              room_code: cleanCode,
              host_player_id: hostId,
              status: "lobby",
              settings: mergedSettings as unknown as Json,
              played_song_ids: [],
              updated_at: new Date().toISOString(),
            },
            { onConflict: "room_code" }
          )
          .select()
          .single();

        if (insertError) {
          throw new Error(
            `Room not found and self-healing upsert failed: ${insertError.message}`
          );
        }
        return createdRoom;
      }

      throw new Error("Room not found");
    }

    const currentSettings =
      typeof current.settings === "object" && current.settings !== null
        ? current.settings
        : {};

    const updatedSettings: Record<string, any> = {
      ...currentSettings,
      ...settings,
    };

    if ("playlistId" in settings) {
      if (
        settings.playlistId === null ||
        settings.playlistId === undefined ||
        (typeof settings.playlistId === "string" && !settings.playlistId.trim())
      ) {
        delete updatedSettings.playlistId;
      } else {
        updatedSettings.playlistId = String(settings.playlistId).trim();
      }
    }

    if ("genreId" in settings) {
      if (
        settings.genreId === null ||
        settings.genreId === undefined ||
        (typeof settings.genreId === "string" && !settings.genreId.trim())
      ) {
        delete updatedSettings.genreId;
      } else {
        updatedSettings.genreId = String(settings.genreId).trim();
      }
    }

    if ("genreIds" in settings) {
      if (
        !settings.genreIds ||
        !Array.isArray(settings.genreIds) ||
        settings.genreIds.length === 0
      ) {
        delete updatedSettings.genreIds;
      } else {
        updatedSettings.genreIds = settings.genreIds;
      }
    }

    if ("eraIds" in settings) {
      if (
        !settings.eraIds ||
        !Array.isArray(settings.eraIds) ||
        settings.eraIds.length === 0
      ) {
        delete updatedSettings.eraIds;
      } else {
        updatedSettings.eraIds = settings.eraIds;
      }
    }

    const { data, error } = await client
      .from("rooms")
      .update({
        settings: updatedSettings as unknown as Json,
        updated_at: new Date().toISOString(),
      })
      .eq("room_code", cleanCode)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Updates status for a room identified by code.
   */
  static async updateRoomStatus(code: string, status: string): Promise<any> {
    if (!code || typeof code !== "string") throw new Error("Invalid room code");
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const { data, error } = await client
      .from("rooms")
      .update({ status })
      .eq("room_code", cleanCode)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Transfers room ownership to a new host player ID.
   */
  static async transferHost(code: string, newHostPlayerId: string): Promise<any> {
    if (!code || typeof code !== "string") throw new Error("Invalid room code");
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const { data, error } = await client
      .from("rooms")
      .update({ host_player_id: newHostPlayerId })
      .eq("room_code", cleanCode)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Updates round-related room properties (current_song_id, played_song_ids, status, roundState).
   */
  static async updateRoomRound(
    code: string,
    updates: {
      currentSongId?: string | null;
      playedSongIds?: string[];
      status?: string;
      roundState?: any;
    }
  ): Promise<any> {
    if (!code || typeof code !== "string") throw new Error("Invalid room code");
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const payload: RoomUpdate = {};
    if (updates.currentSongId !== undefined) payload.current_song_id = updates.currentSongId;
    if (updates.playedSongIds !== undefined) payload.played_song_ids = updates.playedSongIds;
    if (updates.status !== undefined) payload.status = updates.status;

    if (updates.roundState !== undefined) {
      const current = await this.getRoomByCode(cleanCode);
      const currentSettings =
        typeof current?.settings === "object" && current?.settings !== null
          ? current.settings
          : {};
      payload.settings = {
        ...currentSettings,
        round_state: updates.roundState,
      } as unknown as Json;
    }

    const { data, error } = await client
      .from("rooms")
      .update(payload)
      .eq("room_code", cleanCode)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // Reject stale toggles if a player changed the round during this request.
  static async savePauseClock(code: string, room: any, nextRound: Record<string, unknown>) {
    const { data, error } = await this.getClient()
      .from("rooms")
      .update({ settings: { ...room.settings, round_state: nextRound } as Json, updated_at: new Date().toISOString() })
      .eq("room_code", code)
      .eq("status", room.status)
      .eq("updated_at", room.updated_at)
      .eq("settings->round_state->>startedAt", room.settings.round_state.startedAt)
      .select("room_code")
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  static async updateRoomRoundState(
    code: string,
    roundState: any,
    status?: string
  ): Promise<any> {
    if (!code || typeof code !== "string") throw new Error("Invalid room code");
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const current = await this.getRoomByCode(cleanCode);
    if (!current) throw new Error("Room not found");

    const currentSettings =
      typeof current.settings === "object" && current.settings !== null
        ? current.settings
        : {};

    const persisted = currentSettings.round_state;
    if (persisted?.pausedAt || (persisted?.pauseRevision ?? 0) > (roundState?.pauseRevision ?? 0)) {
      throw new Error("Round pause state changed");
    }
    const updatedSettings = {
      ...currentSettings,
      round_state: roundState,
    };

    const payload: RoomUpdate = {
      settings: updatedSettings as unknown as Json,
    };
    if (status !== undefined) {
      payload.status = status;
    }

    const { data, error } = await client
      .from("rooms")
      .update(payload)
      .eq("room_code", cleanCode)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Delete a room immediately by room code (e.g., when host leaves or dissolves room).
   */
  static async deleteRoomByCode(code: string): Promise<boolean> {
    if (!code || typeof code !== "string") return false;
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const { error } = await client.from("rooms").delete().eq("room_code", cleanCode);
    try {
      RoomStateStore.deleteRoom(cleanCode);
      RedisService.deleteRoom(cleanCode).catch(() => {});
    } catch {}
    if (error) {
      console.warn("[RoomService] Failed to delete room:", cleanCode, error.message);
      return false;
    }
    return true;
  }

  /**
   * Updates updated_at timestamp to keep room fresh in database.
   */
  static async touchRoom(code: string): Promise<boolean> {
    if (!code || typeof code !== "string") return false;
    const cleanCode = code.trim().toUpperCase();
    const client = this.getClient();
    const { error } = await client
      .from("rooms")
      .update({ updated_at: new Date().toISOString() })
      .eq("room_code", cleanCode);
    return !error;
  }

  /**
   * Automatically cleans up inactive / abandoned rooms from database in near real-time.
   * - Ended rooms ('game_over') older than 30 minutes.
   * - Abandoned lobby rooms ('lobby') with no activity older than 30 minutes.
   * - Inactive in-game rooms with no updates older than 30 minutes.
   * - Empty rooms with playerCount <= 0 or empty players.
   */
  static async cleanupStaleRooms(optionsOrHours?: number | {
    endedMinutes?: number;
    lobbyMinutes?: number;
    inactiveMinutes?: number;
  }): Promise<{ deletedCount: number }> {
    try {
      const client = this.getClient();
      let endedMins = 60; // Was 10 mins, now 1 hour (60 mins)
      let lobbyMins = 120; // Was 5 mins, now 2 hours (120 mins)
      let inactiveMins = 30; // Reduced from 180 mins (3 hours) to 30 minutes (Issue 2)

      if (typeof optionsOrHours === "number") {
        inactiveMins = optionsOrHours * 60;
        lobbyMins = optionsOrHours * 60;
        endedMins = Math.min(120, optionsOrHours * 60);
      } else if (optionsOrHours && typeof optionsOrHours === "object") {
        if (optionsOrHours.endedMinutes !== undefined) endedMins = optionsOrHours.endedMinutes;
        if (optionsOrHours.lobbyMinutes !== undefined) lobbyMins = optionsOrHours.lobbyMinutes;
        if (optionsOrHours.inactiveMinutes !== undefined) inactiveMins = optionsOrHours.inactiveMinutes;
      }

      const endedThreshold = new Date(Date.now() - endedMins * 60 * 1000).toISOString();
      const lobbyThreshold = new Date(Date.now() - lobbyMins * 60 * 1000).toISOString();
      const inactiveThreshold = new Date(Date.now() - inactiveMins * 60 * 1000).toISOString();

      // 1. Delete ended rooms older than 30 minutes
      const { data: endedRooms } = await client
        .from("rooms")
        .delete()
        .eq("status", "game_over")
        .lt("updated_at", endedThreshold)
        .select("id, room_code");

      // 2. Delete abandoned lobby rooms with no updates for 30 minutes
      const { data: lobbyRooms } = await client
        .from("rooms")
        .delete()
        .eq("status", "lobby")
        .lt("updated_at", lobbyThreshold)
        .select("id, room_code");

      // Keep explicitly paused rooms available for up to 24 hours after the last update.
      const pausedThreshold = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: staleRooms, error } = await client
        .from("rooms")
        .delete()
        .lt("updated_at", inactiveThreshold)
        .or(`settings->round_state->>pausedAt.is.null,updated_at.lt.${pausedThreshold}`)
        .select("id, room_code");

      if (error) {
        console.warn("[RoomService] Warning during cleanupStaleRooms:", error.message);
      }

      // 4. Delete any rooms where settings.playerCount <= 0 or empty players (Issue 2)
      let emptyDeletedCount = 0;
      const { data: candidateRooms } = await client
        .from("rooms")
        .select("id, room_code, settings");

      if (candidateRooms && candidateRooms.length > 0) {
        const emptyRoomCodes: string[] = [];
        for (const room of candidateRooms) {
          const s = (room.settings as any) || {};
          if (s.round_state?.pausedAt) continue;
          const count =
            typeof s.playerCount === "number"
              ? s.playerCount
              : Array.isArray(s.players)
              ? s.players.length
              : 1;
          const isPlayersEmpty = Array.isArray(s.players) && s.players.length === 0;
          if (count <= 0 || isPlayersEmpty) {
            emptyRoomCodes.push(room.room_code);
          }
        }
        if (emptyRoomCodes.length > 0) {
          const { data: deletedEmpty } = await client
            .from("rooms")
            .delete()
            .in("room_code", emptyRoomCodes)
            .select("id, room_code");

          emptyDeletedCount = deletedEmpty?.length || 0;

          for (const code of emptyRoomCodes) {
            RoomStateStore.deleteRoom(code);
            RedisService.deleteRoom(code).catch(() => {});
          }
        }
      }

      const totalDeleted =
        (endedRooms?.length || 0) +
        (lobbyRooms?.length || 0) +
        (staleRooms?.length || 0) +
        emptyDeletedCount;

      return { deletedCount: totalDeleted };
    } catch (err) {
      console.warn("[RoomService] Error during cleanupStaleRooms:", err);
      return { deletedCount: 0 };
    }
  }

  /**
   * Retrieves active public rooms for directory table on home page.
   * Cleans up stale/ended rooms synchronously before query so table is always 100% fresh.
   * Excludes ended, stale, and private rooms.
   */
  static async listActiveRooms(): Promise<any[]> {
    const client = this.getClient();

    // Opportunistic cleanup: Purge dead rooms immediately before listing
    await this.cleanupStaleRooms().catch(() => {});

    // Rooms active in the last 30 minutes (reduced from 180 minutes)
    const recentThreshold = new Date(Date.now() - 30 * 60 * 1000).toISOString();

    const { data, error } = await client
      .from("rooms")
      .select("room_code, status, settings, created_at, updated_at")
      .neq("status", "game_over")
      .gt("updated_at", recentThreshold)
      .order("updated_at", { ascending: false })
      .limit(30);

    if (error || !data) {
      console.warn("[RoomService] listActiveRooms error:", error?.message);
      return [];
    }

    const activeRooms: any[] = [];
    for (const r of data) {
      const s = (r.settings as any) || {};
      const count = typeof s.playerCount === "number" ? Math.max(0, s.playerCount) : 1;
      const isPlayersEmpty = Array.isArray(s.players) && s.players.length === 0;

      // Filter out empty rooms and purge them immediately from DB
      if (count <= 0 || isPlayersEmpty) {
        this.deleteRoomByCode(r.room_code).catch(() => {});
        RoomStateStore.deleteRoom(r.room_code);
        RedisService.deleteRoom(r.room_code).catch(() => {});
        continue;
      }

      // Filter out private rooms
      if (s.isPrivate) {
        continue;
      }

      activeRooms.push({
        roomCode: r.room_code,
        status: r.status,
        hostDisplayName: s.hostDisplayName || "หัวหน้าห้อง",
        hostAvatar: s.hostAvatar || "🎧",
        gameMode: s.gameMode || "buzzer",
        playerCount: count,
        totalRounds: s.totalRounds || 10,
        currentRound: s.currentRound || 1,
        isLocked: Boolean(s.password && String(s.password).trim().length > 0),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    }

    return activeRooms;
  }

  /**
   * Helper to verify if any of the provided candidate tokens belongs to the room host.
   * Compares provided candidate tokens against room.host_player_id, room.hostPlayerId,
   * or the host player's id / sessionToken in room.settings.players or room.players.
   */
  static isCallerHost(room: any, tokens: (string | undefined | null)[]): boolean {
    if (!room || typeof room !== "object") return false;
    if (!Array.isArray(tokens) || tokens.length === 0) return false;

    // Collect all non-empty token strings from tokens
    const validTokens = new Set<string>();
    for (const t of tokens) {
      if (typeof t === "string" && t.trim().length > 0) {
        validTokens.add(t.trim());
      }
    }

    if (validTokens.size === 0) return false;

    // Check if any token matches room.host_player_id or room.hostPlayerId
    const hostPlayerId =
      (typeof room.host_player_id === "string" && room.host_player_id.trim()) ||
      (typeof room.hostPlayerId === "string" && room.hostPlayerId.trim()) ||
      null;

    if (hostPlayerId && validTokens.has(hostPlayerId)) {
      return true;
    }

    // Check if any token matches the id or sessionToken of the host player in room.settings?.players or room.players
    const settings = typeof room.settings === "object" && room.settings !== null ? room.settings : {};
    const playersList: any[] = Array.isArray(settings.players)
      ? settings.players
      : Array.isArray(room.players)
      ? room.players
      : [];

    for (const player of playersList) {
      if (!player || typeof player !== "object") continue;
      const isHost =
        Boolean(player.isHost) ||
        Boolean(hostPlayerId && (player.id === hostPlayerId || player.playerId === hostPlayerId));

      if (isHost) {
        if (typeof player.id === "string" && validTokens.has(player.id.trim())) {
          return true;
        }
        if (typeof player.playerId === "string" && validTokens.has(player.playerId.trim())) {
          return true;
        }
        if (typeof player.sessionToken === "string" && validTokens.has(player.sessionToken.trim())) {
          return true;
        }
      }
    }

    return false;
  }
}

