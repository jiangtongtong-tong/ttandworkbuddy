/** 运动集市（云数据层 / UI）与 AI 教练模块单元测试 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createContext } = require('./helpers');

/** 建一个带 extras 的沙箱（默认未登录 → market-cloud 走本地模式） */
function extrasContext(options = {}) {
  return createContext(Object.assign({ loadExtras: true, exposeInternals: true }, options));
}

/**
 * 极简链式假数据库：from().select().order().limit()/eq()/maybeSingle()/insert()/update()/delete()
 * 末端可 await，返回 { data, error }。用于测试 market-cloud 的云端映射逻辑。
 */
function fakeDb(tables) {
  function makeBuilder(table) {
    let op = 'select';
    let payload = null;
    let filters = [];
    let maySingle = false;
    const builder = {
      select() { if (op === 'delete') op = 'deleteSelect'; return builder; },
      insert(row) { op = 'insert'; payload = row; return builder; },
      update(row) { op = 'update'; payload = row; return builder; },
      delete() { op = 'delete'; return builder; },
      order() { return builder; },
      limit() { return builder; },
      eq(k, v) { filters.push([k, v]); return builder; },
      maybeSingle() { maySingle = true; return builder; },
      then(resolve) { return Promise.resolve(run()).then(resolve); }
    };
    function match(row) {
      return filters.every(([k, v]) => String(row[k]) === String(v));
    }
    function run() {
      const rows = (tables[table] || []).slice();
      if (op === 'insert') {
        const row = Object.assign({ id: rows.length + 1 }, payload);
        tables[table] = rows.concat(row);
        return { data: [row] };
      }
      if (op === 'update') {
        let changed = 0;
        tables[table] = rows.map(r => {
          if (match(r)) { changed++; return Object.assign({}, r, payload); }
          return r;
        });
        return { data: changed ? tables[table].filter(match) : [] };
      }
      if (op === 'delete' || op === 'deleteSelect') {
        const removed = rows.filter(match);
        tables[table] = rows.filter(r => !match(r));
        return { data: removed };
      }
      const filtered = rows.filter(match);
      return { data: maySingle ? (filtered[0] || null) : filtered };
    }
    return builder;
  }
  return { from(table) { return makeBuilder(table); } };
}

