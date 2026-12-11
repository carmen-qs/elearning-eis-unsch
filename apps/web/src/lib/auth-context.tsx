'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, api, apiRaw, type ApiInit } from './api';
import type { User } from './types';

type Status = 'loading' | 'anonymous' | 'authenticated';

interface AuthValue {
  status: Status;
  user: User | null;
  /** Token de acceso de 15 min: solo en memoria (DA-002). */
  accessToken: string | null;
  /** Aviso para la página de ingreso (p. ej. la sesión se cerró por el límite de dispositivos). */
  notice: string | null;
  dismissNotice(): void;
  clearEvicted(): void;
  /** Sesiones que se cerraron en el último inicio de sesión (límite de 2 dispositivos). */
  evictedOnLogin: Array<{ id: string; device: string; createdAt: string }>;
  login(email: string, password: string): Promise<User>;
  /** Spec 017: adopta la sesión que abrió otra operación (aceptar una invitación). */
  adoptSession(session: { accessToken: string; user: User }): void;
  logout(): Promise<void>;
  /** Llamada autenticada: renueva el token una vez si caduca (DA-008) y maneja `SESSION_EVICTED`. */
  authedApi<T>(path: string, init?: ApiInit): Promise<T>;
  authedRaw(path: string, init?: ApiInit): Promise<Response>;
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
  const [notice, setNotice] = useState<string | null>(null);
  const [evictedOnLogin, setEvicted] = useState<AuthValue['evictedOnLogin']>([]);
  // El token vigente se lee desde una referencia para que `authedApi` no cambie de identidad en cada renovación.
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = accessToken;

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
      } catch (err) {
        if (cancelled) return;
        // Una sesión cerrada por el límite de dispositivos se explica al volver (RF-03).
        if (err instanceof ApiError && err.code === 'SESSION_EVICTED') {
          setNotice(
            'Tu sesión se cerró porque iniciaste sesión en otro dispositivo (el límite es de 2 dispositivos). Vuelve a ingresar.',
          );
        }
        setStatus('anonymous');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<
      TokenResponse & { user: User; evictedSessions?: AuthValue['evictedOnLogin'] }
    >('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      json: { email, password, deviceName: 'Navegador web' },
    });
    setNotice(null);
    setEvicted(r.evictedSessions ?? []);
    setAccessToken(r.accessToken);
    setUser(r.user);
    setStatus('authenticated');
    return r.user;
  }, []);

  const adoptSession = useCallback((r: { accessToken: string; user: User }) => {
    setNotice(null);
    setAccessToken(r.accessToken);
    tokenRef.current = r.accessToken;
    setUser(r.user);
    setStatus('authenticated');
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

  const closeLocal = useCallback((message: string | null) => {
    setAccessToken(null);
    tokenRef.current = null;
    setUser(null);
    setStatus('anonymous');
    if (message) setNotice(message);
  }, []);

  /** Renueva el token con la cookie; `null` si la sesión ya no es válida. */
  const renew = useCallback(async (): Promise<string | null> => {
    try {
      const t = await api<TokenResponse>('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      });
      setAccessToken(t.accessToken);
      tokenRef.current = t.accessToken;
      return t.accessToken;
    } catch {
      return null;
    }
  }, []);

  const run = useCallback(
    async <R,>(call: (token: string | undefined) => Promise<R>): Promise<R> => {
      try {
        return await call(tokenRef.current ?? undefined);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        if (err.code === 'SESSION_EVICTED') {
          closeLocal(
            'Tu sesión se cerró porque iniciaste sesión en otro dispositivo (el límite es de 2 dispositivos). Vuelve a ingresar.',
          );
          throw err;
        }
        const fresh = await renew();
        if (!fresh) {
          closeLocal('Tu sesión venció. Vuelve a ingresar.');
          throw err;
        }
        return call(fresh);
      }
    },
    [closeLocal, renew],
  );
  const authedApi = useCallback(
    <T,>(path: string, init: ApiInit = {}) => run((token) => api<T>(path, { ...init, token })),
    [run],
  );
  const authedRaw = useCallback(
    (path: string, init: ApiInit = {}) => run((token) => apiRaw(path, { ...init, token })),
    [run],
  );
  const dismissNotice = useCallback(() => setNotice(null), []);
  const clearEvicted = useCallback(() => setEvicted([]), []);

  const value = useMemo(
    () => ({
      status,
      user,
      accessToken,
      notice,
      dismissNotice,
      clearEvicted,
      evictedOnLogin,
      login,
      adoptSession,
      logout,
      authedApi,
      authedRaw,
    }),
    [
      status,
      user,
      accessToken,
      notice,
      dismissNotice,
      clearEvicted,
      evictedOnLogin,
      login,
      adoptSession,
      logout,
      authedApi,
      authedRaw,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth debe usarse dentro de <AuthProvider>');
  return v;
}
