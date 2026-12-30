/**
 * 本地游戏活动日历 Web 服务器（Node.js 零外部依赖）
 * - 托管 public/ 静态资源
 * - 提供多游戏扩展 REST API（首批支持崩坏：星穹铁道国服/国际服实时官方公告）
 * - 内置服务端离线缓存、网络失败自动降级、定时自动刷新调度
 * - 持久化用户设置、活动已参加/已领奖标记、提醒忽略/稍后记录、手动活动 CRUD
 */
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSettingsPatch, validateManualEvent } from './src/schema.mjs';
import { createStorage } from './src/storage.mjs';
import { fetchHoyoCodes, HOYO_CODE_GAME_IDS } from './src/codes/hoyoverse.mjs';

const execFileAsync = promisify(execFile);
let cachedWinProxy = { checkedAt: 0, url: null };

function normalizeProxyUrl(raw) {
  if (!raw) return null;
  let val = String(raw).trim();
  if (!val) return null;
  if (val.includes('=')) {
    const parts = Object.fromEntries(
      val.split(';').map((p) => p.trim().split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k.toLowerCase(), v.trim()])
    );
    val = parts.https || parts.http || '';
  }
  if (!val) return null;
  if (!/^https?:\/\//i.test(val)) val = `http://${val}`;
  try {
    const u = new URL(val);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

async function resolveSystemProxyUrl() {
  const envProxy = normalizeProxyUrl(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
  );
  if (envProxy) return envProxy;
  if (process.platform !== 'win32') return null;
  if (Date.now() - cachedWinProxy.checkedAt < 60000) return cachedWinProxy.url;
  try {
    const { stdout } = await execFileAsync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { timeout: 3000, windowsHide: true }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(stdout);
    const match = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    const url = enabled && match ? normalizeProxyUrl(match[1]) : null;
    cachedWinProxy = { checkedAt: Date.now(), url };
    return url;
  } catch {
    cachedWinProxy = { checkedAt: Date.now(), url: null };
    return null;
  }
}

function httpsGetBufferViaProxy(targetUrl, proxyUrl, { headers = {}, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl);
    const proxy = new URL(proxyUrl);
    const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
    const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80));
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const connectReq = http.request({
      host: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      timeout: timeoutMs,
    });

    connectReq.on('timeout', () => {
      connectReq.destroy(new Error('Proxy CONNECT timeout'));
    });
    connectReq.on('error', fail);

    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return fail(new Error(`Proxy CONNECT HTTP ${res.statusCode}`));
      }
      const tlsSocket = tls.connect({ socket, servername: target.hostname });
      tlsSocket.on('error', fail);
      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: { ...headers, Host: target.host, Connection: 'close' },
          createConnection: () => tlsSocket,
          timeout: timeoutMs,
        },
        (apiRes) => {
          const chunks = [];
          apiRes.on('data', (c) => chunks.push(c));
          apiRes.on('end', () => {
            if (settled) return;
            const buffer = Buffer.concat(chunks);
            if ((apiRes.statusCode || 0) < 200 || (apiRes.statusCode || 0) >= 300) {
              return fail(new Error(`HTTP ${apiRes.statusCode}`));
            }
            settled = true;
            resolve({
              buffer,
              contentType: String(apiRes.headers['content-type'] || 'application/octet-stream').split(';')[0].trim(),
            });
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('Request timeout')));
      req.on('error', fail);
      req.end();
    });

    connectReq.end();
  });
}

