import type { LiveEvent } from '../data/schema';

/** `evt-2016-03-13-iron-maiden (1).webp` → `evt-2016-03-13-iron-maiden` (el sufijo lo agregan las descargas repetidas). */
export function fileEventId(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)$/, '').trim();
}

export interface TicketMatch<F> {
  ready: { file: F; event: LiveEvent }[];
  /** Ya tienen imagen de entrada: no se pisan. */
  skipped: string[];
  /** Ningún recital tiene ese id. */
  unknown: string[];
}

export function matchTickets<F extends { name: string }>(files: F[], events: LiveEvent[]): TicketMatch<F> {
  const byId = new Map(events.map((e) => [e.id, e]));
  const out: TicketMatch<F> = { ready: [], skipped: [], unknown: [] };
  const used = new Set<string>();
  for (const file of files) {
    const event = byId.get(fileEventId(file.name));
    if (!event) out.unknown.push(file.name);
    else if (event.ticket?.image || used.has(event.id)) out.skipped.push(event.title);
    else {
      used.add(event.id);
      out.ready.push({ file, event });
    }
  }
  return out;
}
