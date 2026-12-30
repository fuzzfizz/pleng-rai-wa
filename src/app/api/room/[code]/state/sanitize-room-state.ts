/**
 * Strips secret song metadata (title, artist, lyrics, aliases)
 * from room object when game is active and answer is not yet revealed.
 */
export function sanitizeRoomState(room: any): any {
  if (!room) return room;
  const sanitized = JSON.parse(JSON.stringify(room));

  if (sanitized.settings && typeof sanitized.settings === "object") {
    sanitized.settings.isLocked = Boolean(
      sanitized.settings.password && String(sanitized.settings.password).trim().length > 0
    );
    delete sanitized.settings.password;
    // Only the separately sanitized roundState belongs in the public snapshot.
    delete sanitized.settings.round_state;
  }

  if (sanitized.status !== "revealing" && sanitized.status !== "game_over") {
    sanitized.current_song_id = null;
    const stripSongSecrets = (song: any) => {
      if (!song || typeof song !== "object") return song;
      delete song.title;
      delete song.artist;
      delete song.aliases;
      delete song.lyrics_intro;
      delete song.lyrics_chorus;
      delete song.lyrics_full;
      delete song.lyricsIntro;
      delete song.lyricsChorus;
      delete song.lyricsFull;
      delete song.metadata;
      return song;
    };

    if (sanitized.songs) {
      if (Array.isArray(sanitized.songs)) {
        sanitized.songs = sanitized.songs.map(stripSongSecrets);
      } else {
        sanitized.songs = stripSongSecrets(sanitized.songs);
      }
    }

    if (sanitized.song) {
      sanitized.song = stripSongSecrets(sanitized.song);
    }

    if (sanitized.currentSong) {
      sanitized.currentSong = stripSongSecrets(sanitized.currentSong);
    }

    if (sanitized.current_song) {
      sanitized.current_song = stripSongSecrets(sanitized.current_song);
    }
  }

  return sanitized;
}
