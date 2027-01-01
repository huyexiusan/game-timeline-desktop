import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeHtmlEntities,
  extractLinks,
  htmlToText,
  parseDateTime,
  parseHsrAnnouncements,
} from '../src/games/hsr/parser.mjs';
import {
  buildHsrAnnouncementUrls,
  fetchHsrAnnouncements,
} from '../src/games/hsr/fetcher.mjs';
import {
  GAME_REGISTRY,
  listGames,
  getGameAdapter,
} from '../src/games/index.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

function makeFixture() {
  const versionContent = [
    '<p>亲爱的开拓者：</p>',
    '<p>欢迎来到4.8版本「来自胶卷的旅客」！</p>',
    '<h1>更新及补偿说明</h1>',
    '<p>4.8版本的持续时间为 4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 06:00:00&lt;/t&gt;。</p>',
    '<p>■更新时间</p>',
    '<p>&lt;t class="t_gl"&gt;2026/12/23 06:00:00&lt;/t&gt;开始，预计5个小时完成。</p>',
    '<p>■补偿说明</p>',
    '<ul><li><p>停服更新补偿</p></li></ul>',
    '<p>补偿内容：<strong>星琼*300</strong></p>',
    '<p>※领取时间截至4.8版本结束前。</p>',
    '<ul><li><p>问题修复补偿</p></li></ul>',
    '<p>补偿内容：<strong>星琼*300</strong></p>',
    '<p>※请开拓者于&lt;t class="t_gl"&gt;2027/01/22 23:59:00&lt;/t&gt;前上线收取邮件。</p>',
    '<p>6、全新活动</p>',
    '<p><strong>■交错的旋律</strong></p>',
    '<ul><li><p>活动期间，开拓者登录游戏，即可免费领取联动限定5星角色「耀嘉音（同谐•量子）」*1。</p></li>',
    '<li><p>活动时间：4.8版本更新后 - 5.0版本结束前</p></li>',
    '<li><p>参与条件：开拓等级≥3级</p></li></ul>',
    '<p><strong>■巡星之礼</strong></p>',
    '<ul><li><p>每日登录签到累计可领取星轨专票*10及联动随宠「伊埃斯」！</p></li>',
    '<li><p>活动时间：4.8版本更新后 - &lt;t class="t_lc"&gt;2027/01/31 03:59:00&lt;/t&gt;</p></li></ul>',
    '<p><strong>■「嗯呢」乐园交响！</strong></p>',
    '<ul><li><p>接受耀嘉音的委托，指挥邦布们对抗失控的尘灵！</p></li>',
    '<li><p>活动时间：4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p></li></ul>',
    '<p><strong>■收容，从骰开始</strong></p>',
    '<ul><li><p>依靠你的精湛骰技，完成收容委托吧！</p></li>',
    '<li><p>活动时间：&lt;t class="t_lc"&gt;2027/01/13 12:00:00&lt;/t&gt; - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p></li>',
    '<li><p>参与条件：开拓等级≥21级</p></li></ul>',
    '<p><strong>■列车贪吃派对（测试版）</strong></p>',
    '<ul><li><p>来一局紧张刺激的「贪吃派对」。</p></li>',
    '<li><p>活动时间：&lt;t class="t_gl"&gt;2026/12/28 12:00:00&lt;/t&gt; ～ &lt;t class="t_gl"&gt;2027/02/01 05:59:00&lt;/t&gt;</p></li></ul>',
    '<p>7、其他内容</p>',
    '<p>「异相仲裁」高难挑战玩法将随版本更新，可获取孤星明尘、干涉密钥、自塑尘脂及限时头像框奖励。</p>',
    '<p>本期主题：「异相仲裁•喜笑与悲泣」</p>',
    '<p>「逐光捡金」：常驻玩法「末日幻影」「虚构叙事」及「忘却之庭•混沌回忆」将交替更新，详情请参考如下说明。</p>',
    '<p>末日幻影•兵锋仙客</p>',
    '<p>&lt;t class="t_lc"&gt;2026/12/28 04:00:00&lt;/t&gt; - &lt;t class="t_lc"&gt;2027/02/08 03:59:00&lt;/t&gt;</p>',
    '<p>敌方全体目标受到的普攻伤害提高25%。</p>',
    '<p>虚构叙事•添笔生境</p>',
    '<p>&lt;t class="t_lc"&gt;2027/01/11 04:00:00&lt;/t&gt; - &lt;t class="t_lc"&gt;2027/02/22 03:59:00&lt;/t&gt;</p>',
    '<p>额外积累3点「战意值」。</p>',
    '<p>混沌回忆•往生莲华</p>',
    '<p>&lt;t class="t_lc"&gt;2027/01/25 04:00:00&lt;/t&gt; - &lt;t class="t_lc"&gt;2027/03/08 03:59:00&lt;/t&gt;</p>',
    '<p>为【记忆紊流】增加1段攻击段数。</p>',
    '<p>■其他</p>',
  ].join('');

  const bannerContent = [
    '<p>《绝区零》联动限定5星角色「艾莲（毁灭•冰）」与限定5星光锥「雨天请勿排班（毁灭）」跃迁成功概率限时提升。</p>',
    '<p>限定5星角色「知更鸟•晴歌（记忆•风）」与限定5星光锥「你将起身歌唱（记忆）」将会返场。</p>',
    '<h1>「深海勿扰」「流光定影•雨天请勿排班」活动跃迁</h1>',
    '<p><img src="https://example.com/banner1.jpg"></p>',
    '<ul><li><p>「深海勿扰」角色活动跃迁期间，《绝区零》联动限定5星角色「艾莲（毁灭•冰）」，4星角色「娜塔莎（丰饶•物理）」「佩拉（虚无•冰）」跃迁成功概率限时提升。</p></li></ul>',
    '<table><tr><td>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</td><td>艾莲</td></tr></table>',
    '<ul><li><p>「流光定影•雨天请勿排班」光锥活动跃迁期间，限定5星光锥「雨天请勿排班（毁灭）」，4星光锥「决心如汗珠般闪耀（虚无）」跃迁成功概率限时提升。</p></li></ul>',
    '<table><tr><td>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</td><td>雨天请勿排班</td></tr></table>',
    '<h1>「晴音和鸣」「溯回忆象•你将起身歌唱」活动跃迁</h1>',
    '<p><img src="https://example.com/banner2.jpg"></p>',
    '<ul><li><p>「晴音和鸣」角色活动跃迁期间，限定5星角色「知更鸟•晴歌（记忆•风）」，4星角色「寒鸦（同谐•物理）」跃迁成功概率限时提升。</p></li></ul>',
    '<table><tr><td>4.8版本更新后 - &lt;t class="t_lc"&gt;2027/01/13 11:59:00&lt;/t&gt;</td><td>知更鸟•晴歌</td></tr></table>',
    '<ul><li><p>「溯回忆象•你将起身歌唱」光锥活动跃迁期间，限定5星光锥「你将起身歌唱（记忆）」，4星光锥「别让世界静下来（智识）」跃迁成功概率限时提升。</p></li></ul>',
    '<table><tr><td>4.8版本更新后 - &lt;t class="t_lc"&gt;2027/01/13 11:59:00&lt;/t&gt;</td><td>你将起身歌唱</td></tr></table>',
  ].join('');

  const shopContent = [
    '<p>亲爱的开拓者：</p>',
    '<p>4.8版本中，游戏内商店将会上架时装「时若浮光」与组合礼盒「邦邦来袭」，并将特惠上架！</p>',
    '<details><summary>爻光时装「时若浮光」特惠上架</summary><div>',
    '<p>限时售价古老梦华*1350。</p>',
    '<p>■特惠时间</p>',
    '<p>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p>',
    '<p>获得时装后可获得对应时装头像。</p>',
    '</div></details>',
    '<details><summary>组合礼盒「邦邦来袭」特惠上架</summary><div>',
    '<p>购买即可获得名片「银河有邦布」、聊天气泡「鲨鱼出没」、头像「伊埃斯」「鲨牙布」「咔嚓仔」。</p>',
    '<p>■特惠价格</p><p>980星琼</p>',
    '<p>■特惠时间</p>',
    '<p>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p>',
    '<p>特惠活动期间，组合礼盒「邦邦来袭」限时售价星琼*980，活动结束后恢复原价星琼*1280。</p>',
    '</div></details>',
    '<details><summary>4.8版本「协议商店」上新</summary><div>',
    '<p>■上架时间</p>',
    '<p>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p>',
    '<p>协议内容：可固定获得星轨专票*10，自选：自塑尘脂*2、遗器残骸*1600。</p>',
    '<p>协议价格：古老梦华*2680，上架期间仅限购买5次。</p>',
    '</div></details>',
  ].join('');

  const combinedEventContent = [
    '<p>「『嗯呢』乐园交响！」 活动说明</p>',
    '<p>完成危机悬赏，还可获得开拓穿搭-头饰「鲨气腾腾」等奖励！</p>',
    '<p>「交错的旋律」活动说明</p>',
    '<p>登录即可免费领取联动限定5星角色「耀嘉音（同谐•量子）」*1。</p>',
  ].join('');

  const partyContent = [
    '<p>游玩时间：2026/12/28 12:00:00 - 2027/02/01 05:59:00</p>',
    '<p>预约阶段分享网页活动，可获得星琼*30；游玩阶段参与网页活动，可获得头像「开拓者•贪吃」。</p>',
  ].join('');

  const listData = {
    retcode: 0,
    data: {
      list: [
        {
          type_id: 4,
          type_label: '公告',
          list: [
            {
              ann_id: 1499,
              title: '4.8版本「来自胶卷的旅客」版本更新说明',
              start_time: '2026-12-23 07:00:00',
              end_time: '2027-02-01 07:00:00',
              banner: 'https://example.com/ver.png',
            },
            {
              ann_id: 1514,
              title: '「列车贪吃派对（测试版）」：边打牌边自由聊天！',
              start_time: '2026-12-21 12:00:00',
              end_time: '2027-02-01 05:59:00',
              banner: 'https://example.com/party.png',
            },
            {
              ann_id: 1520,
              title: '4.8版本「无名勋礼」更新',
              start_time: '2026-12-19 13:00:00',
              end_time: '2027-02-01 03:59:00',
              banner: 'https://example.com/bp.png',
            },
            {
              ann_id: 1526,
              title: '来自胶卷的旅客丨4.8版本攻略征集活动',
              start_time: '2026-12-23 13:00:00',
              end_time: '2026-12-30 13:00:00',
            },
            {
              ann_id: 1531,
              title: '活动音乐专辑《星空剧场4》正式上线',
              start_time: '2026-12-24 12:00:00',
              end_time: '2026-12-31 12:00:00',
            },
            {
              ann_id: 1525,
              title: '4.8版本「来自胶卷的旅客」激励计划现已开启',
              start_time: '2026-12-23 12:00:00',
              end_time: '2026-12-30 00:00:00',
            },
            {
              ann_id: 1195,
              title: '「有奖问卷」完成问卷可获得50星琼~',
              start_time: '2026-02-14 15:00:00',
              end_time: '2038-01-01 07:00:00',
            },
            {
              ann_id: 187,
              title: '《崩坏：星穹铁道》防沉迷系统公告',
              start_time: '2023-04-04 00:00:00',
              end_time: '2035-06-07 06:00:00',
            },
            {
              ann_id: 185,
              title: '《崩坏：星穹铁道》公平运营声明',
              start_time: '2023-04-04 00:00:00',
              end_time: '2035-06-07 06:00:00',
            },
            {
              ann_id: 203,
              title: '《崩坏：星穹铁道》社媒聚合页上线',
              start_time: '2023-07-19 00:00:00',
              end_time: '2027-07-31 00:00:00',
            },
            {
              ann_id: 1529,
              title: '4.8版本游戏优化及已知问题说明',
              start_time: '2026-12-23 07:00:00',
              end_time: '2027-02-01 07:00:00',
            },
          ],
        },
      ],
      pic_list: [
        {
          type_id: 3,
          type_label: '资讯',
          type_list: [
            {
              list: [
                {
                  ann_id: 1433,
                  title: '4.8版本活动跃迁（其一）',
                  start_time: '2026-12-22 14:00:00',
                  end_time: '2027-01-13 11:59:00',
                  img: 'https://example.com/warp.png',
                },
                {
                  ann_id: 1437,
                  title: '4.8版本商店上新',
                  start_time: '2026-12-11 19:50:00',
                  end_time: '2027-02-01 03:59:00',
                  img: 'https://example.com/shop.png',
                },
                {
                  ann_id: 1441,
                  title: '「二相乐园游梦记」活动说明',
                  start_time: '2026-12-22 12:00:00',
                  end_time: '2027-02-01 03:59:00',
                  img: 'https://example.com/collab.png',
                },
                {
                  ann_id: 1451,
                  title: '',
                  start_time: '2026-12-23 07:00:00',
                  end_time: '2027-02-01 07:00:00',
                },
              ],
            },
          ],
        },
      ],
    },
  };

  const contentData = {
    retcode: 0,
    data: {
      list: [
        { ann_id: 1499, title: '4.8版本「来自胶卷的旅客」版本更新说明', content: versionContent },
        { ann_id: 1514, title: '「列车贪吃派对（测试版）」：边打牌边自由聊天！', content: partyContent },
        {
          ann_id: 1520,
          title: '4.8版本「无名勋礼」更新',
          content: '<p>开启时间</p><p>4.8版本更新后 - &lt;t class="t_gl"&gt;2027/02/01 03:59:00&lt;/t&gt;</p><p>可获得头像「艾莲•趣游」、头像「耀嘉音•趣游」、星琼*680与星轨专票*4。</p>',
        },
        {
          ann_id: 1526,
          title: '来自胶卷的旅客丨4.8版本攻略征集活动',
          content: '<p>作品投稿期：2026年12月23日 - 2027年2月1日 23:59</p><p>奖励：6000星琼</p>',
        },
        {
          ann_id: 1531,
          title: '活动音乐专辑《星空剧场4》正式上线',
          content: [
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://y.qq.com/w/album.html?albumId=110940831&amp;ADTAG=hz_wb_sf\',true);">QQ音乐</a></p>',
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://www.kugou.com/album/219967936.html\',true);">酷狗音乐</a></p>',
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://m.kuwo.cn/newh5app/album_detail/111356893\',true);">酷我音乐</a></p>',
            '<p><a href="https://sdk-webstatic.mihoyo.com/upload/ann/cover.png">忽略图片</a></p>',
            '<p><a href="javascript:alert(1)">忽略危险协议</a></p>',
          ].join(''),
        },
        {
          ann_id: 1525,
          title: '4.8版本「来自胶卷的旅客」激励计划现已开启',
          content: [
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://webstatic.mihoyo.com/app/community-creator/#/home\',true);">加入创作中心</a></p>',
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://www.bilibili.com/blackboard/era/2K0zPCF5YxGIXBKz.html\',true);">点击查看规则详情</a></p>',
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://webpages.xiaohongshu.com/ditto/vincent/abc\',true);">点击查看规则详情</a></p>',
            '<p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://www.bilibili.com/blackboard/era/2K0zPCF5YxGIXBKz.html\',true);">重复链接</a></p>',
          ].join(''),
        },
        {
          ann_id: 1195,
          title: '「有奖问卷」完成问卷可获得50星琼~',
          content: '<p><a href="javascript:miHoYoGameJSSDK.openInWebview(&quot;https://webstatic.mihoyo.com/common/event/survey-user-v2/index.html?surveyId=25633&quot;);">点击填写《崩坏：星穹铁道》玩家调研</a></p>',
        },
      ],
      pic_list: [
        { ann_id: 1433, title: '4.8版本活动跃迁（其一）', content: bannerContent },
        { ann_id: 1437, title: '4.8版本商店上新', content: shopContent },
        { ann_id: 1441, title: '「二相乐园游梦记」活动说明', content: combinedEventContent },
      ],
    },
  };

  return { listData, contentData };
}

