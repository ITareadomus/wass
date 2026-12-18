export async function copyTextToClipboard(value: string): Promise<boolean> {
  const text = value.trim();
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

let copyNoticeTimer: number | null = null;

export function showCopiedNotice() {
  const existing = document.getElementById("wass-copy-notice");
  existing?.remove();
  if (copyNoticeTimer != null) window.clearTimeout(copyNoticeTimer);

  const notice = document.createElement("div");
  notice.id = "wass-copy-notice";
  notice.textContent = "Copiato";
  notice.setAttribute("role", "status");
  notice.style.cssText = [
    "pointer-events:none",
    "position:fixed",
    "bottom:24px",
    "left:50%",
    "z-index:200",
    "transform:translateX(-50%)",
    "border:1px solid #86efac",
    "border-radius:9999px",
    "background:#dcfce7",
    "color:#166534",
    "padding:4px 12px",
    "font-size:12px",
    "font-weight:500",
    "box-shadow:0 4px 12px rgb(0 0 0 / 0.12)",
  ].join(";");
  document.body.appendChild(notice);
  copyNoticeTimer = window.setTimeout(() => {
    notice.remove();
    copyNoticeTimer = null;
  }, 1000);
}

export function isCopyableTaskValue(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  const normalized = text.toLocaleUpperCase("it");
  return normalized !== "NON MIGRATO";
}
