BEGIN;

-- Existing rows retain their access. Secrets live outside the exposed REST schema.
ALTER TABLE public.playlists ALTER COLUMN is_public SET DEFAULT false;
ALTER TABLE public.playlists ADD COLUMN share_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.playlists ADD CONSTRAINT playlist_single_visibility
  CHECK (NOT share_enabled OR is_public IS FALSE);

-- Restrictive policies also constrain permissive read policies from older installations.
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlist_songs ENABLE ROW LEVEL SECURITY;
CREATE POLICY playlist_visibility_guard ON public.playlists AS RESTRICTIVE
  FOR SELECT TO anon, authenticated USING (is_public OR user_id = auth.uid()::text);
CREATE POLICY playlist_membership_guard ON public.playlist_songs AS RESTRICTIVE
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.playlists p WHERE p.id = playlist_id
      AND (p.is_public OR p.user_id = auth.uid()::text))
  );

CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE private.playlist_links (
  playlist_id uuid PRIMARY KEY REFERENCES public.playlists(id) ON DELETE CASCADE,
  token text UNIQUE NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
CREATE TABLE private.room_playlist_access (
  room_code text PRIMARY KEY REFERENCES public.rooms(room_code) ON DELETE CASCADE,
  playlist_id uuid NOT NULL REFERENCES public.playlists(id) ON DELETE CASCADE,
  user_id uuid,
  link_hash bytea
);
REVOKE ALL ON private.playlist_links, private.room_playlist_access FROM PUBLIC, anon, authenticated;
ALTER TABLE private.playlist_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.room_playlist_access ENABLE ROW LEVEL SECURITY;

-- A visibility change and its link creation/revocation commit together.
CREATE FUNCTION private.sync_playlist_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.share_enabled THEN
    INSERT INTO private.playlist_links (playlist_id) VALUES (NEW.id)
    ON CONFLICT (playlist_id) DO NOTHING;
  ELSE
    DELETE FROM private.playlist_links WHERE playlist_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER playlist_link_visibility
AFTER INSERT OR UPDATE OF share_enabled ON public.playlists
FOR EACH ROW EXECUTE FUNCTION private.sync_playlist_link();

CREATE FUNCTION public.get_playlist_link(p_id uuid, p_rotate boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  result text;
BEGIN
  IF p_rotate THEN
    -- Lock the owner row first, in the same order as a visibility change.
    PERFORM 1 FROM public.playlists
    WHERE id = p_id AND user_id = auth.uid()::text AND share_enabled FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE private.playlist_links SET token = DEFAULT
      WHERE playlist_id = p_id RETURNING token INTO result;
  ELSE
    SELECT l.token INTO result FROM private.playlist_links l
    JOIN public.playlists p ON p.id = l.playlist_id
    WHERE p.id = p_id AND p.user_id = auth.uid()::text AND p.share_enabled;
  END IF;
  RETURN result;
END;
$$;

CREATE FUNCTION public.resolve_playlist_link(p_token text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id FROM private.playlist_links l
  JOIN public.playlists p ON p.id = l.playlist_id
  WHERE l.token = p_token AND p.share_enabled;
$$;

CREATE FUNCTION public.read_shared_playlist(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'playlist', jsonb_build_object(
      'id', p.id, 'title', p.title, 'description', p.description,
      'is_public', false, 'share_enabled', true, 'created_at', p.created_at
    ),
    'songs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'artist', s.artist)
                       ORDER BY ps.order_num)
      FROM public.playlist_songs ps JOIN public.songs s ON s.id = ps.song_id
      WHERE ps.playlist_id = p.id
    ), '[]'::jsonb)
  )
  FROM public.playlists p
  WHERE p.id = public.resolve_playlist_link(p_token);
$$;

-- A room remembers its proof, never the reusable link. Recheck against the
-- current token and visibility before drawing songs for subsequent rounds.
CREATE FUNCTION public.grant_room_playlist(p_room_code text, p_playlist_id uuid, p_user_id uuid, p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO private.room_playlist_access(room_code, playlist_id, user_id, link_hash)
  SELECT p_room_code, p.id, p_user_id, sha256(convert_to(l.token, 'UTF8'))
  FROM public.playlists p
  LEFT JOIN private.playlist_links l ON l.playlist_id = p.id AND l.token = p_token
  WHERE p.id = p_playlist_id AND (p.is_public OR p.user_id = p_user_id::text OR l.token IS NOT NULL)
  ON CONFLICT (room_code) DO UPDATE SET playlist_id = excluded.playlist_id,
    user_id = excluded.user_id, link_hash = excluded.link_hash;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.authorize_room_playlist(p_room_code text, p_playlist_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.playlists p
    LEFT JOIN private.room_playlist_access a ON a.playlist_id = p.id AND a.room_code = p_room_code
    LEFT JOIN private.playlist_links l ON l.playlist_id = p.id
    WHERE p.id = p_playlist_id AND (
      p.is_public OR p.user_id = a.user_id::text OR
      (p.share_enabled AND a.link_hash = sha256(convert_to(l.token, 'UTF8')))
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_playlist_link(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_playlist_link(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_playlist_link(text), public.read_shared_playlist(text) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.grant_room_playlist(text, uuid, uuid, text), public.authorize_room_playlist(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_room_playlist(text, uuid, uuid, text), public.authorize_room_playlist(text, uuid) TO service_role;
COMMIT;
