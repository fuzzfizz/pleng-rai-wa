import { useRef } from "react";

export function useSearchPopup() {
  const sourceWindow = useRef<Window | null>(null);

  return function openSource(url: string) {
    let popup = sourceWindow.current;
    if (!popup || popup.closed) {
      const width = Math.min(800, Math.round(window.screen.availWidth * 0.45));
      const height = Math.min(760, window.screen.availHeight);
      const left = window.screenX + window.outerWidth - width;
      popup = window.open("about:blank", "_blank", `popup=yes,toolbar=no,menubar=no,resizable=yes,scrollbars=yes,width=${width},height=${height},left=${left},top=${window.screenY}`);
      if (!popup) {
        window.alert("กรุณาอนุญาตป๊อปอัปสำหรับหน้าแอดมิน แล้วลองอีกครั้ง");
        return;
      }
      popup.opener = null;
      sourceWindow.current = popup;
    }
    popup.location.href = url;
    popup.focus();
  };
}
