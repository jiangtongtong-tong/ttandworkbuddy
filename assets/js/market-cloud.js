/**
 * balance · 运动集市云数据层
 * 基于 WorkBuddy Cloud Service 的 Database 模块。
 * 表：market_products(公共读) / market_cart(本人) / market_orders(本人) / market_reviews(公共读+本人写)。
 * 复用 community-cloud 的客户端实例与登录态，不重复创建 client。
 */
(function (global) {
  'use strict';

  const T = {
    products: 'market_products',
    cart: 'market_cart',
    orders: 'market_orders',
    reviews: 'market_reviews'
  };

  // 本地账号（未登录 WorkBuddy 云账号）时的浏览器存储键。
  // 应用有两套账号：本地账号注册在 localStorage，云账号走 OAuth；集市数据对本地账号落到本地，
  // 这样即使用本地账号也能加购/下单/看订单，而不是被反复要求登录 WorkBuddy。
  const LK = {
    cart: 'balance_market_cart',
    orders: 'balance_market_orders',
    reviews: 'balance_market_reviews'
  };

  function localMode() {
    const a = auth();
    return !(a && a.isLoggedIn && a.isLoggedIn());
  }
  function localRead(key, fallback) {
    try {
      const v = global.localStorage && global.localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function localWrite(key, value) {
    try { if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function localName() {
    const S = global.BalanceStore;
    const n = S && S.currentUser ? S.currentUser() : null;
    return n || '本地用户';
  }

  function db() {
    const c = global.BalanceCommunityCloud && global.BalanceCommunityCloud.client();
    return c && c.database ? c.database : null;
  }
  function auth() { return global.BalanceCommunityCloud; }
  function unwrap(res) {
    if (res && res.error) throw res.error;
    return res || {};
  }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : (d || 0); }

  const Market = {
    TABLES: T,

    /** 分类（前端固定展示顺序） */
    categories: [
      { key: 'all', name: '全部', icon: '🛍️' },
      { key: 'shoes', name: '跑鞋', icon: '👟' },
      { key: 'apparel', name: '运动服饰', icon: '👕' },
      { key: 'equipment', name: '健身器材', icon: '🏋️' },
      { key: 'device', name: '智能设备', icon: '⌚' },
      { key: 'nutrition', name: '运动营养', icon: '💪' },
      { key: 'gear', name: '运动装备', icon: '🎒' }
    ],

    /** 查询商品：支持分类/关键词/排序，前端做内存筛选，数据量小无需多次往返 */
    async listProducts() {
      const d = db();
      if (!d) throw new Error('云组件未就绪');
      const res = unwrap(await d.from(T.products).select('*').order('sort', { ascending: true }).limit(500));
      return (res.data || []).map(p => ({
        id: p.id,
        name: p.name,
        category: p.category,
        price: num(p.price),
        originalPrice: p.original_price == null ? null : num(p.original_price),
        stock: num(p.stock),
        sales: num(p.sales),
        rating: num(p.rating),
        reviewCount: num(p.review_count),
        description: p.description || '',
        image: p.image || '',
        tags: p.tags ? String(p.tags).split(/\s+/).filter(Boolean) : [],
        badge: p.badge || '',
        featured: !!p.featured,
        discount: p.original_price && num(p.original_price) > 0
          ? Math.round((1 - num(p.price) / num(p.original_price)) * 100) : 0
      }));
    },

    /** 读取当前用户购物车（含商品快照） */
    async getCart() {
      if (localMode()) return localRead(LK.cart, []);
      const d = db();
      if (!d) return [];
      const res = unwrap(await d.from(T.cart).select('*').order('created_at', { ascending: true }));
      return res.data || [];
    },

    /** 加入/更新购物车；已存在则改数量，否则插入 */
    async setCartItem(productId, quantity) {
      const qty = Math.max(0, Math.floor(num(quantity)));
      if (localMode()) {
        const cart = localRead(LK.cart, []);
        const i = cart.findIndex(c => Number(c.product_id) === Number(productId));
        if (qty === 0) {
          if (i >= 0) { cart.splice(i, 1); localWrite(LK.cart, cart); }
          return;
        }
        if (i >= 0) cart[i] = { product_id: Number(productId), quantity: qty, created_at: cart[i].created_at || new Date().toISOString() };
        else cart.push({ product_id: Number(productId), quantity: qty, created_at: new Date().toISOString() });
        localWrite(LK.cart, cart);
        return;
      }
      const d = db();
      if (!d) throw new Error('云组件未就绪');
      const a = auth();
      const user = a && a.user();
      if (!user) throw new Error('请先登录');
      const existing = unwrap(await d.from(T.cart).select('id').eq('product_id', productId).maybeSingle());
      if (qty === 0) {
        if (existing.data) await unwrap(await d.from(T.cart).delete().eq('id', existing.data.id).select());
        return;
      }
      if (existing.data) {
        await unwrap(await d.from(T.cart).update({ quantity: qty, updated_at: new Date().toISOString() }).eq('id', existing.data.id).select());
      } else {
        await unwrap(await d.from(T.cart).insert({ product_id: productId, quantity: qty }).select());
      }
    },

    async clearCart() {
      if (localMode()) { localWrite(LK.cart, []); return []; }
      const d = db();
      const a = auth();
      if (!d || !a || !a.isLoggedIn()) return;
      const res = unwrap(await d.from(T.cart).delete().eq('owner_id', (a.user() || {}).id).select());
      return res.data;
    },

    /** 下单：写入订单 + 扣减库存 + 累加销量 + 清空购物车 */
    async createOrder(items, total, shipping, remark) {
      if (!items || !items.length) throw new Error('购物车为空');
      const orderNo = 'SM' + Date.now() + Math.random().toString(36).slice(2, 6).toUpperCase();
      // 本地账号/未登录：订单落在本浏览器，不写云端库存
      if (localMode()) {
        const order = {
          order_no: orderNo,
          owner_name: localName(),
          items: items,
          total: num(total),
          status: 'pending',
          shipping: shipping || {},
          remark: String(remark || '').slice(0, 200),
          created_at: new Date().toISOString(),
          local: true
        };
        const orders = localRead(LK.orders, []);
        orders.unshift(order);
        localWrite(LK.orders, orders.slice(0, 200));
        await this.clearCart();
        return order;
      }
      const d = db();
      const a = auth();
      if (!d) throw new Error('云组件未就绪');
      const user = a && a.user();
      if (!user) throw new Error('请先登录');
      const order = {
        order_no: orderNo,
        owner_name: user.name || null,
        items: items,
        total: num(total),
        status: 'pending',
        shipping: shipping || {},
        remark: String(remark || '').slice(0, 200)
      };
      const res = unwrap(await d.from(T.orders).insert(order).select());
      const created = (res.data || [])[0];
      // 扣库存、加销量（逐件，前端事务性较弱但数据量小；失败不回滚订单，仅记录）
      for (const it of items) {
        try {
          const p = unwrap(await d.from(T.products).select('stock,sales').eq('id', it.id).maybeSingle());
          if (p.data) {
            await d.from(T.products).update({
              stock: Math.max(0, num(p.data.stock) - it.qty),
              sales: num(p.data.sales) + it.qty
            }).eq('id', it.id);
          }
        } catch (e) {}
      }
      await this.clearCart();
      return created;
    },

    async listOrders() {
      const d = db();
      const a = auth();
      const cloudOrders = (!localMode() && d && a && a.isLoggedIn())
        ? (unwrap(await d.from(T.orders).select('*').order('created_at', { ascending: false }).limit(200)).data || [])
        : [];
      const localOrders = localMode() ? localRead(LK.orders, []) : [];
      return cloudOrders.concat(localOrders)
        .sort((x, y) => new Date(y.created_at || 0) - new Date(x.created_at || 0));
    },

    async listReviews(productId) {
      const d = db();
      let cloudReviews = [];
      if (d) {
        try {
          cloudReviews = unwrap(await d.from(T.reviews).select('*').eq('product_id', productId).order('created_at', { ascending: false }).limit(100)).data || [];
        } catch (e) {}
      }
      const allLocal = localRead(LK.reviews, {});
      const localReviews = (allLocal[productId] || []).slice();
      return localReviews.concat(cloudReviews)
        .sort((x, y) => new Date(y.created_at || 0) - new Date(x.created_at || 0));
    },

    async addReview(productId, rating, text) {
      const row = {
        product_id: productId,
        owner_name: localMode() ? localName() : ((auth() && auth().user() || {}).name || null),
        rating: Math.max(1, Math.min(5, Math.floor(num(rating, 5)))),
        text: String(text || '').slice(0, 500),
        created_at: new Date().toISOString()
      };
      if (localMode()) {
        const allLocal = localRead(LK.reviews, {});
        const list = allLocal[productId] || [];
        list.unshift(row);
        allLocal[productId] = list.slice(0, 100);
        localWrite(LK.reviews, allLocal);
        return row;
      }
      const d = db();
      const a = auth();
      if (!d) throw new Error('云组件未就绪');
      const user = a && a.user();
      if (!user) throw new Error('请先登录');
      row.owner_name = user.name || null;
      delete row.created_at;
      const res = unwrap(await d.from(T.reviews).insert(row).select());
      const created = (res.data || [])[0];
      // 更新商品评分统计
      try {
        const all = await this.listReviews(productId);
        const cnt = all.length;
        const avg = cnt ? Math.round(all.reduce((s, r) => s + num(r.rating), 0) / cnt * 10) / 10 : 0;
        await d.from(T.products).update({ rating: avg, review_count: cnt }).eq('id', productId);
      } catch (e) {}
      return created;
    }
  };

  global.BalanceMarketCloud = Market;
})(window);
