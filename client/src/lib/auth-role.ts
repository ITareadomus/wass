/** Ruoli account applicativi (localStorage `user.role`). */
export type AppUserRole = "admin" | "user" | "viewer" | "logistica";

export const LOGISTICS_HOME_PATH = "/generate-logistics-assignments";

export interface StoredUser {
  username?: string;
  role?: string;
  betaTester?: boolean;
}

export function getStoredUser(): StoredUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("user");
    if (!raw) return null;
    return JSON.parse(raw) as StoredUser;
  } catch {
    return null;
  }
}

export function isBetaTesterAccess(user?: StoredUser | null): boolean {
  const current = user === undefined ? getStoredUser() : user;
  if (!current) return false;
  return current.betaTester === true;
}

export async function refreshStoredSession(): Promise<StoredUser | null> {
  const current = getStoredUser();
  if (!current?.username) return current;
  try {
    const response = await fetch("/api/session", {
      headers: { "x-wass-username": current.username },
    });
    if (!response.ok) return current;
    const data = await response.json();
    const next: StoredUser = {
      ...current,
      role: typeof data?.role === "string" ? data.role : current.role,
      betaTester: data?.betaTester === true,
    };
    localStorage.setItem("user", JSON.stringify(next));
    return next;
  } catch {
    return current;
  }
}

export function getStoredUserRole(): string | null {
  return getStoredUser()?.role ?? null;
}

export function isLogisticaRole(role?: string | null): boolean {
  return String(role ?? "").toLowerCase() === "logistica";
}

export function isViewerRole(role?: string | null): boolean {
  return String(role ?? "").toLowerCase() === "viewer";
}

/** Pagine housekeeping: l'account logistica qui è in sola lettura. */
export function isHousekeepingSurface(pathname: string, search = ""): boolean {
  const path = pathWithoutQuery(pathname);
  if (path === "/generate-assignments" || path.startsWith("/generate-assignments/")) return true;
  if (path === "/unconfirmed-tasks" || path.startsWith("/unconfirmed-tasks/")) return true;
  if (path === "/convocazioni") {
    const embedded = pathname.includes("?") ? pathname.slice(pathname.indexOf("?") + 1).split("#")[0] : "";
    const extra = search.startsWith("?") ? search.slice(1) : search;
    const params = new URLSearchParams(embedded || extra);
    return params.get("kind") !== "drivers";
  }
  return false;
}

/**
 * Sola lettura come un visualizzatore.
 * Il ruolo viewer lo è ovunque; logistica solo sulle pagine housekeeping.
 */
export function isReadOnlySession(role?: string | null, pathname?: string, search?: string): boolean {
  if (isViewerRole(role)) return true;
  if (!isLogisticaRole(role)) return false;
  const path = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  return isHousekeepingSurface(path, query);
}

function pathWithoutQuery(pathname: string): string {
  const query = pathname.search(/[?#]/);
  return query >= 0 ? pathname.slice(0, query) : pathname;
}

/** True se l'utente logistica può restare su path+search correnti. */
export function isLogisticaPathAllowed(pathname: string, search = ""): boolean {
  const path = pathWithoutQuery(pathname);
  if (
    path === LOGISTICS_HOME_PATH ||
    path.startsWith(`${LOGISTICS_HOME_PATH}/`)
  ) {
    return true;
  }

  if (
    path === "/keys" ||
    path === "/registro-chiavi" ||
    path === "/chiavi-smarrite" ||
    path === "/chiavi-non-restituite"
  ) {
    return true;
  }

  if (
    path === "/generate-assignments" ||
    path.startsWith("/generate-assignments/") ||
    path === "/tutorial" ||
    path === "/unconfirmed-tasks" ||
    path.startsWith("/unconfirmed-tasks/") ||
    path === "/convocazioni" ||
    path === "/anagrafica-dipendenti"
  ) {
    return true;
  }

  return false;
}

export function homePathForRole(role?: string | null): string {
  return isLogisticaRole(role) ? LOGISTICS_HOME_PATH : "/generate-assignments";
}
