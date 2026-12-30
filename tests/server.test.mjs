import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server.mjs';

async function startTestServer(adapterFn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-cal-test-'));
  const publicDir = path.join(tmpDir, 'public');
  const dataDir = path.join(tmpDir, 'data');
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'index.html'), '<h1>ok</h1>', 'utf8');

  const fakeGames = [
    {
      id: 'hsr',
      name: '崩坏：星穹铁道',
      shortName: '星铁',
      color: '#7c6cf0',
      region: 'cn',
      regions: ['cn', 'global'],
      enabled: true,
      sourceLabel: '测试源',
    },
  ];

  const server = createAppServer({
    publicDir,
    dataDir,
    gamesProvider: () => fakeGames,
    adapterProvider: (id) =>
      id === 'hsr'
        ? {
            info: fakeGames[0],
            fetchEvents: adapterFn,
          }
        : null,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    async cleanup() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

test('GET /api/games and static index.html work', async () => {
  const ctx = await startTestServer(async () => ({ events: [], version: '4.8' }));
  try {
    const htmlRes = await fetch(`${ctx.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /<h1>ok<\/h1>/);

    const gamesRes = await fetch(`${ctx.baseUrl}/api/games`);
    assert.equal(gamesRes.status, 200);
    const body = await gamesRes.json();
    assert.equal(body.games.length, 1);
    assert.equal(body.games[0].id, 'hsr');
  } finally {
    await ctx.cleanup();
  }
});

test('GET /api/events caches data and falls back to offline cache on failure', async () => {
  let shouldFail = false;
  let calls = 0;
  const ctx = await startTestServer(async (region) => {
    calls += 1;
    if (shouldFail) throw new Error('network down');
    return {
      version: '4.8',
      events: [
        {
          id: `hsr:${region}:ev1`,
          gameId: 'hsr',
          region,
          title: '巡星之礼',
          category: 'login',
          startTime: '2026-12-23T11:00:00+08:00',
          endTime: '2027-01-31T03:59:00+08:00',
          isLongTerm: false,
          isManual: false,
          subtitle: '签到7日领10抽',
          description: '活动说明',
          bannerImage: null,
          sourceUrl: null,
          sourceId: '1499',
          tags: ['签到'],
          timeNote: null,
          rewards: '星轨专票*10',
        },
      ],
    };
  });

  try {
    const r1 = await (await fetch(`${ctx.baseUrl}/api/events?game=hsr&region=cn`)).json();
    assert.equal(r1.events.length, 1);
    assert.equal(r1.meta.fromCache, false);
    assert.equal(r1.meta.version, '4.8');
    assert.equal(calls, 1);

    // Second GET uses cache
    const r2 = await (await fetch(`${ctx.baseUrl}/api/events?game=hsr&region=cn`)).json();
    assert.equal(r2.meta.fromCache, true);
    assert.equal(r2.meta.stale, false);
    assert.equal(calls, 1);

    // Force refresh fails -> falls back to offline cache
    shouldFail = true;
    const r3 = await (
      await fetch(`${ctx.baseUrl}/api/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId: 'hsr', region: 'cn' }),
      })
    ).json();
    assert.equal(r3.events.length, 1);
    assert.equal(r3.meta.fromCache, true);
    assert.equal(r3.meta.stale, true);
    assert.ok(r3.meta.errors.length > 0);
  } finally {
    await ctx.cleanup();
  }
});

test('Manual event CRUD and user state persistence work', async () => {
  const ctx = await startTestServer(async () => ({ events: [], version: '4.8' }));
  try {
    // Create
    const createRes = await fetch(`${ctx.baseUrl}/api/manual-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'hsr',
        title: '记得打混沌回忆',
        category: 'endgame',
        startTime: '2026-12-28T04:00:00+08:00',
        endTime: '2027-01-10T03:59:00+08:00',
        rewards: '星琼*800',
      }),
    });
    assert.equal(createRes.status, 201);
    const { event } = await createRes.json();
    assert.equal(event.isManual, true);

    // Appears in /api/events
    const listBody = await (await fetch(`${ctx.baseUrl}/api/events?game=hsr&region=cn`)).json();
    assert.ok(listBody.events.some((e) => e.id === event.id));

    // Update
    const updateRes = await fetch(`${ctx.baseUrl}/api/manual-events/${encodeURIComponent(event.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '记得打末日幻影' }),
    });
    assert.equal(updateRes.status, 200);
    assert.equal((await updateRes.json()).event.title, '记得打末日幻影');

    // Settings
    const setRes = await fetch(`${ctx.baseUrl}/api/state/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoRefreshMinutes: 15, theme: 'light', disabledGames: ['arknights', 'arknights'], onboardingDone: true }),
    });
    assert.equal(setRes.status, 200);
    const setBody = await setRes.json();
    assert.equal(setBody.settings.autoRefreshMinutes, 15);
    assert.equal(setBody.settings.theme, 'light');
    assert.deepEqual(setBody.settings.disabledGames, ['arknights']);
    assert.equal(setBody.settings.onboardingDone, true);

    // Event state toggle
    const evStateRes = await fetch(`${ctx.baseUrl}/api/state/events/${encodeURIComponent(event.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participated: true, claimed: true, note: '满分通关' }),
    });
    assert.equal(evStateRes.status, 200);

    // Reminder dismiss
    const disRes = await fetch(`${ctx.baseUrl}/api/state/reminders/dismiss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: `${event.id}:end:2027-01-10` }),
    });
    assert.equal(disRes.status, 200);

    // Delete
    const delRes = await fetch(`${ctx.baseUrl}/api/manual-events/${encodeURIComponent(event.id)}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const state = await (await fetch(`${ctx.baseUrl}/api/state`)).json();
    assert.equal(state.eventStates[event.id].claimed, true);
    assert.equal(state.dismissedReminders[`${event.id}:end:2027-01-10`], 'dismissed');
  } finally {
    await ctx.cleanup();
  }
});

