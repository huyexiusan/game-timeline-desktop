import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORIES,
  getCategoryMeta,
  parseDate,
  getEventStatus,
  formatDuration,
  formatDateShort,
  formatDateDay,
  formatDateTimeFull,
  startOfDay,
  addDays,
  diffDays,
  isSameDay,
  escapeHtml,
  getEventProgress,
} from '../public/js/utils.js';

import {
  evaluateReminders,
  requestNotificationPermission,
  sendBrowserNotification,
} from '../public/js/notifications.js';

import { generateICS } from '../public/js/ics.js';

import { CATEGORIES as SCHEMA_CATEGORIES } from '../src/schema.mjs';

const HOUR = 3_600_000;
const DAY = 86_400_000;

describe('utils.js', () => {
  it('CATEGORIES matches src/schema.mjs exactly', () => {
    assert.deepEqual(CATEGORIES, SCHEMA_CATEGORIES);
    assert.deepEqual(getCategoryMeta('banner'), SCHEMA_CATEGORIES.banner);
    assert.deepEqual(getCategoryMeta('nonexistent'), SCHEMA_CATEGORIES.other);
  });

  it('parseDate handles valid, empty, and invalid values', () => {
    assert.equal(parseDate(''), null);
    assert.equal(parseDate(null), null);
    assert.equal(parseDate('not-a-date'), null);
    const d = parseDate('2026-12-23T06:00:00+08:00');
    assert.ok(d instanceof Date);
    assert.equal(d.toISOString(), '2026-12-22T22:00:00.000Z');
  });

  it('getEventStatus covers all five states', () => {
    const now = Date.parse('2026-12-25T12:00:00Z');
    assert.equal(getEventStatus({ isLongTerm: true }, now), 'permanent');
    assert.equal(getEventStatus({ startTime: '2026-12-20T00:00:00Z', endTime: null }, now), 'permanent');
    assert.equal(
      getEventStatus({ startTime: '2026-12-26T00:00:00Z', endTime: '2026-12-30T00:00:00Z' }, now),
      'upcoming',
    );
    assert.equal(
      getEventStatus({ startTime: '2026-12-20T00:00:00Z', endTime: '2026-12-27T00:00:00Z' }, now, 72),
      'ending_soon',
    );
    assert.equal(
      getEventStatus({ startTime: '2026-12-20T00:00:00Z', endTime: '2026-12-31T00:00:00Z' }, now, 72),
      'active',
    );
    assert.equal(
      getEventStatus({ startTime: '2026-12-10T00:00:00Z', endTime: '2026-12-25T11:00:00Z' }, now),
      'ended',
    );
  });

  it('formatDuration formats Chinese countdown strings', () => {
    assert.equal(formatDuration(2 * DAY + 5 * HOUR), '2天 5小时');
    assert.equal(formatDuration(3 * DAY), '3天');
    assert.equal(formatDuration(3 * HOUR + 20 * 60_000), '3小时 20分钟');
    assert.equal(formatDuration(45 * 60_000), '45分钟');
    assert.equal(formatDuration(30_000), '<1分钟');
    assert.equal(formatDuration(0), '已结束');
    assert.equal(formatDuration(-5000), '已结束');
  });

  it('date formatting helpers match expected local patterns', () => {
    const local = new Date(2026, 11, 23, 6, 5, 0);
    assert.equal(formatDateShort(local), '12/23 06:05');
    assert.equal(formatDateDay(local), '2026-12-23');
    assert.equal(formatDateTimeFull(local), '2026-12-23 06:05');
    assert.equal(formatDateShort('bad'), '');
  });

  it('startOfDay, addDays, diffDays, isSameDay do not mutate inputs', () => {
    const orig = new Date(2026, 11, 23, 14, 30, 15);
    const origMs = orig.getTime();
    const sod = startOfDay(orig);
    assert.equal(orig.getTime(), origMs);
    assert.equal(sod.getHours(), 0);
    assert.equal(sod.getMinutes(), 0);
    assert.equal(sod.getSeconds(), 0);

    const plus3 = addDays(orig, 3);
    assert.equal(orig.getTime(), origMs);
    assert.equal(formatDateDay(plus3), '2026-12-26');
    assert.equal(diffDays(plus3, orig), 3);
    assert.equal(diffDays(orig, plus3), -3);
    assert.equal(isSameDay(orig, sod), true);
    assert.equal(isSameDay(orig, plus3), false);
  });

  it('escapeHtml escapes all five HTML special characters', () => {
    assert.equal(
      escapeHtml(`<a href="x" data-k='y'>&</a>`),
      '&lt;a href=&quot;x&quot; data-k=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
    assert.equal(escapeHtml(null), '');
  });

  it('getEventProgress clamps to 0..100 and returns null if incomplete', () => {
    const start = '2026-12-20T00:00:00Z';
    const end = '2026-12-30T00:00:00Z';
    assert.equal(getEventProgress({ startTime: start, endTime: null }), null);
    assert.equal(getEventProgress({ startTime: null, endTime: end }), null);
    assert.equal(getEventProgress({ startTime: start, endTime: end }, Date.parse('2026-12-19T00:00:00Z')), 0);
    assert.equal(getEventProgress({ startTime: start, endTime: end }, Date.parse('2026-12-25T00:00:00Z')), 50);
    assert.equal(getEventProgress({ startTime: start, endTime: end }, Date.parse('2027-01-01T00:00:00Z')), 100);
  });
});

describe('notifications.js', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const settings = { remindBeforeStartHours: 24, remindBeforeEndHours: 24 };

  const events = [
    {
      id: 'ev-end-urgent',
      title: '急需领奖活动',
      category: 'event',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-25T18:00:00Z', // 6h left
      rewards: '星琼x500',
    },
    {
      id: 'ev-start-soon',
      title: '即将开启卡池',
      category: 'banner',
      startTime: '2026-12-26T00:00:00Z', // 12h ahead
      endTime: '2027-01-10T00:00:00Z',
    },
    {
      id: 'ev-end-claimed',
      title: '已领奖活动',
      category: 'login',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-25T16:00:00Z', // 4h left, claimed
    },
    {
      id: 'ev-muted',
      title: '已静音活动',
      category: 'event',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-25T15:00:00Z', // 3h left, muted
    },
    {
      id: 'ev-long',
      title: '常驻玩法',
      category: 'other',
      isLongTerm: true,
      startTime: '2026-12-25T14:00:00Z',
      endTime: '2026-12-25T20:00:00Z',
    },
    {
      id: 'ev-dismissed',
      title: '已忽略活动',
      category: 'event',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-25T20:00:00Z', // 8h left
    },
    {
      id: 'ev-snoozed',
      title: '已延后活动',
      category: 'event',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-25T22:00:00Z', // 10h left
    },
    {
      id: 'ev-snooze-expired',
      title: '延后已过期活动',
      category: 'event',
      startTime: '2026-12-20T00:00:00Z',
      endTime: '2026-12-26T08:00:00Z', // 20h left
    },
    {
      id: 'ev-far',
      title: '超出阈值活动',
      category: 'event',
      startTime: '2026-12-28T00:00:00Z', // 60h ahead
      endTime: '2027-01-10T00:00:00Z',
    },
  ];

  it('filters muted, claimed, longTerm, dismissed, snoozed, and out-of-window events, then sorts by remainingMs', () => {
    const eventStates = {
      'ev-end-claimed': { claimed: true },
      'ev-muted': { muted: true },
    };
    const dismissedReminders = {
      'ev-dismissed:end:2026-12-25T20:00:00Z': 'dismissed',
      'ev-snoozed:end:2026-12-25T22:00:00Z': new Date(now + HOUR).toISOString(),
      'ev-snooze-expired:end:2026-12-26T08:00:00Z': new Date(now - 60_000).toISOString(),
    };

    const result = evaluateReminders(events, eventStates, settings, dismissedReminders, now);
    assert.deepEqual(
      result.map((r) => r.eventId),
      ['ev-end-urgent', 'ev-start-soon', 'ev-snooze-expired'],
    );
    assert.equal(result[0].type, 'ending_soon');
    assert.equal(result[0].urgency, 'high');
    assert.equal(result[0].key, 'ev-end-urgent:end:2026-12-25T18:00:00Z');
    assert.ok(result[0].body.includes('星琼x500'));

    assert.equal(result[1].type, 'starting_soon');
    assert.equal(result[1].urgency, 'medium');
    assert.equal(result[1].key, 'ev-start-soon:start:2026-12-26T00:00:00Z');

    assert.equal(result[2].type, 'ending_soon');
    assert.equal(result[2].urgency, 'medium');
  });

  it('handles zero thresholds and missing Notification API safely', async () => {
    const none = evaluateReminders(
      events,
      {},
      { remindBeforeStartHours: 0, remindBeforeEndHours: 0 },
      {},
      now,
    );
    assert.equal(none.length, 0);

    const orig = globalThis.Notification;
    delete globalThis.Notification;
    try {
      assert.equal(await requestNotificationPermission(), 'unsupported');
      assert.equal(sendBrowserNotification('t', 'b'), false);
    } finally {
      if (orig !== undefined) globalThis.Notification = orig;
    }
  });
});

