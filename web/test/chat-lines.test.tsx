// @vitest-environment jsdom
// The fading chat lines over the view (components/hud/ChatLines): the lines whose window covers
// the tick, with the sender's name and the game's labels; text as text, never as HTML; nothing
// at all with the setting off or no line on screen.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ChatLines from '../src/components/hud/ChatLines';
import Settings from '../src/components/hud/Settings';
import type { ChatLine } from '../src/pack/types';
import { settingsStore } from '../src/state/settings';
import { playbackStore } from '../src/state/store';
import { trackPack } from './helpers/track-pack';

function say(tick: number, text: string, o: Partial<ChatLine> = {}): ChatLine {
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

function load(chat: ChatLine[]) {
  const pack = trackPack({ players: [() => ({}), () => ({})], samples: 1000 });
  pack.header.players[0].name = 'alpha';
  pack.header.players[1].name = 'bravo';
  pack.chat = chat;
  act(() => playbackStore.getState().setPack(pack));
}

const seek = (tick: number) =>
  act(() => playbackStore.getState().seekTick(tick));

beforeEach(() => settingsStore.getState().set({ chat: true }));

afterEach(() => {
  cleanup();
  playbackStore.getState().setPack(null);
  settingsStore.getState().set({ chat: true });
});

describe('the chat lines', () => {
  it('show the lines on screen at the tick, with name, labels and text', () => {
    load([
      say(1100, 'rotate now'),
      say(1200, 'nice one', { player: 1, dead: true, channel: 't' }),
      say(1210, 'the server says so', { kind: 'server', player: 255 }),
      say(2500, 'later on'),
    ]);
    render(<ChatLines />);
    seek(1300);
    const list = screen.getByRole('log', { name: 'Chat' });
    const items = list.querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toBe('alpha: rotate now');
    expect(items[1].textContent).toBe('*DEAD* (T) bravo: nice one');
    expect(list.textContent).not.toContain('the server says so');
    expect(list.textContent).not.toContain('later on');
    // The name in its team's colour that round (`team_by_round`: alpha T, bravo CT).
    expect(screen.getByText('alpha').getAttribute('data-team')).toBe('2');
    expect(screen.getByText('bravo').getAttribute('data-team')).toBe('3');

    // Seeking back leaves no line from the later time and none from the future.
    seek(1150);
    expect(screen.getByRole('log').textContent).toBe('alpha: rotate now');
  });

  it('show at most `max` lines, the newest', () => {
    load([say(1100, 'first'), say(1101, 'second'), say(1102, 'third')]);
    render(<ChatLines max={2} />);
    seek(1110);
    const items = screen.getByRole('log').querySelectorAll('li');
    expect([...items].map((li) => li.textContent)).toEqual([
      'alpha: second',
      'alpha: third',
    ]);
  });

  it('draw no row for a line at the end of its fade, and nothing when none is left', () => {
    // 7 s at 64 ticks: 1100 + 448 = 1548, where the line's opacity is 0.
    load([say(1100, 'first'), say(1200, 'second')]);
    const { container } = render(<ChatLines />);
    seek(1540);
    expect(screen.getByRole('log').textContent).toBe(
      'alpha: firstalpha: second'
    );
    seek(1548);
    expect(screen.getByRole('log').textContent).toBe('alpha: second');
    seek(1648);
    expect(container.innerHTML).toBe('');
  });

  it('render HTML in a line as its literal text', () => {
    const text = '<img src=x onerror=alert(1)>';
    load([say(1100, text)]);
    const { container } = render(<ChatLines />);
    seek(1100);
    expect(screen.getByRole('log').textContent).toBe(`alpha: ${text}`);
    expect(container.querySelector('img')).toBeNull();
  });

  it('name an unknown sender neutrally, never indexing past the players', () => {
    load([
      say(1100, 'who said that', { player: 255 }),
      say(1101, 'me', { player: 9 }),
    ]);
    render(<ChatLines />);
    seek(1110);
    const items = screen.getByRole('log').querySelectorAll('li');
    expect(items[0].textContent).toBe('Unknown: who said that');
    expect(items[1].textContent).toBe('Unknown: me');
  });

  it('render nothing with the setting off', () => {
    load([say(1100, 'rotate now')]);
    settingsStore.getState().set({ chat: false });
    const { container } = render(<ChatLines />);
    seek(1100);
    expect(container.innerHTML).toBe('');
    act(() => settingsStore.getState().set({ chat: true }));
    expect(screen.getByRole('log').textContent).toBe('alpha: rotate now');
  });

  it('render nothing with no line on screen', () => {
    load([]);
    const { container } = render(<ChatLines />);
    seek(1100);
    expect(container.innerHTML).toBe('');
    act(() => playbackStore.getState().setPack(null));
    expect(container.innerHTML).toBe('');
  });
});

describe('the Chat switch in Settings', () => {
  it('hides and shows the lines', () => {
    load([say(1100, 'rotate now')]);
    render(
      <>
        <Settings />
        <ChatLines />
      </>
    );
    seek(1100);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const toggle = screen.getByRole('checkbox', { name: 'Chat' });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    expect(settingsStore.getState().settings.chat).toBe(false);
    expect(screen.queryByRole('log')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole('log').textContent).toBe('alpha: rotate now');
  });
});