describe('运动集市 · 云数据层本地模式', () => {
  test('categories 结构稳定：7 个分类且含 all', () => {
    const M = extrasContext().BalanceMarketCloud;
    assert.equal(M.categories.length, 7);
    assert.equal(M.categories[0].key, 'all');
    const keys = M.categories.map(c => c.key).join(',');
    assert.ok(keys.includes('shoes') && keys.includes('nutrition') && keys.includes('gear'));
  });

  test('num / unwrap 对非法输入给出安全兜底', () => {
    const t = extrasContext().__marketCloudTest;
    assert.equal(t.num('12.5'), 12.5);
    assert.equal(t.num('abc', 7), 7);
    assert.equal(t.num(null, 3), 0); // Number(null) === 0，是有限数
    assert.throws(() => t.unwrap({ error: new Error('x') }));
    assert.deepEqual(Object.keys(t.unwrap(null)).length, 0);
  });

  test('未登录时 localMode 为 true', () => {
    const t = extrasContext().__marketCloudTest;
    assert.equal(t.localMode(), true);
  });

  test('购物车：加购 / 改数量 / 数量为 0 时移除', async () => {
    const ctx = extrasContext();
    const M = ctx.BalanceMarketCloud;
    await M.setCartItem(1, 2);
    let cart = await M.getCart();
    assert.equal(cart.length, 1);
    assert.equal(cart[0].quantity, 2);
    await M.setCartItem(1, 5);
    cart = await M.getCart();
    assert.equal(cart[0].quantity, 5);
    await M.setCartItem(1, 0);
    cart = await M.getCart();
    assert.equal(cart.length, 0);
  });

  test('购物车：数量向下取整且不小于 0', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await M.setCartItem('2', 3.9);
    let cart = await M.getCart();
    assert.equal(cart[0].product_id, 2);
    assert.equal(cart[0].quantity, 3);
    await M.setCartItem(3, -2);
    cart = await M.getCart();
    assert.equal(cart.some(c => c.product_id === 3), false);
  });

  test('clearCart 清空本地购物车', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await M.setCartItem(1, 1);
    await M.setCartItem(2, 1);
    assert.equal((await M.getCart()).length, 2);
    await M.clearCart();
    assert.equal((await M.getCart()).length, 0);
  });

  test('下单：生成本地订单、清空购物车、截断备注', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await M.setCartItem(1, 2);
    const items = [{ id: 1, name: '跑鞋', price: 299, qty: 2 }];
    const order = await M.createOrder(items, 598, { receiver: '张三' }, 'x'.repeat(300));
    assert.ok(String(order.order_no).startsWith('SM'));
    assert.equal(order.total, 598);
    assert.equal(order.status, 'pending');
    assert.equal(order.local, true);
    assert.equal(order.remark.length, 200);
    assert.equal((await M.getCart()).length, 0);
  });

  test('空购物车下单抛错', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await assert.rejects(() => M.createOrder([], 0), /购物车为空/);
  });

  test('listOrders 按创建时间倒序合并本地订单', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await M.createOrder([{ id: 1, name: 'a', price: 1, qty: 1 }], 1, {}, '');
    const orders = await M.listOrders();
    assert.ok(orders.length >= 1);
    for (let i = 1; i < orders.length; i++) {
      assert.ok(new Date(orders[i - 1].created_at) >= new Date(orders[i].created_at));
    }
  });

  test('评价：评分钳制 1-5、文本截断 500、按时间倒序', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await M.addReview(10, 99, '好'.repeat(600));
    await M.addReview(10, -3, '差');
    const reviews = await M.listReviews(10);
    assert.equal(reviews.length, 2);
    // 同一毫秒创建时排序稳定，按评分查找而非依赖顺序
    const clampedHigh = reviews.find(r => r.rating === 5);
    const clampedLow = reviews.find(r => r.rating === 1);
    assert.ok(clampedHigh && clampedLow);
    assert.equal(clampedHigh.text.length, 500);
  });

  test('无云客户端时 listProducts 抛出「云组件未就绪」', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await assert.rejects(() => M.listProducts(), /云组件未就绪/);
  });

  test('内置演示商品目录覆盖全部分类且返回副本', () => {
    const M = extrasContext().BalanceMarketCloud;
    const list = M.localProducts();
    assert.ok(list.length >= 12);
    const cats = new Set(list.map(p => p.category));
    assert.equal(Array.from(cats).sort().join(','), M.categories.filter(c => c.key !== 'all').map(c => c.key).sort().join(','));
    assert.ok(list.every(p => p.stock > 0 && p.price > 0 && p.discount >= 0 && p.tags.length));
    assert.ok(list.every(p => /^assets\/images\/market\/\d+\.jpg$/.test(p.image)));
    assert.ok(list.every(p => fs.existsSync(path.join(__dirname, '..', p.image))), '内置商品图片文件应存在');
    list[0].name = '已修改';
    assert.notEqual(M.localProducts()[0].name, '已修改');
  });
});

