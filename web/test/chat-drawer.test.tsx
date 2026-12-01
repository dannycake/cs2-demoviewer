// @vitest-environment jsdom
// The chat drawer (components/hud/ChatDrawer): the whole match's chat by round, each line with
// its round clock, server lines dimmed and folded, the line at the playhead marked, a click
// seeking to 2 s before a line, text as text, and its empty state. Available whatever the
// `chat` setting says.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CameraBar from '../src/components/CameraBar';
import ChatDrawer from '../src/components/hud/ChatDrawer';
import type { ChatLine, Pack } from '../src/pack/types';
import { settingsStore } from '../src/state/settings';
import { playbackStore } from '../src/state/store';
import { trackPack, withSecondRound } from './helpers/track-pack';

const RATE = 64;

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

function server(tick: number, text: string, round = 0): ChatLine {
  return say(tick, text, {
    kind: 'server',
    player: 255,
    channel: null,
    round,
  });
}

/**
 * Two rounds of 1000 samples (2 ticks each): round 1 from 1000 (freeze end 1640) to 2998,
 * round 2 from 3998 (freeze end 4638) to 5996.
 */
function load(chat: ChatLine[]): Pack {
  const one = trackPack({
    players: [() => ({}), () => ({})],
    samples: 1000,
    freeze: 640,
  });
  one.header.players[0].name = 'alpha';
  one.header.players[1].name = 'bravo';
  const pack = withSecondRound(one);
  pack.chat = chat;
  act(() => playbackStore.getState().setPack(pack));
  return pack;
}

function open() {
  act(() => playbackStore.getState().toggleChat());
}

const drawer = () => screen.getByRole('complementary', { name: 'Match chat' });
const rows = () => within(drawer()).getAllByRole('listitem');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  playbackStore.getState().setPack(null);
  settingsStore.getState().set({ chat: true });
});

