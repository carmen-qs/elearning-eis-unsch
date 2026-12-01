'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { splitCitations } from '@/lib/citations';
import { readSse } from '@/lib/sse';
import { Alert, Button } from './ui';

interface Message {
  id: number;
  question: string;
  answer: string;
  status: 'streaming' | 'done' | 'error';
  citations: Array<{ startSeconds: number; label: string }>;
  error?: string;
}

const MAX = 500;
const useIsDesktop = () => {
  // `null` hasta medir la pantalla: el panel no se abre por defecto hasta saber si es escritorio (no tapa el video en móvil).
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return desktop;
};

/** Texto de una respuesta con las citas [mm:ss] convertidas en botones que mueven el video. */
function Answer({
  text,
  onSeek,
  allowed,
}: {
  text: string;
  onSeek: (s: number) => void;
  allowed?: number[];
}) {
  return (
    <p className="whitespace-pre-line">
      {splitCitations(text, allowed).map((seg, i) =>
        seg.type === 'text' ? (
          <span key={i}>{seg.value}</span>
        ) : (
          <button
            key={i}
            type="button"
            onClick={() => onSeek(seg.seconds)}
            aria-label={`Ir al minuto ${seg.label} del video`}
            className="mx-0.5 rounded border border-[var(--brand)] bg-[var(--brand-soft)] px-1.5 font-mono text-sm font-semibold text-[var(--brand)] hover:bg-blue-200"
          >
            {seg.label}
          </button>
        ),
      )}
    </p>
  );
}

