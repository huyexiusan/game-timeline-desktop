/**
 * 本地 JSON 文件持久化：离线活动缓存、用户偏好、活动完成/领奖标记、提醒忽略记录、手动活动。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SETTINGS } from './schema.mjs';

export function createStorage(dataDir) {
  const cacheFile = path.join(dataDir, 'cache.json');
  const stateFile = path.join(dataDir, 'user_state.json');
  const manualFile = path.join(dataDir, 'manual_events.json');

  async function ensureDir() {
    await fs.mkdir(dataDir, { recursive: true });
  }

  async function readJson(filePath, fallback) {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      if (err && err.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  const writeQueues = new Map();

  async function writeJson(filePath, value) {
    const prev = writeQueues.get(filePath) || Promise.resolve();
    const task = prev.catch(() => {}).then(async () => {
      await ensureDir();
      const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
      await fs.rename(tmp, filePath);
    });
    writeQueues.set(filePath, task);
    return task;
  }

  return {
    dataDir,

    async loadCache() {
      const data = await readJson(cacheFile, { entries: {} });
      if (!data || typeof data !== 'object' || typeof data.entries !== 'object') {
        return { entries: {} };
      }
      return data;
    },

    async getCacheEntry(key) {
      const cache = await this.loadCache();
      return cache.entries[key] || null;
    },

    async setCacheEntry(key, entry) {
      const cache = await this.loadCache();
      cache.entries[key] = entry;
      await writeJson(cacheFile, cache);
      return entry;
    },

    async loadState() {
      const raw = await readJson(stateFile, {});
      return {
        settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
        eventStates: raw.eventStates && typeof raw.eventStates === 'object' ? raw.eventStates : {},
        dismissedReminders:
          raw.dismissedReminders && typeof raw.dismissedReminders === 'object'
            ? raw.dismissedReminders
            : {},
      };
    },

    async saveState(state) {
      await writeJson(stateFile, state);
      return state;
    },

    async updateSettings(patch) {
      const state = await this.loadState();
      state.settings = { ...state.settings, ...patch };
      await this.saveState(state);
      return state.settings;
    },

    async updateEventState(eventId, patch) {
      const state = await this.loadState();
      const prev = state.eventStates[eventId] || {
        participated: false,
        claimed: false,
        note: '',
        muted: false,
      };
      const next = {
        participated: patch.participated !== undefined ? Boolean(patch.participated) : prev.participated,
        claimed: patch.claimed !== undefined ? Boolean(patch.claimed) : prev.claimed,
        note: patch.note !== undefined ? String(patch.note) : prev.note,
        muted: patch.muted !== undefined ? Boolean(patch.muted) : prev.muted,
        updatedAt: new Date().toISOString(),
      };
      state.eventStates[eventId] = next;
      await this.saveState(state);
      return next;
    },

    async dismissReminder(key, snoozeUntil = null) {
      const state = await this.loadState();
      state.dismissedReminders[key] = snoozeUntil || 'dismissed';
      await this.saveState(state);
      return state.dismissedReminders;
    },

    async loadManualEvents() {
      const data = await readJson(manualFile, []);
      return Array.isArray(data) ? data : [];
    },

    async saveManualEvents(events) {
      await writeJson(manualFile, events);
      return events;
    },
  };
}