test('Static file path traversal is blocked', async () => {
  const ctx = await startTestServer(async () => ({ events: [], version: '4.8' }));
  try {
    const res = await fetch(`${ctx.baseUrl}/../data/user_state.json`);
    assert.ok(res.status === 403 || res.status === 404);
  } finally {
    await ctx.cleanup();
  }
});

test('GET /api/events merges newly registered enabled games into legacy enabledGames', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-cal-upgrade-'));
  const publicDir = path.join(tmpDir, 'public');
  const dataDir = path.join(tmpDir, 'data');
  await fs.mkdir(publicDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'index.html'), '<h1>ok</h1>', 'utf8');
  await fs.writeFile(
    path.join(dataDir, 'user_state.json'),
    JSON.stringify({
      settings: { region: 'cn', enabledGames: ['hsr', 'legacy_removed'] },
      eventStates: { 'hsr:cn:ev1': { participated: true, claimed: true, note: '保留', muted: false } },
      dismissedReminders: {},
    }),
    'utf8',
  );

  const games = [
    { id: 'hsr', name: '星铁', shortName: '星铁', color: '#7c6cf0', region: 'cn', regions: ['cn'], enabled: true, sourceLabel: '测试' },
    { id: 'endfield', name: '终末地', shortName: '终末地', color: '#34b89a', region: 'cn', regions: ['cn'], enabled: true, sourceLabel: '测试' },
  ];

  const server = createAppServer({
    publicDir,
    dataDir,
    gamesProvider: () => games,
    adapterProvider: (id) => {
      const info = games.find((g) => g.id === id);
      if (!info) return null;
      return {
        info,
        fetchEvents: async (region) => ({
          version: '1.0',
          events: [{ id: `${id}:${region}:ev1`, gameId: id, region, title: `${id}活动`, category: 'event', startTime: null, endTime: null, isLongTerm: true, isManual: false }],
        }),
      };
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const body = await (await fetch(`${baseUrl}/api/events?region=cn`)).json();
    assert.deepEqual(body.meta.gameIds, ['hsr', 'endfield']);
    assert.equal(body.meta.errors.length, 0);
    assert.equal(body.events.length, 2);

    const state = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(state.eventStates['hsr:cn:ev1'].claimed, true);
    assert.equal(state.eventStates['hsr:cn:ev1'].note, '保留');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/codes caches results and falls back to cache on failure', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-cal-codes-'));
  const publicDir = path.join(tmpDir, 'public');
  const dataDir = path.join(tmpDir, 'data');
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'index.html'), '<h1>ok</h1>', 'utf8');

  let calls = 0;
  let shouldFail = false;
  const server = createAppServer({
    publicDir,
    dataDir,
    codesProvider: async ({ region }) => {
      calls += 1;
      if (shouldFail) {
        return {
          region,
          fetchedAt: new Date().toISOString(),
          totalCodes: 0,
          games: [
            { gameId: 'hsr', name: '崩坏：星穹铁道', shortName: '星铁', color: '#7c6cf0', region, codes: [], error: 'network down' },
            { gameId: 'genshin', name: '原神', shortName: '原神', color: '#2ea7d6', region, codes: [], error: 'network down' },
            { gameId: 'zzz', name: '绝区零', shortName: '绝区零', color: '#e69b27', region, codes: [], error: 'network down' },
          ],
        };
      }
      return {
        region,
        fetchedAt: new Date().toISOString(),
        totalCodes: 1,
        games: [
          { gameId: 'hsr', name: '崩坏：星穹铁道', shortName: '星铁', color: '#7c6cf0', region, codes: [], error: null },
          { gameId: 'genshin', name: '原神', shortName: '原神', color: '#2ea7d6', region, codes: [], error: null },
          { gameId: 'zzz', name: '绝区零', shortName: '绝区零', color: '#e69b27', region, codes: [{ code: 'LIVE35', rewards: ['菲林*300'] }], error: null },
        ],
      };
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const r1 = await (await fetch(`${baseUrl}/api/codes?region=cn`)).json();
    assert.equal(r1.totalCodes, 1);
    assert.equal(r1.fromCache, false);
    assert.equal(calls, 1);

    const r2 = await (await fetch(`${baseUrl}/api/codes?region=cn`)).json();
    assert.equal(r2.fromCache, true);
    assert.equal(calls, 1);

    shouldFail = true;
    const r3 = await (await fetch(`${baseUrl}/api/codes?region=cn&refresh=1`)).json();
    assert.equal(r3.totalCodes, 1);
    assert.equal(r3.stale, true);
    assert.equal(calls, 2);

    const r4 = await (await fetch(`${baseUrl}/api/codes?region=cn&game=zzz`)).json();
    assert.equal(r4.games.length, 1);
    assert.equal(r4.games[0].gameId, 'zzz');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
