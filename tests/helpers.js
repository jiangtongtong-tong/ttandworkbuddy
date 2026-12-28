/**
 * 测试公共基础设施
 * ------------------------------------------------------------------
 * 项目源码是浏览器端 IIFE（挂在 window 上），没有构建步骤。
 * 这里用 node:vm 把源码加载进一个受控沙箱，注入最小 DOM / localStorage / fetch 替身，
 * 从而在不改动生产代码的前提下，对真实源码做单元测试。
 *
 * 覆盖率：本目录由 NODE_V8_COVERAGE 驱动，vm.runInContext 传入 filename 后，
 * V8 会把沙箱脚本计入原生覆盖率数据（见 coverage-report.js）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'js');

/** 加载顺序即依赖顺序：数据 → 引擎/存储/云服务 → 主控 */
const SOURCE_ORDER = [
  'workbuddy-cloud-sdk.js',
  'cloud-config.js',
  'data.js',
  'engine.js',
  'backend-client.js',
  'store.js',
  'community-cloud.js',
  'map-tracker.js',
  'wellness.js',
  'app.js'
];

/**
 * 可选增强模块：运动集市与 AI 教练。
 * 它们依赖 community-cloud（云客户端 / 登录态）与 app（包装 goPage），
 * 且加载时带 DOM 副作用，因此默认不加载；仅在 loadExtras 时追加，避免影响既有测试。
 */
const EXTRA_SOURCE_ORDER = [
  'community-forum-logic.js',
  'community-forum-ui.js',
  'challenge-logic.js',
  'challenge-ui.js',
  'market-logistics.js',
  'market-cloud.js',
  'market-ui.js',
  'coach-ui.js',
  'report-client.js'
];

/**
 * 进阶工具模块：离线食物图鉴 / 训练动作库 / 数据洞察 / 成就 / 周备餐。
 * 静态数据模块较大且加载时有 DOM 副作用，仅在 loadAdvanced 时追加，避免拖慢既有测试。
 */
const ADVANCED_SOURCE_ORDER = [
  'food-atlas-data.js',
  'workout-library-data.js',
  'food-atlas.js',
  'workout-lab.js',
  'insights-logic.js',
  'insights-ui.js',
  'achievements.js',
  'meal-prep.js',
  'advanced-ui.js'
];

/** 已下线演示账户装配模块（v2 起由独立登录页与共享后端接管） */
const DEMO_SOURCE_ORDER = [];

/** 极简 localStorage 替身，行为与浏览器一致（字符串存取、key/length/removeItem） */
function createLocalStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(String(k)) ? store.get(String(k)) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(String(k)); },
    clear() { store.clear(); },
    key(i) { return Array.from(store.keys())[i] || null; },
    get length() { return store.size; },
    _raw: store
  };
}

/** 极简 DOM 元素：足够覆盖 app.js 里 textContent / innerHTML / classList / addEventListener 等操作 */
function createElement(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    innerHTML: '', textContent: '', value: '', placeholder: '', checked: false,
    disabled: false, hidden: false, src: '', href: '', type: '', id: '',
    style: {}, dataset: {}, children: [], parentNode: null,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); },
      contains(c) { return this._set.has(c); }
    },
    listeners: {},
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) {
      this.listeners[ev] = (this.listeners[ev] || []).filter(f => f !== fn);
    },
    dispatch(ev, arg) { (this.listeners[ev] || []).forEach(fn => fn.call(this, arg || { target: this, preventDefault() {} })); },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    insertBefore(c) { this.children.unshift(c); c.parentNode = this; return c; },
    setAttribute(k, v) { this[k] = v; },
    getAttribute(k) { return this[k] == null ? null : String(this[k]); },
    removeAttribute(k) { delete this[k]; },
    querySelector() { return createElement('div'); },
    querySelectorAll() { return []; },
    closest() { return createElement('div'); },
    getContext() { return null; },
    focus() {}, blur() {}, click() { this.dispatch('click'); }, scrollIntoView() {}, reset() {},
    insertAdjacentHTML(pos, html) { this.innerHTML += html; },
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 100, bottom: 100, right: 100 }; }
  };
  return el;
}

