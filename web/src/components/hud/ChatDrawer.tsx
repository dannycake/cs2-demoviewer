// The chat drawer (`Y`, or "Chat" in the camera bar): the match's whole chat by round, down the
// right of the view under the camera row, above the transport, which stays usable. Each line
// carries its round clock, the game's labels and the sender's name in their team's colour that
// round; server lines are dimmed, a repeat within a minute folded into the first (`×N`). The
// line at the playhead is marked and kept in view, unless the reader scrolled the list in the
// last 5 s. A click seeks to 2 s before the line, in its round. It stays open while the replay
// plays, closes on its own button, `Y`, or Escape (the key map: once neither the highlights
// nor a reel takes it), and is there whatever the `chat` setting says (that one hides the
// fading lines). Text is a React text child, never HTML.

import { memo, useLayoutEffect, useRef } from 'react';
import type { ChatLine, Pack } from '../../pack/types';
import { countRender, useDerived } from '../../state/derive';
import { playbackStore, usePlayback } from '../../state/store';
import {
  CHAT_READER_HOLD_S,
  chatPrefix,
  chatSender,
  drawerRows,
  followScroll,
  roundClock,
  type DrawerRow,
} from './chat-model';
import styles from './Chat.module.css';

interface Made {
  rows: DrawerRow[];
  /** The tick of each line row's first line, and that row's index, in order. */
  ticks: number[];
  at: number[];
}

/** Made once per pack: the drawer derives at every store change while open. */
const made = new WeakMap<Pack, Made>();

function madeOf(pack: Pack): Made {
  let m = made.get(pack);
  if (!m) {
    const rows = drawerRows(pack.chat, pack.header.tick_rate);
    const ticks: number[] = [];
    const at: number[] = [];
    rows.forEach((r, i) => {
      if (r.type !== 'line') return;
      ticks.push(r.line.tick);
      at.push(i);
    });
    made.set(pack, (m = { rows, ticks, at }));
  }
  return m;
}

/** The row of the last line at or before `tick`, or -1. */
function currentRow(m: Made, tick: number): number {
  let lo = 0;
  let hi = m.ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (m.ticks[mid] <= tick) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? -1 : m.at[lo - 1];
}

/** To 2 s before the line, in its round, never before the round's start. */
function seekTo(line: ChatLine): void {
  const s = playbackStore.getState();
  const info = s.pack?.header.rounds[line.round];
  if (!s.pack || !info) return;
  const target = Math.max(
    info.start_tick,
    line.tick - 2 * s.pack.header.tick_rate
  );
  if (s.round !== line.round) s.seekRound(line.round);
  playbackStore.getState().seekTick(target);
}

function closeChat(): void {
  const s = playbackStore.getState();
  if (s.chatOpen) s.toggleChat();
}

const Row = memo(function Row({
  pack,
  row,
  index,
  current,
}: {
  pack: Pack;
  row: DrawerRow;
  index: number;
  current: boolean;
}) {
  const { rounds, players, tick_rate } = pack.header;
  if (row.type === 'round') {
    return (
      <li className={styles.roundHead} data-row={index}>
        Round {rounds[row.round]?.number ?? row.round + 1}
      </li>
    );
  }
  const { line, repeat } = row;
  const info = rounds[line.round];
  const who = chatSender(line, players);
  const prefix = line.kind === 'say' ? chatPrefix(line) : '';
  return (
    <li data-row={index}>
      <button
        type="button"
        className={styles.entry}
        data-kind={line.kind}
        aria-current={current ? 'true' : undefined}
        onClick={() => seekTo(line)}
      >
        <span className={styles.clock}>
          {info ? roundClock(line.tick, info, tick_rate) : ''}
        </span>
        <span className={styles.said}>
          {line.kind === 'say' && (
            <>
              {prefix && <span className={styles.prefix}>{prefix}</span>}
              <span
                className={styles.name}
                data-team={who.name === null ? undefined : who.team}
              >
                {who.name ?? 'Unknown'}
              </span>
              {': '}
            </>
          )}
          <span className={styles.text}>{line.text}</span>
          {repeat > 1 && <span className={styles.repeat}>×{repeat}</span>}
        </span>
      </button>
    </li>
  );
});

export default function ChatDrawer() {
  countRender('ChatDrawer');
  const pack = usePlayback((s) => s.pack);
  // Closed, nothing. Open, the rows (one object per pack) and the playhead's row, which
  // changes only when a line passes.
  const view = useDerived((s) => {
    if (!s.chatOpen || !s.pack) return null;
    const m = madeOf(s.pack);
    return { rows: m.rows, current: currentRow(m, s.tick) };
  }, []);
  const open = view !== null;
  const current = view?.current ?? -1;
  const list = useRef<HTMLOListElement>(null);
  /** When the reader last scrolled the list (ms), and where the drawer last scrolled it. */
  const readerAt = useRef(-Infinity);
  const ours = useRef<number | null>(null);

  // Opened, it follows the playhead from the start.
  useLayoutEffect(() => {
    if (open) readerAt.current = -Infinity;
  }, [open]);

  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el || current < 0) return;
    if (Date.now() - readerAt.current < CHAT_READER_HOLD_S * 1000) return;
    const row = el.querySelector<HTMLElement>(`[data-row="${current}"]`);
    if (!row) return;
    const top = followScroll(
      row.offsetTop,
      row.offsetHeight,
      el.scrollTop,
      el.clientHeight
    );
    if (top === null) return;
    el.scrollTop = top;
    ours.current = el.scrollTop;
  }, [open, current]);

  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    if (ours.current !== null && Math.abs(el.scrollTop - ours.current) <= 1) {
      ours.current = null;
      return;
    }
    ours.current = null;
    readerAt.current = Date.now();
  };

  if (!view || !pack) return null;
  return (
    <aside className={styles.drawer} aria-label="Match chat">
      <div className={styles.drawerHead}>
        <span className={styles.drawerTitle}>Chat</span>
        <button
          type="button"
          className={styles.close}
          aria-label="Close chat"
          title="Close (Y)"
          onClick={closeChat}
        >
          ×
        </button>
      </div>
      {view.rows.length === 0 ? (
        <p className={styles.empty}>No chat in this match.</p>
      ) : (
        <ol ref={list} className={styles.log} onScroll={onScroll}>
          {view.rows.map((r, i) => (
            <Row
              key={i}
              pack={pack}
              row={r}
              index={i}
              current={i === current}
            />
          ))}
        </ol>
      )}
    </aside>
  );
}
