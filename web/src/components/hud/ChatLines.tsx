// Bottom left, over the view: the match's typed chat as CS2 shows it, each line the game's
// labels (`*DEAD*`, `(CT)`), the sender's name in their team's colour that round, then the
// text. A line fades out over its last second on the replay's clock (`chat-model`). Text is a
// React text child, never HTML. Narrow, fewer lines and smaller. Nothing at all with the `chat`
// setting off or no line on screen, so a match without chat draws no box.

import { countRender, useDerived } from '../../state/derive';
import { useSettings } from '../../state/settings';
import {
  CHAT_MAX_LINES,
  chatPrefix,
  chatSender,
  visibleLines,
} from './chat-model';
import styles from './Chat.module.css';

interface Row {
  key: string;
  prefix: string;
  /** Null for a sender the header does not have (255, or an old pack's unmatched one). */
  name: string | null;
  team: number;
  text: string;
  opacity: number;
}

export default function ChatLines({
  max = CHAT_MAX_LINES,
}: {
  /** The most lines on screen: fewer where the layout has less room (narrow). */
  max?: number;
}) {
  countRender('ChatLines');
  const on = useSettings((s) => s.settings.chat);
  // Changes when a line comes in, goes, or steps its fade (in twentieths, not every frame).
  const rows = useDerived(
    (s): Row[] => {
      if (!s.pack) return [];
      const { players, tick_rate } = s.pack.header;
      const seen = new Map<string, number>();
      const out: Row[] = [];
      for (const { line, opacity } of visibleLines(
        s.pack.chat,
        s.tick,
        tick_rate,
        max
      )) {
        // A line at the very end of its fade is not drawn at all.
        const shown = Math.round(opacity * 20) / 20;
        if (shown <= 0) continue;
        const who = chatSender(line, players);
        const base = `${line.tick}:${line.player}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        out.push({
          key: `${base}:${n}`,
          prefix: chatPrefix(line),
          name: who.name,
          team: who.team,
          text: line.text,
          opacity: shown,
        });
      }
      return out;
    },
    [max]
  );
  if (!on || rows.length === 0) return null;
  return (
    <ol className={styles.lines} role="log" aria-live="off" aria-label="Chat">
      {rows.map((r) => (
        <li key={r.key} className={styles.line} style={{ opacity: r.opacity }}>
          {r.prefix && <span className={styles.prefix}>{r.prefix}</span>}
          <span
            className={styles.name}
            data-team={r.name === null ? undefined : r.team}
          >
            {r.name ?? 'Unknown'}
          </span>
          {': '}
          <span className={styles.text}>{r.text}</span>
        </li>
      ))}
    </ol>
  );
}
