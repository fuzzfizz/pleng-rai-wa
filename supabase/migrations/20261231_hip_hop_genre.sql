INSERT INTO public.genres (id, name_th, name_en, slug, icon)
VALUES ('78775e15-0684-4561-a024-63f8c9791b7f', 'ฮิปฮอป / แร็ป', 'Hip-Hop / Rap', 'hip-hop', '🎙️')
ON CONFLICT (slug) DO NOTHING;

-- Retag only the reviewed recordings that are still in T-Pop.
UPDATE public.songs
SET genre_id = (SELECT id FROM public.genres WHERE slug = 'hip-hop')
WHERE genre_id = (SELECT id FROM public.genres WHERE slug = 't-pop')
  AND id IN (
    'd575f814-e9fa-4eee-96d2-5fb5fce4c048', -- แบบนี้เอง
    '10baf575-0511-43a9-a2b7-555ff361621e', -- ชายหน้ามึน
    '495f53ab-9767-4059-ba64-6e1e771dd82c'  -- จำเลยรัก
  );