export function AssistantPanel({
  lessonId,
  onSeek,
}: {
  lessonId: string | null;
  onSeek: (seconds: number) => void;
}) {
  const { authedRaw } = useAuth();
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelId = useId();
  const nextId = useRef(1);
  const abort = useRef<AbortController | null>(null);

  const isSheet = desktop === false && open;
  useEffect(() => {
    if (desktop === true) setOpen(true);
    if (desktop === false) setOpen(false);
  }, [desktop]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  // Cambiar de clase empieza una conversación nueva (el asistente responde sobre la clase abierta).
  useEffect(() => {
    abort.current?.abort();
    setMessages([]);
    setFormError('');
    setBusy(false);
  }, [lessonId]);
  useEffect(() => () => abort.current?.abort(), []);

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && isSheet) {
      e.stopPropagation();
      close();
    }
  }

  async function ask(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || !lessonId || busy) return;
    if (q.length > MAX) return setFormError(`La pregunta admite hasta ${MAX} caracteres.`);
    setFormError('');
    setBusy(true);
    const id = nextId.current++;
    setMessages((m) => [...m, { id, question: q, answer: '', status: 'streaming', citations: [] }]);
    setQuestion('');
    const update = (patch: Partial<Message> | ((m: Message) => Partial<Message>)) =>
      setMessages((all) =>
        all.map((m) =>
          m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m,
        ),
      );
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await authedRaw(`/api/ai-assistant/ai/lessons/${lessonId}/chat`, {
        method: 'POST',
        json: { question: q },
        signal: controller.signal,
      });
      if (!res.body) throw new ApiError('No pudimos leer la respuesta.', 0, 'NO_BODY');
      for await (const ev of readSse(res.body)) {
        const data = ev.data as {
          text?: string;
          citations?: Message['citations'];
          message?: string;
        };
        if (ev.event === 'token' && data.text) update((m) => ({ answer: m.answer + data.text }));
        else if (ev.event === 'done') update({ status: 'done', citations: data.citations ?? [] });
        else if (ev.event === 'error')
          update({
            status: 'error',
            error: data.message ?? 'El asistente no está disponible por ahora.',
          });
      }
      update((m) => (m.status === 'streaming' ? { status: 'done' } : {}));
    } catch (err) {
      if (controller.signal.aborted) return;
      const message =
        err instanceof ApiError
          ? err.code === 'RATE_LIMITED' ||
            err.status === 403 ||
            err.status === 409 ||
            err.status === 400
            ? err.message
            : 'El asistente no está disponible por ahora. Puedes seguir viendo la clase con normalidad.'
          : 'El asistente no está disponible por ahora. Puedes seguir viendo la clase con normalidad.';
      update({ status: 'error', error: message });
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] p-3">
      <h2 className="text-lg font-bold">Asistente de la clase</h2>
      <button
        type="button"
        onClick={close}
        className="min-h-11 min-w-11 rounded border border-[var(--line)] px-3 font-semibold"
        aria-label="Cerrar el asistente"
      >
        Cerrar
      </button>
    </div>
  );

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? close() : setOpen(true))}
        className="min-h-11 rounded-md border border-[var(--brand)] bg-white px-4 font-semibold text-[var(--brand)] hover:bg-[var(--brand-soft)]"
      >
        {open ? 'Ocultar el asistente' : 'Preguntar al asistente'}
      </button>
      <section
        id={panelId}
        hidden={!open}
        role={isSheet ? 'dialog' : 'region'}
        aria-modal={isSheet ? true : undefined}
        aria-label="Asistente de la clase"
        onKeyDown={onKeyDown}
        className={
          isSheet
            ? 'fixed inset-x-0 bottom-0 z-40 flex max-h-[75vh] flex-col rounded-t-xl border border-[var(--line)] bg-white shadow-2xl'
            : 'mt-4 flex max-h-[32rem] flex-col rounded-lg border border-[var(--line)] bg-white lg:mt-0 lg:max-h-[calc(100vh-8rem)]'
        }
      >
        {isSheet ? (
          header
        ) : (
          <h2 className="border-b border-[var(--line)] p-3 text-lg font-bold">
            Asistente de la clase
          </h2>
        )}
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversación con el asistente"
          className="flex-1 space-y-4 overflow-y-auto p-3"
        >
          {messages.length === 0 ? (
            <p className="text-[var(--muted)]">
              Pregunta sobre lo que se explica en esta clase. Respondo solo con lo que se dice en
              ella y te indico el minuto.
            </p>
          ) : null}
          {messages.map((m) => (
            <div key={m.id} className="space-y-2">
              <p className="rounded-lg bg-slate-100 p-2 font-medium">
                <span className="sr-only">Tú: </span>
                {m.question}
              </p>
              <div className="rounded-lg border border-[var(--line)] p-2">
                <span className="sr-only">Asistente: </span>
                {m.answer ? (
                  <Answer
                    text={m.answer}
                    onSeek={onSeek}
                    {...(m.status === 'done'
                      ? { allowed: m.citations.map((c) => c.startSeconds) }
                      : {})}
                  />
                ) : m.status === 'streaming' ? (
                  <p className="text-[var(--muted)]">Escribiendo…</p>
                ) : null}
                {m.status === 'done' && m.citations.length > 0 ? (
                  <p className="mt-2 text-sm">
                    Fuentes:{' '}
                    {m.citations.map((c) => (
                      <button
                        key={c.startSeconds}
                        type="button"
                        onClick={() => onSeek(c.startSeconds)}
                        aria-label={`Ir al minuto ${c.label} del video`}
                        className="mx-0.5 rounded border border-[var(--line)] px-1.5 font-mono font-semibold hover:bg-slate-100"
                      >
                        {c.label}
                      </button>
                    ))}
                  </p>
                ) : null}
              </div>
              {m.status === 'error' ? <Alert kind="error">{m.error}</Alert> : null}
            </div>
          ))}
        </div>
        <form
          onSubmit={ask}
          className="space-y-2 border-t border-[var(--line)] p-3"
          aria-label="Hacer una pregunta"
        >
          <label htmlFor={`${panelId}-q`} className="block font-semibold">
            Tu pregunta
          </label>
          <textarea
            ref={inputRef}
            id={`${panelId}-q`}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={MAX}
            rows={3}
            disabled={!lessonId}
            aria-describedby={`${panelId}-count`}
            className="block w-full rounded-md border border-slate-500 p-2 text-base"
          />
          <div className="flex items-center justify-between gap-2">
            <span id={`${panelId}-count`} className="text-sm text-[var(--muted)]">
              {question.length}/{MAX}
            </span>
            <Button type="submit" disabled={busy || !question.trim() || !lessonId}>
              {busy ? 'Respondiendo…' : 'Enviar'}
            </Button>
          </div>
          {formError ? (
            <p className="text-sm font-medium text-[var(--danger)]">{formError}</p>
          ) : null}
        </form>
      </section>
      {isSheet ? (
        <div className="fixed inset-0 z-30 bg-black/40" aria-hidden="true" onClick={close} />
      ) : null}
    </>
  );
}
