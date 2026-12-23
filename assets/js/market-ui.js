/**
 * balance · 运动集市 UI 层
 * 负责分类/搜索/排序、商品网格、页面内联购物车/下单/订单、商品详情与评价。
 * 数据来自 BalanceMarketCloud；登录态来自 BalanceCommunityCloud。
 * 以最小侵入方式接入：包装 BalanceApp.goPage，进入 #market 时渲染。
 */
(function (global) {
  'use strict';

  const M = global.BalanceMarketCloud;
  const C = global.BalanceCommunityCloud;
  if (!M) { console.warn('[market-ui] 云数据层未加载'); return; }

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '¥' + Number(n || 0).toFixed(2);

  const state = {
    products: [],
    category: 'all',
    keyword: '',
    sort: 'default',
    cart: [],
    orders: [],
    sideTab: 'cart',
    loaded: false,
    loading: false,
    ordersLoaded: false,
    formFilled: false
  };

  /* ---------- 通用 ---------- */
  function overlay() { return $('#mkOverlay'); }
  function openOverlay(html) {
    const o = overlay();
    if (!o) return;
    o.innerHTML = html;
    o.hidden = false;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => o.classList.add('show'));
  }
  function closeOverlay() {
    const o = overlay();
    if (!o) return;
    o.classList.remove('show');
    setTimeout(() => { o.hidden = true; o.innerHTML = ''; document.body.style.overflow = ''; }, 180);
  }
  function toast(msg) {
    const App = global.BalanceApp;
    if (App && App.showToast) App.showToast(msg);
    else console.log('[market]', msg);
  }
  function isLoggedIn() { return !!(C && C.isLoggedIn && C.isLoggedIn()); }
  // 集市对本地账号同样开放：购物车/订单/评价由 market-cloud 自动落到本地存储，
  // 因此不再强制要求 WorkBuddy 云账号。这里只做“云能力是否就绪”的兜底提示。
  function marketReady() {
    if (isLoggedIn()) return true;
    // 未登录云账号时使用本地存储，始终可用；仅在云组件完全缺失时提示。
    if (!M || !M.TABLES) { toast('集市组件未就绪，请刷新重试'); return false; }
    return true;
  }
  function requireLogin() { return marketReady(); }

  /* ---------- 分类 ---------- */
  function renderCats() {
    const box = $('#marketCats');
    if (!box) return;
    box.innerHTML = M.categories.map(cat => {
      const count = cat.key === 'all' ? state.products.length : state.products.filter(p => p.category === cat.key).length;
      return '<button type="button" class="mk-cat' + (state.category === cat.key ? ' active' : '') +
        '" data-cat="' + cat.key + '" role="tab">' + cat.icon + ' ' + esc(cat.name) +
        (count ? '<span class="mk-cat-num">' + count + '</span>' : '') + '</button>';
    }).join('');
    box.querySelectorAll('.mk-cat').forEach(btn => {
      btn.addEventListener('click', () => {
        state.category = btn.getAttribute('data-cat');
        renderCats();
        renderGrid();
      });
    });
  }

  /* ---------- 筛选后的商品 ---------- */
  function visibleProducts() {
    let list = state.products.slice();
    if (state.category !== 'all') list = list.filter(p => p.category === state.category);
    if (state.keyword) {
      const k = state.keyword.toLowerCase();
      list = list.filter(p => p.name.toLowerCase().includes(k) || p.description.toLowerCase().includes(k) || (p.tags || []).some(t => String(t).toLowerCase().includes(k)));
    }
    if (state.sort === 'price_asc') list.sort((a, b) => a.price - b.price);
    else if (state.sort === 'price_desc') list.sort((a, b) => b.price - a.price);
    else if (state.sort === 'sales') list.sort((a, b) => b.sales - a.sales);
    else if (state.sort === 'rating') list.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
    else list.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.id - b.id);
    return list;
  }

  /* ---------- 商品网格 ---------- */
  function renderGrid() {
    const grid = $('#marketGrid');
    if (!grid) return;
    const list = visibleProducts();
    const count = $('#mkResultCount');
    if (count) count.textContent = state.category === 'all' ? ('全部 ' + list.length + ' 件') : (list.length + ' 件');
    if (!list.length) {
      grid.innerHTML = '<div class="empty-state wide"><div class="empty-icon">🛍️</div><h3>没有找到商品</h3><p>换个分类或关键词试试。</p></div>';
      return;
    }
    grid.innerHTML = list.map(productCard).join('');
    grid.querySelectorAll('.mk-card').forEach(card => {
      card.addEventListener('click', e => {
        if (e.target.closest('.mk-add')) return;
        openProduct(Number(card.getAttribute('data-id')));
      });
    });
    grid.querySelectorAll('.mk-add').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        quickAdd(Number(btn.getAttribute('data-id')));
      });
    });
  }

  function productCard(p) {
    const img = p.image
      ? '<img src="' + esc(p.image) + '" alt="' + esc(p.name) + '" loading="lazy" />'
      : '<span class="mk-emoji">' + productEmoji(p.category) + '</span>';
    const badge = p.badge ? '<span class="mk-badge">' + esc(p.badge) + '</span>' : '';
    const discount = p.discount > 0 ? '<span class="mk-discount">省 ' + p.discount + '%</span>' : '';
    const rating = p.reviewCount ? '★ ' + p.rating.toFixed(1) + ' (' + p.reviewCount + ')' : '暂无评价';
    const soldout = p.stock <= 0;
    const catName = (M.categories.find(c => c.key === p.category) || {}).name || '';
    return '<article class="mk-card' + (soldout ? ' soldout' : '') + '" data-id="' + p.id + '">' +
      '<div class="mk-thumb">' + img + badge + discount + (soldout ? '<div class="mk-soldout-mask">已售罄</div>' : '') + '</div>' +
      '<div class="mk-body">' +
        '<span class="mk-cat-tag">' + esc(catName) + '</span>' +
        '<h3>' + esc(p.name) + '</h3>' +
        '<div class="mk-rating">' + rating + '</div>' +
        '<div class="mk-price"><strong>' + money(p.price) + '</strong>' + (p.originalPrice ? '<del>' + money(p.originalPrice) + '</del>' : '') + '</div>' +
        '<div class="mk-card-foot"><span>已售 ' + p.sales + ' · 库存 ' + p.stock + '</span>' +
          '<button type="button" class="mk-add" data-id="' + p.id + '"' + (soldout ? ' disabled' : '') + '>＋ 加入</button></div>' +
      '</div>' +
    '</article>';
  }

  function productEmoji(category) {
    return ({ shoes: '👟', apparel: '👕', equipment: '🏋️', device: '⌚', nutrition: '💪', gear: '🎒' })[category] || '🛍️';
  }

  /* ---------- 加载商品 ---------- */
  async function loadProducts(force) {
    if (state.loading) return;
    if (state.loaded && !force) { renderGrid(); renderCats(); return; }
    state.loading = true;
    const grid = $('#marketGrid');
    if (grid && !state.loaded) grid.innerHTML = '<div class="market-loading">商品加载中…</div>';
    try {
      state.products = await M.listProducts();
      state.loaded = true;
      renderCats();
      renderGrid();
    } catch (e) {
      const detail = String(e && e.message || '');
      const hint = /market_products|schema cache|42P01/i.test(detail)
        ? '商品目录尚未就绪，请稍后重试'
        : /network|fetch|timeout|Failed to/i.test(detail)
          ? '网络连接不稳定，请检查网络后重试'
          : '请稍后重试，或刷新页面重新加载';
      if (grid) grid.innerHTML = '<div class="empty-state wide" title="' + esc(detail) + '"><div class="empty-icon">⚠️</div><h3>商品加载失败</h3><p>' + esc(hint) + '</p><button type="button" class="btn-outline" id="marketRetry">重新加载</button></div>';
      const retry = $('#marketRetry');
      if (retry) retry.addEventListener('click', () => { state.loaded = false; loadProducts(true); });
    } finally { state.loading = false; }
  }

  /* ---------- 购物车数据 ---------- */
  async function refreshCart() {
    try { state.cart = await M.getCart(); }
    catch (e) { state.cart = []; }
    updateCartCount();
    renderCart();
  }
  function updateCartCount() {
    const n = state.cart.reduce((s, c) => s + Number(c.quantity || 0), 0);
    const a = $('#cartCount'); if (a) a.textContent = String(n);
    const b = $('#cartCountSide'); if (b) b.textContent = String(n);
  }
  function cartLines() {
    return state.cart.map(c => {
      const p = state.products.find(x => x.id === Number(c.product_id));
      return p ? { p, qty: Number(c.quantity), row: c } : null;
    }).filter(Boolean);
  }
  function cartTotal() { return cartLines().reduce((s, l) => s + l.p.price * l.qty, 0); }

  async function quickAdd(productId) {
    if (!requireLogin()) return;
    const p = state.products.find(x => x.id === productId);
    if (!p || p.stock <= 0) { toast('商品已售罄'); return; }
    try {
      const line = state.cart.find(c => Number(c.product_id) === productId);
      const next = (line ? Number(line.quantity) : 0) + 1;
      if (next > p.stock) { toast('库存不足'); return; }
      await M.setCartItem(productId, next);
      await refreshCart();
      switchSideTab('cart');
      toast('已加入购物车，可在右侧下单');
      if (window.innerWidth <= 900) {
        const side = $('#marketSide');
        if (side) side.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) { toast(e && e.message || '加入失败'); }
  }

  /* ---------- 内联购物车渲染 ---------- */
  function renderCart() {
    const listEl = $('#mkCartList');
    const sumEl = $('#mkCartSummary');
    const form = $('#mkCheckoutForm');
    const totalEl = $('#mkCheckoutTotal');
    if (!listEl || !sumEl) return;

    if (form) form.hidden = false;
    fillFormOnce();

    const lines = cartLines();
    if (!lines.length) {
      listEl.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">🛍️</div><h4>购物车是空的</h4><p>从左侧挑几件装备吧，加入后可直接在这里结算。</p></div>';
      sumEl.innerHTML = '';
      if (totalEl) totalEl.textContent = money(0);
      const btn = $('#mkCheckoutBtn'); if (btn) btn.disabled = true;
      return;
    }

    listEl.innerHTML = lines.map(l =>
      '<div class="mk-cart-line">' +
        '<div class="mk-thumb mini">' + (l.p.image ? '<img src="' + esc(l.p.image) + '" alt="" />' : '<span class="mk-emoji">' + productEmoji(l.p.category) + '</span>') + '</div>' +
        '<div class="mk-cart-info"><h4>' + esc(l.p.name) + '</h4>' +
          '<div class="mk-price"><strong>' + money(l.p.price) + '</strong></div>' +
          '<div class="mk-qty"><button type="button" data-act="minus" data-id="' + l.p.id + '" aria-label="减少">−</button><span>' + l.qty + '</span><button type="button" data-act="plus" data-id="' + l.p.id + '" aria-label="增加">＋</button></div>' +
        '</div>' +
        '<button type="button" class="mk-cart-remove" data-act="remove" data-id="' + l.p.id + '" aria-label="移除">✕</button>' +
        '<div class="mk-cart-sub">' + money(l.p.price * l.qty) + '</div>' +
      '</div>'
    ).join('');

    sumEl.innerHTML = '<div class="mk-total"><span>共 ' + lines.reduce((s, l) => s + l.qty, 0) + ' 件</span><span>合计 <strong>' + money(cartTotal()) + '</strong></span></div>';
    if (totalEl) totalEl.textContent = money(cartTotal());
    const btn = $('#mkCheckoutBtn'); if (btn) btn.disabled = false;

    listEl.querySelectorAll('.mk-qty button, .mk-cart-remove').forEach(b => {
      b.addEventListener('click', async () => {
        const id = Number(b.getAttribute('data-id'));
        const act = b.getAttribute('data-act');
        const line = state.cart.find(c => Number(c.product_id) === id);
        const p = state.products.find(x => x.id === id);
        let qty = (line ? Number(line.quantity) : 0) + (act === 'plus' ? 1 : act === 'minus' ? -1 : 0);
        if (act === 'remove') qty = 0;
        if (qty < 0) qty = 0;
        if (p && qty > p.stock) { toast('库存不足'); return; }
        try {
          await M.setCartItem(id, qty);
          await refreshCart();
        } catch (e) { toast(e && e.message || '更新失败'); }
      });
    });
  }

  function fillFormOnce() {
    if (state.formFilled) return;
    const form = $('#mkCheckoutForm');
    if (!form) return;
    const cloudUser = C && C.user ? C.user() : null;
    const S = global.BalanceStore;
    const localName = S && S.currentUser ? S.currentUser() : null;
    const name = (cloudUser && cloudUser.name) || localName;
    if (name && form.elements.receiver && !form.elements.receiver.value) form.elements.receiver.value = name;
    state.formFilled = true;
  }

  /* ---------- 侧栏 tab ---------- */
  function switchSideTab(tab) {
    state.sideTab = tab;
    $$('.mk-side-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
    const cartPane = $('#mkCartPane'), ordersPane = $('#mkOrdersPane');
    if (cartPane) cartPane.hidden = tab !== 'cart';
    if (ordersPane) ordersPane.hidden = tab !== 'orders';
    if (tab === 'orders') loadOrders();
  }

  /* ---------- 内联订单渲染 ---------- */
  async function loadOrders(force) {
    if (state.ordersLoaded && !force) { renderOrders(); return; }
    try { state.orders = await M.listOrders(); state.ordersLoaded = true; }
    catch (e) { state.orders = []; }
    renderOrders();
  }
  function renderOrders() {
    const el = $('#mkOrdersList');
    if (!el) return;
    const statusMap = { pending: '待发货', paid: '已付款', shipped: '已发货', completed: '已完成', cancelled: '已取消' };
    el.innerHTML = state.orders.length ? state.orders.map(o => {
      const items = Array.isArray(o.items) ? o.items : [];
      return '<div class="mk-order-card">' +
        '<div class="mk-order-head"><span>' + esc(o.order_no) + '</span><span class="mk-status">' + (statusMap[o.status] || esc(o.status)) + '</span></div>' +
        '<div class="mk-order-items">' + items.map(it =>
          '<div class="mk-order-line"><span>' + esc(it.name) + ' × ' + it.qty + '</span><strong>' + money(it.price * it.qty) + '</strong></div>'
        ).join('') + '</div>' +
        '<div class="mk-order-foot"><span>' + new Date(o.created_at).toLocaleString('zh-CN') + '</span><strong>合计 ' + money(o.total) + '</strong></div>' +
      '</div>';
    }).join('') : '<div class="mk-cart-empty"><div class="empty-icon">📦</div><h4>还没有订单</h4><p>挑好装备，在购物车里提交订单吧。</p></div>';
  }

  /* ---------- 结算下单 ---------- */
  function bindCheckout() {
    const form = $('#mkCheckoutForm');
    if (!form) return;
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!requireLogin()) return;
      const lines = cartLines();
      if (!lines.length) { toast('购物车为空'); return; }
      const btn = $('#mkCheckoutBtn');
      if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
      const items = lines.map(l => ({ id: l.p.id, name: l.p.name, price: l.p.price, qty: l.qty, image: l.p.image }));
      const shipping = {
        receiver: form.receiver.value.trim(),
        phone: form.phone.value.trim(),
        address: form.address.value.trim()
      };
      try {
        const order = await M.createOrder(items, cartTotal(), shipping, form.remark.value.trim());
        await loadProducts(true);
        await refreshCart();
        state.ordersLoaded = false;
        switchSideTab('orders');
        toast('下单成功，订单号 ' + (order && order.order_no || ''));
        form.reset(); state.formFilled = false; fillFormOnce();
      } catch (err) {
        toast(err && err.message || '下单失败，请重试');
      } finally {
        if (btn) btn.textContent = '提交订单 · ' + money(cartTotal());
        if (btn) btn.disabled = !cartLines().length;
      }
    });
  }

  /* ---------- 商品详情（弹窗保留，含评价） ---------- */
  async function openProduct(id) {
    const p = state.products.find(x => x.id === id);
    if (!p) return;
    let reviews = [];
    try { reviews = await M.listReviews(id); } catch (e) {}
    const img = p.image ? '<img src="' + esc(p.image) + '" alt="' + esc(p.name) + '" />' : '<span class="mk-emoji big">' + productEmoji(p.category) + '</span>';
    const rating = reviews.length ? '★ ' + (reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviews.length).toFixed(1) + ' · ' + reviews.length + ' 条评价' : (p.reviewCount ? '★ ' + p.rating.toFixed(1) + ' · ' + p.reviewCount + ' 条评价' : '暂无评价');
    openOverlay(
      '<div class="mk-panel mk-detail-panel">' +
        '<div class="mk-panel-head"><h3>商品详情</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-detail">' +
          '<div class="mk-detail-thumb">' + img + '</div>' +
          '<div class="mk-detail-info">' +
            (p.badge ? '<span class="mk-badge">' + esc(p.badge) + '</span>' : '') +
            '<h2>' + esc(p.name) + '</h2>' +
            '<div class="mk-rating">' + rating + '</div>' +
            '<div class="mk-price big"><strong>' + money(p.price) + '</strong>' + (p.originalPrice ? '<del>' + money(p.originalPrice) + '</del>' : '') + '</div>' +
            '<p class="mk-detail-desc">' + esc(p.description) + '</p>' +
            '<div class="mk-tags">' + (p.tags || []).map(t => '<span>' + esc(t) + '</span>').join('') + '</div>' +
            '<div class="mk-detail-actions"><button type="button" class="btn-primary" id="mkDetailAdd"' + (p.stock <= 0 ? ' disabled' : '') + '>' + (p.stock <= 0 ? '已售罄' : '加入购物车') + '</button><button type="button" class="btn-outline" id="mkDetailBuy"' + (p.stock <= 0 ? ' disabled' : '') + '>立即购买</button></div>' +
            '<div class="mk-stock">库存 ' + p.stock + ' · 已售 ' + p.sales + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="mk-reviews"><h4>买家评价</h4><div id="mkReviewList">' + renderReviews(reviews) + '</div>' +
          '<form id="mkReviewForm" class="mk-review-form"><input name="text" placeholder="写下你的使用感受…" maxlength="200" required /><select name="rating"><option value="5">★★★★★</option><option value="4">★★★★</option><option value="3">★★★</option><option value="2">★★</option><option value="1">★</option></select><button type="submit" class="btn-outline">发表评价</button></form>' +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    const add = $('#mkDetailAdd');
    if (add) add.addEventListener('click', async () => { await quickAdd(id); closeOverlay(); });
    const buy = $('#mkDetailBuy');
    if (buy) buy.addEventListener('click', async () => {
      if (!requireLogin()) return;
      await quickAdd(id);
      closeOverlay();
    });
    const rf = $('#mkReviewForm');
    if (rf) rf.addEventListener('submit', async e => {
      e.preventDefault();
      if (!requireLogin()) return;
      const f = e.target;
      const btn = f.querySelector('button');
      btn.disabled = true; btn.textContent = '发布中…';
      try {
        await M.addReview(id, Number(f.rating.value), f.text.value.trim());
        toast('评价已发布');
        const fresh = await M.listReviews(id);
        const rl = $('#mkReviewList'); if (rl) rl.innerHTML = renderReviews(fresh);
        await loadProducts(true);
        f.reset(); btn.disabled = false; btn.textContent = '发表评价';
      } catch (err) {
        toast(err && err.message || '发布失败');
        btn.disabled = false; btn.textContent = '发表评价';
      }
    });
  }

  function renderReviews(reviews) {
    if (!reviews || !reviews.length) return '<p class="mk-no-review">还没有评价，来做第一个吧。</p>';
    return reviews.map(r =>
      '<div class="mk-review"><div class="mk-review-head"><strong>' + esc(r.owner_name || '用户') + '</strong><span class="mk-stars">' + '★'.repeat(Number(r.rating) || 5) + '</span></div><p>' + esc(r.text) + '</p></div>'
    ).join('');
  }

  /* ---------- 初始化 ---------- */
  function bind() {
    const search = $('#marketSearch');
    if (search) search.addEventListener('input', () => { state.keyword = search.value.trim(); renderGrid(); });
    const sort = $('#marketSort');
    if (sort) sort.addEventListener('change', () => { state.sort = sort.value; renderGrid(); });
    const cartBtn = $('#marketCartBtn');
    if (cartBtn) cartBtn.addEventListener('click', () => {
      switchSideTab('cart');
      const side = $('#marketSide');
      if (side && window.innerWidth <= 900) side.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else if (side) { side.classList.add('mk-flash'); setTimeout(() => side.classList.remove('mk-flash'), 900); }
    });
    $$('.mk-side-tab').forEach(b => b.addEventListener('click', () => switchSideTab(b.getAttribute('data-tab'))));
    bindCheckout();
    if (overlay()) overlay().addEventListener('click', e => { if (e.target === overlay()) closeOverlay(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && overlay() && !overlay().hidden) closeOverlay(); });

    // 登录状态变化时刷新购物车与订单
    if (C && C.onAuthChange) C.onAuthChange(() => {
      state.loaded = false; state.ordersLoaded = false; state.formFilled = false;
      loadProducts(true); refreshCart();
      if (state.sideTab === 'orders') loadOrders(true);
    });
  }

  function init() {
    bind();
    renderCats();
    // 包装 goPage：进入集市时加载商品、购物车与登录提示
    const App = global.BalanceApp;
    if (App && App.goPage && !App.__marketPatched) {
      const orig = App.goPage.bind(App);
      App.goPage = function (id, push) {
        const r = orig(id, push);
        if (id === 'market') { loadProducts(); refreshCart(); }
        return r;
      };
      App.__marketPatched = true;
    }
    if ((location.hash || '').slice(1) === 'market') { loadProducts(); refreshCart(); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  global.BalanceMarketUI = {
    openOrders: () => switchSideTab('orders'),
    openCart: () => switchSideTab('cart'),
    reload: () => loadProducts(true)
  };
})(window);
