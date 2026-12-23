'use strict';

const { ValidationError, ForbiddenError } = require('../errors');

function registerMarketRoutes(router, app) {
  const market = app.market;

  function q(ctx, name, fallback) { return ctx.queryString(name, fallback); }
  function paging(ctx) {
    return {
      page: ctx.queryInt('page', 1),
      limit: ctx.queryInt('limit', 20)
    };
  }
  function isAdmin(user) { return !!user && user.role === 'admin'; }

  // ---------- 分类 ----------
  router.get('/api/market/categories', async () => ({
    items: market.listCategories()
  }));

  router.post('/api/market/categories', async ctx => {
    const me = ctx.requireAuth();
    if (!isAdmin(me)) throw new ForbiddenError('仅管理员可管理分类');
    return market.createCategory(ctx.jsonBody());
  });

  // ---------- 商品 ----------
  router.get('/api/market/products', async ctx => {
    const query = Object.assign({}, paging(ctx), {
      category: q(ctx, 'category', ''),
      status: q(ctx, 'status', ''),
      q: q(ctx, 'q', ''),
      sort: q(ctx, 'sort', 'default'),
      minPrice: q(ctx, 'minPrice', ''),
      maxPrice: q(ctx, 'maxPrice', ''),
      featured: q(ctx, 'featured', '')
    });
    return market.listProducts(query);
  });

  router.get('/api/market/products/:id', async ctx => {
    return market.getProduct(ctx.params.id);
  });

  router.post('/api/market/products', async ctx => {
    const me = ctx.requireAuth();
    if (!isAdmin(me)) throw new ForbiddenError('仅管理员可上架商品');
    return market.createProduct(ctx.jsonBody());
  });

  router.patch('/api/market/products/:id', async ctx => {
    const me = ctx.requireAuth();
    if (!isAdmin(me)) throw new ForbiddenError('仅管理员可编辑商品');
    return market.updateProduct(ctx.params.id, ctx.jsonBody());
  });

  router.delete('/api/market/products/:id', async ctx => {
    const me = ctx.requireAuth();
    if (!isAdmin(me)) throw new ForbiddenError('仅管理员可删除商品');
    return market.removeProduct(ctx.params.id);
  });

  // ---------- 购物车 ----------
  router.get('/api/market/cart', async ctx => {
    const me = ctx.requireAuth();
    return market.getCart(me.id);
  });

  router.post('/api/market/cart', async ctx => {
    const me = ctx.requireAuth();
    return market.addToCart(me.id, ctx.jsonBody());
  });

  router.patch('/api/market/cart/:productId', async ctx => {
    const me = ctx.requireAuth();
    return market.updateCartItem(me.id, ctx.params.productId, ctx.jsonBody());
  });

  router.delete('/api/market/cart', async ctx => {
    const me = ctx.requireAuth();
    return market.clearCart(me.id);
  });

  // ---------- 订单 ----------
  router.post('/api/market/orders', async ctx => {
    const me = ctx.requireAuth();
    return market.createOrder(me.id, ctx.jsonBody());
  });

  router.get('/api/market/orders', async ctx => {
    const me = ctx.requireAuth();
    return market.listOrders(me.id, Object.assign({}, paging(ctx), {
      status: q(ctx, 'status', '')
    }));
  });

  router.get('/api/market/orders/:id', async ctx => {
    const me = ctx.requireAuth();
    return market.getOrder(me.id, ctx.params.id);
  });

  router.post('/api/market/orders/:id/status', async ctx => {
    const me = ctx.requireAuth();
    if (!isAdmin(me)) throw new ForbiddenError('仅管理员可更新订单状态');
    return market.updateOrderStatus(ctx.params.id, ctx.jsonBody());
  });

  // ---------- 评价 ----------
  router.get('/api/market/products/:id/reviews', async ctx => {
    return market.listReviews(ctx.params.id, Object.assign({}, paging(ctx), {
      rating: q(ctx, 'rating', '')
    }));
  });

  router.post('/api/market/products/:id/reviews', async ctx => {
    const me = ctx.requireAuth();
    return market.createReview(me.id, ctx.params.id, ctx.jsonBody());
  });

  router.delete('/api/market/reviews/:id', async ctx => {
    const me = ctx.requireAuth();
    return market.removeReview(me.id, ctx.params.id, isAdmin(me));
  });

  // ---------- 统计 ----------
  router.get('/api/market/stats', async () => market.stats());
}

module.exports = { registerMarketRoutes };
