import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripCodeHtml,
  extractActIds,
  parseMiyoliveCodes,
  mergeGlobalCodes,
  fetchHoyoCodes,
  HOYO_GAME_CONFIGS,
} from '../src/codes/hoyoverse.mjs';

test('stripCodeHtml removes tags, decodes entities, and strips emoji', () => {
  const html = '<p><span>菲林</span><span>*300</span></p><p>丁尼*30000 &amp; 经验 🎉</p>';
  assert.deepEqual(stripCodeHtml(html), ['菲林*300', '丁尼*30000 & 经验']);
});

test('extractActIds prioritizes live/index.html links over generic discussion posts', () => {
  const home = {
    data: {
      navigator: [
        { name: '签到', app_path: 'https://act.mihoyo.com/bbs/event/signin/zzz/e202406242138391.html?act_id=e202406242138391' },
        { name: '3.5前瞻', app_path: 'https://webstatic.mihoyo.com/bbs/event/live/index.html?act_id=ea202612281150098986&game_biz=nap' },
      ],
    },
  };
  const instant = {
    data: {
      list: [
        { post: { post: { subject: '【已开奖】3.4前瞻讨论活动' }, link: 'https://x?act_id=ea202611011200001111' } },
        { post: { post: { subject: '3.5前瞻特别节目预约' }, link: 'https://x?act_id=ea202612271000002222' } },
      ],
    },
  };
  assert.deepEqual(extractActIds(home, instant), ['ea202612281150098986', 'ea202612271000002222']);
});

test('parseMiyoliveCodes parses live ZZZ shape and handles ended act_id', () => {
  const indexJson = {
    retcode: 0,
    data: { live: { title: '《绝区零》3.5版本前瞻特别节目', is_end: true, code_ver: '30c25c' } },
  };
  const refreshJson = {
    retcode: 0,
    data: {
      code_list: [
        {
          title: '<p>菲林*300</p><p>丁尼*30000</p>',
          code: 'saixiliya0113',
          to_get_time: '1798633490',
        },
        {
          title: '<p>重复码</p>',
          code: 'SAIXILIYA0113',
          to_get_time: '1798633491',
        },
      ],
    },
  };
  const parsed = parseMiyoliveCodes(indexJson, refreshJson, 'ea202612281150098986');
  assert.equal(parsed.active, true);
  assert.equal(parsed.codes.length, 1);
  assert.equal(parsed.codes[0].code, 'saixiliya0113');
  assert.deepEqual(parsed.codes[0].rewards, ['菲林*300', '丁尼*30000']);
  assert.equal(parsed.codes[0].sourceLabel, '《绝区零》3.5版本前瞻特别节目');
  assert.ok(parsed.codes[0].issuedAt.endsWith('Z'));

  const ended = parseMiyoliveCodes({ retcode: -500007, data: null }, null, 'ea_old');
  assert.equal(ended.active, false);
  assert.equal(ended.codes.length, 0);
});

test('mergeGlobalCodes deduplicates by uppercase code and filters non-OK seria rows', () => {
  const ennead = {
    active: [
      { code: 'WITHCECILIA', variants: ['ALT1'], rewards: ['Polychrome ×300', 'Denny ×30000'] },
      { code: 'EMPTYREWARD', variants: [], rewards: [] },
    ],
  };
  const seria = {
    codes: [
      { code: 'withcecilia', status: 'OK', rewards: 'Polychrome*300;Denny*30,000' },
      { code: 'emptyreward', status: 'OK', rewards: 'Polychrome*60;Denny*6666' },
      { code: 'EXPIRED01', status: 'EXPIRED', rewards: 'Denny*1' },
      { code: 'NEWCODE99', status: 'OK', rewards: 'Polychrome*50;Mora*10000' },
    ],
  };
  const merged = mergeGlobalCodes(ennead, seria, HOYO_GAME_CONFIGS.zzz);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged[0].variants, ['ALT1']);
  assert.deepEqual(merged[1].rewards, ['Polychrome*60', 'Denny*6666']);
  assert.equal(merged[2].code, 'NEWCODE99');
  assert.match(merged[2].redeemUrl, /^https:\/\/zenless\.hoyoverse\.com\/redemption\/gift\?code=NEWCODE99$/);
});

test('fetchHoyoCodes supports CN live discovery and Global fallback cleanly', async () => {
  const cn = await fetchHoyoCodes({
    region: 'cn',
    gameIds: ['zzz', 'hsr'],
    nowMs: 1798637200000,
    fetchCnJson: async (url) => {
      if (url.includes('home/new?gids=8')) {
        return { retcode: 0, data: { navigator: [{ name: '3.5前瞻', app_path: 'https://webstatic.mihoyo.com/bbs/event/live/index.html?act_id=ea202612281150098986' }] } };
      }
      if (url.includes('miyolive/index')) {
        return { retcode: 0, data: { live: { title: '3.5前瞻', is_end: false, code_ver: '30c25c' } } };
      }
      if (url.includes('refreshCode')) {
        return { retcode: 0, data: { code_list: [{ code: 'LIVE35', title: '<p>菲林*300</p>', to_get_time: '1798633490' }] } };
      }
      return { retcode: 0, data: { list: [], navigator: [] } };
    },
  });
  assert.equal(cn.totalCodes, 1);
  assert.equal(cn.games[0].codes[0].code, 'LIVE35');
  assert.equal(cn.games[1].codes.length, 0);
  assert.ok(cn.games[1].note);

  const gl = await fetchHoyoCodes({
    region: 'global',
    gameIds: ['hsr'],
    fetchGlobalJson: async (url) => {
      if (url.includes('ennead')) throw new Error('ennead down');
      return { codes: [{ code: 'STARRAILGIFT', status: 'OK', rewards: 'Stellar Jade*50' }] };
    },
  });
  assert.equal(gl.totalCodes, 1);
  assert.equal(gl.games[0].codes[0].code, 'STARRAILGIFT');
  assert.equal(gl.games[0].error, null);
});
