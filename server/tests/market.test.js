'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestApp, listen, request } = require('./helpers');

async function setup() {
  const ctx = createTestApp();
  const addr = await listen(ctx.app);
  return { ...ctx, port: addr.port, close: () => ctx.app.close() };
}

async function register(port, username) {
  const res = await request(port, 'POST', '/api/auth/register', {
    body: { username, password: 'password123', email: username + '@test.com' }
  });
  assert.equal(res.status, 200, res.text);
  const data = res.json.data;
  // 将用户提升为管理员以便测试管理接口
  const me = res.json.data.user;
  return data;
}

async function promoteToAdmin(app, userId) {
  app.db.collections.users.update(userId, { role: 'admin' });
}

test('健康集市：分类默认种子与列表', async () => {
  const s = await setup();
  const res = await request(s.port, 'GET', '/api/market/categories');
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.data.items.length >= 5);
  assert.equal(res.json.data.items[0].slug, 'food');
  await s.close(); s.cleanup();
});

test('健康集市：商品列表、搜索、筛选、排序', async () => {
  const s = await setup();
  let res = await request(s.port, 'GET', '/api/market/products');
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.data.total >= 9, '默认应种子至少 9 件商品');
  const all = res.json.data.items;

  res = await request(s.port, 'GET', '/api/market/products?category=food');
  assert.ok(res.json.data.items.every(p => p.category === 'food'));

  res = await request(s.port, 'GET', '/api/market/products?q=' + encodeURIComponent('燕麦'));
  assert.equal(res.json.data.total, 1);
  assert.ok(res.json.data.items[0].name.includes('燕麦'));

  res = await request(s.port, 'GET', '/api/market/products?sort=price_asc&limit=5');
  const prices = res.json.data.items.map(i => i.price);
  assert.deepEqual(prices, prices.slice().sort((a, b) => a - b));

  res = await request(s.port, 'GET', '/api/market/products?minPrice=100&maxPrice=300');
  assert.ok(res.json.data.items.every(i => i.price >= 100 && i.price <= 300));
  assert.ok(all.length > 0);
  await s.close(); s.cleanup();
});

test('健康集市：商品详情含相关推荐与折扣计算', async () => {
  const s = await setup();
  const list = await request(s.port, 'GET', '/api/market/products?category=food');
  const id = list.json.data.items[0].id;
  const res = await request(s.port, 'GET', '/api/market/products/' + id);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.id, id);
  assert.ok(Array.isArray(res.json.data.related));
  assert.ok(res.json.data.discount >= 0 && res.json.data.discount <= 100);
  const missing = await request(s.port, 'GET', '/api/market/products/nope');
  assert.equal(missing.status, 404);
  await s.close(); s.cleanup();
});