describe('多游戏注册表', () => {
  it('注册了崩坏：星穹铁道并支持 getGameAdapter', () => {
    const games = listGames();
    assert.ok(GAME_REGISTRY instanceof Map);
    const ids = games.map((g) => g.id);
    assert.ok(ids.includes('hsr'));
    assert.ok(ids.includes('genshin'));
    assert.ok(ids.includes('zzz'));
    const hsr = games.find((g) => g.id === 'hsr');
    assert.equal(hsr.shortName, '星铁');
    assert.deepEqual([...hsr.regions], ['cn', 'global']);

    const adapter = getGameAdapter('hsr');
    assert.equal(adapter.info.id, 'hsr');
    assert.equal(typeof adapter.fetchEvents, 'function');
    assert.throws(() => getGameAdapter('unknown_game'), /不支持的游戏 ID/);
  });

  it('构建正确的国服与国际服公告 API 地址', () => {
    const cn = buildHsrAnnouncementUrls('cn');
    const global = buildHsrAnnouncementUrls('global');
    assert.match(cn.listUrl, /hkrpg-api\.mihoyo\.com\/common\/hkrpg_cn\/announcement\/api\/getAnnList/);
    assert.match(cn.contentUrl, /game_biz=hkrpg_cn/);
    assert.match(global.listUrl, /sg-hkrpg-api\.hoyoverse\.com\/common\/hkrpg_global\/announcement\/api\/getAnnList/);
    assert.match(global.contentUrl, /region=prod_official_asia/);
  });

  it('fetchHsrAnnouncements 使用注入的 fetchImpl 返回合并元数据', async () => {
    const called = [];
    const fakeFetch = async (url) => {
      called.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { retcode: 0, message: 'OK', data: { list: [], pic_list: [] } };
        },
      };
    };
    const res = await fetchHsrAnnouncements('cn', { fetchImpl: fakeFetch, timeoutMs: 3000 });
    assert.equal(called.length, 2);
    assert.equal(res.region, 'cn');
    assert.ok(res.fetchedAt);
    assert.equal(res.listData.retcode, 0);
    assert.equal(res.contentData.retcode, 0);
  });

  it('fetchHsrAnnouncements 主域名失败时自动切换官方备用镜像', async () => {
    const calledHosts = [];
    const fakeFetch = async (url) => {
      const host = new URL(url).host;
      calledHosts.push(host);
      if (host === 'hkrpg-api.mihoyo.com') {
        throw new Error('fetch failed');
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { retcode: 0, message: 'OK', data: { list: [], pic_list: [] } };
        },
      };
    };
    const res = await fetchHsrAnnouncements('cn', { fetchImpl: fakeFetch, timeoutMs: 3000 });
    assert.ok(calledHosts.includes('hkrpg-api.mihoyo.com'));
    assert.match(res.sourceUrl, /hkrpg-api-static\.mihoyo\.com/);
    assert.equal(res.listData.retcode, 0);
  });
});