describe('the chat drawer', () => {
  it('is closed by default and opens and closes from the camera bar', () => {
    load([say(1700, 'rotate now')]);
    render(
      <>
        <CameraBar />
        <ChatDrawer />
      </>
    );
    expect(
      screen.queryByRole('complementary', { name: 'Match chat' })
    ).toBeNull();
    const button = screen.getByRole('button', { name: /chat/i });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(drawer()).toBeTruthy();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button);
    expect(
      screen.queryByRole('complementary', { name: 'Match chat' })
    ).toBeNull();
  });

  it('shows its word and key in the wide camera bar, with a glyph for a tight width', () => {
    load([]);
    render(<CameraBar />);
    const button = screen.getByRole('button', { name: 'Chat' });
    expect(button.querySelector('kbd')?.textContent).toBe('Y');
    // The CSS shows the glyph in place of the word under 1366 px; hidden from screen readers,
    // which read the button's name.
    expect(
      button.querySelector('svg')?.closest('[aria-hidden="true"]')
    ).not.toBeNull();
  });

  it('shows a glyph in the compact camera bar, its name for screen readers', () => {
    load([]);
    render(<CameraBar compact />);
    const button = screen.getByRole('button', { name: 'Chat' });
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.querySelector('kbd')).toBeNull();
  });

  it('lists the match by round, each line with its round clock, name and labels', () => {
    load([
      say(1640 + 102 * RATE, 'rotate now'),
      say(1640 + 103 * RATE, 'nice one', {
        player: 1,
        dead: true,
        channel: 't',
      }),
      say(4100, 'in the freeze', { round: 1, player: 255 }),
    ]);
    render(<ChatDrawer />);
    open();
    const text = rows().map((r) => r.textContent);
    expect(text).toEqual([
      'Round 1',
      '1:42alpha: rotate now',
      '1:43*DEAD* (T) bravo: nice one',
      'Round 2',
      '0:00Unknown: in the freeze',
    ]);
    // Names in their team's colour that round (`team_by_round`: alpha T, bravo CT).
    expect(within(drawer()).getByText('alpha').getAttribute('data-team')).toBe(
      '2'
    );
    expect(within(drawer()).getByText('bravo').getAttribute('data-team')).toBe(
      '3'
    );
  });

  it('dims server lines and folds repeats into one with ×N', () => {
    const s = 'Waiting for ready';
    load([
      server(1100, s),
      server(1100 + 20 * RATE, s),
      server(1100 + 40 * RATE, s),
      say(1100 + 50 * RATE, 'typed'),
    ]);
    render(<ChatDrawer />);
    open();
    const lines = within(drawer()).getAllByRole('button', {
      name: /ready|typed/,
    });
    expect(lines).toHaveLength(2);
    expect(lines[0].getAttribute('data-kind')).toBe('server');
    expect(lines[0].textContent).toBe('0:00Waiting for ready×3');
    expect(lines[1].getAttribute('data-kind')).toBe('say');
  });

  it('marks the last line at or before the playhead', () => {
    load([say(1700, 'first'), say(1800, 'second'), say(1900, 'third')]);
    render(<ChatDrawer />);
    open();
    const current = () =>
      within(drawer())
        .getAllByRole('button')
        .filter((b) => b.getAttribute('aria-current') === 'true')
        .map((b) => b.textContent);
    act(() => playbackStore.getState().seekTick(1650));
    expect(current()).toEqual([]);
    act(() => playbackStore.getState().seekTick(1800));
    expect(current()).toEqual(['0:02alpha: second']);
    act(() => playbackStore.getState().seekTick(1899));
    expect(current()).toEqual(['0:02alpha: second']);
  });

  it('seeks to 2 s before a line on a click, in its round, not before the round starts', () => {
    load(
      [
        say(1640 + 15 * RATE, 'in round one'),
        say(1010, 'at the very start'),
        say(4638 + 10 * RATE, 'in round two', { round: 1 }),
      ].sort((a, b) => a.tick - b.tick)
    );
    render(<ChatDrawer />);
    open();
    const seekTick = vi.spyOn(playbackStore.getState(), 'seekTick');

    fireEvent.click(
      within(drawer()).getByRole('button', { name: /round two/ })
    );
    expect(playbackStore.getState()).toMatchObject({
      round: 1,
      tick: 4638 + 8 * RATE,
    });

    fireEvent.click(
      within(drawer()).getByRole('button', { name: /round one/ })
    );
    expect(seekTick).toHaveBeenLastCalledWith(1640 + 13 * RATE);
    expect(playbackStore.getState()).toMatchObject({
      round: 0,
      tick: 1640 + 13 * RATE,
    });

    fireEvent.click(
      within(drawer()).getByRole('button', { name: /very start/ })
    );
    expect(playbackStore.getState().tick).toBe(1000);
    // The drawer stays open while the replay plays on.
    expect(drawer()).toBeTruthy();
  });

  it('says so when the match has no chat', () => {
    load([]);
    render(<ChatDrawer />);
    open();
    expect(within(drawer()).getByText('No chat in this match.')).toBeTruthy();
    expect(within(drawer()).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('shows text with HTML in it as text', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    load([say(1700, evil), server(1800, evil)]);
    render(<ChatDrawer />);
    open();
    expect(drawer().querySelector('img')).toBeNull();
    expect(drawer().querySelector('script')).toBeNull();
    expect(within(drawer()).getAllByText(evil)).toHaveLength(2);
  });

  it('is there with the chat setting off', () => {
    settingsStore.getState().set({ chat: false });
    load([say(1700, 'rotate now')]);
    render(<ChatDrawer />);
    open();
    expect(within(drawer()).getByText('rotate now')).toBeTruthy();
  });

  it('closes from its own button, and with a new pack', () => {
    load([say(1700, 'rotate now')]);
    render(<ChatDrawer />);
    open();
    fireEvent.click(
      within(drawer()).getByRole('button', { name: 'Close chat' })
    );
    expect(playbackStore.getState().chatOpen).toBe(false);
    open();
    load([]);
    expect(playbackStore.getState().chatOpen).toBe(false);
  });

  it('follows the playhead, unless the reader scrolled in the last 5 s', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(100_000);
    const chat = Array.from({ length: 40 }, (_, i) =>
      say(1700 + i * 10, `line ${i}`)
    );
    load(chat);
    // jsdom lays nothing out: each row 20 px tall, in order, in a list 100 px high.
    const top = vi
      .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const li = this.closest('li');
        const all = li?.parentElement?.children;
        return li && all ? Array.from(all).indexOf(li) * 20 : 0;
      });
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(20);
    const client = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(100);
    try {
      render(<ChatDrawer />);
      open();
      const list = within(drawer()).getByRole('list');
      // Line 30 is row 31 (after the header): 620 px down, centred in the 100 px.
      act(() => playbackStore.getState().seekTick(2000));
      expect(list.scrollTop).toBe(620 - 40);
      // Its own scroll is not the reader's.
      fireEvent.scroll(list);
      act(() => playbackStore.getState().seekTick(2090));
      expect(list.scrollTop).toBe(800 - 40);

      // The reader scrolls up: the list stays there for 5 s.
      list.scrollTop = 0;
      fireEvent.scroll(list);
      act(() => playbackStore.getState().seekTick(2020));
      expect(list.scrollTop).toBe(0);
      vi.setSystemTime(104_900);
      act(() => playbackStore.getState().seekTick(2030));
      expect(list.scrollTop).toBe(0);
      vi.setSystemTime(105_100);
      act(() => playbackStore.getState().seekTick(2040));
      expect(list.scrollTop).toBe(700 - 40);
      // Past the 5 s, a row already in view leaves the list where it is.
      list.scrollTop = 650;
      fireEvent.scroll(list);
      vi.setSystemTime(111_000);
      act(() => playbackStore.getState().seekTick(2050));
      expect(list.scrollTop).toBe(650);
    } finally {
      top.mockRestore();
      height.mockRestore();
      client.mockRestore();
    }
  });
});