test('健康集市：管理员上架/编辑/下架商品，普通用户被拒', async () => {
  const s = await setup();
  const user = await register(s.port, 'normaluser');
  let res = await request(s.port, 'POST', '/api/market/products', {
    token: user.token, body: { name: '测试', price: 10 }
  });
  assert.equal(res.status, 403, '普通用户不能上架商品');

  await promoteToAdmin(s.app, user.user.id);
  // 管理员令牌需刷新以包含新角色
  const refreshed = await request(s.port, 'POST', '/api/auth/refresh', { token: user.token });
  const adminToken = refreshed.json.data.token;

  res = await request(s.port, 'POST', '/api/market/products', {
    token: adminToken, body: { name: '低卡鸡胸肉', category: 'food', price: 19.9, stock: 30, tags: ['高蛋白'] }
  });
  assert.equal(res.status, 200, res.text);
  const pid = res.json.data.id;
  assert.equal(res.json.data.name, '低卡鸡胸肉');

  res = await request(s.port, 'PATCH', '/api/market/products/' + pid, {
    token: adminToken, body: { price: 17.9, stock: 25 }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.price, 17.9);
  assert.equal(res.json.data.stock, 25);

  res = await request(s.port, 'DELETE', '/api/market/products/' + pid, { token: adminToken });
  assert.equal(res.status, 200, res.text);
  const gone = await request(s.port, 'GET', '/api/market/products/' + pid);
  assert.equal(gone.status, 404);
  await s.close(); s.cleanup();
});

test('健康集市：购物车增删改与库存校验', async () => {
  const s = await setup();
  const user = await register(s.port, 'cartuser');
  const list = await request(s.port, 'GET', '/api/market/products?limit=1');
  const product = list.json.data.items[0];

  let res = await request(s.port, 'POST', '/api/market/cart', {
    token: user.token, body: { productId: product.id, quantity: 2 }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.count, 2);

  res = await request(s.port, 'POST', '/api/market/cart', {
    token: user.token, body: { productId: product.id, quantity: 1 }
  });
  assert.equal(res.json.data.count, 3, '同商品应累加数量');

  res = await request(s.port, 'PATCH', '/api/market/cart/' + product.id, {
    token: user.token, body: { quantity: 1 }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.count, 1);

  res = await request(s.port, 'POST', '/api/market/cart', {
    token: user.token, body: { productId: product.id, quantity: 99999 }
  });
  assert.equal(res.status, 409, '超出库存应冲突');

  res = await request(s.port, 'DELETE', '/api/market/cart', { token: user.token });
  assert.equal(res.json.data.count, 0);
  await s.close(); s.cleanup();
});

test('健康集市：下单扣库存、订单隔离、状态流转与取消回滚', async () => {
  const s = await setup();
  const user = await register(s.port, 'buyer1');
  const other = await register(s.port, 'buyer2');
  const list = await request(s.port, 'GET', '/api/market/products?limit=1');
  const product = list.json.data.items[0];
  const stockBefore = product.stock;
  const salesBefore = product.sales || 0;

  await request(s.port, 'POST', '/api/market/cart', {
    token: user.token, body: { productId: product.id, quantity: 2 }
  });
  let res = await request(s.port, 'POST', '/api/market/orders', {
    token: user.token,
    body: { shipping: { receiver: '张三', phone: '13800138000', address: '北京市朝阳区' } }
  });
  assert.equal(res.status, 200, res.text);
  const order = res.json.data;
  assert.equal(order.status, 'pending');
  assert.equal(order.items.length, 1);
  assert.equal(order.items[0].quantity, 2);
  assert.ok(res.json.data.orderNo.startsWith('BM'));

  // 库存扣减、销量累加
  const after = await request(s.port, 'GET', '/api/market/products/' + product.id);
  assert.equal(after.json.data.stock, stockBefore - 2);
  assert.equal(after.json.data.sales, salesBefore + 2);

  // 购物车清空
  const cart = await request(s.port, 'GET', '/api/market/cart', { token: user.token });
  assert.equal(cart.json.data.count, 0);

  // 订单隔离：他人不可见
  const forbidden = await request(s.port, 'GET', '/api/market/orders/' + order.id, { token: other.token });
  assert.equal(forbidden.status, 403);
  const mine = await request(s.port, 'GET', '/api/market/orders/' + order.id, { token: user.token });
  assert.equal(mine.status, 200);

  // 管理员状态流转：pending -> paid -> shipped -> completed
  await promoteToAdmin(s.app, other.user.id);
  const refreshed = await request(s.port, 'POST', '/api/auth/refresh', { token: other.token });
  const adminToken = refreshed.json.data.token;

  res = await request(s.port, 'POST', '/api/market/orders/' + order.id + '/status', {
    token: adminToken, body: { status: 'paid' }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.status, 'paid');
  assert.ok(res.json.data.paidAt);

  // 非法跳级被拒
  const bad = await request(s.port, 'POST', '/api/market/orders/' + order.id + '/status', {
    token: adminToken, body: { status: 'completed' }
  });
  assert.equal(bad.status, 409);

  // 新建第二单并取消，验证回滚
  await request(s.port, 'POST', '/api/market/cart', {
    token: user.token, body: { productId: product.id, quantity: 3 }
  });
  const order2 = await request(s.port, 'POST', '/api/market/orders', {
    token: user.token, body: {}
  });
  const cancel = await request(s.port, 'POST', '/api/market/orders/' + order2.json.data.id + '/status', {
    token: adminToken, body: { status: 'cancelled' }
  });
  assert.equal(cancel.status, 200, cancel.text);
  assert.equal(cancel.json.data.status, 'cancelled');
  const afterCancel = await request(s.port, 'GET', '/api/market/products/' + product.id);
  assert.equal(afterCancel.json.data.stock, stockBefore - 2, '取消订单后库存应回滚');
  assert.equal(afterCancel.json.data.sales, salesBefore + 2, '取消订单后销量应回滚');
  await s.close(); s.cleanup();
});

test('健康集市：评价创建、评分统计、重复评价与删除', async () => {
  const s = await setup();
  const user = await register(s.port, 'reviewer1');
  const productList = await request(s.port, 'GET', '/api/market/products?limit=1');
  const pid = productList.json.data.items[0].id;

  let res = await request(s.port, 'POST', '/api/market/products/' + pid + '/reviews', {
    token: user.token, body: { rating: 5, text: '非常好' }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.rating, 5);

  // 重复评价被拒
  const dup = await request(s.port, 'POST', '/api/market/products/' + pid + '/reviews', {
    token: user.token, body: { rating: 4, text: '再来一次' }
  });
  assert.equal(dup.status, 409);

  // 无效评分被拒
  const invalid = await request(s.port, 'POST', '/api/market/products/' + pid + '/reviews', {
    token: user.token, body: { rating: 6, text: 'x' }
  });
  assert.equal(invalid.status, 400);

  // 商品评分已更新
  const detail = await request(s.port, 'GET', '/api/market/products/' + pid);
  assert.equal(detail.json.data.rating, 5);
  assert.equal(detail.json.data.reviewCount, 1);

  res = await request(s.port, 'GET', '/api/market/products/' + pid + '/reviews');
  assert.equal(res.json.data.total, 1);
  assert.equal(res.json.data.items[0].author, 'reviewer1');

  res = await request(s.port, 'DELETE', '/api/market/reviews/' + res.json.data.items[0].id, { token: user.token });
  assert.equal(res.status, 200, res.text);
  const after = await request(s.port, 'GET', '/api/market/products/' + pid);
  assert.equal(after.json.data.reviewCount, 0);
  await s.close(); s.cleanup();
});

test('健康集市：统计接口 & 空购物车下单被拒 & 未登录拦截', async () => {
  const s = await setup();
  let res = await request(s.port, 'GET', '/api/market/stats');
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.data.products >= 9);
  assert.equal(res.json.data.activeProducts, res.json.data.products, '种子商品应全部为在售状态');
  assert.equal(typeof res.json.data.revenue, 'number');

  const user = await register(s.port, 'emptycart');
  res = await request(s.port, 'POST', '/api/market/orders', { token: user.token, body: {} });
  assert.equal(res.status, 400, '空购物车不能下单');

  res = await request(s.port, 'GET', '/api/market/cart');
  assert.equal(res.status, 401, '未登录访问购物车被拦截');
  await s.close(); s.cleanup();
});
