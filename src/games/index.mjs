/**
 * 多游戏注册表与适配器入口。
 * 首批接入「崩坏：星穹铁道」(hsr)，后续新增原神/绝区零/鸣潮等只需新增 games/<id>/ 并调用 registerGameAdapter。
 */
import { fetchHsrAnnouncements, buildHsrAnnouncementUrls } from './hsr/fetcher.mjs';
import { parseHsrAnnouncements } from './hsr/parser.mjs';
import { fetchGenshinAnnouncements, buildGenshinAnnouncementUrls } from './genshin/fetcher.mjs';
import { parseGenshinAnnouncements } from './genshin/parser.mjs';
import { fetchZzzAnnouncements, buildZzzAnnouncementUrls } from './zzz/fetcher.mjs';
import { parseZzzAnnouncements } from './zzz/parser.mjs';
import { fetchEndfieldAnnouncements, buildEndfieldAnnouncementUrls } from './endfield/fetcher.mjs';
import { parseEndfieldAnnouncements } from './endfield/parser.mjs';
import { fetchArknightsAnnouncements, buildArknightsAnnouncementUrls } from './arknights/fetcher.mjs';
import { parseArknightsAnnouncements } from './arknights/parser.mjs';
import { fetchSilverPalaceAnnouncements, buildSilverPalaceAnnouncementUrls } from './silverpalace/fetcher.mjs';
import { parseSilverPalaceAnnouncements } from './silverpalace/parser.mjs';
import { fetchWuwaAnnouncements, buildWuwaAnnouncementUrls } from './wuwa/fetcher.mjs';
import { parseWuwaAnnouncements } from './wuwa/parser.mjs';

const _registry = new Map();
const _adapters = new Map();

/**
 * 注册游戏信息与数据适配器。
 * @param {object} info - GameInfo 元数据
 * @param {object} adapter - 包含 fetchEvents(region, options) 的适配器对象
 */
export function registerGameAdapter(info, adapter) {
  if (!info || !info.id) {
    throw new Error('游戏注册失败：缺少 id');
  }
  if (!adapter || typeof adapter.fetchEvents !== 'function') {
    throw new Error(`游戏 ${info.id} 注册失败：缺少 fetchEvents 方法`);
  }
  const frozenInfo = Object.freeze({
    ...info,
    regions: Object.freeze([...(info.regions || [info.region || 'cn'])]),
  });
  _registry.set(frozenInfo.id, frozenInfo);
  _adapters.set(frozenInfo.id, Object.freeze({ ...adapter, info: frozenInfo }));
}

registerGameAdapter(
  {
    id: 'hsr',
    name: '崩坏：星穹铁道',
    shortName: '星铁',
    color: '#7c6cf0',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '米哈游官方公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildHsrAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchHsrAnnouncements(normalizedRegion, options);
      const parsed = parseHsrAnnouncements({
        listData: raw.listData,
        contentData: raw.contentData,
        region: normalizedRegion,
      });
      return {
        gameId: 'hsr',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'genshin',
    name: '原神',
    shortName: '原神',
    color: '#2ea7d6',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '米哈游官方公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildGenshinAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchGenshinAnnouncements(normalizedRegion, options);
      const parsed = parseGenshinAnnouncements({
        listData: raw.listData,
        contentData: raw.contentData,
        region: normalizedRegion,
      });
      return {
        gameId: 'genshin',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'zzz',
    name: '绝区零',
    shortName: '绝区零',
    color: '#e69b27',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '米哈游官方公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildZzzAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchZzzAnnouncements(normalizedRegion, options);
      const parsed = parseZzzAnnouncements({
        listData: raw.listData,
        contentData: raw.contentData,
        region: normalizedRegion,
      });
      return {
        gameId: 'zzz',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'endfield',
    name: '明日方舟：终末地',
    shortName: '终末地',
    color: '#34b89a',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '鹰角网络官方公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildEndfieldAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchEndfieldAnnouncements(normalizedRegion, options);
      const parsed = parseEndfieldAnnouncements({
        listData: raw.listData,
        region: normalizedRegion,
      });
      return {
        gameId: 'endfield',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'arknights',
    name: '明日方舟',
    shortName: '明日方舟',
    color: '#e05b5b',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '鹰角网络官网公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildArknightsAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchArknightsAnnouncements(normalizedRegion, options);
      const parsed = parseArknightsAnnouncements({
        items: raw.items,
        region: normalizedRegion,
        warnings: raw.warnings,
      });
      return {
        gameId: 'arknights',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'silverpalace',
    name: '白银之城',
    shortName: '白银之城',
    color: '#b4c2d8',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '乐元素 / Elementa 官方公告 API',
  },
  {
    getUrls(region = 'cn') {
      return buildSilverPalaceAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchSilverPalaceAnnouncements(normalizedRegion, options);
      const parsed = parseSilverPalaceAnnouncements({
        listData: raw.listData,
        contentData: raw.contentData,
        region: normalizedRegion,
        warnings: raw.warnings,
      });
      return {
        gameId: 'silverpalace',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

registerGameAdapter(
  {
    id: 'wuwa',
    name: '鸣潮',
    shortName: '鸣潮',
    color: '#6fc07a',
    region: 'cn',
    regions: ['cn', 'global'],
    enabled: true,
    sourceLabel: '库洛官方公告与 Wiki API',
  },
  {
    getUrls(region = 'cn') {
      return buildWuwaAnnouncementUrls(region);
    },
    async fetchEvents(region = 'cn', options = {}) {
      const normalizedRegion = region === 'global' ? 'global' : 'cn';
      const raw = await fetchWuwaAnnouncements(normalizedRegion, options);
      const parsed = parseWuwaAnnouncements({
        articles: raw.articles,
        wikiData: raw.wikiData,
        hdMedia: raw.hdMedia,
        region: normalizedRegion,
        warnings: raw.warnings,
      });
      return {
        gameId: 'wuwa',
        region: normalizedRegion,
        version: parsed.version,
        events: parsed.events,
        warnings: parsed.warnings,
        fetchedAt: raw.fetchedAt,
        sourceUrl: raw.sourceUrl,
      };
    },
  },
);

/**
 * 游戏注册表（只读 Map，key 为 gameId，value 为 GameInfo）。
 */
export const GAME_REGISTRY = _registry;

/**
 * 返回所有已注册游戏信息列表。
 */
export function listGames() {
  return [..._registry.values()];
}

/**
 * 根据 gameId 获取适配器 { info, fetchEvents(region, options) }。
 */
export function getGameAdapter(gameId) {
  const adapter = _adapters.get(gameId);
  if (!adapter) {
    throw new Error(`不支持的游戏 ID：${gameId}`);
  }
  return adapter;
}
