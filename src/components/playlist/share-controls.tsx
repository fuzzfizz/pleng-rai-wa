"use client";

import { useState } from "react";
import { Copy, RefreshCw, Unlink } from "lucide-react";
import { PlaylistService } from "@/lib/services/playlist-service";

export function ShareControls({ id, onDisable }: { id: string; onDisable: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");

  async function manageLink(action: "copy" | "rotate" | "disable") {
    if (action === "rotate" && !window.confirm("สร้างลิงก์ใหม่ไหม? ลิงก์เดิมจะใช้ไม่ได้ทันที")) return;
    if (action === "disable" && !window.confirm("ปิดแชร์และเปลี่ยนเพลย์ลิสต์เป็นส่วนตัวไหม?")) return;
    setBusy(true);
    setMessage("");
    setUrl("");
    try {
      if (action === "disable") {
        await PlaylistService.disableShareLink(id);
        onDisable(id);
        return;
      }
      const token = action === "rotate"
        ? await PlaylistService.rotateShareLink(id)
        : await PlaylistService.getShareToken(id);
      if (!token) {
        setMessage("ลิงก์นี้ปิดแล้ว กรุณาโหลดหน้าใหม่");
        return;
      }
      const link = new URL(`/share/${encodeURIComponent(token)}`, window.location.origin).href;
      try {
        await navigator.clipboard.writeText(link);
        setMessage(action === "rotate" ? "คัดลอกลิงก์ใหม่แล้ว ลิงก์เดิมใช้ไม่ได้แล้ว" : "คัดลอกลิงก์แล้ว");
      } catch {
        setUrl(link);
        setMessage("แตะช่องด้านล่างเพื่อเลือกลิงก์แล้วคัดลอก");
      }
    } catch {
      setMessage("จัดการลิงก์ไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={busy} className="rounded-2xl bg-amber-500/10 px-3 text-xs disabled:opacity-60">
      <div className="flex flex-wrap justify-between gap-x-2">
        <button type="button" onClick={() => manageLink("copy")} className="flex min-h-11 items-center gap-1 font-bold">
          <Copy size={14} /> คัดลอกลิงก์
        </button>
        <button type="button" onClick={() => manageLink("rotate")} className="flex min-h-11 items-center gap-1">
          <RefreshCw size={14} /> สร้างใหม่
        </button>
        <button type="button" onClick={() => manageLink("disable")} className="flex min-h-11 items-center gap-1 text-red-700 dark:text-red-400">
          <Unlink size={14} /> ปิดแชร์
        </button>
      </div>
      <p role="status" className="not-empty:pb-2">{busy ? "กำลังจัดการลิงก์…" : message}</p>
      {url && <input readOnly aria-label="ลิงก์เพลย์ลิสต์" value={url} onFocus={(event) => event.target.select()}
        className="mb-3 w-full rounded-lg bg-white p-2 dark:bg-stone-900" />}
    </fieldset>
  );
}
