// The fading chat lines over the view, as plain data: which typed lines are on screen at a tick
// and how faded, and the labels the game writes before a sender's name. A line shows from its
// tick for `CHAT_HOLD_S` of match time and fades over the last `CHAT_FADE_S`; computed from the
// tick, so the fade follows the replay's clock (four times as fast at 4×, held while paused)
// and a seek or a round jump shows exactly the lines whose window covers the new tick.
// The drawer's rows too: the whole match's chat by round, a server line repeated within a
// minute folded into its first, each line on its round clock.

import type { ChatLine, PlayerInfo, RoundInfo } from '../../pack/types';

/** Seconds of match time a line stays. */
export const CHAT_HOLD_S = 7;
/** Its last second fades. */
export const CHAT_FADE_S = 1;
export const CHAT_MAX_LINES = 6;
/** Narrow (a phone), where they share the bottom left with the match line and "Players". */
export const CHAT_NARROW_LINES = 3;

/** The first index of `chat` (sorted by tick) whose tick is at least `tick`. */
function firstAtOrAfter(chat: readonly ChatLine[], tick: number): number {
  let lo = 0;
  let hi = chat.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (chat[mid].tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Typed lines whose [tick, tick + hold] covers `tick`, newest last, at most `max`, each with its opacity 0..1. */
export function visibleLines(
  chat: readonly ChatLine[],
  tick: number,
  tickRate: number,
  max: number = CHAT_MAX_LINES
): { line: ChatLine; opacity: number }[] {
  if (!(tickRate > 0) || max <= 0 || chat.length === 0) return [];
  const hold = CHAT_HOLD_S * tickRate;
  const fade = CHAT_FADE_S * tickRate;
  // From the newest line at or before `tick` back to the window's start, so a long chat costs
  // a search and at most the window's lines.
  const from = firstAtOrAfter(chat, tick - hold);
  const out: { line: ChatLine; opacity: number }[] = [];
  for (let i = firstAtOrAfter(chat, tick + 1) - 1; i >= from; i--) {
    const line = chat[i];
    if (line.kind !== 'say') continue;
    const left = line.tick + hold - tick;
    out.push({ line, opacity: Math.min(1, Math.max(0, left / fade)) });
    if (out.length === max) break;
  }
  return out.reverse();
}

/** "*DEAD* ", "(CT) ", "(T) " prefixes as the game writes them; "" for all chat by the living. */
export function chatPrefix(line: ChatLine): string {
  const dead = line.dead ? '*DEAD* ' : '';
  switch (line.channel) {
    case 'ct':
      return `${dead}(CT) `;
    case 't':
      return `${dead}(T) `;
    case 'spec':
      return `${dead}*SPEC* `;
    default:
      return dead;
  }
}

/**
 * The sender's name and team that round; no name for player 255 or one the header lacks
 * ("Unknown").
 */
export function chatSender(
  line: ChatLine,
  players: readonly PlayerInfo[]
): { name: string | null; team: number } {
  const who = players[line.player];
  return who
    ? { name: who.name, team: who.team_by_round[line.round] ?? 0 }
    : { name: null, team: 0 };
}

// ---------------------------------------------------------------- the drawer

/** A server line with the text of one this many seconds of match time before it folds into it. */
export const SERVER_COLLAPSE_S = 60;

export type DrawerRow =
  /**
   * The header before a round's first line; `round` indexes `header.rounds` ("Round N" shows
   * its number).
   */
  | { type: 'round'; round: number }
  /** A line; `repeat` ≥ 1, and over 1 shows "×N". */
  | { type: 'line'; line: ChatLine; repeat: number };

/**
 * Round headers and lines in order; a server line with the same text as one within the
 * previous 60 s of match time folds into it (its repeat count goes up; the first stays).
 * Folding stays within a round, so each round lists what was said in it. Typed lines never
 * fold.
 */
export function drawerRows(
  chat: readonly ChatLine[],
  tickRate: number
): DrawerRow[] {
  const span = SERVER_COLLAPSE_S * Math.max(0, tickRate);
  const rows: DrawerRow[] = [];
  let round = -1;
  /** Per text, the row it folds into and the tick of its latest repeat. */
  let seen = new Map<string, { row: { repeat: number }; tick: number }>();
  for (const line of chat) {
    if (line.round !== round) {
      round = line.round;
      rows.push({ type: 'round', round });
      seen = new Map();
    }
    if (line.kind === 'server') {
      const prev = seen.get(line.text);
      if (prev && line.tick - prev.tick <= span) {
        prev.row.repeat++;
        prev.tick = line.tick;
        continue;
      }
      const row = { type: 'line' as const, line, repeat: 1 };
      rows.push(row);
      seen.set(line.text, { row, tick: line.tick });
      continue;
    }
    rows.push({ type: 'line', line, repeat: 1 });
  }
  return rows;
}

/** mm:ss of the round clock: time since the round's freeze_end_tick, or "0:00" before it. */
export function roundClock(
  tick: number,
  round: RoundInfo,
  tickRate: number
): string {
  const s =
    tickRate > 0
      ? Math.max(0, Math.floor((tick - round.freeze_end_tick) / tickRate))
      : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The drawer leaves the list where the reader scrolled it for this long. */
export const CHAT_READER_HOLD_S = 5;

/**
 * Where the drawer's list scrolls to keep a row in view: null when it already is, else the
 * scroll that centres it (never above the top).
 */
export function followScroll(
  rowTop: number,
  rowHeight: number,
  scrollTop: number,
  viewHeight: number
): number | null {
  if (rowTop >= scrollTop && rowTop + rowHeight <= scrollTop + viewHeight)
    return null;
  return Math.max(0, Math.round(rowTop - (viewHeight - rowHeight) / 2));
}
