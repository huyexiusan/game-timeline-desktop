/**
 * 构建 GitHub Pages 静态发布目录（默认 pages-dist/）。
 * - 复用现有 6 款游戏抓取/解析器与米家兑换码模块
 * - 复制 public/ 并向拷贝后的 index.html 注入 window.__GEC_STATIC_MODE__ = true（不改动源码）
 * - 生成 static-data/{games,events-cn,events-global,codes-cn,codes-global}.json 与 .nojekyll
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listGames, getGameAdapter } from '../src/games/index.mjs';
import { fetchHoyoCodes, HOYO_CODE_GAME_IDS } from '../src/codes/hoyoverse.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');

const outArgIdx = process.argv.indexOf('--out');
const outDir = outArgIdx !== -1 && process.argv[outArgIdx + 1]
  ? path.resolve(rootDir, process.argv[outArgIdx + 1])
  : path.join(rootDir, 'pages-dist');
const dataDir = path.join(outDir, 'static-data');

async function buildRegionEvents(games, region) {
  const results = await Promise.all(
    games.map(async (g) => {
      const adapter = getGameAdapter(g.id);
      if (!adapter) {
        return { gameId: g.id, events: [], version: null, source: null, errors: [`未知游戏 ID: ${g.id}`] };
      }
      try {
        const res = await adapter.fetchEvents(region, { timeoutMs: 20000 });
        return {
          gameId: g.id,
          events: Array.isArray(res.events) ? res.events : [],
          version: res.version || null,
          source: res.source || g.sourceLabel || '官方公告 API',
          warnings: Array.isArray(res.warnings) ? res.warnings : [],
          errors: [],
        };
      } catch (err) {
        return {
          gameId: g.id,
          events: [],
          version: null,
          source: g.sourceLabel || '官方公告 API',
          warnings: [],
          errors: [`${g.shortName || g.id}（${region === 'cn' ? '国服' : '国际服'}）实时拉取失败：${err?.message || err}`],
        };
      }
    })
  );

  const seen = new Set();
  const events = [];
  const versions = {};
  const errors = [];
  const sources = new Set();
  for (const r of results) {
    if (r.version) versions[r.gameId] = r.version;
    if (r.source) sources.add(r.source);
    if (r.errors?.length) errors.push(...r.errors);
    for (const ev of r.events) {
      if (!seen.has(ev.id)) {
        seen.add(ev.id);
        events.push(ev);
      }
    }
  }

  const fetchedAt = new Date().toISOString();
  console.log(
    `[pages] events:${region} total=${events.length} errors=${errors.length} | ` +
    results.map((r) => `${r.gameId}:${r.events.length}${r.errors.length ? '!' : ''}`).join(' ')
  );
  for (const e of errors) console.warn(`[pages]   warn: ${e}`);

  return {
    events,
    meta: {
      lastUpdated: fetchedAt,
      nextRefreshAt: null,
      fromCache: true,
      stale: false,
      staticMode: true,
      version: results.find((r) => r.version)?.version || null,
      versions,
      errors,
      source: [...sources].join(' / ') || '官方公开公告 API',
      autoRefreshMinutes: 30,
      region,
      gameIds: games.map((g) => g.id),
    },
  };
}

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else await fs.copyFile(from, to);
  }
}

async function main() {
  await fs.rm(outDir, { recursive: true, force: true });
  await copyDir(publicDir, outDir);
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf8');

  // 注入静态模式标记（仅改动构建产物 pages-dist/index.html，不改动 public/index.html）
  const htmlPath = path.join(outDir, 'index.html');
  const html = await fs.readFile(htmlPath, 'utf8');
  const marker = '<script>window.__GEC_STATIC_MODE__ = true;</script>\n  <script type="module">';
  if (!html.includes('<script type="module">')) {
    throw new Error('未能定位 index.html 中的 <script type="module">');
  }
  await fs.writeFile(htmlPath, html.replace('<script type="module">', marker), 'utf8');

  const games = listGames();
  await fs.writeFile(path.join(dataDir, 'games.json'), JSON.stringify({ games }), 'utf8');

  const [cnEvents, globalEvents, cnCodes, globalCodes] = await Promise.all([
    buildRegionEvents(games, 'cn'),
    buildRegionEvents(games, 'global'),
    fetchHoyoCodes({ region: 'cn', gameIds: HOYO_CODE_GAME_IDS }).catch((err) => ({
      region: 'cn',
      games: [],
      fetchedAt: new Date().toISOString(),
      totalCodes: 0,
      source: '米游社前瞻直播接口',
      error: err?.message || String(err),
    })),
    fetchHoyoCodes({ region: 'global', gameIds: HOYO_CODE_GAME_IDS }).catch((err) => ({
      region: 'global',
      games: [],
      fetchedAt: new Date().toISOString(),
      totalCodes: 0,
      source: 'ennead.cc / hoyo-codes.seria.moe',
      error: err?.message || String(err),
    })),
  ]);

  console.log(
    `[pages] codes:cn total=${cnCodes.totalCodes} (${(cnCodes.games || []).map((g) => `${g.gameId}:${g.codes?.length || 0}${g.error ? '!' : ''}`).join(' ')})`
  );
  console.log(
    `[pages] codes:global total=${globalCodes.totalCodes} (${(globalCodes.games || []).map((g) => `${g.gameId}:${g.codes?.length || 0}${g.error ? '!' : ''}`).join(' ')})`
  );

  await Promise.all([
    fs.writeFile(path.join(dataDir, 'events-cn.json'), JSON.stringify(cnEvents), 'utf8'),
    fs.writeFile(path.join(dataDir, 'events-global.json'), JSON.stringify(globalEvents), 'utf8'),
    fs.writeFile(path.join(dataDir, 'codes-cn.json'), JSON.stringify({ ...cnCodes, fromCache: true, stale: false, staticMode: true }), 'utf8'),
    fs.writeFile(path.join(dataDir, 'codes-global.json'), JSON.stringify({ ...globalCodes, fromCache: true, stale: false, staticMode: true }), 'utf8'),
  ]);

  const totalLiveEvents = cnEvents.events.length + globalEvents.events.length;
  console.log(`[pages] built -> ${outDir} (cn+global events=${totalLiveEvents})`);
  if (totalLiveEvents === 0) {
    throw new Error('双区服活动抓取结果均为空，中止发布以免覆盖线上页面');
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('[pages] build failed:', err);
    process.exit(1);
  });
