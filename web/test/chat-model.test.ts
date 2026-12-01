// The fading chat lines over the view (components/hud/chat-model): which typed lines are on
// screen at a tick, how faded, and the prefixes the game writes before a name; the drawer's
// rows (round headers, server lines folded) and its round clock.

import { describe, expect, it } from 'vitest';
import {
  CHAT_FADE_S,
  CHAT_HOLD_S,
  CHAT_MAX_LINES,
  SERVER_COLLAPSE_S,
  chatPrefix,
  chatSender,
  drawerRows,
  roundClock,
  visibleLines,
} from '../src/components/hud/chat-model';
import type { ChatLine, PlayerInfo, RoundInfo } from '../src/pack/types';

const RATE = 64;

function say(
  tick: number,
  text = `line at ${tick}`,
  o: Partial<ChatLine> = {}
): ChatLine {
  return {
    round: 0,
    tick,
    kind: 'say',
    player: 0,
    channel: 'all',
    dead: false,
    text,
    ...o,
  };
}

const ticks = (shown: { line: ChatLine }[]) => shown.map((s) => s.line.tick);

describe('the chat model’s constants', () => {
  it('holds a line 7 s, fades its last second, shows 6', () => {
    expect(CHAT_HOLD_S).toBe(7);
    expect(CHAT_FADE_S).toBe(1);
    expect(CHAT_MAX_LINES).toBe(6);
  });
});

describe('visibleLines', () => {
  const chat = [say(1000)];

  it('shows a line from its tick to 7 s later, fading over the last second', () => {
    expect(visibleLines(chat, 999, RATE)).toEqual([]);
    expect(visibleLines(chat, 1000, RATE)).toEqual([
      { line: chat[0], opacity: 1 },
    ]);
    expect(visibleLines(chat, 1384, RATE)[0].opacity).toBe(1);
    const mid = visibleLines(chat, 1416, RATE)[0].opacity;
    expect(mid).toBeCloseTo(0.5, 5);
    expect(visibleLines(chat, 1448, RATE)).toEqual([
      { line: chat[0], opacity: 0 },
    ]);
    expect(visibleLines(chat, 1449, RATE)).toEqual([]);
  });

  it('never shows a server line', () => {
    const server = [
      say(1000, 'the server says so', { kind: 'server', player: 255 }),
    ];
    expect(visibleLines(server, 1000, RATE)).toEqual([]);
    expect(visibleLines(server, 1200, RATE)).toEqual([]);
  });

  it('keeps the newest 6 of 10 in the window, oldest first', () => {
    const many = Array.from({ length: 10 }, (_, i) => say(1000 + i * 10));
    const shown = visibleLines(many, 1100, RATE);
    expect(ticks(shown)).toEqual([1040, 1050, 1060, 1070, 1080, 1090]);
    expect(ticks(visibleLines(many, 1100, RATE, 2))).toEqual([1080, 1090]);
  });

  it('after a seek back shows exactly the lines whose window covers the new tick', () => {
    const lines = [say(1000), say(2000), say(4990)];
    expect(ticks(visibleLines(lines, 5000, RATE))).toEqual([4990]);
    expect(ticks(visibleLines(lines, 1100, RATE))).toEqual([1000]);
  });

  it('skips server lines without counting them toward the cap', () => {
    const lines = [
      say(1000),
      say(1001, 'notice', { kind: 'server', player: 255 }),
      say(1002),
    ];
    expect(ticks(visibleLines(lines, 1010, RATE, 2))).toEqual([1000, 1002]);
  });

  it('shows nothing for an empty chat or a bad tick rate', () => {
    expect(visibleLines([], 1000, RATE)).toEqual([]);
    expect(visibleLines(chat, 1000, 0)).toEqual([]);
  });
});

describe('chatPrefix', () => {
  it('writes the game’s labels', () => {
    expect(chatPrefix(say(0, 'x'))).toBe('');
    expect(chatPrefix(say(0, 'x', { channel: null }))).toBe('');
    expect(chatPrefix(say(0, 'x', { dead: true }))).toBe('*DEAD* ');
    expect(chatPrefix(say(0, 'x', { channel: 'ct' }))).toBe('(CT) ');
    expect(chatPrefix(say(0, 'x', { channel: 't', dead: true }))).toBe(
      '*DEAD* (T) '
    );
    expect(chatPrefix(say(0, 'x', { channel: 'spec' }))).toBe('*SPEC* ');
  });
});

