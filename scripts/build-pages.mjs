/**
 * 构建 GitHub Pages 静态发布目录（默认 pages-dist/）。
 * - 复用现有 6 款游戏抓取/解析器与米家兑换码模块
 * - 内置指数退避重试（防海外机房瞬时 fetch failed / 超时）
 * - 支持读取上一版线上静态 JSON 作为按游戏粒度的回退缓存，避免个别接口波动清空该游戏活动
 * - 复制 public/ 并向拷贝后的 index.html 注入 window.__GEC_STATIC_MODE__ = true（不改动源码）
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
const fallbackBaseUrl = process.env.PAGES_FALLBACK_BASE_URL || 'https://huyexiusan.github.io/game-timeline-desktop/static-data';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fmtErr(err) {
  const msg = err?.message || String(err);
  const cause = err?.cause?.code || err?.cause?.message || '';
  return cause ? `${msg} [${cause}]` : msg;
}

async function withRetry(fn, { attempts = 3, baseDelayMs = 1500, label = '' } = {}) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn(i);
    } catch (err) {
      lastErr = err;
      if (i < attempts) {
        const wait = baseDelayMs * i;
        console.warn(`[pages] retry ${i}/${attempts - 1} for ${label} after ${wait}ms (${fmtErr(err)})`);
        await sleep(wait);
      }
    }
  }
  throw lastErr;
}

async function loadPreviousJson(fileName) {
  try {
    const resp = await fetch(`${fallbackBaseUrl}/${fileName}?t=${Date.now()}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

async function buildRegionEvents(games, region, prevPayload) {
  const prevEventsByGame = new Map();
  for (const ev of prevPayload?.events || []) {
    if (!prevEventsByGame.has(ev.gameId)) prevEventsByGame.set(ev.gameId, []);
    prevEventsByGame.get(ev.gameId).push(ev);
  }
  const prevVersions = prevPayload?.meta?.versions || {};

  // 逐个拉取并内置重试，降低海外机房并发打向同一域名时的瞬时抖动
  const results = [];
  for (const g of games) {
    const adapter = getGameAdapter(g.id);
    if (!adapter) {
      results.push({ gameId: g.id, events: [], version: null, source: null, errors: [`未知游戏 ID: ${g.id}`] });
      continue;
    }
    try {
      const res = await withRetry(
        () => adapter.fetchEvents(region, { timeoutMs: 25000 }),
        { attempts: 3, baseDelayMs: 1800, label: `${g.id}:${region}` }
      );
      results.push({
        gameId: g.id,
        events: Array.isArray(res.events) ? res.events : [],
        version: res.version || null,
        source: res.source || g.sourceLabel || '官方公告 API',
        warnings: Array.isArray(res.warnings) ? res.warnings : [],
        errors: [],
      });
    } catch (err) {
      const cachedEvents = prevEventsByGame.get(g.id) || [];
      if (cachedEvents.length > 0) {
        results.push({
          gameId: g.id,
          events: cachedEvents,
          version: prevVersions[g.id] || null,
          source: g.sourceLabel || '官方公告 API',
          warnings: [],
          errors: [`${g.shortName || g.id}（${region === 'cn' ? '国服' : '国际服'}）本轮刷新失败，已沿用上一份缓存（${fmtErr(err)}）`],
        });
      } else {
        results.push({
          gameId: g.id,
          events: [],
          version: null,
          source: g.sourceLabel || '官方公告 API',
          warnings: [],
          errors: [`${g.shortName || g.id}（${region === 'cn' ? '国服' : '国际服'}）实时拉取失败：${fmtErr(err)}`],
        });
      }
    }
  }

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

async function buildRegionCodes(region, prevPayload) {
  const prevByGame = new Map((prevPayload?.games || []).map((g) => [g.gameId, g]));
  let fresh;
  try {
    fresh = await fetchHoyoCodes({ region, gameIds: HOYO_CODE_GAME_IDS });
  } catch (err) {
    fresh = {
      region,
      games: [],
      fetchedAt: new Date().toISOString(),
      totalCodes: 0,
      source: region === 'global' ? 'ennead.cc / hoyo-codes.seria.moe' : '米游社前瞻直播接口',
      error: err?.message || String(err),
    };
  }
  if (Array.isArray(fresh.games) && prevByGame.size > 0) {
    fresh.games = fresh.games.map((g) => {
      const prev = prevByGame.get(g.gameId);
      if (g.error && prev && !prev.error && Array.isArray(prev.codes) && prev.codes.length > 0) {
        return { ...prev, note: prev.note || '本轮刷新失败，已沿用上一份缓存' };
      }
      return g;
    });
    fresh.totalCodes = fresh.games.reduce((sum, g) => sum + (g.codes?.length || 0), 0);
  }
  console.log(
    `[pages] codes:${region} total=${fresh.totalCodes} (${(fresh.games || []).map((g) => `${g.gameId}:${g.codes?.length || 0}${g.error ? '!' : ''}`).join(' ')})`
  );
  return { ...fresh, fromCache: true, stale: false, staticMode: true };
}

async function buildWallpapers(prevPayload) {
  const prevItems = Array.isArray(prevPayload?.wallpapers) ? prevPayload.wallpapers : [];
  try {
    const items = [];
    const seen = new Set();
    // 顺序抓取 6 页并内置重试；单页失败仅记录警告，不丢弃其它页已抓取结果
    let pageFailures = 0;
    for (let p = 1; p <= 6; p++) {
      const apiUrl = `https://wallhaven.cc/api/v1/search?categories=010&purity=100&sorting=toplist&topRange=1M&atleast=1920x1080&ratios=16x9,21x9&page=${p}`;
      let data = null;
      try {
        data = await withRetry(
          async () => {
            const resp = await fetch(apiUrl, {
              headers: { 'User-Agent': 'GameEventCalendar/1.0' },
              signal: AbortSignal.timeout(12000),
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return resp.json();
          },
          { attempts: 2, baseDelayMs: 1200, label: `wallhaven:p${p}` }
        );
      } catch (err) {
        pageFailures++;
        console.warn(`[pages] wallpapers page ${p} failed (${fmtErr(err)}), continuing`);
        continue;
      }
      for (const w of data?.data || []) {
        if (w.purity !== 'sfw' || !w.path || seen.has(w.id)) continue;
        seen.add(w.id);
        items.push({
          id: w.id,
          path: w.path,
          thumb: w.thumbs?.large || w.thumbs?.small || w.path,
          resolution: w.resolution || '',
          fileType: w.file_type || '',
          fileSize: Number(w.file_size) || 0,
          favorites: w.favorites || 0,
          url: w.url || `https://wallhaven.cc/w/${w.id}`,
          source: w.source || '',
        });
      }
      if (p < 6) await sleep(300);
    }
    const fastItems = items.filter((w) => !w.fileSize || w.fileSize <= 3.5 * 1024 * 1024);
    const picked = (fastItems.length >= 20 ? fastItems : items).slice(0, 100);
    if (picked.length === 0 && prevItems.length > 0) {
      console.warn(`[pages] wallpapers empty, reusing ${prevItems.length} cached items`);
      return { ...prevPayload, fromCache: true, stale: true, staticMode: true };
    }
    const fetchedAt = new Date().toISOString();
    console.log(`[pages] wallpapers total=${picked.length} pageFailures=${pageFailures}`);
    return { wallpapers: picked, fromCache: true, stale: pageFailures > 0, staticMode: true, source: 'Wallhaven SFW Toplist', fetchedAt };
  } catch (err) {
    console.warn(`[pages] wallpapers fetch failed (${fmtErr(err)}), fallback=${prevItems.length}`);
    return {
      wallpapers: prevItems,
      fromCache: true,
      stale: prevItems.length > 0,
      staticMode: true,
      source: 'Wallhaven SFW Toplist',
      fetchedAt: prevPayload?.fetchedAt || new Date().toISOString(),
      error: fmtErr(err),
    };
  }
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

  const htmlPath = path.join(outDir, 'index.html');
  const html = await fs.readFile(htmlPath, 'utf8');
  const marker = '<script>window.__GEC_STATIC_MODE__ = true;</script>\n  <script type="module">';
  if (!html.includes('<script type="module">')) {
    throw new Error('未能定位 index.html 中的 <script type="module">');
  }
  await fs.writeFile(htmlPath, html.replace('<script type="module">', marker), 'utf8');

  const games = listGames();
  await fs.writeFile(path.join(dataDir, 'games.json'), JSON.stringify({ games }), 'utf8');

  const [prevCnEv, prevGlEv, prevCnCd, prevGlCd, prevWp] = await Promise.all([
    loadPreviousJson('events-cn.json'),
    loadPreviousJson('events-global.json'),
    loadPreviousJson('codes-cn.json'),
    loadPreviousJson('codes-global.json'),
    loadPreviousJson('wallpapers.json'),
  ]);

  const [cnEvents, globalEvents, cnCodes, globalCodes, wallpapers] = await Promise.all([
    buildRegionEvents(games, 'cn', prevCnEv),
    buildRegionEvents(games, 'global', prevGlEv),
    buildRegionCodes('cn', prevCnCd),
    buildRegionCodes('global', prevGlCd),
    buildWallpapers(prevWp),
  ]);

  await Promise.all([
    fs.writeFile(path.join(dataDir, 'events-cn.json'), JSON.stringify(cnEvents), 'utf8'),
    fs.writeFile(path.join(dataDir, 'events-global.json'), JSON.stringify(globalEvents), 'utf8'),
    fs.writeFile(path.join(dataDir, 'codes-cn.json'), JSON.stringify(cnCodes), 'utf8'),
    fs.writeFile(path.join(dataDir, 'codes-global.json'), JSON.stringify(globalCodes), 'utf8'),
    fs.writeFile(path.join(dataDir, 'wallpapers.json'), JSON.stringify(wallpapers), 'utf8'),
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
