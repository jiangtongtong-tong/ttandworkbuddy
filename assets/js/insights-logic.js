/**
 * balance · 数据洞察中心纯逻辑层
 * 不接触 DOM，仅对本地记录做统计、趋势、相关性与预测，全部为估算。
 */
(function (global) {
  'use strict';

  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round1(n) { return Math.round(n * 10) / 10; }
  function round2(n) { return Math.round(n * 100) / 100; }
  function num(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }

  /** 本地日期键（不依赖 UTC） */
  function dateKey(d) {
    const day = d instanceof Date ? d : new Date(d);
    return day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0');
  }
  function shiftDate(key, delta) {
    const parts = String(key).split('-').map(Number);
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + delta);
    return dateKey(d);
  }
  function lastNDays(endKey, n) {
    const result = [];
    for (let i = (n || 7) - 1; i >= 0; i--) result.push(shiftDate(endKey || dateKey(new Date()), -i));
    return result;
  }

  /** 按日期聚合摄入、消耗、饮水与体重 */
  function dailySeries(input) {
    const s = input || {};
    const days = lastNDays(s.endDate, clamp(Number(s.days) || 14, 3, 90));
    const foods = s.foods || [];
    const logs = s.logs || [];
    const waters = s.waters || [];
    const weights = s.weights || [];
    const map = {};
    for (const d of days) map[d] = { date: d, intake: 0, burn: 0, p: 0, c: 0, f: 0, fiber: 0, water: 0, weight: null, workouts: 0 };
    for (const e of foods) {
      const row = map[e.date];
      if (!row) continue;
      row.intake += num(e.kcal);
      row.p += num(e.p); row.c += num(e.c); row.f += num(e.f); row.fiber += num(e.fiber);
    }
    for (const e of logs) {
      const row = map[e.date];
      if (!row) continue;
      row.burn += num(e.kcal);
      if (e.type === 'sport' || e.kind === 'sport' || num(e.minutes) > 0) row.workouts++;
    }
    for (const e of waters) {
      const row = map[e.date];
      if (row) row.water += num(e.ml != null ? e.ml : e.amount);
    }
    for (const e of weights) {
      const key = e.date || (e.time ? String(e.time).slice(0, 10) : '');
      const row = map[key];
      if (row && num(e.weight) > 0) row.weight = num(e.weight);
    }
    return days.map(d => {
      const r = map[d];
      r.intake = Math.round(r.intake); r.burn = Math.round(r.burn);
      r.p = round1(r.p); r.c = round1(r.c); r.f = round1(r.f); r.fiber = round1(r.fiber);
      r.water = Math.round(r.water);
      r.net = r.intake - r.burn;
      return r;
    });
  }

  /** 简单移动平均 */
  function movingAverage(values, windowSize) {
    const w = clamp(Number(windowSize) || 3, 1, 30);
    const nums = (values || []).map(num);
    return nums.map((_, i) => {
      const from = Math.max(0, i - w + 1);
      const slice = nums.slice(from, i + 1);
      return round1(slice.reduce((a, b) => a + b, 0) / slice.length);
    });
  }

  /** 指数移动平均（半衰期按天） */
  function ema(values, halfLife) {
    const hl = clamp(Number(halfLife) || 7, 1, 60);
    const alpha = 1 - Math.pow(0.5, 1 / hl);
    let current = null;
    return (values || []).map(v => {
      const n = num(v);
      current = current === null ? n : (alpha * n + (1 - alpha) * current);
      return round1(current);
    });
  }

  /** 皮尔逊相关系数（样本不足返回 null） */
  function correlation(xs, ys) {
    const a = (xs || []).map(num), b = (ys || []).map(num);
    const n = Math.min(a.length, b.length);
    if (n < 3) return null;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += a[i]; sy += b[i]; }
    const mx = sx / n, my = sy / n;
    let cov = 0, vx = 0, vy = 0;
    for (let i = 0; i < n; i++) {
      const dx = a[i] - mx, dy = b[i] - my;
      cov += dx * dy; vx += dx * dx; vy += dy * dy;
    }
    if (vx === 0 || vy === 0) return null;
    return round2(cov / Math.sqrt(vx * vy));
  }

  /** 宏量营养供能占比 */
  function macroDistribution(entries) {
    let p = 0, c = 0, f = 0;
    for (const e of (entries || [])) { p += num(e.p); c += num(e.c); f += num(e.f); }
    const pk = p * 4, ck = c * 4, fk = f * 9, total = pk + ck + fk;
    return {
      proteinG: round1(p), carbG: round1(c), fatG: round1(f),
      proteinKcal: Math.round(pk), carbKcal: Math.round(ck), fatKcal: Math.round(fk),
      totalKcal: Math.round(total),
      proteinPct: total ? Math.round(pk / total * 100) : 0,
      carbPct: total ? Math.round(ck / total * 100) : 0,
      fatPct: total ? Math.round(fk / total * 100) : 0
    };
  }

  /** 运动类型分布 */
  function trainingDistribution(logs) {
    const map = {};
    for (const e of (logs || [])) {
      if (!(e.type === 'sport' || e.kind === 'sport' || num(e.minutes) > 0)) continue;
      const name = e.sport || e.category || e.name || e.typeLabel || e.typeId || '其他运动';
      if (!map[name]) map[name] = { name, sessions: 0, minutes: 0, kcal: 0, distance: 0 };
      map[name].sessions++;
      map[name].minutes += num(e.minutes);
      map[name].kcal += num(e.kcal);
      map[name].distance = round1(map[name].distance + num(e.distance));
    }
    return Object.keys(map).map(k => ({ ...map[k], kcal: Math.round(map[k].kcal) }))
      .sort((a, b) => b.kcal - a.kcal);
  }

  /** 目标达标率 */
  function goalAchievementRate(series, targetKcal, waterGoal) {
    const list = series || [];
    const daysWithFood = list.filter(d => d.intake > 0);
    const inRange = daysWithFood.filter(d => Math.abs(d.intake - (targetKcal || 1800)) <= (targetKcal || 1800) * 0.12);
    const waterDays = list.filter(d => d.water >= (waterGoal || 2000));
    return {
      trackedDays: daysWithFood.length,
      kcalOnTarget: inRange.length,
      kcalRate: daysWithFood.length ? Math.round(inRange.length / daysWithFood.length * 100) : 0,
      waterDays: waterDays.length,
      waterRate: list.length ? Math.round(waterDays.length / list.length * 100) : 0,
      deficitDays: daysWithFood.filter(d => d.net < 0).length,
      surplusDays: daysWithFood.filter(d => d.net > 0).length
    };
  }

  /** 异常日检测：暴食 / 极低摄入 / 缺乏饮水 / 高强度运动 */
  function detectAnomalies(series, targetKcal) {
    const goal = targetKcal || 1800;
    const out = [];
    for (const d of (series || [])) {
      if (d.intake > goal * 1.4 && d.intake > 0) out.push({ date: d.date, level: 'warn', text: '摄入 ' + d.intake + ' kcal，超过目标 40%' });
      if (d.intake > 0 && d.intake < goal * 0.55) out.push({ date: d.date, level: 'info', text: '摄入仅 ' + d.intake + ' kcal，注意别过度节食' });
      if (d.water > 0 && d.water < 800) out.push({ date: d.date, level: 'info', text: '饮水仅 ' + d.water + ' ml' });
      if (d.burn > 700) out.push({ date: d.date, level: 'good', text: '运动消耗 ' + d.burn + ' kcal，表现突出' });
    }
    return out.slice(-8);
  }

  /** 体重趋势与线性预测（需至少 3 个实测点） */
  function forecastWeight(weights, daysAhead) {
    const pts = (weights || []).filter(w => num(w.weight) > 0 && w.date)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (pts.length < 3) return { ready: false, reason: '至少记录 3 次体重后开启预测' };
    const n = pts.length;
    const xs = pts.map((_, i) => i);
    const ys = pts.map(w => num(w.weight));
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let cov = 0, vx = 0;
    for (let i = 0; i < n; i++) { cov += (xs[i] - mx) * (ys[i] - my); vx += Math.pow(xs[i] - mx, 2); }
    const slope = vx ? cov / vx : 0;
    const ahead = clamp(Number(daysAhead) || 14, 1, 90);
    const projected = round1(my + slope * (n - 1 + ahead));
    return {
      ready: true, samples: n, current: round1(ys[n - 1]),
      slopePerDay: round2(slope), trend: slope < -0.02 ? '下降' : (slope > 0.02 ? '上升' : '平稳'),
      daysAhead: ahead, projected,
      note: slope > 0.02 ? '按当前趋势体重略有上升，建议复核摄入与运动量。'
        : (slope < -0.02 ? '趋势健康，注意保证蛋白摄入与充足睡眠。' : '体重保持平稳，可继续当前节奏。')
    };
  }

  /** 综合健康评分（0–100，仅用于自我观察） */
  function healthScore(input) {
    const s = input || {};
    const series = s.series || [];
    const target = s.targetKcal || 1800;
    const waterGoal = s.waterGoal || 2000;
    const rate = goalAchievementRate(series, target, waterGoal);
    const macro = macroDistribution(s.foods || []);
    const training = trainingDistribution(s.logs || []);
    const proteinScore = clamp(Math.round(macro.proteinPct / 25 * 100), 0, 100);
    const fiberAvg = series.length ? series.reduce((a, d) => a + d.fiber, 0) / series.length : 0;
    const fiberScore = clamp(Math.round(fiberAvg / 25 * 100), 0, 100);
    const workoutScore = clamp(Math.round(training.length / Math.max(1, series.length / 4) * 100), 0, 100);
    const parts = [
      { name: '热量达标', score: rate.kcalRate, weight: 0.28 },
      { name: '饮水习惯', score: rate.waterRate, weight: 0.18 },
      { name: '蛋白结构', score: proteinScore, weight: 0.20 },
      { name: '膳食纤维', score: fiberScore, weight: 0.14 },
      { name: '运动频率', score: workoutScore, weight: 0.20 }
    ];
    const total = Math.round(parts.reduce((a, p) => a + p.score * p.weight, 0));
    return {
      total: clamp(total, 0, 100),
      grade: total >= 85 ? '优秀' : (total >= 70 ? '良好' : (total >= 50 ? '及格' : '待提升')),
      parts: parts.map(p => ({ ...p, score: Math.round(p.score) }))
    };
  }

  /** 周报文本与关键指标 */
  function weeklyReport(input) {
    const s = input || {};
    const series = (s.series || []).slice(-7);
    const totalIn = series.reduce((a, d) => a + d.intake, 0);
    const totalOut = series.reduce((a, d) => a + d.burn, 0);
    const water = series.reduce((a, d) => a + d.water, 0);
    const activeDays = series.filter(d => d.intake > 0).length;
    const avg = activeDays ? Math.round(totalIn / activeDays) : 0;
    const target = s.targetKcal || 1800;
    const score = healthScore(s);
    return {
      range: series.length ? series[0].date + ' ~ ' + series[series.length - 1].date : '暂无记录',
      days: series.length, activeDays,
      avgIntake: avg, totalBurn: totalOut, avgWater: series.length ? Math.round(water / series.length) : 0,
      avgDeficit: avg - target,
      score,
      advice: avg > target * 1.1 ? '本周平均摄入高于目标，建议减少高糖饮品或晚餐主食量。'
        : (avg < target * 0.8 ? '本周摄入偏低，注意蛋白与主食补充，避免代谢适应。'
          : '本周能量控制稳定，保持规律作息与力量训练即可。')
    };
  }

  /** 导出 CSV（带 BOM 便于 Excel 打开） */
  function exportCSV(series) {
    const head = '日期,摄入kcal,运动消耗kcal,净热量kcal,蛋白g,碳水g,脂肪g,纤维g,饮水ml,体重kg';
    const rows = (series || []).map(d => [
      d.date, d.intake, d.burn, d.net, d.p, d.c, d.f, d.fiber, d.water, d.weight == null ? '' : d.weight
    ].join(','));
    return '\uFEFF' + [head, ...rows].join('\n');
  }

  /** 导出可读报告文本 */
  function exportReportText(report, series) {
    const r = report || {};
    return [
      'balance · 健康数据周报',
      '统计区间：' + (r.range || '—'),
      '记录天数：' + (r.activeDays || 0) + ' / ' + (r.days || 0),
      '日均摄入：' + (r.avgIntake || 0) + ' kcal',
      '运动总消耗：' + (r.totalBurn || 0) + ' kcal',
      '日均饮水：' + (r.avgWater || 0) + ' ml',
      '健康评分：' + ((r.score || {}).total || 0) + ' / 100（' + ((r.score || {}).grade || '—') + '）',
      '建议：' + (r.advice || '—'),
      '',
      '每日明细：',
      ...(series || []).map(d => d.date + '  摄入 ' + d.intake + '  消耗 ' + d.burn + '  饮水 ' + d.water + '  体重 ' + (d.weight == null ? '—' : d.weight))
    ].join('\n');
  }

  global.BalanceInsightsLogic = {
    dateKey, shiftDate, lastNDays, dailySeries, movingAverage, ema, correlation,
    macroDistribution, trainingDistribution, goalAchievementRate, detectAnomalies,
    forecastWeight, healthScore, weeklyReport, exportCSV, exportReportText
  };
})(window);