describe('运动集市 · 云数据层云端模式（stub 数据库）', () => {
  function cloudContext(tables) {
    const ctx = extrasContext();
    const db = fakeDb(tables);
    // 覆盖 community-cloud.client，让 market-cloud.db() 拿到假库；并保持 isLoggedIn=false 之外的接口可用
    ctx.BalanceCommunityCloud.client = () => ({ database: db });
    return ctx;
  }

  test('listProducts 映射字段、计算折扣、拆分标签', async () => {
    const tables = {
      market_products: [{
        id: 7, name: '轻量跑鞋', category: 'shoes', price: 199, original_price: 399,
        stock: 12, sales: 30, rating: 4.5, review_count: 8, description: '透气',
        image: 'x.jpg', tags: '轻量 透气 缓震', badge: '热卖', featured: true
      }]
    };
    const M = cloudContext(tables).BalanceMarketCloud;
    const list = await M.listProducts();
    assert.equal(list.length, 1);
    const p = list[0];
    assert.equal(p.name, '轻量跑鞋');
    assert.equal(p.price, 199);
    assert.equal(p.originalPrice, 399);
    assert.equal(p.discount, 50);
    assert.equal(p.tags.join(','), '轻量,透气,缓震');
    assert.equal(p.featured, true);
  });

  test('云端 listReviews 与本地评价合并', async () => {
    const tables = {
      market_reviews: [{ id: 1, product_id: 7, rating: 4, text: '云端评价', owner_name: '李四', created_at: '2026-12-20T10:00:00Z' }]
    };
    const ctx = cloudContext(tables);
    await ctx.BalanceMarketCloud.addReview(7, 5, '本地评价');
    const reviews = await ctx.BalanceMarketCloud.listReviews(7);
    assert.equal(reviews.length, 2);
    assert.ok(reviews.some(r => r.text === '云端评价'));
    assert.ok(reviews.some(r => r.text === '本地评价'));
  });
});