async function fetchExternalBuffer(targetUrl, { headers = {}, timeoutMs = 15000 } = {}) {
  const proxyUrl = await resolveSystemProxyUrl();
  if (proxyUrl && targetUrl.startsWith('https://')) {
    try {
      return await httpsGetBufferViaProxy(targetUrl, proxyUrl, { headers, timeoutMs });
    } catch (err) {
      if (err?.code !== 'ECONNREFUSED') throw err;
    }
  }
  const resp = await fetch(targetUrl, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const arrBuf = await resp.arrayBuffer();
  return {
    buffer: Buffer.from(arrBuf),
    contentType: String(resp.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim(),
  };
}

async function fetchExternalJson(targetUrl, { headers = {}, timeoutMs = 10000 } = {}) {
  const { buffer } = await fetchExternalBuffer(targetUrl, { headers, timeoutMs });
  return JSON.parse(buffer.toString('utf8'));
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ics': 'text/calendar; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) {
      const err = new Error('请求体过大');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('JSON 格式无效');
    err.status = 400;
    throw err;
  }
}

function cacheKey(gameId, region) {
  return `${gameId}:${region}`;
}

let cachedRegistryPromise = null;
async function loadDefaultRegistry() {
  if (!cachedRegistryPromise) {
    cachedRegistryPromise = import('./src/games/index.mjs');
  }
  return cachedRegistryPromise;
}

export function createAppServer({
  publicDir = path.join(__dirname, 'public'),
  dataDir = path.join(__dirname, 'data'),
  gamesProvider = null,
  adapterProvider = null,
  codesProvider = null,
} = {}) {
  const storage = createStorage(dataDir);
  const wallpaperDir = path.join(dataDir, 'wallpapers');
  const wallpaperInflight = new Map();
  const inflight = new Map();
  const codesInflight = new Map();
  let refreshTimer = null;
  let lastNextRefreshAt = null;

  async function getGames() {
    if (gamesProvider) return gamesProvider();
    const reg = await loadDefaultRegistry();
    return reg.listGames();
  }

  async function getAdapter(gameId) {
    if (adapterProvider) return adapterProvider(gameId);
    const reg = await loadDefaultRegistry();
    return reg.getGameAdapter(gameId);
  }

  async function resolveAutoRefreshMinutes() {
    const state = await storage.loadState();
    return Number(state.settings.autoRefreshMinutes) || 0;
  }

  function resolveEffectiveGameIds(state, availableGames) {
    const defaultEnabled = availableGames.filter((g) => g.enabled).map((g) => g.id);
    const availableSet = new Set(availableGames.map((g) => g.id));
    const saved = Array.isArray(state?.settings?.enabledGames)
      ? state.settings.enabledGames.map((g) => String(g).trim()).filter((g) => g && (availableSet.size === 0 || availableSet.has(g)))
      : [];
    // 升级兼容：新注册且默认启用的游戏自动并入旧版 user_state.json 的 enabledGames
    const merged = [...new Set([...saved, ...defaultEnabled])];
    return merged.length > 0 ? merged : (availableGames[0]?.id ? [availableGames[0].id] : ['hsr']);
  }

  function scheduleNextAutoRefresh(minutes) {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    if (!minutes || minutes <= 0) {
      lastNextRefreshAt = null;
      return;
    }
    const delayMs = minutes * 60 * 1000;
    lastNextRefreshAt = new Date(Date.now() + delayMs).toISOString();
    refreshTimer = setTimeout(async () => {
      try {
        const state = await storage.loadState();
        const availableGames = await getGames();
        const region = state.settings.region || 'cn';
        const enabled = resolveEffectiveGameIds(state, availableGames);
        for (const gameId of enabled) {
          await fetchAndCacheGame(gameId, region, true);
        }
      } catch (err) {
        console.error('[auto-refresh] error:', err?.message || err);
      } finally {
        const nextMin = await resolveAutoRefreshMinutes().catch(() => 0);
        scheduleNextAutoRefresh(nextMin);
      }
    }, delayMs);
    if (refreshTimer.unref) refreshTimer.unref();
  }

  async function fetchAndCacheGame(gameId, region = 'cn', force = false) {
    const adapter = await getAdapter(gameId);
    if (!adapter) {
      return {
        events: [],
        lastUpdated: null,
        fromCache: false,
        stale: true,
        version: null,
        source: null,
        errors: [`未知游戏 ID: ${gameId}`],
      };
    }

    const key = cacheKey(gameId, region);
    const cached = await storage.getCacheEntry(key);
    const autoRefreshMinutes = await resolveAutoRefreshMinutes();
    const maxAgeMs = autoRefreshMinutes > 0 ? autoRefreshMinutes * 60 * 1000 : 30 * 60 * 1000;
    const cacheAgeMs = cached?.fetchedAt ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;

    if (!force && cached && cacheAgeMs < maxAgeMs) {
      return {
        events: cached.events || [],
        lastUpdated: cached.fetchedAt,
        fromCache: true,
        stale: false,
        version: cached.version || null,
        source: adapter.info.sourceLabel || '官方公告 API',
        errors: [],
      };
    }

    if (inflight.has(key)) {
      return inflight.get(key);
    }

    const task = (async () => {
      try {
        const result = await adapter.fetchEvents(region);
        const entry = {
          gameId,
          region,
          fetchedAt: new Date().toISOString(),
          version: result.version || null,
          warnings: result.warnings || [],
          source: result.source || adapter.info.sourceLabel || '官方公告 API',
          events: Array.isArray(result.events) ? result.events : [],
        };
        await storage.setCacheEntry(key, entry);
        return {
          events: entry.events,
          lastUpdated: entry.fetchedAt,
          fromCache: false,
          stale: false,
          version: entry.version,
          source: entry.source,
          errors: [],
        };
      } catch (err) {
        const msg = err?.message || String(err);
        if (cached) {
          return {
            events: cached.events || [],
            lastUpdated: cached.fetchedAt,
            fromCache: true,
            stale: true,
            version: cached.version || null,
            source: cached.source || adapter.info.sourceLabel || '官方公告 API',
            errors: [`实时拉取失败（${msg}），已回退到离线缓存`],
          };
        }
        return {
          events: [],
          lastUpdated: null,
          fromCache: false,
          stale: true,
          version: null,
          source: adapter.info.sourceLabel || '官方公告 API',
          errors: [`实时拉取失败（${msg}），且暂无本地离线缓存`],
        };
      } finally {
        inflight.delete(key);
      }
    })();

    inflight.set(key, task);
    return task;
  }

  async function buildEventsResponse({ gameParam, region, force = false }) {
    const state = await storage.loadState();
    const resolvedRegion = region === 'global' || region === 'cn' ? region : (state.settings.region || 'cn');
    const availableGames = await getGames();
    const gameIds = gameParam
      ? gameParam.split(',').map((g) => g.trim()).filter(Boolean)
      : resolveEffectiveGameIds(state, availableGames);

    const results = await Promise.all(
      gameIds.map(async (gid) => ({
        gameId: gid,
        ...(await fetchAndCacheGame(gid, resolvedRegion, force)),
      }))
    );

    const manualEvents = await storage.loadManualEvents();
    const filteredManual = manualEvents.filter(
      (ev) => gameIds.includes(ev.gameId) && (!ev.region || ev.region === resolvedRegion)
    );

    const mergedEvents = [];
    const seenIds = new Set();
    for (const r of results) {
      for (const ev of r.events) {
        if (!seenIds.has(ev.id)) {
          seenIds.add(ev.id);
          mergedEvents.push(ev);
        }
      }
    }
    for (const ev of filteredManual) {
      if (!seenIds.has(ev.id)) {
        seenIds.add(ev.id);
        mergedEvents.push(ev);
      }
    }

    const errors = results.flatMap((r) => r.errors || []);
    const timestamps = results.map((r) => r.lastUpdated).filter(Boolean).sort();
    const lastUpdated = timestamps.length > 0 ? timestamps[timestamps.length - 1] : null;
    const fromCache = results.length > 0 && results.every((r) => r.fromCache);
    const stale = results.some((r) => r.stale);
    const versions = {};
    for (const r of results) {
      if (r.version) versions[r.gameId] = r.version;
    }
    const version = results.find((r) => r.version)?.version || null;
    const sources = [...new Set(results.map((r) => r.source).filter(Boolean))];

    return {
      events: mergedEvents,
      meta: {
        lastUpdated,
        nextRefreshAt: lastNextRefreshAt,
        fromCache,
        stale,
        version,
        versions,
        errors,
        source: sources.join(' / ') || '米哈游官方公告 API',
        autoRefreshMinutes: Number(state.settings.autoRefreshMinutes) || 0,
        region: resolvedRegion,
        gameIds,
      },
    };
  }

  async function serveStatic(reqPath, res) {
    const cleanPath = decodeURIComponent(reqPath.split('?')[0]);
    let relPath = cleanPath === '/' ? '/index.html' : cleanPath;
    if (relPath.endsWith('/')) relPath += 'index.html';

    const resolved = path.resolve(publicDir, `.${relPath}`);
    const root = path.resolve(publicDir);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const data = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
      });
      res.end(data);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      throw err;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      // API Routes
      if (pathname === '/api/games' && method === 'GET') {
        return sendJson(res, 200, { games: await getGames() });
      }

      if (pathname === '/api/codes' && method === 'GET') {
        const regionParam = url.searchParams.get('region') || '';
        const state = await storage.loadState();
        const resolvedRegion = regionParam === 'global' || regionParam === 'cn' ? regionParam : (state.settings.region || 'cn');
        const force = url.searchParams.get('refresh') === '1';
        const gameParam = url.searchParams.get('game') || '';
        const requestedIds = gameParam
          ? gameParam.split(',').map((g) => g.trim()).filter((g) => HOYO_CODE_GAME_IDS.includes(g))
          : HOYO_CODE_GAME_IDS;
        const key = `codes:hoyo:${resolvedRegion}:v1`;
        const maxAgeMs = 10 * 60 * 1000;
        const cached = await storage.getCacheEntry(key);
        const cacheAgeMs = cached?.fetchedAt ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;

        const filterGames = (payload, extras = {}) => {
          const games = (payload.games || []).filter((g) => requestedIds.includes(g.gameId));
          return {
            region: resolvedRegion,
            games,
            totalCodes: games.reduce((sum, g) => sum + (g.codes?.length || 0), 0),
            fetchedAt: payload.fetchedAt || null,
            source: payload.source || (resolvedRegion === 'global' ? 'ennead.cc / hoyo-codes.seria.moe' : '米游社前瞻直播接口'),
            ...extras,
          };
        };

        if (!force && cached && Array.isArray(cached.games) && cacheAgeMs < maxAgeMs) {
          return sendJson(res, 200, filterGames(cached, { fromCache: true, stale: false }));
        }

        let task = codesInflight.get(key);
        if (!task) {
          task = (async () => {
            const fresh = codesProvider
              ? await codesProvider({ region: resolvedRegion, gameIds: HOYO_CODE_GAME_IDS })
              : await fetchHoyoCodes({
                  region: resolvedRegion,
                  gameIds: HOYO_CODE_GAME_IDS,
                  fetchGlobalJson: (u, opts) => fetchExternalJson(u, { headers: { 'User-Agent': 'GameEventCalendar/1.2' }, ...opts }),
                });
            const allFailed = Array.isArray(fresh.games) && fresh.games.length > 0 && fresh.games.every((g) => g.error);
            if (allFailed && cached && Array.isArray(cached.games)) {
              return { payload: cached, fromCache: true, stale: true, error: fresh.games.map((g) => `${g.shortName}: ${g.error}`).join('；') };
            }
            // 对单个失败的游戏优先保留旧缓存，避免瞬时波动清空可用码
            if (cached && Array.isArray(cached.games)) {
              const prevById = new Map(cached.games.map((g) => [g.gameId, g]));
              fresh.games = (fresh.games || []).map((g) => {
                if (g.error && prevById.has(g.gameId) && (prevById.get(g.gameId).codes?.length || 0) > 0) {
                  return { ...prevById.get(g.gameId), stale: true, error: `刷新失败（${g.error}），已显示上次缓存` };
                }
                return g;
              });
              fresh.totalCodes = fresh.games.reduce((sum, g) => sum + (g.codes?.length || 0), 0);
            }
            if (!allFailed) {
              await storage.setCacheEntry(key, fresh);
            }
            return { payload: fresh, fromCache: false, stale: allFailed };
          })().finally(() => {
            codesInflight.delete(key);
          });
          codesInflight.set(key, task);
        }

        const result = await task;
        return sendJson(res, 200, filterGames(result.payload, {
          fromCache: result.fromCache,
          stale: Boolean(result.stale),
          ...(result.error ? { error: result.error } : {}),
        }));
      }

      if (pathname === '/api/wallpapers' && method === 'GET') {
        const key = 'wallpapers:wallhaven:toplist:sfw:v2';
        const force = url.searchParams.get('refresh') === '1';
        const cached = await storage.getCacheEntry(key);
        const maxAgeMs = 6 * 60 * 60 * 1000;
        if (!force && cached && cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < maxAgeMs && Array.isArray(cached.items) && cached.items.length > 0) {
          return sendJson(res, 200, { wallpapers: cached.items, fromCache: true, source: 'Wallhaven SFW Toplist', fetchedAt: cached.fetchedAt });
        }
        try {
          const items = [];
          const seen = new Set();
          const pages = [1, 2, 3, 4, 5, 6];
          const results = await Promise.all(
            pages.map(async (p) => {
              const apiUrl = `https://wallhaven.cc/api/v1/search?categories=010&purity=100&sorting=toplist&topRange=1M&atleast=1920x1080&ratios=16x9,21x9&page=${p}`;
              return fetchExternalJson(apiUrl, {
                headers: { 'User-Agent': 'GameEventCalendar/1.0' },
                timeoutMs: 12000,
              });
            })
          );
          for (const data of results) {
            for (const w of data?.data || []) {
              if (w.purity !== 'sfw' || !w.path || seen.has(w.id)) continue;
              seen.add(w.id);
              const localUrl = `/api/wallpaper-img?id=${encodeURIComponent(w.id)}&url=${encodeURIComponent(w.path)}`;
              items.push({
                id: w.id,
                path: w.path,
                localUrl,
                thumb: w.thumbs?.large || w.thumbs?.small || w.path,
                resolution: w.resolution || '',
                fileType: w.file_type || '',
                fileSize: Number(w.file_size) || 0,
                favorites: w.favorites || 0,
                url: w.url || `https://wallhaven.cc/w/${w.id}`,
                source: w.source || '',
              });
            }
          }
          // 过滤超大未压缩 PNG（>3.5MB），避免代理环境下切换卡死
          const fastItems = items.filter((w) => !w.fileSize || w.fileSize <= 3.5 * 1024 * 1024);
          const picked = (fastItems.length >= 20 ? fastItems : items).slice(0, 100);
          const entry = { fetchedAt: new Date().toISOString(), items: picked };
          await storage.setCacheEntry(key, entry);
          return sendJson(res, 200, { wallpapers: picked, fromCache: false, source: 'Wallhaven SFW Toplist', fetchedAt: entry.fetchedAt });
        } catch (err) {
          if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
            return sendJson(res, 200, { wallpapers: cached.items, fromCache: true, stale: true, error: err?.message || String(err), source: 'Wallhaven SFW Toplist', fetchedAt: cached.fetchedAt });
          }
          return sendJson(res, 502, { wallpapers: [], error: err?.message || '壁纸拉取失败' });
        }
      }

      if (pathname === '/api/wallpaper-img' && method === 'GET') {
        const rawId = String(url.searchParams.get('id') || '').trim();
        const rawUrl = String(url.searchParams.get('url') || '').trim();
        if (!/^[a-z0-9]{4,16}$/i.test(rawId)) {
          return sendJson(res, 400, { error: '无效的壁纸 ID' });
        }
        let target;
        try {
          target = new URL(rawUrl);
        } catch {
          return sendJson(res, 400, { error: '无效的壁纸地址' });
        }
        if (target.protocol !== 'https:' || (target.hostname !== 'w.wallhaven.cc' && target.hostname !== 'th.wallhaven.cc')) {
          return sendJson(res, 403, { error: '不支持的壁纸来源' });
        }
        const extMatch = target.pathname.match(/\.(jpg|jpeg|png|webp)$/i);
        const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        const filePath = path.join(wallpaperDir, `${rawId}${ext}`);
        try {
          const buf = await fs.readFile(filePath);
          if (buf.length > 0) {
            res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=604800', 'X-Wallpaper-Cache': 'HIT' });
            res.end(buf);
            return;
          }
        } catch {
          // cache miss
        }
        try {
          let task = wallpaperInflight.get(filePath);
          if (!task) {
            task = (async () => {
              const { buffer } = await fetchExternalBuffer(target.toString(), {
                headers: { 'User-Agent': 'GameEventCalendar/1.0' },
                timeoutMs: 25000,
              });
              if (!buffer || buffer.length < 1024) throw new Error('图片内容为空或异常');
              await fs.mkdir(wallpaperDir, { recursive: true });
              const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
              await fs.writeFile(tmpPath, buffer);
              await fs.rename(tmpPath, filePath);
              const entries = await fs.readdir(wallpaperDir).catch(() => []);
              if (entries.length > 120) {
                const stats = await Promise.all(
                  entries.filter((n) => !n.endsWith('.tmp')).map(async (n) => {
                    const p = path.join(wallpaperDir, n);
                    const s = await fs.stat(p).catch(() => null);
                    return s ? { p, mtimeMs: s.mtimeMs } : null;
                  })
                );
                const sorted = stats.filter(Boolean).sort((a, b) => a.mtimeMs - b.mtimeMs);
                for (const old of sorted.slice(0, Math.max(0, sorted.length - 100))) {
                  await fs.unlink(old.p).catch(() => {});
                }
              }
              return buffer;
            })().finally(() => {
              wallpaperInflight.delete(filePath);
            });
            wallpaperInflight.set(filePath, task);
          }
          const buffer = await task;
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=604800', 'X-Wallpaper-Cache': 'MISS' });
          res.end(buffer);
          return;
        } catch (err) {
          return sendJson(res, 502, { error: err?.message || '壁纸图片加载失败' });
        }
      }

      if (pathname === '/favicon.ico' && method === 'GET') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        const gameParam = url.searchParams.get('game') || url.searchParams.get('games') || '';
        const region = url.searchParams.get('region') || '';
        const payload = await buildEventsResponse({ gameParam, region, force: false });
        return sendJson(res, 200, payload);
      }

      if (pathname === '/api/refresh' && method === 'POST') {
        const body = await readJsonBody(req);
        const gameParam = body.gameId || body.game || '';
        const region = body.region || '';
        const payload = await buildEventsResponse({ gameParam, region, force: true });
        const minutes = await resolveAutoRefreshMinutes();
        scheduleNextAutoRefresh(minutes);
        payload.meta.nextRefreshAt = lastNextRefreshAt;
        return sendJson(res, 200, payload);
      }

      if (pathname === '/api/state' && method === 'GET') {
        const state = await storage.loadState();
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/state/settings' && method === 'PUT') {
        const body = await readJsonBody(req);
        const patch = sanitizeSettingsPatch(body);
        const settings = await storage.updateSettings(patch);
        if (patch.autoRefreshMinutes !== undefined) {
          scheduleNextAutoRefresh(settings.autoRefreshMinutes);
        }
        return sendJson(res, 200, { settings, nextRefreshAt: lastNextRefreshAt });
      }

      const eventStateMatch = pathname.match(/^\/api\/state\/events\/(.+)$/);
      if (eventStateMatch && method === 'PUT') {
        const eventId = decodeURIComponent(eventStateMatch[1]);
        const body = await readJsonBody(req);
        const entry = await storage.updateEventState(eventId, body);
        return sendJson(res, 200, { eventId, state: entry });
      }

      if (pathname === '/api/state/reminders/dismiss' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body.key || typeof body.key !== 'string') {
          return sendJson(res, 400, { error: '缺少提醒 key' });
        }
        const dismissedReminders = await storage.dismissReminder(body.key, body.snoozeUntil || null);
        return sendJson(res, 200, { dismissedReminders });
      }

      if (pathname === '/api/manual-events' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = validateManualEvent(body);
        if (!result.valid) {
          return sendJson(res, 400, { errors: result.errors });
        }
        const list = await storage.loadManualEvents();
        list.push(result.event);
        await storage.saveManualEvents(list);
        return sendJson(res, 201, { event: result.event });
      }

      const manualMatch = pathname.match(/^\/api\/manual-events\/(.+)$/);
      if (manualMatch) {
        const id = decodeURIComponent(manualMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const list = await storage.loadManualEvents();
          const idx = list.findIndex((item) => item.id === id);
          if (idx === -1) return sendJson(res, 404, { error: '手动活动不存在' });
          const result = validateManualEvent({ ...list[idx], ...body }, id);
          if (!result.valid) {
            return sendJson(res, 400, { errors: result.errors });
          }
          list[idx] = result.event;
          await storage.saveManualEvents(list);
          return sendJson(res, 200, { event: result.event });
        }
        if (method === 'DELETE') {
          const list = await storage.loadManualEvents();
          const next = list.filter((item) => item.id !== id);
          if (next.length === list.length) {
            return sendJson(res, 404, { error: '手动活动不存在' });
          }
          await storage.saveManualEvents(next);
          return sendJson(res, 200, { ok: true });
        }
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API 不存在' });
      }

      await serveStatic(pathname, res);
    } catch (err) {
      const status = err?.status || 500;
      if (status >= 500) console.error('[server] error:', err);
      sendJson(res, status, { error: err?.message || '服务器内部错误' });
    }
  });

  const originalClose = server.close.bind(server);
  server.close = (cb) => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    return originalClose(cb);
  };

  server.initScheduler = async () => {
    const minutes = await resolveAutoRefreshMinutes();
    scheduleNextAutoRefresh(minutes);
  };

  return server;
}

// 仅在直接运行时启动监听
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT) || 3456;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.initScheduler().then(() => {
    server.listen(port, host, () => {
      console.log(`游戏活动日历已启动: http://${host}:${port}`);
    });
  });
}
