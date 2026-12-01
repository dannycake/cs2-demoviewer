import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { trackLoads } from './wait';
import { trackErrors } from './errors';

// The match's chat in the replay, end to end on a pack built by the current `demoviewer-pack-cli`
// (so it carries a CHT1): a fading line is on screen just after the first typed line's tick, `Y`
// opens the drawer with its round headers, and a click on a line puts the replay shortly before
// that line. It asserts no message text and no player names: a real match's chat is not for a
// test's source.
// Needs the server on 8095 (or DEMOVIEWER_E2E_URL) for the map, model and sound assets, and
// DEMOVIEWER_E2E_CHAT_PACK=<a .dvpk.gz of a match with typed chat>; the demo's record and pack are
// answered by the test itself, so the server needs no demos.
const packPath = process.env.DEMOVIEWER_E2E_CHAT_PACK;
const ID = 'e2echat';

test.skip(
  !packPath,
  'set DEMOVIEWER_E2E_CHAT_PACK=<a pack with typed chat> with the server running'
);

test('the chat fades in over the view and the drawer seeks to a line', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await trackLoads(page);
  const body = readFileSync(packPath!);
  await page.route(`**/api/demos/${ID}`, (r) =>
    r.fulfill({
      json: {
        id: ID,
        status: 'done',
        map: 'de_nuke',
        rounds: 14,
        error: null,
        summary: null,
      },
    })
  );
  await page.route(`**/api/demos/${ID}/pack*`, (r) =>
    r.fulfill({ body, contentType: 'application/octet-stream' })
  );
  await page.goto(`/d/${ID}`);
  await expect(page.getByTestId('viewport')).toHaveAttribute(
    'data-ready',
    'true',
    { timeout: 90_000 }
  );

  // The first typed line, and a tick one second after it.
  const first = await page.evaluate(() => {
    const s = window.__demoviewer!.store.getState();
    const line = s.pack!.chat.find((l) => l.kind === 'say');
    if (!line) return null;
    s.pause();
    s.seekRound(line.round);
    window.__demoviewer!.store.getState().seekTick(line.tick + 64);
    return {
      round: line.round,
      tick: line.tick,
      head: s.pack!.chat[0]!.tick,
      rate: s.pack!.header.tick_rate,
    };
  });
  expect(first, 'the pack has typed chat').not.toBeNull();

  const lines = page.getByRole('log', { name: 'Chat' }).getByRole('listitem');
  await expect(lines.first()).toBeVisible();
  const opacity = await lines
    .first()
    .evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(opacity).toBeGreaterThan(0);

  // The drawer: round headers, and a click on a line.
  await page.keyboard.press('KeyY');
  const drawer = page.getByRole('complementary', { name: 'Match chat' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(/^Round \d+$/).first()).toBeVisible();

  await drawer.locator('button[data-kind]').first().click();
  const at = await page.evaluate(() => {
    const s = window.__demoviewer!.store.getState();
    return { round: s.round, tick: s.tick, open: s.chatOpen };
  });
  // The first row is the match's first line; the click goes to 2 s before it (or the start of
  // its round), so before the line and not by much more than that.
  expect(at.tick).toBeLessThan(first!.head + 1);
  expect(at.tick).toBeGreaterThanOrEqual(first!.head - 2.5 * first!.rate);
  expect(at.open).toBe(true);

  expect(errors).toEqual([]);
});
