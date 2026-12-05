import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser, LoginResponse } from '@painradar/shared';
import { apiFetch, getCsrfTokenFromCookie, setAccessToken, setOnAuthExpired } from '../api/client';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (
    email: string,
    password: string,
    totpCode?: string,
    rememberMe?: boolean,
  ) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    setOnAuthExpired(() => {
      setAccessToken(null);
      setUser(null);
    });
    return () => setOnAuthExpired(null);
  }, []);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        if (!getCsrfTokenFromCookie()) {
          if (active) setIsLoading(false);
          return;
        }
        const refreshed = await apiFetch<LoginResponse>('/auth/refresh', { method: 'POST' });
        if (!active) return;
        setAccessToken(refreshed.accessToken);
        setUser(refreshed.user);
      } catch {
        if (!active) return;
        setAccessToken(null);
        setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string, totpCode?: string, rememberMe = false) => {
      const res = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          rememberMe,
          ...(totpCode ? { totpCode } : {}),
        }),
      });
      setAccessToken(res.accessToken);
      setUser(res.user);
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch<{ ok: boolean }>('/auth/logout', { method: 'POST' });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const logoutAll = useCallback(async () => {
    try {
      await apiFetch<{ ok: boolean }>('/auth/logout-all', { method: 'POST' });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout, logoutAll }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