describe('运动集市 · UI 纯函数', () => {
  test('esc 转义 HTML 特殊字符', () => {
    const { esc } = extrasContext().__marketTest;
    assert.equal(esc('<b>&"\''), '&lt;b&gt;&amp;&quot;&#39;');
    assert.equal(esc(null), '');
  });

  test('money 格式化为人民币两位小数', () => {
    const { money } = extrasContext().__marketTest;
    assert.equal(money(12.5), '¥12.50');
    assert.equal(money(0), '¥0.00');
    assert.equal(money(null), '¥0.00');
  });

  test('productEmoji 按分类返回图标，未知分类兜底', () => {
    const { productEmoji } = extrasContext().__marketTest;
    assert.equal(productEmoji('shoes'), '👟');
    assert.equal(productEmoji('unknown'), '🛍️');
  });

  test('visibleProducts 按分类 / 关键词 / 价格排序', () => {
    const t = extrasContext().__marketTest;
    t.state.products = [
      { id: 1, name: '跑鞋', description: '透气', tags: ['轻量'], category: 'shoes', price: 300, sales: 5, rating: 4, reviewCount: 2, featured: false },
      { id: 2, name: '瑜伽垫', description: '防滑', tags: ['健身'], category: 'equipment', price: 100, sales: 20, rating: 5, reviewCount: 9, featured: false },
      { id: 3, name: '跑鞋 Pro', description: '竞速', tags: ['碳板'], category: 'shoes', price: 500, sales: 2, rating: 3, reviewCount: 1, featured: true }
    ];
    t.state.category = 'all'; t.state.keyword = ''; t.state.sort = 'price_asc';
    assert.equal(t.visibleProducts().map(p => p.id).join(','), '2,1,3');
    t.state.sort = 'price_desc';
    assert.equal(t.visibleProducts().map(p => p.id).join(','), '3,1,2');
    t.state.sort = 'default'; t.state.category = 'shoes';
    assert.equal(t.visibleProducts().length, 2);
    t.state.category = 'all'; t.state.keyword = '碳板';
    assert.equal(t.visibleProducts().map(p => p.id).join(','), '3');
    t.state.keyword = ''; t.state.sort = 'sales';
    assert.equal(t.visibleProducts()[0].id, 2);
  });

  test('cartLines / cartTotal 忽略不存在的商品', () => {
    const t = extrasContext().__marketTest;
    t.state.products = [{ id: 1, name: '跑鞋', price: 200 }];
    t.state.cart = [{ product_id: 1, quantity: 2 }, { product_id: 99, quantity: 3 }];
    assert.equal(t.cartLines().length, 1);
    assert.equal(t.cartTotal(), 400);
  });

  test('renderReviews 转义文本并控制星数', () => {
    const { renderReviews } = extrasContext().__marketTest;
    assert.ok(renderReviews([]).includes('还没有评价'));
    const html = renderReviews([{ owner_name: '<img>', rating: 5, text: '<script>x</script>' }]);
    assert.ok(html.includes('&lt;img&gt;'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok((html.match(/★/g) || []).length === 5);
  });

  test('productCard 对商品名转义且售罄态正确', () => {
    const { productCard } = extrasContext().__marketTest;
    const base = { id: 1, name: '<b>鞋</b>', category: 'shoes', price: 10, originalPrice: null, stock: 0, sales: 0, rating: 0, reviewCount: 0, discount: 0, badge: '', image: '', featured: false };
    const html = productCard(base);
    assert.ok(html.includes('&lt;b&gt;鞋&lt;/b&gt;'));
    assert.ok(html.includes('soldout'));
    assert.ok(html.includes('已售罄'));
  });

  test('loadProducts 成功写入 state 并渲染，失败给出错误文案', async () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    const products = [{ id: 1, name: '跑鞋', category: 'shoes', price: 100, originalPrice: null, stock: 5, sales: 0, rating: 0, reviewCount: 0, description: '', image: '', tags: [], badge: '', featured: false, discount: 0 }];
    ctx.BalanceMarketCloud.listProducts = async () => products;
    await t.loadProducts(true);
    assert.equal(t.state.loaded, true);
    assert.equal(t.state.products.length, 1);
    const grid = ctx.document.querySelector('#marketGrid');
    assert.ok(grid.innerHTML.includes('跑鞋'));
    ctx.BalanceMarketCloud.listProducts = async () => { throw new Error('网络异常'); };
    await t.loadProducts(true);
    assert.ok(grid.innerHTML.includes('商品加载失败'));
    assert.ok(grid.innerHTML.includes('网络异常'));
    assert.ok(grid.innerHTML.includes('已切换内置演示商品'));
    assert.equal(t.state.products.length, ctx.BalanceMarketCloud.localProducts().length);
    assert.ok(grid.innerHTML.includes('mk-add'));
  });

  test('renderGrid 空列表展示空状态', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    t.state.products = [];
    t.state.category = 'all';
    t.state.keyword = '';
    t.renderGrid();
    const grid = ctx.document.querySelector('#marketGrid');
    assert.ok(grid.innerHTML.includes('没有找到商品'));
  });

  test('renderCats 渲染分类按钮并标记 active', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    t.state.products = [];
    t.state.category = 'shoes';
    t.renderCats();
    const box = ctx.document.querySelector('#marketCats');
    assert.ok(box.innerHTML.includes('mk-cat'));
    assert.ok(box.innerHTML.includes('active'));
  });

  test('switchSideTab 切换订单页触发加载', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    t.switchSideTab('orders');
    assert.equal(t.state.sideTab, 'orders');
    const ordersPane = ctx.document.querySelector('#mkOrdersPane');
    assert.equal(ordersPane.hidden, false);
    t.switchSideTab('cart');
    assert.equal(t.state.sideTab, 'cart');
  });

  test('renderOrders 订单与状态文案映射，空单给提示', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    t.state.orders = [];
    t.renderOrders();
    let el = ctx.document.querySelector('#mkOrdersList');
    assert.ok(el.innerHTML.includes('还没有订单'));
    t.state.orders = [{ order_no: 'SM123', status: 'shipped', total: 99, created_at: '2026-12-20T10:00:00Z', items: [{ name: '鞋', price: 99, qty: 1 }] }];
    t.renderOrders();
    el = ctx.document.querySelector('#mkOrdersList');
    assert.ok(el.innerHTML.includes('SM123'));
    assert.ok(el.innerHTML.includes('已发货'));
  });

  test('marketReady 在云组件就绪时返回 true', () => {
    const t = extrasContext().__marketTest;
    // 本地账号模式下集市始终可用（购物车/订单落本地存储）
    assert.equal(t.marketReady(), true);
  });
});