describe('ics.js', () => {
  it('generates RFC 5545 compliant ICS with CRLF, escaping, UTC times, and UTF-8 folding', () => {
    const longDesc = '这是一段很长的中文活动说明用于测试UTF-8字节长度折行，确保不会把一个汉字从中间切开；同时包含,逗号;分号\\反斜杠\n和第二行内容。';
    const ics = generateICS(
      [
        {
          id: 'hsr:event 1/alpha',
          gameId: 'hsr',
          title: '版本前瞻,特别节目;回顾\\测试',
          category: 'version',
          startTime: '2026-12-23T06:00:00+08:00',
          endTime: '2026-12-23T08:00:00+08:00',
          subtitle: '3.0 新版本',
          rewards: '星琼x300',
          description: longDesc,
          sourceUrl: 'https://bbs.mihoyo.com/sr/',
        },
        {
          id: 'hsr:no-date',
          gameId: 'hsr',
          title: '无日期活动',
          category: 'other',
        },
      ],
      [{ id: 'hsr', name: '崩坏：星穹铁道', shortName: '星铁' }],
      { dtstamp: '2026-12-20T00:00:00Z' },
    );

    assert.ok(ics.endsWith('\r\n'));
    const rawLines = ics.split('\r\n');
    // No bare LF anywhere
    assert.equal(ics.replaceAll('\r\n', '').includes('\n'), false);

    // Every physical line fits in 75 UTF-8 octets
    const enc = new TextEncoder();
    for (const line of rawLines) {
      assert.ok(enc.encode(line).length <= 75, `Line exceeded 75 bytes: ${line}`);
    }

    // Unfold for content assertions
    const unfolded = ics.replaceAll('\r\n ', '');
    assert.ok(unfolded.includes('BEGIN:VCALENDAR\r\n'));
    assert.ok(unfolded.includes('END:VCALENDAR\r\n'));
    assert.ok(unfolded.includes('PRODID:-//GameEventCalendar//CN\r\n'));
    assert.ok(unfolded.includes('UID:hsr-event-1-alpha@game-event-calendar.local\r\n'));
    assert.ok(unfolded.includes('DTSTAMP:20261220T000000Z\r\n'));
    assert.ok(unfolded.includes('DTSTART:20261222T220000Z\r\n'));
    assert.ok(unfolded.includes('DTEND:20261223T000000Z\r\n'));
    assert.ok(unfolded.includes('SUMMARY:[星铁] 版本前瞻\\,特别节目\\;回顾\\\\测试\r\n'));
    assert.ok(unfolded.includes('CATEGORIES:星铁,版本/维护\r\n'));
    assert.ok(unfolded.includes('STATUS:CONFIRMED\r\n'));
    assert.ok(unfolded.includes('URL:https://bbs.mihoyo.com/sr/\r\n'));
    assert.ok(unfolded.includes('奖励：星琼x300\\n'));
    assert.ok(unfolded.includes('\\,逗号\\;分号\\\\反斜杠\\n和第二行内容。'));
    assert.equal(unfolded.includes('无日期活动'), false);
  });
});
