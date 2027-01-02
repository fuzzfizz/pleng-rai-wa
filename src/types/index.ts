// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Core TypeScript Types
// ==========================================

export type GameMode = "audio-slice" | "buzzer" | "ai-lyrics" | "translated-lyrics";

export type AudioSliceType = "progressive" | "fixed";

export interface ProgressiveSliceStep {
  step: number;
  durationSec: number;
  points: number;
  label: string;
}

export type AnswerInputMode = "autocomplete" | "free-text" | "multiple-choice";

export type AnswerResolutionMode = "race" | "wait_all";

export interface ChoiceOption {
  id: string; // Masked choice key, e.g. "choice_0", "choice_1"
  title: string;
  artist: string;
}

export interface ActiveQuestion {
  id?: string;
  sliceUrl?: string;
  durationSec?: number;
  lyrics?: string;
  startedAt?: string;
  choices?: ChoiceOption[];
  hasAlbum?: boolean;
  sliceType?: AudioSliceType;
  sliceStep?: number;
}

export type LyricsType = "chorus" | "full" | "intro";


export interface Genre {
  id: string;
  nameTh: string;
  nameEn: string;
  slug: string;
  icon?: string;
  songCount?: number;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  album?: string | null;
  aliases: string[];
  releaseYear?: number;
  genreId?: string;
  genre?: Genre;
  era?: string; // e.g. "90s", "2000s", "2010s", "2020s"
  audioUrl: string;
  hookStartSec?: number;
  hookEndSec?: number;
  durationSec?: number;
  lyricsIntro?: string;
  lyricsChorus?: string;
  lyricsFull?: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface ExtractedSongMetadata {
  songFound?: boolean;
  notFoundReason?: string;
  lyricsConfidence?: "verified" | "not_found";
  title: string;
  artist: string;
  album?: string;
  aliases: string[];
  releaseYear: number;
  genreSlug: string;
  era: string;
  hookStartSec: number;
  hookEndSec: number;
  lyricsIntro: string;
  lyricsChorus: string;
  lyricsFull?: string;
  youtubeSearchQuery: string;
}

export interface UserProfile {
  id: string;
  displayName: string;
  avatar: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Playlist {
  id: string;
  userId: string;
  title: string;
  description?: string;
  isPublic: boolean;
  shareEnabled?: boolean;
  songCount: number;
  createdAt: string;
  updatedAt?: string;
  authorName?: string;
  authorAvatar?: string;
  userProfile?: UserProfile;
}

export interface Player {
  id: string; // guest uuid or auth user id
  displayName: string;
  avatarUrl?: string;
  isHost: boolean;
  isReady: boolean;
  isLobbyReady?: boolean;
  score: number;
  sessionToken: string;
  lastSeenAt: string;
}

export type AIVoiceGender = "male" | "female" | "random";

export type SongFilterType = "all" | "era" | "genre" | "artist" | "playlist" | "album";

export interface SongFilterConfig {
  type: SongFilterType;
  genreId?: string;
  genreName?: string;
  genreIds?: string[];
  genreNames?: string[];
  era?: string;
  eraIds?: string[];
  artist?: string;
  artists?: string[];
  album?: string;
  albums?: string[];
  yearStart?: number;
  yearEnd?: number;
  playlistId?: string;
}

export type HintType = "genre" | "year" | "album" | "artist";

export const HINT_COSTS: Record<HintType, number> = {
  genre: 15,
  year: 20,
  album: 20,
  artist: 35,
};

export interface RoomSettings {
  gameMode: GameMode;
  sliceType?: AudioSliceType;
  answerInputMode: AnswerInputMode;
  answerResolutionMode?: AnswerResolutionMode; // "race" = first correct answers reveals [default], "wait_all" = everyone gets to answer, reveal together
  maxWrongGuesses?: number; // 0 = unlimited, 1 = 1 time [default], 2 = 2 times, etc.
  lyricsType?: LyricsType;
  voiceGender?: AIVoiceGender;
  sliceDurationSec: number; // e.g. 1.0, 2.0, 5.0
  sliceRandomRegion?: "hook" | "entire_song"; // "hook" = chorus only, "entire_song" = randomize across full song
  buzzerPlayRegion?: "hook" | "entire_song"; // "hook" = start from chorus, "entire_song" = start from 0:00 intro
  maxPlayers?: number; // default 8, allowed 4 - 12
  roundTimeoutSec: number; // 0 for unlimited, or e.g. 15, 30
  totalRounds: number; // 0 for unlimited, or e.g. 5, 10, 20
  targetScore: number; // 0 for disabled, or e.g. 10
  genreId?: string; // all or specific genre
  genreIds?: string[]; // multiple selected genres
  eraIds?: string[]; // multiple selected eras
  playlistId?: string | null; // custom playlist
  songFilter?: SongFilterConfig;
  // Room listing & access control
  isSolo?: boolean;
  isPrivate?: boolean;
  password?: string;
  hostDisplayName?: string;
  hostAvatar?: string;
  soloStats?: { correct: number; wrong: number };
  // Progressive hints (0 = none, 1 = genre, 2 = year, 3 = artist)
  revealedHintLevel?: number;
  // Live player count in room
  playerCount?: number;
  players?: any[];
}

export interface RoomState {
  roomCode: string;
  hostPlayerId: string;
  status: "lobby" | "playing" | "question_active" | "buzzed" | "revealing" | "game_over";
  settings: RoomSettings;
  currentRound: number;
  currentSong?: Partial<Song>;
  currentSliceStart?: number;
  currentSliceDuration?: number;
  buzzedPlayerId?: string;
  buzzedAt?: string;
  players: Player[];
  playedSongIds: string[];
  roundStartTime?: string;
  sliceType?: AudioSliceType;
  sliceStep?: number;
}

export interface DailyAttempt {
  userId: string;
  date: string; // YYYY-MM-DD
  isCorrect: boolean;
  step: number; // 1..5
  score: number;
  guesses: string[];
  completedAt: string;
}

export interface DailyUserStats {
  currentStreak: number;
  maxStreak: number;
  totalPlayed: number;
  totalWon: number;
  winRate: number;
  totalScore: number;
}

export * from "./database";