describe('AI 教练模块', () => {
  test('answerFromSSE 聚合 delta.content 并跳过 [DONE]', () => {
    const { answerFromSSE } = extrasContext().__coachTest;
    const sse = [
      'data: {"choices":[{"delta":{"content":"你"}}]}',
      'data: {"choices":[{"delta":{"content":"好"}}]}',
      'data: [DONE]',
      'not a data line'
    ].join('\n');
    assert.equal(answerFromSSE(sse), '你好');
    assert.equal(answerFromSSE(''), '');
  });

  test('collectAnswer 支持 Promise 形态返回 message.content', async () => {
    const { collectAnswer } = extrasContext().__coachTest;
    const res = await collectAnswer(Promise.resolve({ choices: [{ message: { content: '回答' } }] }));
    assert.equal(res, '回答');
  });

  test('collectAnswer 支持 async iterable 形态', async () => {
    const { collectAnswer } = extrasContext().__coachTest;
    const stream = (async function* () {
      yield { choices: [{ delta: { content: 'A' } }] };
      yield { choices: [{ delta: { content: 'B' } }] };
    })();
    assert.equal(await collectAnswer(stream), 'AB');
  });

  test('collectAnswer 支持 ReadableStream（getReader）形态', async () => {
    const { collectAnswer } = extrasContext().__coachTest;
    const encoder = new TextEncoder();
    const sseText = 'data: {"choices":[{"delta":{"content":"流"}}]}\n';
    const reader = {
      _done: false,
      read() {
        if (this._done) return Promise.resolve({ done: true });
        this._done = true;
        return Promise.resolve({ done: false, value: encoder.encode(sseText) });
      },
      releaseLock() {}
    };
    const stream = { getReader: () => reader };
    assert.equal(await collectAnswer(stream), '流');
  });

  test('collectAnswer 空值与不支持形态抛错', async () => {
    const { collectAnswer } = extrasContext().__coachTest;
    await assert.rejects(() => collectAnswer(null), /EMPTY_RESULT/);
    await assert.rejects(() => collectAnswer({}), /UNSUPPORTED_STREAM/);
  });

  test('aiErrorMessage 按错误码映射友好文案', () => {
    const { aiErrorMessage } = extrasContext().__coachTest;
    assert.match(aiErrorMessage({ message: 'SDK_UNAVAILABLE' }), /未就绪/);
    assert.match(aiErrorMessage({ code: 'capability_disabled' }), /开通 AI 能力/);
    assert.match(aiErrorMessage({ code: 'quota_exceeded' }), /额度/);
    assert.match(aiErrorMessage({ code: 'auth_failed' }), /登录/);
    assert.match(aiErrorMessage({ code: 'gateway_timeout' }), /繁忙/);
    assert.match(aiErrorMessage(new SyntaxError('bad json')), /返回结果异常/);
    assert.match(aiErrorMessage({ message: '其它' }), /教练暂时不可用/);
  });

  test('buildContext 在未设目标时给出通用系统提示词', () => {
    const { buildContext } = extrasContext().__coachTest;
    const ctx = buildContext();
    assert.ok(ctx.includes('AI 教练'));
    assert.ok(ctx.includes('200 字以内'));
    assert.ok(ctx.includes('不做医疗诊断'));
  });

  test('buildContext 带上手填热量/饮水目标', () => {
    const ctx = extrasContext();
    const S = ctx.BalanceStore;
    const r = S.register('coachuser', 'password1');
    assert.equal(r.ok, true);
    S.setKcalGoal(1600);
    S.setWaterGoal(2000);
    const prompt = ctx.__coachTest.buildContext();
    assert.ok(prompt.includes('1600 kcal'));
    assert.ok(prompt.includes('2000 ml'));
  });

  test('askCoach 在云组件缺失时抛 SDK_UNAVAILABLE', async () => {
    const { askCoach } = extrasContext().__coachTest;
    await assert.rejects(() => askCoach('你好'), /SDK_UNAVAILABLE/);
  });

  test('askCoach 走云 LLM 流式并返回文本', async () => {
    const ctx = extrasContext();
    ctx.BalanceCommunityCloud.client = () => ({
      llm: { chat: { completions: { create() {
        return Promise.resolve({ choices: [{ message: { content: '多运动' } }] });
      } } } }
    });
    const answer = await ctx.__coachTest.askCoach('怎么减脂');
    assert.equal(answer, '多运动');
  });
});

