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
