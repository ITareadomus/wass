export const NOTE_RICH_COLORS = [
  { id: "rosso", label: "Rosso", value: "#dc2626" },
  { id: "arancio", label: "Arancio", value: "#ea580c" },
  { id: "giallo", label: "Giallo", value: "#ca8a04" },
  { id: "blu", label: "Blu", value: "#2563eb" },
  { id: "verde", label: "Verde", value: "#16a34a" },
  { id: "viola", label: "Viola", value: "#7c3aed" },
] as const;

export type NoteRichColorId = (typeof NOTE_RICH_COLORS)[number]["id"];
export type NoteRichMark = "bold" | "italic" | "underline" | NoteRichColorId;

const COLOR_IDS = NOTE_RICH_COLORS.map((color) => color.id).join("|");
const COLOR_VALUE = new Map(NOTE_RICH_COLORS.map((color) => [color.id, color.value]));
const COLOR_BY_HEX = new Map(NOTE_RICH_COLORS.map((color) => [color.value, color.value]));

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rgbToHex(value: string): string | null {
  const hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  const rgb = hex.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!rgb) return null;
  return `#${[rgb[1], rgb[2], rgb[3]].map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

function allowedColor(value: string | null): string | null {
  if (!value) return null;
  const hex = rgbToHex(value);
  if (!hex) return null;
  return COLOR_BY_HEX.get(hex) ?? null;
}

function styleValue(style: string, property: string): string | null {
  const match = style.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i"));
  return match ? match[1].trim() : null;
}

export function looksLikeNoteHtml(value: string): boolean {
  return /<\/?(?:b|strong|i|em|u|mark|span|font|br|p|div)\b/i.test(value);
}

function decodeNoteEntities(value: string): string {
  let current = value.replace(/\u00a0/g, " ");
  for (let i = 0; i < 4; i += 1) {
    const next = current
      .replace(/&nbsp;/gi, " ")
      .replace(/&#160;/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    if (next === current) break;
    current = next;
  }
  return current.replace(/\u00a0/g, " ");
}

function normalizeNoteSpaces(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/&nbsp;/gi, " ").replace(/&#160;/g, " ");
}

export function plainTextToNoteHtml(value: string): string {
  return escapeHtml(value.replace(/\r\n/g, "\n").replace(/\r/g, "\n")).replace(/\n/g, "<br>");
}

export function noteRichTextFromPaste(html: string, plain: string): string {
  const plainHtml = plainTextToNoteHtml(plain);
  if (!html.trim()) return plainHtml;
  let flat = sanitizeNoteHtml(normalizeNoteSpaces(html));
  flat = flat
    .replace(/<div>(?:\s|<br\s*\/?>)*<\/div>/gi, "<br>")
    .replace(/<\/div>\s*<div>/gi, "<br>")
    .replace(/<\/?div>/gi, "")
    .replace(/^(?:<br\s*\/?>)+/i, "")
    .replace(/(?:<br\s*\/?>)+$/i, "");
  return flat || plainHtml;
}

export function sanitizeNoteHtml(html: string): string {
  const withoutDanger = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const openTags: string[] = [];
  return withoutDanger.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (full, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    const closing = full.startsWith("</");
    if (tag === "br") return "<br>";
    if (closing) {
      if (!["b", "strong", "i", "em", "u", "p", "div", "mark", "span", "font"].includes(tag)) return "";
      const mapped = openTags.pop();
      return mapped ? `</${mapped}>` : "";
    }
    if (tag === "b" || tag === "strong") {
      openTags.push("strong");
      return "<strong>";
    }
    if (tag === "i" || tag === "em") {
      openTags.push("em");
      return "<em>";
    }
    if (tag === "u" || tag === "mark") {
      openTags.push("u");
      return "<u>";
    }
    if (tag === "p" || tag === "div") {
      openTags.push("div");
      return "<div>";
    }
    if (tag === "span" || tag === "font") {
      const style = rawAttrs.match(/style\s*=\s*("([^"]*)"|'([^']*)')/i);
      const colorAttr = rawAttrs.match(/color\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const styleText = style?.[2] ?? style?.[3] ?? "";
      const color = allowedColor(styleValue(styleText, "color") ?? colorAttr?.[2] ?? colorAttr?.[3] ?? colorAttr?.[4] ?? null);
      const decoration = (styleValue(styleText, "text-decoration") ?? styleValue(styleText, "text-decoration-line") ?? "").toLowerCase();
      const fontStyle = (styleValue(styleText, "font-style") ?? "").toLowerCase();
      const fontWeight = (styleValue(styleText, "font-weight") ?? "").toLowerCase();
      if (decoration.includes("underline")) {
        openTags.push("u");
        return "<u>";
      }
      if (fontStyle === "italic") {
        openTags.push("em");
        return "<em>";
      }
      if (fontWeight === "bold" || fontWeight === "700") {
        openTags.push("strong");
        return "<strong>";
      }
      openTags.push("span");
      return color ? `<span style="color:${color}">` : "<span>";
    }
    return "";
  }).replace(/\u00a0/g, " ").replace(/&nbsp;/gi, " ").replace(/&#160;/g, " ");
}

function markersToHtml(value: string): string {
  let html = escapeHtml(value);
  html = html.replace(
    new RegExp(`\\[\\[(${COLOR_IDS})\\]\\]([\\s\\S]*?)\\[\\[\\/\\1\\]\\]`, "g"),
    (_match, color: string, inner: string) =>
      `<span style="color:${COLOR_VALUE.get(color as NoteRichColorId) ?? "inherit"}">${inner}</span>`,
  );
  html = html.replace(/==([^=]+)==/g, "<u>$1</u>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return html.replace(/\n/g, "<br>");
}

export function noteRichTextHtml(value: string): string {
  if (!value) return "";
  const spaced = normalizeNoteSpaces(value);
  if (looksLikeNoteHtml(spaced)) return sanitizeNoteHtml(spaced);
  return markersToHtml(decodeNoteEntities(spaced));
}

export function stripNoteRichText(value: string): string {
  const spaced = normalizeNoteSpaces(value);
  const plain = looksLikeNoteHtml(spaced)
    ? sanitizeNoteHtml(spaced).replace(/<br\s*\/?>/gi, "\n").replace(/<\/div>/gi, "\n").replace(/<[^>]+>/g, "")
    : decodeNoteEntities(spaced)
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/==([^=]+)==/g, "$1")
        .replace(new RegExp(`\\[\\[(${COLOR_IDS})\\]\\]([\\s\\S]*?)\\[\\[\\/\\1\\]\\]`, "g"), "$2");
  return decodeNoteEntities(plain)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function noteRichTextIsEmpty(value: string): boolean {
  return stripNoteRichText(value) === "";
}
