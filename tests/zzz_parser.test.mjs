import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildZzzAnnouncementUrls,
  fetchZzzAnnouncements,
} from '../src/games/zzz/fetcher.mjs';
import {
  stripEmoji,
  stripHtmlInline,
  extractZzzLinks,
  extractZzzRewards,
  parseZzzAnnouncements,
} from '../src/games/zzz/parser.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

const EMOJI_TEST_RE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u;

function makeFixture() {
  const versionContent = [
    '<p style="white-space: pre-wrap;">亲爱的绳匠：</p>',
    '<p style="white-space: pre-wrap;">以下是3.4版本——「长日终尽」的更新与补偿内容。</p>',
    '<p style="white-space: pre-wrap;">【更新开始时间】</p>',
    '<p style="white-space: pre-wrap;">2026/12/02 06:00（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">预计5个小时完成。</p>',
    '<p style="white-space: pre-wrap;">【补偿说明】</p>',
    '<p style="white-space: pre-wrap;">• 停服更新补偿</p>',
    '<p style="white-space: pre-wrap;">补偿内容：菲林*300</p>',
    '<p style="white-space: pre-wrap;">※领取时间截至3.4版本结束前，3.4版本结束时间为2027/01/13 06:00（UTC+8），该版本共持续42天，请绳匠注意。</p>',
    '<p style="white-space: pre-wrap;">• 问题修复补偿</p>',
    '<p style="white-space: pre-wrap;">补偿内容：菲林*300</p>',
    '<p style="white-space: pre-wrap;">请绳匠于2027/01/01 23:59（UTC+8）前上线收取。</p>',
    '<p style="white-space: pre-wrap;">七、全新活动</p>',
    '<p style="white-space: pre-wrap;">• 特别访客</p>',
    '<p style="white-space: pre-wrap;">登录即可获取限定S级代理人[知更鸟]，并同时获取养成补给！</p>',
    '<p style="white-space: pre-wrap;">活动时间：3.4版本更新后~2027/02/24 05:59（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">参与条件：绳网等级≥5级</p>',
    '<p style="white-space: pre-wrap;">• 惊喜派送中</p>',
    '<p style="white-space: pre-wrap;">累计登录7天即可获得[菲林]*1600！</p>',
    '<p style="white-space: pre-wrap;">活动时间：2027/01/01 10:00（服务器时间）~2027/01/12 03:59（服务器时间）</p>',
    '<p style="white-space: pre-wrap;">• 满格音浪大作战</p>',
    '<p style="white-space: pre-wrap;">完成活动，即可获得[菲林]、[邦布券]和各类养成材料奖励。</p>',
    '<p style="white-space: pre-wrap;">活动时间：2026/12/23 10:00（服务器时间）~2027/01/12 03:59（服务器时间）</p>',
    '<p style="white-space: pre-wrap;">• 畅所欲言茶话会！</p>',
    '<p style="white-space: pre-wrap;">完成活动委托，即可获得活动专属名片[茶话会主理人]、[菲林]和各类养成材料奖励。</p>',
    '<p style="white-space: pre-wrap;">活动时间：2026/12/09 10:00（服务器时间）~2027/01/04 03:59（服务器时间）</p>',
    '<p style="white-space: pre-wrap;">• 先遣赏金-区域巡防</p>',
    '<p style="white-space: pre-wrap;">活动期限内，「区域巡防」挑战奖励翻倍。</p>',
    '<p style="white-space: pre-wrap;">活动时间：2026/12/14 04:00（服务器时间） ~ 2026/12/19 03:59（服务器时间）</p>',
    '<p style="white-space: pre-wrap;">• 点映返礼</p>',
    '<p style="white-space: pre-wrap;">累计充值可得S级代理人&amp;音擎（可自选[卡芙卡]专属音擎）。</p>',
    '<p style="white-space: pre-wrap;">活动时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">八、全新玩法</p>',
    '<p style="white-space: pre-wrap;">• 迷宫诡域：拍卖大亨</p>',
    '<p style="white-space: pre-wrap;">活动时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">参与条件：绳网等级≥40级解锁</p>',
    '<p style="white-space: pre-wrap;">玩法说明：</p>',
    '<p style="white-space: pre-wrap;">• 拍卖大亨：盲盒竞拍。</p>',
    '<p style="white-space: pre-wrap;">奖励说明：</p>',
    '<p style="white-space: pre-wrap;">• 活动期间，参与可获得[菲林]、绳匠配饰[蛇我其谁]等奖励！</p>',
    '<p style="white-space: pre-wrap;">• 启幕编演：骑士初临</p>',
    '<p style="white-space: pre-wrap;">活动时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">玩法说明：</p>',
    '<p style="white-space: pre-wrap;">• 分为四幕。</p>',
    '<p style="white-space: pre-wrap;">奖励说明：</p>',
    '<p style="white-space: pre-wrap;">• 通关全部委托，可获得专属头像[邦布骑士在此]；可获得[菲林]、[高保真母盘]等奖励！</p>',
    '<p style="white-space: pre-wrap;">• 邦邦加农</p>',
    '<p style="white-space: pre-wrap;">快速传送装置。</p>',
    '<p style="white-space: pre-wrap;">九、其他更新内容</p>',
    '<p style="white-space: pre-wrap;">▶式舆防卫战</p>',
    '<p style="white-space: pre-wrap;">本次更新的「剧变节点」增益效果如下：</p>',
    '<p style="white-space: pre-wrap;">第一期：</p><p>防卫增益。</p>',
    '<p style="white-space: pre-wrap;">第二期：</p><p>异常增益。</p>',
    '<p style="white-space: pre-wrap;">第三期：</p><p>支援增益。</p>',
    '<p style="white-space: pre-wrap;">▶危局强袭战</p>',
    '<p style="white-space: pre-wrap;">第一期试炼：新生之结</p>',
    '<p style="white-space: pre-wrap;">※3.4版本第一期「危局强袭战」更新时间为2026/12/02 04:00（UTC+8）</p>',
    '<p style="white-space: pre-wrap;">第二期试炼：魇缚者</p>',
    '<p style="white-space: pre-wrap;">第三期试炼：库萨里库</p>',
    '<p style="white-space: pre-wrap;">▶零号空洞</p>',
    '<p style="white-space: pre-wrap;">新增战术棱镜方案。</p>',
  ].join('');

  const bannerContent = [
    '<p style="white-space: pre-wrap;">本期代理人与音擎调频活动时间为：3.4版本更新后 ~ 2027/01/12 14:59（服务器时间），包含如下内容：</p>',
    '<p style="white-space: pre-wrap;"><span>「燃夜为昼」调频活动</span></p>',
    '<p><img src="https://example.com/wan_zhou.jpg"></p>',
    '<p>活动期间，限定S级代理人[挽昼(燎源·锋御)]的调频获取概率将大幅提升！</p>',
    '<p style="white-space: pre-wrap;"><span>「蜃炎梦火」调频活动</span></p>',
    '<p><img src="https://example.com/wengine.png"></p>',
    '<p>活动期间，限定S级音擎[蜃炎梦火(锋御))]的调频获取概率将大幅提升！</p>',
    '<p style="white-space: pre-wrap;">【台前试镜 - 试玩关卡】活动</p>',
    '<p>• 参与条件：绳网等级≥8级</p>',
    '<p>• 活动时间：3.4版本更新后 ~ 2027/01/12 14:59（服务器时间）</p>',
  ].join('');

  const shopContent = [
    '<p>一、「今日穿搭」代理人时装上新</p>',
    '<p>【时装「挽昼·晴夜闲游」】</p>',
    '<p>• 在售时间：永久</p>',
    '<p>• 折扣时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p>• 时装价格：折扣期间时装售价为2680菲林底片，限时折扣结束后恢复为3280菲林底片，上架期间限购1次。</p>',
    '<p>【时装[知更鸟·银河律动]】</p>',
    '<p>• 在售时间：永久</p>',
    '<p>• 折扣时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p>• 时装价格：折扣期间时装售价为1350菲林底片，限时折扣结束后恢复为1680菲林底片，上架期间限购1次。</p>',
    '<p>二、「礼包商店」礼包上新</p>',
    '<p>【「星月漫步」限定礼盒】</p>',
    '<p>• 在售时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p>• 礼包价格：限时75折优惠，售价为2980菲林底片。</p>',
    '<p>• 礼包内容：包含挽昼时装「晴夜闲游」、专属称号「恩娜妲」、专属头像「红茶考论」、「糖果考论」。</p>',
    '<p>【「盛景邀约」限定礼盒】</p>',
    '<p>• 在售时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p>• 礼包内容：加密母带*10、丁尼*100000</p>',
    '<p>【「重映邀约」限定礼盒】</p>',
    '<p>• 在售时间：永久</p>',
    '<p>• 礼包内容：加密母带*10、丁尼*100000</p>',
    '<p>三、【启明寻光奖券】上架</p>',
    '<p>• 在售时间：3.4版本更新后~2027/01/13 05:59（UTC+8）</p>',
    '<p>• 礼包内容：购买后21日内累计登录10日共可获得菲林底片*240、菲林*760、原装芯片*60、丁尼*360000。</p>',
  ].join('');

  const topupContent = [
    '<p>【活动时间】</p><p>3.4版本更新后 ~ 2027/01/13 05:59（UTC+8）</p>',
    '<p>【活动奖励】</p><p><img src="https://example.com/topup.png"></p>',
    '<p>【纪念票根换算规则说明】</p>',
    '<p>• [菲林底片*6480] - 6480纪念票根</p>',
    '<p>【活动奖励】</p>',
    '<p>• 累计获取300纪念票根：[以太电池]*2</p>',
    '<p>• 累计获取1000纪念票根：[调律校音器]*1</p>',
    '<p>• 累计获取7000纪念票根：S级音擎[蛛蜕遗歌]、[音擎主控芯片]*4</p>',
    '<p>• 累计获取10000纪念票根：S级代理人[柚叶]、[特邀请柬]*2</p>',
  ].join('');

  const listData = {
    retcode: 0,
    data: {
      list: [
        {
          type_id: 3,
          type_label: '游戏公告',
          list: [
            {
              ann_id: 1374,
              tag_label: '常规公告',
              title: '<p style="white-space: pre-wrap;">3.4版本「长日终尽」更新公告</p>',
              subtitle: '3.4版本更新说明',
              start_time: '2026-12-02 06:00:00',
              end_time: '2027-01-13 06:00:00',
              banner: 'https://example.com/ver.jpg',
            },
            {
              ann_id: 1378,
              tag_label: '重要公告',
              title: '<p style="white-space: pre-wrap;">已知问题及游戏优化说明</p>',
              start_time: '2026-12-02 06:00:00',
              end_time: '2027-01-13 06:00:00',
            },
            {
              ann_id: 1396,
              tag_label: '常规公告',
              title: '<p style="white-space: pre-wrap;">养成指南上新丨卡芙卡养成材料预告</p>',
              start_time: '2026-12-26 10:00:00',
              end_time: '2026-12-31 23:59:59',
            },
            {
              ann_id: 242,
              tag_label: '常规公告',
              title: '<p style="white-space: pre-wrap;">防沉迷系统公告</p>',
              start_time: '2024-07-03 00:00:00',
              end_time: '2035-07-03 00:00:00',
            },
            {
              ann_id: 239,
              tag_label: '常规公告',
              title: '<p style="white-space: pre-wrap;">公平运营声明</p>',
              start_time: '2024-07-03 00:00:00',
              end_time: '2035-07-03 00:00:00',
            },
            {
              ann_id: 1382,
              tag_label: '重要公告',
              title: '<p style="white-space: pre-wrap;">购买挽昼时装「晴夜闲游」相关问题说明&amp;处理方案</p>',
              start_time: '2026-12-02 00:00:00',
              end_time: '2027-01-13 06:00:00',
            },
            {
              ann_id: 1365,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">「满格音浪大作战」活动说明</p>',
              start_time: '2026-12-21 12:30:00',
              end_time: '2027-01-12 03:59:59',
              banner: 'https://example.com/music.jpg',
            },
            {
              ann_id: 1363,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">「畅所欲言茶话会!」活动说明</p>',
              start_time: '2026-12-07 12:00:00',
              end_time: '2027-01-04 03:59:59',
            },
            {
              ann_id: 1369,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">「『嗯呢』从天降」活动说明</p>',
              start_time: '2026-12-21 12:00:00',
              end_time: '2027-01-12 03:59:59',
            },
            {
              ann_id: 1367,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">「回归丽都 梦现新生」活动说明</p>',
              start_time: '2026-12-02 10:00:00',
              end_time: '2027-01-13 05:59:59',
            },
            {
              ann_id: 1366,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">「潜能预演·惊雷飞羽」活动说明</p>',
              start_time: '2026-12-01 16:40:00',
              end_time: '2027-01-13 05:59:59',
            },
            {
              ann_id: 1357,
              tag_label: '卡池公告',
              title: '<p style="white-space: pre-wrap;">「卓越搭档」上新说明</p>',
              start_time: '2026-12-01 16:30:00',
              end_time: '2027-01-13 05:59:59',
            },
            {
              ann_id: 1358,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">3.4版本「丽都城募」说明</p>',
              start_time: '2026-12-01 16:20:00',
              end_time: '2027-01-11 03:59:59',
            },
            {
              ann_id: 1359,
              tag_label: '活动公告',
              title: '<p style="white-space: pre-wrap;">3.4版本「商城」上新说明</p>',
              start_time: '2026-11-30 19:00:00',
              end_time: '2027-01-13 05:59:59',
            },
            {
              ann_id: 1384,
              tag_label: '社群公告',
              title: '<p style="white-space: pre-wrap;">战绩更新 | 战绩新增「启幕编演」作战记录，快来查看吧！🔥</p>',
              start_time: '2026-12-02 18:00:00',
              end_time: '2027-01-12 23:59:59',
            },
          ],
        },
        {
          type_id: 4,
          type_label: '活动公告',
          list: [],
        },
      ],
      pic_list: [
        {
          type_label: '丽都资讯',
          type_list: [
            {
              list: [
                {
                  ann_id: 266,
                  title: '<p style="white-space: pre-wrap;">3.4版本限时频段</p>',
                  start_time: '2026-11-30 12:10:00',
                  end_time: '2027-01-12 14:59:59',
                  img: 'https://example.com/banners.jpg',
                },
                {
                  ann_id: 281,
                  title: '<p style="white-space: pre-wrap;">3.5 版本「在我们的时代里」前瞻特别节目预告</p>',
                  start_time: '2026-12-25 11:00:00',
                  // 模拟国际服 UTC+1 列表时间早于 UTC+8 开播时间的情况
                  end_time: '2026-12-30 12:30:00',
                  img: 'https://example.com/live.jpg',
                },
                {
                  ann_id: 275,
                  title: '<p style="white-space: pre-wrap;">「点映返礼」活动说明</p>',
                  start_time: '2026-11-30 14:00:00',
                  end_time: '2027-01-13 05:59:59',
                },
                {
                  ann_id: 269,
                  title: '<p style="white-space: pre-wrap;">新剧情：主线第三季第五章 「长日终尽」</p>',
                  start_time: '2026-11-30 19:10:00',
                  end_time: '2027-01-13 05:59:59',
                },
                {
                  ann_id: 277,
                  title: '',
                  start_time: '2026-12-01 18:00:00',
                  end_time: '2027-01-13 06:00:00',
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
        { ann_id: 1374, title: '<p>3.4版本「长日终尽」更新公告</p>', content: versionContent },
        {
          ann_id: 1382,
          title: '<p>购买挽昼时装「晴夜闲游」相关问题说明&amp;处理方案</p>',
          content: '<p>在2026/12/06 23:59（UTC+8）前购买了「晴夜闲游」时装（2680菲林底片）的绳匠，将返还400菲林底片。</p>',
        },
        {
          ann_id: 1365,
          title: '<p>「满格音浪大作战」活动说明</p>',
          content: '<p>【活动时间】</p><p>2026/12/23 10:00（服务器时间）~2027/01/12 03:59（服务器时间）</p><p>完成活动，即可获得[菲林]、[邦布券]和各类养成材料奖励。</p>',
        },
        {
          ann_id: 1363,
          title: '<p>「畅所欲言茶话会!」活动说明</p>',
          content: '<p>【活动时间】</p><p>2026/12/09 10:00（服务器时间）~2027/01/04 03:59（服务器时间）</p><p>完成活动委托，即可获得活动专属名片[茶话会主理人]、[菲林]和各类养成材料奖励。</p>',
        },
        {
          ann_id: 1369,
          title: '<p>「『嗯呢』从天降」活动说明</p>',
          content: '<p>【活动时间】</p><p>2026/12/23 10:00（服务器时间） ~ 2027/01/12 03:59（服务器时间）</p><p>累计登录7天即可获得[邦布券]*10！</p>',
        },
        {
          ann_id: 1367,
          title: '<p>「回归丽都 梦现新生」活动说明</p>',
          content: '<p>【活动时间】</p><p>3.4版本更新后 ~ 2027/01/13 05:59（UTC+8）</p><p>• 邀请好友最高可得[菲林]*340。</p><p>• 绑定邀请码可得[菲林]*60。</p>',
        },
        {
          ann_id: 1366,
          title: '<p>「潜能预演·惊雷飞羽」活动说明</p>',
          content: '<p>【活动时间】</p><p>3.4版本更新后 ~ 2027/01/13 05:59（UTC+8）</p><p>体验试玩关卡「潜能预演」。</p>',
        },
        {
          ann_id: 1357,
          title: '<p>「卓越搭档」上新说明</p>',
          content: '<p>「卓越搭档」上新！3.4版本更新后，S级邦布[梦游布]将永久加入邦布频段。</p>',
        },
        {
          ann_id: 1358,
          title: '<p>3.4版本「丽都城募」说明</p>',
          content: '<p>解锁「成长计划」，更可立即获得[菲林]*680与专属头像[星海携行]。解锁「典藏计划」，还可额外立即获得[菲林]*208与[以太电池]！提升等级可得专属名片[星际冒险之旅]、[「仓鼠笼」访问器]。</p><p>【活动时间】</p><p>3.4版本更新后 ~ 2027/01/11 03:59（服务器时间）</p><p>※ 2027/01/11 02:59（服务器时间）将关闭本次活动中「成长计划」「典藏计划」「计划升级」的购买。</p>',
        },
        {
          ann_id: 1359,
          title: '<p>3.4版本「商城」上新说明</p>',
          content: shopContent,
        },
        {
          ann_id: 1384,
          title: '<p>战绩更新 | 战绩新增「启幕编演」作战记录，快来查看吧！</p>',
          content: '<p>新增「启幕编演」作战记录</p><p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://act.mihoyo.com/puzzle/zzz/pz_NfCKrcDKmA/index.html?mhy_presentation_style=fullscreen\');">前往战绩工具</a></p>',
        },
      ],
      pic_list: [
        { ann_id: 266, title: '<p>3.4版本限时频段</p>', content: bannerContent },
        {
          ann_id: 281,
          title: '<p>3.5 版本「在我们的时代里」前瞻特别节目预告</p>',
          content: '<p>《绝区零》3.5 版本「在我们的时代里」前瞻特别节目，将于 12月30日 19:30 (UTC+8) 正式开启！</p><p>节目直播期间也将发放限定兑换码福利。</p><p><a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://live.bilibili.com/32805602?broadcast_type=0\');">前往预约</a></p>',
        },
        { ann_id: 275, title: '<p>「点映返礼」活动说明</p>', content: topupContent },
        {
          ann_id: 269,
          title: '<p>新剧情：主线第三季第五章 「长日终尽」</p>',
          content: '<p>【开放时间】</p><p>3.4版本更新后永久开放。</p>',
        },
      ],
    },
  };

  return { listData, contentData };
}

describe('绝区零公告抓取器', () => {
  it('构建正确的国服与国际服公告 API 地址', () => {
    const cn = buildZzzAnnouncementUrls('cn');
    const global = buildZzzAnnouncementUrls('global');
    assert.match(cn.listUrl, /announcement-api\.mihoyo\.com\/common\/nap_cn\/announcement\/api\/getAnnList/);
    assert.match(cn.contentUrl, /game=nap/);
    assert.match(cn.contentUrl, /game_biz=nap_cn/);
    assert.match(cn.contentUrl, /region=prod_gf_cn/);
    assert.match(global.listUrl, /sg-announcement-api\.hoyoverse\.com\/common\/nap_global\/announcement\/api\/getAnnList/);
    assert.match(global.contentUrl, /game_biz=nap_global/);
    assert.match(global.contentUrl, /region=prod_gf_jp/);
  });

  it('fetchZzzAnnouncements 使用注入 fetchImpl 并行拉取并返回元数据', async () => {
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
    const res = await fetchZzzAnnouncements('global', { fetchImpl: fakeFetch, timeoutMs: 3000 });
    assert.equal(called.length, 2);
    assert.equal(res.region, 'global');
    assert.ok(res.fetchedAt);
    assert.equal(res.listData.retcode, 0);
    assert.equal(res.contentData.retcode, 0);
  });

  it('fetchZzzAnnouncements 国服主域名失败时自动切换官方备用域名', async () => {
    const calledHosts = [];
    const fakeFetch = async (url) => {
      const host = new URL(url).host;
      calledHosts.push(host);
      if (host === 'announcement-api.mihoyo.com') {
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
    const res = await fetchZzzAnnouncements('cn', { fetchImpl: fakeFetch, timeoutMs: 3000 });
    assert.ok(calledHosts.includes('announcement-api.mihoyo.com'));
    assert.match(res.sourceUrl, /api-takumi\.mihoyo\.com/);
    assert.equal(res.listData.retcode, 0);
  });
});

describe('绝区零辅助函数', () => {
  it('stripHtmlInline 剥离 HTML 包裹、解码实体并去除 emoji', () => {
    assert.equal(
      stripHtmlInline('<p style="white-space: pre-wrap;">购买挽昼时装「晴夜闲游」相关问题说明&amp;处理方案🔥</p>'),
      '购买挽昼时装「晴夜闲游」相关问题说明&处理方案',
    );
    assert.equal(stripEmoji('▶式舆防卫战 ★ 精选 🎮✨'), '▶式舆防卫战 ★ 精选');
  });

  it('extractZzzLinks 解包 openInBrowser 并排除图片/危险协议', () => {
    const links = extractZzzLinks(
      '<a href="javascript:miHoYoGameJSSDK.openInBrowser(\'https://live.bilibili.com/32805602\');">前往预约</a>' +
      '<a href="https://example.com/a.jpg">图</a>' +
      '<a href="javascript:alert(1)">坏</a>' +
      '<a href="https://act.mihoyo.com/puzzle/zzz/pz_NfCKrcDKmA/index.html?mhy_presentation_style=fullscreen">前往战绩工具</a>',
    );
    assert.deepEqual(links, [
      { label: 'B站直播', url: 'https://live.bilibili.com/32805602' },
      { label: '战绩工具', url: 'https://act.mihoyo.com/puzzle/zzz/pz_NfCKrcDKmA/index.html?mhy_presentation_style=fullscreen' },
    ]);
  });

  it('extractZzzRewards 诚实提取奖励并跳过售价/退款行', () => {
    assert.equal(
      extractZzzRewards('折扣期间时装售价为2680菲林底片，限时折扣结束后恢复为3280菲林底片。\n返还400菲林底片。'),
      null,
    );
    assert.equal(
      extractZzzRewards('累计登录7天即可获得[菲林]*1600与[「仓鼠笼」访问器]！'),
      '菲林*1600、仓鼠笼访问器',
    );
    assert.equal(
      extractZzzRewards('累计登录7天即可获赠[菲林]*240、绳匠配饰[「帕姆」趴趴]等奖励！'),
      '配饰「「帕姆」趴趴」、菲林*240',
    );
  });
});

describe('绝区零公告解析器 parseZzzAnnouncements', () => {
  it('提取版本周期、相对时间锚点与补偿邮件截止', () => {
    const { events, version, warnings } = parseZzzAnnouncements({ ...makeFixture(), region: 'cn' });
    assert.deepEqual(warnings, []);
    assert.equal(version.number, '3.4');
    assert.equal(version.name, '长日终尽');
    assert.equal(version.updateStartTime, '2026-12-02T06:00:00+08:00');
    assert.equal(version.updateEndTime, '2026-12-02T11:00:00+08:00');
    assert.equal(version.endTime, '2027-01-13T06:00:00+08:00');

    const verEvent = events.find((e) => e.category === 'version');
    assert.ok(verEvent);
    assert.equal(verEvent.id, 'zzz:cn:version:3.4');
    assert.equal(verEvent.title, '3.4版本「长日终尽」');
    assert.equal(verEvent.rewards, '停服更新及修复补偿合计菲林*600');

    const fixComp = events.find((e) => e.title.includes('问题修复补偿'));
    assert.ok(fixComp);
    assert.equal(fixComp.category, 'login');
    assert.equal(fixComp.endTime, '2027-01-01T23:59:00+08:00');
    assert.equal(fixComp.rewards, '菲林*300');
  });

  it('拆分限时频段卡池与常驻「卓越搭档」邦布池，且潜能预演保持为 event', () => {
    const { events } = parseZzzAnnouncements({ ...makeFixture(), region: 'cn' });
    const banners = events.filter((e) => e.category === 'banner');
    assert.equal(banners.length, 3);

    const wanzhou = banners.find((b) => b.title === '角色池：挽昼');
    assert.ok(wanzhou);
    assert.equal(wanzhou.startTime, '2026-12-02T11:00:00+08:00');
    assert.equal(wanzhou.endTime, '2027-01-12T14:59:00+08:00');
    assert.equal(wanzhou.bannerImage, 'https://example.com/wan_zhou.jpg');

    const wengine = banners.find((b) => b.title === '音擎池：蜃炎梦火');
    assert.ok(wengine);
    assert.equal(wengine.bannerImage, 'https://example.com/wengine.png');

    const bangboo = banners.find((b) => b.title.includes('卓越搭档'));
    assert.ok(bangboo);
    assert.equal(bangboo.isLongTerm, true);
    assert.equal(bangboo.endTime, null);
    assert.match(bangboo.title, /梦游布/);

    const potential = events.find((e) => e.title.includes('潜能预演'));
    assert.ok(potential);
    assert.equal(potential.category, 'event');

    const trial = events.find((e) => e.title.includes('台前试镜'));
    assert.ok(trial);
    assert.equal(trial.title, '台前试镜 - 试玩关卡');
    assert.equal(trial.category, 'event');
  });

  it('正确分类丽都城募、商城特惠（排除售价误判）、点映返礼（排除充值面额）', () => {
    const { events } = parseZzzAnnouncements({ ...makeFixture(), region: 'cn' });
    const bp = events.find((e) => e.title.includes('丽都城募'));
    assert.ok(bp);
    assert.equal(bp.category, 'bp');
    assert.equal(bp.endTime, '2027-01-11T03:59:00+08:00');
    assert.match(bp.subtitle, /2027\/01\/11 02:59/);
    assert.match(bp.rewards, /菲林\*680/);
    assert.match(bp.rewards, /仓鼠笼访问器/);

    const outfit = events.find((e) => e.title === '时装「挽昼·晴夜闲游」');
    assert.ok(outfit);
    assert.equal(outfit.category, 'bp');
    assert.equal(outfit.rewards, '时装「挽昼·晴夜闲游」');
    assert.equal(outfit.rewards.includes('菲林底片'), false);
    assert.equal(outfit.isLongTerm, false);
    assert.equal(outfit.endTime, '2027-01-13T05:59:00+08:00');

    const permanentBundle = events.find((e) => e.title.includes('重映邀约'));
    assert.ok(permanentBundle);
    assert.equal(permanentBundle.isLongTerm, true);
    assert.match(permanentBundle.rewards, /加密母带\*10/);

    const voucher = events.find((e) => e.title === '启明寻光奖券');
    assert.ok(voucher);
    assert.match(voucher.rewards, /菲林底片\*240/);
    assert.match(voucher.rewards, /菲林\*760/);

    const topup = events.filter((e) => e.title.includes('点映返礼'));
    assert.equal(topup.length, 1);
    assert.equal(topup[0].category, 'bp');
    assert.match(topup[0].rewards, /以太电池\*2/);
    assert.equal(topup[0].rewards.includes('6480'), false);
  });

  it('提取活动、签到、玩法、高难轮换、前瞻直播并正确去重与规避海外时区倒挂', () => {
    const { events } = parseZzzAnnouncements({ ...makeFixture(), region: 'cn' });

    const special = events.find((e) => e.title === '特别访客');
    assert.ok(special);
    assert.equal(special.category, 'login');
    assert.match(special.rewards, /S级代理人「知更鸟」/);

    const surprise = events.find((e) => e.title === '惊喜派送中');
    assert.ok(surprise);
    assert.equal(surprise.category, 'login');
    assert.equal(surprise.rewards, '菲林*1600');

    const music = events.filter((e) => e.title.includes('满格音浪大作战'));
    assert.equal(music.length, 1);
    assert.equal(music[0].category, 'event');
    assert.equal(music[0].bannerImage, 'https://example.com/music.jpg');

    const tea = events.filter((e) => e.title.includes('畅所欲言茶话会'));
    assert.equal(tea.length, 1);
    assert.match(tea[0].rewards, /名片「茶话会主理人」/);

    const bangbooLogin = events.filter((e) => e.title.includes('从天降'));
    assert.equal(bangbooLogin.length, 1);
    assert.equal(bangbooLogin[0].category, 'login');
    assert.equal(bangbooLogin[0].rewards, '邦布券*10');

    const returning = events.find((e) => e.title.includes('回归丽都'));
    assert.ok(returning);
    assert.equal(returning.category, 'login');
    assert.match(returning.rewards, /菲林\*340/);

    const doubleDrop = events.find((e) => e.title.includes('先遣赏金'));
    assert.ok(doubleDrop);
    assert.equal(doubleDrop.rewards, null);

    // 全新玩法只保留限时项目，排除“邦邦加农”
    assert.ok(events.some((e) => e.title.includes('拍卖大亨')));
    assert.ok(events.some((e) => e.title.includes('启幕编演') && e.category === 'endgame'));
    assert.equal(events.some((e) => e.title.includes('邦邦加农')), false);

    // 高难轮换
    const shiyu = events.find((e) => e.title.includes('式舆防卫战'));
    assert.ok(shiyu);
    assert.equal(shiyu.category, 'endgame');
    assert.equal(shiyu.rewards, null);

    const deadly = events.find((e) => e.title.includes('危局强袭战'));
    assert.ok(deadly);
    assert.equal(deadly.category, 'endgame');
    assert.equal(deadly.startTime, '2026-12-02T04:00:00+08:00');
    assert.equal(deadly.rewards, null);

    // 前瞻直播：使用正文开播时间且不出现 endTime < startTime
    const live = events.find((e) => e.title.includes('前瞻特别节目'));
    assert.ok(live);
    assert.equal(live.category, 'community');
    assert.equal(live.startTime, '2026-12-30T19:30:00+08:00');
    assert.equal(live.endTime, null);
    assert.equal(live.isLongTerm, false);
    assert.equal(live.links[0].label, 'B站直播');

    // 战绩更新链接与社群分类
    const battleRecord = events.find((e) => e.title.includes('战绩更新'));
    assert.ok(battleRecord);
    assert.equal(battleRecord.category, 'community');
    assert.equal(battleRecord.links[0].label, '战绩工具');

    // 购买问题说明不得误归类为 bp，也不得将退款菲林底片当作奖励
    const refund = events.find((e) => e.title.includes('相关问题说明'));
    assert.ok(refund);
    assert.equal(refund.category, 'other');
    assert.equal(refund.rewards, null);
    assert.equal(refund.title.includes('<p'), false);
    assert.equal(refund.title.includes('&amp;'), false);

    // 主线剧情标记常驻
    const story = events.find((e) => e.title.includes('新剧情'));
    assert.ok(story);
    assert.equal(story.category, 'other');
    assert.equal(story.isLongTerm, true);
  });

  it('过滤噪声公告、不含 HTML 标签与 emoji，全部输出符合 schema', () => {
    const { events } = parseZzzAnnouncements({ ...makeFixture(), region: 'cn' });
    for (const forbidden of ['已知问题及游戏优化说明', '养成指南上新', '防沉迷', '公平运营']) {
      assert.equal(events.some((e) => e.title.includes(forbidden)), false, `不应包含: ${forbidden}`);
    }
    assert.equal(events.some((e) => !e.title.trim()), false);

    for (const ev of events) {
      assert.equal(ev.gameId, 'zzz');
      assert.equal(ev.region, 'cn');
      assert.equal(ev.isManual, false);
      assert.ok(CATEGORY_KEYS.includes(ev.category), `非法分类: ${ev.category}`);
      assert.match(ev.id, /^zzz:cn:/);
      assert.equal(typeof ev.isLongTerm, 'boolean');
      assert.equal(ev.title.includes('<'), false, `标题残留 HTML: ${ev.title}`);
      assert.equal(EMOJI_TEST_RE.test(ev.title), false, `标题含 emoji: ${ev.title}`);
      assert.equal(EMOJI_TEST_RE.test(ev.subtitle), false, `副标题含 emoji: ${ev.subtitle}`);
      if (ev.rewards) assert.equal(EMOJI_TEST_RE.test(ev.rewards), false, `奖励含 emoji: ${ev.rewards}`);
      if (ev.links !== undefined) {
        assert.ok(Array.isArray(ev.links) && ev.links.length > 0);
      }
      assert.ok(Array.isArray(ev.tags));
    }
  });
});
