import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWuwaAnnouncementUrls,
  selectArticlesToFetch,
  fetchWuwaAnnouncements,
} from '../src/games/wuwa/fetcher.mjs';
import {
  parseWuwaDateTime,
  parseWuwaAnnouncements,
  deduplicateEvents,
} from '../src/games/wuwa/parser.mjs';
import { getGameAdapter, listGames } from '../src/games/index.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

const EMOJI_TEST_RE = /[\u{1F300}-\u{1FAFF}]/u;

describe('鸣潮注册表与 fetcher', () => {
  it('已注册鸣潮适配器并构建国服/国际服官方地址', () => {
    const games = listGames();
    assert.ok(games.some((g) => g.id === 'wuwa' && g.shortName === '鸣潮'));
    assert.equal(getGameAdapter('wuwa').info.id, 'wuwa');
    const cn = buildWuwaAnnouncementUrls('cn');
    const gl = buildWuwaAnnouncementUrls('global');
    assert.match(cn.listUrl, /media-cdn-mingchao\.kurogame\.com.*G152\/zh\/ArticleMenu\.json/);
    assert.match(cn.wikiUrl, /api\.kurobbs\.com\/wiki\/core\/homepage\/getPage/);
    assert.match(gl.listUrl, /hw-media-cdn-mingchao\.kurogame\.com.*G152\/zh-tw\/ArticleMenu\.json/);
    assert.equal(gl.wikiUrl, null);
  });

  it('selectArticlesToFetch 优先保留版本说明并过滤 PV/系统调整噪声', () => {
    const menu = [
      { articleId: 100, articleTitle: '「归于暮乡的旧痂」4.0版本内容说明', startTime: '2026-12-22 10:00:00' },
      { articleId: 101, articleTitle: '《鸣潮》共鸣者「安娜」PV | 筹码', startTime: '2026-12-21 11:00:00' },
      { articleId: 102, articleTitle: '关于《鸣潮》iOS、Mac平台的最低支持系统版本的调整公告', startTime: '2026-12-15 12:00:00' },
      { articleId: 103, articleTitle: '【4.0版本】[角色/武器活動喚取・第一階段]', startTime: '2026-12-21 11:15:00' },
    ];
    const picked = selectArticlesToFetch(menu, 'global', { maxArticles: 5 });
    assert.deepEqual(picked.map((a) => a.articleId), [100, 103]);
  });

  it('fetchWuwaAnnouncements 在 Wiki 失败时仍容错返回官网公告与警告', async () => {
    const fakeFetch = async (url) => {
      if (url.includes('kurobbs.com')) {
        throw new Error('wiki down');
      }
      if (url.includes('ArticleMenu.json')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [{ articleId: 6045, articleTitle: '「归于暮乡的旧痂」4.0版本内容说明', startTime: '2026-12-22 10:00:00' }];
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { articleId: 6045, articleTitle: '「归于暮乡的旧痂」4.0版本内容说明', articleContent: '<p>内容</p>' };
        },
      };
    };
    const res = await fetchWuwaAnnouncements('cn', { fetchImpl: fakeFetch, timeoutMs: 3000 });
    assert.equal(res.articles.length, 1);
    assert.equal(res.wikiData, null);
    assert.ok(res.warnings.some((w) => w.includes('Wiki')));
  });
});

