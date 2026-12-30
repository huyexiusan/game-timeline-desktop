import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_KEYS } from '../src/schema.mjs';
import { buildGenshinAnnouncementUrls, fetchGenshinAnnouncements } from '../src/games/genshin/fetcher.mjs';
import { stripEmoji, extractGenshinRewards, parseGenshinAnnouncements, deduplicateEvents } from '../src/games/genshin/parser.mjs';

describe('原神公告抓取器', () => {
  it('构建正确的国服与国际服公告 API 地址', () => {
    const cn = buildGenshinAnnouncementUrls('cn');
    assert.equal(cn.region, 'cn');
    assert.match(cn.listUrl, /hk4e-ann-api\.mihoyo\.com.*getAnnList/);
    assert.match(cn.contentUrl, /game_biz=hk4e_cn/);

    const gl = buildGenshinAnnouncementUrls('global');
    assert.equal(gl.region, 'global');
    assert.match(gl.listUrl, /sg-hk4e-api\.hoyoverse\.com.*getAnnList/);
    assert.match(gl.contentUrl, /game_biz=hk4e_global/);
  });

  it('fetchGenshinAnnouncements 使用注入的 fetchImpl 并行拉取', async () => {
    const calls = [];
    const fakeFetch = async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { retcode: 0, message: 'OK', data: { list: [] } };
        },
      };
    };
    const res = await fetchGenshinAnnouncements('cn', { fetchImpl: fakeFetch });
    assert.equal(calls.length, 2);
    assert.equal(res.region, 'cn');
    assert.ok(res.fetchedAt);
    assert.deepEqual(res.listData.data.list, []);
  });
});

describe('原神解析辅助函数', () => {
  it('stripEmoji 去除 emoji 但保留排版符号', () => {
    const cleaned = stripEmoji('原神摄影\uFF5C来一场雪球大挑战吧✨ ❄️ 5★');
    assert.ok(!/[\u2728\u2744\uFE0F]/.test(cleaned));
    assert.match(cleaned, /5★/);
  });

  it('extractGenshinRewards 提取真实奖励并避免售价误判', () => {
    const r = extractGenshinRewards('完成任务可获得原石*400、智识之冕*1。\n礼包售价980创世结晶。', {
      title: '「风之歌与花之名」活动',
    });
    assert.ok(r);
    assert.match(r, /原石\*400/);
    assert.ok(!/980创世结晶/.test(r));
  });

  it('deduplicateEvents 按 ID 或规范化标题去重', () => {
    const merged = deduplicateEvents([
      { id: 'genshin:cn:ann:1', gameId: 'genshin', region: 'cn', title: '测试活动', rewards: null },
      { id: 'genshin:cn:ann:1', gameId: 'genshin', region: 'cn', title: '测试活动', rewards: '原石*60' },
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].rewards, '原石*60');
  });
});

