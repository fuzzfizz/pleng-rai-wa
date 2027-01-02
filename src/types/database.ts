// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Database Row Types
// ==========================================

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string;
          avatar: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          display_name: string;
          avatar?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string;
          avatar?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      genres: {
        Row: {
          id: string;
          name_th: string;
          name_en: string;
          slug: string;
          icon: string | null;
        };
        Insert: {
          id?: string;
          name_th: string;
          name_en: string;
          slug: string;
          icon?: string | null;
        };
        Update: {
          id?: string;
          name_th?: string;
          name_en?: string;
          slug?: string;
          icon?: string | null;
        };
        Relationships: [];
      };
      songs: {
        Row: {
          id: string;
          title: string;
          artist: string;
          album: string | null;
          aliases: string[];
          release_year: number | null;
          genre_id: string | null;
          era: string | null;
          audio_url: string;
          hook_start_sec: number;
          hook_end_sec: number;
          duration_sec: number;
          lyrics_intro: string | null;
          lyrics_chorus: string | null;
          lyrics_full: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          artist: string;
          album?: string | null;
          aliases?: string[];
          release_year?: number | null;
          genre_id?: string | null;
          era?: string | null;
          audio_url: string;
          hook_start_sec?: number;
          hook_end_sec?: number;
          duration_sec?: number;
          lyrics_intro?: string | null;
          lyrics_chorus?: string | null;
          lyrics_full?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          artist?: string;
          album?: string | null;
          aliases?: string[];
          release_year?: number | null;
          genre_id?: string | null;
          era?: string | null;
          audio_url?: string;
          hook_start_sec?: number;
          hook_end_sec?: number;
          duration_sec?: number;
          lyrics_intro?: string | null;
          lyrics_chorus?: string | null;
          lyrics_full?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "songs_genre_id_fkey";
            columns: ["genre_id"];
            isOneToOne: false;
            referencedRelation: "genres";
            referencedColumns: ["id"];
          }
        ];
      };
      playlists: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          description: string | null;
          is_public: boolean;
          share_enabled?: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          description?: string | null;
          is_public?: boolean;
          share_enabled?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          description?: string | null;
          is_public?: boolean;
          share_enabled?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      playlist_songs: {
        Row: {
          playlist_id: string;
          song_id: string;
          order_num: number;
        };
        Insert: {
          playlist_id: string;
          song_id: string;
          order_num?: number;
        };
        Update: {
          playlist_id?: string;
          song_id?: string;
          order_num?: number;
        };
        Relationships: [
          {
            foreignKeyName: "playlist_songs_playlist_id_fkey";
            columns: ["playlist_id"];
            isOneToOne: false;
            referencedRelation: "playlists";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "playlist_songs_song_id_fkey";
            columns: ["song_id"];
            isOneToOne: false;
            referencedRelation: "songs";
            referencedColumns: ["id"];
          }
        ];
      };
      rooms: {
        Row: {
          id: string;
          room_code: string;
          host_player_id: string;
          status: string;
          settings: Json;
          current_song_id: string | null;
          played_song_ids: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          room_code: string;
          host_player_id: string;
          status?: string;
          settings?: Json;
          current_song_id?: string | null;
          played_song_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          room_code?: string;
          host_player_id?: string;
          status?: string;
          settings?: Json;
          current_song_id?: string | null;
          played_song_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "rooms_current_song_id_fkey";
            columns: ["current_song_id"];
            isOneToOne: false;
            referencedRelation: "songs";
            referencedColumns: ["id"];
          }
        ];
      };
      user_daily_attempts: {
        Row: {
          id?: string;
          user_id: string;
          date: string;
          is_correct: boolean;
          step: number;
          score: number;
          guesses: Json;
          completed_at: string | null;
          created_at?: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          date: string;
          is_correct: boolean;
          step: number;
          score: number;
          guesses?: Json;
          completed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          date?: string;
          is_correct?: boolean;
          step?: number;
          score?: number;
          guesses?: Json;
          completed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      get_playlist_link: { Args: { p_id: string; p_rotate?: boolean }; Returns: string | null };
      resolve_playlist_link: { Args: { p_token: string }; Returns: string | null };
      read_shared_playlist: { Args: { p_token: string }; Returns: Json };
      grant_room_playlist: {
        Args: { p_room_code: string; p_playlist_id: string; p_user_id: string | null; p_token: string | null };
        Returns: boolean;
      };
      authorize_room_playlist: {
        Args: { p_room_code: string; p_playlist_id: string };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
  };
}

export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
export type ProfileInsert = Database["public"]["Tables"]["profiles"]["Insert"];
export type ProfileUpdate = Database["public"]["Tables"]["profiles"]["Update"];

export type GenreRow = Database["public"]["Tables"]["genres"]["Row"];
export type GenreInsert = Database["public"]["Tables"]["genres"]["Insert"];
export type GenreUpdate = Database["public"]["Tables"]["genres"]["Update"];

export type SongRow = Database["public"]["Tables"]["songs"]["Row"];
export type SongInsert = Database["public"]["Tables"]["songs"]["Insert"];
export type SongUpdate = Database["public"]["Tables"]["songs"]["Update"];

export type PlaylistRow = Database["public"]["Tables"]["playlists"]["Row"];
export type PlaylistInsert = Database["public"]["Tables"]["playlists"]["Insert"];
export type PlaylistUpdate = Database["public"]["Tables"]["playlists"]["Update"];

export type PlaylistSongRow = Database["public"]["Tables"]["playlist_songs"]["Row"];
export type PlaylistSongInsert = Database["public"]["Tables"]["playlist_songs"]["Insert"];
export type PlaylistSongUpdate = Database["public"]["Tables"]["playlist_songs"]["Update"];

export type RoomRow = Database["public"]["Tables"]["rooms"]["Row"];
export type RoomInsert = Database["public"]["Tables"]["rooms"]["Insert"];
export type RoomUpdate = Database["public"]["Tables"]["rooms"]["Update"];

export type DailyAttemptRow = Database["public"]["Tables"]["user_daily_attempts"]["Row"];
export type DailyAttemptInsert = Database["public"]["Tables"]["user_daily_attempts"]["Insert"];
export type DailyAttemptUpdate = Database["public"]["Tables"]["user_daily_attempts"]["Update"];

