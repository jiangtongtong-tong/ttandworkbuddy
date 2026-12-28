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

  const isFileOrigin = typeof location !== 'undefined' && location && location.protocol === 'file:';
  const CLOUD_LOAD_TIMEOUT = 6000;
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '¥' + Number(n || 0).toFixed(2);
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 无焦点或非安全上下文时回退到 execCommand */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (e) { return false; }
  }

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
    offlineCatalog: false,
    ordersLoaded: false,
    formFilled: false,
    delivery: 'sf',
    orderFilter: 'all',
    orderKeyword: '',
    addresses: [],
    couponKey: '',
    usePoints: false,
    points: 120,
    myCoupons: [],
    cartSelected: null,
    mapInstance: null,
    payTimer: null,
    orderTimer: null
  };

  /* ---------- 通用 ---------- */
  function overlay() { return $('#mkOverlay'); }
  let overlaySeq = 0;
  function setScrollLock(on) {
    const app = global.BalanceApp;
    if (app && (on ? app.lockScroll : app.unlockScroll)) {
      if (on) app.lockScroll('market');
      else app.unlockScroll('market');
    } else document.body.style.overflow = on ? 'hidden' : '';
  }
  function openOverlay(html) {
    if (state.payTimer) { clearInterval(state.payTimer); state.payTimer = null; }
    const o = overlay();
    if (!o) return;
    overlaySeq++;
    o.innerHTML = html;
    o.hidden = false;
    setScrollLock(true);
    requestAnimationFrame(() => o.classList.add('show'));
  }
  function closeOverlay() {
    if (state.payTimer) { clearInterval(state.payTimer); state.payTimer = null; }
    if (state.mapInstance) {
      try { if (state.mapInstance.destroy) state.mapInstance.destroy(); } catch (e) {}
      state.mapInstance = null;
    }
    const o = overlay();
    if (!o) return;
    const seq = overlaySeq;
    o.classList.remove('show');
    setTimeout(() => {
      if (o.hidden) return;
      o.hidden = true;
      o.innerHTML = '';
      if (seq === overlaySeq) setScrollLock(false);
    }, 180);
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
      // file:// 下云数据库受 CORS 限制且 SDK 会持续重试，直接用内置演示目录，避免卡在「加载中」
      if (isFileOrigin && M.localProducts) throw new Error('本地文件模式：云端商品目录不可用');
      state.products = await Promise.race([
        M.listProducts(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时')), CLOUD_LOAD_TIMEOUT))
      ]);
      state.loaded = true;
      renderCats();
      renderGrid();
      renderCart(); // 商品目录就绪后补全购物车行项目与运费，避免并行加载时先渲染为空
    } catch (e) {
      const detail = String(e && e.message || '');
      const hint = /本地文件模式/.test(detail)
        ? '本地商品目录'
        : /market_products|schema cache|42P01/i.test(detail)
          ? '商品目录尚未就绪'
          : /network|fetch|timeout|Failed to/i.test(detail)
            ? '网络连接不稳定'
            : '商品目录暂时不可用';
      const local = M.localProducts ? M.localProducts() : [];
      state.offlineCatalog = true;
      if (local.length) {
        state.products = local;
        state.loaded = true;
        renderCats();
        renderGrid();
        renderCart();
        if (grid) grid.insertAdjacentHTML('afterbegin', '<div class="mk-offline-notice" title="' + esc(detail) + '">' +
          '商品目录已切换为本地数据，加购与下单可正常体验' +
          '<button type="button" id="marketRetry">重新加载商品</button></div>');
      } else if (grid) {
        grid.innerHTML = '<div class="empty-state wide" title="' + esc(detail) + '"><div class="empty-icon">⚠️</div><h3>商品加载失败</h3><p>' + esc(hint) + '，请稍后重试</p><button type="button" class="btn-outline" id="marketRetry">重新加载</button></div>';
      }
      const retry = $('#marketRetry');
      if (retry) retry.addEventListener('click', () => { state.offlineCatalog = false; state.loaded = false; loadProducts(true); });
    } finally { state.loading = false; }
  }

  /* ---------- 购物车数据 ---------- */
  async function refreshCart() {
    try { state.cart = await M.getCart(); }
    catch (e) { state.cart = []; }
    let sel = M.getCartSelected ? await M.getCartSelected() : state.cartSelected;
    const valid = new Set(state.cart.map(c => String(c.product_id)));
    if (sel == null) sel = Array.from(valid);
    else sel = sel.filter(id => valid.has(String(id)));
    state.cartSelected = sel;
    if (M.setCartSelected) M.setCartSelected(sel);
    await loadCoupons();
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
  function selectedCartLines() {
    const lines = cartLines();
    return L.selectedCartLines ? L.selectedCartLines(lines, state.cartSelected) : lines;
  }
  function cartTotal() { return selectedCartLines().reduce((s, l) => s + l.p.price * l.qty, 0); }

  async function quickAdd(productId) {
    if (!requireLogin()) return;
    const p = state.products.find(x => x.id === productId);
    if (!p || p.stock <= 0) { toast('商品已售罄'); return; }
    try {
      const line = state.cart.find(c => Number(c.product_id) === productId);
      const next = (line ? Number(line.quantity) : 0) + 1;
      if (next > p.stock) { toast('库存不足'); return; }
      await M.setCartItem(productId, next);
      if (state.cartSelected && M.setCartSelected && !state.cartSelected.includes(String(productId))) {
        await M.setCartSelected(state.cartSelected.concat([String(productId)]));
      }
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
    const sel = L.cartSelection ? L.cartSelection(lines, state.cartSelected)
      : { count: lines.length, total: lines.length, allSelected: lines.length > 0, someSelected: false, selectedIds: lines.map(l => String(l.p.id)) };
    const allBox = $('#mkCartAll');
    if (allBox) { allBox.checked = sel.allSelected; allBox.indeterminate = !!sel.someSelected; allBox.disabled = !lines.length; }
    const info = $('#mkCartSelectedInfo');
    if (info) info.textContent = '已选 ' + sel.count + ' 件 / 共 ' + sel.total + ' 种';
    const delSel = $('#mkCartRemoveSelected');
    if (delSel) delSel.disabled = !sel.count;
    const picked = new Set(sel.selectedIds);

    if (!lines.length) {
      listEl.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">🛍️</div><h4>购物车是空的</h4><p>从左侧挑几件装备吧，加入后可直接在这里结算。</p></div>';
      renderFeeSummary();
      if (totalEl) totalEl.textContent = money(0);
      const btn = $('#mkCheckoutBtn'); if (btn) btn.disabled = true;
      return;
    }

    listEl.innerHTML = lines.map(l =>
      '<div class="mk-cart-line' + (picked.has(String(l.p.id)) ? '' : ' unchecked') + '">' +
        '<label class="mk-cart-check"><input type="checkbox" class="mk-cart-item-check" data-id="' + l.p.id + '" aria-label="选择 ' + esc(l.p.name) + '"' + (picked.has(String(l.p.id)) ? ' checked' : '') + ' /></label>' +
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
    const btn = $('#mkCheckoutBtn'); if (btn) btn.disabled = !sel.count;

    listEl.querySelectorAll('.mk-cart-item-check').forEach(box => box.addEventListener('change', async () => {
      const id = String(box.getAttribute('data-id'));
      const allIds = cartLines().map(l => String(l.p.id));
      const cur = state.cartSelected == null ? allIds.slice() : state.cartSelected.slice();
      state.cartSelected = box.checked ? Array.from(new Set(cur.concat([id]))) : cur.filter(x => x !== id);
      if (M.setCartSelected) await M.setCartSelected(state.cartSelected);
      renderCart();
    }));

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

  async function setCartAll(checked) {
    const allIds = cartLines().map(l => String(l.p.id));
    state.cartSelected = checked ? allIds : [];
    if (M.setCartSelected) await M.setCartSelected(state.cartSelected);
    renderCart();
  }

  async function removeSelectedCart() {
    const sel = selectedCartLines().map(l => Number(l.p.id));
    if (!sel.length) { toast('请先勾选要删除的商品'); return; }
    for (const id of sel) {
      try { await M.setCartItem(id, 0); } catch (e) {}
    }
    await refreshCart();
    toast('已删除选中的 ' + sel.length + ' 件商品');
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

  /* ---------- 配送 / 运费 / 优惠 / 地址簿 ---------- */
  function checkoutRegion() {
    const form = $('#mkCheckoutForm');
    return form && form.address ? String(form.address.value || '').trim() : '';
  }

  async function loadCoupons() {
    try { state.myCoupons = M.getMyCoupons ? M.getMyCoupons() : []; }
    catch (e) { state.myCoupons = []; }
    state.points = M.getPoints ? M.getPoints() : state.points;
  }

  function checkoutOptions() {
    const ins = $('#mkInsurance');
    return {
      couponKey: state.couponKey,
      points: state.usePoints ? state.points : 0,
      pointsBalance: state.points,
      region: checkoutRegion(),
      owned: state.myCoupons,
      categories: selectedCartLines().map(l => l.p.category),
      addons: ins && ins.checked && L.DELIVERY_ADDONS ? ['insurance'] : []
    };
  }

  function currentAmount() {
    const sub = cartTotal();
    if (L.calcOrderAmount) return L.calcOrderAmount(sub, state.delivery, checkoutOptions());
    return { subtotal: sub, fee: 0, total: sub, free: false, saved: 0, delivery: { name: '普通快递', days: '3–5 天', fee: 0 }, gap: 0, breakdown: [] };
  }

  function etaFor(key) {
    return L.etaText ? L.etaText(key, cartTotal()) : '3–5 天';
  }

  function renderDeliveryOptions() {
    const el = $('#mkDeliveryOptions');
    if (!el) return;
    const options = L.DELIVERY_OPTIONS || [];
    const sub = cartTotal();
    const opts = { region: checkoutRegion(), addons: checkoutOptions().addons };
    el.innerHTML = options.map(d => {
      const calc = L.calcShipping ? L.calcShipping(sub, d.key, opts) : { fee: d.fee, free: false, gap: d.freeAt };
      const feeText = calc.free ? '免运费' : money(calc.fee);
      const promo = d.freeAt > 0 ? (calc.free ? '已满足免邮' : '满 ' + money(d.freeAt) + ' 免邮') : '始终免费';
      const eta = L.deliveryPromise ? L.deliveryPromise(d.key) : '';
      return '<button type="button" class="mk-delivery' + (state.delivery === d.key ? ' active' : '') + '" data-delivery="' + d.key + '" role="radio" aria-checked="' + (state.delivery === d.key) + '">' +
        '<span class="mk-dl-ico">' + d.icon + '</span>' +
        '<span class="mk-dl-main"><b>' + esc(d.name) + '</b><small>' + esc(d.desc) + ' · ' + esc(d.days) + '</small><em>' + esc(promo) + (calc.remote ? ' · 偏远地区 +' + money(calc.surcharge) : '') + '</em></span>' +
        '<span class="mk-dl-fee' + (calc.free ? ' free' : '') + '">' + feeText + '</span>' +
        (eta ? '<span class="mk-dl-eta">' + esc(eta) + '</span>' : '') +
      '</button>';
    }).join('');
    el.querySelectorAll('.mk-delivery').forEach(btn => {
      btn.addEventListener('click', () => {
        state.delivery = btn.getAttribute('data-delivery');
        renderDeliveryOptions();
        renderCoupons();
        renderFeeSummary();
      });
    });
  }

  /** 优惠券与积分抵扣：可用券置顶，不可用券显示差额原因 */
  function renderCoupons() {
    const el = $('#mkCouponList');
    const bal = $('#mkPointsBalance');
    if (bal) bal.textContent = '可用积分 ' + state.points;
    if (!el || !L.availableCoupons) return;
    const sub = cartTotal();
    const res = L.availableCoupons(sub, state.delivery, checkoutOptions());
    if (state.couponKey && !res.usable.some(c => c.key === state.couponKey)) state.couponKey = '';
    const card = (c, usable) => {
      const active = state.couponKey === c.key;
      return '<button type="button" class="mk-coupon' + (usable ? '' : ' disabled') + (active ? ' active' : '') +
        '" data-coupon="' + esc(c.key) + '"' + (usable ? '' : ' disabled') + ' role="radio" aria-checked="' + active + '">' +
        '<span class="mk-cp-val">' + (c.type === 'shipping' ? '免邮' : '¥' + c.value) + '</span>' +
        '<span class="mk-cp-main"><b>' + esc(c.name) + '</b><small>' + esc(c.desc) + ' · ' + esc(c.scope) + '</small></span>' +
        '<span class="mk-cp-state">' + (active ? '已选' : usable ? '可用' : esc(c.reason)) + '</span>' +
      '</button>';
    };
    const empty = !res.usable.length && !res.unusable.length
      ? '<div class="mk-coupon-empty">券包还是空的，<button type="button" class="mk-link-btn" id="mkCouponEmptyBtn">去优惠领取中心领券</button></div>'
      : '';
    el.innerHTML = '<button type="button" class="mk-coupon' + (!state.couponKey ? ' active' : '') +
      '" data-coupon="" role="radio" aria-checked="' + (!state.couponKey) + '">' +
      '<span class="mk-cp-val">—</span><span class="mk-cp-main"><b>不使用优惠券</b><small>按原价结算</small></span>' +
      '<span class="mk-cp-state">' + (!state.couponKey ? '已选' : '可选') + '</span></button>' +
      empty + res.usable.map(c => card(c, true)).join('') + res.unusable.map(c => card(c, false)).join('');
    const emptyBtn = $('#mkCouponEmptyBtn');
    if (emptyBtn) emptyBtn.addEventListener('click', openCouponCenter);
    el.querySelectorAll('.mk-coupon:not(.disabled)').forEach(btn => btn.addEventListener('click', () => {
      state.couponKey = btn.getAttribute('data-coupon') || '';
      renderCoupons();
      renderFeeSummary();
    }));
  }

  function renderFeeSummary() {
    const el = $('#mkFeeSummary');
    const totalEl = $('#mkCheckoutTotal');
    const btn = $('#mkCheckoutBtn');
    if (!el) return;
    const lines = selectedCartLines();
    const a = currentAmount();
    const qty = lines.reduce((s, l) => s + l.qty, 0);
    if (!qty) {
      el.innerHTML = '<div class="mk-fee-row mk-fee-eta"><span>请勾选要结算的商品</span></div>';
      if (totalEl) totalEl.textContent = money(0);
      if (btn) btn.disabled = true;
      return;
    }
    const tip = a.delivery.key === 'pickup'
      ? '凭订单号到店自提 · 今日可取'
      : '预计 ' + esc(etaFor(state.delivery)) + ' 送达' + (a.gap > 0 && !a.free ? ' · 再买 ' + money(a.gap) + ' 免运费' : '');
    const rows = (a.breakdown || []).filter(row => !/^(商品小计|基础配送费|满额免运费)$/.test(row.label)).map(row => {
      if (row.kind === 'total') return ''; // 合计在底部单独展示，避免重复
      const isSave = row.kind === 'save';
      const val = isSave ? (row.amount < 0 ? '− ' + money(Math.abs(row.amount)) : money(row.amount))
        : money(row.amount);
      return '<div class="mk-fee-row' + (isSave ? ' mk-fee-save' : '') + '"><span>' + esc(row.label) + '</span><span>' + val + '</span></div>';
    }).join('');
    el.innerHTML = '<div class="mk-fee-row"><span>商品小计（' + qty + ' 件）</span><span>' + money(a.subtotal) + '</span></div>' +
      '<div class="mk-fee-row"><span>配送费 · ' + esc(a.delivery.name) + '</span><span>' +
        (a.free ? '<del>' + money(a.delivery.fee) + '</del> <b class="mk-free">免运费</b>' : money(a.fee)) + '</span></div>' +
      rows +
      (a.saved > 0 ? '<div class="mk-fee-row mk-fee-save"><span>共节省</span><span>− ' + money(a.saved) + '</span></div>' : '') +
      (a.remote ? '<div class="mk-fee-row mk-fee-eta"><span>⚠ 偏远地区配送需加收 ' + money(L.REMOTE_SURCHARGE || 8) + '</span></div>' : '') +
      '<div class="mk-fee-row mk-fee-eta"><span>🚚 ' + tip + '</span></div>' +
      '<div class="mk-fee-row mk-fee-total"><span>应付合计</span><strong>' + money(a.total) + '</strong></div>';
    if (totalEl) totalEl.textContent = money(a.total);
    if (btn) btn.disabled = false;
  }

  /** 优惠领取中心：一键领券、我的券包状态与去使用 */
  function openCouponCenter() {
    if (!requireLogin()) return;
    const list = L.couponCenterList ? L.couponCenterList(state.myCoupons) : [];
    const owned = (state.myCoupons || []).filter(e => L.couponValid ? L.couponValid(e) : !e.used).length;
    const labels = { available: '立即领取', claimed: '已领取 · 去使用', used: '已使用', expired: '已过期' };
    openOverlay(
      '<div class="mk-panel mk-coupon-panel">' +
        '<div class="mk-panel-head"><h3>🎟️ 优惠领取中心</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-coupon-body">' +
          '<div class="mk-cc-head"><span>我的券包：<b>' + owned + '</b> 张可用</span><small>领取后下单自动可选，支付成功后核销</small></div>' +
          '<div class="mk-cc-grid">' + list.map(c =>
            '<div class="mk-cc-card state-' + esc(c.state) + '">' +
              '<div class="mk-cc-val">' + (c.type === 'shipping' ? '<b>免邮</b>' : '<small>¥</small><b>' + c.value + '</b>') +
                '<span>' + esc(c.source) + '</span></div>' +
              '<div class="mk-cc-info"><b>' + esc(c.name) + '</b><p>' + esc(c.desc) + ' · ' + esc(c.scope) + '</p>' +
                '<small>' + (c.expires_at ? '有效期至 ' + esc(L.formatDate(c.expires_at)) : '领取后 ' + c.validDays + ' 天内有效') +
                ' · 限领 ' + c.limit + ' 张' + (c.claimed ? ' · 已领 ' + c.claimed + ' 张' : '') + '</small></div>' +
              '<button type="button" class="mk-cc-btn" data-claim="' + esc(c.key) + '" data-state="' + esc(c.state) + '"' +
                (c.state === 'available' ? '' : ' disabled') + '>' + labels[c.state] + '</button>' +
            '</div>'
          ).join('') + '</div>' +
          '<p class="mk-demo-note">优惠券领取记录保存在当前账号，可用于站内结算。</p>' +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    o.querySelectorAll('[data-claim]').forEach(btn => btn.addEventListener('click', async () => {
      const key = btn.getAttribute('data-claim');
      if (btn.getAttribute('data-state') === 'claimed') {
        closeOverlay();
        switchSideTab('cart');
        const box = $('#mkCouponList');
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      try {
        const entry = await M.claimCoupon(key);
        await loadCoupons();
        renderCoupons(); renderFeeSummary();
        openCouponCenter();
        toast('已领取「' + (entry && entry.key ? L.couponOf(entry.key).name : '优惠券') + '」，下单即可使用');
      } catch (e) { toast(e && e.message || '领取失败'); }
    }));
  }

  function renderAddressBook() {
    const el = $('#mkAddrBook');
    if (!el) return;
    const list = state.addresses || [];
    if (!list.length) { el.innerHTML = ''; return; }
    const form = $('#mkCheckoutForm');
    if (form && form.receiver && form.phone && form.address && list[0] &&
        !form.receiver.value && !form.phone.value && !form.address.value) {
      fillAddressForm(list[0]);
    }
    el.innerHTML = list.map(a =>
      '<div class="mk-addr-chip' + (a.isDefault ? ' default' : '') + '" data-id="' + esc(a.id) + '">' +
        '<button type="button" class="mk-addr-pick" title="' + esc(a.address) + '">' +
          (a.isDefault ? '<i class="mk-addr-def">默认</i>' : '') +
          '<b>' + esc(a.tag || '常用') + '</b> ' + esc(a.receiver) + ' · ' + esc(String(a.phone || '').slice(-4)) + '</button>' +
        '<button type="button" class="mk-addr-edit" data-id="' + esc(a.id) + '" aria-label="编辑地址">✎</button>' +
        '<button type="button" class="mk-addr-del" data-id="' + esc(a.id) + '" aria-label="删除地址">×</button>' +
      '</div>'
    ).join('');
    el.querySelectorAll('.mk-addr-pick').forEach(btn => btn.addEventListener('click', () => {
      const a = list.find(x => String(x.id) === String(btn.closest('.mk-addr-chip').getAttribute('data-id')));
      fillAddressForm(a);
      const form2 = $('#mkCheckoutForm');
      if (form2 && form2.receiver) form2.receiver.focus();
      renderDeliveryOptions(); renderCoupons(); renderFeeSummary();
    }));
    el.querySelectorAll('.mk-addr-edit').forEach(btn => btn.addEventListener('click', () =>
      openAddressManager(btn.getAttribute('data-id'))));
    el.querySelectorAll('.mk-addr-del').forEach(btn => btn.addEventListener('click', async () => {
      try {
        state.addresses = await M.deleteAddress(btn.getAttribute('data-id'));
        renderAddressBook();
        toast('已删除常用地址');
      } catch (e) { toast('删除失败'); }
    }));
  }

  function fillAddressForm(a) {
    const form = $('#mkCheckoutForm');
    if (!a || !form) return;
    form.receiver.value = a.receiver || '';
    form.phone.value = a.phone || '';
    form.address.value = a.address || '';
    if (form.zip) form.zip.value = a.zip || '';
  }

  /** 地址管理弹窗：新增 / 编辑 / 默认地址 / 标签 */
  function openAddressManager(editId) {
    const list = state.addresses || [];
    const cur = editId ? list.find(a => String(a.id) === String(editId)) : null;
    const tags = ['家', '公司', '学校', '其他'];
    openOverlay(
      '<div class="mk-panel mk-addr-panel">' +
        '<div class="mk-panel-head"><h3>地址管理</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-addr-list">' + (list.length ? list.map(a =>
          '<div class="mk-addr-row' + (a.isDefault ? ' default' : '') + '">' +
            '<div><b>' + esc(a.tag || '家') + '</b> ' + esc(a.receiver) + ' ' + esc(a.phone) +
              (a.isDefault ? '<em class="mk-addr-flag">默认</em>' : '') +
              '<p>' + esc(a.address) + '</p></div>' +
            '<div class="mk-addr-row-acts">' +
              '<button type="button" class="mk-oa" data-addr-def="' + esc(a.id) + '">' + (a.isDefault ? '已默认' : '设为默认') + '</button>' +
              '<button type="button" class="mk-oa" data-addr-edit="' + esc(a.id) + '">编辑</button>' +
              '<button type="button" class="mk-oa" data-addr-del="' + esc(a.id) + '">删除</button>' +
            '</div></div>'
        ).join('') : '<p class="mk-no-review">还没有常用地址，可在下方添加。</p>') + '</div>' +
        '<form class="mk-form mk-addr-form" id="mkAddrForm">' +
          '<h4>' + (cur ? '编辑地址' : '新增地址') + '</h4>' +
          '<div class="mk-form-row"><label>收货人<input name="receiver" required maxlength="30" value="' + esc(cur && cur.receiver) + '" /></label>' +
          '<label>手机号<input name="phone" type="tel" required pattern="1[3-9][0-9]{9}" value="' + esc(cur && cur.phone) + '" /></label></div>' +
          '<label>详细地址<input name="address" required maxlength="120" value="' + esc(cur && cur.address) + '" placeholder="省市区 + 街道门牌" /></label>' +
          '<div class="mk-form-row"><label>标签<select name="tag">' + tags.map(t =>
            '<option value="' + t + '"' + (cur && cur.tag === t ? ' selected' : '') + '>' + t + '</option>').join('') +
            '</select></label><label>邮编（选填）<input name="zip" maxlength="10" value="' + esc(cur && cur.zip) + '" /></label></div>' +
          '<label class="mk-points-row"><input type="checkbox" name="isDefault"' + (cur && cur.isDefault || !cur && !list.length ? ' checked' : '') + ' /><span>设为默认地址</span></label>' +
          '<div class="mk-detail-actions"><button type="submit" class="btn-primary">保存地址</button><button type="button" class="btn-outline" data-close>取消</button></div>' +
        '</form>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    o.querySelectorAll('[data-addr-edit]').forEach(b => b.addEventListener('click', () => openAddressManager(b.getAttribute('data-addr-edit'))));
    o.querySelectorAll('[data-addr-def]').forEach(b => b.addEventListener('click', async () => {
      try { state.addresses = await M.setDefaultAddress(b.getAttribute('data-addr-def')); renderAddressBook(); openAddressManager(); }
      catch (e) { toast(e && e.message || '操作失败'); }
    }));
    o.querySelectorAll('[data-addr-del]').forEach(b => b.addEventListener('click', async () => {
      try { state.addresses = await M.deleteAddress(b.getAttribute('data-addr-del')); renderAddressBook(); openAddressManager(); }
      catch (e) { toast(e && e.message || '删除失败'); }
    }));
    const f = $('#mkAddrForm');
    if (f) f.addEventListener('submit', async e => {
      e.preventDefault();
      const addr = {
        receiver: f.receiver.value.trim(), phone: f.phone.value.trim(),
        address: f.address.value.trim(), zip: f.zip ? f.zip.value.trim() : '',
        tag: f.tag ? f.tag.value : '家'
      };
      try {
        state.addresses = await M.saveAddress(addr, { id: cur && cur.id, isDefault: !!(f.isDefault && f.isDefault.checked) });
        renderAddressBook();
        closeOverlay();
        toast(cur ? '地址已更新' : '地址已保存');
      } catch (err) { toast(err && err.message || '保存失败'); }
    });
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
      { key: 'refunding', name: '售后' },
      { key: 'refunded', name: '已退款' },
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
    const sh = o.shipping || {};
    const discount = Number(sh.discount || o.discount || 0) || 0;
    const d = (L.deliveryOf && L.deliveryOf(sh.delivery)) || { name: '快递' };
    return '<div class="mk-order-fee">' +
      '<span>商品 ' + money(sub) + ' · ' + esc(d.name) + (fee ? ' + 运费 ' + money(fee) : ' 免运费') +
        (discount > 0 ? ' − 优惠 ' + money(discount) : '') + '</span>' +
      '<strong>实付 ' + money(total) + '</strong></div>';
  }

  function orderActionsHTML(o, meta) {
    const no = esc(o.order_no);
    const sh = o.shipping || {};
    const btns = [];
    if (meta.action === 'pay') btns.push('<button type="button" class="mk-oa primary" data-act="pay" data-no="' + no + '">继续支付</button>');
    if (meta.action === 'receive') btns.push('<button type="button" class="mk-oa primary" data-act="receive" data-no="' + no + '">确认收货</button>');
    if (o.status === 'pending' || o.status === 'paid') btns.push('<button type="button" class="mk-oa" data-act="cancel" data-no="' + no + '">取消订单</button>');
    if (sh.tracking) btns.push('<button type="button" class="mk-oa" data-act="track" data-no="' + no + '">查看物流</button>');
    if (o.status === 'shipped' && L.canUrgeDelivery && L.canUrgeDelivery(o.status)) {
      btns.push('<button type="button" class="mk-oa" data-act="urge" data-no="' + no + '">催派</button>');
    }
    if (o.status === 'refunding') btns.push('<button type="button" class="mk-oa primary" data-act="aftersale" data-no="' + no + '">售后进度</button>');
    else if (['paid', 'shipped', 'completed'].includes(o.status)) {
      btns.push('<button type="button" class="mk-oa" data-act="aftersale" data-no="' + no + '">申请售后</button>');
    }
    btns.push('<button type="button" class="mk-oa" data-act="detail" data-no="' + no + '">订单详情</button>');
    if (o.status === 'completed' || o.status === 'cancelled' || o.status === 'refunded') {
      btns.push('<button type="button" class="mk-oa" data-act="rebuy" data-no="' + no + '">再次购买</button>');
    }
    return btns.length ? '<div class="mk-order-actions">' + btns.join('') + '</div>' : '';
  }

  function renderOrders() {
    const el = $('#mkOrdersList');
    if (!el) return;
    renderOrderFilters();
    const kw = String(state.orderKeyword || '').trim().toLowerCase();
    let list = state.orderFilter === 'all'
      ? state.orders
      : state.orders.filter(o => o.status === state.orderFilter);
    if (kw) {
      list = list.filter(o => {
        const text = [o.order_no, o.shipping && o.shipping.receiver,
          ...(Array.isArray(o.items) ? o.items.map(i => i.name) : [])].join(' ').toLowerCase();
        return text.includes(kw);
      });
    }
    if (!state.orders.length) {
      el.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">📦</div><h4>还没有订单</h4><p>挑好装备，在购物车里提交订单吧。</p></div>';
      return;
    }
    if (!list.length) {
      el.innerHTML = '<div class="mk-cart-empty"><div class="empty-icon">🔎</div><h4>没有符合条件的订单</h4><p>切换状态或清空搜索关键词查看其他订单。</p></div>';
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
      const countdown = o.status === 'pending' && sh.pay_expires_at && L.remainingSeconds
        ? '<div class="mk-order-countdown">⏱ 剩余支付时间 <b id="mkCd-' + esc(o.order_no) + '">' + esc(L.formatCountdown(L.remainingSeconds(o))) + '</b>，超时自动关闭</div>' : '';
      const perks = [
        sh.coupon ? '<span class="mk-order-tag">' + esc(sh.coupon.name) + ' −' + money(sh.coupon.discount) + '</span>' : '',
        sh.points && sh.points.used ? '<span class="mk-order-tag">积分抵扣 ' + sh.points.used + ' 分</span>' : '',
        sh.remote ? '<span class="mk-order-tag">偏远地区</span>' : ''
      ].join('');
      const as = sh.aftersale;
      return '<div class="mk-order-card">' +
        '<div class="mk-order-head"><span>' + esc(o.order_no) + '</span><span class="mk-status tone-' + esc(meta.tone) + '">' + esc(meta.label) + '</span></div>' +
        '<p class="mk-order-hint">' + esc(meta.hint) + '</p>' + countdown +
        stepsHTML(meta) +
        '<div class="mk-order-items">' + items.map(it =>
          '<div class="mk-order-line"><span>' + esc(it.name) + ' × ' + it.qty + '</span><strong>' + money(it.price * it.qty) + '</strong></div>'
        ).join('') + '</div>' +
        (perks ? '<div class="mk-order-tags">' + perks + '</div>' : '') +
        orderFeeHTML(o) +
        (sh.payment ? '<div class="mk-order-pay">💳 ' + esc(sh.payment.method_name) + ' · 流水号 ' + esc(sh.payment.pay_no) + ' <span>站内结算</span>' +
          (sh.payment.installment ? ' · ' + esc(sh.payment.installment.label) + ' 每期 ' + money(sh.payment.installment.perMonth) : '') + '</div>' : '') +
        (tracking ? '<div class="mk-order-track"><span>🚚 ' + esc(tracking.carrier) + ' · ' + esc(tracking.tracking_no) +
          (tracking.parcels && tracking.parcels.length > 1 ? '（' + tracking.parcels.length + ' 个包裹）' : '') + '</span>' +
          (latest ? '<small>' + esc(latest.title) + (L.formatDate ? ' · ' + esc(L.formatDate(latest.time)) : '') + '</small>' : '') +
          (tracking.eta ? '<small>预计 ' + esc(tracking.eta) + '</small>' : '') +
          (tracking.exception && !tracking.exception.resolved ? '<small class="mk-order-alert">⚠ ' + esc(tracking.exception.title) + '：' + esc(tracking.exception.desc) + '</small>' : '') +
          '</div>' : '') +
        (as ? '<div class="mk-order-aftersale"><b>售后单 ' + esc(as.id) + ' · ' + esc(as.type_name) + '</b>' +
          '<span>' + esc(as.reason) + ' · 可退 ' + money(as.amount) + '</span>' +
          (as.timeline && as.timeline.length ? '<small>最新：' + esc(as.timeline[as.timeline.length - 1].title) + '</small>' : '') + '</div>' : '') +
        (sh.refund ? '<div class="mk-order-refund">↩ 已退款 ' + money(sh.refund.amount) + '（' + esc(sh.refund.method) + '）</div>' : '') +
        '<div class="mk-order-foot"><span>' + esc(when) + '</span><strong>' + esc(d.name) + '</strong></div>' +
        orderActionsHTML(o, meta) +
      '</div>';
    }).join('');

    el.querySelectorAll('.mk-oa').forEach(btn => btn.addEventListener('click', () => {
      orderAction(btn.getAttribute('data-no'), btn.getAttribute('data-act'));
    }));
    if (el.isConnected === true) startOrderCountdown();
  }

  function startOrderCountdown() {
    if (state.orderTimer) { clearInterval(state.orderTimer); state.orderTimer = null; }
    if (!state.orders.some(o => o.status === 'pending' && (o.shipping || {}).pay_expires_at)) return;
    state.orderTimer = setInterval(() => {
      let expired = false;
      state.orders.forEach(o => {
        if (o.status !== 'pending' || !(o.shipping || {}).pay_expires_at || !L.remainingSeconds) return;
        const sec = L.remainingSeconds(o);
        const el = $('#mkCd-' + o.order_no);
        if (el) el.textContent = L.formatCountdown(sec);
        if (sec <= 0) expired = true;
      });
      if (expired) { toast('部分订单已超时关闭'); loadOrders(true); }
    }, 1000);
  }

  async function orderAction(orderNo, act) {
    const o = state.orders.find(x => String(x.order_no) === String(orderNo));
    if (!o) return;
    if (act === 'pay') { openCheckout(o); return; }
    if (act === 'track') { openTracking(o); return; }
    if (act === 'detail') { openOrderDetail(o.order_no); return; }
    if (act === 'aftersale') { openAftersale(o.order_no); return; }
    if (act === 'urge') {
      try {
        await M.urgeDelivery(o.order_no);
        state.ordersLoaded = false; await loadOrders(true);
        toast('已催派，承运商将优先安排配送');
      } catch (e) { toast(e && e.message || '催派失败'); }
      return;
    }
    if (act === 'review') {
      const first = (o.items || [])[0];
      if (first) { switchSideTab('cart'); toast('可在商品详情中为「' + first.name + '」发表评价'); }
      return;
    }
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
      if (state.payTimer && target !== 'pending') { clearInterval(state.payTimer); state.payTimer = null; }
      toast(target === 'shipped' ? '已模拟发货，可查看物流轨迹' : target === 'completed' ? '已确认收货，订单完成' : '订单已取消，款项已退回');
      if (target === 'shipped') openTracking(state.orders.find(x => String(x.order_no) === String(orderNo)));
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
      const lines = selectedCartLines();
      if (!lines.length) { toast('请先勾选要结算的商品'); return; }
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
      const opts = Object.assign(checkoutOptions(), {
        region: shipping.address,
        cartIds: lines.map(l => String(l.p.id))
      });
      try {
        const order = await M.createOrder(items, cartTotal(), shipping, form.remark.value.trim(), state.delivery, opts);
        await loadProducts(true);
        await refreshCart();
        state.ordersLoaded = false;
        state.couponKey = ''; state.usePoints = false;
        const pt = $('#mkPointsUse'); if (pt) pt.checked = false;
        const ins = $('#mkInsurance'); if (ins) ins.checked = false;
        await loadCoupons();
        renderCoupons(); renderFeeSummary();
        form.reset(); state.formFilled = false; fillFormOnce();
        toast('订单已生成，请在 30 分钟内完成支付');
        openCheckout(order);
      } catch (err2) {
        toast(err2 && err2.message || '下单失败，请重试');
      } finally {
        const amt = currentAmount();
        if (btn) btn.textContent = '提交订单 · ' + money(amt.total);
        if (btn) btn.disabled = !selectedCartLines().length;
      }
    });
  }

  /** 收银台：倒计时、价格明细、支付方式/分期、演示异常与失败重试 */
  function openCheckout(order, preferredMethod) {
    if (!order) return;
    const sh = order.shipping || {};
    const d = (L.deliveryOf && L.deliveryOf(sh.delivery)) || { name: '普通快递', days: '3–5 天' };
    const sub = Number(order.subtotal != null ? order.subtotal : order.total) || 0;
    const fee = Number(sh.fee || 0) || 0;
    const amount = Number(order.total) || 0;
    const payOpts = L.PAYMENT_OPTIONS || [];
    const expired = !!(L.isPaymentExpired && L.isPaymentExpired(order));
    const sec = L.remainingSeconds ? L.remainingSeconds(order) : 0;
    const countdown = expired ? '订单已超时关闭，请返回重新下单'
      : (sh.pay_expires_at ? '请在 <b id="mkPaySec">' + esc(L.formatCountdown(sec)) + '</b> 内完成支付，超时订单自动关闭' : '30 分钟内完成支付');
    const rows = (Array.isArray(sh.breakdown) && sh.breakdown.length ? sh.breakdown : [
      { label: '商品小计', amount: sub, kind: 'base' },
      { label: '配送费', amount: fee, kind: 'base' },
      { label: '应付合计', amount, kind: 'total' }
    ]).map(r => '<div class="mk-pay-line' + (r.kind === 'save' ? ' save' : '') + (r.kind === 'total' ? ' total' : '') + '">' +
      '<span>' + esc(r.label) + '</span><b>' + (r.kind === 'save' ? '− ' + money(Math.abs(r.amount)) : money(r.amount)) + '</b></div>').join('');
    const plans = L.INSTALLMENT_PLANS || [];
    const planRows = plans.map(pl => {
      const p = L.installmentPlan ? L.installmentPlan(pl.terms, amount) : null;
      return p ? '<button type="button" class="mk-plan' + (p.terms === 3 ? ' active' : '') + '" data-terms="' + p.terms + '">' +
        '<b>' + esc(p.label) + '</b><small>每期 ' + money(p.perMonth) + (p.fee ? ' · 手续费 ' + money(p.fee) : '') + '</small></button>' : '';
    }).join('');
    openOverlay(
      '<div class="mk-panel mk-pay-panel">' +
        '<div class="mk-panel-head"><h3>收银台</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-pay-body">' +
          '<div class="mk-pay-amount"><small>应付金额</small><strong>' + money(amount) + '</strong><span>订单号 ' + esc(order.order_no) + '</span></div>' +
          '<div class="mk-pay-countdown' + (expired ? ' expired' : '') + '" id="mkPayCountdown">' + countdown + '</div>' +
          '<div class="mk-pay-meta"><div><span>配送</span><b>' + esc(d.name) + ' · ' + esc(d.days) + (L.deliveryPromise ? ' · ' + esc(L.deliveryPromise(sh.delivery)) : '') + '</b></div>' +
            '<div><span>收货</span><b>' + esc(sh.receiver || '') + ' ' + esc(sh.phone || '') + ' · ' + esc(sh.address || '') + '</b></div>' +
            '<div><span>费用</span><b>商品 ' + money(sub) + ' + 运费 ' + (fee ? money(fee) : '免运费') +
              (sh.discount ? ' − 优惠 ' + money(sh.discount) : '') + '</b></div></div>' +
          '<details class="mk-pay-detail"><summary>查看完整价格明细</summary><div>' + rows + '</div></details>' +
          '<div class="mk-pay-title">选择支付方式</div>' +
          '<div class="mk-pay-methods" id="mkPayMethods">' + payOpts.map((p, i) => {
            const on = p.key === preferredMethod || (!preferredMethod && i === 0);
            return '<button type="button" class="mk-pay-method' + (on ? ' active' : '') + '" data-method="' + p.key + '" role="radio" aria-checked="' + on + '">' +
              '<span class="mk-pm-ico">' + p.icon + '</span><span><b>' + esc(p.name) + '</b><small>' + esc(p.desc) + '</small></span><span class="mk-pm-check">' + (on ? '✓' : '') + '</span>' +
            '</button>';
          }).join('') + '</div>' +
          '<div class="mk-plans" id="mkPlans" hidden><div class="mk-pay-title">选择分期期数</div>' + planRows + '</div>' +
          '<label class="mk-points-row mk-pay-fail"><input type="checkbox" id="mkPayFail" /><span>模拟支付通道异常（用于体验失败后重试）</span></label>' +
          '<p class="mk-demo-note">🔒 站内结算：不会跳转真实支付网关，也不会产生真实扣款。</p>' +
          '<button type="button" class="btn-primary btn-block mk-pay-confirm" id="mkPayConfirm"' + (expired ? ' disabled' : '') + '>' +
            (expired ? '支付已超时' : '确认支付 · ' + money(amount)) + '</button>' +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    let method = preferredMethod || (payOpts[0] ? payOpts[0].key : 'wechat');
    let terms = 3;
    const plansBox = $('#mkPlans');
    const syncPlans = () => { if (plansBox) plansBox.hidden = method !== 'card' || !plans.length; };
    syncPlans();
    const cd = $('#mkPayCountdown');
    if (cd && cd.isConnected === true && !expired && sh.pay_expires_at) {
      state.payTimer = setInterval(() => {
        const left = L.remainingSeconds ? L.remainingSeconds(order) : 0;
        const secEl = $('#mkPaySec');
        if (secEl) secEl.textContent = L.formatCountdown(left);
        if (left <= 0) {
          if (state.payTimer) { clearInterval(state.payTimer); state.payTimer = null; }
          if (cd) cd.textContent = '订单已超时关闭，请返回重新下单';
          const b = $('#mkPayConfirm');
          if (b) { b.disabled = true; b.textContent = '支付已超时'; }
        }
      }, 1000);
    }
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    o.querySelectorAll('.mk-pay-method').forEach(btn => btn.addEventListener('click', () => {
      method = btn.getAttribute('data-method');
      o.querySelectorAll('.mk-pay-method').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', String(on));
        const chk = b.querySelector('.mk-pm-check');
        if (chk) chk.textContent = on ? '✓' : '';
      });
      syncPlans();
    }));
    o.querySelectorAll('.mk-plan').forEach(btn => btn.addEventListener('click', () => {
      terms = Number(btn.getAttribute('data-terms'));
      o.querySelectorAll('.mk-plan').forEach(b => b.classList.toggle('active', b === btn));
    }));
    const confirm = $('#mkPayConfirm');
    if (confirm) confirm.addEventListener('click', async () => {
      confirm.disabled = true; confirm.textContent = '支付处理中…';
      const failEl = $('#mkPayFail');
      try {
        const result = await M.payOrder(order.order_no, method, {
          fail: !!(failEl && failEl.checked),
          installment: method === 'card' ? terms : 0
        });
        if (result.status === 'pending') { openPaymentResult(result, result.shipping.payment, true); return; }
        state.points = M.getPoints ? M.getPoints() : state.points;
        state.ordersLoaded = false;
        await loadOrders(true);
        openPaymentResult(result, result.shipping.payment, false);
      } catch (e) {
        toast(e && e.message || '支付失败，请重试');
        confirm.disabled = false; confirm.textContent = '确认支付 · ' + money(amount);
      }
    });
  }

  /** 支付结果页：失败可切换方式重试，成功展示流水、积分与后续入口 */
  function openPaymentResult(order, pay, failed) {
    const sh = (order && order.shipping) || {};
    const earned = sh.points && sh.points.earned ? sh.points.earned : 0;
    const d = (L.deliveryOf && L.deliveryOf(sh.delivery)) || { name: '快递' };
    openOverlay(
      '<div class="mk-panel mk-result-panel">' +
        '<div class="mk-panel-head"><h3>支付结果</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-result-body">' +
          '<div class="mk-result-icon ' + (failed ? 'fail' : 'ok') + '">' + (failed ? '!' : '✓') + '</div>' +
          '<h4>' + (failed ? '支付未完成' : '支付成功') + '</h4>' +
          '<p class="mk-result-msg">' + esc(failed ? (pay && pay.message || '支付通道异常，请重试') : '仓库正在备货，' + (L.deliveryPromise ? L.deliveryPromise(sh.delivery) : '请留意物流更新')) + '</p>' +
          '<div class="mk-pay-meta">' +
            '<div><span>订单号</span><b>' + esc(order.order_no) + '</b></div>' +
            '<div><span>金额</span><b>' + money(order.total) + '</b></div>' +
            (failed ? '<div><span>原因</span><b>' + esc(pay && pay.message || '通道异常') + '</b></div>' :
              '<div><span>流水号</span><b>' + esc(pay && pay.pay_no || '') + '</b></div>' +
              '<div><span>支付</span><b>' + esc(pay && pay.method_name || '在线支付') + ' · 站内结算</b></div>' +
              (pay && pay.installment ? '<div><span>分期</span><b>' + esc(pay.installment.label) + ' · 每期 ' + money(pay.installment.perMonth) + '</b></div>' : '') +
              (earned ? '<div><span>积分</span><b>本次获得 +' + earned + ' 积分</b></div>' : '') +
              '<div><span>配送</span><b>' + esc(d.name) + '</b></div>') +
          '</div>' +
          '<div class="mk-detail-actions">' +
            (failed
              ? '<button type="button" class="btn-primary" id="mkRetryPay">重新支付</button><button type="button" class="btn-outline" id="mkSwitchPay">切换支付方式</button>'
              : '<button type="button" class="btn-primary" id="mkGoTrack">查看物流</button><button type="button" class="btn-outline" id="mkGoDetail">订单详情</button>') +
          '</div>' +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
      closeOverlay(); state.ordersLoaded = false; switchSideTab('orders');
    }));
    const retry = $('#mkRetryPay');
    if (retry) retry.addEventListener('click', () => openCheckout(order));
    const sw = $('#mkSwitchPay');
    if (sw) sw.addEventListener('click', () => openCheckout(order, 'alipay'));
    const track = $('#mkGoTrack');
    if (track) track.addEventListener('click', () => openTracking(order));
    const detail = $('#mkGoDetail');
    if (detail) detail.addEventListener('click', () => openOrderDetail(order.order_no));
  }

  /** 物流详情弹窗：承运商、分包裹、进度、异常件、催派与精细化时间轴 */
  function openTracking(order) {
    if (!order) return;
    const sh = order.shipping || {};
    const t = sh.tracking || (L.buildTracking ? L.buildTracking(order, order.status) : null);
    if (!t) { toast('暂无物流信息'); return; }
    const parcels = Array.isArray(t.parcels) ? t.parcels : [];
    const events = t.events || [];
    const courier = t.courier || { hotline: L.SERVICE_HOTLINE };
    const milestones = (t.milestones || (L.trackingProgress ? L.trackingProgress(order.status).milestones : []));
    const route = t.route || (L.buildRoute ? L.buildRoute(order, order.status) : null);
    const exception = t.exception && !t.exception.resolved ? t.exception : null;
    const renderEvents = list => list.map((ev, i) =>
      '<div class="mk-tl-item' + (i === 0 ? ' latest' : '') + '"><span class="mk-tl-dot"></span>' +
        '<div><b>' + esc(ev.title) + (ev.tag ? '<em class="mk-tl-tag">' + esc(ev.tag) + '</em>' : '') + '</b><p>' + esc(ev.desc || '') + '</p>' +
        (ev.location ? '<small>📍 ' + esc(ev.location) + '</small> · ' : '') +
        '<small>' + esc(L.formatDate ? L.formatDate(ev.time) : ev.time) + '</small></div></div>'
    ).join('');
    openOverlay(
      '<div class="mk-panel mk-track-panel">' +
        '<div class="mk-panel-head"><h3>物流详情</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-track-body">' +
          '<div class="mk-track-no"><div><small>承运商</small><b>' + esc(t.carrier) + '</b></div>' +
            '<div><small>运单号</small><b id="mkWaybill">' + esc(t.tracking_no) + '</b></div>' +
            '<button type="button" class="btn-outline mk-copy-no" id="mkCopyNo">复制</button></div>' +
          (t.eta ? '<div class="mk-track-eta">预计送达：<b>' + esc(t.eta) + '</b> · 订单号 ' + esc(order.order_no) +
            (t.signed_by ? ' · 签收人：' + esc(t.signed_by) : '') + '</div>' : '') +
          (milestones.length ? '<div class="mk-milestones">' + milestones.map(m =>
            '<div class="mk-ms ' + esc(m.state) + '"><span></span><small>' + esc(m.label) + '</small></div>').join('') + '</div>' : '') +
          (route ? '<div class="mk-route-map" id="mkRouteMap">' +
            '<div class="mk-route-map-head"><div><b>🗺 物流地图轨迹</b><small id="mkMapMode">路线加载中…</small></div>' +
            '<span class="mk-route-distance">' + esc(route.origin) + ' → ' + esc(route.destination) +
            ' · 全程约 ' + route.totalKm + ' km · 剩余 ' + route.remainingKm + ' km</span></div>' +
            '<div class="mk-map-canvas" id="mkMapCanvas"></div>' +
            '<div class="mk-route-nodes">' + route.nodes.map(n =>
              '<div class="mk-rn ' + esc(n.state) + '"><span class="mk-rn-dot"></span><div><b>' + esc(n.label) + '</b><small>' + esc(n.desc) + '</small></div></div>'
            ).join('') + '</div></div>' : '') +
          (exception ? '<div class="mk-track-alert"><b>⚠ ' + esc(exception.title) + '</b><p>' + esc(exception.desc) + '</p>' +
            '<button type="button" class="mk-oa primary" id="mkResolveExc">联系客服处理</button></div>' : '') +
          (parcels.length > 1 ? '<div class="mk-parcel-tabs" id="mkParcelTabs">' + parcels.map((p, i) =>
            '<button type="button" class="mk-parcel-tab' + (i === 0 ? ' active' : '') + '" data-parcel="' + i + '">包裹 ' + (i + 1) + ' · ' + p.itemCount + ' 件</button>'
          ).join('') + '</div>' : '') +
          (parcels.length ? '<div class="mk-parcel-info" id="mkParcelInfo">' + esc(parcels[0].parcel_no) + ' · ' + esc(parcels[0].carrier) +
            ' · ' + esc(parcels[0].tracking_no) + ' · ' + (parcels[0].weight || 0) + 'kg</div>' : '') +
          '<div class="mk-timeline" id="mkTimeline">' + renderEvents(events) + '</div>' +
          '<div class="mk-track-tools">' +
            (L.canUrgeDelivery && L.canUrgeDelivery(order.status)
              ? '<button type="button" class="mk-oa" id="mkUrgeBtn">⏰ 催派' + (t.urge ? '（已催 ' + t.urge.count + ' 次）' : '') + '</button>' : '') +
            (courier.hotline ? '<span class="mk-hotline">客服热线 ' + esc(courier.hotline) +
              (courier.name ? ' · 派送员 ' + esc(courier.name) + ' ' + esc(courier.phone || '') : '') + '</span>' : '') +
          '</div>' +
          '<div class="mk-track-addr"><b>收货地址</b><p>' + esc(sh.receiver || '') + ' ' + esc(sh.phone || '') + ' · ' + esc(sh.address || '') + '</p></div>' +
          (sh.payment ? '<div class="mk-track-addr"><b>支付信息</b><p>' + esc(sh.payment.method_name || '在线支付') + ' · ' + esc(sh.payment.pay_no || '') + '（站内结算）</p></div>' : '') +
        '</div>' +
      '</div>'
    );
    const o = overlay();
    if (!o) return;
    let activeParcel = 0;
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    const copy = $('#mkCopyNo');
    if (copy) copy.addEventListener('click', () => {
      const p = parcels[activeParcel];
      const no = (p && p.tracking_no) || t.tracking_no || '';
      copyText(no).then(ok => toast(ok ? '运单号已复制：' + no : '复制失败，请手动选择运单号'));
    });
    o.querySelectorAll('.mk-parcel-tab').forEach(btn => btn.addEventListener('click', () => {
      activeParcel = Number(btn.getAttribute('data-parcel'));
      const p = parcels[activeParcel];
      o.querySelectorAll('.mk-parcel-tab').forEach(b => b.classList.toggle('active', b === btn));
      const info = $('#mkParcelInfo');
      if (info && p) info.textContent = p.parcel_no + ' · ' + p.carrier + ' · ' + p.tracking_no + ' · ' + (p.weight || 0) + 'kg';
      const wb = $('#mkWaybill');
      if (wb && p) wb.textContent = p.tracking_no;
      const tl = $('#mkTimeline');
      if (tl && p) tl.innerHTML = renderEvents([{
        title: '包裹 ' + (activeParcel + 1) + ' 已出库', desc: p.carrier + ' 已揽收 ' + p.itemCount + ' 件商品',
        time: (events[0] && events[0].time) || new Date().toISOString(), tag: '揽收', location: '杭州自营仓'
      }].concat(events.slice(0, 2)));
    }));
    const urge = $('#mkUrgeBtn');
    if (urge) urge.addEventListener('click', async () => {
      try {
        const fresh = await M.urgeDelivery(order.order_no);
        toast('已催派，承运商将优先安排配送');
        openTracking(fresh);
      } catch (e) { toast(e && e.message || '催派失败'); }
    });
    const resolve = $('#mkResolveExc');
    if (resolve) resolve.addEventListener('click', async () => {
      try {
        const fresh = await M.resolveException(order.order_no);
        openTracking(fresh);
        toast('异常已处理，恢复正常派送');
      } catch (e) { toast(e && e.message || '处理失败'); }
    });
    renderLogisticsMap(route, parcels[activeParcel]);
  }

  /** 内联 SVG 起终点图标（不引用官方 demo 图片，符合地图合规要求） */
  function mapMarkerUrl(color, text) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">' +
      '<circle cx="14" cy="14" r="12" fill="' + color + '" stroke="#fff" stroke-width="2.5"/>' +
      '<text x="14" y="18" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="sans-serif">' + text + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /** 物流地图轨迹：代理模式或自填 Key 时绘制腾讯地图底图，否则降级为站点连线示意图 */
  function renderLogisticsMap(route, parcel) {
    const box = $('#mkMapCanvas');
    const mode = $('#mkMapMode');
    if (!box || !route || !Array.isArray(route.path) || route.path.length < 2) return;
    const setMode = text => { if (mode && mode.isConnected) mode.textContent = text; };
    const tracker = global.BalanceMapTracker;
    const cfg = tracker && tracker.config ? tracker.config() : { ready: false };
    const parcelTag = parcel ? ' · ' + parcel.parcel_no : '';

    if (cfg.ready && tracker.loadSDK) {
      if (global.TMap) mountTMap();
      else {
        setMode('正在连接腾讯地图…');
        tracker.loadSDK().then(ok => {
          if (!box.isConnected) return;
          if (ok && global.TMap) mountTMap();
          else renderRouteSvg(route, parcelTag, setMode);
        });
      }
    } else renderRouteSvg(route, parcelTag, setMode);

    function mountTMap() {
      try {
        const TMap = global.TMap;
        const mid = route.path[Math.floor(route.path.length / 2)];
        const map = new TMap.Map(box, { zoom: 11, center: new TMap.LatLng(mid[1], mid[0]) });
        state.mapInstance = map;
        const toLatLng = p => new TMap.LatLng(p[1], p[0]);
        const done = route.path.slice(0, route.activeIndex + 1).map(toLatLng);
        const rest = route.path.slice(route.activeIndex).map(toLatLng);
        const geometries = [];
        if (done.length >= 2) geometries.push({ id: 'done', styleId: 'done', paths: done });
        if (rest.length >= 2) geometries.push({ id: 'rest', styleId: 'rest', paths: rest });
        new TMap.MultiPolyline({
          map: map,
          styles: {
            done: new TMap.PolylineStyle({ color: '#2e9e66', width: 5, borderWidth: 0, lineCap: 'round', showArrow: false }),
            rest: new TMap.PolylineStyle({ color: '#94a39c', width: 4, borderWidth: 0, lineCap: 'round', dashArray: [10, 8], showArrow: false })
          },
          geometries: geometries
        });
        const styles = {};
        const nodeGeos = route.nodes.map((n, i) => {
          const color = n.state === 'done' ? '#2e9e66' : n.state === 'current' ? '#e07a3f' : '#94a39c';
          const glyph = i === 0 ? '仓' : i === route.nodes.length - 1 ? '收' : (n.state === 'current' ? '●' : '·');
          const sid = 'node-' + i;
          styles[sid] = new TMap.MarkerStyle({ width: 28, height: 28, anchor: { x: 14, y: 14 }, src: mapMarkerUrl(color, glyph) });
          return { id: sid, styleId: sid, position: toLatLng(n.coord) };
        });
        new TMap.MultiMarker({ map: map, styles: styles, geometries: nodeGeos });
        const all = route.path.map(toLatLng);
        const lats = all.map(p => p.lat), lngs = all.map(p => p.lng);
        map.fitBounds(
          new TMap.LatLngBounds(
            new TMap.LatLng(Math.min.apply(null, lats), Math.min.apply(null, lngs)),
            new TMap.LatLng(Math.max.apply(null, lats), Math.max.apply(null, lngs))
          ),
          { padding: 40 }
        );
        setMode('腾讯地图 · GCJ-02 站点路线示意' + parcelTag);
      } catch (e) {
        state.mapInstance = null;
        renderRouteSvg(route, parcelTag, setMode);
      }
    }
  }

  /** 未配置地图 Key 时的轻量路线示意图：仅站点连线，不含地图底图与行政边界 */
  function renderRouteSvg(route, parcelTag, setMode) {
    const box = $('#mkMapCanvas');
    if (!box) return;
    const pts = route.path;
    const lngs = pts.map(p => p[0]), lats = pts.map(p => p[1]);
    const minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
    const minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
    const w = 680, h = 190, pad = 52;
    const spanLng = Math.max(0.08, maxLng - minLng), spanLat = Math.max(0.06, maxLat - minLat);
    const xy = p => [pad + ((p[0] - minLng) / spanLng) * (w - pad * 2), h - pad - ((p[1] - minLat) / spanLat) * (h - pad * 2)];
    const ps = pts.map(xy);
    const toLine = arr => arr.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const done = ps.slice(0, route.activeIndex + 1);
    const rest = ps.slice(route.activeIndex);
    const dots = route.nodes.map((n, i) => {
      const p = ps[i];
      const color = n.state === 'done' ? '#2e9e66' : n.state === 'current' ? '#e07a3f' : '#94a39c';
      const dy = i % 2 === 0 ? -18 : 28;
      const anchor = p[0] > w - 150 ? 'end' : 'start';
      const dx = anchor === 'end' ? -12 : 12;
      return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (n.state === 'current' ? 8 : 6) +
        '" fill="' + color + '" stroke="#fff" stroke-width="2.5"/>' +
        '<text x="' + (p[0] + dx).toFixed(1) + '" y="' + (p[1] + dy).toFixed(1) + '" text-anchor="' + anchor +
        '" font-size="12" font-weight="' + (n.state === 'current' ? 700 : 500) + '" fill="var(--ink)">' + esc(n.label) + '</text>';
    }).join('');
    const grid = [0.25, 0.5, 0.75].map(f =>
      '<line x1="' + (w * f).toFixed(0) + '" y1="0" x2="' + (w * f).toFixed(0) + '" y2="' + h + '" stroke="var(--line)" stroke-opacity="0.35" stroke-dasharray="3 6"/>'
    ).join('');
    box.innerHTML = '<svg class="mk-route-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="物流站点路线示意图">' +
      '<rect width="' + w + '" height="' + h + '" fill="var(--bg-alt)" rx="12"/>' + grid +
      (done.length >= 2 ? '<path d="' + toLine(done) + '" fill="none" stroke="#2e9e66" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' : '') +
      (rest.length >= 2 ? '<path d="' + toLine(rest) + '" fill="none" stroke="#94a39c" stroke-width="3" stroke-dasharray="6 6" stroke-linecap="round" stroke-linejoin="round"/>' : '') +
      dots + '</svg>';
    setMode('站点路线示意图 · 配置腾讯地图 Key 后显示真实底图' + parcelTag);
  }

  /** 订单详情弹窗：完整状态、价格明细、支付/配送/售后/退款进度 */
  function openOrderDetail(orderNo) {
    let o = state.orders.find(x => String(x.order_no) === String(orderNo));
    if (!o) return toast('订单不存在，请刷新后再试');
    const sh = o.shipping || {};
    const meta = L.statusMeta ? L.statusMeta(o.status) : { label: o.status, tone: 'muted', hint: '', step: 0 };
    const rows = (Array.isArray(sh.breakdown) && sh.breakdown.length ? sh.breakdown : [
      { label: '商品小计', amount: o.subtotal || o.total, kind: 'base' },
      { label: '配送费', amount: sh.fee || o.fee || 0, kind: 'base' },
      { label: '应付合计', amount: o.total, kind: 'total' }
    ]).map(r => '<div class="mk-pay-line' + (r.kind === 'save' ? ' save' : '') + (r.kind === 'total' ? ' total' : '') + '">' +
      '<span>' + esc(r.label) + '</span><b>' + (r.kind === 'save' ? '− ' + money(Math.abs(r.amount)) : money(r.amount)) + '</b></div>').join('');
    const as = sh.aftersale;
    const rf = sh.refund;
    openOverlay(
      '<div class="mk-panel mk-order-detail-panel">' +
        '<div class="mk-panel-head"><h3>订单详情</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<div class="mk-order-detail-body">' +
          '<div class="mk-detail-status"><span class="mk-status tone-' + esc(meta.tone) + '">' + esc(meta.label) + '</span>' +
            '<small>' + esc(meta.hint || '') + '</small></div>' + stepsHTML(meta) +
          '<div class="mk-detail-sec"><h4>商品清单</h4>' + (o.items || []).map(it =>
            '<div class="mk-order-line"><span>' + esc(it.name) + ' × ' + it.qty + '</span><strong>' + money(it.price * it.qty) + '</strong></div>').join('') +
            '<div class="mk-pay-detail"><div>' + rows + '</div></div></div>' +
          '<div class="mk-detail-sec"><h4>收货与配送</h4>' +
            '<p>' + esc(sh.receiver || '') + ' ' + esc(sh.phone || '') + ' · ' + esc(sh.address || '') + '</p>' +
            '<p>' + esc((L.deliveryOf && L.deliveryOf(sh.delivery) || {}).name || '快递') +
              (sh.tracking ? ' · ' + esc(sh.tracking.carrier) + ' ' + esc(sh.tracking.tracking_no) : '') +
              (sh.remote ? ' · 偏远地区附加费' : '') + '</p>' +
            (o.remark ? '<p>备注：' + esc(o.remark) + '</p>' : '') + '</div>' +
          (sh.coupon || (sh.points && sh.points.used) ? '<div class="mk-detail-sec"><h4>优惠明细</h4>' +
            (sh.coupon ? '<p>优惠券：' + esc(sh.coupon.name) + ' −' + money(sh.coupon.discount) + '</p>' : '') +
            (sh.points && sh.points.used ? '<p>积分抵扣：' + sh.points.used + ' 分 −' + money(sh.points.discount) + '</p>' : '') +
            '</div>' : '') +
          (sh.payment ? '<div class="mk-detail-sec"><h4>支付信息</h4><p>' + esc(sh.payment.method_name) + ' · ' + esc(sh.payment.pay_no) +
            ' · ' + money(sh.payment.amount) + '（站内结算）</p>' +
            (sh.payment.installment ? '<p>' + esc(sh.payment.installment.label) + ' · 每期 ' + money(sh.payment.installment.perMonth) + '</p>' : '') +
            '<p>下单时间：' + esc(o.created_at ? new Date(o.created_at).toLocaleString('zh-CN') : '') + '</p></div>' : '') +
          (as ? '<div class="mk-detail-sec"><h4>售后进度 · ' + esc(as.type_name) + '</h4><p>' + esc(as.reason) + ' · 申请金额 ' + money(as.amount) + '</p>' +
            '<div class="mk-timeline">' + (as.timeline || []).map(ev =>
              '<div class="mk-tl-item"><span class="mk-tl-dot"></span><div><b>' + esc(ev.title) + '</b>' +
              '<small>' + esc(L.formatDate ? L.formatDate(ev.time) : ev.time) + '</small></div></div>').join('') + '</div></div>' : '') +
          (rf ? '<div class="mk-detail-sec"><h4>退款记录</h4><p>' + money(rf.amount) + ' · ' + esc(rf.method) + '）' +
            (rf.reason ? ' · ' + esc(rf.reason) : '') + '</p></div>' : '') +
          '<div class="mk-order-actions">' + orderActionsHTML(o, meta).replace(/class="mk-order-actions"/, '') + '</div>' +
        '</div>' +
      '</div>'
    );
    const overlayEl = overlay();
    if (!overlayEl) return;
    overlayEl.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    overlayEl.querySelectorAll('.mk-oa').forEach(btn => btn.addEventListener('click', () =>
      orderAction(btn.getAttribute('data-no'), btn.getAttribute('data-act'))));
  }

  /** 售后弹窗：申请（仅退款 / 退货退款 / 换货）与售后进度处理 */
  function openAftersale(orderNo) {
    const o = state.orders.find(x => String(x.order_no) === String(orderNo));
    if (!o) return toast('订单不存在');
    const sh = o.shipping || {};
    const as = sh.aftersale;
    if (as) {
      openOverlay(
        '<div class="mk-panel mk-aftersale-panel">' +
          '<div class="mk-panel-head"><h3>售后进度</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
          '<div class="mk-aftersale-body">' +
            '<div class="mk-track-no"><div><small>售后单号</small><b>' + esc(as.id) + '</b></div>' +
              '<div><small>类型 / 金额</small><b>' + esc(as.type_name) + ' · ' + money(as.amount) + '</b></div></div>' +
            '<div class="mk-pay-meta"><div><span>原因</span><b>' + esc(as.reason) + '</b></div>' +
              (as.desc ? '<div><span>说明</span><b>' + esc(as.desc) + '</b></div>' : '') + '</div>' +
            '<div class="mk-timeline">' + (as.timeline || []).map((ev, i) =>
              '<div class="mk-tl-item' + (i === 0 ? ' latest' : '') + '"><span class="mk-tl-dot"></span>' +
              '<div><b>' + esc(ev.title) + '</b><p>' + esc(ev.desc || '') + '</p>' +
              '<small>' + esc(L.formatDate ? L.formatDate(ev.time) : ev.time) + '</small></div></div>').join('') + '</div>' +
            (as.status === 'processing' ? '<div class="mk-order-actions">' +
              '<button type="button" class="mk-oa primary" id="mkAsApprove">同意售后</button>' +
              '<button type="button" class="mk-oa" id="mkAsReject">驳回申请</button>' +
              '<button type="button" class="mk-oa" id="mkAsCancel">撤回申请</button></div>' : '') +
          '</div>' +
        '</div>'
      );
      const ov = overlay();
      if (ov) ov.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
      const bindAct = (id, action) => {
        const btn = $(id);
        if (btn) btn.addEventListener('click', async () => {
          try {
            await M.resolveAftersale(o.order_no, action);
            state.ordersLoaded = false; await loadOrders(true);
            closeOverlay();
            toast(action === 'approve' ? '售后已同意，退款已原路退回' : action === 'reject' ? '售后申请已驳回' : '售后申请已撤回');
          } catch (e) { toast(e && e.message || '操作失败'); }
        });
      };
      bindAct('#mkAsApprove', 'approve');
      bindAct('#mkAsReject', 'reject');
      bindAct('#mkAsCancel', 'cancel');
      return;
    }
    const err = L.canApplyAftersale ? L.canApplyAftersale(o) : '';
    if (err) { toast(err); return; }
    const types = L.AFTERSALE_TYPES || [];
    const reasons = L.AFTERSALE_REASONS || [];
    const items = Array.isArray(o.items) ? o.items : [];
    openOverlay(
      '<div class="mk-panel mk-aftersale-panel">' +
        '<div class="mk-panel-head"><h3>申请售后</h3><button type="button" class="mk-close" data-close>✕</button></div>' +
        '<form class="mk-form mk-aftersale-body" id="mkAftersaleForm">' +
          '<div class="mk-pay-meta"><div><span>订单号</span><b>' + esc(o.order_no) + '</b></div>' +
            '<div><span>实付</span><b>' + money(o.total) + '（站内结算）</b></div></div>' +
          '<div class="mk-pay-title">售后类型</div>' +
          '<div class="mk-as-types">' + types.map((t, i) =>
            '<button type="button" class="mk-as-type' + (i === 0 ? ' active' : '') + '" data-as-type="' + t.key + '">' +
            '<b>' + esc(t.name) + '</b><small>' + esc(t.desc) + '</small></button>').join('') + '</div>' +
          '<div class="mk-pay-title">选择商品</div>' +
          '<div class="mk-as-items">' + items.map(it =>
            '<label class="mk-as-item"><input type="checkbox" name="item" value="' + esc(it.id) + '" checked /><span>' +
            esc(it.name) + ' × ' + it.qty + ' · ' + money(it.price * it.qty) + '</span></label>').join('') + '</div>' +
          '<div class="mk-form-row"><label>售后原因<select name="reason">' + reasons.map(r =>
            '<option value="' + esc(r) + '">' + esc(r) + '</option>').join('') + '</select></label>' +
            '<label>可退金额<b class="mk-as-amount" id="mkRefundPreview">' + money(o.total) + '</b></label></div>' +
          '<label>补充说明（选填）<input name="desc" maxlength="200" placeholder="如：鞋码偏小，商品未拆封" /></label>' +
          '<p class="mk-demo-note">签收后 7 天内可申请；未发货仅退款可退运费，已发货退商品金额。退款为模拟原路退回。</p>' +
          '<button type="submit" class="btn-primary btn-block">提交售后申请</button>' +
        '</form>' +
      '</div>'
    );
    const ov = overlay();
    if (!ov) return;
    let asType = types[0] ? types[0].key : 'refund_only';
    const form = $('#mkAftersaleForm');
    const preview = $('#mkRefundPreview');
    const calcPreview = () => {
      if (!form || !preview || !L.calcRefundAmount) return;
      const checked = Array.from(form.querySelectorAll ? form.querySelectorAll('input[name="item"]:checked') : [])
        .map(el => el.value);
      preview.textContent = money(L.calcRefundAmount(o, { type: asType, itemIds: checked }));
    };
    ov.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeOverlay));
    ov.querySelectorAll('.mk-as-type').forEach(btn => btn.addEventListener('click', () => {
      asType = btn.getAttribute('data-as-type');
      ov.querySelectorAll('.mk-as-type').forEach(b => b.classList.toggle('active', b === btn));
      calcPreview();
    }));
    if (form) form.addEventListener('submit', async e => {
      e.preventDefault();
      const checked = Array.from(form.querySelectorAll ? form.querySelectorAll('input[name="item"]:checked') : [])
        .map(el => el.value);
      try {
        await M.applyAftersale(o.order_no, {
          type: asType, itemIds: checked,
          reason: form.reason ? form.reason.value : reasons[0],
          desc: form.desc ? form.desc.value.trim() : ''
        });
        state.ordersLoaded = false; await loadOrders(true);
        toast('售后申请已提交，等待处理');
        openAftersale(o.order_no);
      } catch (err2) { toast(err2 && err2.message || '提交失败'); }
    });
    calcPreview();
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
    const cartAll = $('#mkCartAll');
    if (cartAll) cartAll.addEventListener('change', () => setCartAll(!!cartAll.checked));
    const removeSel = $('#mkCartRemoveSelected');
    if (removeSel) removeSel.addEventListener('click', removeSelectedCart);
    const couponCenter = $('#mkCouponCenterBtn');
    if (couponCenter) couponCenter.addEventListener('click', openCouponCenter);
    const orderSearch = $('#mkOrderSearch');
    if (orderSearch) orderSearch.addEventListener('input', () => { state.orderKeyword = orderSearch.value.trim(); renderOrders(); });
    const addrManage = $('#mkAddrManage');
    if (addrManage) addrManage.addEventListener('click', () => openAddressManager());
    const pointsUse = $('#mkPointsUse');
    if (pointsUse) pointsUse.addEventListener('change', () => { state.usePoints = !!pointsUse.checked; renderFeeSummary(); });
    const insurance = $('#mkInsurance');
    if (insurance) insurance.addEventListener('change', () => { renderDeliveryOptions(); renderCoupons(); renderFeeSummary(); });
    const addrField = $('#mkCheckoutForm') && $('#mkCheckoutForm').elements && $('#mkCheckoutForm').elements.address;
    if (addrField && addrField.addEventListener) addrField.addEventListener('input', () => {
      renderDeliveryOptions(); renderCoupons(); renderFeeSummary();
    });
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
    await loadCoupons();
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
    reloadOrders: () => loadOrders(true),
    openCheckout, openTracking, openOrderDetail, openAftersale, openAddressManager,
    openCouponCenter, renderLogisticsMap, renderRouteSvg, setCartAll, removeSelectedCart, loadCoupons
  };
})(window);