describe('chatSender', () => {
  const players = [
    { name: 'alpha', team_by_round: [2, 3] },
    { name: 'bravo', team_by_round: [3] },
  ] as unknown as PlayerInfo[];

  it('names the sender in their team that round', () => {
    expect(chatSender(say(0, 'x'), players)).toEqual({
      name: 'alpha',
      team: 2,
    });
    expect(chatSender(say(0, 'x', { round: 1 }), players)).toEqual({
      name: 'alpha',
      team: 3,
    });
    // A round the player has no team for.
    expect(chatSender(say(0, 'x', { player: 1, round: 4 }), players)).toEqual({
      name: 'bravo',
      team: 0,
    });
  });

  it('has no name for player 255 or one past the header', () => {
    expect(chatSender(say(0, 'x', { player: 255 }), players)).toEqual({
      name: null,
      team: 0,
    });
    expect(chatSender(say(0, 'x', { player: 2 }), players)).toEqual({
      name: null,
      team: 0,
    });
  });
});

describe('drawerRows', () => {
  const server = (tick: number, text: string, round = 0) =>
    say(tick, text, { kind: 'server', player: 255, channel: null, round });

  it('folds a repeat exactly 60 s after the last, not one a tick later', () => {
    const span = SERVER_COLLAPSE_S * RATE;
    const at = [1000, 1000 + span, 1000 + 2 * span + 1];
    const chat = at.map((t) => server(t, 'notice'));
    expect(drawerRows(chat, RATE)).toEqual([
      { type: 'round', round: 0 },
      { type: 'line', line: chat[0], repeat: 2 },
      { type: 'line', line: chat[2], repeat: 1 },
    ]);
  });

  it('puts a round header before each round’s first line', () => {
    const chat = [
      say(1000, 'one', { round: 0 }),
      say(1100, 'two', { round: 0 }),
      say(5000, 'three', { round: 2 }),
    ];
    expect(drawerRows(chat, RATE)).toEqual([
      { type: 'round', round: 0 },
      { type: 'line', line: chat[0], repeat: 1 },
      { type: 'line', line: chat[1], repeat: 1 },
      { type: 'round', round: 2 },
      { type: 'line', line: chat[2], repeat: 1 },
    ]);
  });

  it('folds a server line repeated within 60 s into the first, and starts a new row after', () => {
    const s = 'Console: Waiting for ready';
    const chat = [
      server(1000, s),
      say(1100, 'typed between'),
      server(1000 + 20 * RATE, s),
      server(1000 + 40 * RATE, s),
      server(1000 + 130 * RATE, s),
    ];
    expect(drawerRows(chat, RATE)).toEqual([
      { type: 'round', round: 0 },
      { type: 'line', line: chat[0], repeat: 3 },
      { type: 'line', line: chat[1], repeat: 1 },
      { type: 'line', line: chat[4], repeat: 1 },
    ]);
  });

  it('never folds typed lines, nor server lines with other text', () => {
    const chat = [
      say(1000, 'same'),
      say(1010, 'same'),
      server(1020, 'one notice'),
      server(1030, 'another notice'),
    ];
    const rows = drawerRows(chat, RATE);
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.type === 'round' || r.repeat === 1)).toBe(true);
  });

  it('folds within a round only, so each round lists its own', () => {
    const chat = [server(1000, 'notice', 0), server(1010, 'notice', 1)];
    expect(drawerRows(chat, RATE)).toEqual([
      { type: 'round', round: 0 },
      { type: 'line', line: chat[0], repeat: 1 },
      { type: 'round', round: 1 },
      { type: 'line', line: chat[1], repeat: 1 },
    ]);
  });

  it('has no rows for no chat', () => {
    expect(drawerRows([], RATE)).toEqual([]);
  });
});

describe('roundClock', () => {
  const round = {
    number: 1,
    start_tick: 1000,
    freeze_end_tick: 2000,
  } as RoundInfo;

  it('counts from the freeze end', () => {
    expect(roundClock(2000 + 102 * RATE, round, RATE)).toBe('1:42');
    expect(roundClock(2000, round, RATE)).toBe('0:00');
    expect(roundClock(2000 + 9.9 * RATE, round, RATE)).toBe('0:09');
  });

  it('reads 0:00 in the freeze time', () => {
    expect(roundClock(1500, round, RATE)).toBe('0:00');
  });
});
