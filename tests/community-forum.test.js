/** 统一社区（饮食 + 运动）：话题、榜单、筛选、互动与渲染 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext } = require('./helpers');

function ctx() {
  return createContext({ loadExtras: true, exposeInternals: true });
}

const rawPosts = [
  { id: 'p1', author: '小林', category: '饮食', title: '鸡胸藜麦轻食碗', tags: ['今日轻食'], text: '鸡胸藜麦轻食碗\n香煎鸡胸 + 藜麦 + 西兰花，顶饱又好吃 #今日轻食', stats: { kcal: 420 }, likes: 128, time: '2 小时前', comments: [{ author: 'Amy', text: '看着就好吃' }], created_at: '2026-12-27T08:00:00Z' },
  { id: 's1', author: '大熊', category: '运动', sport: '跑步', text: '三文鱼能量碗，Omega-3 拉满 #增肌餐盘 #坚持日记', stats: { kcal: 610, minutes: 45, distance: 6.2 }, likes: 46, time: '昨天', comments: [], created_at: '2026-12-26T08:00:00Z' },
  { id: 'p3', author: 'Nina', category: '饮食', text: '牛油果全麦吐司，优质脂肪真的会让皮肤变好～', likes: 12, time: '前天', comments: [], created_at: '2026-12-25T08:00:00Z' }
];

describe('统一社区 · 纯逻辑', () => {
  test('解析新帖与旧帖：显式标题、话题标签、正文与分类归一', () => {
    const F = ctx().BalanceCommunityForum;
    const a = F.parsePost(rawPosts[0], 'community');
    assert.equal(a.title, '鸡胸藜麦轻食碗');
    assert.equal(a.tags.join(','), '今日轻食');
    assert.ok(a.body.includes('香煎鸡胸'));
    assert.ok(!a.body.includes('#今日轻食'));
    assert.equal(a.kcal, 420);
    assert.equal(a.category, '饮食');
    assert.equal(a.featured, true); // 128 赞 >= 80

    const b = F.parsePost(rawPosts[1], 'community');
    assert.equal(b.title, '三文鱼能量碗，Omega-3 拉满');
    assert.equal(b.tags.join(','), '增肌餐盘,坚持日记');
    assert.equal(b.category, '运动');
    assert.equal(b.featured, false);
    assert.equal(b.hot, 92); // 46 * 2

    const old = F.parsePost({ id: 'old', author: '旧用户', text: '周末轻食打卡：一碗杂粮饭配时蔬。', category: '减脂', likes: 5 }, 'community');
    assert.ok(old.title.length > 0 && old.title.length <= 26);
    assert.equal(old.category, '饮食'); // 历史分类归一到「饮食」
    assert.equal(old.tags.join(','), '饮食'); // 无话题时以分类兜底
    assert.equal(old.kcal, null);
    assert.ok(F.timeToMs('刚刚') > F.timeToMs('昨天'));
    assert.ok(F.timeToMs('昨天') > F.timeToMs('3 天前'));
  });

  test('话题榜、热帖榜与社区统计按热度聚合', () => {
    const F = ctx().BalanceCommunityForum;
    const posts = rawPosts.map(p => F.parsePost(p, 'community'));
    const topics = F.topicStats(posts);
    assert.ok(topics.length >= F.TOPICS.community.length); // 饮食与运动话题合并
    assert.equal(topics[0].key, '今日轻食');
    assert.equal(topics[0].count, 1);
    const tops = F.topPosts(posts, 2);
    assert.equal(tops[0].id, 'p1');
    assert.equal(tops.length, 2);
    const stats = F.communityStats(posts);
    assert.equal(stats.posts, 3);
    assert.equal(stats.authors, 3);
    assert.equal(stats.likes, 186);
    assert.equal(stats.comments, 1);
  });

  test('搜索、分类/话题筛选、排序、关注视图与分页', () => {
    const F = ctx().BalanceCommunityForum;
    const posts = rawPosts.map(p => F.parsePost(p, 'community'));
    assert.equal(F.filterPosts(posts, { category: '饮食' }).length, 2);
    assert.equal(F.filterPosts(posts, { category: '运动' }).length, 1);
    assert.equal(F.filterPosts(posts, { tag: '增肌餐盘' }).length, 1);
    assert.equal(F.filterPosts(posts, { query: '藜麦' }).length, 1);
    assert.equal(F.filterPosts(posts, { query: '看着就好吃' }).length, 1); // 命中评论
    assert.equal(F.filterPosts(posts, { sort: 'hot' })[0].id, 'p1');
    assert.equal(F.filterPosts(posts, { sort: 'featured' })[0].id, 'p1');
    assert.equal(F.filterPosts(posts, { view: 'following', followed: ['大熊'] })[0].id, 's1');
    assert.equal(F.filterPosts(posts, { view: 'saved', savedIds: ['p3'] })[0].id, 'p3');
    const pg = F.paginate(posts, 1, 2);
    assert.equal(pg.items.length, 2);
    assert.equal(pg.pages, 2);
    assert.equal(pg.hasMore, true);
    assert.equal(F.paginate(posts, 2, 2).items.length, 1);
  });

  test('楼中楼评论解析与编码', () => {
    const F = ctx().BalanceCommunityForum;
    const a = F.parseComment('@小林：这个搭配很棒！');
    assert.equal(a.replyTo, '小林');
    assert.equal(a.body, '这个搭配很棒！');
    assert.equal(F.formatReplyText('这个搭配很棒！', '小林'), '@小林：这个搭配很棒！');
    assert.equal(F.parseComment('普通评论').replyTo, '');
  });
});

describe('统一社区 · 持久化与界面', () => {
  test('关注 / 评论点赞 / 草稿按用户隔离并可重置', () => {
    const c = ctx();
    const S = c.BalanceStore;
    assert.equal(S.toggleFollow('小林').join(','), '小林');
    assert.equal(S.toggleCommentLike('community:p1:0').join(','), 'community:p1:0');
    S.setForumDraft('community', { title: '草稿标题', text: '草稿正文', tags: ['今日轻食'] });
    assert.equal(S.getForumDraft('community').title, '草稿标题');
    assert.equal(S.toggleFollow('小林').length, 0);
    S.setForumDraft('community', null);
    assert.equal(S.getForumDraft('community'), null);
    // 用户隔离：以独立登录页的账号为准
    S.setSession('demo', 'user');
    S.toggleFollow('大熊');
    S.setSession('other', 'user');
    assert.equal(S.getFollowing().length, 0);
    S.setSession('demo', 'user');
    assert.equal(S.getFollowing().length, 1);
    S.logout();
    S.resetAll('all');
    c.localStorage.clear();
    assert.equal(S.getFollowing().length, 0);
  });

  test('统一瀑布流与论坛侧栏渲染，饮食与运动混合展示', () => {
    const c = ctx();
    const App = c.BalanceApp;
    const UI = c.__forumTest;
    App.bindCommunity();
    App.cloudCache = rawPosts.map(p => Object.assign({ kind: 'post', board: 'community', owner_name: p.author, image_path: null }, p));
    App.offlineFeed = true;
    App.renderFeed();
    const feed = c.document.querySelector('#feed');
    assert.ok(feed.innerHTML.includes('cf-card'));
    assert.ok(feed.innerHTML.includes('鸡胸藜麦轻食碗'));
    assert.ok(feed.innerHTML.includes('#今日轻食'));
    assert.ok(feed.innerHTML.includes('🔥 420 kcal'));
    assert.ok(feed.innerHTML.includes('🥗 饮食') && feed.innerHTML.includes('🏃 运动'));
    const side = c.document.querySelector('#communitySidebar');
    assert.ok(side.innerHTML.includes('热门话题榜') && side.innerHTML.includes('热帖榜') && side.innerHTML.includes('社区数据'));
    const topics = c.document.querySelector('#communityTopicStrip');
    assert.ok(topics.innerHTML.includes('今日轻食'));
    assert.equal(c.document.querySelector('#communityFeedCount').textContent.includes('篇笔记'), true);
    const legacy = App.postCardHTML(c.BalanceStore.getPosts()[0], 'community');
    assert.ok(legacy.includes('post-card') && legacy.includes(c.BalanceStore.getPosts()[0].text));
    assert.equal(UI.state.community.cache.length, 3);
  });

  test('分类/话题筛选、视图切换与详情弹窗含评论楼中楼', () => {
    const c = ctx();
    const App = c.BalanceApp;
    const UI = c.__forumTest;
    App.bindCommunity();
    App.cloudCache = rawPosts.map(p => Object.assign({ kind: 'post', board: 'community', owner_name: p.author, image_path: null }, p));
    App.offlineFeed = true;
    App.renderFeed();
    UI.setCategory('运动');
    assert.ok(c.document.querySelector('#feed').innerHTML.includes('三文鱼能量碗'));
    assert.ok(!c.document.querySelector('#feed').innerHTML.includes('鸡胸藜麦轻食碗'));
    UI.setCategory('all');
    UI.setTag('增肌餐盘');
    assert.equal(c.document.querySelector('#feed').innerHTML.includes('三文鱼能量碗'), true);
    assert.equal(c.document.querySelector('#feed').innerHTML.includes('鸡胸藜麦轻食碗'), false);
    UI.setTag('增肌餐盘'); // 再次点击取消
    UI.setView('following');
    assert.ok(c.document.querySelector('#feed').innerHTML.includes('没有符合条件的笔记'));
    UI.setView('all');

    const detail = UI.detailHTML(UI.state.community.cache[0], '小林');
    assert.ok(detail.includes('cf-detail') && detail.includes('鸡胸藜麦轻食碗'));
    assert.ok(detail.includes('相关推荐') && detail.includes('cf-comment-form'));
    assert.ok(detail.includes('正在回复'));
    const comments = UI.commentsHTML({
      id: 'p1', offline: true,
      comments: [
        { author: '小林', text: '谢谢分享', time: '1 小时前' },
        { author: 'Amy', text: '@小林：我也试试', time: '30 分钟前' }
      ]
    }, '');
    assert.ok(comments.includes('cf-comment nested') && comments.includes('回复'));
  });

  test('发布器与详情弹窗 DOM 结构可用，图片完全可选', () => {
    const c = ctx();
    const UI = c.__forumTest;
    const html = UI.detailHTML(c.BalanceCommunityForum.parsePost(rawPosts[0], 'community'), '');
    assert.ok(html.includes('data-act="follow"') && html.includes('data-act="like"'));
    assert.ok(html.includes('cf-pick-tag') === false);
    const composer = UI.composerHTML({});
    assert.ok(composer.includes('id="cfPostKind"') && composer.includes('id="cfPostText"'));
    assert.ok(composer.includes('可选，不加图片也能直接发布'));
    assert.ok(!composer.includes('cf-library')); // 不展示精选图库与真人示例图
    UI.syncLogs([{ id: 'l1', date: '2026-12-27', typeLabel: '跑步', minutes: 35 }]);
    assert.equal(typeof UI.openComposer, 'function');
  });
});
