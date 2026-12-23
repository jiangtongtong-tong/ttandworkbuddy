/**
 * balance · 运动集市 UI 层
 * 负责分类/搜索/排序、商品网格、购物车/配送/收银台支付/订单与物流轨迹、商品详情与评价。
 * 数据来自 BalanceMarketCloud；支付与物流规则来自 BalanceMarketLogistics；登录态来自 BalanceCommunityCloud。
 * 以最小侵入方式接入：包装 BalanceApp.goPage，进入 #market 时渲染。
 */
(function (global) {
  'use strict';

  const M = global.BalanceMarketCloud;
  const C = global.BalanceCommunityCloud;
  const L = global.BalanceMarketLogistics || {};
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
    formFilled: false,
    delivery: 'sf',
    orderFilter: 'all',
    addresses: []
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
      renderCart(); // 商品目录就绪后补全购物车行项目与运费，避免并行加载时先渲染为空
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
    renderAddressBook();
    renderDeliveryOptions();

    const lines = cartLines();
    if (!lines.length) {
      listEl.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">🛍️</div><h4>购物车是空的</h4><p>从左侧挑几件装备吧，加入后可直接在这里结算。</p></div>';
      renderFeeSummary();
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

    renderFeeSummary();
    const amt = currentAmount();
    if (totalEl) totalEl.textContent = money(amt.total);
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

  /* ---------- 配送 / 运费 / 地址簿 ---------- */
  function currentAmount() {
    const sub = cartTotal();
    if (L.calcOrderAmount) return L.calcOrderAmount(sub, state.delivery);
    return { subtotal: sub, fee: 0, total: sub, free: false, saved: 0, delivery: { name: '普通快递', days: '3–5 天', fee: 0 }, gap: 0 };
  }

  function etaFor(key) {
    return L.etaText ? L.etaText(key, cartTotal()) : '3–5 天';
  }

  function renderDeliveryOptions() {
    const el = $('#mkDeliveryOptions');
    if (!el) return;
    const options = L.DELIVERY_OPTIONS || [];
    const sub = cartTotal();
    el.innerHTML = options.map(d => {
      const calc = L.calcShipping ? L.calcShipping(sub, d.key) : { fee: d.fee, free: false, gap: d.freeAt };
      const feeText = calc.free ? '免运费' : money(d.fee);
      const promo = d.freeAt > 0 ? (calc.free ? '已满足免邮' : '满 ' + money(d.freeAt) + ' 免邮') : '始终免费';
      return '<button type="button" class="mk-delivery' + (state.delivery === d.key ? ' active' : '') + '" data-delivery="' + d.key + '" role="radio" aria-checked="' + (state.delivery === d.key) + '">' +
        '<span class="mk-dl-ico">' + d.icon + '</span>' +
        '<span class="mk-dl-main"><b>' + esc(d.name) + '</b><small>' + esc(d.desc) + ' · ' + esc(d.days) + '</small><em>' + esc(promo) + '</em></span>' +
        '<span class="mk-dl-fee' + (calc.free ? ' free' : '') + '">' + feeText + '</span>' +
      '</button>';
    }).join('');
    el.querySelectorAll('.mk-delivery').forEach(btn => {
      btn.addEventListener('click', () => {
        state.delivery = btn.getAttribute('data-delivery');
        renderDeliveryOptions();
        renderFeeSummary();
      });
    });
  }

  function renderFeeSummary() {
    const el = $('#mkFeeSummary');
    const totalEl = $('#mkCheckoutTotal');
    const btn = $('#mkCheckoutBtn');
    if (!el) return;
    const lines = cartLines();
    const a = currentAmount();
    const qty = lines.reduce((s, l) => s + l.qty, 0);
    if (!qty) {
      el.innerHTML = '';
      if (totalEl) totalEl.textContent = money(0);
      if (btn) btn.disabled = true;
      return;
    }
    const tip = a.delivery.key === 'pickup'
      ? '凭订单号到店自提 · 今日可取'
      : '预计 ' + esc(etaFor(state.delivery)) + ' 送达' + (a.gap > 0 && !a.free ? ' · 再买 ' + money(a.gap) + ' 免运费' : '');
    el.innerHTML = '<div class="mk-fee-row"><span>商品小计（' + qty + ' 件）</span><span>' + money(a.subtotal) + '</span></div>' +
      '<div class="mk-fee-row"><span>配送费 · ' + esc(a.delivery.name) + '</span><span>' +
        (a.free ? '<del>' + money(a.delivery.fee) + '</del> <b class="mk-free">免运费</b>' : money(a.fee)) + '</span></div>' +
      '<div class="mk-fee-row mk-fee-eta"><span>🚚 ' + tip + '</span></div>' +
      '<div class="mk-fee-row mk-fee-total"><span>应付合计</span><strong>' + money(a.total) + '</strong></div>';
    if (totalEl) totalEl.textContent = money(a.total);
    if (btn) btn.disabled = false;
  }

  function renderAddressBook() {
    const el = $('#mkAddrBook');
    if (!el) return;
    const list = state.addresses || [];
    if (!list.length) { el.innerHTML = ''; return; }
    const form = $('#mkCheckoutForm');
    if (form && form.receiver && form.phone && form.address && list[0] &&
        !form.receiver.value && !form.phone.value && !form.address.value) {
      const first = list[0];
      form.receiver.value = first.receiver || '';
      form.phone.value = first.phone || '';
      form.address.value = first.address || '';
      if (form.zip) form.zip.value = first.zip || '';
    }
    el.innerHTML = list.map(a =>
      '<div class="mk-addr-chip" data-id="' + esc(a.id) + '">' +
        '<button type="button" class="mk-addr-pick" title="' + esc(a.address) + '"><b>' + esc(a.tag || '常用') + '</b> ' + esc(a.receiver) + ' · ' + esc(String(a.phone || '').slice(-4)) + '</button>' +
        '<button type="button" class="mk-addr-del" data-id="' + esc(a.id) + '" aria-label="删除地址">×</button>' +
      '</div>'
    ).join('');
    el.querySelectorAll('.mk-addr-pick').forEach(btn => btn.addEventListener('click', () => {
      const a = list.find(x => String(x.id) === String(btn.closest('.mk-addr-chip').getAttribute('data-id')));
      const form = $('#mkCheckoutForm');
      if (!a || !form) return;
      form.receiver.value = a.receiver || '';
      form.phone.value = a.phone || '';
      form.address.value = a.address || '';
      if (form.zip) form.zip.value = a.zip || '';
      form.receiver.focus();
    }));
    el.querySelectorAll('.mk-addr-del').forEach(btn => btn.addEventListener('click', async () => {
      try {
        state.addresses = await M.deleteAddress(btn.getAttribute('data-id'));
        renderAddressBook();
        toast('已删除常用地址');
      } catch (e) { toast('删除失败'); }
    }));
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
  function orderFilters() {
    return [
      { key: 'all', name: '全部' },
      { key: 'pending', name: '待付款' },
      { key: 'paid', name: '待发货' },
      { key: 'shipped', name: '已发货' },
      { key: 'completed', name: '已完成' },
      { key: 'cancelled', name: '已取消' }
    ];
  }

  function renderOrderFilters() {
    const el = $('#mkOrderFilters');
    if (!el) return;
    el.innerHTML = orderFilters().map(f => {
      const n = f.key === 'all' ? state.orders.length : state.orders.filter(o => o.status === f.key).length;
      return '<button type="button" class="mk-order-filter' + (state.orderFilter === f.key ? ' active' : '') + '" data-filter="' + f.key + '" role="tab">' + f.name + (n ? '<span>' + n + '</span>' : '') + '</button>';
    }).join('');
    el.querySelectorAll('.mk-order-filter').forEach(btn => btn.addEventListener('click', () => {
      state.orderFilter = btn.getAttribute('data-filter');
      renderOrderFilters();
      renderOrders();
    }));
  }

  function stepsHTML(meta) {
    const steps = L.STEPS || ['下单', '付款', '发货', '签收'];
    return '<div class="mk-steps">' + steps.map((s, i) =>
      '<div class="mk-step' + (meta.step > i ? ' done' : '') + (meta.step === i + 1 ? ' current' : '') + '"><span class="mk-step-dot">' + (meta.step > i ? '✓' : i + 1) + '</span><small>' + s + '</small></div>'
    ).join('') + '</div>';
  }

  function orderFeeHTML(o) {
    const sub = Number(o.subtotal != null ? o.subtotal : o.total) || 0;
    const fee = Number(o.fee != null ? o.fee : (o.shipping && o.shipping.fee) || 0) || 0;
    const total = Number(o.total) || 0;
    const d = (L.deliveryOf && L.deliveryOf(o.shipping && o.shipping.delivery)) || { name: '快递' };
    return '<div class="mk-order-fee">' +
      '<span>商品 ' + money(sub) + ' · ' + esc(d.name) + (fee ? ' + 运费 ' + money(fee) : ' 免运费') + '</span>' +
      '<strong>实付 ' + money(total) + '</strong></div>';
  }

  function orderActionsHTML(o, meta) {
    const no = esc(o.order_no);
    const btns = [];
    if (meta.action === 'pay') btns.push('<button type="button" class="mk-oa primary" data-act="pay" data-no="' + no + '">继续支付</button>');
    if (meta.action === 'ship') btns.push('<button type="button" class="mk-oa primary" data-act="ship" data-no="' + no + '">演示发货</button>');
    if (meta.action === 'receive') btns.push('<button type="button" class="mk-oa primary" data-act="receive" data-no="' + no + '">确认收货</button>');
    if (o.status === 'pending' || o.status === 'paid') btns.push('<button type="button" class="mk-oa" data-act="cancel" data-no="' + no + '">取消订单</button>');
    if (o.shipping && o.shipping.tracking) btns.push('<button type="button" class="mk-oa" data-act="track" data-no="' + no + '">查看物流</button>');
    if (o.status === 'completed' || o.status === 'cancelled') btns.push('<button type="button" class="mk-oa" data-act="rebuy" data-no="' + no + '">再次购买</button>');
    return btns.length ? '<div class="mk-order-actions">' + btns.join('') + '</div>' : '';
  }

  function renderOrders() {
    const el = $('#mkOrdersList');
    if (!el) return;
    renderOrderFilters();
    const list = state.orderFilter === 'all'
      ? state.orders
      : state.orders.filter(o => o.status === state.orderFilter);
    if (!state.orders.length) {
      el.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">📦</div><h4>还没有订单</h4><p>挑好装备，在购物车里提交订单吧。</p></div>';
      return;
    }
    if (!list.length) {
      el.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">🔎</div><h4>该状态下暂无订单</h4><p>切换上方状态查看其他订单。</p></div>';
      return;
    }
    el.innerHTML = list.map(o => {
      const items = Array.isArray(o.items) ? o.items : [];
      const meta = L.statusMeta ? L.statusMeta(o.status) : { label: esc(o.status), tone: 'muted', step: 0, hint: '', action: '' };
      const sh = o.shipping || {};
      const tracking = sh.tracking;
      const latest = tracking && tracking.events && tracking.events[0];
      const d = (L.deliveryOf && L.deliveryOf(sh.delivery)) || { name: '快递', carrier: '快递' };
      const when = o.created_at ? new Date(o.created_at).toLocaleString('zh-CN') : '';
      return '<div class="mk-order-card">' +
        '<div class="mk-order-head"><span>' + esc(o.order_no) + '</span><span class="mk-status tone-' + esc(meta.tone) + '">' + esc(meta.label) + '</span></div>' +
        '<p class="mk-order-hint">' + esc(meta.hint) + '</p>' +
        stepsHTML(meta) +
        '<div class="mk-order-items">' + items.map(it =>
          '<div class="mk-order-line"><span>' + esc(it.name) + ' × ' + it.qty + '</span><strong>' + money(it.price * it.qty) + '</strong></div>'
        ).join('') + '</div>' +
        orderFeeHTML(o) +
        (sh.payment ? '<div class="mk-order-pay">💳 ' + esc(sh.payment.method_name) + ' · 流水号 ' + esc(sh.payment.pay_no) + ' <span>演示支付</span></div>' : '') +
        (tracking ? '<div class="mk-order-track"><span>🚚 ' + esc(tracking.carrier) + ' · ' + esc(tracking.tracking_no) + '</span>' +
          (latest ? '<small>' + esc(latest.title) + (L.formatDate ? ' · ' + esc(L.formatDate(latest.time)) : '') + '</small>' : '') +
          (tracking.eta ? '<small>预计 ' + esc(tracking.eta) + '</small>' : '') + '</div>' : '') +
        (sh.refund ? '<div class="mk-order-refund">↩ 已退款 ' + money(sh.refund.amount) + '（' + esc(sh.refund.method) + ' · 演示）</div>' : '') +
        '<div class="mk-order-foot"><span>' + esc(when) + '</span><strong>' + esc(d.name) + '</strong></div>' +
        orderActionsHTML(o, meta) +
      '</div>';
    }).join('');

    el.querySelectorAll('.mk-oa').forEach(btn => btn.addEventListener('click', () => {
      orderAction(btn.getAttribute('data-no'), btn.getAttribute('data-act'));
    }));
  }

  async function orderAction(orderNo, act) {
    const o = state.orders.find(x => String(x.order_no) === String(orderNo));
    if (!o) return;
    if (act === 'pay') { openCheckout(o); return; }
    if (act === 'track') { openTracking(o); return; }
    if (act === 'rebuy') {
      for (const it of (o.items || [])) {
        const p = state.products.find(x => x.id === Number(it.id));
        if (!p || p.stock <= 0) continue;
        const line = state.cart.find(c => Number(c.product_id) === Number(it.id));
        const qty = Math.min(p.stock, (line ? Number(line.quantity) : 0) + Number(it.qty || 1));
        try { await M.setCartItem(it.id, qty); } catch (e) {}
      }
      await refreshCart();
      switchSideTab('cart');
      toast('已加入购物车，可修改数量后结算');
      return;
    }
    if (act === 'cancel' && !confirm('确定取消订单 ' + o.order_no + '？已支付款项将模拟原路退回。')) return;
    const target = act === 'ship' ? 'shipped' : act === 'receive' ? 'completed' : act === 'cancel' ? 'cancelled' : null;
    if (!target) return;
    try {
      await M.advanceOrder(o.order_no, target);
      state.ordersLoaded = false;
      await loadOrders(true);
      toast(target === 'shipped' ? '已模拟发货，可查看物流轨迹' : target === 'completed' ? '已确认收货，订单完成' : '订单已取消，款项已退回');
    } catch (e) { toast(e && e.message || '操作失败'); }
  }

  /* ---------- 结算下单与收银台 ---------- */
  function bindCheckout() {
    const form = $('#mkCheckoutForm');
    if (!form) return;
    const save = $('#mkAddrSave');
    if (save) save.addEventListener('click', async () => {
      try {
        const addr = {
          receiver: form.receiver.value.trim(),
          phone: form.phone.value.trim(),
          address: form.address.value.trim(),
          zip: form.zip ? form.zip.value.trim() : '',
          tag: '常用'
        };
        const err = L.validateAddress ? L.validateAddress(addr) : '';
        if (err) { toast(err); return; }
        state.addresses = await M.saveAddress(addr);
        renderAddressBook();
        toast('已保存为常用地址');
      } catch (e) { toast(e && e.message || '保存失败'); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!requireLogin()) return;
      const lines = cartLines();
      if (!lines.length) { toast('购物车为空'); return; }
      const shipping = {
        receiver: form.receiver.value.trim(),
        phone: form.phone.value.trim(),
        address: form.address.value.trim(),
        zip: form.zip ? form.zip.value.trim() : ''
      };
      const err = L.validateAddress ? L.validateAddress(shipping) : '';
      if (err) { toast(err); return; }
      const btn = $('#mkCheckoutBtn');
      if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
      const items = lines.map(l => ({ id: l.p.id, name: l.p.name, price: l.p.price, qty: l.qty, image: l.p.image }));
      try {
        const order = await M.createOrder(items, cartTotal(), shipping, form.remark.value.trim(), state.delivery);
        await loadProducts(true);
        await refreshCart();
        state.ordersLoaded = false;
        form.reset(); state.formFilled = false; fillFormOnce();
        toast('订单已生成，请完成支付');
        openCheckout(order);
      } catch (err2) {
        toast(err2 && err2.message || '下单失败，请重试');
      } finally {
        const amt = currentAmount();
        if (btn) btn.textContent = '提交订单 · ' + money(amt.total);
        if (btn) btn.disabled = !cartLines().length;
      }
    });
  }

  /** 收银台：选择支付方式并完成模拟支付 */
  function openCheckout(order) {
    if (!order) return;
    const sh = order.shipping || {};
    const d = (L.deliveryOf && L.deliveryOf(sh.delivery)) || { name: '普通快递', days: '3–5 天' };
    const sub = Number(order.subtotal != null ? order.subtotal : order.total) || 0;
    const fee = Number(sh.fee || 0) || 0;
    const amount = Number(order.total) || 0;
    const payOpts = L.PAYMENT_OPTIONS || [];
    openOverlay(
      '<div class="mk-panel mk-pay-panel">' +
        '<div class="mk-panel-head"><h3>收银台</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-pay-body">' +
          '<div class="mk-pay-amount"><small>应付金额</small><strong>' + money(amount) + '</strong><span>订单号 ' + esc(order.order_no) + '</span></div>' +
          '<div class="mk-pay-meta"><div><span>配送</span><b>' + esc(d.name) + ' · ' + esc(d.days) + '</b></div>' +
            '<div><span>收货</span><b>' + esc(sh.receiver || '') + ' ' + esc(sh.phone || '') + ' · ' + esc(sh.address || '') + '</b></div>' +
            '<div><span>费用</span><b>商品 ' + money(sub) + ' + 运费 ' + (fee ? money(fee) : '免运费') + '</b></div></div>' +
          '<div class="mk-pay-title">选择支付方式</div>' +
          '<div class="mk-pay-methods" id="mkPayMethods">' + payOpts.map((p, i) =>
            '<button type="button" class="mk-pay-method' + (i === 0 ? ' active' : '') + '" data-method="' + p.key + '" role="radio" aria-checked="' + (i === 0) + '">' +
              '<span class="mk-pm-ico">' + p.icon + '</span><span><b>' + esc(p.name) + '</b><small>' + esc(p.desc) + '</small></span><span class="mk-pm-check">' + (i === 0 ? '✓' : '') + '</span>' +
            '</button>'
          ).join('') + '</div>' +
          '<p class="mk-demo-note">🔒 演示支付：不会跳转真实支付网关，也不会产生真实扣款。</p>' +
          '<button type="button" class="btn-primary btn-block mk-pay-confirm" id="mkPayConfirm">确认支付 · ' + money(amount) + '</button>' +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    let method = payOpts[0] ? payOpts[0].key : 'wechat';
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    o.querySelectorAll('.mk-pay-method').forEach(btn => btn.addEventListener('click', () => {
      method = btn.getAttribute('data-method');
      o.querySelectorAll('.mk-pay-method').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', String(on));
        b.querySelector('.mk-pm-check').textContent = on ? '✓' : '';
      });
    }));
    const confirm = $('#mkPayConfirm');
    if (confirm) confirm.addEventListener('click', async () => {
      confirm.disabled = true; confirm.textContent = '支付处理中…';
      try {
        await M.payOrder(order.order_no, method);
        closeOverlay();
        state.ordersLoaded = false;
        switchSideTab('orders');
        toast('支付成功，仓库正在备货');
      } catch (e) {
        toast(e && e.message || '支付失败，请重试');
        confirm.disabled = false; confirm.textContent = '确认支付 · ' + money(amount);
      }
    });
  }

  /** 物流详情弹窗：承运商、运单号、预计送达与时间轴 */
  function openTracking(order) {
    if (!order) return;
    const sh = order.shipping || {};
    const t = sh.tracking || (L.buildTracking ? L.buildTracking(order, order.status) : null);
    if (!t) { toast('暂无物流信息'); return; }
    const events = t.events || [];
    openOverlay(
      '<div class="mk-panel mk-track-panel">' +
        '<div class="mk-panel-head"><h3>物流详情</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-track-body">' +
          '<div class="mk-track-no"><div><small>承运商</small><b>' + esc(t.carrier) + '</b></div>' +
            '<div><small>运单号</small><b id="mkWaybill">' + esc(t.tracking_no) + '</b></div>' +
            '<button type="button" class="btn-outline mk-copy-no" id="mkCopyNo">复制</button></div>' +
          (t.eta ? '<div class="mk-track-eta">预计送达：<b>' + esc(t.eta) + '</b> · 订单号 ' + esc(order.order_no) + '</div>' : '') +
          '<div class="mk-timeline">' + events.map((ev, i) =>
            '<div class="mk-tl-item' + (i === 0 ? ' latest' : '') + '"><span class="mk-tl-dot"></span>' +
              '<div><b>' + esc(ev.title) + '</b><p>' + esc(ev.desc || '') + '</p>' +
              '<small>' + esc(L.formatDate ? L.formatDate(ev.time) : ev.time) + '</small></div></div>'
          ).join('') + '</div>' +
          '<div class="mk-track-addr"><b>收货地址</b><p>' + esc(sh.receiver || '') + ' ' + esc(sh.phone || '') + ' · ' + esc(sh.address || '') + '</p></div>' +
          (sh.payment ? '<div class="mk-track-addr"><b>支付信息</b><p>' + esc(sh.payment.method_name || '在线支付') + ' · ' + esc(sh.payment.pay_no || '') + '（演示支付）</p></div>' : '') +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    const copy = $('#mkCopyNo');
    if (copy) copy.addEventListener('click', () => {
      const no = t.tracking_no || '';
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(no);
      toast('运单号已复制：' + no);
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
      loadProducts(true); refreshCart(); loadAddresses();
      if (state.sideTab === 'orders') loadOrders(true);
    });
  }

  async function loadAddresses() {
    try { state.addresses = await M.listAddresses(); }
    catch (e) { state.addresses = []; }
    renderAddressBook();
  }

  function init() {
    bind();
    renderCats();
    loadAddresses();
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
    reload: () => loadProducts(true),
    openCheckout, openTracking
  };
})(window);
