/**
 * balance · 运动集市云数据层
 * 基于 WorkBuddy Cloud Service 的 Database 模块。
 * 表：market_products(公共读) / market_cart(本人) / market_orders(本人) / market_reviews(公共读+本人写)。
 * 复用 community-cloud 的客户端实例与登录态，不重复创建 client。
 * 支付 / 配送 / 物流信息保存在 market_orders.shipping(jsonb) 与 status 中，无需改表结构。
 */
(function (global) {
  'use strict';

  const L = global.BalanceMarketLogistics || {};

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
    reviews: 'balance_market_reviews',
    addresses: 'balance_market_addresses',
    points: 'balance_market_points',
    coupons: 'balance_market_coupons',
    cartSelected: 'balance_market_cart_selected'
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

  // 已退役的云数据库：统一改为本机目录 + BalanceBackend 后端共享，不再发起云 DB 请求
  function db() { return null; }
  function auth() { return global.BalanceCommunityCloud; }
  function unwrap(res) {
    if (res && res.error) throw res.error;
    return res || {};
  }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : (d || 0); }

  /** 统一订单字段：兼容旧订单（无小计/运费/支付/物流/优惠） */
  function normalizeOrder(o) {
    const x = Object.assign({}, o || {});
    x.shipping = Object.assign({}, x.shipping || {});
    x.subtotal = num(x.subtotal != null ? x.subtotal : x.total);
    x.fee = num(x.shipping.fee || 0);
    x.discount = num(x.shipping.discount || 0);
    if (!x.shipping.delivery) x.shipping.delivery = 'express';
    if (!x.shipping.points) x.shipping.points = { used: 0, discount: 0, earned: 0 };
    if (!Array.isArray(x.shipping.breakdown)) x.shipping.breakdown = [];
    if (!Array.isArray(x.shipping.addons)) x.shipping.addons = [];
    x.status = x.status || 'pending';
    if (!x.shipping.tracking && L.buildTracking && ['paid', 'shipped', 'completed'].includes(x.status)) {
      x.shipping.tracking = L.buildTracking(x, x.status);
    }
    if (x.shipping.tracking && !x.shipping.tracking.route && L.buildRoute) {
      x.shipping.tracking.route = L.buildRoute(x, x.status);
    }
    return x;
  }

  /** 离线 / 云端不可达时的内置演示商品（字段结构与 listProducts 一致） */
  const LOCAL_PRODUCTS = [
    { id: 101, name: '轻风缓震跑鞋', category: 'shoes', price: 269, originalPrice: 399, stock: 36, sales: 182, rating: 4.8, reviewCount: 64, description: '透气网面 + 高回弹中底，日常慢跑与通勤两相宜', image: 'assets/images/market/1.jpg', tags: ['轻量', '缓震', '透气'], badge: '热卖', featured: true },
    { id: 102, name: '速干透气训练 T 恤', category: 'apparel', price: 89, originalPrice: 129, stock: 72, sales: 240, rating: 4.7, reviewCount: 88, description: '吸湿排汗，立体剪裁不贴身', image: 'assets/images/market/2.jpg', tags: ['速干', '透气'], badge: '', featured: false },
    { id: 103, name: '高腰弹力瑜伽裤', category: 'apparel', price: 139, originalPrice: 189, stock: 48, sales: 156, rating: 4.8, reviewCount: 52, description: '裸感面料，深蹲不变形，侧兜可放手机', image: 'assets/images/market/3.jpg', tags: ['弹力', '提臀'], badge: '好评', featured: false },
    { id: 104, name: '可调节哑铃 2×5kg', category: 'equipment', price: 199, originalPrice: 259, stock: 22, sales: 74, rating: 4.6, reviewCount: 29, description: '一秒换重，居家力量训练不占空间', image: 'assets/images/market/4.jpg', tags: ['力量', '家用'], badge: '大件', featured: false },
    { id: 105, name: '加厚防滑瑜伽垫', category: 'equipment', price: 119, originalPrice: 159, stock: 40, sales: 131, rating: 4.7, reviewCount: 47, description: '8mm 缓震回弹，双面防滑纹路', image: 'assets/images/market/5.jpg', tags: ['防滑', '缓震'], badge: '大件', featured: false },
    { id: 106, name: '轻量运动水壶 750ml', category: 'gear', price: 79, originalPrice: 109, stock: 55, sales: 148, rating: 4.8, reviewCount: 62, description: '单手按压开盖，随行补水不漏水', image: 'assets/images/market/6.jpg', tags: ['随行', '大容量'], badge: '', featured: false },
    { id: 107, name: '心率血氧运动手表', category: 'device', price: 399, originalPrice: 499, stock: 25, sales: 112, rating: 4.8, reviewCount: 53, description: '全天心率监测，支持跑步/骑行/游泳等 20+ 模式', image: 'assets/images/market/7.jpg', tags: ['心率', '长续航'], badge: '推荐', featured: true },
    { id: 108, name: '乳清蛋白粉 1kg', category: 'nutrition', price: 189, originalPrice: 239, stock: 60, sales: 205, rating: 4.8, reviewCount: 77, description: '每份 24g 蛋白质，训练后快速补充', image: 'assets/images/market/8.jpg', tags: ['蛋白', '增肌'], badge: '热卖', featured: false },
    { id: 109, name: '低糖能量胶 6 支装', category: 'nutrition', price: 59, originalPrice: 79, stock: 90, sales: 318, rating: 4.7, reviewCount: 102, description: '长距离补给，含电解质与 B 族维生素', image: 'assets/images/market/9.jpg', tags: ['补给', '跑步'], badge: '', featured: false },
    { id: 110, name: '筋膜放松泡沫轴', category: 'equipment', price: 99, originalPrice: 139, stock: 40, sales: 131, rating: 4.7, reviewCount: 47, description: '立体凸点按摩，训练后放松腿背肌群', image: 'assets/images/market/10.jpg', tags: ['放松', '按摩'], badge: '大件', featured: false },
    { id: 111, name: '防滑中筒运动袜 3 双装', category: 'apparel', price: 49, originalPrice: 69, stock: 84, sales: 267, rating: 4.6, reviewCount: 91, description: '足弓包裹不磨脚，加厚毛巾底吸汗缓冲', image: 'assets/images/market/11.jpg', tags: ['吸汗', '包裹'], badge: '', featured: false },
    { id: 112, name: '计数负重跳绳', category: 'gear', price: 69, originalPrice: 99, stock: 84, sales: 267, rating: 4.6, reviewCount: 91, description: '一键计数，可调绳长，居家有氧随时开练', image: 'assets/images/market/12.jpg', tags: ['计数', '有氧'], badge: '', featured: false }
  ].map(p => Object.assign({}, p, {
    discount: p.originalPrice > 0 ? Math.round((1 - p.price / p.originalPrice) * 100) : 0
  }));

  const Market = {
    TABLES: T,
    LOCAL_PRODUCTS,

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
      return this.localProducts();
    },

    /** 内置演示商品（云端目录不可用时的本地兜底，返回副本防误改） */
    localProducts() {
      return LOCAL_PRODUCTS.map(p => Object.assign({}, p, { tags: p.tags.slice() }));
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

    /** 清空购物车；传入 selectedIds 时仅移除已结算商品，保留未勾选商品 */
    async clearCart(selectedIds) {
      const ids = Array.isArray(selectedIds) ? selectedIds.map(String) : null;
      if (localMode()) {
        const cart = localRead(LK.cart, []);
        const next = ids ? cart.filter(c => !ids.includes(String(c.product_id))) : [];
        localWrite(LK.cart, next);
        return next;
      }
      const d = db();
      const a = auth();
      if (!d || !a || !a.isLoggedIn()) return;
      let q = d.from(T.cart).delete().eq('owner_id', (a.user() || {}).id);
      if (ids && ids.length) q = q.in('product_id', ids.map(Number).filter(Number.isFinite));
      const res = unwrap(await q.select());
      return res.data;
    },

    /** 下单：写入待付款订单 + 扣减库存 + 累加销量 + 清空购物车 */
    async createOrder(items, subtotal, shipping, remark, deliveryKey, options) {
      if (!items || !items.length) throw new Error('购物车为空');
      const orderNo = 'SM' + Date.now() + Math.random().toString(36).slice(2, 6).toUpperCase();
      const key = deliveryKey || (shipping && shipping.delivery);
      const opts = Object.assign({}, options || {});
      const settledIds = Array.isArray(opts.cartIds) ? opts.cartIds : null;
      if (opts.points && opts.pointsBalance == null) opts.pointsBalance = this.getPoints();
      const amount = key && L.calcOrderAmount
        ? L.calcOrderAmount(subtotal, key, opts)
        : { subtotal: num(subtotal), fee: 0, total: num(subtotal), discount: 0, coupon: null,
            couponDiscount: 0, pointsDiscount: 0, pointsUsed: 0, pointsEarned: 0, breakdown: [], remote: false };
      const ship = Object.assign({}, shipping || {});
      ship.delivery = key || 'express';
      ship.fee = amount.fee;
      ship.subtotal = amount.subtotal;
      ship.discount = num(amount.couponDiscount) + num(amount.pointsDiscount);
      ship.coupon = amount.coupon
        ? { key: amount.coupon.key, name: amount.coupon.name, type: amount.coupon.type, discount: amount.couponDiscount }
        : null;
      ship.points = { used: num(amount.pointsUsed), discount: num(amount.pointsDiscount), earned: num(amount.pointsEarned) };
      ship.breakdown = amount.breakdown || [];
      ship.addons = Array.isArray(opts.addons) ? opts.addons : [];
      ship.remote = !!amount.remote;
      ship.pay_expires_at = new Date(Date.now() + (L.PAYMENT_TIMEOUT_MS || 1800000)).toISOString();
      ship.payment = null;
      ship.payment_attempts = 0;
      ship.tracking = null;
      ship.aftersale = null;
      // 本地账号/未登录：订单落在本浏览器，不写云端库存
      if (localMode()) {
        const order = {
          order_no: orderNo,
          owner_name: localName(),
          items: items,
          subtotal: amount.subtotal,
          total: amount.total,
          discount: ship.discount,
          status: 'pending',
          shipping: ship,
          remark: String(remark || '').slice(0, 200),
          created_at: new Date().toISOString(),
          local: true
        };
        const orders = localRead(LK.orders, []);
        orders.unshift(order);
        localWrite(LK.orders, orders.slice(0, 200));
        const B = global.BalanceBackend;
        if (B && B.syncOrder) B.syncOrder('create', order).catch(() => {});
        await this.clearCart(settledIds);
        return normalizeOrder(order);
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
        subtotal: amount.subtotal,
        total: amount.total,
        discount: ship.discount,
        status: 'pending',
        shipping: ship,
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
      await this.clearCart(settledIds);
      return normalizeOrder(created);
    },

    /** 积分账户（按本地用户名隔离；新用户赠送 120 体验积分便于体验抵扣） */
    getPoints() {
      const all = localRead(LK.points, {});
      const name = localName();
      return all && typeof all === 'object' && !Array.isArray(all) && Number.isFinite(Number(all[name]))
        ? Math.max(0, Math.floor(Number(all[name])))
        : 120;
    },

    _adjustPoints(delta) {
      const all = localRead(LK.points, {});
      const name = localName();
      const obj = (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
      obj[name] = Math.max(0, this.getPoints() + Math.floor(num(delta)));
      localWrite(LK.points, obj);
      return obj[name];
    },

    /** 支付成功后结算积分：扣减抵扣积分 + 发放实付积分 */
    _settlePoints(points) {
      const p = points || {};
      const delta = num(p.earned) - num(p.used);
      if (delta) this._adjustPoints(delta);
    },

    /** 我的券包（按本地用户名隔离，最多保留 60 张券记录） */
    getMyCoupons() {
      const all = localRead(LK.coupons, {});
      const name = localName();
      const list = all && typeof all === 'object' && !Array.isArray(all) ? all[name] : null;
      return Array.isArray(list) ? list : [];
    },

    _saveMyCoupons(list) {
      const all = localRead(LK.coupons, {});
      const obj = (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
      obj[localName()] = (Array.isArray(list) ? list : []).slice(0, 60);
      localWrite(LK.coupons, obj);
      return obj[localName()];
    },

    claimCoupon(key) {
      if (!L.claimCoupon) throw new Error('优惠领取暂不可用');
      const res = L.claimCoupon(key, this.getMyCoupons());
      if (!res.ok) throw new Error(res.reason);
      this._saveMyCoupons(res.owned);
      return res.entry;
    },

    /** 支付成功后核销券包中一张有效券；旧订单无券包记录时静默跳过 */
    consumeCoupon(key) {
      if (!key) return null;
      const list = this.getMyCoupons();
      const hit = list.find(e => e.key === key && (L.couponValid ? L.couponValid(e) : !e.used));
      if (!hit) return null;
      hit.used = true;
      hit.used_at = new Date().toISOString();
      this._saveMyCoupons(list);
      return hit;
    },

    /** 购物车勾选状态（仅保存在本浏览器，按用户隔离；null 表示未初始化=全选） */
    getCartSelected() {
      const all = localRead(LK.cartSelected, {});
      const name = localName();
      return all && typeof all === 'object' && !Array.isArray(all) && Array.isArray(all[name]) ? all[name] : null;
    },

    setCartSelected(ids) {
      const all = localRead(LK.cartSelected, {});
      const obj = (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
      obj[localName()] = (Array.isArray(ids) ? ids : []).map(String);
      localWrite(LK.cartSelected, obj);
      return obj[localName()];
    },

    clearCartSelected() {
      const all = localRead(LK.cartSelected, {});
      const obj = (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
      delete obj[localName()];
      localWrite(LK.cartSelected, obj);
    },

    /** 模拟支付：待付款 → 待发货；支持超时校验、分期、演示失败重试 */
    async payOrder(orderNo, method, opts) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      if (order.status !== 'pending') throw new Error('该订单当前状态无法支付');
      if (L.isPaymentExpired && L.isPaymentExpired(order)) throw new Error('订单已超时关闭，请重新下单');
      const o = opts || {};
      const pay = L.makePayment ? L.makePayment(method, order.total, undefined, {
        fail: o.fail, installment: o.installment, attempts: order.shipping.payment_attempts
      }) : {
        method: method || 'wechat', method_name: '在线支付', pay_no: 'PAY' + Date.now(),
        amount: order.total, paid_at: new Date().toISOString(), demo: true, status: 'success', attempts: 1
      };
      order.shipping.payment_attempts = num(order.shipping.payment_attempts) + 1;
      if (pay.status === 'failed') {
        order.shipping.last_payment_error = pay.message;
        await this._saveOrder(found, order);
        return normalizeOrder(order);
      }
      order.shipping.payment = pay;
      order.shipping.pay_expires_at = null;
      order.shipping.last_payment_error = '';
      order.paid_at = pay.paid_at;
      order.status = 'paid';
      this._settlePoints(order.shipping.points);
      if (order.shipping.coupon && order.shipping.coupon.key) this.consumeCoupon(order.shipping.coupon.key);
      order.shipping.tracking = L.buildTracking ? L.buildTracking(order, 'paid') : null;
      await this._saveOrder(found, order);
      return normalizeOrder(order);
    },

    /** 推进订单：paid→shipped / shipped→completed / pending|paid→cancelled */
    async advanceOrder(orderNo, target, data) {
      if (!['shipped', 'completed', 'cancelled'].includes(target)) throw new Error('不支持的订单操作');
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      if (L.canTransition && !L.canTransition(order.status, target)) {
        throw new Error('订单状态不能变更为「' + target + '」');
      }
      const now = new Date().toISOString();
      order.status = target;
      if (target === 'cancelled') {
        order.shipping.refund = {
          amount: order.total,
          method: (order.shipping.payment && order.shipping.payment.method_name) || '原路退回',
          at: now,
          demo: true,
          status: 'done',
          reason: '订单取消退款',
          timeline: [{ title: '退款申请已提交', time: now }, { title: '退款已完成（演示）', time: now }]
        };
        const p = order.shipping.points || {};
        this._adjustPoints(num(p.used) - num(p.earned));
      } else {
        order.shipping.tracking = L.buildTracking ? L.buildTracking(order, target) : null;
        // 管理员发货：用实际承运公司/运单号覆盖系统生成的示例单号
        if (target === 'shipped' && order.shipping.tracking) {
          const t = order.shipping.tracking;
          if (data && data.carrier) t.carrier = String(data.carrier).trim();
          if (data && data.trackingNo) {
            const no = String(data.trackingNo).trim();
            t.tracking_no = no;
            if (Array.isArray(t.parcels) && t.parcels.length) {
              t.parcels[0].tracking_no = no;
              if (data.carrier) t.parcels[0].carrier = String(data.carrier).trim();
            }
            if (Array.isArray(t.route)) t.route.forEach(seg => {
              if (seg && data.carrier && seg.carrier) seg.carrier = String(data.carrier).trim();
              if (seg && seg.no) seg.no = no;
            });
          }
          t.manual = !!(data && (data.carrier || data.trackingNo));
        }
        if (target === 'completed') {
          order.shipping.signed_at = now;
          order.completed_at = now;
          if (order.shipping.tracking) {
            order.shipping.tracking.signed_by = (data && data.signedBy) || '本人签收';
            order.shipping.tracking.signed_at = now;
          }
        }
      }
      await this._saveOrder(found, order);
      if (target === 'cancelled' && !found.local) await this._restoreStock(order.items);
      return normalizeOrder(order);
    },

    /** 催派：仅已发货订单可催，1 小时内限一次 */
    async urgeDelivery(orderNo) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      if (!L.canUrgeDelivery || !L.canUrgeDelivery(order.status)) throw new Error('当前状态无需催派');
      const last = order.shipping.urge;
      if (last && last.at && Date.now() - Date.parse(last.at) < (L.URGE_COOLDOWN_MS || 3600000)) {
        throw new Error('催派太频繁，请 1 小时后再试');
      }
      order.shipping.urge = L.makeUrge ? L.makeUrge(Date.now(), last && last.count) : { at: new Date().toISOString(), count: 1 };
      await this._saveOrder(found, order);
      return normalizeOrder(order);
    },

    /** 演示物流异常与恢复 */
    async reportException(orderNo, code) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      if (order.status !== 'shipped' || !order.shipping.tracking) throw new Error('仅已发货订单可上报物流异常');
      order.shipping.tracking.exception = L.makeException ? L.makeException(code) : {
        code: code || 'phone_unreachable', title: '派送异常', desc: '快递员将安排二次派送', at: new Date().toISOString(), resolved: false
      };
      await this._saveOrder(found, order);
      return normalizeOrder(order);
    },

    async resolveException(orderNo) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      const t = order.shipping.tracking;
      if (!t || !t.exception) throw new Error('当前没有待处理的物流异常');
      t.exception = Object.assign({}, t.exception, { resolved: true });
      t.events = [{ title: '异常已处理', desc: '已联系承运商，恢复正常派送', time: new Date().toISOString(), tag: '处理', location: '客服中心', current: true }]
        .concat((t.events || []).map(e => Object.assign({}, e, { current: false })));
      await this._saveOrder(found, order);
      return normalizeOrder(order);
    },

    /** 申请售后：仅退款 / 退货退款 / 换货 */
    async applyAftersale(orderNo, req) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      const err = L.canApplyAftersale ? L.canApplyAftersale(order) : '';
      if (err) throw new Error(err);
      const as = L.makeAftersale ? L.makeAftersale(order, req) : null;
      if (!as) throw new Error('售后组件未就绪');
      order.shipping.aftersale = as;
      order.status = 'refunding';
      await this._saveOrder(found, order);
      return normalizeOrder(order);
    },

    /** 处理售后：approve（同意退款）/ reject（驳回）/ cancel（撤回） */
    async resolveAftersale(orderNo, action, note) {
      const found = await this._findOrder(orderNo);
      if (!found) throw new Error('订单不存在');
      const order = normalizeOrder(found.order);
      const as = order.shipping.aftersale;
      if (!as || as.status !== 'processing') throw new Error('该订单没有处理中的售后申请');
      let next = L.aftersaleNext ? L.aftersaleNext(as, action) : as;
      const now = new Date().toISOString();
      if (action === 'approve') {
        if (as.type === 'exchange') {
          order.status = 'shipped';
          order.shipping.tracking = L.buildTracking ? L.buildTracking(order, 'shipped') : order.shipping.tracking;
          if (order.shipping.tracking) order.shipping.tracking.events.unshift({
            title: '换货已发出', desc: '新商品已出库，请您留意查收', time: now, tag: '换货', location: '杭州自营仓', current: true
          });
        } else {
          order.status = 'refunded';
          order.shipping.refund = {
            amount: num(as.amount),
            method: (order.shipping.payment && order.shipping.payment.method_name) || '原路退回',
            at: now, demo: true, status: 'done', reason: as.type_name + ' · ' + as.reason,
            timeline: (as.timeline || []).concat([{ title: '退款已完成（演示）', time: now }])
          };
          const p = order.shipping.points || {};
          this._adjustPoints(num(p.used) - num(p.earned));
          next = L.aftersaleNext ? L.aftersaleNext(next, 'refund_done') : next;
        }
      } else {
        order.status = as.previous_status || 'completed';
      }
      order.shipping.aftersale = next;
      await this._saveOrder(found, order);
      if (action === 'approve' && as.type !== 'exchange' && !found.local) await this._restoreStock(order.items);
      return normalizeOrder(order);
    },

    /** 查询单笔订单（本地或云） */
    async _findOrder(orderNo) {
      const no = String(orderNo || '');
      if (localMode()) {
        const list = localRead(LK.orders, []);
        const order = list.find(o => String(o.order_no) === no);
        return order ? { local: true, order } : null;
      }
      const d = db();
      if (!d) throw new Error('云组件未就绪');
      const res = unwrap(await d.from(T.orders).select('*').eq('order_no', no).maybeSingle());
      return res.data ? { local: false, order: res.data } : null;
    },

    /** 保存订单变更（仅更新 status / shipping，避免覆盖其他列） */
    async _saveOrder(found, order) {
      if (found.local) {
        const list = localRead(LK.orders, []);
        const i = list.findIndex(o => String(o.order_no) === String(order.order_no));
        if (i >= 0) list[i] = Object.assign({}, list[i], { status: order.status, shipping: order.shipping });
        localWrite(LK.orders, list);
        const B = global.BalanceBackend;
        if (B && B.syncOrder && i >= 0) B.syncOrder('update', list[i]).catch(() => {});
        return;
      }
      const d = db();
      if (!d) throw new Error('云组件未就绪');
      unwrap(await d.from(T.orders)
        .update({ status: order.status, shipping: order.shipping })
        .eq('id', found.order.id)
        .select());
    },

    /** 取消订单回滚库存与销量 */
    async _restoreStock(items) {
      const d = db();
      if (!d) return;
      for (const it of (items || [])) {
        try {
          const p = unwrap(await d.from(T.products).select('stock,sales').eq('id', it.id).maybeSingle());
          if (p.data) {
            await d.from(T.products).update({
              stock: num(p.data.stock) + num(it.qty),
              sales: Math.max(0, num(p.data.sales) - num(it.qty))
            }).eq('id', it.id);
          }
        } catch (e) {}
      }
    },

    /** 常用收货地址簿（浏览器本地，最多 20 条；默认地址优先） */
    async listAddresses() {
      const list = localRead(LK.addresses, []);
      if (!Array.isArray(list)) return [];
      return list.slice().sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
    },

    async saveAddress(addr, opts) {
      const o = opts || {};
      const clean = {
        receiver: String(addr && addr.receiver || '').trim().slice(0, 30),
        phone: String(addr && addr.phone || '').trim().slice(0, 20),
        address: String(addr && addr.address || '').trim().slice(0, 120),
        zip: String(addr && addr.zip || '').trim().slice(0, 10),
        tag: String(addr && addr.tag || '家').trim().slice(0, 8)
      };
      if (L.validateAddress) {
        const err = L.validateAddress(clean);
        if (err) throw new Error(err);
      }
      const list = localRead(LK.addresses, []);
      const arr = Array.isArray(list) ? list : [];
      if (o.id) {
        const i = arr.findIndex(a => String(a.id) === String(o.id));
        if (i < 0) throw new Error('地址不存在');
        arr[i] = Object.assign({}, arr[i], clean, { isDefault: !!o.isDefault || !!arr[i].isDefault });
        if (arr[i].isDefault) arr.forEach((a, k) => { if (k !== i) a.isDefault = false; });
        localWrite(LK.addresses, arr);
        return arr[i];
      }
      const dup = arr.find(a => a.receiver === clean.receiver && a.phone === clean.phone && a.address === clean.address);
      if (dup) {
        if (o.isDefault) arr.forEach(a => { a.isDefault = a === dup; });
        localWrite(LK.addresses, arr);
        return dup;
      }
      const row = Object.assign({
        id: 'ADDR' + Date.now() + Math.random().toString(36).slice(2, 5).toUpperCase(),
        isDefault: !!o.isDefault || arr.length === 0
      }, clean);
      if (row.isDefault) arr.forEach(a => { a.isDefault = false; });
      arr.unshift(row);
      localWrite(LK.addresses, arr.slice(0, 20));
      return row;
    },

    async updateAddress(id, addr) {
      return this.saveAddress(addr, { id });
    },

    async setDefaultAddress(id) {
      const list = localRead(LK.addresses, []);
      const arr = Array.isArray(list) ? list : [];
      let hit = null;
      arr.forEach(a => { a.isDefault = String(a.id) === String(id); if (a.isDefault) hit = a; });
      if (!hit) throw new Error('地址不存在');
      localWrite(LK.addresses, arr);
      return this.listAddresses();
    },

    async deleteAddress(id) {
      const list = localRead(LK.addresses, []);
      const arr = (Array.isArray(list) ? list : []).filter(a => String(a.id) !== String(id));
      if (arr.length && !arr.some(a => a.isDefault)) arr[0].isDefault = true;
      localWrite(LK.addresses, arr);
      return arr;
    },

    async listOrders() {
      const d = db();
      const a = auth();
      const cloudOrders = (!localMode() && d && a && a.isLoggedIn())
        ? (unwrap(await d.from(T.orders).select('*').order('created_at', { ascending: false }).limit(200)).data || [])
        : [];
      const localOrders = localMode() ? localRead(LK.orders, []) : [];
      return cloudOrders.concat(localOrders)
        .sort((x, y) => new Date(y.created_at || 0) - new Date(x.created_at || 0))
        .map(normalizeOrder);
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
