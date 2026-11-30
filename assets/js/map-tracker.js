/**
 * balance · 运动轨迹记录（高德地图 JS API 2.0）
 *
 * 合规要点：
 *  - 只使用高德地图；Key 与安全密钥 jscode 由使用者自行申请，
 *    前端只保留显式占位符（index.html 的 BALANCE_AMAP_KEY / BALANCE_AMAP_SECURITY_CODE）。
 *  - 浏览器定位为 WGS-84，绘制到高德地图前转换为 GCJ-02。
 *  - 个人定位坐标仅存于本机 localStorage，不上传、不公开到社区。
 *  - 未替换占位符时自动降级为「轨迹示意图」，仍可记录距离/速度/热量。
 */
(function (global) {
  'use strict';

  const PI = Math.PI;
  const A = 6378245.0;
  const EE = 0.00669342162296594323;

  const MODES = {
    run: { label: '跑步', met: 7.0 },
    walk: { label: '慢走', met: 4.3 },
    ride: { label: '骑行', met: 7.5 }
  };

  function outOfChina(lng, lat) {
    return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
  }
  function transformLat(x, y) {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return ret;
  }
  function transformLng(x, y) {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return ret;
  }
  /** WGS-84 → GCJ-02（火星坐标），高德地图使用 GCJ-02 */
  function wgs84ToGcj02(lat, lng) {
    if (outOfChina(lng, lat)) return { lat: lat, lng: lng };
    let dLat = transformLat(lng - 105.0, lat - 35.0);
    let dLng = transformLng(lng - 105.0, lat - 35.0);
    const radLat = lat / 180.0 * PI;
    let magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180.0) / (A / sqrtMagic * Math.cos(radLat) * PI);
    return { lat: lat + dLat, lng: lng + dLng };
  }
  /** 两点球面距离（米），使用原始 WGS-84 坐标即可 */
  function distanceMeters(a, b) {
    const R = 6371000;
    const toRad = d => d * PI / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const la1 = toRad(a.lat), la2 = toRad(b.lat);
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  /** 取一组定位点的坐标质心，用于抵消 GPS 随机抖动 */
  function centroid(buf) {
    let lat = 0, lng = 0, t = 0;
    buf.forEach(p => { lat += p.lat; lng += p.lng; t += p.t; });
    return { lat: lat / buf.length, lng: lng / buf.length, t: t / buf.length };
  }
  function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return h ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }

  const Tracker = {
    map: null,
    polyline: null,
    startMarker: null,
    endMarker: null,
    fallback: null,
    container: null,
    watchId: null,
    points: [],
    distance: 0,
    elapsedMs: 0,      // 累计有效运动时长（毫秒）
    startedAt: null,   // 当前段开始时间戳
    _tickTimer: null,  // 每秒刷新 UI 的计时器
    lastPoint: null,
    anchor: null,          // 距离累计锚点（兼容旧逻辑）
    anchorCentroid: null,  // 8 秒窗口质心锚点
    anchorTime: null,
    _distanceBuf: [],
    status: 'idle', // idle | running | paused | finished
    mode: 'run',
    weight: 65,
    onUpdate: null,
    onGeoError: null,
    useMap: false,

    config() {
      const key = String(global.BALANCE_AMAP_KEY || '').trim();
      const code = String(global.BALANCE_AMAP_SECURITY_CODE || '').trim();
      const isPlaceholder = v => !v || /请到|申请|_KEY|_CODE|YOUR_|请替换|placeholder/i.test(v);
      const keyReady = !isPlaceholder(key);
      const codeReady = !isPlaceholder(code);
      return {
        sdk: typeof global.AMap !== 'undefined',
        key: key,
        code: code,
        keyReady: keyReady,
        codeReady: codeReady,
        ready: keyReady && codeReady,
        reason: !keyReady ? 'no-key' : (!codeReady ? 'no-code' : '')
      };
    },

    /**
     * 按需加载高德地图 JS API 2.0。
     * 合规：只有用户填入自己的 Key + jscode 后才加载官方 SDK；占位符状态不发任何地图请求。
     * 安全密钥必须在脚本加载前写入 window._AMapSecurityConfig。
     */
    loadSDK(key, code) {
      if (typeof global.AMap !== 'undefined') return Promise.resolve(true);
      if (this._sdkPromise) return this._sdkPromise;
      this._sdkPromise = new Promise(resolve => {
        try {
          global._AMapSecurityConfig = { securityJsCode: code };
          const cb = '__balanceAmapReady';
          global[cb] = function () { resolve(typeof global.AMap !== 'undefined'); };
          const s = document.createElement('script');
          s.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(key) + '&callback=' + cb;
          s.async = true;
          s.onerror = () => resolve(false);
          document.head.appendChild(s);
          setTimeout(() => resolve(typeof global.AMap !== 'undefined'), 12000); // 超时兜底
        } catch (e) {
          resolve(false);
        }
      });
      return this._sdkPromise;
    },

    /** container: DOM 元素；opts: { mode, weight, onUpdate, onGeoError } */
    init(container, opts) {
      opts = opts || {};
      this.container = container;
      this.onUpdate = opts.onUpdate || null;
      this.onGeoError = opts.onGeoError || null;
      this.weight = Math.max(20, Math.min(250, Number(opts.weight) || 65));
      this.setMode(opts.mode || 'run');

      const cfg = this.config();
      if (!cfg.ready) { // 占位符：直接示意图，不加载任何地图资源
        this.initFallback();
        this.emit();
        return false;
      }
      // 已填 Key：先给示意图骨架，SDK 加载完成后无缝切换真实底图
      this.initFallback(true);
      const self = this;
      this.loadSDK(cfg.key, cfg.code).then(ok => {
        if (!ok || self.container !== container) { self.initFallback(); self.emit(); return; }
        try {
          self.map = new global.AMap.Map(container, {
            zoom: 15,
            center: [121.4737, 31.2304], // 默认中心：上海人民广场（高德为 [lng, lat]）
            viewMode: '2D'
          });
          self.polyline = new global.AMap.Polyline({
            path: [],
            strokeColor: '#30b26e',
            strokeWeight: 6,
            strokeOpacity: 0.95,
            lineJoin: 'round'
          });
          self.map.add(self.polyline);
          self.startMarker = null;
          self.endMarker = null;
          self.useMap = true;
          self.fallback = null;
          self.renderTrack();
          self.emit('真实地图已就绪');
        } catch (e) {
          console.warn('高德地图初始化失败，改用轨迹示意图：', e);
          self.useMap = false;
          self.initFallback();
          self.emit('地图加载失败，已切换为示意图');
        }
      });
      this.emit();
      return false; // 真实地图就绪后通过 onUpdate 消息通知
    },

    /** 内联 SVG 起终点图标（不引用官方 demo 图片，符合合规要求） */
    markerDataUrl(color, text) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
        '<circle cx="12" cy="12" r="11" fill="' + color + '" stroke="#fff" stroke-width="2.5"/>' +
        '<text x="12" y="16.5" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="sans-serif">' + text + '</text>' +
        '</svg>';
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    },

    makeMarker(color, text, position) {
      const icon = new global.AMap.Icon({
        size: new global.AMap.Size(24, 24),
        image: this.markerDataUrl(color, text),
        imageSize: new global.AMap.Size(24, 24)
      });
      const marker = new global.AMap.Marker({
        position: position,
        icon: icon,
        offset: new global.AMap.Pixel(-12, -12)
      });
      this.map.add(marker);
      return marker;
    },

    initFallback(loading) {
      if (!this.container) return;
      const cfg = this.config();
      const tag = loading ? '正在加载真实地图…'
        : (cfg.reason === 'no-key' || cfg.reason === 'no-code'
          ? '轨迹示意图 · 配置 Key 与安全密钥后显示真实底图'
          : '轨迹示意图 · 底图暂不可用');
      this.container.innerHTML =
        '<div class="map-fallback">' +
        '<svg class="map-grid" viewBox="0 0 600 360" preserveAspectRatio="none" aria-hidden="true"></svg>' +
        '<span class="map-fallback-tag">' + tag + '</span>' +
        '<span class="map-fallback-hint">' +
        (loading ? '已填入 Key 与安全密钥，正在连接高德地图…'
          : '开始记录后运动轨迹会显示在这里，距离 / 速度 / 热量照常统计') + '</span>' +
        '<svg class="track-svg" viewBox="0 0 600 360" preserveAspectRatio="xMidYMid meet"></svg>' +
        '</div>';
      this.fallback = this.container.querySelector('.track-svg');
      this.hint = this.container.querySelector('.map-fallback-hint');
      const grid = this.container.querySelector('.map-grid');
      if (grid) {
        let g = '';
        for (let x = 40; x < 600; x += 40) g += '<line x1="' + x + '" y1="0" x2="' + x + '" y2="360"/>';
        for (let y = 40; y < 360; y += 40) g += '<line x1="0" y1="' + y + '" x2="600" y2="' + y + '"/>';
        grid.innerHTML = '<g stroke="rgba(48,178,110,.12)" stroke-width="1">' + g + '</g>';
      }
    },

    setMode(mode) {
      if (MODES[mode]) this.mode = mode;
    },

    /** 根据当前轨迹点重绘 */
    renderTrack() {
      if (this.useMap && this.map && this.polyline) {
        const path = this.points.map(p => {
          const g = wgs84ToGcj02(p.lat, p.lng);
          return [g.lng, g.lat]; // 高德坐标顺序为 [lng, lat]
        });
        try {
          this.polyline.setPath(path);
          if (path.length) {
            if (!this.startMarker) this.startMarker = this.makeMarker('#30b26e', '起', path[0]);
            else { this.startMarker.setPosition(path[0]); this.startMarker.show(); }
            if (path.length > 1) {
              if (!this.endMarker) this.endMarker = this.makeMarker('#1d1d1f', '终', path[path.length - 1]);
              else { this.endMarker.setPosition(path[path.length - 1]); this.endMarker.show(); }
            } else if (this.endMarker) this.endMarker.hide();
          } else {
            if (this.startMarker) this.startMarker.hide();
            if (this.endMarker) this.endMarker.hide();
          }
          // 记录过程中地图平滑跟随最新位置
          if (path.length) {
            try { this.map.panTo(path[path.length - 1]); } catch (e) {}
          }
        } catch (e) { console.warn('轨迹绘制失败', e); }
        return;
      }
      if (!this.fallback) return;
      if (this.hint && this.hint.style) this.hint.style.display = this.points.length ? 'none' : '';
      if (!this.points.length) { this.fallback.innerHTML = ''; return; }
      const pts = this.points.map(p => wgs84ToGcj02(p.lat, p.lng));
      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      pts.forEach(p => {
        minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
        minLng = Math.min(minLng, p.lng); maxLng = Math.max(maxLng, p.lng);
      });
      // 给很小的移动也留出可视化空间
      const spanLng = Math.max(maxLng - minLng, 0.0006);
      const spanLat = Math.max(maxLat - minLat, 0.0006);
      const pad = 44;
      const scale = Math.min((600 - 2 * pad) / spanLng, (360 - 2 * pad) / spanLat);
      const cx = (minLng + maxLng) / 2, cy = (minLat + maxLat) / 2;
      const mapped = pts.map(p => ({
        x: 300 + (p.lng - cx) * scale,
        y: 180 - (p.lat - cy) * scale
      }));
      const path = mapped.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
      const first = mapped[0], last = mapped[mapped.length - 1];
      this.fallback.innerHTML =
        '<path d="' + path + '" fill="none" stroke="#30b26e" stroke-width="5" ' +
        'stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>' +
        '<circle cx="' + first.x.toFixed(1) + '" cy="' + first.y.toFixed(1) + '" r="7" fill="#fff" stroke="#1d1d1f" stroke-width="3"/>' +
        '<circle cx="' + last.x.toFixed(1) + '" cy="' + last.y.toFixed(1) + '" r="7" fill="#30b26e" stroke="#fff" stroke-width="3"/>';
    },

    emit(extra) {
      if (typeof this.onUpdate === 'function') this.onUpdate(this.snapshot(), extra || '');
    },

    /** 墙钟计时：running 时实时累加，暂停/结束时不走表 */
    currentElapsedMs() {
      return this.elapsedMs + (this.status === 'running' && this.startedAt ? Date.now() - this.startedAt : 0);
    },

    _accumulateElapsed() {
      if (this.status === 'running' && this.startedAt) {
        this.elapsedMs += Date.now() - this.startedAt;
        this.startedAt = null;
      }
    },

    _startTick() {
      this._stopTick();
      this._tickTimer = setInterval(() => this.emit(), 1000);
    },

    _stopTick() {
      if (this._tickTimer !== null) { clearInterval(this._tickTimer); this._tickTimer = null; }
    },

    snapshot() {
      const elapsedMs = this.currentElapsedMs();
      const hours = elapsedMs / 3600000;
      const distanceKm = this.distance / 1000;
      const met = (MODES[this.mode] || MODES.run).met;
      return {
        status: this.status,
        mode: this.mode,
        modeLabel: (MODES[this.mode] || MODES.run).label,
        distanceKm: distanceKm,
        minutes: elapsedMs / 60000,
        duration: formatDuration(elapsedMs),
        avgSpeed: hours > 0 ? distanceKm / hours : 0,
        kcal: Math.round(met * this.weight * hours),
        points: this.points.length,
        usingMap: this.useMap
      };
    },

    reset() {
      this.points = [];
      this.distance = 0;
      this.elapsedMs = 0;
      this.startedAt = null;
      this._stopTick();
      this.lastPoint = null;
      this.anchor = null;
      this.anchorCentroid = null;
      this.anchorTime = null;
      this._distanceBuf = [];
      this.status = 'idle';
      this.renderTrack();
    },

    /** 开始 / 继续记录 */
    start() {
      if (this.status === 'running') return true;
      if (!global.navigator || !navigator.geolocation) {
        this.emit('当前浏览器不支持定位');
        return false;
      }
      if (this.status === 'idle' || this.status === 'finished') this.reset();
      const self = this;
      this.status = 'running';
      this.startedAt = Date.now();
      this._startTick();
      try {
        this.watchId = navigator.geolocation.watchPosition(
          pos => self.onPosition(pos),
          err => {
            const msg = err && err.code === 1 ? '定位权限被拒绝，请在浏览器设置中允许位置访问' : '定位失败，请到室外或检查网络后重试';
            if (typeof self.onGeoError === 'function') self.onGeoError(msg);
            self.emit(msg);
          },
          { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
        );
      } catch (e) {
        this.emit('无法启动定位');
        return false;
      }
      this.emit();
      return true;
    },

    onPosition(pos) {
      if (this.status !== 'running' || !pos || !pos.coords) return;
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, t: Date.now() };
      if (!isFinite(p.lat) || !isFinite(p.lng)) return;
      // 距离：每 8 秒取一次定位点质心，用质心之间的位移累计，降低 GPS 抖动带来的虚增
      this._distanceBuf.push(p);
      while (this._distanceBuf.length > 1 && p.t - this._distanceBuf[0].t > 8000) this._distanceBuf.shift();
      if (!this.anchorCentroid) {
        this.anchorCentroid = centroid(this._distanceBuf);
        this.anchorTime = this.anchorCentroid.t;
      } else if (p.t - this.anchorTime >= 8000) {
        const c = centroid(this._distanceBuf);
        const dt = (p.t - this.anchorTime) / 1000;
        const d = distanceMeters(this.anchorCentroid, c);
        if (d <= 30 * dt && d >= 3) { // 8 秒至少移动 3m（约 0.38m/s）才算有效位移
          this.distance += d;
          this.anchorCentroid = c;
          this.anchorTime = c.t;
        } else if (d > 30 * dt || (d > 500 && dt <= 20)) {
          // 明显跳点：重置锚点但不计距离
          this.anchorCentroid = c;
          this.anchorTime = c.t;
        }
        // 静止抖动（不足 3m）保留旧锚点，不累计
      }
      this.points.push(p);
      this.lastPoint = p;
      this.renderTrack();
      this.emit();
    },

    pause() {
      if (this.status !== 'running') return false;
      this._accumulateElapsed();
      if (this.watchId !== null) { try { navigator.geolocation.clearWatch(this.watchId); } catch (e) {} }
      this.watchId = null;
      this._stopTick();
      this.anchor = null; // 暂停期间不累计位移，继续后重新设锚点
      this.anchorCentroid = null;
      this.anchorTime = null;
      this._distanceBuf = [];
      this.status = 'paused';
      this.emit();
      return true;
    },

    stop() {
      if (this.status === 'idle' || this.status === 'finished') return null;
      if (this.status === 'running') this._accumulateElapsed();
      if (this.watchId !== null) { try { navigator.geolocation.clearWatch(this.watchId); } catch (e) {} }
      this.watchId = null;
      this._stopTick();
      this.status = 'finished';
      const summary = this.snapshot();
      this.emit();
      return summary;
    },

    destroy() {
      if (this.watchId !== null) { try { navigator.geolocation.clearWatch(this.watchId); } catch (e) {} }
      this.watchId = null;
      this._stopTick();
      try {
        if (this.map) {
          if (this.polyline) this.map.remove(this.polyline);
          if (this.startMarker) this.map.remove(this.startMarker);
          if (this.endMarker) this.map.remove(this.endMarker);
          this.map.destroy();
        }
      } catch (e) {}
      this.map = null;
      this.polyline = null;
      this.startMarker = null;
      this.endMarker = null;
    }
  };

  global.BalanceMapTracker = Tracker;
  global.BalanceMapTracker.MODES = MODES;
  global.BalanceMapTracker.formatDuration = formatDuration;
})(window);
