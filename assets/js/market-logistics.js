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
    paid: ['shipped', 'cancelled'],
    shipped: ['completed'],
    completed: [],
    cancelled: []
  };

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

  /** 运费：满门槛免运费；门店自提始终免费 */
  function calcShipping(subtotal, deliveryKey) {
    const d = deliveryOf(deliveryKey);
    const amount = Math.max(0, r2(subtotal));
    const free = d.freeAt > 0 && amount >= d.freeAt;
    return {
      delivery: d,
      fee: free ? 0 : d.fee,
      free,
      freeAt: d.freeAt,
      gap: d.freeAt > amount ? r2(d.freeAt - amount) : 0
    };
  }

  /** 订单金额明细：小计 + 运费 = 应付，saved 为免运费节省额 */
  function calcOrderAmount(subtotal, deliveryKey) {
    const s = calcShipping(subtotal, deliveryKey);
    const sub = Math.max(0, r2(subtotal));
    return {
      subtotal: sub,
      fee: s.fee,
      total: r2(sub + s.fee),
      free: s.free,
      saved: s.free ? s.delivery.fee : 0,
      delivery: s.delivery,
      gap: s.gap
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

  /** 生成模拟支付流水 */
  function makePayment(methodKey, amount, at) {
    const p = paymentOf(methodKey);
    const ts = at || Date.now();
    return {
      method: p.key,
      method_name: p.name,
      pay_no: 'PAY' + ts + randomCode(4),
      amount: r2(amount),
      paid_at: new Date(ts).toISOString(),
      demo: true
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
      { title: '订单已提交', desc: '等待付款', minStep: 1 },
      { title: '支付成功', desc: (sh.payment && sh.payment.method_name || '在线支付') + ' · 演示支付', minStep: 2 },
      { title: '仓库已出库', desc: d.carrier + ' 已揽收包裹', minStep: 3 },
      { title: '干线运输中', desc: '包裹正发往 ' + city, minStep: 3 },
      { title: '派送中', desc: '快递员正在安排派送', minStep: 3 },
      { title: '已签收', desc: d.key === 'pickup' ? '凭自提码在门店完成自提' : '包裹已签收，感谢购买', minStep: 4 }
    ];
    const step = statusMeta(status).step;
    const wanted = all.filter(n => n.minStep <= step);
    // shipped 状态展示到「派送中」；completed 才展示「已签收」
    const visible = status === 'shipped' ? wanted.filter(n => n.title !== '已签收') : wanted;
    const events = visible.map((n, i) => ({
      title: n.title,
      desc: n.desc,
      time: oldTime(n.title) || new Date(ts + i * 60000).toISOString()
    })).reverse(); // 最新节点在前
    return {
      carrier: d.carrier,
      tracking_no: (sh.tracking && sh.tracking.tracking_no) || makeWaybill(d.key, o.order_no, ts),
      eta: (sh.tracking && sh.tracking.eta) || etaText(d.key, o.subtotal, ts),
      status,
      events
    };
  }

  const Logistics = {
    DELIVERY_OPTIONS, PAYMENT_OPTIONS, ORDER_STATUS, STEPS, STATUS_META,
    deliveryOf, paymentOf, statusMeta, canTransition,
    calcShipping, calcOrderAmount, etaText, dateAfter, formatDate,
    validateAddress, makePayment, makeWaybill, buildTracking, r2
  };

  global.BalanceMarketLogistics = Logistics;
})(window);
