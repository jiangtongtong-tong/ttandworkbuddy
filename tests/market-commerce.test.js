/** 运动集市 · 精细化交易闭环（优惠券 / 积分 / 支付重试 / 分包裹 / 售后 / 地址） */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext } = require('./helpers');

function ctx(options = {}) {
  return createContext(Object.assign({ loadExtras: true, exposeInternals: true }, options));
}

const items = [
  { id: 1, name: '轻量跑鞋', price: 150, qty: 1, category: 'shoes' },
  { id: 2, name: '可调哑铃', price: 120, qty: 1, category: 'equipment' }
];
const shipping = { receiver: '张三', phone: '13800138000', address: '北京市朝阳区建国路1号' };

describe('运动集市 · 精细化交易数据闭环', () => {
  test('优惠券 + 积分下单并结算积分，超时订单拒绝支付', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    M._adjustPoints(1000);
    const before = M.getPoints();
    const order = await M.createOrder(items, 270, shipping, '', 'sf', { couponKey: 'SPORT30', points: 500 });
    assert.equal(order.status, 'pending');
    assert.equal(order.subtotal, 270);
    assert.equal(order.fee, 0); // 满 ¥199 顺丰免邮
    assert.equal(order.discount, 35); // 30 券 + 5 元积分(500 分)
    assert.equal(order.total, 235);
    assert.equal(order.shipping.coupon.key, 'SPORT30');
    assert.equal(order.shipping.points.used, 500);
    assert.equal(order.shipping.points.earned, 235);
    assert.ok(order.shipping.pay_expires_at);

    // 模拟超时
    const expired = Object.assign({}, order, { shipping: Object.assign({}, order.shipping, { pay_expires_at: '2020-01-01T00:00:00Z' }) });
    const list = JSON.parse(c.localStorage.getItem('balance_market_orders'));
    list[0] = expired;
    c.localStorage.setItem('balance_market_orders', JSON.stringify(list));
    await assert.rejects(() => M.payOrder(order.order_no, 'wechat'), /超时/);

    // 恢复有效期后支付失败可重试，最终成功
    list[0] = order;
    c.localStorage.setItem('balance_market_orders', JSON.stringify(list));
    const failed = await M.payOrder(order.order_no, 'card', { fail: true, installment: 3 });
    assert.equal(failed.status, 'pending');
    assert.equal(failed.shipping.payment_attempts, 1);
    assert.match(failed.shipping.last_payment_error, /超时/);
    const paid = await M.payOrder(order.order_no, 'card', { installment: 3 });
    assert.equal(paid.status, 'paid');
    assert.equal(paid.shipping.payment.installment.terms, 3);
    assert.equal(paid.shipping.payment_attempts, 2);
    assert.equal(M.getPoints(), before - 500 + 235);
    assert.ok(paid.shipping.tracking.parcels.length >= 2); // 大件哑铃独立包裹
  });

  test('发货 → 催派（冷却）→ 异常模拟与恢复 → 签收', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    const order = await M.createOrder(items, 270, shipping, '', 'sf');
    await M.payOrder(order.order_no, 'wechat');
    const shipped = await M.advanceOrder(order.order_no, 'shipped');
    assert.equal(shipped.status, 'shipped');
    assert.equal(shipped.shipping.tracking.progress, 70);

    const urged = await M.urgeDelivery(order.order_no);
    assert.equal(urged.shipping.urge.count, 1);
    await assert.rejects(() => M.urgeDelivery(order.order_no), /催派太频繁/);

    const abnormal = await M.reportException(order.order_no, 'phone_unreachable');
    assert.equal(abnormal.shipping.tracking.exception.code, 'phone_unreachable');
    const recovered = await M.resolveException(order.order_no);
    assert.equal(recovered.shipping.tracking.exception.resolved, true);
    assert.equal(recovered.shipping.tracking.events[0].title, '异常已处理');

    const done = await M.advanceOrder(order.order_no, 'completed', { signedBy: '前台代收' });
    assert.equal(done.status, 'completed');
    assert.equal(done.shipping.tracking.signed_by, '前台代收');
    assert.ok(done.shipping.signed_at);
  });

  test('售后申请 → 同意退款 → 状态与积分回滚', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    const before = M.getPoints();
    const order = await M.createOrder(items, 270, shipping, '', 'sf', { points: 500 });
    await M.payOrder(order.order_no, 'wechat');
    await M.advanceOrder(order.order_no, 'shipped');
    await M.advanceOrder(order.order_no, 'completed');

    const applying = await M.applyAftersale(order.order_no, {
      type: 'return_refund', reason: '尺码不合适', itemIds: [1]
    });
    assert.equal(applying.status, 'refunding');
    assert.equal(applying.shipping.aftersale.amount, 150);
    assert.equal(applying.shipping.aftersale.previous_status, 'completed');
    await assert.rejects(() => M.applyAftersale(order.order_no, { type: 'refund_only' }), /已有售后/);

    const refunded = await M.resolveAftersale(order.order_no, 'approve');
    assert.equal(refunded.status, 'refunded');
    assert.equal(refunded.shipping.refund.amount, 150);
    assert.equal(refunded.shipping.aftersale.status, 'done');
    assert.equal(M.getPoints(), before); // 用掉的 500 与赚到的积分均回退
  });

  test('地址簿默认、编辑与删除补位', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    const a = await M.saveAddress(shipping, { tag: '家' });
    assert.equal(a.isDefault, true);
    const b = await M.saveAddress({ receiver: '李四', phone: '13900139000', address: '上海市浦东新区世纪大道1号', tag: '公司' }, { isDefault: true });
    assert.equal(b.isDefault, true);
    assert.equal((await M.listAddresses())[0].id, b.id);
    const edited = await M.updateAddress(a.id, Object.assign({}, shipping, { tag: '学校' }));
    assert.equal(edited.tag, '学校');
    await M.deleteAddress(b.id);
    const rest = await M.listAddresses();
    assert.equal(rest.length, 1);
    assert.equal(rest[0].isDefault, true);
  });
});

