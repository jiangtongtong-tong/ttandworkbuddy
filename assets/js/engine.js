/**
 * balance · 智能引擎
 * 基于营养学公式与规则，生成个性化计划、菜谱、运动方案，并估算热量。
 * 说明：这是本地规则引擎（无需联网/密钥），给出的是科学估算而非医疗诊断。
 */
(function (global) {
  'use strict';

  const { FOODS, RECIPE_TEMPLATES, EXERCISES, BODY_PARTS, HEALTH_RULES, ALLERGEN_RULES, ROLES } = global.BalanceData;
  /** 内置食物 + 当前用户自定义食物（仅用于查询/估算，菜谱模板仍只用内置 id） */
  function allFoods() {
    const custom = global.BalanceStore && typeof global.BalanceStore.getCustomFoods === 'function'
      ? (global.BalanceStore.getCustomFoods() || []) : [];
    return FOODS.concat(custom);
  }
  const foodById = id => allFoods().find(f => f.id === id);

  /** 汇总不可放宽的忌口：用户在界面选择的疾病忌口与过敏原（健康安全硬约束） */
  function collectHardAvoidIds(p) {
    const avoid = new Set();
    (p.conditions || []).forEach(c => {
      const rule = HEALTH_RULES[c];
      if (rule) rule.avoid.forEach(id => avoid.add(id));
    });
    (p.allergies || []).forEach(a => {
      const rule = ALLERGEN_RULES[a];
      if (rule) rule.avoid.forEach(id => avoid.add(id));
    });
    return avoid;
  }

  /** 汇总饮食偏好（素食 / 清真）：无可用菜谱时可以放宽，但不可放宽健康硬约束 */
  function collectDietAvoidIds(p) {
    const avoid = new Set();
    if (p.diet === 'vegetarian') FOODS.forEach(f => {
      if (f.cat === 'protein' && !f.plant) avoid.add(f.id);
    });
    if (p.diet === 'halal') avoid.add('pork_lean');
    return avoid;
  }

  /** 汇总个人所有的忌口食物 id（健康状况 + 过敏原 + 饮食偏好） */
  function collectAvoidIds(p) {
    const avoid = collectHardAvoidIds(p);
    collectDietAvoidIds(p).forEach(id => avoid.add(id));
    return avoid;
  }

  /** 该菜谱模板是否含忌口食材 */
  function recipeHasAvoid(recipe, avoid) {
    return recipe.items.some(i => avoid.has(i.food));
  }

  const ACTIVITY = {
    low: { label: '久坐（几乎不运动）', factor: 1.2 },
    light: { label: '轻度活动（每周1-3次）', factor: 1.375 },
    moderate: { label: '中度活动（每周3-5次）', factor: 1.55 },
    active: { label: '高强度（每周6-7次）', factor: 1.725 }
  };

  const GOAL_LABEL = { lose: '减脂', gain: '增肌增重', maintain: '保持塑形' };
  const DIET_LABEL = { normal: '不忌口', vegetarian: '素食', lowcarb: '低碳水', halal: '清真/不吃猪肉' };

  // 安全护栏：1kg 脂肪约 7700 kcal；每周减重不超过 1% 体重、增重不超过 0.5% 体重
  const KCAL_PER_KG = 7700;
  const MIN_KCAL = { female: 1200, male: 1500 };
  const MAX_WEEKLY_LOSS_PCT = 1.0;
  const MAX_WEEKLY_GAIN_PCT = 0.5;

  function r2(value, digits) {
    const factor = Math.pow(10, digits || 0);
    return Math.round((Number(value) || 0) * factor) / factor;
  }

  /** Mifflin-St Jeor 公式计算基础代谢 */
  function calcBMR({ gender, weight, height, age }) {
    const base = 10 * weight + 6.25 * height - 5 * age;
    return Math.round(gender === 'female' ? base - 161 : base + 5);
  }

  /** 计算热量安全下限与速率上限，防止小基数用户被算出过度节食的目标 */
  function kcalGuardrails(p, bmr, tdee) {
    const weight = Math.max(0, Number(p.weight) || 0);
    const minSafeKcal = Math.max(
      MIN_KCAL[p.gender === 'female' ? 'female' : 'male'],
      Math.round(bmr * 0.9)
    );
    const maxDeficit = Math.round(weight * MAX_WEEKLY_LOSS_PCT / 100 * KCAL_PER_KG / 7);
    const maxSurplus = Math.round(weight * MAX_WEEKLY_GAIN_PCT / 100 * KCAL_PER_KG / 7);
    return {
      floor: Math.min(minSafeKcal, tdee),
      ceil: tdee + maxSurplus,
      minSafeKcal, maxDeficit, maxSurplus
    };
  }

  /** 计算每日总消耗 TDEE 与目标热量/宏量营养素（含安全护栏） */
  function calcTarget(p) {
    const bmr = calcBMR(p);
    const factor = (ACTIVITY[p.activity] || ACTIVITY.light).factor;
    const tdee = Math.round(bmr * factor);
    let rawKcal = tdee;
    if (p.goal === 'lose') rawKcal = Math.round(tdee * 0.8);       // 约 20% 热量缺口
    if (p.goal === 'gain') rawKcal = Math.round(tdee * 1.12);      // 约 12% 热量盈余
    const guard = kcalGuardrails(p, bmr, tdee);
    const kcal = clamp(rawKcal, guard.floor, guard.ceil);
    const safety = {
      minSafeKcal: guard.minSafeKcal,
      maxDeficit: guard.maxDeficit,
      maxSurplus: guard.maxSurplus,
      clamped: kcal !== rawKcal,
      reason: kcal > rawKcal ? '按基础代谢与最低安全摄入下限上调，避免过度节食'
        : kcal < rawKcal ? '按每周体重变化上限下调，避免速度过快' : ''
    };

    // 蛋白质：减脂/增肌偏高，保持居中
    const proteinPerKg = p.goal === 'maintain' ? 1.4 : 1.8;
    const protein = Math.round((Number(p.weight) || 0) * proteinPerKg);
    const fat = Math.round(kcal * 0.28 / 9);
    const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    return { bmr, tdee, kcal, protein, fat, carbs, safety };
  }

  /** 生成一周个性化计划 */
  function buildPlan(p) {
    const t = calcTarget(p);
    const tips = [];
    if (p.goal === 'lose') {
      tips.push('每日保持约 20% 热量缺口，每周减重 0.5-1kg 较为健康可持续。');
      tips.push('蛋白质优先，帮助保留肌肉、增强饱腹感。');
      tips.push('保证 7-8 小时睡眠，睡眠不足会影响食欲激素。');
    } else if (p.goal === 'gain') {
      tips.push('每日约 12% 热量盈余，配合力量训练才能长肌肉而非单纯长脂肪。');
      tips.push('蛋白质分 3-4 餐摄入，每餐 25-40g 吸收更佳。');
      tips.push('训练后 1 小时内补充碳水与蛋白质，促进恢复。');
    } else {
      tips.push('热量维持平衡，重点提升饮食质量与身体成分。');
      tips.push('规律作息与多样化训练是长期塑形的关键。');
    }
    tips.push('每天饮水约 ' + (p.weight * 35 / 1000).toFixed(1) + 'L，分次小口饮用。');

    // 安全护栏触发时明确告知用户，不静默改目标
    if (t.safety && t.safety.clamped) {
      tips.push('【安全提示】' + t.safety.reason + '，每日目标已调整为 ' + t.kcal + ' kcal。');
    }

    // 身份 / 做饭条件提醒
    const role = ROLES[p.role] || ROLES.office;
    tips.push('【' + role.label + '】' + role.desc);

    // 健康状况的针对性提醒
    (p.conditions || []).forEach(c => {
      const rule = HEALTH_RULES[c];
      if (rule) tips.push('【' + rule.label + '】' + rule.tip);
    });
    if ((p.allergies || []).length) {
      const names = p.allergies.map(a => (ALLERGEN_RULES[a] || {}).label).filter(Boolean);
      if (names.length) tips.push('【过敏规避】菜谱已自动排除含' + names.join('、') + '的食材，点开菜谱可核对具体用料。');
    }

    const weekly = [];
    const week = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const focus = p.goal === 'lose'
      ? ['有氧+核心', '力量(下肢)', '有氧(中低强度)', '力量(上肢)', '有氧+拉伸', '户外快走/骑行', '瑜伽恢复']
      : ['力量(胸肩)', '力量(背手臂)', '休息/有氧', '力量(下肢)', '力量(核心)', '有氧(中强度)', '拉伸恢复'];
    week.forEach((d, i) => weekly.push({ day: d, focus: focus[i] }));

    // —— 丰富版指标 ——
    const h = p.height / 100;
    const bmi = p.weight / (h * h);
    let bmiCategory = '正常范围';
    if (bmi < 18.5) bmiCategory = '偏瘦';
    else if (bmi < 24) bmiCategory = '正常范围';
    else if (bmi < 28) bmiCategory = '超重';
    else bmiCategory = '肥胖';
    // 中国成人健康体重区间 BMI 18.5–23.9
    const healthyLo = (18.5 * h * h).toFixed(1);
    const healthyHi = (23.9 * h * h).toFixed(1);

    // 三大营养素供能占比（4/4/9）
    const pk = t.protein * 4, cc = t.carbs * 4, fk = t.fat * 9;
    const kcalSum = Math.max(1, pk + cc + fk);
    const macroRatio = {
      protein: Math.round(pk / kcalSum * 100),
      carbs: Math.round(cc / kcalSum * 100),
      fat: Math.round(fk / kcalSum * 100)
    };
    // 三餐 + 加餐热量分配
    const mealSplit = [
      { name: '早餐', kcal: Math.round(t.kcal * 0.25), pct: 25 },
      { name: '午餐', kcal: Math.round(t.kcal * 0.32), pct: 32 },
      { name: '晚餐', kcal: Math.round(t.kcal * 0.28), pct: 28 },
      { name: '加餐', kcal: Math.round(t.kcal * 0.15), pct: 15 }
    ];
    const waterMl = Math.round(p.weight * 35 / 100) * 100;
    const weeklyDelta = t.tdee - t.kcal; // 正=缺口，负=盈余
    const estWeeklyKg = Math.abs(weeklyDelta) * 7 / 7700; // 7700 kcal ≈ 1kg 脂肪
    const activityFactor = (ACTIVITY[p.activity] || ACTIVITY.light);

    return {
      createdAt: Date.now(),
      profile: p,
      target: t,
      weekly,
      tips,
      detail: {
        bmiValue: Number(bmi.toFixed(1)),
        bmiCategory,
        healthyLo, healthyHi,
        macroRatio,
        mealSplit,
        waterMl,
        weeklyDelta: Math.round(weeklyDelta),
        estWeeklyKg: Number(estWeeklyKg.toFixed(2)),
        activityFactor: activityFactor.factor,
        activityLabel: activityFactor.label,
        dietLabel: DIET_LABEL[p.diet] || DIET_LABEL.normal
      },
      summary: {
        goal: GOAL_LABEL[p.goal] || '健康',
        bmi: Number(bmi.toFixed(1)),
        role: (ROLES[p.role] || ROLES.office).label,
        conditions: (p.conditions || []).map(c => (HEALTH_RULES[c] || {}).label).filter(Boolean),
        allergies: (p.allergies || []).map(a => (ALLERGEN_RULES[a] || {}).label).filter(Boolean),
        avoidCount: collectAvoidIds(p).size
      }
    };
  }

  /** 按目标热量生成一天菜谱（早/午/晚/加餐） */
  function generateDayMenu(profile, targetKcal) {
    const kcal = targetKcal || calcTarget(profile).kcal;
    const avoid = collectAvoidIds(profile);
    const hardAvoid = collectHardAvoidIds(profile);   // 过敏 / 疾病忌口，绝不放宽

    // 1) 严格过滤：过敏/疾病忌口 + 饮食偏好
    let pool = RECIPE_TEMPLATES.filter(r => !recipeHasAvoid(r, avoid));
    // 2) 候选不足时只放宽饮食偏好，不放宽过敏与疾病忌口
    if (pool.length < 2 && collectDietAvoidIds(profile).size) {
      pool = RECIPE_TEMPLATES.filter(r => !recipeHasAvoid(r, hardAvoid));
    }
    // 3) 仍无安全菜谱时返回空菜单，由界面提示用户减少忌口；绝不返回致敏食材
    if (!pool.length) return [];
    // 去重
    const seen = new Set();
    pool = pool.filter(r => !seen.has(r.id) && seen.add(r.id));

    const role = ROLES[profile.role] || ROLES.office;
    const canCook = role.canCook;                 // 上班族/居家 → 可自己做饭 → 丰盛
    const meals = ['早餐', '午餐', '晚餐', '加餐'];
    const ratio = canCook ? [0.25, 0.33, 0.30, 0.12] : [0.26, 0.32, 0.29, 0.13];
    // 可自己做饭时，正餐额外加一份配菜（从忌口外的蔬果/蛋白里挑），让菜谱更丰盛
    const ADDONS = ['avocado', 'tomato', 'spinach', 'broccoli', 'egg', 'blueberry', 'almond', 'carrot'];

    const used = new Set();
    const result = [];

    meals.forEach((meal, idx) => {
      let candidates = pool.filter(r => r.meal === meal && !used.has(r.id));
      if (!candidates.length) candidates = pool.filter(r => !used.has(r.id));
      if (!candidates.length) candidates = pool;
      const recipe = candidates[Math.floor(Math.random() * candidates.length)];
      used.add(recipe.id);

      const baseKcal = recipeKcal(recipe);
      const targetMealKcal = kcal * ratio[idx];
      // 可自己做饭的正餐允许更充足的份量（上限更高）
      const maxScale = canCook && (meal === '午餐' || meal === '晚餐') ? 2.0 : 1.7;
      const scale = clamp(baseKcal > 0 ? targetMealKcal / baseKcal : 1, 0.6, maxScale);

      const items = recipe.items.map(i => {
        const f = foodById(i.food);
        return { food: f.name, grams: Math.round(i.g * scale) };
      });

      // 丰盛加料：可做饭的正餐追加 1 份安全配菜
      if (canCook && (meal === '午餐' || meal === '晚餐')) {
        const safeAddons = ADDONS.filter(id => !avoid.has(id) && !recipe.items.some(i => i.food === id));
        if (safeAddons.length) {
          const pick = safeAddons[Math.floor(Math.random() * safeAddons.length)];
          const f = foodById(pick);
          items.push({ food: f.name, grams: f.cat === 'fat' ? 10 : 60 });
        }
      }

      const tags = recipe.tags.slice();
      if (canCook && (meal === '午餐' || meal === '晚餐')) tags.push('丰盛加餐');
      if (profile.role === 'student') tags.push('食堂友好');

      // 实际热量按最终食材重新计算，保证显示与用料一致
      const finalKcal = Math.round(items.reduce((s, it) => {
        const f = allFoods().find(x => x.name === it.food);
        return s + (f ? f.kcal * it.grams / 100 : 0);
      }, 0));

      result.push({
        meal, name: recipe.name, tags, steps: recipe.steps,
        items, kcal: finalKcal
      });
    });
    return result;
  }

  /** 计算一个菜谱模板的总热量 */
  function recipeKcal(recipe) {
    return recipe.items.reduce((sum, i) => {
      const f = foodById(i.food);
      return sum + (f ? f.kcal * i.g / 100 : 0);
    }, 0);
  }

  /** 根据食物选择估算一餐热量 */
  function estimateMeal(items) {
    let kcal = 0, p = 0, c = 0, f = 0;
    items.forEach(i => {
      const food = foodById(i.food) || allFoods().find(x => x.name === i.food);
      if (!food) return;
      const ratio = i.g / 100;
      kcal += food.kcal * ratio;
      p += food.p * ratio; c += food.c * ratio; f += food.f * ratio;
    });
    return { kcal: Math.round(kcal), p: Math.round(p), c: Math.round(c), f: Math.round(f) };
  }

  /**
   * "拍照识别"的本地模拟：根据图片主色调/明暗，推测可能的餐食类型并给出候选食物。
   * 这是启发式演示：真实图像识别需接入 AI 视觉模型。返回一组可编辑的识别结果。
   */
  function detectFoodsFromImage(imageStats) {
    const { brightness = 0.5, green = 0.5, warm = 0.5 } = imageStats || {};
    let picks;
    if (green > 0.52) {
      // 偏绿 → 蔬果沙拉类
      picks = [
        { food: 'spinach', g: 80 }, { food: 'chicken_breast', g: 120 },
        { food: 'avocado', g: 50 }, { food: 'tomato', g: 80 }
      ];
    } else if (warm > 0.55 && brightness < 0.6) {
      // 暖色偏暗 → 主食/肉类
      picks = [
        { food: 'rice', g: 150 }, { food: 'beef_lean', g: 120 },
        { food: 'broccoli', g: 100 }, { food: 'olive_oil', g: 8 }
      ];
    } else if (brightness > 0.62) {
      // 明亮 → 早餐/乳制品
      picks = [
        { food: 'greek_yogurt', g: 150 }, { food: 'oats', g: 40 },
        { food: 'blueberry', g: 60 }, { food: 'almond', g: 12 }
      ];
    } else {
      picks = [
        { food: 'quinoa', g: 120 }, { food: 'salmon', g: 120 },
        { food: 'broccoli', g: 100 }, { food: 'olive_oil', g: 8 }
      ];
    }
    return picks.map(i => ({ ...i, name: foodById(i.food).name }));
  }

  /** 分析图片主色调（在 canvas 上采样） */
  function analyzeImage(img) {
    try {
      const canvas = document.createElement('canvas');
      const size = 64;
      canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < data.length; i += 16) {
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
      r /= n; g /= n; b /= n;
      const brightness = (r + g + b) / (3 * 255);
      const green = g / (r + g + b + 1);
      const warm = (r - b + 255) / 510;
      return { brightness, green, warm };
    } catch (e) {
      return { brightness: 0.5, green: 0.5, warm: 0.5 };
    }
  }

  /** 生成运动方案（一周安排 + 单次消耗估算） */
  function buildExercise(profile, days, minutes, equip) {
    const t = calcTarget(profile);
    let pool = EXERCISES.slice();
    if (equip === 'none') pool = pool.filter(e => e.equip === '无需器械' || e.equip === '瑜伽垫');
    else if (equip === 'gym') pool = pool.filter(e => e.equip !== '无需器械' || e.name !== '跳绳');

    const wantType = profile.goal === 'lose' ? ['有氧', '高强度'] :
      profile.goal === 'gain' ? ['力量'] : ['力量', '有氧', '柔韧'];
    pool.sort((a, b) => {
      const pa = wantType.includes(a.type) ? 0 : 1;
      const pb = wantType.includes(b.type) ? 0 : 1;
      return pa - pb;
    });

    const schedule = [];
    const week = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const selectedDays = week.slice(0, Math.min(days, 7));
    selectedDays.forEach((d, i) => {
      const ex = pool[i % pool.length];
      // 消耗 = MET × 体重(kg) × 时长(小时)
      const burn = Math.round(ex.met * profile.weight * (minutes / 60));
      schedule.push({ day: d, name: ex.name, type: ex.type, level: ex.level, minutes, burn, desc: ex.desc });
    });
    const totalBurn = schedule.reduce((s, x) => s + x.burn, 0);
    return { schedule, totalBurn, days, minutes, weeklyKcal: t.kcal };
  }

  /** 器械是否可用：none=徒手/瑜伽垫，home=不含泳池与大型器械，gym=全部 */
  function equipAllowed(equip, available) {
    if (!available || available === 'any') return true;
    if (available === 'none') return equip === '无需器械' || equip === '瑜伽垫';
    if (available === 'home') return equip !== '健身房' && equip !== '泳池' && equip !== '自行车';
    return true;
  }

  const LEVEL_ORDER = { '低': 0, '中': 1, '高': 2 };

  /** 瘦局部：严格按部位与器械筛选，绝不推荐不练该部位或需要用户没有的器械的动作 */
  function recommendLocal(part, equip, count) {
    const limit = Math.max(3, Math.min(8, Number(count) || 5));
    const pool = EXERCISES.filter(e => (e.parts || []).indexOf(part) >= 0);
    if (!pool.length) return [];
    const list = pool.filter(e => equipAllowed(e.equip, equip));
    list.sort((a, b) => {
      const pa = a.primary === part ? 0 : 1, pb = b.primary === part ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const la = LEVEL_ORDER[a.level] == null ? 1 : LEVEL_ORDER[a.level];
      const lb = LEVEL_ORDER[b.level] == null ? 1 : LEVEL_ORDER[b.level];
      if (la !== lb) return la - lb;
      return b.met - a.met;
    });
    return list.slice(0, limit).map(e => ({
      id: e.id, name: e.name, desc: e.desc, type: e.type, level: e.level,
      met: e.met, equip: e.equip, parts: e.parts,
      sets: e.sets || '3 组 × 12 次',
      tip: e.tip || '动作标准优先，宁可少做也别借力代偿。'
    }));
  }

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  /* ---------- 趋势与自适应目标（对标成熟平台的周检查能力） ---------- */

  /** 本地日期键加减天数，仅用整数年/月/日计算，避免 UTC 造成日期偏移 */
  function shiftLocalDay(key, days) {
    const p = String(key).split('-').map(Number);
    const d = new Date(p[0], p[1] - 1, p[2] + days, 12, 0, 0);
    return localDay(d);
  }

  /** 两个本地日期键之间的天数差（仅用于计算间隔，不用于取当天日期） */
  function dayDiff(a, b) {
    const pa = String(a).split('-').map(Number);
    const pb = String(b).split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  /**
   * 时间加权 EMA 体重趋势：削弱水分波动，输出平滑曲线、近 14 天周变化率与目标 ETA。
   * 纯函数；记录不足或非法输入时返回 ready:false，不抛异常。
   */
  function weightTrend(weights, options) {
    const opts = options || {};
    const halfLife = Math.max(1, Number(opts.halfLifeDays) || 7);
    const list = (Array.isArray(weights) ? weights : [])
      .filter(w => w && /^\d{4}-\d{2}-\d{2}$/.test(String(w.date)) &&
        Number(w.weight) >= 20 && Number(w.weight) <= 300)
      .slice()
      .sort((a, b) => String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : 0);
    // 同日去重，保留最后一条
    const unique = [];
    list.forEach(w => {
      if (unique.length && unique[unique.length - 1].date === w.date) unique[unique.length - 1] = w;
      else unique.push(w);
    });
    if (unique.length < 2) {
      return { ready: false, points: [], ema: null, weeklyRateKg: 0, etaDays: null, reason: '至少需要 2 条体重记录' };
    }
    const points = [];
    let ema = Number(unique[0].weight);
    points.push({ date: unique[0].date, weight: ema, ema: r2(ema, 2) });
    for (let i = 1; i < unique.length; i++) {
      const gap = Math.max(1, dayDiff(unique[i - 1].date, unique[i].date));
      const alpha = 1 - Math.pow(0.5, gap / halfLife); // 间隔越久，新称重权重越高
      ema = alpha * Number(unique[i].weight) + (1 - alpha) * ema;
      points.push({ date: unique[i].date, weight: Number(unique[i].weight), ema: r2(ema, 2) });
    }
    const end = unique[unique.length - 1].date;
    // 以 14 天前的平滑值作为参照；不足 14 天则用首点
    let ref = points[0];
    for (let i = points.length - 1; i >= 0; i--) {
      if (dayDiff(points[i].date, end) >= 14) { ref = points[i]; break; }
    }
    const span = Math.max(1, dayDiff(ref.date, end));
    const weeklyRateKg = r2((ema - ref.ema) / span * 7, 2);
    const goalKg = Number(opts.goalKg);
    let etaDays = null;
    if (Number.isFinite(goalKg) && goalKg >= 20 && goalKg <= 300 &&
        (goalKg - ema) * weeklyRateKg > 0 && Math.abs(weeklyRateKg) >= 0.05) {
      etaDays = Math.min(365, Math.ceil(Math.abs(goalKg - ema) / Math.abs(weeklyRateKg) * 7));
    }
    return {
      ready: true, points, ema: r2(ema, 2),
      first: points[0].weight, last: points[points.length - 1].weight,
      weeklyRateKg, etaDays,
      spanDays: dayDiff(unique[0].date, end),
      confidence: span >= 14 ? 'normal' : 'low'
    };
  }

  /**
   * 自适应 TDEE 周检查：以能量平衡 + EMA 体重变化率估算实测消耗，并温和给出目标建议。
   * 口径与 calcTarget.tdee 对齐（不含额外运动打卡消耗），因此平均运动量会被扣除。
   */
  function calcAdaptiveTarget(input) {
    const src = input || {};
    const profile = src.profile || {};
    const windowDays = Math.max(7, Math.min(60, Number(src.windowDays) || 21));
    const endKey = src.now != null ? localDay(new Date(src.now)) : localDay(new Date());
    const startKey = shiftLocalDay(endKey, -(windowDays - 1));
    const inWindow = list => (Array.isArray(list) ? list : [])
      .filter(e => e && e.date >= startKey && e.date <= endKey);
    const food = inWindow(src.foodLog);
    const logs = inWindow(src.logs);
    const weights = inWindow(src.weights);

    const intakeByDate = new Map();
    food.forEach(e => {
      const k = String(e.date).slice(0, 10);
      intakeByDate.set(k, (intakeByDate.get(k) || 0) + (Number(e.kcal) || 0));
    });
    const burnByDate = new Map();
    logs.forEach(e => {
      const k = String(e.date).slice(0, 10);
      burnByDate.set(k, (burnByDate.get(k) || 0) + (Number(e.kcal) || 0));
    });
    const loggedDays = intakeByDate.size;
    const trend = weightTrend(weights, { halfLifeDays: 7 });
    if (loggedDays < 7) return { ready: false, reason: '近 ' + windowDays + ' 天饮食记录不足 7 天' };
    if (!trend.ready || trend.spanDays < 10) return { ready: false, reason: '近 ' + windowDays + ' 天体重记录不足 10 天跨度' };

    const avgIntake = r2(Array.from(intakeByDate.values()).reduce((a, b) => a + b, 0) / loggedDays, 1);
    const avgBurn = r2(Array.from(burnByDate.values()).reduce((a, b) => a + b, 0) / windowDays, 1);
    const baseline = calcTarget(profile);
    const bmr = baseline.bmr;
    // 能量平衡：实测基础消耗 = 平均摄入 + 体重变化储能/日 − 平均运动消耗
    const observedRaw = avgIntake + trend.weeklyRateKg * KCAL_PER_KG / 7 - avgBurn;
    const observed = clamp(observedRaw, bmr * 0.8, bmr * 2.5);
    if (Math.abs(observed - observedRaw) > 0.01) {
      return { ready: false, reason: '记录波动过大，暂不给出调整建议' };
    }
    // 阻尼：实测与公式各占一半，每周单步调整不超过基线 ±10%
    const blended = clamp(0.5 * observed + 0.5 * baseline.tdee, baseline.tdee * 0.9, baseline.tdee * 1.1);
    const ratio = profile.goal === 'lose' ? 0.8 : profile.goal === 'gain' ? 1.12 : 1;
    const guard = kcalGuardrails(profile, bmr, Math.round(blended));
    const suggestedKcal = clamp(Math.round(blended * ratio), guard.floor, guard.ceil);
    const current = Number(src.targetKcal) || baseline.kcal;
    return {
      ready: true,
      observedTDEE: Math.round(observed),
      baselineTDEE: baseline.tdee,
      suggestedKcal,
      deltaKcal: suggestedKcal - Math.round(current),
      avgIntake, avgBurn, loggedDays, windowDays,
      weeklyRateKg: trend.weeklyRateKg,
      note: '基于近 ' + windowDays + ' 天记录的能量平衡估算，请结合体感温和调整；不构成医疗建议。'
    };
  }

  /**
   * 周热量预算：把单日赤字放到最近 7 天里看，允许用某天的结余平衡另一天的超支。
   * 纯函数；输入 foodLog / logs / weights / targetKcal，输出每日明细与周平均。
   */
  function weekBudget(input) {
    const src = input || {};
    const days = Math.max(1, Math.min(14, Math.round(Number(src.days) || 7)));
    const target = Math.max(0, Math.round(Number(src.targetKcal) || 0));
    const endKey = src.now != null ? localDay(new Date(src.now)) : localDay(new Date());
    const startKey = shiftLocalDay(endKey, -(days - 1));
    const dateList = [];
    for (let i = 0; i < days; i++) dateList.push(shiftLocalDay(startKey, i));
    const sumKcal = (list, date) => (Array.isArray(list) ? list : [])
      .filter(e => e && String(e.date).slice(0, 10) === date)
      .reduce((s, e) => s + (Number(e.kcal) || 0), 0);
    const rows = dateList.map(date => {
      const intake = Math.round(sumKcal(src.foodLog, date));
      const burn = Math.round(sumKcal(src.logs, date));
      const budget = target + burn;
      return { date, intake, burn, budget, deficit: budget - intake, hit: intake > 0 && intake <= budget };
    });
    const logged = rows.filter(r => r.intake > 0);
    const avgIntake = logged.length ? Math.round(logged.reduce((s, r) => s + r.intake, 0) / logged.length) : 0;
    const avgBurn = Math.round(rows.reduce((s, r) => s + r.burn, 0) / days);
    const avgDeficit = target ? Math.round(target + avgBurn - avgIntake) : 0;
    const hitDays = rows.filter(r => r.hit).length;
    const inWindow = (Array.isArray(src.weights) ? src.weights : [])
      .filter(w => w && w.date >= startKey && w.date <= endKey && Number(w.weight) >= 20 && Number(w.weight) <= 300)
      .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const weightDelta = inWindow.length >= 2
      ? r2(Number(inWindow[inWindow.length - 1].weight) - Number(inWindow[0].weight), 1)
      : null;
    const trend = weightTrend(src.weights, { goalKg: src.goalKg });
    let note = '记录几天饮食后，这里会汇总周平均缺口与体重变化的对应关系。';
    if (logged.length >= 3 && target) {
      note = avgDeficit >= 0
        ? '本周日均摄入 ' + avgIntake + ' kcal，含运动后日均缺口约 ' + avgDeficit + ' kcal，达标 ' + hitDays + '/' + days + ' 天。'
        : '本周日均超出预算约 ' + Math.abs(avgDeficit) + ' kcal，达标 ' + hitDays + '/' + days + ' 天，可把多余热量分摊到其余几天。';
      if (weightDelta != null) note += ' 体重变化 ' + (weightDelta > 0 ? '+' : '') + weightDelta + ' kg。';
    }
    return {
      start: startKey, end: endKey, days, target, rows,
      loggedDays: logged.length, hitDays, avgIntake, avgBurn, avgDeficit,
      weightDelta, weeklyRateKg: trend.ready ? trend.weeklyRateKg : null, note
    };
  }

  /* ---------- 成就：连续记录 / 完成食谱 ---------- */
  const ACHIEVEMENT_DEFS = [
    { id: 'streak7', icon: '7', title: '七日坚持', desc: '连续 7 天留下任意一条记录（运动 / 饮食 / 体重 / 饮水）', target: 7, unit: '天' },
    { id: 'recipes5', icon: '5', title: '厨房实践家', desc: '完成 5 道自己搭配的食谱（在菜谱卡片点「做过了」）', target: 5, unit: '道' }
  ];

  function localDay(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /** 连续有记录的天数：今天没记录时从昨天开始算，便于当天尚未打卡时查看进度 */
  function calcRecordStreak(data, now) {
    const days = new Set();
    [data && data.logs, data && data.food, data && data.weights, data && data.water].forEach(list => {
      (Array.isArray(list) ? list : []).forEach(e => {
        if (e && e.date) days.add(String(e.date).slice(0, 10));
      });
    });
    if (!days.size) return 0;
    const d = now == null ? new Date() : new Date(now);
    if (!days.has(localDay(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(localDay(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /** 成就进度；reached 表示当前数据达标，unlocked 表示徽章已写入本地 */
  function achievementStatus(data, badges, now) {
    const saved = badges && typeof badges === 'object' ? badges : {};
    const values = {
      streak7: Math.min(ACHIEVEMENT_DEFS[0].target, calcRecordStreak(data, now)),
      recipes5: Math.min(ACHIEVEMENT_DEFS[1].target, ((data && data.doneRecipes) || []).length)
    };
    return ACHIEVEMENT_DEFS.map(def => {
      const value = Math.max(0, Number(values[def.id]) || 0);
      return {
        ...def, value,
        reached: value >= def.target,
        unlocked: !!saved[def.id],
        unlockedAt: saved[def.id] || null
      };
    });
  }

  global.BalanceEngine = {
    calcBMR, calcTarget, buildPlan, generateDayMenu, recipeKcal,
    estimateMeal, detectFoodsFromImage, analyzeImage, buildExercise, recommendLocal,
    calcRecordStreak, achievementStatus, ACHIEVEMENT_DEFS,
    weightTrend, calcAdaptiveTarget, weekBudget, KCAL_PER_KG, MIN_KCAL,
    ACTIVITY, GOAL_LABEL, DIET_LABEL, BODY_PARTS, FOODS, allFoods
  };
})(window);