describe('HTML 解码与时间解析', () => {
  it('正确解码命名、数字及双重转义实体', () => {
    assert.equal(
      decodeHtmlEntities('&lt;t class=&quot;t_gl&quot;&gt;2027/01/01&lt;/t&gt; &amp; &#x4e2d;&#25991;'),
      '<t class="t_gl">2027/01/01</t> & 中文',
    );
    assert.equal(
      decodeHtmlEntities('&amp;lt;p&amp;gt;hello&amp;lt;/p&amp;gt;'),
      '<p>hello</p>',
    );
  });

  it('htmlToText 清理标签并保留段落换行与 t_gl/t_lc 时间文本', () => {
    const out = htmlToText(
      '<details><summary>标题</summary><p>时间：&lt;t class="t_gl"&gt;2027/01/13 12:00:00&lt;/t&gt;&nbsp;-&nbsp;&lt;t class="t_lc"&gt;2027/02/01 03:59:00&lt;/t&gt;</p></details>',
    );
    assert.equal(out.includes('<'), false);
    assert.match(out, /标题\n时间：2027\/01\/13 12:00:00 - 2027\/02\/01 03:59:00/);
  });

  it('parseDateTime 支持多种日期格式并输出 +08:00', () => {
    assert.equal(parseDateTime('2026/12/23 06:00:00'), '2026-12-23T06:00:00+08:00');
    assert.equal(parseDateTime('2026-12-28 12:00'), '2026-12-28T12:00:00+08:00');
    assert.equal(parseDateTime('2027年2月1日', { isEnd: true }), '2027-02-01T23:59:59+08:00');
    assert.equal(parseDateTime('2026年12月23日', { isEnd: false }), '2026-12-23T00:00:00+08:00');
  });
});