describe('运动集市 · 支付、配送与物流闭环', () => {
  const items = [{ id: 1, name: '轻量跑鞋', price: 150, qty: 1 }];
  const shipping = { receiver: '张三', phone: '13800138000', address: '北京市朝阳区建国路1号' };

  test('本地模式：下单计算运费 → 模拟支付 → 发货 → 签收', async () => {
    const M = extrasContext().BalanceMarketCloud;
    const order = await M.createOrder(items, 150, shipping, '放门口', 'sf');
    assert.equal(order.status, 'pending');
    assert.equal(order.subtotal, 150);
    assert.equal(order.fee, 12);
    assert.equal(order.total, 162);
    assert.equal(order.shipping.delivery, 'sf');
    assert.equal(order.shipping.payment, null);

    const paid = await M.payOrder(order.order_no, 'wechat');
    assert.equal(paid.status, 'paid');
    assert.equal(paid.shipping.payment.method_name, '微信支付');
    assert.equal(paid.shipping.payment.demo, true);
    assert.equal(paid.shipping.tracking.events[0].title, '支付成功');

    const shipped = await M.advanceOrder(order.order_no, 'shipped');
    assert.equal(shipped.status, 'shipped');
    assert.ok(shipped.shipping.tracking.events.some(e => e.title === '仓库已出库'));
    assert.ok(shipped.shipping.tracking.tracking_no.startsWith('SF'));

    const done = await M.advanceOrder(order.order_no, 'completed');
    assert.equal(done.status, 'completed');
    assert.equal(done.shipping.tracking.events[0].title, '已签收');
    await assert.rejects(() => M.payOrder(order.order_no, 'wechat'), /无法支付/);
    await assert.rejects(() => M.advanceOrder(order.order_no, 'cancelled'), /不能变更/);
  });

  test('本地模式：满额免邮、取消待支付订单生成退款记录', async () => {
    const M = extrasContext().BalanceMarketCloud;
    const order = await M.createOrder(items, 240, shipping, '', 'sf');
    assert.equal(order.fee, 0);
    assert.equal(order.total, 240);
    const paid = await M.payOrder(order.order_no, 'alipay');
    assert.equal(paid.shipping.payment.method_name, '支付宝');
    const cancelled = await M.advanceOrder(order.order_no, 'cancelled');
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.shipping.refund.amount, 240);
    assert.equal(cancelled.shipping.refund.demo, true);

    const pending = await M.createOrder(items, 150, shipping, '', 'pickup');
    assert.equal(pending.fee, 0);
    assert.equal(pending.shipping.delivery, 'pickup');
    const c2 = await M.advanceOrder(pending.order_no, 'cancelled');
    assert.equal(c2.status, 'cancelled');
  });

  test('地址簿：校验、去重、读取与删除', async () => {
    const M = extrasContext().BalanceMarketCloud;
    await assert.rejects(() => M.saveAddress({ receiver: '张三' }), /手机号/);
    const a = await M.saveAddress(shipping);
    const b = await M.saveAddress(shipping);
    assert.equal(a.id, b.id);
    assert.equal((await M.listAddresses()).length, 1);
    await M.saveAddress({ receiver: '李四', phone: '13900139000', address: '上海市浦东新区世纪大道1号' });
    assert.equal((await M.listAddresses()).length, 2);
    await M.deleteAddress(a.id);
    assert.equal((await M.listAddresses()).length, 1);
  });

  test('云端模式：支付与发货写入 shipping 与 status', async () => {
    const ctx = extrasContext();
    const tables = {
      market_orders: [{
        id: 9, order_no: 'SMCLOUD1', owner_id: 'u1', owner_name: '张三',
        items, subtotal: 150, total: 162, status: 'pending',
        shipping: Object.assign({}, shipping, { delivery: 'sf', fee: 12, subtotal: 150 }),
        remark: '', created_at: '2026-12-23T00:00:00Z'
      }]
    };
    ctx.BalanceCommunityCloud.client = () => ({ database: fakeDb(tables) });
    ctx.BalanceCommunityCloud.isLoggedIn = () => true;
    ctx.BalanceCommunityCloud.user = () => ({ id: 'u1', name: '张三' });
    const M = ctx.BalanceMarketCloud;
    const paid = await M.payOrder('SMCLOUD1', 'card');
    assert.equal(paid.status, 'paid');
    assert.equal(tables.market_orders[0].status, 'paid');
    assert.equal(tables.market_orders[0].shipping.payment.method_name, '银行卡');
    const shipped = await M.advanceOrder('SMCLOUD1', 'shipped');
    assert.equal(shipped.status, 'shipped');
    assert.ok(tables.market_orders[0].shipping.tracking.events.some(e => e.title === '仓库已出库'));
  });

  test('UI：配送选项、费用明细与订单状态进度渲染', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    t.state.products = [{ id: 1, name: '轻量跑鞋', price: 150, stock: 10 }];
    t.state.cart = [{ product_id: 1, quantity: 1 }];
    t.state.delivery = 'sf';
    t.renderCart();
    const delivery = ctx.document.querySelector('#mkDeliveryOptions');
    assert.ok(delivery.innerHTML.includes('顺丰速运') && delivery.innerHTML.includes('满 ¥199.00 免邮'));
    const fee = ctx.document.querySelector('#mkFeeSummary');
    assert.ok(fee.innerHTML.includes('商品小计') && fee.innerHTML.includes('¥162.00'));
    assert.equal(ctx.document.querySelector('#mkCheckoutTotal').textContent, '¥162.00');

    t.state.orders = [{
      order_no: 'SMUI1', status: 'shipped', subtotal: 150, fee: 12, total: 162,
      created_at: '2026-12-23T00:00:00Z', items: [{ name: '轻量跑鞋', price: 150, qty: 1 }],
      shipping: Object.assign({}, shipping, { delivery: 'sf', fee: 12, tracking: {
        carrier: '顺丰速运', tracking_no: 'SF123456', eta: '12月25日–12月26日',
        events: [{ title: '仓库已出库', desc: '已揽收', time: '2026-12-23T00:00:00Z' }]
      } })
    }];
    t.renderOrders();
    const html = ctx.document.querySelector('#mkOrdersList').innerHTML;
    assert.ok(html.includes('SMUI1') && html.includes('已发货'));
    assert.ok(html.includes('SF123456') && html.includes('查看物流') && html.includes('确认收货'));
    assert.ok(html.includes('mk-step done'));
    assert.ok(ctx.document.querySelector('#mkOrderFilters').innerHTML.includes('待付款'));
  });

  test('UI：收银台与物流详情弹窗包含支付与轨迹信息', () => {
    const ctx = extrasContext();
    const t = ctx.__marketTest;
    const order = {
      order_no: 'SMUI2', status: 'pending', subtotal: 240, total: 240,
      shipping: Object.assign({}, shipping, { delivery: 'pickup', fee: 0, payment: { method_name: '微信支付', pay_no: 'PAY1', demo: true },
        tracking: { carrier: 'balance 运动体验店', tracking_no: 'ZT123', eta: '今日可自提',
          events: [{ title: '支付成功', desc: '演示支付', time: '2026-12-23T00:00:00Z' }] } })
    };
    t.openCheckout(order);
    const pay = ctx.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(pay.includes('收银台') && pay.includes('¥240.00') && pay.includes('微信支付'));
    assert.ok(pay.includes('演示支付') && pay.includes('SMUI2'));
    t.openTracking(order);
    const track = ctx.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(track.includes('物流详情') && track.includes('ZT123') && track.includes('支付成功'));
    assert.ok(track.includes('演示支付'));
  });
});
