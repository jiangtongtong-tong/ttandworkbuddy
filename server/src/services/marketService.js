'use strict';

const {
  ValidationError, ForbiddenError, NotFoundError, ConflictError
} = require('../errors');
const { now, shortId, deepClone, clamp } = require('../util');

const PRODUCT_CATEGORIES = ['food', 'supplement', 'fitness', 'device', 'wellness'];
const PRODUCT_STATUS = ['active', 'inactive', 'soldout'];
const ORDER_STATUS = ['pending', 'paid', 'shipped', 'completed', 'cancelled'];
const SORT_FIELDS = ['default', 'price_asc', 'price_desc', 'sales', 'rating', 'newest'];

function createMarketService(db, options) {
  const opts = options || {};
  const c = db.collections;
  const products = c.marketProducts;
  const categories = c.marketCategories;
  const carts = c.marketCarts;
  const orders = c.marketOrders;
  const reviews = c.marketReviews;
  const users = c.users;

  function seedDefaults() {
    if (categories.count() === 0) {
      const defaults = [
        { slug: 'food', name: '健康食品', icon: '🥗', sort: 1 },
        { slug: 'supplement', name: '营养补剂', icon: '💊', sort: 2 },
        { slug: 'fitness', name: '健身器材', icon: '🏋️', sort: 3 },
        { slug: 'device', name: '智能设备', icon: '⌚', sort: 4 },
        { slug: 'wellness', name: '养生保健', icon: '🧘', sort: 5 }
      ];
      categories.insertMany(defaults.map(d => Object.assign(d, { id: shortId('cat') })));
    }
    if (opts.seedProducts && products.count() === 0) {
      products.insertMany(defaultProducts().map(p => Object.assign({ status: 'active', sales: 0 }, p, { id: shortId('sku') })));
    }
  }

  // ---------- 分类 ----------
  function listCategories() {
    const list = categories.all().slice();
    list.sort((a, b) => (a.sort || 0) - (b.sort || 0));
    return list.map(deepClone);
  }

  function createCategory(input) {
    const data = input || {};
    const slug = String(data.slug || '').trim().toLowerCase();
    const name = String(data.name || '').trim();
    if (!slug || !name) throw new ValidationError('分类 slug 与名称必填');
    if (!/^[a-z0-9_-]{1,32}$/.test(slug)) throw new ValidationError('slug 只能包含小写字母、数字、下划线与短横线');
    if (categories.findOne({ slug })) throw new ConflictError('分类 slug 已存在');
    return categories.insert({ id: shortId('cat'), slug, name, icon: data.icon || '', sort: Number(data.sort) || 99 });
  }

  // ---------- 商品 ----------
  function normalizeProductInput(input, partial) {
    const data = input || {};
    const out = {};
    if (!partial || data.name !== undefined) {
      out.name = String(data.name || '').trim();
      if (!out.name) throw new ValidationError('商品名称必填');
      if (out.name.length > 120) throw new ValidationError('商品名称过长');
    }
    if (!partial || data.category !== undefined) {
      out.category = String(data.category || 'food').trim();
      if (!PRODUCT_CATEGORIES.includes(out.category) && !categories.findOne({ slug: out.category })) {
        throw new ValidationError('商品分类不支持');
      }
    }
    if (!partial || data.price !== undefined) {
      out.price = Number(data.price);
      if (!Number.isFinite(out.price) || out.price < 0) throw new ValidationError('价格必须为非负数');
      out.price = Math.round(out.price * 100) / 100;
    }
    if (!partial || data.originalPrice !== undefined) {
      out.originalPrice = data.originalPrice == null ? null : Number(data.originalPrice);
      if (out.originalPrice != null && (!Number.isFinite(out.originalPrice) || out.originalPrice < 0)) {
        throw new ValidationError('原价必须为非负数');
      }
    }
    if (!partial || data.stock !== undefined) {
      out.stock = data.stock == null ? 0 : Number(data.stock);
      if (!Number.isInteger(out.stock) || out.stock < 0) throw new ValidationError('库存必须为非负整数');
    }
    if (data.description !== undefined) out.description = String(data.description || '').slice(0, 2000);
    if (data.image !== undefined) out.image = String(data.image || '');
    if (data.images !== undefined) out.images = Array.isArray(data.images) ? data.images.slice(0, 10).map(String) : [];
    if (data.tags !== undefined) out.tags = Array.isArray(data.tags) ? data.tags.slice(0, 20).map(String) : [];
    if (data.nutrition !== undefined) out.nutrition = data.nutrition && typeof data.nutrition === 'object' ? deepClone(data.nutrition) : {};
    if (data.status !== undefined) {
      if (!PRODUCT_STATUS.includes(data.status)) throw new ValidationError('商品状态不支持');
      out.status = data.status;
    }
    if (data.featured !== undefined) out.featured = !!data.featured;
    return out;
  }

  function createProduct(input) {
    const fields = normalizeProductInput(input, false);
    const product = products.insert(Object.assign({
      id: shortId('sku'),
      description: '',
      image: '',
      images: [],
      tags: [],
      nutrition: {},
      status: 'active',
      featured: false,
      sales: 0,
      rating: 0,
      reviewCount: 0,
      createdAt: now()
    }, fields, { originalPrice: fields.originalPrice == null ? fields.price : fields.originalPrice }));
    return decorateProduct(product);
  }

  function updateProduct(id, input) {
    const product = products.requireById(id);
    const patch = normalizeProductInput(input, true);
    return decorateProduct(products.update(product.id, patch));
  }

  function removeProduct(id) {
    products.requireById(id);
    products.delete(id);
    return { deleted: true, id };
  }

  function computeRating(productId) {
    const list = reviews.find(r => r.productId === productId && !r.deleted);
    if (!list.length) return { rating: 0, reviewCount: 0 };
    const sum = list.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    return {
      rating: Math.round((sum / list.length) * 10) / 10,
      reviewCount: list.length
    };
  }

  function decorateProduct(product) {
    const out = deepClone(product);
    const fresh = computeRating(product.id);
    out.rating = fresh.rating;
    out.reviewCount = fresh.reviewCount;
    if (out.originalPrice != null && out.price != null && out.originalPrice > 0) {
      out.discount = Math.round((1 - out.price / out.originalPrice) * 100);
    } else {
      out.discount = 0;
    }
    return out;
  }

  function listProducts(query) {
    const q = query || {};
    let list = products.find(p => !p.status || p.status !== 'inactive');
    if (q.category) list = list.filter(p => p.category === q.category);
    if (q.status) list = list.filter(p => p.status === q.status);
    if (q.featured === true || q.featured === 'true') list = list.filter(p => p.featured);
    if (q.q) {
      const needle = String(q.q).toLowerCase();
      list = list.filter(p =>
        String(p.name || '').toLowerCase().includes(needle) ||
        String(p.description || '').toLowerCase().includes(needle) ||
        (p.tags || []).some(t => String(t).toLowerCase().includes(needle))
      );
    }
    if (q.minPrice != null && q.minPrice !== '') {
      const v = Number(q.minPrice);
      if (Number.isFinite(v)) list = list.filter(p => p.price >= v);
    }
    if (q.maxPrice != null && q.maxPrice !== '') {
      const v = Number(q.maxPrice);
      if (Number.isFinite(v)) list = list.filter(p => p.price <= v);
    }
    const sort = SORT_FIELDS.includes(q.sort) ? q.sort : 'default';
    if (sort === 'price_asc') list.sort((a, b) => a.price - b.price);
    else if (sort === 'price_desc') list.sort((a, b) => b.price - a.price);
    else if (sort === 'sales') list.sort((a, b) => (b.sales || 0) - (a.sales || 0));
    else if (sort === 'rating') list.sort((a, b) => computeRating(b.id).rating - computeRating(a.id).rating);
    else if (sort === 'newest') list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    else list.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (a.sort || 0) - (b.sort || 0));
    const page = q.page || 1;
    const limit = q.limit || 20;
    const offset = (page - 1) * limit;
    return {
      items: list.slice(offset, offset + limit).map(decorateProduct),
      total: list.length,
      page,
      limit
    };
  }

  function getProduct(id) {
    const product = products.findById(id);
    if (!product) throw new NotFoundError('商品不存在');
    const out = decorateProduct(product);
    out.related = products.find(p => p.id !== id && p.category === product.category && p.status === 'active')
      .slice(0, 4).map(p => decorateProduct(p));
    return out;
  }

  // ---------- 购物车 ----------
  function cartFor(userId) {
    return carts.findOne({ userId }) || null;
  }

  function decorateCart(cart) {
    if (!cart) return { items: [], total: 0, count: 0 };
    const items = (cart.items || []).map(item => {
      const product = products.findById(item.productId);
      if (!product) return null;
      const price = Number(product.price) || 0;
      const quantity = Number(item.quantity) || 0;
      return {
        productId: product.id,
        name: product.name,
        image: product.image || '',
        price,
        quantity,
        stock: product.stock,
        subtotal: Math.round(price * quantity * 100) / 100,
        available: product.status === 'active' && product.stock >= quantity
      };
    }).filter(Boolean);
    const total = Math.round(items.reduce((acc, i) => acc + i.subtotal, 0) * 100) / 100;
    const count = items.reduce((acc, i) => acc + i.quantity, 0);
    return { items, total, count, updatedAt: cart.updatedAt };
  }

  function getCart(userId) {
    return decorateCart(cartFor(userId));
  }

  function addToCart(userId, input) {
    const data = input || {};
    const productId = String(data.productId || '');
    const product = products.findById(productId);
    if (!product || product.status === 'inactive') throw new NotFoundError('商品不存在或已下架');
    const quantity = Number(data.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) throw new ValidationError('数量必须为正整数');
    const cart = cartFor(userId);
    const items = cart ? (cart.items || []).slice() : [];
    const idx = items.findIndex(i => i.productId === productId);
    const wanted = (idx >= 0 ? Number(items[idx].quantity) || 0 : 0) + quantity;
    if (wanted > product.stock) throw new ConflictError('库存不足');
    if (idx >= 0) items[idx] = { productId, quantity: wanted };
    else items.push({ productId, quantity });
    carts.upsert({ userId }, { userId, items });
    return decorateCart(cartFor(userId));
  }

  function updateCartItem(userId, productId, input) {
    const quantity = Number((input || {}).quantity);
    if (!Number.isInteger(quantity) || quantity < 0) throw new ValidationError('数量必须为非负整数');
    const cart = cartFor(userId);
    if (!cart) throw new NotFoundError('购物车为空');
    let items = (cart.items || []).slice();
    if (quantity === 0) {
      items = items.filter(i => i.productId !== productId);
    } else {
      const product = products.findById(productId);
      if (!product) throw new NotFoundError('商品不存在');
      if (quantity > product.stock) throw new ConflictError('库存不足');
      const idx = items.findIndex(i => i.productId === productId);
      if (idx < 0) throw new NotFoundError('商品不在购物车中');
      items[idx] = { productId, quantity };
    }
    carts.update(cart.id, { items });
    return decorateCart(cartFor(userId));
  }

  function clearCart(userId) {
    const cart = cartFor(userId);
    if (cart) carts.delete(cart.id);
    return { items: [], total: 0, count: 0 };
  }

  // ---------- 订单 ----------
  function createOrder(userId, input) {
    const data = input || {};
    const cart = cartFor(userId);
    if (!cart || !cart.items || !cart.items.length) throw new ValidationError('购物车为空');
    const items = [];
    let total = 0;
    for (const entry of cart.items) {
      const product = products.findById(entry.productId);
      if (!product || product.status === 'inactive') throw new ConflictError('商品已下架: ' + (product ? product.name : entry.productId));
      const quantity = Number(entry.quantity) || 0;
      if (quantity < 1) continue;
      if (quantity > product.stock) throw new ConflictError('库存不足: ' + product.name);
      const price = Number(product.price) || 0;
      const subtotal = Math.round(price * quantity * 100) / 100;
      items.push({
        productId: product.id,
        name: product.name,
        image: product.image || '',
        price,
        quantity,
        subtotal
      });
      total += subtotal;
    }
    total = Math.round(total * 100) / 100;
    if (!items.length) throw new ValidationError('购物车为空');
    const shipping = data.shipping && typeof data.shipping === 'object' ? deepClone(data.shipping) : {};
    const order = orders.insert({
      id: shortId('ord'),
      orderNo: 'BM' + now() + shortId('').slice(-6).toUpperCase(),
      userId,
      items,
      total,
      status: 'pending',
      shipping: {
        receiver: String(shipping.receiver || ''),
        phone: String(shipping.phone || ''),
        address: String(shipping.address || ''),
        note: String(shipping.note || '').slice(0, 300)
      },
      remark: String(data.remark || '').slice(0, 300),
      paidAt: null,
      createdAt: now()
    });
    // 扣减库存、累加销量
    items.forEach(item => {
      const product = products.findById(item.productId);
      if (!product) return;
      const patch = {
        stock: Math.max(0, (Number(product.stock) || 0) - item.quantity),
        sales: (Number(product.sales) || 0) + item.quantity
      };
      if (patch.stock === 0) patch.status = 'soldout';
      products.update(product.id, patch);
    });
    clearCart(userId);
    return decorateOrder(order);
  }

  function decorateOrder(order) {
    const out = deepClone(order);
    out.total = Number(out.total) || 0;
    return out;
  }

  function getOrder(userId, id) {
    const order = orders.findById(id);
    if (!order) throw new NotFoundError('订单不存在');
    if (order.userId !== userId) throw new ForbiddenError('不能查看他人订单');
    return decorateOrder(order);
  }

  function listOrders(userId, options) {
    const q = options || {};
    let list = orders.find(o => o.userId === userId);
    if (q.status) list = list.filter(o => o.status === q.status);
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const page = q.page || 1;
    const limit = q.limit || 20;
    const offset = (page - 1) * limit;
    return {
      items: list.slice(offset, offset + limit).map(decorateOrder),
      total: list.length,
      page,
      limit
    };
  }

  function canTransition(from, to) {
    const allowed = {
      pending: ['paid', 'cancelled'],
      paid: ['shipped', 'cancelled'],
      shipped: ['completed'],
      completed: [],
      cancelled: []
    };
    return (allowed[from] || []).includes(to);
  }

  function updateOrderStatus(orderId, input) {
    const order = orders.requireById(orderId);
    const to = String((input || {}).status || '');
    if (!ORDER_STATUS.includes(to)) throw new ValidationError('订单状态不支持');
    if (to === order.status) return decorateOrder(order);
    if (!canTransition(order.status, to)) throw new ConflictError('订单状态不能从 ' + order.status + ' 变更为 ' + to);
    const patch = { status: to };
    if (to === 'paid') patch.paidAt = now();
    if (to === 'cancelled') {
      // 取消订单回滚库存与销量
      (order.items || []).forEach(item => {
        const product = products.findById(item.productId);
        if (!product) return;
        const stock = (Number(product.stock) || 0) + item.quantity;
        products.update(product.id, {
          stock,
          sales: Math.max(0, (Number(product.sales) || 0) - item.quantity),
          status: product.status === 'soldout' && stock > 0 ? 'active' : product.status
        });
      });
      patch.cancelledAt = now();
    }
    return decorateOrder(orders.update(order.id, patch));
  }

  // ---------- 评价 ----------
  function createReview(userId, productId, input) {
    const product = products.findById(productId);
    if (!product) throw new NotFoundError('商品不存在');
    const data = input || {};
    const rating = Number(data.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ValidationError('评分必须为 1-5 的整数');
    const text = String(data.text || '').trim();
    if (text.length > 1000) throw new ValidationError('评价内容过长');
    const existing = reviews.findOne(r => r.productId === productId && r.userId === userId && !r.deleted);
    if (existing) throw new ConflictError('你已评价过该商品');
    const user = users.findById(userId);
    const review = reviews.insert({
      id: shortId('rev'),
      productId,
      userId,
      author: user ? user.username : '用户',
      rating,
      text,
      deleted: false,
      createdAt: now()
    });
    const fresh = computeRating(productId);
    products.update(productId, { rating: fresh.rating, reviewCount: fresh.reviewCount });
    return deepClone(review);
  }

  function listReviews(productId, options) {
    const q = options || {};
    let list = reviews.find(r => r.productId === productId && !r.deleted);
    if (q.rating) list = list.filter(r => r.rating === Number(q.rating));
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const page = q.page || 1;
    const limit = q.limit || 20;
    const offset = (page - 1) * limit;
    return {
      items: list.slice(offset, offset + limit).map(deepClone),
      total: list.length,
      page,
      limit
    };
  }

  function removeReview(userId, reviewId, isAdmin) {
    const review = reviews.requireById(reviewId);
    if (review.userId !== userId && !isAdmin) throw new ForbiddenError('只能删除自己的评价');
    reviews.update(review.id, { deleted: true, deletedAt: now() });
    const fresh = computeRating(review.productId);
    products.update(review.productId, { rating: fresh.rating, reviewCount: fresh.reviewCount });
    return { deleted: true };
  }

  // ---------- 统计 ----------
  function stats() {
    const active = products.find(p => !p.status || p.status === 'active').length;
    const ordersAll = orders.all();
    const revenue = ordersAll.filter(o => o.status !== 'cancelled')
      .reduce((acc, o) => acc + (Number(o.total) || 0), 0);
    return {
      products: products.count(),
      activeProducts: active,
      orders: ordersAll.length,
      revenue: Math.round(revenue * 100) / 100,
      reviews: reviews.count(r => !r.deleted)
    };
  }

  seedDefaults();

  return {
    // 分类
    listCategories, createCategory,
    // 商品
    listProducts, getProduct, createProduct, updateProduct, removeProduct,
    // 购物车
    getCart, addToCart, updateCartItem, clearCart,
    // 订单
    createOrder, getOrder, listOrders, updateOrderStatus,
    // 评价
    createReview, listReviews, removeReview,
    // 统计
    stats,
    CONSTANTS: { PRODUCT_CATEGORIES, PRODUCT_STATUS, ORDER_STATUS, SORT_FIELDS }
  };
}