describe('原神公告解析器 parseGenshinAnnouncements', () => {
  it('解析版本、祈愿卡池、活动、高难、纪行、千星奇域并过滤噪声公告', () => {
    const listData = {
      data: {
        list: [
          {
            type_label: '游戏公告',
            list: [
              {
                ann_id: 22057,
                tag_label: '重要',
                title: '「她所眷爱的世界」7.3版本更新说明',
                start_time: '2026-12-16 07:00:00',
                end_time: '2027-01-27 06:00:00',
                banner: 'https://example.com/ver.jpg',
              },
              { ann_id: 22095, tag_label: '重要', title: '游戏更新修复与优化说明', start_time: '2026-12-16 08:00:00', end_time: '2027-01-27 06:00:00' },
              { ann_id: 2522, tag_label: '重要', title: '《原神》防沉迷系统说明', start_time: '2021-08-31 00:00:00', end_time: '2035-07-31 00:00:00' },
              { ann_id: 762, tag_label: '重要', title: '《原神》公平运营声明', start_time: '2020-08-10 00:00:00', end_time: '2035-09-30 00:00:00' },
              { ann_id: 22068, tag_label: '活动', title: '米游社原神区「每日签到」有奖活动开启', start_time: '2026-12-01 12:00:01', end_time: '2027-01-01 12:00:00' },
              { ann_id: 22081, tag_label: '活动', title: '7.3版本「她所眷爱的世界」创作者激励计划现已开启', start_time: '2026-12-16 11:00:00', end_time: '2027-01-25 23:59:59' },
              { ann_id: 21849, tag_label: '重要', title: '游戏调研', start_time: '2026-08-12 08:00:00', end_time: '2027-12-31 00:00:00' },
            ],
          },
          {
            type_label: '活动公告',
            list: [
              { ann_id: 22037, tag_label: '扭蛋', title: '「极夜初晓时」祈愿：「霜冕昭苏·安娜丝塔夏(冰)」概率UP！', start_time: '2026-12-14 12:00:00', end_time: '2027-01-05 17:59:00' },
              { ann_id: 22045, tag_label: '活动', title: '「风之歌与花之名」活动：参与获取活动专属武器「双手剑·炎烈狮牙」', start_time: '2026-12-29 12:00:00', end_time: '2027-01-18 03:59:59' },
              { ann_id: 21168, tag_label: '活动', title: '「幽境危战」活动：紊乱地脉挑战', start_time: '2026-12-21 12:00:00', end_time: '2027-01-26 03:59:59' },
              { ann_id: 22042, tag_label: '活动', title: '「留馈纪行」活动说明', start_time: '2026-12-14 12:00:00', end_time: '2027-01-25 03:59:59' },
            ],
          },
          {
            type_label: '千星奇域',
            list: [
              { ann_id: 22052, tag_label: '活动', title: '「暖冬欢趣乐园游」完成任务解锁冬日限定好礼', start_time: '2026-12-28 12:00:00', end_time: '2027-01-15 03:59:59' },
              { ann_id: 21456, tag_label: '重要', title: '千星奇域声明', start_time: '2025-11-07 00:00:00', end_time: '2035-12-01 00:00:00' },
            ],
          },
        ],
      },
    };
    const contentData = {
      data: {
        list: [
          { ann_id: 22057, content: '<p>7.3版本更新时间：2026/12/16 06:00</p><p>停服更新补偿：原石*300</p>' },
          { ann_id: 21849, content: '<p>完成问卷可获得50原石奖励。<a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://webstatic.mihoyo.com/survey\')">点击前往</a></p>' },
          { ann_id: 22045, content: '<p>活动奖励：原石、智识之冕、武器「双手剑·炎烈狮牙」</p>' },
        ],
      },
    };

    const parsed = parseGenshinAnnouncements({ listData, contentData, region: 'cn' });
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.version?.number, '7.3');
    assert.equal(parsed.version?.title, '她所眷爱的世界');

    const byId = new Map(parsed.events.map((e) => [e.id, e]));
    assert.equal(byId.get('genshin:cn:ann:22057:version')?.category, 'version');
    assert.equal(byId.get('genshin:cn:ann:22037')?.category, 'banner');
    assert.equal(byId.get('genshin:cn:ann:22045')?.category, 'event');
    assert.equal(byId.get('genshin:cn:ann:21168')?.category, 'endgame');
    assert.equal(byId.get('genshin:cn:ann:22042')?.category, 'bp');
    assert.equal(byId.get('genshin:cn:ann:22068')?.category, 'login');
    assert.equal(byId.get('genshin:cn:ann:22081')?.category, 'community');
    assert.ok(byId.get('genshin:cn:ann:22052')?.tags?.includes('千星奇域'));
    assert.ok(!byId.has('genshin:cn:ann:22095'));
    assert.ok(!byId.has('genshin:cn:ann:2522'));
    assert.ok(!byId.has('genshin:cn:ann:762'));
    assert.ok(!byId.has('genshin:cn:ann:21456'));
    assert.equal(byId.get('genshin:cn:ann:21849')?.links?.[0]?.url, 'https://webstatic.mihoyo.com/survey');

    for (const ev of parsed.events) {
      assert.equal(ev.gameId, 'genshin');
      assert.ok(CATEGORY_KEYS.includes(ev.category));
    }
  });
});
