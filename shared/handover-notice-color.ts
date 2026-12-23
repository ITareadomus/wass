export const HANDOVER_NOTICE_COLORS = ["giallo", "rosso", "arancio", "blu", "verde", "viola"] as const;

export type HandoverNoticeColor = (typeof HANDOVER_NOTICE_COLORS)[number];

export function parseHandoverNoticeColor(value: unknown): HandoverNoticeColor {
  const color = String(value ?? "").trim().toLocaleLowerCase("it");
  return (HANDOVER_NOTICE_COLORS as readonly string[]).includes(color) ? (color as HandoverNoticeColor) : "giallo";
}