/** 按选择器缓存元素，保证 $('#x') 多次调用拿到同一个对象 */
function createDocument() {
  const cache = new Map();
  const doc = {
    _cache: cache,
    body: createElement('body'),
    documentElement: createElement('html'),
    activeElement: null,
    listeners: {},
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter(f => f !== fn); },
    dispatch(ev, arg) { (this.listeners[ev] || []).forEach(fn => fn(arg || {})); },
    querySelector(sel) {
      if (!cache.has(sel)) cache.set(sel, createElement('div'));
      return cache.get(sel);
    },
    querySelectorAll() { return []; },
    createElement(tag) { return createElement(tag); },
    getElementById(id) { return this.querySelector('#' + id); },
    execCommand() { return true; }
  };
  return doc;
}

/**
 * 创建沙箱 + 加载全部源码。
 * @param {object} options
 *   - localStorage: 自定义 localStorage（默认新建）
 *   - document: 自定义 document（默认新建）
 *   - fetch: 自定义 fetch（默认抛错，测试云端逻辑时注入）
 *   - exposeInternals: 是否把 app.js 内部纯函数暴露到 sandbox.__test（仅测试用，不改磁盘源码）
 *   - loadExtras: 是否追加加载集市/教练模块并暴露其内部纯函数到 sandbox.__marketTest / __coachTest
 *   - now: 固定 Date.now / new Date 的时间戳（可选）
 */