function defaultProducts() {
  return [
    { name: '有机燕麦片 500g', category: 'food', price: 29.9, originalPrice: 39.9, stock: 120, description: '高膳食纤维低 GI 早餐谷物，饱腹感强。', tags: ['低GI', '高纤维', '早餐'], image: '', featured: true, nutrition: { kcal: 389, protein: 16.9, carbs: 66.3, fat: 6.9 } },
    { name: '无糖希腊酸奶 12杯', category: 'food', price: 45.0, stock: 80, description: '0 蔗糖高蛋白发酵乳，每杯含蛋白 10g。', tags: ['高蛋白', '无糖'], image: '', featured: true, nutrition: { kcal: 59, protein: 10, carbs: 3.6, fat: 0.4 } },
    { name: '乳清蛋白粉 1kg', category: 'supplement', price: 259.0, originalPrice: 329.0, stock: 45, description: '每份 24g 蛋白，适合力量训练后补充。', tags: ['增肌', '高蛋白'], image: '', featured: true, nutrition: { protein: 24 } },
    { name: '复合维生素软糖', category: 'supplement', price: 89.0, stock: 200, description: '含维生素 C/D/B 族，每日两粒。', tags: ['维生素', '日常'], image: '' },
    { name: '可调节瑜伽垫 6mm', category: 'fitness', price: 79.0, stock: 60, description: 'TPE 材质防滑加厚，居家训练适用。', tags: ['瑜伽', '居家'], image: '' },
    { name: '弹力带训练套装', category: 'fitness', price: 49.9, stock: 90, description: '5 档阻力，全身力量训练。', tags: ['力量', '便携'], image: '' },
    { name: '智能体脂秤', category: 'device', price: 199.0, originalPrice: 249.0, stock: 35, description: '蓝牙连接，13 项身体成分分析。', tags: ['体脂', '智能'], image: '', featured: true },
    { name: '运动心率手环', category: 'device', price: 159.0, stock: 50, description: '24 小时心率监测与睡眠分析。', tags: ['心率', '睡眠'], image: '' },
    { name: '枸杞红枣养生茶', category: 'wellness', price: 39.0, stock: 150, description: '组合花草茶，温补养生。', tags: ['养生', '茶饮'], image: '' }
  ];
}

module.exports = { createMarketService };
