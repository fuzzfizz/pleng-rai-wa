export const CREATE_MAX_PLAYERS_OPTIONS: { value: number; label: string }[] = [
  { value: 4, label: "4 คน" },
  { value: 8, label: "8 คน (แนะนำ)" },
  { value: 12, label: "12 คน" },
];

/**
 * Resolves room code input placeholder based on mobile breakpoint.
 */
export function getRoomCodePlaceholder(isMobile: boolean): string {
  return isMobile ? "รหัสห้อง 6 หลัก" : "กรอกรหัสห้อง (เช่น ABC123)";
}
