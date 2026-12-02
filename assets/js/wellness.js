/**
 * balance · 健康工具计算模块
 * 饮水统计、菜谱收藏/购物清单、每周报告均为纯前端能力。
 * 本模块只负责可复用的数据计算，不直接操作 DOM，方便独立测试。
 */
(function (global) {
  'use strict';

  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }
  function shiftDate(key, days) {
    const d = new Date(key + 'T12:00:00');
    d.setDate(d.getDate() + days);
    return dateKey(d);
  }
  function recentDates(end, count) {
    const dates = [];
    for (let i = count - 1; i >= 0; i--) dates.push(shiftDate(end, -i));
    return dates;
  }
  function round(value, digits) {
    const factor = Math.pow(10, digits || 0);
    return Math.round((Number(value) || 0) * factor) / factor;
  }
  function average(values) {
    return values.length ? round(values.reduce((sum, n) => sum + n, 0) / values.length, 1) : 0;
  }

  function waterSummary(entries, goal) {
    const list = entries || [];
    const total = list.reduce((sum, e) => sum + (Number(e.ml) || 0), 0);
    const target = Math.max(1, Number(goal) || 2000);
    return {
      total,
      goal: target,
      percent: Math.min(100, Math.round(total / target * 100)),
      remaining: Math.max(0, target - total),
      count: list.length
    };
  }

  /** 合并收藏/当前菜单里的食材，同名食材累加，忽略空名称与异常克数 */
  function aggregateIngredients(recipes) {
    const map = new Map();
    for (const recipe of recipes || []) {
      for (const item of recipe.items || []) {
        const name = String(item.food || '').trim();
        if (!name) continue;
        const grams = Math.max(0, Number(item.grams) || 0);
        const current = map.get(name);
        if (current) current.grams += grams;
        else map.set(name, { name, grams });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  function shoppingText(items) {
    return (items || []).map(i => '□ ' + i.name + ' ' + round(i.grams, 1) + 'g').join('\n');
  }

  /**
   * 汇总最近一周。未记录的饮食/运动按 0 计入日均；体重只平均有记录的天数。
   * 这样不会因为某天忘记账，就让整周报告消失。
   */
  function buildWeeklyReport(data, endDate) {
    const dates = recentDates(endDate || dateKey(new Date()), 7);
    const food = data.food || [];
    const logs = data.logs || [];
    const weights = data.weights || [];
    const water = data.water || [];
    const target = Math.max(0, Number(data.kcalGoal) || 0);
    const waterGoal = Math.max(1, Number(data.waterGoal) || 2000);
    const days = dates.map(date => {
      const intake = food.filter(e => e.date === date).reduce((s, e) => s + (Number(e.kcal) || 0), 0);
      const burn = logs.filter(e => e.date === date).reduce((s, e) => s + (Number(e.kcal) || 0), 0);
      const waterMl = water.filter(e => e.date === date).reduce((s, e) => s + (Number(e.ml) || 0), 0);
      const weightEntry = weights.find(e => e.date === date);
      return {
        date, intake, burn, net: intake - burn, waterMl,
        weight: weightEntry ? Number(weightEntry.weight) : null,
        energyTargetMet: target > 0 && intake > 0 && intake <= target + burn,
        waterTargetMet: waterMl >= waterGoal
      };
    });
    const recordedWeights = days.filter(d => d.weight != null).map(d => d.weight);
    const firstWeight = recordedWeights.length ? recordedWeights[0] : null;
    const lastWeight = recordedWeights.length ? recordedWeights[recordedWeights.length - 1] : null;
    const activeDays = days.filter(d => d.intake > 0 || d.burn > 0).length;
    return {
      start: dates[0], end: dates[dates.length - 1], days,
      summary: {
        avgIntake: average(days.map(d => d.intake)),
        avgBurn: average(days.map(d => d.burn)),
        totalBurn: days.reduce((s, d) => s + d.burn, 0),
        avgWater: average(days.map(d => d.waterMl)),
        activeDays,
        energyTargetDays: days.filter(d => d.energyTargetMet).length,
        waterTargetDays: days.filter(d => d.waterTargetMet).length,
        weightChange: firstWeight != null && lastWeight != null ? round(lastWeight - firstWeight, 1) : null
      }
    };
  }

  function reportInsight(report) {
    const s = report.summary;
    const notes = [];
    if (!s.activeDays) notes.push('本周还没有记录，先从一餐或一次运动开始吧。');
    else notes.push('本周有 ' + s.activeDays + ' 天留下了记录，连续记录比完美更重要。');
    if (s.energyTargetDays >= 4) notes.push('有 ' + s.energyTargetDays + ' 天守住热量目标，节奏保持得不错。');
    else if (s.energyTargetDays > 0) notes.push('有 ' + s.energyTargetDays + ' 天守住热量目标，下周再稳住一点。');
    if (s.waterTargetDays >= 4) notes.push('饮水达标 ' + s.waterTargetDays + ' 天，水分补充很稳定。');
    else notes.push('本周饮水达标 ' + s.waterTargetDays + ' 天，可以把水杯放在看得见的位置。');
    if (s.weightChange != null) {
      notes.push(s.weightChange < 0 ? '体重较周初下降 ' + Math.abs(s.weightChange) + ' kg，留意是否在正常速度内。'
        : s.weightChange > 0 ? '体重较周初上升 ' + s.weightChange + ' kg，可能受水分和盐分影响，不必焦虑。'
          : '周内体重基本持平，继续观察趋势。');
    } else notes.push('本周体重记录不足，暂时无法判断体重趋势。');
    return notes;
  }

  global.BalanceWellness = {
    pad2, dateKey, shiftDate, recentDates, round, average,
    waterSummary, aggregateIngredients, shoppingText, buildWeeklyReport, reportInsight
  };
})(window);