describe('运动集市 · 精细化交易 UI', () => {
  test('优惠券与积分抵扣反映在费用明细和提交金额', () => {
    const c = ctx();
    const t = c.__marketTest;
    t.state.products = [{ id: 1, name: '轻量跑鞋', price: 240, stock: 10 }];
    t.state.cart = [{ product_id: 1, quantity: 1 }];
    t.state.delivery = 'sf';
    c.BalanceMarketCloud.claimCoupon('SPORT30');
    t.state.myCoupons = c.BalanceMarketCloud.getMyCoupons();
    t.state.couponKey = 'SPORT30';
    t.state.usePoints = true;
    t.state.points = 1000;
    t.renderCart();
    t.renderCoupons();
    const cp = c.document.querySelector('#mkCouponList').innerHTML;
    assert.ok(cp.includes('运动装备券') && cp.includes('已选'));
    assert.ok(c.document.querySelector('#mkPointsBalance').textContent.includes('1000'));
    const fee = c.document.querySelector('#mkFeeSummary').innerHTML;
    assert.ok(fee.includes('运动装备券') && fee.includes('积分抵扣'));
    assert.ok(fee.includes('共节省'));
    assert.equal(c.document.querySelector('#mkCheckoutTotal').textContent, '¥200.00'); // 240 - 30 券 - 10 积分 = 200
  });

  test('订单筛选、搜索、收银台倒计时与物流/售后/详情弹窗', () => {
    const c = ctx();
    const t = c.__marketTest;
    const order = {
      order_no: 'SMUI10', status: 'shipped', subtotal: 240, fee: 12, total: 240, discount: 12,
      created_at: '2026-12-27T10:00:00Z',
      items: [{ id: 1, name: '轻量跑鞋', price: 120, qty: 2 }],
      shipping: Object.assign({}, shipping, {
        delivery: 'sf', fee: 12, discount: 12,
        coupon: { name: '新人专享券', discount: 15 },
        payment: { method_name: '微信支付', pay_no: 'PAY10', demo: true },
        tracking: {
          carrier: '顺丰速运', tracking_no: 'SF9988', eta: '12月29日',
          progress: 70, milestones: [{ label: '已下单', state: 'done' }, { label: '运输中', state: 'current' }],
          parcels: [
            { parcel_no: 'SMUI10-1', carrier: '顺丰速运', tracking_no: 'SF9988-1', itemCount: 1, weight: 0.6 },
            { parcel_no: 'SMUI10-2', carrier: '顺丰速运', tracking_no: 'SF9988-2', itemCount: 1, weight: 2.5 }
          ],
          exception: { code: 'phone_unreachable', title: '派送异常', desc: '电话未接通', resolved: false },
          events: [{ title: '派送中', desc: '正在派送', time: '2026-12-27T11:00:00Z', tag: '派送', location: '北京朝阳网点', current: true }]
        }
      })
    };
    t.state.orders = [order];
    t.state.orderKeyword = '跑鞋';
    t.renderOrders();
    const list = c.document.querySelector('#mkOrdersList').innerHTML;
    assert.ok(list.includes('新人专享券') && list.includes('SF9988') && list.includes('2 个包裹'));
    assert.ok(list.includes('催派') && list.includes('申请售后') && list.includes('订单详情'));
    assert.ok(list.includes('派送异常') && list.includes('售后'));

    t.openTracking(order);
    const track = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(track.includes('物流详情') && track.includes('SF9988') && track.includes('包裹 2'));
    assert.ok(track.includes('派送异常') && track.includes('客服热线') && track.includes('演示支付'));
    assert.ok(track.includes('北京朝阳网点'));

    t.openOrderDetail(order.order_no);
    const detail = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(detail.includes('订单详情') && detail.includes('新人专享券') && detail.includes('SF9988'));

    t.openAftersale(order.order_no);
    const as = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(as.includes('申请售后') && as.includes('退货退款') && as.includes('尺码不合适'));

    const pending = Object.assign({}, order, {
      // 使用相对当前时间的未来过期点，避免测试随日期推移被判为超时而失效
      status: 'pending', shipping: Object.assign({}, order.shipping, { pay_expires_at: new Date(Date.now() + 20 * 60 * 1000).toISOString() })
    });
    t.openCheckout(pending);
    const pay = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(pay.includes('收银台') && pay.includes('请在') && pay.includes('id="mkPlans" hidden'));
    assert.ok(pay.includes('模拟支付通道异常') && pay.includes('查看完整价格明细'));
    t.openPaymentResult(pending, pending.shipping.payment, true);
    assert.ok(c.document.querySelector('#mkOverlay').innerHTML.includes('支付未完成'));
  });

  test('优惠领取中心：领券后可用，支付成功后核销', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    assert.equal(M.getMyCoupons().length, 0);
    const entry = M.claimCoupon('WEEKEND10');
    assert.equal(entry.key, 'WEEKEND10');
    assert.throws(() => M.claimCoupon('WEEKEND10'), /限领/);
    const order = await M.createOrder(items, 270, shipping, '', 'sf', { couponKey: 'WEEKEND10' });
    assert.equal(order.discount, 10);
    assert.equal(M.getMyCoupons()[0].used, false); // 未支付前不核销
    await M.payOrder(order.order_no, 'wechat');
    assert.equal(M.getMyCoupons()[0].used, true);
  });

  test('购物车勾选结算：仅结算勾选项并保留未勾选商品', async () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    const t = c.__marketTest;
    t.state.products = [
      { id: 1, name: '轻量跑鞋', price: 150, stock: 10 },
      { id: 2, name: '可调哑铃', price: 120, stock: 10 }
    ];
    await M.setCartItem(1, 1);
    await M.setCartItem(2, 1);
    await t.refreshCart();
    assert.equal(t.cartTotal(), 270);
    await M.setCartSelected(['1']);
    await t.refreshCart();
    assert.equal(t.cartTotal(), 150);
    assert.ok(c.document.querySelector('#mkCartList').innerHTML.includes('mk-cart-item-check'));
    const order = await M.createOrder([{ id: 1, name: '轻量跑鞋', price: 150, qty: 1 }], 150, shipping, '', 'sf', { cartIds: ['1'] });
    assert.equal(order.total, 162);
    const left = await M.getCart();
    assert.equal(left.length, 1);
    assert.equal(left[0].product_id, 2);
  });

  test('领券中心弹窗与物流地图轨迹渲染', () => {
    const c = ctx();
    const M = c.BalanceMarketCloud;
    const t = c.__marketTest;
    M.claimCoupon('SPORT30');
    t.state.myCoupons = M.getMyCoupons();
    t.openCouponCenter();
    const cc = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(cc.includes('优惠领取中心') && cc.includes('跑步装备券') && cc.includes('立即领取'));

    const order = {
      order_no: 'SMUI11', status: 'shipped', subtotal: 240, fee: 12, total: 240,
      items: [{ id: 1, name: '轻量跑鞋', price: 120, qty: 2 }],
      shipping: Object.assign({}, shipping, {
        delivery: 'sf', fee: 12,
        events: [{ title: '派送中', desc: '派送中', time: '2026-12-27T11:00:00Z' }]
      })
    };
    t.openTracking(order);
    const track = c.document.querySelector('#mkOverlay').innerHTML;
    assert.ok(track.includes('物流地图轨迹') && track.includes('杭州自营仓') && track.includes('派送网点'));
    assert.ok(c.document.querySelector('#mkMapCanvas').innerHTML.includes('<svg'));
  });
});
