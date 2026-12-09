import { useCallback, useEffect, useMemo, useState } from "react";
import { getCurrentUser } from "../api/auth.api";
import { AuthContext } from "./authContext";

const TOKEN_STORAGE_KEY = "token";
const REPOSITORY_STORAGE_KEY = "selectedRepositoryId";

function readStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(readStoredToken);
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(() => Boolean(readStoredToken()));

  const clearAuthSession = useCallback(() => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(REPOSITORY_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
    setToken("");
    setUser(null);
    setCheckingAuth(false);
  }, []);

  const setAuthSession = useCallback(({ token: nextToken, user: nextUser = null }) => {
    if (!nextToken) {
      clearAuthSession();
      return;
    }
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
    setToken(nextToken);
    if (nextUser) {
      setUser(nextUser);
    }
    setCheckingAuth(false);
  }, [clearAuthSession]);

  const refreshUser = useCallback(async () => {
    const activeToken = readStoredToken();
    if (!activeToken) {
      clearAuthSession();
      return null;
    }

    try {
      const response = await getCurrentUser();
      const nextUser = response?.user || null;
      setUser(nextUser);
      setCheckingAuth(false);
      return nextUser;
    } catch (error) {
      if (error.response?.status === 401 || error.response?.status === 404) {
        clearAuthSession();
        return null;
      }
      setCheckingAuth(false);
      throw error;
    }
  }, [clearAuthSession]);

  useEffect(() => {
    if (!token) {
      return undefined;
    }

    let cancelled = false;

    getCurrentUser()
      .then((response) => {
        if (cancelled) return;
        setUser(response?.user || null);
        setCheckingAuth(false);
      })
      .catch((error) => {
        if (cancelled) return;
        if (error.response?.status === 401 || error.response?.status === 404) {
          clearAuthSession();
          return;
        }
        setCheckingAuth(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, clearAuthSession]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key !== null && event.key !== TOKEN_STORAGE_KEY) {
        return;
      }

      const nextToken = readStoredToken();
      setToken(nextToken);
      if (!nextToken) {
        setUser(null);
        setCheckingAuth(false);
      } else {
        setCheckingAuth(true);
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const value = useMemo(
    () => ({
      token,
      user,
      setUser,
      isAuthenticated: Boolean(token),
      checkingAuth,
      setAuthSession,
      clearAuthSession,
      refreshUser,
    }),
    [token, user, checkingAuth, setAuthSession, clearAuthSession, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
