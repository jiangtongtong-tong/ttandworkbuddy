/**
 * balance · 运动集市支付 / 配送 / 物流纯逻辑模块
 * 零依赖：运费、配送时效、地址校验、支付方式、订单状态机与物流轨迹生成。
 * 说明：本应用为静态演示环境，支付为模拟支付，不产生真实扣款。
 */
(function (global) {
  'use strict';

  const DELIVERY_OPTIONS = [
    { key: 'sf', name: '顺丰速运', icon: '⚡', fee: 12, freeAt: 199, days: '1–2 天', maxDays: 2, desc: '最快送达，支持送货上门', carrier: '顺丰速运' },
    { key: 'jd', name: '京东物流', icon: '🚚', fee: 10, freeAt: 199, days: '2–3 天', maxDays: 3, desc: '仓配一体，时效稳定', carrier: '京东物流' },
    { key: 'express', name: '普通快递', icon: '📦', fee: 6, freeAt: 99, days: '3–5 天', maxDays: 5, desc: '经济实惠，全国可达', carrier: '中通快递' },
    { key: 'pickup', name: '门店自提', icon: '🏬', fee: 0, freeAt: 0, days: '当日可取', maxDays: 0, desc: '到店凭订单号自提', carrier: 'balance 运动体验店' }
  ];

  const PAYMENT_OPTIONS = [
    { key: 'wechat', name: '微信支付', icon: '💚', desc: '推荐使用' },
    { key: 'alipay', name: '支付宝', icon: '💙', desc: '快捷安全' },
    { key: 'card', name: '银行卡', icon: '💳', desc: '储蓄卡 / 信用卡' }
  ];

  const ORDER_STATUS = ['pending', 'paid', 'shipped', 'completed', 'cancelled'];
  const STEPS = ['下单', '付款', '发货', '签收'];

  const STATUS_META = {
    pending: { label: '待付款', tone: 'warn', step: 1, hint: '请在 30 分钟内完成支付', action: 'pay' },
    paid: { label: '待发货', tone: 'info', step: 2, hint: '仓库正在备货，预计 24 小时内发出', action: 'ship' },
    shipped: { label: '已发货', tone: 'active', step: 3, hint: '包裹已发出，可随时查看实时物流轨迹', action: 'receive' },
    completed: { label: '已完成', tone: 'done', step: 4, hint: '已签收，感谢购买', action: '' },
    cancelled: { label: '已取消', tone: 'muted', step: 0, hint: '订单已取消，款项已原路退回', action: '' }
  };

  const TRANSITIONS = {
    pending: ['paid', 'cancelled'],
    paid: ['shipped', 'cancelled', 'refunding'],
    shipped: ['completed', 'refunding'],
    completed: ['refunding'],
    refunding: ['refunded', 'completed'],
    refunded: [],
    cancelled: []
  };

  STATUS_META.refunding = { label: '售后中', tone: 'warn', step: 4, hint: '售后申请已受理，正在处理中', action: 'aftersale' };
  STATUS_META.refunded = { label: '已退款', tone: 'muted', step: 0, hint: '退款已完成，款项原路退回', action: '' };
  ORDER_STATUS.push('refunding', 'refunded');

  /** 优惠券目录：现金券按商品小计门槛，免邮券抵扣基础运费 */
  const COUPONS = [
    { key: 'NEW15', name: '新人专享券', type: 'cash', threshold: 99, value: 15, desc: '满 ¥99 减 ¥15', scope: '全场通用' },
    { key: 'SPORT30', name: '运动装备券', type: 'cash', threshold: 199, value: 30, desc: '满 ¥199 减 ¥30', scope: '全场通用' },
    { key: 'VIP50', name: '会员大额券', type: 'cash', threshold: 399, value: 50, desc: '满 ¥399 减 ¥50', scope: '全场通用' },
    { key: 'FREESHIP', name: '免运费券', type: 'shipping', threshold: 0, value: 0, desc: '抵扣基础运费', scope: '快递配送' }
  ];

  /** 优惠领取中心券池：含基础券与活动券；validDays 为领取后有效天数，categories 为限用类目 */
  const COUPON_CENTER = COUPONS.map(c => Object.assign({ validDays: 14, limit: 1, source: '日常福利' }, c)).concat([
    { key: 'RUN20', name: '跑步装备券', type: 'cash', threshold: 149, value: 20, desc: '满 ¥149 减 ¥20', scope: '运动鞋服 / 器材', categories: ['apparel', 'equipment'], validDays: 7, limit: 2, source: '运动打卡礼' },
    { key: 'NUTRI25', name: '营养补给券', type: 'cash', threshold: 129, value: 25, desc: '满 ¥129 减 ¥25', scope: '营养补剂', categories: ['nutrition'], validDays: 7, limit: 1, source: '健康饮食礼' },
    { key: 'WEEKEND10', name: '周末尝鲜券', type: 'cash', threshold: 59, value: 10, desc: '满 ¥59 减 ¥10', scope: '全场通用', validDays: 3, limit: 1, source: '限时活动' }
  ]);

  /** 积分规则：实付 1 元得 1 积分，100 积分抵 ¥1，最多抵订单应付的 20% */
  const POINTS_PER_YUAN = 1;
  const POINTS_RATE = 100;
  const MAX_POINTS_RATIO = 0.2;
  const PAYMENT_TIMEOUT_MS = 30 * 60 * 1000;

  /** 配送增值服务与分期方案（不改变 4 档基础配送与 3 种支付方式目录） */
  const DELIVERY_ADDONS = [
    { key: 'insurance', name: '运费险 / 保价', fee: 2, desc: '丢损优先理赔，退换运费可抵扣' }
  ];
  const INSTALLMENT_PLANS = [
    { terms: 3, rate: 0, label: '3 期免息' },
    { terms: 6, rate: 0.015, label: '6 期' },
    { terms: 12, rate: 0.03, label: '12 期' }
  ];
  const REMOTE_REGIONS = ['新疆', '西藏', '青海', '宁夏', '内蒙古', '海南'];
  const REMOTE_SURCHARGE = 8;

  /** 售后：类型 / 原因 / 签收后 7 天无理由 */
  const AFTERSALE_TYPES = [
    { key: 'refund_only', name: '仅退款', desc: '未发货可全额退；已发货仅退商品金额' },
    { key: 'return_refund', name: '退货退款', desc: '寄回商品后退还商品金额' },
    { key: 'exchange', name: '换货', desc: '寄回商品并重新发出同款' }
  ];
  const AFTERSALE_REASONS = [
    '7 天无理由', '商品与描述不符', '质量 / 破损问题', '尺码不合适', '发错货 / 漏发', '物流长时间未更新'
  ];
  const AFTERSALE_WINDOW_DAYS = 7;

  /** 物流异常目录与催派配置 */
  const TRACKING_EXCEPTIONS = {
    phone_unreachable: { title: '派送异常', desc: '收件人电话暂未接通，快递员将安排二次派送' },
    weather_delay: { title: '中转延误', desc: '受天气影响，干线运输略有延迟，已加急处理' },
    address_issue: { title: '地址待确认', desc: '收货地址信息需核对，请联系客服确认后继续派送' }
  };
  const URGE_COOLDOWN_MS = 60 * 60 * 1000;
  const SERVICE_HOTLINE = '400-800-9527';

  function r2(n) {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }

  function deliveryOf(key) {
    return DELIVERY_OPTIONS.find(d => d.key === key) || DELIVERY_OPTIONS[2];
  }

  function paymentOf(key) {
    return PAYMENT_OPTIONS.find(p => p.key === key) || PAYMENT_OPTIONS[0];
  }

  function statusMeta(status) {
    return STATUS_META[status] || { label: String(status || '未知'), tone: 'muted', step: 0, hint: '', action: '' };
  }

  function canTransition(from, to) {
    return (TRANSITIONS[from] || []).includes(to);
  }

  /** 从收货地址粗分省/直辖市，用于偏远地区附加费 */
  function addressRegion(addr) {
    const s = String((addr && typeof addr === 'object' ? addr.address : addr) || '');
    const hit = REMOTE_REGIONS.find(r => s.includes(r));
    return hit || '';
  }

  function addonFee(keys) {
    const list = Array.isArray(keys) ? keys : (keys ? [keys] : []);
    return r2(list.reduce((sum, k) => {
      const a = DELIVERY_ADDONS.find(x => x.key === k);
      return sum + (a ? a.fee : 0);
    }, 0));
  }

  /** 运费：满门槛免运费；门店自提始终免费；可选偏远附加费与增值服务 */
  function calcShipping(subtotal, deliveryKey, options) {
    const d = deliveryOf(deliveryKey);
    const opts = options || {};
    const amount = Math.max(0, r2(subtotal));
    const free = d.freeAt > 0 && amount >= d.freeAt;
    const remote = d.key !== 'pickup' && !!addressRegion(opts.region || '');
    const surcharge = remote ? REMOTE_SURCHARGE : 0;
    const extra = addonFee(opts.addons);
    const baseFee = free ? 0 : d.fee;
    return {
      delivery: d,
      fee: r2(baseFee + surcharge + extra),
      baseFee,
      free,
      freeAt: d.freeAt,
      gap: d.freeAt > amount ? r2(d.freeAt - amount) : 0,
      remote,
      surcharge,
      addonFee: extra
    };
  }

  function couponOf(key) {
    return COUPON_CENTER.find(c => c.key === key) || COUPONS.find(c => c.key === key) || null;
  }

  /** 已领取券条目归一化：支持 key 数组或 {key, claimed_at, expires_at, used} 数组 */
  function ownedEntries(owned) {
    if (!Array.isArray(owned)) return [];
    return owned.map(item => typeof item === 'string' ? { key: item } : (item && item.key ? item : null)).filter(Boolean);
  }

  function couponValid(entry, now) {
    if (!entry || entry.used) return false;
    const exp = Date.parse(entry.expires_at || '');
    return Number.isNaN(exp) || exp > (now || Date.now());
  }

  /** 优惠领取中心：展示全部券及领取 / 已领 / 已用 / 过期状态 */
  function couponCenterList(owned, now) {
    const ts = now || Date.now();
    const mine = ownedEntries(owned);
    return COUPON_CENTER.map(c => {
      const hits = mine.filter(e => e.key === c.key);
      const active = hits.find(e => couponValid(e, ts));
      let state = 'available';
      if (active) state = 'claimed';
      else if (hits.some(e => e.used)) state = 'used';
      else if (hits.length) state = 'expired';
      return Object.assign({}, c, {
        state,
        claimed: hits.length,
        remaining: Math.max(0, num0(c.limit) - hits.length),
        expires_at: active && active.expires_at ? active.expires_at : null
      });
    });
  }

  /** 领取优惠券：校验限领次数并生成有效期 */
  function claimCoupon(key, owned, now) {
    const c = couponOf(key);
    if (!c) return { ok: false, reason: '优惠券不存在' };
    const ts = now || Date.now();
    const mine = ownedEntries(owned);
    const hits = mine.filter(e => e.key === c.key);
    if (hits.length >= Math.max(1, num0(c.limit) || 1)) return { ok: false, reason: '已达限领次数' };
    const entry = {
      key: c.key,
      instance_id: c.key + '-' + ts + '-' + hits.length,
      claimed_at: new Date(ts).toISOString(),
      expires_at: new Date(ts + (num0(c.validDays) || 14) * 24 * 3600 * 1000).toISOString(),
      used: false
    };
    return { ok: true, entry, coupon: c, owned: mine.concat([entry]) };
  }

  /**
   * 优惠券可用性：按商品小计 / 运费门槛 / 类目 / 已领券筛选，按优惠力度降序。
   * 传入 options.owned 时仅计算已领取未使用的券；不传则保持旧版「全目录」行为。
   */
  function availableCoupons(subtotal, deliveryKey, options) {
    const opts = options || {};
    const sub = Math.max(0, r2(subtotal));
    const ship = calcShipping(sub, deliveryKey, opts);
    const usable = [], unusable = [];
    let catalog = COUPONS;
    if (Array.isArray(opts.owned)) {
      const ts = opts.now || Date.now();
      catalog = ownedEntries(opts.owned)
        .filter(e => couponValid(e, ts))
        .map(e => couponOf(e.key))
        .filter(Boolean);
    }
    const cats = Array.isArray(opts.categories) ? opts.categories : null;
    catalog.forEach(c => {
      let amount = 0, reason = '';
      if (c.type === 'cash') {
        if (cats && Array.isArray(c.categories) && !c.categories.some(x => cats.includes(x))) reason = '当前商品不适用';
        else if (sub < c.threshold) reason = '还差 ' + money0(c.threshold - sub) + ' 可用';
        else amount = Math.min(c.value, sub);
      } else if (c.type === 'shipping') {
        if (ship.baseFee <= 0) reason = '当前配送已免运费';
        else amount = ship.baseFee;
      }
      const row = Object.assign({}, c, { amount: r2(amount), reason });
      (amount > 0 ? usable : unusable).push(row);
    });
    usable.sort((a, b) => b.amount - a.amount);
    return { usable, unusable };
  }

  /** 购物车勾选：selectedIds 为 null 表示未初始化（全部视为选中），兼容旧调用 */
  function selectedCartLines(lines, selectedIds) {
    const all = Array.isArray(lines) ? lines : [];
    if (selectedIds == null) return all.slice();
    const set = new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String));
    return all.filter(l => set.has(String(l.id != null ? l.id : (l.product_id != null ? l.product_id : l.p && l.p.id))));
  }

  function cartSelection(lines, selectedIds) {
    const all = Array.isArray(lines) ? lines : [];
    const ids = all.map(l => String(l.id != null ? l.id : (l.product_id != null ? l.product_id : l.p && l.p.id)));
    const picked = selectedIds == null ? ids.slice() : ids.filter(id => (Array.isArray(selectedIds) ? selectedIds : []).map(String).includes(id));
    return {
      selectedIds: picked,
      count: picked.length,
      total: all.length,
      allSelected: all.length > 0 && picked.length === all.length,
      someSelected: picked.length > 0 && picked.length < all.length
    };
  }

  function toggleCartSelection(selectedIds, id, allIds) {
    const all = (Array.isArray(allIds) ? allIds : []).map(String);
    const cur = new Set((Array.isArray(selectedIds) ? selectedIds : all).map(String));
    const k = String(id);
    if (cur.has(k)) cur.delete(k);
    else if (!all.length || all.includes(k)) cur.add(k);
    return Array.from(cur).filter(x => !all.length || all.includes(x));
  }

  function money0(n) { return '¥' + r2(n); }

  function couponDiscount(couponKey, subtotal, deliveryKey, options) {
    const c = couponOf(couponKey);
    if (!c) return { cash: 0, shipping: 0, coupon: null };
    const sub = Math.max(0, r2(subtotal));
    const ship = calcShipping(sub, deliveryKey, options);
    if (c.type === 'cash' && sub >= c.threshold) return { cash: r2(Math.min(c.value, sub)), shipping: 0, coupon: c };
    if (c.type === 'shipping' && ship.baseFee > 0) return { cash: 0, shipping: ship.baseFee, coupon: c };
    return { cash: 0, shipping: 0, coupon: c };
  }

  /** 可抵扣积分：不超过应付的 20%，且不超过持有积分 */
  function maxPointsDiscount(baseAmount, requestedPoints, pointsBalance) {
    const base = Math.max(0, r2(baseAmount));
    const balance = Math.max(0, Math.floor(num0(pointsBalance)));
    const capPoints = Math.floor((base * MAX_POINTS_RATIO) * POINTS_RATE);
    const points = Math.max(0, Math.min(capPoints, balance, Math.floor(num0(requestedPoints))));
    return { points, amount: r2(points / POINTS_RATE) };
  }

  function num0(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  /** 实付金额可获得的积分 */
  function calcPointsEarned(payable) {
    return Math.max(0, Math.floor(Math.max(0, r2(payable)) * POINTS_PER_YUAN));
  }

  /** 订单金额明细：小计 + 运费 − 优惠券 − 积分 = 应付（第 3 参数可选，保持旧调用不变） */
  function calcOrderAmount(subtotal, deliveryKey, options) {
    const opts = options || {};
    const s = calcShipping(subtotal, deliveryKey, opts);
    const sub = Math.max(0, r2(subtotal));
    const cd = opts.couponKey ? couponDiscount(opts.couponKey, sub, deliveryKey, opts) : { cash: 0, shipping: 0, coupon: null };
    const beforePoints = r2(Math.max(0, sub - cd.cash) + Math.max(0, s.fee - cd.shipping));
    const pd = opts.points ? maxPointsDiscount(beforePoints, opts.points, opts.pointsBalance) : { points: 0, amount: 0 };
    const total = r2(Math.max(0, beforePoints - pd.amount));
    const breakdown = [
      { label: '商品小计', amount: sub, kind: 'base' }
    ];
    if (s.baseFee > 0) breakdown.push({ label: '基础配送费', amount: s.baseFee, kind: 'base' });
    else if (s.free) breakdown.push({ label: '满额免运费', amount: -s.delivery.fee, kind: 'save' });
    if (s.surcharge > 0) breakdown.push({ label: '偏远地区附加费', amount: s.surcharge, kind: 'base' });
    if (s.addonFee > 0) breakdown.push({ label: '增值服务', amount: s.addonFee, kind: 'base' });
    if (cd.cash > 0) breakdown.push({ label: '优惠券 · ' + cd.coupon.name, amount: -cd.cash, kind: 'save' });
    if (cd.shipping > 0) breakdown.push({ label: '免运费券', amount: -cd.shipping, kind: 'save' });
    if (pd.amount > 0) breakdown.push({ label: '积分抵扣（' + pd.points + ' 分）', amount: -pd.amount, kind: 'save' });
    breakdown.push({ label: '应付合计', amount: total, kind: 'total' });
    return {
      subtotal: sub,
      fee: s.fee,
      baseFee: s.baseFee,
      total,
      payable: total,
      free: s.free,
      saved: r2((s.free ? s.delivery.fee : 0) + cd.cash + cd.shipping + pd.amount),
      couponDiscount: r2(cd.cash + cd.shipping),
      pointsDiscount: pd.amount,
      pointsUsed: pd.points,
      coupon: cd.coupon,
      pointsEarned: calcPointsEarned(total),
      breakdown,
      delivery: s.delivery,
      shipping: s,
      gap: s.gap,
      remote: s.remote
    };
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function dateAfter(days, from) {
    const d = from ? new Date(from) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    d.setDate(d.getDate() + Number(days || 0));
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function formatDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /** 支付倒计时：无过期时间时按 30 分钟计算，兼容旧订单 */
  function payDeadline(order, now) {
    const o = order || {};
    const sh = o.shipping || {};
    if (sh.pay_expires_at) {
      const fixed = Date.parse(sh.pay_expires_at);
      if (!Number.isNaN(fixed)) return fixed;
    }
    const created = Date.parse(o.created_at || '');
    return (Number.isNaN(created) ? (now || Date.now()) : created) + PAYMENT_TIMEOUT_MS;
  }

  function remainingSeconds(order, now) {
    const ts = now || Date.now();
    return Math.max(0, Math.ceil((payDeadline(order, ts) - ts) / 1000));
  }

  function isPaymentExpired(order, now) {
    const o = order || {};
    if (o.status !== 'pending') return false;
    if ((o.shipping || {}).pay_expires_at) return remainingSeconds(o, now) <= 0;
    return false; // 旧订单无显式截止时间时不判超时，避免误伤历史数据
  }

  function formatCountdown(seconds) {
    const s = Math.max(0, Math.floor(num0(seconds)));
    return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
  }

  /** 分期方案：按期数返回每期金额、手续费与总金额 */
  function installmentPlan(terms, amount) {
    const plan = INSTALLMENT_PLANS.find(p => Number(p.terms) === Number(terms));
    if (!plan) return null;
    const total = Math.max(0, r2(amount));
    const fee = r2(total * plan.rate);
    const grand = r2(total + fee);
    return {
      terms: plan.terms,
      rate: plan.rate,
      label: plan.label,
      fee,
      total: grand,
      perMonth: r2(grand / plan.terms)
    };
  }

  /** 预计送达 / 自提时效承诺 */
  function deliveryPromise(deliveryKey, from) {
    const d = deliveryOf(deliveryKey);
    if (d.maxDays === 0) return '今日可凭订单号到店自提';
    return '预计 ' + etaText(deliveryKey, 0, from) + ' 送达 · 超时可联系客服催派';
  }

  /** 预计送达文案 */
  function etaText(deliveryKey, subtotal, from) {
    const d = deliveryOf(deliveryKey);
    if (d.maxDays === 0) return '今日可自提';
    const start = Math.max(1, d.maxDays - 1);
    const a = dateAfter(start, from), b = dateAfter(d.maxDays, from);
    return a === b ? b : a + '–' + b;
  }

  /** 收货信息校验，返回空串表示通过 */
  function validateAddress(addr) {
    if (!addr || typeof addr !== 'object') return '请填写收货信息';
    if (!String(addr.receiver || '').trim()) return '请填写收货人姓名';
    if (!/^1[3-9]\d{9}$/.test(String(addr.phone || '').trim())) return '请填写正确的 11 位手机号';
    if (String(addr.address || '').trim().length < 6) return '请填写完整的省市区及详细地址';
    return '';
  }

  function randomCode(n) {
    return Math.random().toString(36).slice(2, 2 + n).toUpperCase();
  }

  /** 生成模拟支付流水；opts.fail 可演示支付失败以便重试 */
  function makePayment(methodKey, amount, at, opts) {
    const p = paymentOf(methodKey);
    const o = opts || {};
    const ts = at || Date.now();
    return {
      method: p.key,
      method_name: p.name,
      pay_no: 'PAY' + ts + randomCode(4),
      transaction_no: 'TXN' + ts + randomCode(6),
      amount: r2(amount),
      paid_at: new Date(ts).toISOString(),
      demo: true,
      status: o.fail ? 'failed' : 'success',
      message: o.fail ? (o.message || '银行通道超时，请重新支付或更换支付方式') : '支付成功',
      installment: o.installment ? installmentPlan(o.installment, amount) : null,
      attempts: num0(o.attempts) + 1
    };
  }

  /** 生成运单号（自提为自提码） */
  function makeWaybill(deliveryKey, orderNo, at) {
    const d = deliveryOf(deliveryKey);
    const ts = String(at || Date.now()).slice(-8);
    if (d.key === 'pickup') return 'ZT' + String(orderNo || '').slice(-6) + randomCode(2);
    const prefix = ({ sf: 'SF', jd: 'JD', express: 'ZT' })[d.key] || 'ZT';
    return prefix + ts + randomCode(4);
  }

  /** 按商品件数/类目拆分包裹；大件器材与常规商品分开寄送 */
  function splitParcels(items, deliveryKey, orderNo, at) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return [];
    const d = deliveryOf(deliveryKey);
    const bulky = list.filter(it => it && (it.category === 'equipment' || /器材|哑铃|跑步机|瑜伽垫/.test(String(it.name || ''))));
    const normal = list.filter(it => !bulky.includes(it));
    const groups = [];
    const pushChunks = (arr, size) => {
      for (let i = 0; i < arr.length; i += size) groups.push(arr.slice(i, i + size));
    };
    pushChunks(bulky, 1);
    pushChunks(normal, 3);
    const ts = at || Date.now();
    return groups.map((g, i) => ({
      parcel_no: String(orderNo || 'SM') + '-' + (i + 1),
      tracking_no: makeWaybill(deliveryKey, String(orderNo || 'SM') + (i + 1), ts + i),
      carrier: d.carrier,
      delivery: d.key,
      items: g.map(it => ({ id: it.id, name: it.name, qty: it.qty || 1 })),
      itemCount: g.reduce((s, it) => s + num0(it.qty || 1), 0),
      weight: r2(g.reduce((s, it) => s + num0(it.qty || 1) * (it.category === 'equipment' ? 2.5 : 0.6), 0)),
      eta: etaText(d.key, 0, ts)
    }));
  }

  /** 物流阶段进度：下单 → 支付 → 出库 → 签收 */
  function trackingProgress(status) {
    const map = {
      pending: { done: 0, percent: 10 },
      paid: { done: 1, percent: 30 },
      shipped: { done: 2, percent: 70 },
      completed: { done: 3, percent: 100 },
      refunding: { done: 2, percent: 70 },
      refunded: { done: 0, percent: 0 },
      cancelled: { done: 0, percent: 0 }
    };
    const cur = map[status] || { done: 0, percent: 0 };
    const labels = ['已下单', '已付款', '运输中', '已签收'];
    return {
      percent: cur.percent,
      milestones: labels.map((label, i) => ({ label, state: i < cur.done ? 'done' : i === cur.done ? 'current' : 'waiting' }))
    };
  }

  function canUrgeDelivery(status) { return status === 'shipped'; }
  function makeUrge(at, count) {
    return { at: new Date(at || Date.now()).toISOString(), count: num0(count) + 1, note: '已通知承运商优先派送' };
  }
  function makeException(code, at) {
    const x = TRACKING_EXCEPTIONS[code] || TRACKING_EXCEPTIONS.phone_unreachable;
    return { code: TRACKING_EXCEPTIONS[code] ? code : 'phone_unreachable', title: x.title, desc: x.desc, at: new Date(at || Date.now()).toISOString(), resolved: false };
  }

  /** 物流地图示意坐标（GCJ-02，仅用于演示站点间连线，不采集用户真实位置） */
  const ROUTE_ORIGIN = { name: '杭州自营仓', coord: [120.1536, 30.2868] };
  const HUBS = {
    east: { name: '上海分拨中心', coord: [121.4737, 31.2304] },
    north: { name: '北京分拨中心', coord: [116.4074, 39.9042] },
    south: { name: '广州分拨中心', coord: [113.2644, 23.1291] },
    southwest: { name: '成都分拨中心', coord: [104.0668, 30.5723] },
    central: { name: '武汉分拨中心', coord: [114.3054, 30.5931] },
    northwest: { name: '西安分拨中心', coord: [108.9398, 34.3416] }
  };
  const CITY_COORDS = {
    北京: [116.4074, 39.9042], 上海: [121.4737, 31.2304], 广州: [113.2644, 23.1291], 深圳: [114.0579, 22.5431],
    成都: [104.0668, 30.5723], 重庆: [106.5516, 29.5630], 武汉: [114.3054, 30.5931], 西安: [108.9398, 34.3416],
    南京: [118.7969, 32.0603], 苏州: [120.5853, 31.2989], 天津: [117.2009, 39.0842], 杭州: [120.1551, 30.2741],
    青岛: [120.3826, 36.0671], 长沙: [112.9388, 28.2282], 郑州: [113.6254, 34.7466], 厦门: [118.0894, 24.4798],
    宁波: [121.5440, 29.8683], 合肥: [117.2272, 31.8206], 福州: [119.2965, 26.0745], 济南: [117.1201, 36.6512],
    大连: [121.6147, 38.9140], 沈阳: [123.4315, 41.8057], 昆明: [102.8329, 24.8801], 贵阳: [106.6302, 26.6470],
    南宁: [108.3665, 22.8170], 海口: [110.1983, 20.0440], 兰州: [103.8343, 36.0611], 乌鲁木齐: [87.6168, 43.8256],
    拉萨: [91.1322, 29.6604], 呼和浩特: [111.7492, 40.8426], 银川: [106.2309, 38.4872], 西宁: [101.7782, 36.6171],
    石家庄: [114.5149, 38.0428], 太原: [112.5489, 37.8706], 南昌: [115.8582, 28.6829], 长春: [125.3235, 43.8171],
    哈尔滨: [126.6425, 45.7563], 无锡: [120.3119, 31.4912], 常州: [119.9741, 31.8112], 温州: [120.6994, 27.9944],
    珠海: [113.5767, 22.2707], 东莞: [113.7518, 23.0207], 佛山: [113.1214, 23.0218], 中山: [113.3920, 22.5170],
    惠州: [114.4162, 23.1116]
  };
  const CITY_KEYS = Object.keys(CITY_COORDS).sort((a, b) => b.length - a.length);

  function hubFor(city) {
    if (/新疆|西藏|青海|宁夏|甘肃|陕西/.test(city)) return HUBS.northwest;
    if (/广东|广西|海南|福建/.test(city)) return HUBS.south;
    if (/四川|重庆|云南|贵州/.test(city)) return HUBS.southwest;
    if (/湖北|湖南|河南|江西/.test(city)) return HUBS.central;
    if (/北京|天津|河北|山西|内蒙古|辽宁|吉林|黑龙江|山东/.test(city)) return HUBS.north;
    return HUBS.east;
  }

  function destinationOf(address) {
    const text = String(address || '');
    for (const city of CITY_KEYS) {
      if (text.includes(city)) return { city, coord: CITY_COORDS[city].slice() };
    }
    return { city: '上海', coord: CITY_COORDS['上海'].slice(), guessed: true };
  }

  function distanceKm(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
  }

  /** 构造物流地图路线节点与进度；坐标均为 GCJ-02，未配置地图 Key 时由 UI 绘制示意路径 */
  function buildRoute(order, status, at) {
    const o = order || {};
    const sh = o.shipping || {};
    const dest = destinationOf(sh.address);
    const hub = hubFor(dest.city);
    // 站点示意偏移：仅用于把同城网点与收货点在线路图上分开显示，不代表真实地址
    const station = [Math.round((dest.coord[0] + 0.75) * 10000) / 10000, Math.round((dest.coord[1] - 0.32) * 10000) / 10000];
    const drop = [Math.round((dest.coord[0] - 0.45) * 10000) / 10000, Math.round((dest.coord[1] + 0.24) * 10000) / 10000];
    const nodes = [
      { key: 'origin', label: ROUTE_ORIGIN.name, desc: '仓库已出库', coord: ROUTE_ORIGIN.coord.slice() }
    ];
    const near = (a, b) => distanceKm(a, b) < 45;
    if (!near(ROUTE_ORIGIN.coord, hub.coord) && !near(hub.coord, dest.coord)) {
      nodes.push({ key: 'hub', label: hub.name, desc: '干线中转', coord: hub.coord.slice() });
    }
    if (!near(hub.coord, dest.coord) || nodes.length === 1) {
      nodes.push({ key: 'station', label: dest.city + '派送网点', desc: '到达目的城市', coord: station });
    }
    nodes.push({ key: 'destination', label: dest.city + '收货地址', desc: '派送签收', coord: drop });

    const events = (sh.tracking && Array.isArray(sh.tracking.events)) ? sh.tracking.events : [];
    const has = title => events.some(e => e && e.title === title);
    let activeIndex = 0, progress = 0;
    if (status === 'completed') { activeIndex = nodes.length - 1; progress = 1; }
    else if (status === 'shipped') {
      if (has('派送中')) { activeIndex = Math.max(1, nodes.length - 2); progress = 0.85; }
      else if (has('干线运输中')) { activeIndex = Math.min(1, nodes.length - 2); progress = 0.55; }
      else { activeIndex = 0; progress = 0.28; }
    } else if (status === 'paid') { activeIndex = 0; progress = 0.12; }

    const segments = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      segments.push({ from: nodes[i].coord, to: nodes[i + 1].coord, km: distanceKm(nodes[i].coord, nodes[i + 1].coord) });
    }
    const totalKm = r2(segments.reduce((s, seg) => s + seg.km, 0));
    const doneKm = segments.slice(0, activeIndex).reduce((s, seg) => s + seg.km, 0) +
      (segments[activeIndex] ? segments[activeIndex].km * Math.max(0, Math.min(1, (progress * (nodes.length - 1)) - activeIndex)) : 0);
    const marked = nodes.map((n, i) => Object.assign({}, n, {
      state: i < activeIndex ? 'done' : i === activeIndex ? 'current' : 'waiting'
    }));
    return {
      origin: ROUTE_ORIGIN.name,
      destination: dest.city + (dest.guessed ? '（默认）' : ''),
      city: dest.city,
      nodes: marked,
      path: nodes.map(n => n.coord.slice()),
      segments,
      activeIndex,
      progress,
      totalKm,
      remainingKm: r2(Math.max(0, totalKm - doneKm))
    };
  }

  /**
   * 按订单状态构造物流轨迹；已发生的节点保留原时间，幂等可重入。
   * 节点顺序：订单提交 → 支付成功 → 仓库出库 → 干线运输 → 派送中 → 已签收
   */
  function buildTracking(order, status, at) {
    const o = order || {};
    const sh = o.shipping || {};
    const d = deliveryOf(sh.delivery);
    const prev = (sh.tracking && Array.isArray(sh.tracking.events)) ? sh.tracking.events : [];
    const oldTime = title => {
      const hit = prev.find(e => e && e.title === title && e.time);
      return hit ? hit.time : null;
    };
    const ts = at || Date.now();
    const addr = String(sh.address || '').trim();
    const city = addr.split(/[\s,，]+/)[0] || '收货地';
    const all = [
      { title: '订单已提交', desc: '等待付款', minStep: 1, tag: '下单', location: 'balance 运动集市' },
      { title: '支付成功', desc: (sh.payment && sh.payment.method_name || '在线支付') + ' · 演示支付', minStep: 2, tag: '支付', location: '在线支付网关' },
      { title: '仓库已出库', desc: d.carrier + ' 已揽收包裹', minStep: 3, tag: '揽收', location: '杭州自营仓' },
      { title: '干线运输中', desc: '包裹正发往 ' + city, minStep: 3, tag: '运输', location: '区域转运中心' },
      { title: '派送中', desc: '快递员正在安排派送', minStep: 3, tag: '派送', location: city + '派送网点' },
      { title: '已签收', desc: d.key === 'pickup' ? '凭自提码在门店完成自提' : '包裹已签收，感谢购买', minStep: 4, tag: '签收', location: city }
    ];
    const step = statusMeta(status).step;
    const wanted = all.filter(n => n.minStep <= step);
    // shipped 状态展示到「派送中」；completed 才展示「已签收」
    const visible = status === 'shipped' ? wanted.filter(n => n.title !== '已签收') : wanted;
    const events = visible.map((n, i) => ({
      title: n.title,
      desc: n.desc,
      time: oldTime(n.title) || new Date(ts + i * 60000).toISOString(),
      tag: n.tag,
      location: n.location
    })).reverse(); // 最新节点在前
    if (events.length) events[0].current = true;
    const old = sh.tracking || {};
    const parcels = old.parcels && old.parcels.length ? old.parcels : splitParcels(o.items, d.key, o.order_no, ts);
    const progress = trackingProgress(status);
    return {
      carrier: d.carrier,
      tracking_no: old.tracking_no || makeWaybill(d.key, o.order_no, ts),
      eta: old.eta || etaText(d.key, o.subtotal, ts),
      status,
      events,
      parcels,
      courier: old.courier || { name: '陈师傅', phone: '138****9527', hotline: SERVICE_HOTLINE },
      exception: old.exception || null,
      signed_by: old.signed_by || null,
      milestones: progress.milestones,
      progress: progress.percent,
      route: buildRoute(Object.assign({}, o, {
        shipping: Object.assign({}, o.shipping, { tracking: { events } })
      }), status, ts),
      urge: old.urge || null
    };
  }

  /** 售后类型、时效与退款金额规则 */
  function aftersaleTypeOf(key) {
    return AFTERSALE_TYPES.find(t => t.key === key) || AFTERSALE_TYPES[0];
  }

  function canApplyAftersale(order, now) {
    const o = order || {};
    const sh = o.shipping || {};
    if (sh.aftersale) return '该订单已有售后申请';
    if (!['paid', 'shipped', 'completed'].includes(o.status)) return '当前订单状态不支持申请售后';
    if (o.status === 'completed') {
      const start = Date.parse(sh.signed_at || o.completed_at || o.created_at || '') || (now || Date.now());
      if ((now || Date.now()) - start > AFTERSALE_WINDOW_DAYS * 24 * 3600 * 1000) return '已超过签收后 7 天售后期';
    }
    return '';
  }

  function calcRefundAmount(order, req) {
    const o = order || {};
    const r = req || {};
    const items = Array.isArray(o.items) ? o.items : [];
    const ids = Array.isArray(r.itemIds) && r.itemIds.length ? r.itemIds.map(String) : null;
    const picked = ids ? items.filter(it => ids.includes(String(it.id))) : items;
    const goods = r2(picked.reduce((s, it) => s + num0(it.price) * num0(it.qty || 1), 0));
    const shippingBack = r.type === 'refund_only' && o.status === 'paid' ? num0(o.fee || (o.shipping || {}).fee || 0) : 0;
    const previous = num0((o.shipping || {}).refund && (o.shipping || {}).refund.amount);
    return r2(Math.max(0, goods + shippingBack - previous));
  }

  function makeAftersale(order, req, at) {
    const o = order || {};
    const r = req || {};
    const ts = at || Date.now();
    const type = aftersaleTypeOf(r.type);
    const items = Array.isArray(o.items) ? o.items : [];
    const ids = Array.isArray(r.itemIds) && r.itemIds.length ? r.itemIds.map(String) : null;
    const picked = ids ? items.filter(it => ids.includes(String(it.id))) : items;
    return {
      id: 'AS' + ts + randomCode(4),
      type: type.key,
      type_name: type.name,
      reason: String(r.reason || AFTERSALE_REASONS[0]).slice(0, 40),
      desc: String(r.desc || '').slice(0, 200),
      amount: calcRefundAmount(o, r),
      items: picked.map(it => ({ id: it.id, name: it.name, qty: it.qty || 1 })),
      status: 'processing',
      previous_status: o.status,
      created_at: new Date(ts).toISOString(),
      timeline: [{ title: '售后申请已提交', desc: type.name + ' · ' + String(r.reason || AFTERSALE_REASONS[0]), time: new Date(ts).toISOString() }]
    };
  }

  /** 售后进度推进：approve / reject / cancel / refund_done */
  function aftersaleNext(aftersale, action, at) {
    const a = Object.assign({}, aftersale || {});
    const ts = at || Date.now();
    const notes = {
      approve: { title: '商家已同意', desc: '请按提示寄回商品或等待退款', status: 'approved' },
      reject: { title: '售后申请已驳回', desc: '如有疑问可联系客服', status: 'rejected' },
      cancel: { title: '售后申请已撤回', desc: '订单恢复正常流程', status: 'cancelled' },
      refund_done: { title: '退款已完成', desc: '款项已原路退回（演示）', status: 'done' }
    };
    const n = notes[action];
    if (!n) return a;
    a.status = n.status;
    a.timeline = (Array.isArray(a.timeline) ? a.timeline : []).concat([{ title: n.title, desc: n.desc, time: new Date(ts).toISOString() }]);
    return a;
  }

  const Logistics = {
    DELIVERY_OPTIONS, PAYMENT_OPTIONS, ORDER_STATUS, STEPS, STATUS_META,
    COUPONS, COUPON_CENTER, ROUTE_ORIGIN, HUBS, CITY_COORDS,
    POINTS_PER_YUAN, POINTS_RATE, MAX_POINTS_RATIO, PAYMENT_TIMEOUT_MS,
    DELIVERY_ADDONS, INSTALLMENT_PLANS, REMOTE_REGIONS, REMOTE_SURCHARGE,
    AFTERSALE_TYPES, AFTERSALE_REASONS, AFTERSALE_WINDOW_DAYS,
    TRACKING_EXCEPTIONS, SERVICE_HOTLINE, URGE_COOLDOWN_MS,
    deliveryOf, paymentOf, statusMeta, canTransition,
    calcShipping, calcOrderAmount, etaText, dateAfter, formatDate,
    validateAddress, makePayment, makeWaybill, buildTracking, r2,
    addressRegion, addonFee, couponOf, availableCoupons, couponDiscount,
    couponCenterList, claimCoupon, couponValid, ownedEntries,
    selectedCartLines, cartSelection, toggleCartSelection,
    maxPointsDiscount, calcPointsEarned, payDeadline, remainingSeconds, isPaymentExpired,
    formatCountdown, installmentPlan, deliveryPromise,
    splitParcels, trackingProgress, destinationOf, buildRoute, distanceKm,
    canUrgeDelivery, makeUrge, makeException,
    aftersaleTypeOf, canApplyAftersale, calcRefundAmount, makeAftersale, aftersaleNext
  };

  global.BalanceMarketLogistics = Logistics;
})(window);
