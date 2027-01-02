import { NextResponse } from "next/server";
import { RoomService } from "@/lib/services/room-service";
import { PlaylistService } from "@/lib/services/playlist-service";
import type { RoomSettings } from "@/types";

export function roomPlaylistId(settings: Partial<RoomSettings>) {
  const filter = settings.songFilter;
  return filter
    ? filter.type === "playlist" ? filter.playlistId : null
    : settings.playlistId;
}

export function playlistDenied() {
  return NextResponse.json(
    { success: false, error: "ไม่มีสิทธิ์ใช้เพลย์ลิสต์นี้ หรือลิงก์หมดอายุแล้ว" },
    { status: 403 }
  );
}

export async function canSelectPlaylist(id: string, userId: string | null, token: unknown) {
  if (typeof id !== "string") return false;
  if (typeof token === "string" && token) {
    return (await PlaylistService.resolveShareLink(token)) === id;
  }
  const { data, error } = await RoomService.getClient()
    .from("playlists")
    .select("is_public,user_id")
    .eq("id", id)
    .maybeSingle();
  return !error && !!data && (data.is_public || (!!userId && data.user_id === userId));
}

// Grants belong to the server. Room settings are broadcast and client-editable.
export async function grantPlaylist(code: string, id: string, userId: string | null, token: unknown) {
  if (typeof id !== "string") return false;
  const { data, error } = await RoomService.getClient().rpc("grant_room_playlist", {
    p_room_code: code,
    p_playlist_id: id,
    p_user_id: userId,
    p_token: typeof token === "string" ? token : null,
  });
  return !error && data === true;
}

export async function canPlayPlaylist(code: string, id: string) {
  if (typeof id !== "string") return false;
  const { data, error } = await RoomService.getClient().rpc("authorize_room_playlist", {
    p_room_code: code,
    p_playlist_id: id,
  });
  return !error && data === true;
}
