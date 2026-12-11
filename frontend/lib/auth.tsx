"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  clearAdminSessionStorage,
  hasAdminAccess,
  toPersistedAdminUser,
  type PersistedAdminUser,
  ADMIN_USER_KEY,
} from "./adminSession";
import { api, ApiError, getStoredToken, setStoredToken, wakeApiIfNeeded } from "./api";
import type { AdminUser, AuthSession } from "./types";

type LoginResult = {
  session: AuthSession | null;
  user: AdminUser;
  accessBlocked?: boolean;
  blockReason?: string;
  message?: string;
};

type AuthContextValue = {
  token: string | null;
  user: AdminUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  refreshMe: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): PersistedAdminUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ADMIN_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedAdminUser;
    if (!parsed?.id) return null;
    return toPersistedAdminUser(parsed as AdminUser);
  } catch {
    return null;
  }
}

function persistUser(user: AdminUser | null) {
  if (typeof window === "undefined") return;
  if (user) {
    localStorage.setItem(
      ADMIN_USER_KEY,
      JSON.stringify(toPersistedAdminUser(user)),
    );
  } else {
    localStorage.removeItem(ADMIN_USER_KEY);
  }
}

function permissionFingerprint(user: AdminUser | PersistedAdminUser | null) {
  if (!user) return "";
  const roles = (user.roles || [])
    .map((r) => (typeof r === "string" ? r : r.code))
    .sort()
    .join(",");
  const perms = [...(user.permissions || [])].sort().join(",");
  return `${user.id}|${roles}|${perms}`;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    queryClient.clear();
    setStoredToken(null);
    clearAdminSessionStorage();
    persistUser(null);
    setToken(null);
    setUser(null);
  }, [queryClient]);

  const applyMe = useCallback(
    (me: AdminUser, previous: AdminUser | PersistedAdminUser | null) => {
      if (!hasAdminAccess(me)) {
        clearSession();
        return false;
      }
      const prev = permissionFingerprint(previous);
      const next = permissionFingerprint(me);
      if (prev && prev !== next) {
        queryClient.clear();
      }
      setUser(me);
      persistUser(me);
      return true;
    },
    [clearSession, queryClient],
  );

  useEffect(() => {
    const stored = getStoredToken();
    const storedUser = readStoredUser();
    setToken(stored);
    setUser(storedUser as AdminUser | null);
    setLoading(false);

    if (!stored) return;

    let cancelled = false;

    const revalidate = () => {
      api
        .get<AdminUser>("/auth/me")
        .then((me) => {
          if (cancelled) return;
          applyMe(me, storedUser);
        })
        .catch(() => {
          if (cancelled) return;
          clearSession();
        });
    };

    revalidate();

    const onFocus = () => {
      if (document.visibilityState === "visible") revalidate();
    };
    const interval = window.setInterval(revalidate, 5 * 60 * 1000);
    window.addEventListener("visibilitychange", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("visibilitychange", onFocus);
    };
  }, [applyMe, clearSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      // Render free tier can take >30s to wake; prime /health first, then login with a long timeout.
      await wakeApiIfNeeded(90000);
      const data = await api.post<LoginResult>(
        "/auth/login",
        { email, password },
        { auth: false, timeoutMs: 90000 },
      );

      if (data.accessBlocked || !data.session?.access_token) {
        throw new ApiError(
          data.message || "Access blocked",
          data.blockReason || "ACCESS_BLOCKED",
          403,
        );
      }

      if (!hasAdminAccess(data.user)) {
        throw new ApiError(
          "This portal is restricted to Keepers administrators",
          "FORBIDDEN",
          403,
        );
      }

      // Never carry over previous account's cached admin data
      queryClient.clear();
      setStoredToken(data.session.access_token);
      persistUser(data.user);
      setToken(data.session.access_token);
      setUser(data.user);
    },
    [queryClient],
  );

  const logout = useCallback(() => {
    const current = getStoredToken();
    if (current) {
      void api
        .post("/auth/logout", undefined, { auth: true })
        .catch(() => undefined);
    }
    clearSession();
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    const me = await api.get<AdminUser>("/auth/me");
    applyMe(me, user);
  }, [user, applyMe]);

  const value = useMemo(
    () => ({ token, user, loading, login, logout, refreshMe }),
    [token, user, loading, login, logout, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export { hasAdminAccess };