describe('星铁公告解析器 parseHsrAnnouncements', () => {
  it('提取版本窗口、相对时间锚点与补偿邮件截止', () => {
    const { events, version, warnings } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    assert.deepEqual(warnings, []);
    assert.equal(version.number, '4.8');
    assert.equal(version.name, '来自胶卷的旅客');
    assert.equal(version.updateStartTime, '2026-12-23T06:00:00+08:00');
    assert.equal(version.updateEndTime, '2026-12-23T11:00:00+08:00');
    assert.equal(version.endTime, '2027-02-01T06:00:00+08:00');

    const verEvent = events.find((e) => e.category === 'version');
    assert.ok(verEvent);
    assert.equal(verEvent.startTime, '2026-12-23T11:00:00+08:00');
    assert.equal(verEvent.endTime, '2027-02-01T06:00:00+08:00');

    const bugfixComp = events.find((e) => e.title.includes('问题修复补偿'));
    assert.ok(bugfixComp);
    assert.equal(bugfixComp.category, 'login');
    assert.equal(bugfixComp.endTime, '2027-01-22T23:59:00+08:00');
    assert.match(bugfixComp.rewards, /星琼\*300/);
  });

  it('正确拆分活动跃迁卡池与独立时间/联动标签', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    const banners = events.filter((e) => e.category === 'banner');
    assert.equal(banners.length, 4);

    const ellen = banners.find((b) => b.title.includes('艾莲'));
    assert.ok(ellen);
    assert.equal(ellen.startTime, '2026-12-23T11:00:00+08:00');
    assert.equal(ellen.endTime, '2027-02-01T03:59:00+08:00');
    assert.equal(ellen.bannerImage, 'https://example.com/banner1.jpg');
    assert.ok(ellen.tags.includes('联动'));

    const robin = banners.find((b) => b.title.includes('知更鸟'));
    assert.ok(robin);
    assert.equal(robin.endTime, '2027-01-13T11:59:00+08:00');
    assert.equal(robin.bannerImage, 'https://example.com/banner2.jpg');
    assert.ok(robin.tags.includes('返场'));
    assert.equal(robin.tags.includes('联动'), false);

    const ellenLc = banners.find((b) => b.title.includes('雨天请勿排班'));
    assert.ok(ellenLc);
    assert.ok(ellenLc.tags.includes('联动'));
  });

  it('提取「6、全新活动」并区分签到/长期未来版本/限时活动且去重', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });

    const yao = events.find((e) => e.title === '交错的旋律');
    assert.ok(yao);
    assert.equal(yao.category, 'login');
    assert.equal(yao.startTime, '2026-12-23T11:00:00+08:00');
    assert.equal(yao.endTime, null);
    assert.equal(yao.isLongTerm, true);
    assert.match(yao.timeNote, /5\.0版本结束前/);

    const login = events.find((e) => e.title === '巡星之礼');
    assert.ok(login);
    assert.equal(login.category, 'login');
    assert.equal(login.endTime, '2027-01-31T03:59:00+08:00');
    assert.match(login.rewards, /星轨专票\*10/);

    const dice = events.find((e) => e.title === '收容，从骰开始');
    assert.ok(dice);
    assert.equal(dice.category, 'event');
    assert.equal(dice.startTime, '2027-01-13T12:00:00+08:00');
    assert.equal(dice.endTime, '2027-02-01T03:59:00+08:00');

    // 列车贪吃派对在版本公告与独立公告均出现，应去重合并并保留奖励与封面
    const partyEvents = events.filter((e) => e.title.includes('列车贪吃派对'));
    assert.equal(partyEvents.length, 1);
    assert.equal(partyEvents[0].startTime, '2026-12-28T12:00:00+08:00');
    assert.equal(partyEvents[0].endTime, '2027-02-01T05:59:00+08:00');
    assert.match(partyEvents[0].rewards, /星琼\*30/);
  });

  it('提取逐光捡金轮换与异相仲裁', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    const endgame = events.filter((e) => e.category === 'endgame');
    assert.equal(endgame.length, 4);

    const apoc = endgame.find((e) => e.title === '末日幻影•兵锋仙客');
    assert.ok(apoc);
    assert.equal(apoc.startTime, '2026-12-28T04:00:00+08:00');
    assert.equal(apoc.endTime, '2027-02-08T03:59:00+08:00');
    assert.equal(apoc.rewards, null);
    assert.match(apoc.description, /25%/);

    const pf = endgame.find((e) => e.title === '虚构叙事•添笔生境');
    assert.ok(pf);
    assert.equal(pf.startTime, '2027-01-11T04:00:00+08:00');
    assert.equal(pf.rewards, null);

    const moc = endgame.find((e) => e.title === '混沌回忆•往生莲华');
    assert.ok(moc);
    assert.equal(moc.endTime, '2027-03-08T03:59:00+08:00');
    assert.equal(moc.rewards, null);
  });

  it('合集活动公告按同名子段落精确补齐奖励，不串奖', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    const bangboo = events.find((e) => e.title === '「嗯呢」乐园交响！');
    assert.ok(bangboo);
    assert.equal(bangboo.rewards, '穿搭「鲨气腾腾」');
    assert.equal(bangboo.rewards.includes('耀嘉音'), false);
  });

  it('解析无名勋礼、商店特惠内容（排除售价误判）与社区征集', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    const bpItems = events.filter((e) => e.category === 'bp');
    assert.equal(bpItems.length, 4);

    const bp = bpItems.find((e) => e.title.includes('无名勋礼'));
    assert.ok(bp);
    assert.match(bp.rewards, /头像「艾莲•趣游」/);
    assert.match(bp.rewards, /头像「耀嘉音•趣游」/);

    const skin = bpItems.find((e) => e.title.includes('时若浮光'));
    assert.ok(skin);
    assert.equal(skin.rewards, '时装「时若浮光」、对应时装头像');

    const bundle = bpItems.find((e) => e.title.includes('邦邦来袭'));
    assert.ok(bundle);
    assert.match(bundle.rewards, /名片「银河有邦布」/);
    assert.match(bundle.rewards, /聊天气泡「鲨鱼出没」/);
    assert.match(bundle.rewards, /头像「伊埃斯」/);
    assert.match(bundle.rewards, /头像「鲨牙布」/);
    assert.match(bundle.rewards, /头像「咔嚓仔」/);
    assert.equal(bundle.rewards.includes('星琼'), false);

    const proto = bpItems.find((e) => e.title.includes('协议商店'));
    assert.ok(proto);
    assert.match(proto.rewards, /星轨专票\*10/);
    assert.match(proto.rewards, /自塑尘脂\*2/);
    assert.match(proto.rewards, /遗器残骸\*1600/);

    assert.equal(bpItems.some((e) => e.title.includes('游戏内商店将会上架')), false);

    const guide = events.find((e) => e.title.includes('攻略征集'));
    assert.ok(guide);
    assert.equal(guide.startTime, '2026-12-23T00:00:00+08:00');
    assert.equal(guide.endTime, '2027-02-01T23:59:00+08:00');

    const ost = events.find((e) => e.title.includes('星空剧场4'));
    assert.ok(ost);
    assert.equal(ost.sourceUrl, 'https://y.qq.com/w/album.html?albumId=110940831&ADTAG=hz_wb_sf');
    assert.deepEqual(ost.links.map((l) => l.label), ['QQ音乐', '酷狗音乐', '酷我音乐']);

    const incentive = events.find((e) => e.title.includes('激励计划'));
    assert.ok(incentive);
    assert.deepEqual(incentive.links.map((l) => l.label), ['米游社', 'B站', '小红书']);
    assert.equal(incentive.sourceUrl, 'https://webstatic.mihoyo.com/app/community-creator/#/home');

    const survey = events.find((e) => e.title.includes('有奖问卷'));
    assert.ok(survey);
    assert.equal(survey.sourceUrl, 'https://webstatic.mihoyo.com/common/event/survey-user-v2/index.html?surveyId=25633');
    assert.deepEqual(survey.links, [
      { label: '有奖问卷', url: 'https://webstatic.mihoyo.com/common/event/survey-user-v2/index.html?surveyId=25633' },
    ]);

    // extractLinks 排除图片与不安全协议
    const extracted = extractLinks(
      '<a href="https://example.com/a.jpg">图</a><a href="javascript:void(0)">坏</a><a href="https://act.mihoyo.com/puzzle/hkrpg/e20261204version_123/index.html">点击前往</a>',
    );
    assert.deepEqual(extracted, [
      { label: '专题页', url: 'https://act.mihoyo.com/puzzle/hkrpg/e20261204version_123/index.html' },
    ]);
  });

  it('过滤防沉迷/公平运营/社媒/优化说明及空白标题公告，且全部输出符合 schema', () => {
    const { events } = parseHsrAnnouncements({ ...makeFixture(), region: 'cn' });
    for (const forbidden of ['防沉迷', '公平运营', '社媒聚合页', '已知问题说明']) {
      assert.equal(events.some((e) => e.title.includes(forbidden)), false, `不应包含: ${forbidden}`);
    }
    assert.equal(events.some((e) => !e.title.trim()), false);

    for (const ev of events) {
      assert.equal(ev.gameId, 'hsr');
      assert.equal(ev.region, 'cn');
      assert.equal(ev.isManual, false);
      assert.ok(CATEGORY_KEYS.includes(ev.category), `非法分类: ${ev.category}`);
      assert.equal(typeof ev.id, 'string');
      assert.equal(typeof ev.isLongTerm, 'boolean');
      assert.equal(ev.description.includes('<t '), false);
      assert.ok(Array.isArray(ev.tags));
    }
  });
});
