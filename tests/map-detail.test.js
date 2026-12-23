/** 地图轨迹细节测试：坐标合规转换、距离计算、定位状态机 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, createElement } = require('./helpers');

function ctx() {
  return createContext({ exposeInternals: true });
}

describe('坐标与距离', () => {
  test('outOfChina 正确识别中国境内外的经纬度', () => {
    const m = ctx().__mapTest;
    assert.equal(m.outOfChina(116.397, 39.908), false, '北京在中国境内');
    assert.equal(m.outOfChina(121.47, 31.23), false, '上海在中国境内');
    assert.equal(m.outOfChina(-74.0, 40.7), true, '纽约在中国境外');
    assert.equal(m.outOfChina(151.2, -33.8), true, '悉尼在中国境外');
  });

  test('wgs84ToGcj02 在中国境内产生偏移，境外保持原值', () => {
    const m = ctx().__mapTest;
    const bj = m.wgs84ToGcj02(39.908, 116.397);
    assert.ok(Math.abs(bj.lat - 39.908) > 0.0001, '中国境内应有 GCJ-02 偏移');
    assert.ok(Math.abs(bj.lng - 116.397) > 0.0001);
    const ny = m.wgs84ToGcj02(40.7, -74.0);
    assert.equal(ny.lat, 40.7, '境外坐标不应转换');
    assert.equal(ny.lng, -74.0);
  });

  test('transformLat / transformLng 返回有限数值', () => {
    const m = ctx().__mapTest;
    assert.ok(Number.isFinite(m.transformLat(3.86, 53.55)));
    assert.ok(Number.isFinite(m.transformLng(73.66, 135.05)));
    assert.ok(Number.isFinite(m.transformLat(0, 0)));
  });

  test('distanceMeters 使用 Haversine 公式，量级正确', () => {
    const m = ctx().__mapTest;
    const a = { lat: 39.908, lng: 116.397 };
    assert.equal(m.distanceMeters(a, a), 0);
    // 纬度 1 度约 111km
    const oneDegree = m.distanceMeters(a, { lat: 40.908, lng: 116.397 });
    assert.ok(oneDegree > 110000 && oneDegree < 112000);
    const half = m.distanceMeters(a, { lat: 39.908, lng: 116.897 });
    assert.ok(half > 40000 && half < 50000);
  });

  test('centroid 计算多个定位点的质心', () => {
    const m = ctx().__mapTest;
    const c = m.centroid([
      { lat: 10, lng: 20, t: 1000 },
      { lat: 12, lng: 22, t: 2000 }
    ]);
    assert.equal(c.lat, 11);
    assert.equal(c.lng, 21);
    assert.equal(c.t, 1500, '时间戳取平均');
  });
});

describe('定位状态机', () => {
  test('onPosition 在 idle 状态下忽略定位', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'idle';
    T.onPosition({ coords: { latitude: 39.9, longitude: 116.4 } });
    assert.equal(T.points.length, 0);
  });

  test('onPosition 过滤非法坐标', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'running';
    T.onPosition({ coords: { latitude: NaN, longitude: 116.4 } });
    assert.equal(T.points.length, 0);
    T.onPosition(null);
    assert.equal(T.points.length, 0);
  });

  test('onPosition 记录有效点并设置首锚点', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'running';
    T.onPosition({ coords: { latitude: 39.908, longitude: 116.397 } });
    assert.equal(T.points.length, 1);
    assert.ok(T.anchorCentroid, '首个点应设为锚点');
    assert.equal(T.lastPoint.lat, 39.908);
  });

  test('onPosition 在超过 8 秒后按质心位移累计距离', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'running';
    T.anchorTime = 0;
    T.anchorCentroid = { lat: 39.908, lng: 116.397, t: 0 };
    T._distanceBuf = [{ lat: 39.908, lng: 116.397, t: 9000 }];
    T.onPosition({ coords: { latitude: 39.909, longitude: 116.408 } });
    assert.ok(T.distance > 0, '8 秒后有效位移应累计');
    assert.equal(T.points.length, 1);
  });

  test('pause / stop / start 正确切换状态', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'running';
    assert.equal(T.pause(), true);
    assert.equal(T.status, 'paused');
    assert.equal(T.pause(), false, '重复暂停返回 false');
    assert.equal(T.start(), true);
    assert.equal(T.status, 'running');
    assert.equal(T.start(), true, '重复开始是幂等的');
    const summary = T.stop();
    assert.ok(summary, 'stop 返回快照');
    assert.equal(T.status, 'finished');
    assert.equal(T.stop(), null, '结束后再 stop 返回 null');
    T.destroy();
  });

  test('setMode 切换运动模式后快照反映新 MET', () => {
    const T = ctx().BalanceMapTracker;
    T.status = 'finished';
    T.mode = 'run';
    T.weight = 70;
    T.elapsedMs = 3600000;
    T.distance = 7000;
    const runKcal = T.snapshot().kcal;
    T.setMode('walk');
    const walkKcal = T.snapshot().kcal;
    assert.ok(walkKcal < runKcal, '慢走 MET 低于跑步');
    assert.equal(T.snapshot().modeLabel, '慢走');
  });

  test('config 读取 Key 占位符时返回安全结果', () => {
    const T = ctx().BalanceMapTracker;
    const cfg = T.config();
    assert.ok(cfg && typeof cfg === 'object');
  });

  test('initFallback 在无 SDK 时创建示意图容器', () => {
    const T = ctx().BalanceMapTracker;
    const container = createElement('div');
    assert.doesNotThrow(() => T.initFallback(container));
    assert.equal(T.useMap, false);
  });

  test('destroy 清理资源不抛异常', () => {
    const T = ctx().BalanceMapTracker;
    T.watchId = 1;
    T.map = { remove() {}, destroy() {} };
    T.polyline = {};
    T.startMarker = {};
    T.endMarker = {};
    assert.doesNotThrow(() => T.destroy());
    assert.equal(T.map, null);
    assert.equal(T.watchId, null);
  });
});
