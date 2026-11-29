'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, api } from './api';
import type { User } from './types';

type Status = 'loading' | 'anonymous' | 'authenticated';

interface AuthValue {
  status: Status;
  user: User | null;
  /** Token de acceso de 15 min: solo en memoria (DA-002). */
  accessToken: string | null;
  login(email: string, password: string): Promise<User>;
  logout(): Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

interface TokenResponse {
  accessToken: string;
}

/** Sesión del navegador: se restaura con la cookie HttpOnly de refresco y nunca se guarda en el almacenamiento. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t = await api<TokenResponse>('/api/auth/refresh', {
          method: 'POST',
          credentials: 'same-origin',
        });
        const me = await api<User>('/api/auth/me', { token: t.accessToken });
        if (!cancelled) {
          setAccessToken(t.accessToken);
          setUser(me);
          setStatus('authenticated');
        }
      } catch {
        if (!cancelled) setStatus('anonymous');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<TokenResponse & { user: User }>('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      json: { email, password, deviceName: 'Navegador web' },
    });
    setAccessToken(r.accessToken);
    setUser(r.user);
    setStatus('authenticated');
    return r.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      if (accessToken)
        await api('/api/auth/logout', {
          method: 'POST',
          token: accessToken,
          credentials: 'same-origin',
        });
    } catch (err) {
      // 401: la sesión ya estaba cerrada. Cualquier otro error igual cierra la sesión local.
      if (!(err instanceof ApiError)) throw err;
    } finally {
      setAccessToken(null);
      setUser(null);
      setStatus('anonymous');
    }
  }, [accessToken]);

  const value = useMemo(
    () => ({ status, user, accessToken, login, logout }),
    [status, user, accessToken, login, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth debe usarse dentro de <AuthProvider>');
  return v;
}
