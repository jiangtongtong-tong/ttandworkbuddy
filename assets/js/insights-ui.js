/**
 * balance · 数据洞察中心 UI（纯内联 SVG 图表，零依赖）
 * 依赖 insights-logic.js、store.js、app.js。
 */
(function (global) {
  'use strict';

  const L = () => global.BalanceInsightsLogic;
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;

  const state = { days: 14, bound: false };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(sel) { return document.querySelector(sel); }

  /** 折线 + 面积 SVG */
  function svgLineChart(series, options) {
    const o = options || {};
    const w = o.width || 620, h = o.height || 210;
    const pad = { l: 44, r: 16, t: 16, b: 28 };
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    const values = [];
    for (const s of series) for (const key of o.keys || []) if (Number.isFinite(s[key])) values.push(s[key]);
    if (o.reference) values.push(o.reference);
    const max = Math.max(10, ...values) * 1.1;
    const min = o.zeroBase ? 0 : Math.max(0, Math.min(...values) * 0.85);
    const x = i => pad.l + (series.length <= 1 ? iw / 2 : i * iw / (series.length - 1));
    const y = v => pad.t + ih - (v - min) / Math.max(1, max - min) * ih;
    const grid = [0, 0.25, 0.5, 0.75, 1].map(t => {
      const val = min + (max - min) * t, yy = y(val);
      return '<line x1="' + pad.l + '" y1="' + yy.toFixed(1) + '" x2="' + (w - pad.r) + '" y2="' + yy.toFixed(1) + '" stroke="var(--line)" stroke-dasharray="3 4" />' +
        '<text x="' + (pad.l - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--ink-3)">' + Math.round(val) + '</text>';
    }).join('');
    const ref = o.reference ? '<line x1="' + pad.l + '" y1="' + y(o.reference).toFixed(1) + '" x2="' + (w - pad.r) + '" y2="' + y(o.reference).toFixed(1) + '" stroke="var(--orange)" stroke-width="1.5" stroke-dasharray="6 4" />' : '';
    const paths = (o.keys || []).map((key, ki) => {
      const color = (o.colors || ['#30b26e', '#e07a3f', '#4f9ec4'])[ki] || '#30b26e';
      const pts = series.map((s, i) => x(i).toFixed(1) + ',' + y(s[key] || 0).toFixed(1));
      const area = o.area && ki === 0
        ? '<path d="M ' + x(0).toFixed(1) + ',' + (pad.t + ih) + ' L ' + pts.join(' L ') + ' L ' + x(series.length - 1).toFixed(1) + ',' + (pad.t + ih) + ' Z" fill="' + color + '" opacity=".10" />'
        : '';
      return area + '<polyline fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="' + pts.join(' ') + '" />' +
        series.map((s, i) => '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(s[key] || 0).toFixed(1) + '" r="2.6" fill="' + color + '"><title>' + esc(s.date) + ' ' + esc(o.labels && o.labels[ki] || key) + ' ' + (s[key] || 0) + '</title></circle>').join('');
    }).join('');
    const labels = series.map((s, i) => (series.length > 8 && i % 2 === 1) ? '' :
      '<text x="' + x(i).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle" font-size="9.5" fill="var(--ink-3)">' + esc(String(s.date).slice(5)) + '</text>').join('');
    return '<svg class="ins-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(o.title || '趋势图') + '">' + grid + ref + paths + labels + '</svg>';
  }

  /** 环形图 */
  function svgDonut(parts, options) {
    const o = options || {};
    const size = o.size || 170, r = size / 2 - 18, cx = size / 2, cy = size / 2;
    const total = parts.reduce((a, p) => a + p.value, 0) || 1;
    let angle = -Math.PI / 2;
    const rings = parts.map(p => {
      const sweep = p.value / total * Math.PI * 2;
      const x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
      angle += sweep;
      const x2 = cx + r * Math.cos(angle), y2 = cy + r * Math.sin(angle);
      const large = sweep > Math.PI ? 1 : 0;
      return '<path d="M ' + x1.toFixed(2) + ' ' + y1.toFixed(2) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + '" fill="none" stroke="' + p.color + '" stroke-width="18" stroke-linecap="butt"><title>' + esc(p.label) + ' ' + p.value + '</title></path>';
    }).join('');
    return '<svg class="ins-donut" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(o.title || '占比图') + '">' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="var(--bg-alt)" stroke-width="18" />' +
      rings +
      '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" font-size="24" font-weight="700" fill="var(--ink)">' + esc(o.center || '') + '</text>' +
      '<text x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle" font-size="10" fill="var(--ink-3)">' + esc(o.sub || '') + '</text>' +
    '</svg>';
  }

  /** 雷达图（健康评分分项） */
  function svgRadar(parts) {
    const size = 220, cx = 110, cy = 108, r = 72;
    const n = parts.length || 1;
    const pt = (i, ratio) => {
      const a = -Math.PI / 2 + i * Math.PI * 2 / n;
      return [cx + r * ratio * Math.cos(a), cy + r * ratio * Math.sin(a)];
    };
    const rings = [0.25, 0.5, 0.75, 1].map(t =>
      '<polygon points="' + parts.map((_, i) => pt(i, t).map(v => v.toFixed(1)).join(',')).join(' ') + '" fill="none" stroke="var(--line)" stroke-width="1" />').join('');
    const axes = parts.map((_, i) => {
      const [x, y] = pt(i, 1);
      return '<line x1="' + cx + '" y1="' + cy + '" x2="' + x.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="var(--line)" />';
    }).join('');
    const poly = '<polygon points="' + parts.map((p, i) => pt(i, Math.max(0.06, p.score / 100)).map(v => v.toFixed(1)).join(',')).join(' ') +
      '" fill="rgba(48,178,110,.22)" stroke="var(--green)" stroke-width="2" />';
    const texts = parts.map((p, i) => {
      const [x, y] = pt(i, 1.24);
      return '<text x="' + x.toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="middle" font-size="10" fill="var(--ink-2)">' + esc(p.name) + ' ' + p.score + '</text>';
    }).join('');
    return '<svg class="ins-radar" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="健康评分分项雷达图">' + rings + axes + poly + texts + '</svg>';
  }

  function collect() {
    const store = S();
    // 运动频率与训练分布按历史打卡统计，而非仅今日
    const logs = store && store.getLog ? store.getLog() : [];
    const foods = store && store.getFoodLog ? store.getFoodLog() : [];
    const waters = store && store.getWaterLog ? store.getWaterLog() : [];
    const weights = store && store.getWeights ? store.getWeights() : [];
    const plan = store && store.getPlan ? store.getPlan() : null;
    const target = (store && store.getKcalGoal && store.getKcalGoal()) || (plan && plan.target && plan.target.kcal) || 1800;
    const waterGoal = (store && store.getWaterGoal && store.getWaterGoal()) || 2000;
    const series = L().dailySeries({ days: state.days, foods, logs, waters, weights });
    return { store, logs, foods, waters, weights, target, waterGoal, series, plan };
  }

  function render() {
    const root = $('#insRoot');
    if (!root || !L || !L()) return;
    const d = collect();
    const lg = L();
    const score = lg.healthScore({ series: d.series, foods: d.foods, logs: d.logs, targetKcal: d.target, waterGoal: d.waterGoal });
    const rate = lg.goalAchievementRate(d.series, d.target, d.waterGoal);
    const macro = lg.macroDistribution(d.foods.filter(e => d.series.some(s => s.date === e.date)));
    const training = lg.trainingDistribution(d.logs);
    const anomalies = lg.detectAnomalies(d.series, d.target);
    const forecast = lg.forecastWeight(d.weights, 14);
    const report = lg.weeklyReport({ series: d.series, foods: d.foods, logs: d.logs, targetKcal: d.target, waterGoal: d.waterGoal });
    const corr = lg.correlation(d.series.map(s => s.water), d.series.map(s => s.intake));
    const weightPoints = d.series.map(s => s.weight).filter(w => w != null);
    const emaWeights = lg.ema(weightPoints, 7);
    const weightSeries = d.series.map((s, i) => ({ date: s.date, weight: s.weight != null ? s.weight : (emaWeights[i] != null ? emaWeights[i] : 0) }));

    root.innerHTML =
      '<div class="ins-hero"><div><p class="eyebrow">HEALTH INSIGHTS</p><h2>数据洞察中心</h2>' +
      '<p class="ins-muted">基于本机饮食、运动、饮水与体重记录生成趋势与建议；所有统计仅保存在本地，不上传。</p></div>' +
      '<div class="ins-range">' + [7, 14, 30].map(n => '<button type="button" class="ins-range-btn' + (state.days === n ? ' active' : '') + '" data-days="' + n + '">近 ' + n + ' 天</button>').join('') + '</div></div>' +
      '<div class="ins-top">' +
        '<div class="ins-card ins-score">' +
          '<div class="ins-card-head"><b>综合健康评分</b><small>自我观察参考</small></div>' +
          '<div class="ins-score-body">' + svgDonut([
            { label: '得分', value: score.total, color: 'var(--green)' },
            { label: '剩余', value: Math.max(0, 100 - score.total), color: 'var(--bg-alt)' }
          ], { center: score.total, sub: score.grade, title: '健康评分' }) +
          '<div class="ins-score-parts">' + score.parts.map(p =>
            '<div class="ins-part"><span>' + esc(p.name) + '</span><div class="ins-bar"><i style="width:' + p.score + '%"></i></div><b>' + p.score + '</b></div>').join('') +
          '</div></div>' +
        '</div>' +
        '<div class="ins-card ins-radar-card"><div class="ins-card-head"><b>五维能力雷达</b><small>热量 / 饮水 / 蛋白 / 纤维 / 运动</small></div>' +
          svgRadar(score.parts) + '</div>' +
        '<div class="ins-card ins-kpi"><div class="ins-card-head"><b>关键指标</b><small>近 ' + state.days + ' 天</small></div>' +
          '<div class="ins-kpi-grid">' +
            '<div><b>' + rate.kcalRate + '%</b><span>热量达标率</span></div>' +
            '<div><b>' + rate.waterRate + '%</b><span>饮水达标率</span></div>' +
            '<div><b>' + rate.deficitDays + ' / ' + rate.surplusDays + '</b><span>热量缺口 / 盈余天</span></div>' +
            '<div><b>' + (corr == null ? '—' : corr) + '</b><span>饮水与摄入相关性</span></div>' +
          '</div>' +
          '<p class="ins-muted">' + (corr == null ? '记录不少于 3 天后显示饮水与摄入的相关性。'
            : (corr < -0.3 ? '饮水较多时摄入偏低，符合饱腹感规律。' : (corr > 0.3 ? '饮水与摄入同步偏高，注意区分口渴与饥饿。' : '饮水与摄入相关性较弱，可继续保持稳定习惯。'))) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="ins-card"><div class="ins-card-head"><b>热量收支趋势</b><small>摄入 / 运动消耗 / 目标线 ' + d.target + ' kcal</small></div>' +
        '<div class="ins-legend"><span><i style="background:#30b26e"></i>摄入</span><span><i style="background:#e07a3f"></i>运动消耗</span><span><i style="background:var(--orange);height:0;border-top:2px dashed var(--orange)"></i>目标</span></div>' +
        svgLineChart(d.series, { keys: ['intake', 'burn'], colors: ['#30b26e', '#e07a3f'], reference: d.target, zeroBase: true, area: true, title: '热量收支趋势图' }) +
      '</div>' +
      '<div class="ins-two">' +
        '<div class="ins-card"><div class="ins-card-head"><b>宏量营养供能占比</b><small>按已记录饮食汇总</small></div>' +
          '<div class="ins-donut-row">' + svgDonut([
            { label: '蛋白', value: macro.proteinPct, color: '#4f9ec4' },
            { label: '碳水', value: macro.carbPct, color: '#d3a05b' },
            { label: '脂肪', value: macro.fatPct, color: '#e07a5f' }
          ], { center: macro.proteinPct + '%', sub: '蛋白占比', title: '宏量营养占比' }) +
          '<div class="ins-macro-legend">' +
            '<div><i style="background:#4f9ec4"></i>蛋白 ' + macro.proteinPct + '% <small>' + macro.proteinG + ' g</small></div>' +
            '<div><i style="background:#d3a05b"></i>碳水 ' + macro.carbPct + '% <small>' + macro.carbG + ' g</small></div>' +
            '<div><i style="background:#e07a5f"></i>脂肪 ' + macro.fatPct + '% <small>' + macro.fatG + ' g</small></div>' +
          '</div></div>' +
        '</div>' +
        '<div class="ins-card"><div class="ins-card-head"><b>体重趋势与预测</b><small>EMA 7 天平滑</small></div>' +
          (weightPoints.length >= 2
            ? svgLineChart(weightSeries, { keys: ['weight'], colors: ['#8a6bd1'], title: '体重趋势' })
            : '<p class="ins-muted">记录至少 2 次体重即可绘制趋势曲线。</p>') +
          '<p class="ins-muted">' + (forecast.ready
            ? '当前 ' + forecast.current + ' kg，日均 ' + (forecast.slopePerDay > 0 ? '+' : '') + forecast.slopePerDay + ' kg（' + forecast.trend + '）；' + forecast.daysAhead + ' 天后预计 ' + forecast.projected + ' kg。' + forecast.note
            : forecast.reason) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="ins-two">' +
        '<div class="ins-card"><div class="ins-card-head"><b>运动分布</b><small>按消耗排序</small></div>' +
          (training.length
            ? '<div class="ins-train-list">' + training.slice(0, 6).map(t =>
              '<div class="ins-train-row"><span>' + esc(t.name) + '</span><div class="ins-bar"><i style="width:' + Math.min(100, Math.round(t.kcal / Math.max(1, training[0].kcal) * 100)) + '%"></i></div><b>' + t.kcal + ' kcal</b><small>' + t.sessions + ' 次 · ' + t.minutes + ' 分</small></div>').join('') + '</div>'
            : '<p class="ins-muted">暂无运动记录，去运动打卡或训练计划页开始吧。</p>') +
        '</div>' +
        '<div class="ins-card"><div class="ins-card-head"><b>异常与亮点</b><small>自动识别</small></div>' +
          (anomalies.length ? '<ul class="ins-anomalies">' + anomalies.map(a =>
            '<li class="' + esc(a.level) + '"><b>' + esc(a.date) + '</b> ' + esc(a.text) + '</li>').join('') + '</ul>'
            : '<p class="ins-muted">当前窗口内没有明显异常，节奏很稳。</p>') +
        '</div>' +
      '</div>' +
      '<div class="ins-card"><div class="ins-card-head"><b>本周健康报告</b><small>' + esc(report.range) + '</small></div>' +
        '<div class="ins-report">' +
          '<div class="ins-report-metrics"><span>日均摄入 <b>' + report.avgIntake + ' kcal</b></span><span>运动总消耗 <b>' + report.totalBurn + ' kcal</b></span><span>日均饮水 <b>' + report.avgWater + ' ml</b></span><span>记录天数 <b>' + report.activeDays + '/' + report.days + '</b></span></div>' +
          '<p>' + esc(report.advice) + '</p>' +
          '<div class="ins-export"><button type="button" data-act="export-csv">导出 CSV</button><button type="button" data-act="export-txt">导出报告文本</button></div>' +
        '</div>' +
      '</div>' +
      '<div id="insAchievements"></div>';

    if (global.BalanceAchievements && global.BalanceAchievements.render) global.BalanceAchievements.render();
  }

  function download(name, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    const root = $('#insRoot');
    if (!root) return;
    root.addEventListener('click', e => {
      const btn = e.target.closest('[data-days]');
      if (btn) { state.days = Number(btn.getAttribute('data-days')); render(); return; }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const d = collect();
      const report = L().weeklyReport({ series: d.series, foods: d.foods, logs: d.logs, targetKcal: d.target, waterGoal: d.waterGoal });
      if (act.getAttribute('data-act') === 'export-csv') download('balance-insights.csv', L().exportCSV(d.series), 'text/csv;charset=utf-8');
      if (act.getAttribute('data-act') === 'export-txt') download('balance-weekly-report.txt', L().exportReportText(report, d.series));
    });
  }

  function boot() {
    bind();
    const app = A();
    if (!app || app.__insightsBound) { render(); return; }
    app.__insightsBound = true;
    const orig = app.goPage;
    app.goPage = function (id, push) {
      const result = orig.call(this, id, push);
      if (id === 'insights') render();
      return result;
    };
    if ((location.hash || '').slice(1) === 'insights') render();
  }

  global.BalanceInsightsUI = { state, render, bind, svgLineChart, svgDonut, svgRadar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
