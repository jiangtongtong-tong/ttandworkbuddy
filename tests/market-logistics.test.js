/** 运动集市 · 支付 / 配送 / 物流纯逻辑单元测试 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext } = require('./helpers');

function L() {
  const ctx = createContext({ loadExtras: true });
  return ctx.BalanceMarketLogistics;
}

describe('运动集市 · 配送与运费', () => {
  test('配送方式与支付方式目录结构稳定', () => {
    const m = L();
    assert.equal(m.DELIVERY_OPTIONS.length, 4);
    assert.equal(m.DELIVERY_OPTIONS.map(d => d.key).join(','), 'sf,jd,express,pickup');
    assert.equal(m.PAYMENT_OPTIONS.map(p => p.key).join(','), 'wechat,alipay,card');
    assert.equal(m.deliveryOf('unknown').key, 'express');
    assert.equal(m.paymentOf('unknown').key, 'wechat');
  });

  test('calcShipping 按门槛免运费，自提始终免费', () => {
    const m = L();
    assert.equal(m.calcShipping(100, 'sf').fee, 12);
    assert.equal(m.calcShipping(100, 'sf').free, false);
    assert.equal(m.calcShipping(100, 'sf').gap, 99);
    assert.equal(m.calcShipping(199, 'sf').fee, 0);
    assert.equal(m.calcShipping(199, 'sf').free, true);
    assert.equal(m.calcShipping(50, 'express').fee, 6);
    assert.equal(m.calcShipping(99, 'express').fee, 0);
    assert.equal(m.calcShipping(10, 'pickup').fee, 0);
    assert.equal(m.calcShipping(-5, 'sf').fee, 12);
  });

  test('calcOrderAmount 小计 + 运费 = 应付，并给出免邮节省额', () => {
    const m = L();
    const a = m.calcOrderAmount(150, 'jd');
    assert.equal(a.subtotal, 150);
    assert.equal(a.fee, 10);
    assert.equal(a.total, 160);
    assert.equal(a.saved, 0);
    const b = m.calcOrderAmount(260, 'jd');
    assert.equal(b.fee, 0);
    assert.equal(b.total, 260);
    assert.equal(b.saved, 10);
  });

  test('etaText 自提当日可取，快递返回预计送达范围', () => {
    const m = L();
    assert.equal(m.etaText('pickup', 100, '2026-12-23T10:00:00Z'), '今日可自提');
    const range = m.etaText('sf', 100, '2026-12-23T10:00:00Z');
    assert.ok(range.includes('–') && range.includes('月'));
    assert.equal(m.dateAfter(2, '2026-12-30T10:00:00Z'), '1月1日');
  });

  test('formatDate 格式化并容错非法时间', () => {
    const m = L();
    assert.equal(m.formatDate('2026-12-23T01:05:00Z').length, 11);
    assert.equal(m.formatDate('bad'), '');
  });
});

describe('运动集市 · 地址校验与支付流水', () => {
  test('validateAddress 校验姓名、手机号与地址', () => {
    const m = L();
    assert.match(m.validateAddress(null), /收货信息/);
    assert.match(m.validateAddress({ phone: '13800138000', address: '北京市朝阳区建国路1号' }), /收货人/);
    assert.match(m.validateAddress({ receiver: '张三', phone: '123', address: '北京市朝阳区建国路1号' }), /手机号/);
    assert.match(m.validateAddress({ receiver: '张三', phone: '13800138000', address: '北京' }), /完整/);
    assert.equal(m.validateAddress({ receiver: '张三', phone: '13800138000', address: '北京市朝阳区建国路1号' }), '');
  });

  test('makePayment 生成演示支付流水与方式名称', () => {
    const m = L();
    const p = m.makePayment('alipay', 199.5, 1700000000000);
    assert.equal(p.method, 'alipay');
    assert.equal(p.method_name, '支付宝');
    assert.equal(p.amount, 199.5);
    assert.equal(p.demo, true);
    assert.ok(p.pay_no.startsWith('PAY1700000000000'));
    assert.equal(m.makePayment('unknown', 10).method_name, '微信支付');
  });

  test('makeWaybill 按承运商生成运单号，自提为自提码', () => {
    const m = L();
    assert.ok(m.makeWaybill('sf', 'SM123', 1700000000000).startsWith('SF'));
    assert.ok(m.makeWaybill('jd', 'SM123', 1700000000000).startsWith('JD'));
    assert.ok(m.makeWaybill('pickup', 'SM123', 1700000000000).startsWith('ZT'));
  });
});

describe('运动集市 · 订单状态机与物流轨迹', () => {
  test('statusMeta 与 canTransition 约束合法状态流转', () => {
    const m = L();
    assert.equal(m.statusMeta('pending').label, '待付款');
    assert.equal(m.statusMeta('paid').label, '待发货');
    assert.equal(m.statusMeta('shipped').label, '已发货');
    assert.equal(m.statusMeta('completed').label, '已完成');
    assert.equal(m.statusMeta('cancelled').label, '已取消');
    assert.equal(m.statusMeta('weird').label, 'weird');
    assert.equal(m.canTransition('pending', 'paid'), true);
    assert.equal(m.canTransition('pending', 'shipped'), false);
    assert.equal(m.canTransition('paid', 'shipped'), true);
    assert.equal(m.canTransition('paid', 'cancelled'), true);
    assert.equal(m.canTransition('shipped', 'completed'), true);
    assert.equal(m.canTransition('completed', 'cancelled'), false);
    assert.equal(m.canTransition('cancelled', 'paid'), false);
  });

  test('buildTracking 按状态逐步生成节点，已发货不显示已签收', () => {
    const m = L();
    const base = {
      order_no: 'SM1', subtotal: 250,
      shipping: { delivery: 'sf', address: '上海市浦东新区世纪大道1号' }
    };
    const t1 = m.buildTracking(base, 'paid', 1700000000000);
    assert.equal(t1.carrier, '顺丰速运');
    assert.ok(t1.tracking_no.startsWith('SF'));
    assert.equal(t1.events.map(e => e.title).join(','), '支付成功,订单已提交');
    const t2 = m.buildTracking(base, 'shipped', 1700000000000);
    assert.ok(t2.events.some(e => e.title === '仓库已出库'));
    assert.ok(t2.events.some(e => e.title === '派送中'));
    assert.equal(t2.events.some(e => e.title === '已签收'), false);
    assert.ok(t2.events.some(e => e.desc.includes('上海市')));
    const t3 = m.buildTracking(base, 'completed', 1700000000000);
    assert.equal(t3.events[0].title, '已签收');
    assert.equal(t3.events.length, 6);
  });

  test('buildTracking 幂等：已有节点保留原时间，运单号不变', () => {
    const m = L();
    const order = {
      order_no: 'SM2', subtotal: 120,
      shipping: {
        delivery: 'jd', address: '深圳市南山区科技园1号',
        tracking: m.buildTracking({ order_no: 'SM2', subtotal: 120, shipping: { delivery: 'jd', address: '深圳市南山区科技园1号' } }, 'paid', 1700000000000)
      }
    };
    const oldNo = order.shipping.tracking.tracking_no;
    const oldTime = order.shipping.tracking.events.find(e => e.title === '支付成功').time;
    const next = m.buildTracking(order, 'shipped', 1700000100000);
    assert.equal(next.tracking_no, oldNo);
    assert.equal(next.events.find(e => e.title === '支付成功').time, oldTime);
    assert.ok(next.events.find(e => e.title === '仓库已出库'));
  });
});

describe('运动集市 · 优惠券、积分与价格明细', () => {
  test('availableCoupons 按门槛筛选并按优惠力度排序', () => {
    const m = L();
    const low = m.availableCoupons(50, 'express');
    assert.equal(low.usable.map(c => c.key).join(','), 'FREESHIP');
    assert.ok(low.unusable.some(c => c.key === 'NEW15' && c.reason.includes('还差')));
    const mid = m.availableCoupons(150, 'sf');
    assert.equal(mid.usable.map(c => c.key).join(','), 'NEW15,FREESHIP');
    const high = m.availableCoupons(420, 'sf');
    assert.equal(high.usable[0].key, 'VIP50');
    assert.equal(high.usable[0].amount, 50);
    assert.equal(high.unusable.some(c => c.key === 'FREESHIP'), true); // 已满额免邮
  });

  test('maxPointsDiscount 受余额与 20% 上限双重约束', () => {
    const m = L();
    assert.equal(m.maxPointsDiscount(200, 99999, 10000).points, 4000);
    assert.equal(m.maxPointsDiscount(200, 99999, 10000).amount, 40);
    assert.equal(m.maxPointsDiscount(200, 500, 10000).points, 500);
    assert.equal(m.maxPointsDiscount(200, 5000, 100).points, 100);
    assert.equal(m.calcPointsEarned(199.9), 199);
  });

  test('calcOrderAmount 组合券与积分生成完整价格明细', () => {
    const m = L();
    const a = m.calcOrderAmount(240, 'sf', { couponKey: 'SPORT30', points: 9999, pointsBalance: 9999 });
    assert.equal(a.couponDiscount, 30);
    assert.equal(a.pointsUsed, 4200); // (240 - 30) * 20% = 42 元
    assert.equal(a.pointsDiscount, 42);
    assert.equal(a.total, 168);
    assert.equal(a.saved, 84); // 12 免邮 + 30 券 + 42 积分
    assert.ok(a.breakdown.some(r => r.label.includes('运动装备券')));
    assert.ok(a.breakdown.some(r => r.label.includes('积分抵扣')));
    // 不传第 3 参数时行为与旧版完全一致
    assert.equal(m.calcOrderAmount(150, 'jd').total, 160);
  });

  test('偏远地区附加费与增值服务计入运费，自提不受影响', () => {
    const m = L();
    assert.equal(m.addressRegion('新疆乌鲁木齐市天山区1号'), '新疆');
    assert.equal(m.addressRegion('北京市朝阳区1号'), '');
    const s = m.calcShipping(50, 'express', { region: '西藏拉萨市', addons: ['insurance'] });
    assert.equal(s.remote, true);
    assert.equal(s.surcharge, 8);
    assert.equal(s.addonFee, 2);
    assert.equal(s.fee, 16);
    assert.equal(m.calcShipping(10, 'pickup', { region: '新疆乌鲁木齐' }).fee, 0);
  });
});

describe('运动集市 · 支付倒计时、分期、异常件与售后', () => {
  test('支付倒计时与超时判定兼容旧订单', () => {
    const m = L();
    const order = { status: 'pending', created_at: '2026-12-27T10:00:00Z', shipping: { pay_expires_at: '2026-12-27T10:30:00Z' } };
    assert.equal(m.remainingSeconds(order, Date.parse('2026-12-27T10:01:00Z')), 1740);
    assert.equal(m.formatCountdown(1740), '29:00');
    assert.equal(m.isPaymentExpired(order, Date.parse('2026-12-27T10:31:00Z')), true);
    assert.equal(m.isPaymentExpired(order, Date.parse('2026-12-27T10:05:00Z')), false);
    assert.equal(m.isPaymentExpired({ status: 'pending', created_at: '2026-01-01T00:00:00Z', shipping: {} }), false);
  });

  test('分期方案与支付失败流水', () => {
    const m = L();
    const p3 = m.installmentPlan(3, 300);
    assert.equal(p3.perMonth, 100);
    assert.equal(p3.fee, 0);
    const p6 = m.installmentPlan(6, 300);
    assert.ok(p6.fee > 0 && p6.total > 300);
    assert.equal(m.installmentPlan(99, 300), null);
    const fail = m.makePayment('card', 300, 1700000000000, { fail: true, installment: 3 });
    assert.equal(fail.status, 'failed');
    assert.match(fail.message, /超时/);
    assert.equal(fail.installment.terms, 3);
    assert.ok(fail.transaction_no.startsWith('TXN'));
  });

  test('splitParcels 按大件与件数分包裹，buildTracking 携带进度与元数据', () => {
    const m = L();
    const items = [
      { id: 1, name: '跑鞋', qty: 1, category: 'shoes' },
      { id: 2, name: '哑铃', qty: 1, category: 'equipment' },
      { id: 3, name: 'T 恤', qty: 1, category: 'apparel' }
    ];
    const parcels = m.splitParcels(items, 'sf', 'SM9', 1700000000000);
    assert.equal(parcels.length, 2);
    assert.equal(parcels[0].items[0].name, '哑铃');
    assert.equal(parcels[0].tracking_no.startsWith('SF'), true);
    const order = { order_no: 'SM9', subtotal: 300, items, shipping: { delivery: 'sf', address: '上海市浦东新区1号' } };
    const t = m.buildTracking(order, 'shipped', 1700000000000);
    assert.equal(t.parcels.length, 2);
    assert.equal(t.progress, 70);
    assert.equal(t.milestones.length, 4);
    assert.equal(t.events[0].current, true);
    assert.ok(t.events[0].location);
    assert.equal(m.canUrgeDelivery('shipped'), true);
    assert.equal(m.canUrgeDelivery('pending'), false);
    assert.equal(m.makeException('weather_delay').title, '中转延误');
  });

  test('售后资格、退款金额与进度节点', () => {
    const m = L();
    const base = {
      order_no: 'SM10', status: 'shipped', subtotal: 200, fee: 12, total: 212,
      items: [{ id: 1, name: '跑鞋', price: 120, qty: 1 }, { id: 2, name: '护腕', price: 80, qty: 1 }],
      shipping: { delivery: 'sf' }
    };
    assert.equal(m.canApplyAftersale(base), '');
    const paid = Object.assign({}, base, { status: 'paid' });
    assert.equal(m.calcRefundAmount(paid, { type: 'refund_only' }), 212); // 未发货含运费
    assert.equal(m.calcRefundAmount(base, { type: 'refund_only', itemIds: [1] }), 120);
    assert.equal(m.calcRefundAmount(base, { type: 'return_refund' }), 200);
    const as = m.makeAftersale(base, { type: 'return_refund', reason: '尺码不合适', itemIds: [1] }, 1700000000000);
    assert.equal(as.amount, 120);
    assert.equal(as.previous_status, 'shipped');
    const next = m.aftersaleNext(as, 'approve', 1700000060000);
    assert.equal(next.status, 'approved');
    assert.equal(next.timeline.length, 2);
    const oldCompleted = Object.assign({}, base, {
      status: 'completed', shipping: { delivery: 'sf', signed_at: '2020-01-01T00:00:00Z' }
    });
    assert.match(m.canApplyAftersale(oldCompleted, Date.now()), /7 天/);
  });

  test('购物车勾选：全选、部分选择与切换', () => {
    const m = L();
    const lines = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const all = m.cartSelection(lines, null);
    assert.equal(all.allSelected, true);
    assert.equal(all.count, 3);
    assert.equal(m.selectedCartLines(lines, ['1', '3']).map(l => l.id).join(','), '1,3');
    const partial = m.cartSelection(lines, ['2']);
    assert.equal(partial.someSelected, true);
    assert.equal(partial.allSelected, false);
    assert.equal(m.toggleCartSelection(['1', '2'], '1', ['1', '2', '3']).join(','), '2');
    assert.equal(m.toggleCartSelection(['2'], '3', ['1', '2', '3']).join(','), '2,3');
    assert.equal(m.cartSelection(lines, ['2', '99']).count, 1);
  });

  test('优惠领取中心：领取、限领、有效期与类目限制', () => {
    const m = L();
    const now = 1700000000000;
    const list = m.couponCenterList([], now);
    assert.equal(list.length, 7);
    assert.ok(list.every(c => c.state === 'available'));
    const claim = m.claimCoupon('RUN20', [], now);
    assert.equal(claim.ok, true);
    assert.equal(claim.entry.expires_at, new Date(now + 7 * 24 * 3600 * 1000).toISOString());
    const twice = m.claimCoupon('RUN20', claim.owned, now);
    assert.equal(twice.ok, true); // 限领 2 张
    const third = m.claimCoupon('RUN20', twice.owned, now);
    assert.equal(third.ok, false);
    assert.match(third.reason, /限领/);
    const used = [{ key: 'RUN20', used: true }];
    assert.equal(m.couponCenterList(used, now).find(c => c.key === 'RUN20').state, 'used');
    const expired = [{ key: 'RUN20', expires_at: new Date(now - 1000).toISOString() }];
    assert.equal(m.couponCenterList(expired, now).find(c => c.key === 'RUN20').state, 'expired');
    const owned = [{ key: 'RUN20', expires_at: new Date(now + 3600000).toISOString() }];
    const hit = m.availableCoupons(200, 'sf', { owned, categories: ['equipment'], now });
    assert.ok(hit.usable.some(c => c.key === 'RUN20' && c.amount === 20));
    const miss = m.availableCoupons(200, 'sf', { owned, categories: ['nutrition'], now });
    assert.equal(miss.usable.length, 0);
    assert.match(miss.unusable[0].reason, /不适用/);
    assert.equal(m.calcOrderAmount(200, 'sf', { couponKey: 'RUN20', owned, now }).total, 180); // 满 199 免运费，再减 20 券
  });

  test('物流地图轨迹：GCJ-02 站点路线、阶段进度与剩余里程', () => {
    const m = L();
    const order = {
      order_no: 'SMROUTE', subtotal: 260,
      items: [{ id: 1, name: '跑鞋', qty: 1 }],
      shipping: { delivery: 'sf', address: '北京市朝阳区建国路 88 号' }
    };
    const dest = m.destinationOf('北京市朝阳区建国路 88 号');
    assert.equal(dest.city, '北京');
    assert.equal(dest.coord[0] > 115 && dest.coord[1] > 39, true);
    const pending = m.buildTracking(order, 'pending');
    assert.equal(pending.route.activeIndex, 0);
    assert.equal(pending.route.nodes[0].state, 'current');
    assert.equal(pending.route.path[0].join(','), m.ROUTE_ORIGIN.coord.join(','));
    const shipped = m.buildTracking(Object.assign({}, order, {
      shipping: Object.assign({}, order.shipping, { tracking: pending })
    }), 'shipped');
    assert.equal(shipped.route.activeIndex, 1);
    assert.ok(shipped.route.remainingKm > 0 && shipped.route.totalKm >= shipped.route.remainingKm);
    assert.equal(shipped.route.nodes[0].state, 'done');
    const delivered = m.buildTracking(Object.assign({}, order, {
      shipping: Object.assign({}, order.shipping, { tracking: shipped })
    }), 'completed');
    assert.equal(delivered.route.progress, 1);
    assert.equal(delivered.route.remainingKm, 0);
    assert.equal(delivered.route.nodes[delivered.route.nodes.length - 1].state, 'current');
    assert.ok(delivered.route.destination.includes('北京'));
  });
});