describe('鸣潮解析器 parseWuwaAnnouncements', () => {
  it('parseWuwaDateTime 正确解析中文与横杠时间并附 +08:00', () => {
    assert.equal(parseWuwaDateTime('2026年12月22日04:00'), '2026-12-22T04:00:00+08:00');
    assert.equal(parseWuwaDateTime('2027-01-14 09:59'), '2027-01-14T09:59:00+08:00');
    assert.equal(parseWuwaDateTime('永久开放'), null);
  });

  it('国服融合版本内容说明与库洛 Wiki 唤取/活动，去重且无 emoji', () => {
    const patchArticle = {
      articleId: 6045,
      articleTitle: '「归于暮乡的旧痂」4.0版本内容说明',
      startTime: '2026-12-22 10:00:00',
      articleUrl: 'https://mc.kurogames.com/main/news/detail/6045',
      articleContent: `
        <p>【维护时间＆补偿说明】</p>
        <p>✦更新维护时间：2026年12月22日04:00 ~ 2026年12月22日11:00（UTC+8）</p>
        <p>✦更新维护补偿：星声*300、结晶溶剂*2</p>
        <p>✦问题修复补偿：星声*300</p>
        <p>【特别邮件】「去见证吧，新联邦的明日」</p>
        <p>✦奖励内容：浮金波纹*10、结晶溶剂*10</p>
        <p>✦领取条件：联觉等级达到2级，解锁【邮件】功能，奖励邮件领取有效期至下个版本更新维护前。</p>
        <p>5星共鸣者「安娜」（热熔 | 音感仪）</p>
        <p>※可通过[沉溺猩红夜色]角色活动唤取获得。</p>
        <p>【版本活动】：</p>
        <p>[方块对决・命运博弈]休闲活动</p>
        <p>介绍文字。</p>
        <p>✦活动时间：4.0版本更新后 ~ 2027年2月1日11:59（服务器时间）</p>
        <p>[布法罗淘金记]区域探索活动</p>
        <p>永久探索玩法。</p>
        <p>✦开放时间：4.0版本更新后永久开放</p>
        <p>[旷野赠礼]七日签到活动</p>
        <p>每日登录领取奖励。</p>
        <p>✦活动时间：4.0版本更新后 ~ 2027年2月1日03:59（服务器时间）</p>
        <p>【版本调整优化】</p>
      `,
    };
    const wikiData = {
      contentJson: {
        banner: [{ img: 'https://prod-alicdn-community.kurobbs.com/forum/ver40.jpg' }],
        sideModules: [
          {
            title: '角色活动唤取',
            content: {
              tabs: [
                {
                  name: '沉溺猩红夜色',
                  countDown: { dateRange: ['2026-12-22 10:00', '2027-01-14 09:59'] },
                  imgs: [{ img: 'https://prod-alicdn-community.kurobbs.com/forum/anna.png', linkConfig: { entryId: '1' } }],
                },
              ],
            },
          },
          {
            title: '版本活动',
            content: [
              {
                title: '方块对决·命运博弈',
                countDown: { dateRange: ['2026-12-22 11:00', '2027-02-01 11:59'] },
                contentUrl: 'https://prod-alicdn-community.kurobbs.com/forum/cube.png',
                linkConfig: { linkUrl: 'https://www.kurobbs.com/mc/post/1' },
              },
              {
                title: '回音盈域',
                countDown: { dateRange: ['2027-01-07 04:00', '2027-01-14 03:59'] },
                contentUrl: 'https://prod-alicdn-community.kurobbs.com/forum/double.jpg',
              },
            ],
          },
        ],
      },
    };

    const hdMedia = {
      enConveneArticle: {
        articleContent: `
          <p>[Night Drowned in Crimson] Featured Resonator Convene</p>
          <p><img src="https://hw-media-cdn-mingchao.kurogame.com/hd-anna.jpg" /></p>
        `,
      },
      twEndgameArticle: {
        articleContent: `<p><img src="https://hw-media-cdn-mingchao.kurogame.com/hd-matrix.jpg" /></p>`,
      },
    };
    const res = parseWuwaAnnouncements({ articles: [patchArticle], wikiData, hdMedia, region: 'cn' });
    assert.equal(res.version, '4.0');

    const ver = res.events.find((e) => e.category === 'version');
    assert.ok(ver);
    assert.equal(ver.rewards, '星声*300、结晶溶剂*2；星声*300');
    assert.equal(ver.bannerImage, 'https://prod-alicdn-community.kurobbs.com/forum/ver40.jpg');

    const anna = res.events.find((e) => e.title.includes('沉溺猩红夜色'));
    assert.ok(anna);
    assert.equal(anna.category, 'banner');
    assert.equal(anna.startTime, '2026-12-22T10:00:00+08:00');
    assert.equal(anna.endTime, '2027-01-14T09:59:00+08:00');
    assert.equal(anna.bannerImage, 'https://hw-media-cdn-mingchao.kurogame.com/hd-anna.jpg');
    assert.match(anna.subtitle, /5★安娜/);

    const cubeAll = res.events.filter((e) => e.title.includes('方块对决'));
    assert.equal(cubeAll.length, 1);
    assert.equal(cubeAll[0].bannerImage, null);
    assert.equal(cubeAll[0].description, '介绍文字。');

    const perm = res.events.find((e) => e.title === '布法罗淘金记');
    assert.ok(perm);
    assert.equal(perm.endTime, null);
    assert.equal(perm.isLongTerm, true);

    assert.ok(res.events.some((e) => e.title === '回音盈域'));
    for (const ev of res.events) {
      assert.ok(CATEGORY_KEYS.includes(ev.category));
      assert.equal(EMOJI_TEST_RE.test(JSON.stringify(ev)), false);
    }
  });

  it('国际服拆解唤取公告多个卡池并匹配封面', () => {
    const convene = {
      articleId: 6010,
      articleTitle: '【4.0版本】[角色/武器活動喚取・第一階段]',
      articleUrl: 'https://wutheringwaves.kurogames.com/zh-tw/main/news/detail/6010',
      articleContent: `
        <p><img src="https://hw-media-cdn-mingchao.kurogame.com/p1.jpg" /></p>
        <p>[飛星自春天啟航]角色活動喚取</p>
        <p>活動期間，5星角色「愛彌斯」，4星角色「熾霞」、「莫特斐」、「燈燈」喚取機率限時提升！</p>
        <p>✦活動時間✦</p>
        <p>2026年12月22日10:00 ~ 2027年1月14日09:59（伺服器時間）</p>
        <p><img src="https://hw-media-cdn-mingchao.kurogame.com/p2.jpg" /></p>
        <p>[永遠的啟明星]武器活動喚取</p>
        <p>活動期間，5星武器「啟明星」喚取機率限時提升！</p>
        <p>✦活動時間✦</p>
        <p>2026年12月22日10:00 ~ 2027年1月14日09:59（伺服器時間）</p>
      `,
    };
    const res = parseWuwaAnnouncements({ articles: [convene], region: 'global' });
    assert.equal(res.events.length, 2);
    assert.equal(res.events[0].title, '角色池：飛星自春天啟航');
    assert.match(res.events[0].subtitle, /5★愛彌斯/);
    assert.equal(res.events[0].bannerImage, 'https://hw-media-cdn-mingchao.kurogame.com/p1.jpg');
    assert.equal(res.events[1].title, '武器池：永遠的啟明星');
    assert.equal(res.events[1].bannerImage, 'https://hw-media-cdn-mingchao.kurogame.com/p2.jpg');
  });

  it('deduplicateEvents 合并同分类同标题事件并保留更完整字段', () => {
    const merged = deduplicateEvents([
      { category: 'event', title: '方块对决・命运博弈', description: '说明', bannerImage: null, tags: ['v4.0'] },
      { category: 'event', title: '方块对决·命运博弈', description: '', bannerImage: 'https://example.com/a.png', tags: ['限时'] },
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].description, '说明');
    assert.equal(merged[0].bannerImage, 'https://example.com/a.png');
    assert.deepEqual(merged[0].tags, ['v4.0', '限时']);
  });
});
