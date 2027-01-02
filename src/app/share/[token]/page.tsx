import { connection } from "next/server";
import { Link2, Users } from "lucide-react";
import { NavHeader } from "@/components/common/nav-header";
import { isPlaylistPlayable } from "@/components/playlist/playlist-utils";
import { PlaylistService } from "@/lib/services/playlist-service";

export const metadata = {
  title: "เพลย์ลิสต์ที่เพื่อนแชร์",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharedPlaylistPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const shared = await PlaylistService.getSharedPlaylist(token);
  if (!shared) {
    return (
      <main className="mx-auto max-w-md px-5 py-24 text-center">
        <h1 className="text-xl font-bold">ลิงก์นี้ใช้ไม่ได้แล้ว</h1>
        <p className="mt-2">ขอลิงก์ใหม่จากเจ้าของเพลย์ลิสต์ได้เลย</p>
      </main>
    );
  }

  const { playlist, songs } = shared;
  const createUrl = `/?create=true&playlistId=${encodeURIComponent(playlist.id)}#shareToken=${encodeURIComponent(token)}`;
  return (
    <div className="min-h-dvh bg-radial-glow text-stone-900 dark:text-stone-100">
      <NavHeader />
      <main className="mx-auto max-w-xl px-4 py-8">
        <div className="rounded-3xl border border-stone-200 bg-white p-6 dark:border-stone-800 dark:bg-stone-900">
          <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
            <Link2 size={16} /> เพลย์ลิสต์ที่เพื่อนแชร์ · {songs.length} เพลง
          </p>
          <h1 className="mt-3 text-2xl font-bold wrap-anywhere">{playlist.title}</h1>
          {playlist.description && <p className="mt-2 text-sm wrap-anywhere">{playlist.description}</p>}
          {isPlaylistPlayable(songs.length) ? (
            <a href={createUrl} rel="noreferrer" className="my-5 flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-amber-500 font-bold text-stone-950 hover:bg-amber-400">
              <Users size={18} /> สร้างห้องด้วยเพลย์ลิสต์นี้
            </a>
          ) : <p className="my-5">ต้องมีอย่างน้อย 5 เพลงจึงจะสร้างห้องได้</p>}
          <ol className="list-inside list-decimal divide-y divide-stone-200 marker:text-stone-500 dark:divide-stone-800">
            {songs.map((song) => (
              <li key={song.id} className="py-3 wrap-anywhere">
                <strong>{song.title}</strong>
                <span className="block pl-5 text-sm text-stone-600 dark:text-stone-400">{song.artist}</span>
              </li>
            ))}
          </ol>
        </div>
      </main>
    </div>
  );
}
