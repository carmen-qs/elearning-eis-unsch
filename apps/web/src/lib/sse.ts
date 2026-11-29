export interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * Parser incremental de Server-Sent Events: recibe el texto acumulado y devuelve los eventos completos y el
 * resto sin terminar. Tolera `\r\n`, comentarios (`:`) y bloques sin `event:` (se toman como `message`).
 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const text = buffer.replace(/\r\n?/g, '\n');
  const blocks = text.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: SseEvent[] = [];
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':') || line === '') continue;
      const i = line.indexOf(':');
      const field = i === -1 ? line : line.slice(0, i);
      const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length === 0) continue;
    const raw = data.join('\n');
    try {
      events.push({ event, data: JSON.parse(raw) as unknown });
    } catch {
      events.push({ event, data: raw });
    }
  }
  return { events, rest };
}

/** Lee un cuerpo SSE y entrega cada evento apenas llega (sin esperar al final del flujo). */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = parseSse(buffer);
    buffer = rest;
    for (const e of events) yield e;
  }
  const tail = parseSse(`${buffer}\n\n`);
  for (const e of tail.events) yield e;
}