function createContext(options = {}) {
  const localStorage = options.localStorage || createLocalStorage();
  const document = options.document || createDocument();
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Symbol, Math, JSON, Date, Number, String, Array, Object, RegExp, Error, SyntaxError,
    Boolean, Set, Map, Promise, Intl, URLSearchParams, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage, document,
    navigator: {
      userAgent: 'node-test', clipboard: { writeText() {} },
      geolocation: {
        watchPosition(fn) { return 1; },
        clearWatch() {},
        getCurrentPosition(fn) { fn({ coords: { latitude: 39.9, longitude: 116.4 } }); }
      }
    },
    location: {
      href: 'http://localhost/', origin: 'http://localhost', protocol: 'http:', search: '',
      replace(url) { this.href = url; }, reload() {}
    },
    fetch: options.fetch || (() => Promise.reject(new Error('fetch not stubbed'))),
    alert() {}, confirm() { return true; }, prompt() { return null; },
    scrollTo() {}, matchMedia() { return { matches: false, addListener() {} }; },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    IntersectionObserver: function IntersectionObserver() {
      return { observe() {}, unobserve() {}, disconnect() {} };
    },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    Image: function Image() {},
    FileReader: function FileReader() {},
    Blob: function Blob() {},
    URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} },
    TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : function TextDecoder() {
      return { decode() { return ''; } };
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  if (options.now != null) {
    const RealDate = Date;
    function FakeDate(...args) {
      if (args.length === 0) return new RealDate(options.now);
      return new RealDate(...args);
    }
    FakeDate.prototype = RealDate.prototype;
    FakeDate.now = () => options.now;
    sandbox.Date = FakeDate;
  }

  vm.createContext(sandbox);

  const order = (options.loadExtras ? SOURCE_ORDER.concat(EXTRA_SOURCE_ORDER) : SOURCE_ORDER.slice())
    .concat(options.loadAdvanced ? ADVANCED_SOURCE_ORDER : [])
    .concat(options.loadDemo ? DEMO_SOURCE_ORDER : []);
  for (const file of order) {
    const filename = path.join(SRC, file);
    let code = fs.readFileSync(filename, 'utf8');
    if (options.exposeInternals && file === 'map-tracker.js') {
      code = code.replace(
        '  global.BalanceMapTracker = Tracker;',
        [
          '  global.__mapTest = {',
          '    outOfChina, transformLat, transformLng, wgs84ToGcj02, distanceMeters, centroid',
          '  };',
          '  global.BalanceMapTracker = Tracker;'
        ].join('\n')
      );
    }
    if (options.exposeInternals && file === 'app.js') {
      // 仅测试期注入：把 IIFE 内部的纯函数挂到沙箱，便于直接断言。
      // 注入文本仍来自同一 filename，覆盖率归属正确。
      code = code.replace(
        '  global.BalanceApp = App;',
        [
          '  global.__test = {',
          '    parseModelJSON, normalizeAIResult, answerFromSSE, sumAIFoods,',
          '    pickRecipeImages, imageCandidates, hashText, buildRecipeDesc, calcMacros,',
          '    toNumber, positiveInt, normalizeGrams, fixTags, polishLocalMeal,',
          '    normalizeMeal, normalizeMenuResult, isTooSimilar, diversifyWithLocal,',
          '    buildRecipeContext, buildRecipeUserText, avoidFoodNames, reconcileMenuKcal, aiErrorMessage, calcStreak,',
          '    inferMeal, weightChartSVG, metFor, labelFor, dateStr, todayStr, nowTime,',
          '    weightTrendText, adaptiveCheck, adaptiveBoxHTML, entryMacros,',
          '    esc, isImageFile, validateImageFile, buildOfflineFeedRows, pad2',
          '  };',
          '  global.BalanceApp = App;'
        ].join('\n')
      );
    }
    if (options.exposeInternals && file === 'market-cloud.js') {
      code = code.replace(
        '  global.BalanceMarketCloud = Market;',
        [
          '  global.__marketCloudTest = { localMode, localRead, localWrite, localName, unwrap, num };',
          '  global.BalanceMarketCloud = Market;'
        ].join('\n')
      );
    }
    if (options.exposeInternals && file === 'community-forum-ui.js') {
      code = code.replace(
        '  global.BalanceCommunityForumUI = {',
        [
          '  global.__forumTest = { state, BOARD, IDS, cardHTML, detailHTML, commentsHTML, sidebarHTML, topicStripHTML, composerHTML, galleryOf, catLabel, metaLineHTML, renderBoard, setTag, setView, setCategory, initBoard, bindGlobal, openComposer, openDetail, closeDetail, closeComposer, onReaction, submitComment, submitComposer, syncLogs };',
          '  global.BalanceCommunityForumUI = {'
        ].join('\n')
      );
    }
    if (options.exposeInternals && file === 'market-ui.js') {
      code = code.replace(
        '  global.BalanceMarketUI = {',
        [
          '  global.__marketTest = { esc, money, productEmoji, visibleProducts, cartLines, cartTotal, renderReviews, productCard, state, loadProducts, renderGrid, renderCats, switchSideTab, loadOrders, renderOrders, updateCartCount, refreshCart, marketReady, renderCart, currentAmount, renderDeliveryOptions, renderCoupons, renderFeeSummary, renderAddressBook, renderOrderFilters, stepsHTML, orderFeeHTML, orderActionsHTML, orderAction, openCheckout, openPaymentResult, openTracking, openOrderDetail, openAftersale, openAddressManager, loadAddresses, openCouponCenter, renderLogisticsMap, renderRouteSvg, setCartAll, removeSelectedCart, loadCoupons, selectedCartLines };',
          '  global.BalanceMarketUI = {'
        ].join('\n')
      );
    }
    if (options.exposeInternals && file === 'coach-ui.js') {
      code = code.replace(
        "  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', onReady);",
        [
          '  global.__coachTest = { answerFromSSE, collectAnswer, aiErrorMessage, buildContext, askCoach };',
          "  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', onReady);"
        ].join('\n')
      );
    }
    vm.runInContext(code, sandbox, { filename });
  }
  return sandbox;
}

/** 构造一个「已注册并登录」的干净沙箱 */
function loggedInContext(options = {}) {
  const ctx = createContext(options);
  const r = ctx.BalanceStore.register(options.name || 'tester', options.password || 'password1');
  if (!r.ok) throw new Error('register failed: ' + r.msg);
  return ctx;
}

/** SSE 流式响应构造：把一段 JSON 拆成 data: 分片，模拟云端 SDK 的流式返回 */
function sseChunks(text, chunkSize = 64) {
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push({ choices: [{ delta: { content: text.slice(i, i + chunkSize) } }] });
  }
  return (async function* () {
    for (const c of chunks) yield c;
  })();
}

module.exports = {
  ROOT, SRC, SOURCE_ORDER, EXTRA_SOURCE_ORDER, ADVANCED_SOURCE_ORDER, DEMO_SOURCE_ORDER,
  createLocalStorage, createElement, createDocument,
  createContext, loggedInContext, sseChunks
};
