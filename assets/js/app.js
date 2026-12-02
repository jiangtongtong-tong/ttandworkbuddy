/**
 * balance · 应用主控
 * 负责：轻路由、首页拍照热量、认证、计划、菜谱、饮食社区、运动打卡与地图轨迹、运动社区。
 */
(function (global) {
  'use strict';

  const E = global.BalanceEngine;
  const S = global.BalanceStore;
  const D = global.BalanceData;
  const T = global.BalanceMapTracker;
  const C = global.BalanceCommunityCloud;
  const W = global.BalanceWellness;
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = str => String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** iOS 相册选出的 HEIC 照片有时 type 为空，用扩展名兜底，避免误判为“非图片” */
  const isImageFile = file => !!file && (
    (file.type && String(file.type).startsWith('image/')) ||
    /\.(heic|heif|jpe?g|png|gif|webp|bmp)$/i.test(file.name || '')
  );

  let currentProfile = null; // 当前填的身体数据
  let pendingShare = null;   // 地图打卡后带到运动社区的内容

  /* ---------- 本地日期工具 ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return dateStr(new Date()); }
  function nowTime() { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  /* ---------- 云服务（AI 视觉识别）：复用社区数据层的同一个客户端实例 ---------- */
  function getCloud() {
    return C ? C.client() : null;
  }

  const VISION_SYSTEM_PROMPT = '你是一个专业的食物营养识别助手。分析用户上传的餐食照片，识别其中每一种食物，并估算其份量与对应营养。严格只输出 JSON，不要输出任何解释文字、也不要使用 markdown 代码块。输出格式：{"foods":[{"name":"食物中文名","grams":整数克数,"kcal":整数千卡,"p":蛋白质克数,"c":碳水克数,"f":脂肪克数}],"note":"一句简短的识别说明"}。要求：foods 最多 6 项，只列照片中能明确看到的食物；kcal/p/c/f 为该 grams 份量下的估值（数字，不要单位）；grams 为正整数。';

  /** 把图片缩放到合适尺寸并转 JPEG base64，降低 token 消耗 */
  function compressImage(img, maxSide, quality) {
    maxSide = maxSide || 1024; quality = quality || 0.82;
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('IMAGE_DECODE_FAILED');
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('IMAGE_DECODE_FAILED');
    try { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); }
    catch (e) { throw new Error('IMAGE_DECODE_FAILED'); }
    return canvas.toDataURL('image/jpeg', quality);
  }

  function parseModelJSON(text) {
    let s = String(text || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new SyntaxError('no json object');
    return JSON.parse(s.slice(a, b + 1));
  }

  function normalizeAIResult(text) {
    const result = parseModelJSON(text);
    if (!result.foods || !Array.isArray(result.foods) || !result.foods.length) throw new Error('EMPTY_RESULT');
    const foods = result.foods.slice(0, 6).map(f => {
      const grams = Math.max(1, Math.round(Number(f.grams) || 100));
      return {
        name: String(f.name || '未知食物').slice(0, 24),
        grams: grams, baseGrams: grams,
        kcal: Math.max(0, Math.round(Number(f.kcal) || 0)),
        p: Math.max(0, Math.round(Number(f.p) || 0)),
        c: Math.max(0, Math.round(Number(f.c) || 0)),
        f: Math.max(0, Math.round(Number(f.f) || 0))
      };
    });
    return { foods, note: String(result.note || '').slice(0, 120) };
  }

  /** 从原始 SSE 文本里提取 choices[].delta.content，兼容非标准返回形态 */
  function answerFromSSE(text) {
    const lines = String(text || '').split(/\r?\n/);
    let answer = '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const data = s.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const obj = JSON.parse(data);
        const delta = obj && obj.choices && obj.choices[0] && obj.choices[0].delta;
        if (delta && delta.content) answer += delta.content;
      } catch (e) {}
    }
    return answer;
  }

  /** 兼容 ReadableStream / async iterable / Promise 三种返回形态 */
  async function collectAnswer(stream) {
    if (!stream) throw new Error('EMPTY_RESULT');
    if (typeof stream.getReader === 'function') {
      const reader = stream.getReader();
      const decoder = new TextDecoder('utf-8');
      let text = '';
      try {
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          text += decoder.decode(step.value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        try { reader.releaseLock(); } catch (e) {}
      }
      return text.indexOf('data:') >= 0 ? answerFromSSE(text) : text;
    }
    if (typeof stream[Symbol.asyncIterator] === 'function') {
      let answer = '';
      for await (const chunk of stream) {
        const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (delta && delta.content) answer += delta.content;
      }
      return answer;
    }
    if (typeof stream.then === 'function') {
      const res = await stream;
      return (res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || '';
    }
    throw new Error('UNSUPPORTED_STREAM');
  }

  async function recognizeWithAI(dataUrl) {
    const cloud = getCloud();
    if (!cloud) throw new Error('SDK_UNAVAILABLE');
    const model = (global.BalanceCloudConfig && global.BalanceCloudConfig.visionModel) || 'auto';
    const base = {
      model: model,
      messages: [
        { role: 'system', content: VISION_SYSTEM_PROMPT },
        { role: 'user', content: [
          { type: 'text', text: '请识别这张餐食照片中的食物，估算每样的份量（克）与热量营养。' },
          { type: 'image_url', image_url: { url: dataUrl } }
        ]}
      ],
      response_format: { type: 'json_object' }
    };
    let answer = '';
    try {
      answer = await collectAnswer(cloud.llm.chat.completions.create(Object.assign({ stream: true }, base)));
    } catch (err) {
      console.warn('流式识别失败，改用非流式请求：', err);
      const res = await cloud.llm.chat.completions.create(Object.assign({ stream: false }, base));
      answer = (res && res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || '';
    }
    return normalizeAIResult(answer);
  }

  function sumAIFoods(foods) {
    return foods.reduce((s, x) => {
      const r = x.grams / (x.baseGrams || x.grams || 1);
      return { kcal: s.kcal + x.kcal * r, p: s.p + x.p * r, c: s.c + x.c * r, f: s.f + x.f * r };
    }, { kcal: 0, p: 0, c: 0, f: 0 });
  }

  /* ---------- AI 定制菜谱（按现有食材 / 按想吃的） ---------- */
  /** 菜单结构版本：改动菜谱字段/生成逻辑时递增，旧菜单会提示用户重新生成 */
  const RECIPE_SCHEMA_VERSION = 3;
  const MEAL_SLOTS = ['早餐', '午餐', '晚餐', '加餐'];
  const MEAL_DEFAULT_TIME = {
    '早餐': '约 15 分钟', '午餐': '约 25 分钟', '晚餐': '约 25 分钟', '加餐': '约 5 分钟'
  };
  const KITCHEN_LABELS = {
    any: '',
    no_oven: '用户没有烤箱，不要设计需要烤箱的菜',
    oven: '用户有烤箱，可以适度使用烤箱做法',
    airfryer: '用户有空气炸锅，可以设计空气炸锅做法',
    microwave: '用户只有微波炉，请设计微波炉可完成的菜',
    pot: '用户只有电煮锅或明火，请避免烤箱和空气炸锅'
  };

  const RECIPE_SYSTEM_PROMPT =
    '你是一位有 10 年经验的专业中文减脂营养师兼私厨，擅长把普通食材做得好吃、好坚持。' +
    '根据用户的要求搭配「早餐、午餐、晚餐、加餐」共 4 餐，每餐既要贴合全天目标热量与三大营养素配比，又要符合用户的健康状况与忌口。' +
    '严格只输出 JSON，不要输出解释文字、不要 markdown 代码块。' +
    '输出格式：{"meals":[{"meal":"早餐","name":"菜名","desc":"一句具体的推荐语，20-35 字，写出食材搭配的口感/香气/为什么适合减脂","kcal":整数,"p":整数,"c":整数,"f":整数,"time":"约15分钟","level":"简单","tags":["标签1","标签2"],"items":[{"food":"食材中文名","grams":整数克数}],"steps":["做法步骤1","做法步骤2"],"tip":"一条具体可操作的小贴士"}]}。' +
    '硬性要求：meals 恰好 4 项，meal 依次为 早餐/午餐/晚餐/加餐；' +
    '四餐必须是真正不同的四道菜：菜名不重复、主料不重复（同一种肉/鱼/蛋/豆制品最多只出现在一餐）、烹饪手法不重复（煎/炒/蒸/煮/烤/拌/炖至少覆盖 3 种）、碳水来源尽量不同；' +
    '早餐偏谷物奶香、15 分钟内搞定；午餐偏咸鲜扎实，有肉有菜有主食；晚餐偏清鲜少油，用蒸煮炖或大拌菜；加餐是果香/坚果/酸奶类小份，绝不是缩小版正餐；' +
    '用户给的食材要分散用在最合适的餐次，严禁每餐都把同一批食材换个数重新组合一遍；允许补充不同主食、蔬菜、豆制品和调味料，做出真正不一样的四餐；' +
    '如果四餐看起来像同一道菜的四个份量，视为不合格，必须重写。' +
    '每餐 kcal 为正整数且四餐之和约等于目标热量（误差 ±8%）；p/c/f 为蛋白质/碳水/脂肪克数（整数），与 kcal 大致符合 4/4/9 换算；' +
    'desc 必须具体，禁止「营养均衡」「简单好吃」这类空话，要提到至少一种真实食材，并体现这餐自己的风味（奶香/咸鲜/清鲜/果香）；' +
    'time 写具体分钟数如「约 20 分钟」；level 只能是 简单/适中/进阶 之一；tags 2-3 个中文短标签；' +
    'items 3-6 项，食材名具体（如「鸡胸肉」而不是「肉类」），grams 一律写克数（玉米写 200、鸡蛋写 50、香蕉写 120），不要写「1 根 / 1 个」，调味料可写少量；' +
    'tags 必须和 steps 一致：步骤里出现煮/炒/蒸/煎/烤/加热，就不要写「免开火」「免烹饪」；' +
    'steps 为 3-5 条具体做法，每条要写清动作、火候或时间、调味量，像真人菜谱，不要只写「清淡烹调」；' +
    'tip 是一条能提升味道或方便备餐的具体建议（如「鸡胸逆纹切薄片更嫩」「西兰花先焯 30 秒再炒」）。' +
    '不要使用用户明确列出的过敏/忌口食材，也不要安排用户要求避免的食物。';

  /** 配图库：每张图给关键词与偏好餐次，打分后分配，同一天的四餐不重复用图 */
  const RECIPE_IMAGE_LIBRARY = [
    { file: 'food-yogurt-bowl.jpg', kw: /酸奶|莓果|蓝莓|燕麦杯|奶昔|水果杯|布丁|坚果|加餐/i, meals: ['加餐', '早餐'] },
    { file: 'food-breakfast.jpg', kw: /吐司|面包|三明治|燕麦粥|鸡蛋|早午餐|奶香/i, meals: ['早餐'] },
    { file: 'food-salad-bowl.jpg', kw: /沙拉|金枪鱼|凉拌|生菜|拌菜|蔬菜碗/i, meals: ['午餐', '晚餐'] },
    { file: 'food-grilled.jpg', kw: /三文鱼|烤|煎|牛排|牛肉|鸡胸|虾仁|里脊|烤肉/i, meals: ['午餐', '晚餐'] },
    { file: 'food-veggie-bowl.jpg', kw: /藜麦|糙米|谷物|能量碗|杂粮|红薯|米饭|燕麦/i, meals: ['早餐', '午餐'] },
    { file: 'food-healthy-plate.jpg', kw: /豆腐|蔬菜|素食|清淡|煲|汤|蒸|炖/i, meals: ['晚餐'] },
    { file: 'food-balanced-meal.jpg', kw: /均衡|家常|套餐|配餐|咸鲜/i, meals: ['午餐', '晚餐'] }
  ];

  function hashText(s) {
    let h = 0;
    for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function imageCandidates(recipe) {
    const text = [recipe.name, (recipe.tags || []).join(' '), (recipe.items || []).map(i => i.food).join(' ')].join(' ');
    return RECIPE_IMAGE_LIBRARY.map((img, idx) => {
      let score = img.kw.test(text) ? 3 : 0;
      if (img.meals.indexOf(recipe.meal) >= 0) score += 1;
      // 同分时按菜名做稳定扰动，避免每次都落到同一张图
      score += (hashText(String(recipe.name) + idx) % 97) / 1000;
      return { file: img.file, score: score };
    }).sort((a, b) => b.score - a.score);
  }

  /** 给整份菜单分配互不重复的配图；图不够时再回退到最匹配的那张 */
  function pickRecipeImages(menu) {
    const used = Object.create(null);
    return (menu || []).map(recipe => {
      const candidates = imageCandidates(recipe);
      let pick = null;
      for (let i = 0; i < candidates.length; i++) {
        if (!used[candidates[i].file]) { pick = candidates[i]; break; }
      }
      if (!pick) pick = candidates[0];
      used[pick.file] = true;
      return 'assets/images/' + pick.file;
    });
  }

  /** 缺少 desc 时给一句具体的兜底推荐语 */
  function buildRecipeDesc(meal, items, tags) {
    const first = items && items[0] ? items[0].food : '当季食材';
    const second = items && items[1] ? items[1].food : '新鲜蔬菜';
    const map = {
      '早餐': first + '配' + second + '，早上吃着轻盈，一上午都不容易饿。',
      '午餐': first + '搭配' + second + '，份量扎实但不油腻，下午状态更稳。',
      '晚餐': first + '与' + second + '同盘，清爽少负担，睡前不囤积。',
      '加餐': first + '加一点' + second + '，解馋又稳住血糖。'
    };
    return map[meal] || (first + '搭配' + second + '，简单好做又适合你的目标。');
  }

  /** 按食材表估算三大营养素；AI 没给或给错时兜底 */
  function calcMacros(items) {
    return (items || []).reduce((s, it) => {
      const name = String(it.food || '');
      const list = (D && D.FOODS) || [];
      const f = list.find(x => name === x.name || name.indexOf(x.name) >= 0 || x.name.indexOf(name) >= 0);
      if (!f) return s;
      const ratio = (Number(it.grams) || 0) / 100;
      return {
        p: s.p + (Number(f.p) || 0) * ratio,
        c: s.c + (Number(f.c) || 0) * ratio,
        f: s.f + (Number(f.f) || 0) * ratio
      };
    }, { p: 0, c: 0, f: 0 });
  }

  /** 模型偶尔把数字写成「150g」「约 20 分钟」，这里只取其中的数值 */
  function toNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  function positiveInt(v) {
    const n = Math.round(toNumber(v));
    return n > 0 ? n : 0;
  }

  /** 模型偶尔把「1 根玉米 / 1 个鸡蛋」写成 grams=1，这里按常见份量换算成克 */
  const COUNTABLE_GRAMS = [
    [/玉米/, 200], [/香蕉/, 120], [/鸡蛋/, 50], [/苹果/, 180], [/橙|橘子/, 150],
    [/红薯/, 180], [/番茄|西红柿/, 150], [/黄瓜/, 200], [/胡萝卜/, 100],
    [/吐司|面包片/, 35], [/馒头/, 100]
  ];

  function normalizeGrams(food, grams) {
    const parsed = toNumber(grams);
    let g = Math.max(1, Math.min(2000, Math.round(parsed > 0 ? parsed : 100)));
    if (g <= 5) {
      const hit = COUNTABLE_GRAMS.find(pair => pair[0].test(String(food || '')));
      if (hit) g = hit[1];
    }
    return g;
  }

  /** 步骤里明显开火了，就不要再挂「免开火」这类标签 */
  function fixTags(tags, steps) {
    const cooked = /煮|炒|蒸|煎|烤|加热|焯|炖|焖|煲|火/.test((steps || []).join(' '));
    if (!cooked) return tags;
    const cleaned = tags.filter(t => !/免开火|免烹饪|免煮|不用开火/.test(t));
    return cleaned.length ? cleaned : ['快手'];
  }

  /** 本地引擎菜谱补齐展示字段，和 AI 结果保持同一结构 */
  function polishLocalMeal(r) {
    if (!r) return r;
    const macros = calcMacros(r.items);
    r.desc = r.desc || buildRecipeDesc(r.meal, r.items, r.tags);
    r.time = r.time || MEAL_DEFAULT_TIME[r.meal] || '约 20 分钟';
    r.level = r.level || '简单';
    r.tip = r.tip || '';
    r.p = r.p || Math.round(macros.p);
    r.c = r.c || Math.round(macros.c);
    r.f = r.f || Math.round(macros.f);
    return r;
  }

  /** 规整单餐模型输出；slot 为指定餐次，单餐换菜时只传一个餐次 */
  function normalizeMeal(m, targetKcal, slot) {
    const meal = slot || (MEAL_SLOTS.indexOf(m.meal) >= 0 ? m.meal : '加餐');
    const items = Array.isArray(m.items) ? m.items.slice(0, 6).map(it => ({
      food: String(it.food || '食材').slice(0, 16),
      grams: normalizeGrams(it.food, it.grams)
    })) : [];
    const steps = Array.isArray(m.steps) ? m.steps.slice(0, 5).map(s => String(s).slice(0, 100)) : [];
    const rawTags = Array.isArray(m.tags) ? m.tags.slice(0, 3).map(t => String(t).slice(0, 10)) : [];
    const tags = fixTags(rawTags, steps);
    const derived = calcMacros(items);
    return {
      meal,
      name: String(m.name || '营养配餐').slice(0, 30),
      desc: String(m.desc || '').slice(0, 60) || buildRecipeDesc(meal, items, tags),
      kcal: Math.max(50, Math.min(3000, Math.round(toNumber(m.kcal) || Math.round(targetKcal / 4)))),
      p: positiveInt(m.p) || Math.round(derived.p),
      c: positiveInt(m.c) || Math.round(derived.c),
      f: positiveInt(m.f) || Math.round(derived.f),
      time: String(m.time || '').slice(0, 12) || MEAL_DEFAULT_TIME[meal],
      level: ['简单', '适中', '进阶'].indexOf(m.level) >= 0 ? m.level : '简单',
      tags: tags.length ? tags : ['均衡'],
      items: items.length ? items : [{ food: '当季蔬菜', grams: 150 }],
      steps: steps.length ? steps : ['食材洗净切好，备齐调味料', '少油快炒或蒸煮至熟透', '装盘后按口味加少许黑胡椒'],
      tip: String(m.tip || '').slice(0, 80)
    };
  }

  /**
   * 把模型输出规整为菜单结构。
   * options.slots 指定餐次顺序，options.single=true 时不补齐四餐（用于单餐换菜）。
   */
  function normalizeMenuResult(text, targetKcal, options) {
    const opts = options || {};
    const slots = opts.slots || MEAL_SLOTS;
    const result = parseModelJSON(text);
    const meals = result.meals;
    if (!meals || !Array.isArray(meals) || meals.length < 1) throw new Error('EMPTY_RESULT');
    const list = meals.slice(0, slots.length).map((m, i) => normalizeMeal(m, targetKcal, slots[i]));
    if (!opts.single && list.length < 4) {
      const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
      const extra = (E && E.generateDayMenu ? E.generateDayMenu(profile, targetKcal) : []) || [];
      for (let i = list.length; i < 4; i++) list.push(polishLocalMeal(extra[i]));
    }
    return list;
  }

  /** 判断四餐是否太像：菜名、主料、做法至少两项要明显不同 */
  function isTooSimilar(menu) {
    if (!menu || menu.length < 4) return false;
    const names = {}, mains = {}, methods = {};
    let nameCount = 0, mainCount = 0, methodCount = 0;
    const methodRe = /煎|炒|蒸|煮|烤|拌|炖|焯|焖|煲|炸/;
    (menu || []).forEach(r => {
      const name = String(r.name || '').trim();
      const main = r.items && r.items[0] ? String(r.items[0].food || '').trim() : '';
      if (name && !names[name]) { names[name] = 1; nameCount++; }
      if (main && !mains[main]) { mains[main] = 1; mainCount++; }
      const stepsText = (r.steps || []).join(' ');
      const found = stepsText.match(methodRe);
      const key = found ? found[0] : '其他';
      if (!methods[key]) { methods[key] = 1; methodCount++; }
    });
    // 菜名重复一定不合格；否则只有主料和做法都很单一时才判定为相似
    return nameCount < 4 || (mainCount < 3 && methodCount < 3);
  }

  /** 模型仍固执重复时，用本地菜谱替换重复餐次，保证四餐真的不一样 */
  function diversifyWithLocal(menu, kcal) {
    const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
    const local = (E && E.generateDayMenu ? E.generateDayMenu(profile, kcal) : []) || [];
    const seenMains = Object.create(null);
    return (menu || []).map((r, i) => {
      const main = r.items && r.items[0] ? String(r.items[0].food || '') : '';
      if (i > 0 && main && seenMains[main]) {
        const alt = local.find(x => x.meal === r.meal &&
          !(x.items && x.items[0] && seenMains[String(x.items[0].food || '')]));
        if (alt) r = polishLocalMeal(alt);
      }
      const finalMain = r.items && r.items[0] ? String(r.items[0].food || '') : '';
      if (finalMain) seenMains[finalMain] = 1;
      return r;
    });
  }

  /** 组装给模型的上下文：身体数据 + 忌口 + 厨房条件 */
  function buildRecipeContext(kcal) {
    const p = currentProfile || {};
    const kitchen = $('#recipeKitchen');
    const kitchenText = KITCHEN_LABELS[kitchen && kitchen.value] || '';
    return [
      '全天目标热量：' + kcal + ' kcal。',
      p.goal ? '目标：' + p.goal + '。' : '',
      p.weight ? '体重：' + p.weight + ' kg。' : '',
      p.conditions && p.conditions.length ? '健康状况需避开：' + p.conditions.join('、') + '。' : '',
      p.allergies && p.allergies.length ? '过敏/忌口：' + p.allergies.join('、') + '，绝对不要使用。' : '',
      p.diet && p.diet !== 'normal' ? '饮食偏好：' + p.diet + '。' : '',
      kitchenText
    ].filter(Boolean).join(' ');
  }

  /** 组装用户诉求；meal 为空表示生成整份四餐，否则只生成这一餐 */
  function buildRecipeUserText(input, mode, meal) {
    const lead = mode === 'craving'
      ? '用户的想法：' + input + '。'
      : '用户手头现有的食材：' + input + '。';
    if (meal) {
      return lead + '请只为「' + meal + '」设计一道菜，输出 meals 恰好 1 项，不要输出其他餐次。';
    }
    return mode === 'craving'
      ? lead + '请在不违背上述热量与忌口的前提下，尽量满足这个口味/愿望来设计四餐，但早餐/午餐/晚餐必须是风味和做法都不同的菜。'
      : lead + '请把这些食材分配到最合适的 1-2 餐里，其余餐次换用其他常见的平价食材，严禁每餐都把同一批食材重新组合；允许补充主食、蔬菜、豆制品和基础调味料。';
  }

  /** 统一的 LLM 文本请求：SDK 强制 stream:true，这里聚合流式片段 */
  async function askLLM(systemText, userText, extraSystem) {
    const cloud = getCloud();
    if (!cloud) throw new Error('SDK_UNAVAILABLE');
    const model = (global.BalanceCloudConfig && global.BalanceCloudConfig.recipeModel) || 'auto';
    const base = {
      model: model,
      messages: [
        { role: 'system', content: systemText + (extraSystem ? ' ' + extraSystem : '') },
        { role: 'user', content: userText }
      ],
      response_format: { type: 'json_object' }
    };
    return collectAnswer(cloud.llm.chat.completions.create(Object.assign({ stream: true }, base)));
  }

  /** 生成整份四餐；太相似时自动重试一次，仍相似则用本地菜谱替换重复餐次 */
  async function generateRecipesWithAI(input, mode, kcal) {
    const context = buildRecipeContext(kcal);
    const userText = buildRecipeUserText(input, mode);
    const requestOnce = extraSystem =>
      askLLM(RECIPE_SYSTEM_PROMPT + ' ' + context, userText, extraSystem)
        .then(answer => normalizeMenuResult(answer, kcal));
    let menu = await requestOnce('');
    if (isTooSimilar(menu)) {
      const names = menu.map(r => r.name).join('、');
      menu = await requestOnce(
        '上一版四餐太相似（' + names + '），这一版必须重写：四道菜名和主料都不同，' +
        '早餐谷物奶香、午餐咸鲜主食、晚餐蒸煮或凉拌、加餐是小份果香/酸奶，' +
        '烹饪手法至少覆盖 3 种，不要再把同一批食材用在每一餐。'
      );
      if (isTooSimilar(menu)) menu = diversifyWithLocal(menu, kcal);
    }
    return menu;
  }

  /** 只重做某一餐；把其余菜名写进提示词，避免换出来还是一样的 */
  async function generateSingleRecipeWithAI(meal, input, mode, mealKcal, otherMeals) {
    const context = buildRecipeContext(mealKcal);
    const userText = buildRecipeUserText(input, mode, meal);
    const avoid = (otherMeals || []).map(r => r.name).filter(Boolean).join('、');
    const extra = '这次只输出「' + meal + '」一餐，kcal 约 ' + mealKcal + '，' +
      '不要和这些菜重名或用相同主料：' + (avoid || '无') + '。';
    const answer = await askLLM(RECIPE_SYSTEM_PROMPT + ' ' + context, userText, extra);
    const list = normalizeMenuResult(answer, mealKcal, { slots: [meal], single: true });
    return list[0] || null;
  }

  function aiErrorMessage(err) {
    const code = (err && err.error && err.error.code) || (err && err.code) || '';
    if (err && err.message === 'SDK_UNAVAILABLE') return 'AI 组件未就绪，已用本地估算';
    if (String(code) === 'capability_disabled') return '该应用尚未开通 AI 能力，请在 WorkBuddy 设置中开启后重试';
    if (String(code).indexOf('request_') === 0) return 'AI 请求参数有误，请稍后重试';
    if (String(code).indexOf('quota_') === 0) return 'AI 识别额度已用完，已用本地估算';
    if (String(code).indexOf('auth_') === 0) return 'AI 识别暂不可用，已用本地估算';
    if (String(code).indexOf('gateway_') === 0 || String(code).indexOf('model_') === 0) return 'AI 服务繁忙，已用本地估算';
    if (err instanceof SyntaxError || (err && (err.message === 'EMPTY_RESULT' || err.message === 'no json object'))) return 'AI 返回结果异常，已用本地估算';
    if (err && err.message === 'IMAGE_DECODE_FAILED') return '照片格式无法解析，请改用 JPEG 图片或截图重试';
    return 'AI 识别暂不可用，已用本地估算';
  }

  function calcStreak(logs) {
    const days = new Set(logs.map(e => e.date).filter(Boolean));
    let n = 0;
    const d = new Date();
    if (!days.has(dateStr(d))) d.setDate(d.getDate() - 1);
    while (days.has(dateStr(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /** 按当前时间推断餐次，用于手动补记 */
  function inferMeal(d) {
    const h = (d || new Date()).getHours();
    if (h < 10) return '早餐';
    if (h < 14) return '午餐';
    if (h < 18) return '加餐';
    return '晚餐';
  }

  /** 体重趋势折线图（内联 SVG，无第三方依赖） */
  function weightChartSVG(points) {
    const list = (points || []).slice(-14);
    if (!list.length) {
      return '<div class="chart-empty">还没有体重记录，用上面的表单记一次就能看到趋势。</div>';
    }
    const w = 320, h = 96, padX = 18, padY = 14;
    const vals = list.map(p => Number(p.weight)).filter(Number.isFinite);
    if (!vals.length) return '<div class="chart-empty">体重数据异常，请重新记录。</div>';
    let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (hi - lo < 1) { const mid = (hi + lo) / 2; lo = mid - .5; hi = mid + .5; }
    const stepX = list.length > 1 ? (w - padX * 2) / (list.length - 1) : 0;
    const xy = list.map((p, i) => {
      const x = list.length > 1 ? padX + i * stepX : w / 2;
      const y = padY + (1 - (Number(p.weight) - lo) / (hi - lo)) * (h - padY * 2);
      return { x, y, p };
    });
    const line = xy.map((pt, i) => (i ? 'L' : 'M') + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1)).join(' ');
    const dots = xy.map(pt => `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3" fill="#1d1d1f" />`).join('');
    const first = list[0], last = list[list.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="体重趋势折线图">
      <path d="${line}" fill="none" stroke="#1d1d1f" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
      <text x="${padX}" y="${h - 2}" font-size="10" fill="#86868b">${esc(first.date.slice(5))}</text>
      <text x="${w - padX}" y="${h - 2}" font-size="10" fill="#86868b" text-anchor="end">${esc(last.date.slice(5))}</text>
    </svg>`;
  }

  function metFor(typeId) {
    if (T && T.MODES[typeId]) return T.MODES[typeId].met;
    const ex = (D.EXERCISES || []).find(x => x.id === typeId);
    return ex ? ex.met : 5.0;
  }
  function labelFor(typeId, select) {
    if (T && T.MODES[typeId]) return T.MODES[typeId].label;
    const opt = select && select.querySelector('option[value="' + typeId + '"]');
    if (opt) return opt.textContent;
    return '运动';
  }

  const App = {
    async init() {
      // 先恢复云会话（含 OAuth 回调），再渲染，避免登录态闪烁
      if (C) await C.restore();
      this.cloudCache = [];        // 云端社区原始行
      this.imageUrls = {};         // image_path -> 临时签名 URL
      this.bindNav();
      this.bindReveal();
      this.bindAuth();
      this.bindPlan();
      this.bindRecipes();
      this.bindCommunity();
      this.bindWellness();
      this.bindDashboard();
      this.bindKcal();
      this.bindExercise();
      this.bindFitness();
      this.bindSportCommunity();
      this.bindMisc();
      this.bindNoteEntries();
      this.refreshAuthUI();
      this.goPage((location.hash || '').slice(1) || 'home', false);
      this.loadCloudFeed();
    },

    /* ---------- 云端社区数据 ---------- */
    async loadCloudFeed() {
      if (!C) return;
      try {
        this.cloudCache = await C.loadAll();
        // local: 前缀为站点内置示例图（静态资源），无需签名；其余为用户上传的云存储图
        const paths = this.cloudCache.filter(r => r.kind === 'post' && r.image_path && r.image_path.indexOf('local:') !== 0)
          .map(r => r.image_path);
        this.imageUrls = await C.signImages(paths);
      } catch (e) {
        this.showToast('社区加载失败，请稍后刷新重试', 'warn');
        this.cloudCache = [];
      }
      this.renderFeed();
      this.renderSportFeed(this.sportFilter || 'all');
    },

    /** 组装某板块的帖子：附加评论、互动计数与当前用户是否已互动 */
    feedRows(board) {
      const rows = this.cloudCache || [];
      const me = C && C.user();
      const uid = me ? me.id : '';
      const posts = rows.filter(r => r.kind === 'post' && r.board === board)
        .slice(0, (C && C.MAX_POSTS) || 120);
      const reactions = rows.filter(r => r.kind === 'reaction');
      const comments = rows.filter(r => r.kind === 'comment');
      return posts.map(p => ({
        id: p.id,
        author: p.owner_name || 'balance 用户',
        own: uid && p.owner_id === uid,
        category: p.category || '',
        sport: p.sport || '',
        text: p.text || '',
        imagePath: p.image_path || '',
        imageUrl: !p.image_path ? '' : (p.image_path.indexOf('local:') === 0
          ? 'assets/images/' + p.image_path.slice(6)
          : (this.imageUrls[p.image_path] || '')),
        emoji: p.emoji || '',
        stats: p.stats || null,
        time: this.timeAgo(p.created_at),
        comments: comments.filter(c => c.parent_id === p.id).map(c => ({
          id: c.id, author: c.owner_name || 'balance 用户', text: c.text || '', time: this.timeAgo(c.created_at)
        })),
        likes: reactions.filter(r => r.parent_id === p.id && r.category === 'like').length,
        saves: reactions.filter(r => r.parent_id === p.id && r.category === 'save').length,
        shares: reactions.filter(r => r.parent_id === p.id && r.category === 'share').length,
        liked: reactions.some(r => r.parent_id === p.id && r.category === 'like' && r.owner_id === uid),
        saved: reactions.some(r => r.parent_id === p.id && r.category === 'save' && r.owner_id === uid),
        shared: reactions.some(r => r.parent_id === p.id && r.category === 'share' && r.owner_id === uid)
      }));
    },

    timeAgo(iso) {
      if (!iso) return '';
      const t = new Date(iso).getTime();
      if (!isFinite(t)) return '';
      const diff = Date.now() - t;
      if (diff < 60000) return '刚刚';
      if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
      if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
      if (diff < 604800000) return Math.floor(diff / 86400000) + ' 天前';
      return dateStr(new Date(t));
    },

    bindNoteEntries() {
      $$('[data-focus]').forEach(btn => btn.addEventListener('click', () => {
        if (!this.requireLogin()) return;
        const target = $('#' + btn.getAttribute('data-focus'));
        if (!target) return;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => target.focus(), 320);
      }));
    },

    /* ---------- 轻路由 ---------- */
    bindNav() {
      const onScroll = () => $('#nav').classList.toggle('scrolled', window.scrollY > 10);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();

      $$('[data-nav]').forEach(el => {
        el.addEventListener('click', e => { e.preventDefault(); this.goPage(el.getAttribute('data-nav'), true); });
        if (el.getAttribute('role') === 'button') {
          el.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault(); this.goPage(el.getAttribute('data-nav'), true);
            }
          });
        }
      });
      window.addEventListener('hashchange', () => this.goPage((location.hash || '').slice(1) || 'home', false));
      window.addEventListener('popstate', () => this.goPage((location.hash || '').slice(1) || 'home', false));
    },

    goPage(id, push) {
      id = id || 'home';
      if (!document.getElementById(id)) id = 'home';
      $$('.page').forEach(p => p.classList.toggle('active', p.id === id));
      $$('[data-nav]').forEach(el => el.classList.toggle('active', el.getAttribute('data-nav') === id));
      $$('#' + id + ' .reveal').forEach(el => el.classList.add('visible'));
      if (push && (location.hash || '').slice(1) !== id) history.pushState(null, '', '#' + id);
      window.scrollTo(0, 0);
      if (id === 'fitness') this.onFitnessShown();
      if (id === 'sport-community') this.renderSportFeed(this.sportFilter || 'all');
      if (id === 'wellness') this.renderWellness();
    },

    bindReveal() {
      const io = new IntersectionObserver(entries => {
        entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('visible'); io.unobserve(en.target); } });
      }, { threshold: .12 });
      $$('.reveal').forEach(el => io.observe(el));
    },

    /* ---------- Toast ---------- */
    showToast(msg, type = '') {
      const t = document.createElement('div');
      t.className = 'toast ' + type;
      t.textContent = msg;
      $('#toastWrap').appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(10px)'; }, 2200);
      setTimeout(() => t.remove(), 2600);
    },

    /* ---------- 认证（WorkBuddy 云账号） ---------- */
    bindAuth() {
      const btn = $('#authBtn');
      if (btn) btn.addEventListener('click', () => this.openAuth());
      $$('[data-close]').forEach(el => el.addEventListener('click', () => this.closeAuth()));

      // 本地账号：登录 / 注册，密码必须大于 6 位
      this.authMode = 'login';
      $$('.auth-tab').forEach(tab => tab.addEventListener('click', () => {
        $$('.auth-tab').forEach(t => t.classList.toggle('active', t === tab));
        this.authMode = tab.getAttribute('data-tab');
        const submit = $('#authSubmit');
        if (submit) submit.textContent = this.authMode === 'register' ? '注册' : '登录';
        const pass = $('#authPass');
        if (pass) pass.setAttribute('autocomplete', this.authMode === 'register' ? 'new-password' : 'current-password');
      }));
      const form = $('#authForm');
      if (form) form.addEventListener('submit', e => {
        e.preventDefault();
        const name = $('#authName').value.trim();
        const pass = $('#authPass').value;
        const check = S.checkPassword(pass);
        if (!check.ok) { this.showToast(check.msg, 'warn'); return; }
        const mode = this.authMode;
        const res = mode === 'register' ? S.register(name, pass) : S.login(name, pass);
        if (!res.ok) { this.showToast(res.msg, 'warn'); return; }
        form.reset();
        this.closeAuth();
        this.refreshAuthUI();
        this.showToast(mode === 'register' ? '注册成功，已登录' : '登录成功', 'success');
      });

      const wb = $('#wbLoginBtn');
      if (wb) wb.addEventListener('click', async () => {
        if (!C) { this.showToast('登录组件未就绪', 'warn'); return; }
        wb.disabled = true; wb.textContent = '正在跳转登录…';
        const res = await C.signIn();
        if (!res.ok) { wb.disabled = false; wb.textContent = '使用 WorkBuddy 账号登录 →'; this.showToast(res.msg, 'warn'); }
      });
      if (C) C.onAuthChange(() => this.refreshAuthUI());
    },
    openAuth(needCloud) {
      $('#authModal').hidden = false;
      const wb = $('#wbLoginBtn');
      if (wb) {
        wb.classList.toggle('auth-highlight', !!needCloud);
        wb.textContent = needCloud
          ? '使用 WorkBuddy 账号登录（社区互动需要）→'
          : '使用 WorkBuddy 账号登录 →';
      }
      const hint = $('#authCloudHint');
      if (hint) hint.hidden = !needCloud;
    },
    closeAuth() { $('#authModal').hidden = true; },
    requireLogin() {
      if (C && C.isLoggedIn()) return true;
      const onlyLocal = !!(S && S.currentUser());
      this.showToast(onlyLocal ? '社区互动需使用 WorkBuddy 账号登录' : '请先登录后再操作', 'warn');
      this.openAuth(onlyLocal);
      return false;
    },
    refreshAuthUI() {
      const cloudUser = C && C.isLoggedIn() ? C.user() : null;
      const localName = S.currentUser();
      const user = cloudUser || (localName ? { name: localName } : null);
      const btn = $('#authBtn');
      if (!btn) return;
      if (user) {
        const initial = (user.name || 'B').charAt(0).toUpperCase();
        const avatar = user.avatarUrl
          ? `<img class="post-avatar" src="${esc(user.avatarUrl)}" alt="" />`
          : `<div class="post-avatar">${esc(initial)}</div>`;
        btn.outerHTML = `<div class="user-chip" id="authBtn">${avatar}<span>${esc(user.name)}</span><button class="link-btn" id="logoutBtn" style="margin-left:4px">退出</button></div>`;
        const lb = $('#logoutBtn');
        if (lb) lb.addEventListener('click', async () => {
          if (C) await C.signOut();
          S.logout();
          this.showToast('已退出登录');
          this.refreshAuthUI();
          this.renderFeed();
          this.renderSportFeed(this.sportFilter || 'all');
        });
      } else if (btn.tagName === 'DIV') {
        btn.outerHTML = '<button class="btn-ghost" id="authBtn">登录</button>';
        $('#authBtn').addEventListener('click', () => this.openAuth());
      }
    },

    /* ---------- 专属计划 ---------- */
    bindPlan() {
      $$('#genderSeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#genderSeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
      }));
      $$('#roleSeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#roleSeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
      }));
      ['conditionChips', 'allergyChips'].forEach(id => {
        $$('#' + id + ' .chip-opt').forEach(btn => btn.addEventListener('click', () => btn.classList.toggle('active')));
      });
      $('#planForm').addEventListener('submit', e => {
        e.preventDefault();
        const profile = this.readProfile();
        const err = this.validateProfile(profile);
        if (err) { this.showToast(err, 'warn'); return; }
        currentProfile = profile;
        const plan = E.buildPlan(profile);
        S.savePlan(plan);
        this.renderPlan(plan);
        $('#recipeKcal').value = plan.target.kcal;
        this.showToast('专属计划已生成', 'success');
        $('#planResult').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      const saved = S.getPlan();
      if (saved) {
        currentProfile = saved.profile;
        this.renderPlan(saved);
        $('#recipeKcal').value = saved.target.kcal;
        this.fillProfileForm(saved.profile);
      }
    },
    readProfile() {
      return {
        gender: $('#genderSeg .seg-opt.active').getAttribute('data-val'),
        age: +$('#age').value, height: +$('#height').value, weight: +$('#weight').value,
        goal: $('#goal').value, activity: $('#activity').value, diet: $('#diet').value,
        role: $('#roleSeg .seg-opt.active').getAttribute('data-val'),
        conditions: $$('#conditionChips .chip-opt.active').map(b => b.getAttribute('data-val')),
        allergies: $$('#allergyChips .chip-opt.active').map(b => b.getAttribute('data-val'))
      };
    },
    fillProfileForm(p) {
      if (!p) return;
      if (p.role) $$('#roleSeg .seg-opt').forEach(b => b.classList.toggle('active', b.getAttribute('data-val') === p.role));
      const activeVals = (arr, sel) => $$('#' + sel + ' .chip-opt').forEach(b => b.classList.toggle('active', (arr || []).includes(b.getAttribute('data-val'))));
      activeVals(p.conditions, 'conditionChips');
      activeVals(p.allergies, 'allergyChips');
    },
    validateProfile(p) {
      if (p.age < 10 || p.age > 100) return '请输入合理年龄（10-100）';
      if (p.height < 120 || p.height > 230) return '请输入合理身高（120-230cm）';
      if (p.weight < 30 || p.weight > 250) return '请输入合理体重（30-250kg）';
      return null;
    },
    renderPlan(plan) {
      const t = plan.target;
      const weeks = plan.weekly.map(w => `<div class="week-item"><b>${w.day}</b><span>${w.focus}</span></div>`).join('');
      const tips = plan.tips.map(x => `<li>${esc(x)}</li>`).join('');
      const s = plan.summary || {};
      const profileTags = [];
      if (s.role) profileTags.push(`<span class="tag">👤 ${esc(s.role)}</span>`);
      (s.conditions || []).forEach(c => profileTags.push(`<span class="tag warn">⚠ ${esc(c)}</span>`));
      (s.allergies || []).forEach(a => profileTags.push(`<span class="tag warn">🚫 ${esc(a)}过敏</span>`));
      if (!profileTags.length) profileTags.push('<span class="tag">✓ 无特殊忌口</span>');
      $('#planResult').innerHTML = `
        <div class="result-card">
          <div class="result-top">
            <div><h3>你的${plan.summary.goal}方案</h3><p style="color:var(--ink-3);font-size:13px">BMI ${plan.summary.bmi} · 基础代谢 ${t.bmr} kcal</p></div>
            <span class="result-badge">每日 ${t.kcal} kcal</span>
          </div>
          <div class="profile-tags">${profileTags.join('')}${(s.avoidCount ? `<span class="tag">已规避 ${s.avoidCount} 类食材</span>` : '')}</div>
          <div class="macro-grid">
            <div class="macro hl"><strong>${t.kcal}</strong><span>目标热量 kcal</span></div>
            <div class="macro"><strong>${t.protein}</strong><span>蛋白质 g</span></div>
            <div class="macro"><strong>${t.carbs}</strong><span>碳水 g</span></div>
            <div class="macro"><strong>${t.fat}</strong><span>脂肪 g</span></div>
          </div>
          <div class="result-section-title">🍽️ 营养目标（每日消耗 ${t.tdee} kcal）</div>
          <div class="tips-list" style="margin-bottom:8px"><li>蛋白质按每公斤体重 ${plan.profile.goal === 'maintain' ? 1.4 : 1.8}g 配置，脂肪占热量的 28%。</li></div>
          <div class="result-section-title">📅 一周训练安排</div>
          <div class="week-list">${weeks}</div>
          <div class="result-section-title">💡 给你的建议</div>
          <ul class="tips-list">${tips}</ul>
        </div>`;
    },

    /* ---------- AI 菜谱 ---------- */
    /** 保存菜单时打上结构版本号，便于识别旧版缓存 */
    persistMenu(menu) {
      menu.version = RECIPE_SCHEMA_VERSION;
      S.saveMenu(menu, RECIPE_SCHEMA_VERSION);
      this.currentMenu = menu;
      return menu;
    },

    bindRecipes() {
      $('#genMenuBtn').addEventListener('click', () => {
        const kcal = +$('#recipeKcal').value || 2000;
        const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
        const menu = E.generateDayMenu(profile, kcal).map(polishLocalMeal);
        this.persistMenu(menu);
        this.renderRecipes(menu);
        this.showToast('今日菜谱已生成', 'success');
      });
      $('#usePlanKcal').addEventListener('click', () => {
        const plan = S.getPlan();
        if (!plan) { this.showToast('请先生成专属计划', 'warn'); return; }
        $('#recipeKcal').value = plan.target.kcal;
        this.showToast('已应用计划目标 ' + plan.target.kcal + ' kcal');
      });

      // AI 定制输入栏：模式切换 / 示例填充 / 生成
      this.recipeMode = 'ingredient';
      this.recipeLastInput = '';
      const input = $('#recipeInput');
      $$('#recipeModeSeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#recipeModeSeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
        this.recipeMode = btn.getAttribute('data-mode');
        input.placeholder = this.recipeMode === 'craving'
          ? '例如：想吃辣一点，但正在减脂' : '例如：家里有鸡胸肉、鸡蛋、西兰花和米饭';
      }));
      $$('#recipeExamples .chip-example').forEach(chip => chip.addEventListener('click', () => {
        const mode = chip.getAttribute('data-mode');
        const segBtn = $('#recipeModeSeg .seg-opt[data-mode="' + mode + '"]');
        if (segBtn) segBtn.click();
        input.value = chip.getAttribute('data-text') || '';
        input.focus();
      }));

      const genBtn = $('#aiRecipeBtn');
      const runGenerate = async () => {
        const text = input.value.trim();
        if (!text) {
          this.showToast(this.recipeMode === 'craving' ? '说说你想吃什么吧' : '先告诉我你有哪些食材', 'warn');
          input.focus();
          return;
        }
        const request = text.slice(0, 160);
        const kcal = Math.max(1000, Math.min(5000, +$('#recipeKcal').value || 2000));
        const bar = $('.recipe-ai-bar');
        genBtn.disabled = true;
        bar.classList.add('is-loading');
        genBtn.textContent = 'AI 思考中…';
        $('#recipeAiNote').textContent = '正在为你搭配四餐，通常需要几秒钟…';
        try {
          const menu = await generateRecipesWithAI(request, this.recipeMode, kcal);
          this.recipeLastInput = request;
          this.persistMenu(menu);
          this.renderRecipes(menu);
          this.showToast(this.recipeMode === 'craving' ? '已按你的口味生成菜谱' : '已用你的食材生成菜谱', 'success');
          $('#recipeAiNote').textContent = '✓ 已根据' + (this.recipeMode === 'craving' ? '你的口味' : '你的食材') +
            '生成，点开卡片查看做法；不想吃某一餐可点「换这餐」单独替换。';
        } catch (err) {
          console.warn('AI 生成菜谱失败，回退本地推荐：', err);
          const code = (err && err.error && err.error.code) || (err && err.code) || '';
          const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
          const menu = E.generateDayMenu(profile, kcal).map(polishLocalMeal);
          this.persistMenu(menu);
          this.renderRecipes(menu);
          if (String(code) === 'capability_disabled') {
            this.showToast('请先在 WorkBuddy 设置中开启该应用的 AI 能力', 'warn');
            $('#recipeAiNote').textContent = '该应用尚未开通 AI 能力：请在 WorkBuddy 设置 → 云服务中开启后重试；当前已回退到本地智能推荐。';
          } else {
            this.showToast('AI 暂不可用，已用本地推荐', 'warn');
            $('#recipeAiNote').textContent = 'AI 服务暂不可用（' + (code || '未知错误') + '），已回退到本地智能推荐，稍后可重试。';
          }
        } finally {
          genBtn.disabled = false;
          bar.classList.remove('is-loading');
          genBtn.textContent = '✦ AI 生成';
        }
      };
      genBtn.addEventListener('click', runGenerate);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runGenerate(); } });

      const saved = S.getMenu();
      if (saved) {
        this.renderRecipes(saved);
        if ((S.getMenuVersion() || saved.version) !== RECIPE_SCHEMA_VERSION || isTooSimilar(saved)) {
          const note = $('#recipeAiNote');
          if (note) note.textContent = '你的菜谱来自旧版本或四餐比较相似，点「AI 生成」可换成新版（差异更大、配图不重复、支持单餐换菜）。';
        }
      }
    },

    /** 只重做某一餐，其余三餐保持不变 */
    async swapMeal(index) {
      const menu = this.currentMenu || S.getMenu();
      if (!menu || !menu[index]) return;
      const target = menu[index];
      const btn = $('.recipe-swap[data-i="' + index + '"]');
      if (btn && btn.disabled) return;
      const kcal = Math.max(100, Math.round(Number(target.kcal) || 400));
      const input = this.recipeLastInput || '家常减脂食材，清淡少油';
      if (btn) { btn.disabled = true; btn.textContent = '换菜中…'; }
      $('#recipeAiNote').textContent = '正在为' + target.meal + '换一道菜…';
      try {
        const fresh = await generateSingleRecipeWithAI(
          target.meal, input, this.recipeMode || 'ingredient', kcal,
          menu.filter((_, i) => i !== index)
        );
        if (!fresh) throw new Error('EMPTY_RESULT');
        fresh.meal = target.meal;
        menu[index] = fresh;
        this.persistMenu(menu);
        this.renderRecipes(menu);
        this.showToast(target.meal + '已换新', 'success');
        $('#recipeAiNote').textContent = '✓ 已单独替换' + target.meal + '，其余三餐没变。';
      } catch (err) {
        console.warn('单餐换菜失败：', err);
        this.showToast('换菜失败，请稍后重试', 'warn');
        $('#recipeAiNote').textContent = '换菜失败：' + aiErrorMessage(err);
        if (btn) { btn.disabled = false; btn.textContent = '↻ 换这餐'; }
      }
    },

    renderRecipes(menu) {
      this.currentMenu = menu || [];
      const images = pickRecipeImages(menu);
      $('#recipeGrid').innerHTML = (menu || []).map((r, i) => {
        const image = images[i];
        const p = Number(r.p) || 0, c = Number(r.c) || 0, f = Number(r.f) || 0;
        const meta = [r.time, r.level, (p || c || f) ? `蛋白 ${p}g · 碳水 ${c}g · 脂肪 ${f}g` : '']
          .filter(Boolean).join(' · ');
        const desc = r.desc || buildRecipeDesc(r.meal, r.items, r.tags);
        return `
        <article class="recipe-card" data-i="${i}">
          <div class="recipe-head">
            <div class="recipe-title-wrap">
              <img class="recipe-thumb" src="${esc(image)}" alt="" aria-hidden="true" loading="lazy">
              <div><div class="recipe-meal">${esc(r.meal)}</div><h3>${esc(r.name)}</h3></div>
            </div>
            <div class="recipe-kcal-badge">${r.kcal}<br><small>kcal</small></div>
          </div>
          <div class="recipe-desc">${esc(desc)}</div>
          <div class="recipe-meta">${esc(meta)}</div>
          <div class="recipe-tags">${(r.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          <div class="recipe-body">
            <div class="recipe-actions">
              <button class="recipe-toggle">查看食材与做法 <span class="chev">⌄</span></button>
              <button class="recipe-swap" data-i="${i}" title="只重做这一餐，其余三餐不变">↻ 换这餐</button>
              <button class="recipe-favorite" data-i="${i}" title="收藏这道菜">${S.isFavorite(r) ? '★ 已收藏' : '☆ 收藏'}</button>
            </div>
            <div class="recipe-detail"><div class="recipe-detail-inner">
              <div class="ingredients">${(r.items || []).map(it => `<span class="ingredient">${esc(it.food)} ${it.grams}g</span>`).join('')}</div>
              <ol class="steps">${(r.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol>
              ${r.tip ? `<div class="recipe-tip"><span>💡</span>${esc(r.tip)}</div>` : ''}
            </div></div>
          </div>
        </article>`;
      }).join('');
      $$('.recipe-toggle').forEach(btn => btn.addEventListener('click', () => btn.closest('.recipe-card').classList.toggle('open')));
      $$('.recipe-swap').forEach(btn => btn.addEventListener('click', () => this.swapMeal(+btn.getAttribute('data-i'))));
      $$('.recipe-favorite').forEach(btn => btn.addEventListener('click', () => {
        const recipe = this.currentMenu[+btn.getAttribute('data-i')];
        if (!recipe) return;
        const added = !S.isFavorite(recipe);
        S.toggleFavorite(recipe);
        btn.textContent = added ? '★ 已收藏' : '☆ 收藏';
        this.renderFavorites();
        this.showToast(added ? '已收藏，可在健康工具中查看' : '已取消收藏', 'success');
      }));
    },

    /* ---------- 饮食社区（云端） ---------- */
    bindCommunity() {
      const postFile = $('#postImage');
      let postDataUrl = null;
      postFile.addEventListener('change', e => {
        const input = e.target;
        const file = input.files && input.files[0];
        if (!file) return;
        if (!isImageFile(file)) { this.showToast('请上传图片文件', 'warn'); input.value = ''; return; }
        const reader = new FileReader();
        reader.onload = ev => {
          postDataUrl = ev.target.result;
          $('#postPreview').src = postDataUrl;
          $('#postPreview').hidden = false;
          $('#postUploadText').textContent = '已选择照片，点击可更换';
          input.value = '';
        };
        reader.onerror = () => { input.value = ''; this.showToast('照片读取失败，请重试', 'warn'); };
        reader.onabort = () => { input.value = ''; };
        reader.readAsDataURL(file);
      });
      $('#postForm').addEventListener('submit', async e => {
        e.preventDefault();
        if (!this.requireLogin()) return;
        const text = $('#postText').value.trim();
        if (!text && !postDataUrl) { this.showToast('写点什么或上传一张照片吧', 'warn'); return; }
        const submit = e.target.querySelector('button[type="submit"]');
        submit.disabled = true; submit.textContent = '发布中…';
        try {
          let imagePath = null;
          if (postDataUrl) {
            this.showToast('正在上传照片…');
            imagePath = await C.uploadImage(postDataUrl);
          }
          await C.addPost('food', {
            category: $('#postGoal').value,
            text: text || '分享我的健康一餐 📷',
            imagePath: imagePath,
            emoji: imagePath ? null : '🍽️'
          });
          $('#postText').value = '';
          postDataUrl = null;
          $('#postPreview').hidden = true;
          $('#postUploadText').textContent = '点击上传你的餐食照片（可选）';
          postFile.value = '';
          await this.loadCloudFeed();
          this.showToast('发布成功，已同步到社区', 'success');
        } catch (err) {
          this.showToast(this.cloudErrorMessage(err), 'warn');
        } finally {
          submit.disabled = false; submit.textContent = '发布动态';
        }
      });
      // 事件委托：点赞 / 收藏 / 转发 / 评论
      $('#feed').addEventListener('click', e => this.onFeedAction(e, 'food', '#feed'));
      $('#feed').addEventListener('submit', e => this.onCommentSubmit(e, 'food', '#feed'));
    },

    cloudErrorMessage(err) {
      if (!err) return '操作失败，请重试';
      if (err.message === '请先登录') return '请先登录后再操作';
      if (err.kind === 'unauthenticated' || err.status === 401) return '登录已过期，请重新登录';
      if (err.message && err.message.indexOf('quota') >= 0) return '云存储额度不足，请稍后重试';
      return err.message || '操作失败，请重试';
    },

    postCardHTML(p, board) {
      const isFood = board === 'food';
      const cat = isFood
        ? `<span class="post-goal">${esc(p.category || '饮食')}</span>`
        : (() => {
            const c = (D.SPORT_CATEGORIES && D.SPORT_CATEGORIES[p.category]) || { label: '分享', icon: '🏃' };
            return `<span class="sport-cat ${esc(p.category)}">${c.icon} ${c.label}</span>`;
          })();
      const stats = (!isFood && p.stats)
        ? `<div class="sport-stats"><span>⏱ <b>${esc(p.stats.minutes)}</b> 分钟</span><span>📏 <b>${esc(p.stats.distance)}</b> km</span><span>🔥 <b>${esc(p.stats.kcal)}</b> kcal</span></div>`
        : '';
      // 中文占位符（如种子数据的“跑步”）不是 emoji，且运动项目已在标题栏显示，跳过
      const emojiOk = p.emoji && !/[\u4e00-\u9fa5]/.test(p.emoji);
      const media = p.imageUrl
        ? `<img class="post-image" src="${esc(p.imageUrl)}" alt="动态照片" />`
        : (emojiOk ? `<div class="post-emoji">${esc(p.emoji)}</div>` : '');
      const comments = (p.comments || []).map(c =>
        `<div class="comment-item"><b>${esc(c.author)}</b>${esc(c.text)}<small>${esc(c.time)}</small></div>`
      ).join('');
      return `<article class="post-card" data-id="${p.id}">
        ${p.own ? '<span class="post-own-badge">我的</span>' : ''}
        <div class="post-head">
          <div class="post-avatar">${esc((p.author || 'B').charAt(0).toUpperCase())}</div>
          <div class="post-meta"><b>${esc(p.author)}</b><span>${esc(p.time)}${!isFood && p.sport ? ' · ' + esc(p.sport) : ''}</span></div>
          ${cat}
        </div>
        ${p.text ? `<p class="post-text">${esc(p.text)}</p>` : ''}
        ${stats}
        ${media}
        <div class="post-actions">
          <button type="button" class="post-action like ${p.liked ? 'liked' : ''}" data-act="like">${p.liked ? '♥' : '♡'} ${p.likes} 赞</button>
          <button type="button" class="post-action comment-toggle" data-act="comment">💬 ${(p.comments || []).length} 条回复</button>
          <button type="button" class="post-action save ${p.saved ? 'saved' : ''}" data-act="save">${p.saved ? '★' : '☆'} ${p.saves} 收藏</button>
          <button type="button" class="post-action share ${p.shared ? 'shared' : ''}" data-act="share">↗ ${p.shares} 转发</button>
        </div>
        <div class="comment-box" hidden>
          ${comments ? `<div class="comment-list">${comments}</div>` : ''}
          <form class="comment-form"><input type="text" placeholder="写下你的回复…" maxlength="200" required /><button type="submit">回复</button></form>
        </div>
      </article>`;
    },

    async onFeedAction(e, board, selector) {
      const btn = e.target.closest('.post-action');
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      const card = btn.closest('.post-card');
      const id = card.getAttribute('data-id');
      if (act === 'comment') {
        const box = card.querySelector('.comment-box');
        if (box) box.hidden = !box.hidden;
        return;
      }
      if (!this.requireLogin()) return;
      btn.disabled = true;
      try {
        await C.toggleReaction(board, id, act);
        await this.loadCloudFeed();
        if (act === 'share') this.showToast('已转发，感谢分享', 'success');
      } catch (err) {
        this.showToast(this.cloudErrorMessage(err), 'warn');
        btn.disabled = false;
      }
    },

    async onCommentSubmit(e, board, selector) {
      const form = e.target.closest('.comment-form');
      if (!form) return;
      e.preventDefault();
      if (!this.requireLogin()) return;
      const input = form.querySelector('input');
      const text = input.value.trim();
      if (!text) return;
      if (!C.isLoggedIn()) return;
      const id = form.closest('.post-card').getAttribute('data-id');
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await C.addComment(board, id, text);
        input.value = '';
        await this.loadCloudFeed();
        this.showToast('回复已发布', 'success');
      } catch (err) {
        this.showToast(this.cloudErrorMessage(err), 'warn');
        btn.disabled = false;
      }
    },

    renderFeed() {
      const container = $('#feed');
      if (!container) return;
      if (!this.cloudCache || !this.cloudCache.length) {
        container.innerHTML = '<div class="feed-empty-inline">还没有动态，登录后来发第一条吧。</div>';
        return;
      }
      const posts = this.feedRows('food');
      container.innerHTML = posts.length
        ? posts.map(p => this.postCardHTML(p, 'food')).join('')
        : '<div class="feed-empty-inline">饮食社区还没有动态，来发第一条吧。</div>';
    },

    /* ---------- 首页今日总览 ---------- */
    /* ---------- 健康工具：饮水 / 收藏 / 购物清单 / 周报 ---------- */
    bindWellness() {
      $$('.water-cup').forEach(btn => btn.addEventListener('click', () => {
        S.addWater(+btn.getAttribute('data-ml'));
        this.renderWater();
        this.renderDashboard();
      }));
      const undo = $('#waterUndo');
      if (undo) undo.addEventListener('click', () => {
        const entries = S.getWaterByDate(todayStr());
        if (!entries.length) { this.showToast('今天还没有饮水记录', 'warn'); return; }
        S.deleteWater(entries[entries.length - 1].id);
        this.renderWater();
        this.renderDashboard();
        this.showToast('已撤销上一次饮水');
      });
      const goalForm = $('#waterGoalForm');
      if (goalForm) {
        $('#waterGoalInput').value = S.getWaterGoal();
        goalForm.addEventListener('submit', e => {
          e.preventDefault();
          const goal = S.setWaterGoal($('#waterGoalInput').value);
          $('#waterGoalInput').value = goal;
          this.renderWater();
          this.renderDashboard();
          this.showToast('饮水目标已保存', 'success');
        });
      }
      const refresh = $('#reportRefresh');
      if (refresh) refresh.addEventListener('click', () => this.renderWellness());
      const addMenu = $('#shoppingFromMenu');
      if (addMenu) addMenu.addEventListener('click', () => {
        const menu = this.currentMenu || S.getMenu();
        if (!menu || !menu.length) { this.showToast('请先生成或打开一份菜谱', 'warn'); return; }
        S.addShoppingItems(menu);
        this.renderShopping();
        this.showToast('当前菜单食材已加入购物清单', 'success');
      });
      const copy = $('#shoppingCopy');
      if (copy) copy.addEventListener('click', async () => {
        const text = W.shoppingText(S.getShoppingList());
        if (!text) { this.showToast('购物清单还是空的', 'warn'); return; }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
          else {
            const area = document.createElement('textarea');
            area.value = text;
            document.body.appendChild(area);
            area.select();
            document.execCommand('copy');
            area.remove();
          }
          this.showToast('购物清单已复制', 'success');
        } catch (e) { this.showToast('复制失败，请手动选择清单内容', 'warn'); }
      });
      const clearChecked = $('#shoppingClearChecked');
      if (clearChecked) clearChecked.addEventListener('click', () => {
        S.clearShopping(true);
        this.renderShopping();
      });
      const clearAll = $('#shoppingClearAll');
      if (clearAll) clearAll.addEventListener('click', () => {
        if (!S.getShoppingList().length) return;
        if (!confirm('确定清空整个购物清单？')) return;
        S.clearShopping(false);
        this.renderShopping();
      });
      this.renderWellness();
      this.renderWater();
    },

    renderWater() {
      const amount = $('#waterAmount');
      if (!amount) return;
      const summary = W.waterSummary(S.getWaterByDate(todayStr()), S.getWaterGoal());
      amount.textContent = summary.total + ' / ' + summary.goal + ' ml';
      $('#waterFill').style.width = summary.percent + '%';
      $('#waterNote').textContent = summary.percent >= 100
        ? '今日饮水目标已达成，继续保持。'
        : summary.total ? '还需 ' + summary.remaining + ' ml，分几次慢慢喝。' : '先喝一杯，给身体补点水。';
      $$('.water-orbs i').forEach((orb, i) => orb.classList.toggle('filled', i < Math.ceil(summary.percent / 12.5)));
    },

    renderWellness() {
      this.renderFavorites();
      this.renderShopping();
      this.renderWeeklyReport();
    },

    renderFavorites() {
      const list = $('#favoriteList');
      if (!list) return;
      const favorites = S.getFavorites();
      $('#favoriteCount').textContent = favorites.length + ' 道菜';
      if (!favorites.length) {
        list.innerHTML = '<div class="wellness-empty">还没有收藏。去 AI 菜谱卡片点「☆ 收藏」，想吃的菜就会出现在这里。</div>';
        return;
      }
      list.innerHTML = favorites.map((r, i) => `
        <article class="favorite-item">
          <div class="favorite-info"><small>${esc(r.meal)} · ${esc(r.kcal)} kcal</small><h4>${esc(r.name)}</h4><p>${esc((r.items || []).map(it => it.food).join('、'))}</p></div>
          <div class="favorite-actions">
            <button type="button" class="btn-ghost" data-shop="${i}">加入清单</button>
            <button type="button" class="btn-ghost" data-remove="${i}">取消收藏</button>
          </div>
        </article>`).join('');
      $$('#favoriteList [data-shop]').forEach(btn => btn.addEventListener('click', () => {
        S.addShoppingItems([favorites[+btn.getAttribute('data-shop')]]);
        this.renderShopping();
        this.showToast('食材已加入购物清单', 'success');
      }));
      $$('#favoriteList [data-remove]').forEach(btn => btn.addEventListener('click', () => {
        const r = favorites[+btn.getAttribute('data-remove')];
        S.removeFavorite(r.name, r.meal);
        this.renderFavorites();
        if (this.currentMenu) this.renderRecipes(this.currentMenu);
        this.showToast('已取消收藏');
      }));
    },

    renderShopping() {
      const list = $('#shoppingList');
      if (!list) return;
      const items = S.getShoppingList();
      if (!items.length) {
        list.innerHTML = '<div class="wellness-empty">清单为空。可以把当前菜单或收藏菜谱的食材加入进来。</div>';
        return;
      }
      const bought = items.filter(i => i.checked).length;
      list.innerHTML = '<div class="shopping-progress">已买 ' + bought + ' / ' + items.length + ' 项</div>' + items.map(i => `
        <div class="shopping-item ${i.checked ? 'checked' : ''}">
          <label><input type="checkbox" data-id="${esc(i.id)}" ${i.checked ? 'checked' : ''} /><span class="shopping-name">${esc(i.name)}</span></label>
          <b>${W.round(i.grams, 1)}g</b>
          <button type="button" class="shopping-del" data-id="${esc(i.id)}" title="删除">×</button>
        </div>`).join('');
      $$('#shoppingList input[type="checkbox"]').forEach(box => box.addEventListener('change', () => {
        S.toggleShopping(box.getAttribute('data-id'));
        this.renderShopping();
      }));
      $$('#shoppingList .shopping-del').forEach(btn => btn.addEventListener('click', () => {
        S.deleteShopping(btn.getAttribute('data-id'));
        this.renderShopping();
      }));
    },

    renderWeeklyReport() {
      const metrics = $('#reportMetrics');
      if (!metrics) return;
      const plan = S.getPlan();
      const report = W.buildWeeklyReport({
        food: S.getFoodLog(), logs: S.getLog(), weights: S.getWeights(),
        water: S.getWaterLog(), kcalGoal: S.getKcalGoal() || (plan && plan.target && plan.target.kcal),
        waterGoal: S.getWaterGoal()
      }, todayStr());
      $('#reportPeriod').textContent = report.start + ' 至 ' + report.end;
      const s = report.summary;
      const cards = [
        ['日均摄入', s.avgIntake, 'kcal'],
        ['运动消耗', s.totalBurn, 'kcal'],
        ['日均饮水', s.avgWater, 'ml'],
        ['热量达标', s.energyTargetDays, '/ 7 天'],
        ['体重变化', s.weightChange == null ? '—' : (s.weightChange > 0 ? '+' : '') + s.weightChange, 'kg']
      ];
      metrics.innerHTML = cards.map(c => '<div class="report-metric"><span>' + c[0] + '</span><strong>' + c[1] + '<small>' + c[2] + '</small></strong></div>').join('');
      const maxIntake = Math.max(1, ...report.days.map(d => d.intake));
      const bars = report.days.map((d, i) => {
        const height = d.intake ? Math.max(6, Math.round(d.intake / maxIntake * 86)) : 2;
        const weekday = ['日', '一', '二', '三', '四', '五', '六'][new Date(d.date + 'T12:00:00').getDay()];
        return '<div class="report-bar-col"><small>' + d.intake + '</small><div class="report-bar" style="height:' + height + 'px" title="' + d.date + '：' + d.intake + ' kcal"></div><span>周' + weekday + '</span></div>';
      }).join('');
      $('#reportChart').innerHTML = '<div class="report-bars">' + bars + '</div>';
      $('#reportInsights').innerHTML = W.reportInsight(report).map(n => '<p>• ' + esc(n) + '</p>').join('');
    },

    bindDashboard() {
      const dashDate = $('#dashDate');
      if (dashDate) dashDate.textContent = todayStr() + ' · ' + ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()];

      const kForm = $('#kcalGoalForm');
      if (kForm) {
        const savedKcal = S.getKcalGoal();
        if (savedKcal) $('#kcalGoalInput').value = savedKcal;
        kForm.addEventListener('submit', e => {
          e.preventDefault();
          const kcal = +$('#kcalGoalInput').value;
          if (!(kcal >= 800 && kcal <= 6000)) { this.showToast('请输入 800-6000 kcal 的目标', 'warn'); return; }
          S.setKcalGoal(kcal);
          this.renderEnergy();
          this.showToast('每日目标已设为 ' + kcal + ' kcal', 'success');
        });
      }

      const wForm = $('#weightForm');
      if (wForm) {
        $('#weightDate').value = todayStr();
        const goal = S.getWeightGoal();
        if (goal) $('#weightGoal').value = goal;
        wForm.addEventListener('submit', e => {
          e.preventDefault();
          const date = $('#weightDate').value;
          const kg = +$('#weightValue').value;
          if (!date) { this.showToast('请选择日期', 'warn'); return; }
          if (!(kg >= 20 && kg <= 300)) { this.showToast('请输入 20-300 kg 的体重', 'warn'); return; }
          const goalVal = +$('#weightGoal').value;
          if (goalVal >= 20 && goalVal <= 300) S.setWeightGoal(goalVal);
          S.addWeight({ date, weight: kg, at: Date.now() });
          $('#weightValue').value = '';
          this.renderDashboard();
          this.showToast('体重已记录', 'success');
        });
      }

      const dForm = $('#diaryForm');
      if (dForm) {
        $('#diaryDate').value = todayStr();
        $('#diaryDate').addEventListener('change', () => this.renderDiary());
        dForm.addEventListener('submit', e => {
          e.preventDefault();
          const name = $('#diaryName').value.trim();
          const kcal = +$('#diaryKcal').value;
          if (!name) { this.showToast('请填写食物名称', 'warn'); return; }
          if (!(kcal >= 0 && kcal <= 5000)) { this.showToast('请输入合理的热量', 'warn'); return; }
          const date = $('#diaryDate').value || todayStr();
          S.addFoodEntry({ id: 'f' + Date.now() + Math.random().toString(36).slice(2, 6), date, time: nowTime(), meal: inferMeal(), name, kcal: Math.round(kcal), source: 'manual' });
          $('#diaryName').value = ''; $('#diaryKcal').value = '';
          this.renderDashboard();
          this.showToast('已补记到饮食日记', 'success');
        });
      }
      this.renderDashboard();
    },

    /** 把识别出的食物写入饮食日记 */
    logRecognizedFood(foods, meal) {
      const t = sumAIFoods(foods);
      const kcal = Math.round(t.kcal);
      if (!kcal && !(t.p || t.c || t.f)) { this.showToast('识别结果没有热量数据，无法记录', 'warn'); return; }
      const names = foods.slice(0, 4).map(f => f.name).join('、');
      S.addFoodEntry({
        id: 'f' + Date.now() + Math.random().toString(36).slice(2, 6),
        date: todayStr(), time: nowTime(), meal: meal || inferMeal(),
        name: names + (foods.length > 4 ? ' 等' : ''),
        note: foods.map(f => f.name + ' ' + f.grams + 'g').join('，'),
        kcal, p: Math.round(t.p), c: Math.round(t.c), f: Math.round(t.f), source: 'photo'
      });
      const diaryDate = $('#diaryDate');
      if (diaryDate) diaryDate.value = todayStr();
      this.renderDashboard();
      this.showToast('已记入今日饮食日记', 'success');
    },

    renderDashboard() {
      this.renderEnergy();
      this.renderWeightCard();
      this.renderDiary();
      this.renderWater();
      this.renderWeeklyReport();
    },

    renderEnergy() {
      const box = $('#dashEnergy');
      if (!box) return;
      const plan = S.getPlan();
      const manual = S.getKcalGoal();
      const planKcal = plan && plan.target ? Math.round(Number(plan.target.kcal) || 0) : 0;
      const target = manual || planKcal;
      const input = $('#kcalGoalInput');
      if (input && document.activeElement !== input && !input.value) input.value = target || '';
      const hint = $('#kcalGoalHint');
      if (hint) hint.textContent = manual
        ? '已保存你的目标；想改直接改数字再点设置。'
        : planKcal ? '当前用的是专属计划的目标，可在此覆盖。' : '填一次即可，之后每天自动套用。';
      const intake = S.getFoodsByDate(todayStr()).reduce((s, e) => s + (Number(e.kcal) || 0), 0);
      const burn = S.getTodayLogs().reduce((s, e) => s + (Number(e.kcal) || 0), 0);
      const left = target ? target + burn - intake : 0;
      $('#energyTarget').textContent = target ? target : '—';
      $('#energyIntake').textContent = intake;
      $('#energyBurn').textContent = burn;
      $('#energyLeft').textContent = target ? (left >= 0 ? left : 0) : '—';
      $('#energyLeft').style.color = target && left < 0 ? '#c0392b' : '';
      const fill = $('#energyFill');
      if (target) {
        const pct = Math.max(0, Math.min(100, intake / (target + burn) * 100));
        fill.style.width = pct.toFixed(1) + '%';
        fill.style.background = intake > target + burn ? '#c0392b' : '#1d1d1f';
      } else {
        fill.style.width = '0%';
      }
      const foot = $('#energyFoot');
      if (!target) foot.textContent = '在上方填入每日目标热量即可开始统计。';
      else if (left < 0) foot.textContent = '今天已超出目标 ' + Math.abs(left) + ' kcal，晚上清淡些就好。';
      else if (intake === 0) foot.textContent = '今天还没有记录饮食，拍照识别后可以一键记入。';
      else foot.textContent = '目标 ' + target + ' + 运动 ' + burn + ' − 已摄入 ' + intake + ' = 还可摄入 ' + left + ' kcal。';
    },

    renderWeightCard() {
      const chart = $('#weightChart');
      if (!chart) return;
      const weights = S.getWeights();
      chart.innerHTML = weightChartSVG(weights);
      const delta = $('#weightDelta');
      const progress = $('#weightProgress');
      if (!weights.length) {
        if (delta) delta.textContent = '';
        progress.innerHTML = '';
        return;
      }
      const first = weights[0], last = weights[weights.length - 1];
      const diff = +(last.weight - first.weight).toFixed(1);
      if (delta) delta.textContent = diff < 0 ? '较首次 −' + Math.abs(diff) + ' kg' : diff > 0 ? '较首次 +' + diff + ' kg' : '与首次持平';
      const goal = S.getWeightGoal();
      const start = first.weight, current = last.weight;
      if (!goal || Math.abs(goal - start) < 0.05) {
        progress.innerHTML = '<div class="wp-row"><span>起始 ' + start + ' kg</span><span>当前 <b>' + current + ' kg</b></span></div>';
        return;
      }
      const total = start - goal;
      const done = start - current;
      let pct = total !== 0 ? Math.round(done / total * 100) : 100;
      pct = Math.max(0, Math.min(100, pct));
      const milestones = pct >= 100 ? '🎉 目标达成！' : pct >= 75 ? '就快到了，保持住' : pct >= 50 ? '已经走完一半' : pct >= 25 ? '第一步迈出去了' : '慢慢来，会到的';
      progress.innerHTML = `<div class="wp-row"><span>起始 <b>${start}</b></span><span>当前 <b>${current}</b></span><span>目标 <b>${goal}</b> kg</span></div>
        <div class="energy-track"><div class="energy-fill" style="width:${pct}%"></div></div>
        <div class="wp-note">已完成 ${pct}% · ${milestones}</div>`;
    },

    renderDiary() {
      const list = $('#diaryList');
      if (!list) return;
      const date = ($('#diaryDate') && $('#diaryDate').value) || todayStr();
      const entries = S.getFoodsByDate(date);
      const count = $('#diaryCount');
      if (count) count.textContent = entries.length ? entries.length + ' 条记录' : '';
      if (!entries.length) {
        list.innerHTML = '<div class="diary-empty">这一天还没有饮食记录。</div>';
        return;
      }
      const total = entries.reduce((s, e) => s + (Number(e.kcal) || 0), 0);
      list.innerHTML = `<div class="diary-total">当日合计 <b>${total}</b> kcal</div>` + entries.map(e => `
        <div class="diary-item" data-id="${esc(e.id)}">
          <div class="diary-info"><b>${esc(e.meal || '')} · ${esc(e.name)}</b><small>${esc(e.time || '')} · ${esc(e.source === 'photo' ? '拍照识别' : '手动补记')}${e.note ? ' · ' + esc(e.note) : ''}</small></div>
          <span class="diary-kcal">${esc(e.kcal || 0)} kcal</span>
          <button type="button" class="diary-del" title="删除">删除</button>
        </div>`).join('');
      $$('#diaryList .diary-del').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.closest('.diary-item').getAttribute('data-id');
        if (!confirm('删除这条饮食记录？')) return;
        S.deleteFoodEntry(id);
        this.renderDashboard();
        this.showToast('已删除');
      }));
    },

    /* ---------- 首页拍照测热量 ---------- */
    bindKcal() {
      const kcalFile = $('#kcalImage');
      kcalFile.addEventListener('change', async e => {
        const input = e.target;
        const file = input.files && input.files[0];
        if (!file) return;
        if (!isImageFile(file)) { this.showToast('请上传图片文件', 'warn'); input.value = ''; return; }
        const reader = new FileReader();
        reader.onload = async ev => {
          const dataUrl = ev.target.result;
          input.value = '';
          const img = new Image();
          img.onload = async () => {
            $('#kcalUploadText').textContent = '已选择照片，点击可更换';
            $('#kcalResult').innerHTML = `
              <div class="kcal-loading">
                <div class="kcal-spinner"></div>
                <p>AI 正在识别食物…</p>
                <small>首次调用可能需要几秒</small>
              </div>`;
            try {
              const small = compressImage(img, 1024, 0.82);
              const result = await recognizeWithAI(small);
              this.renderAIKcalResult(dataUrl, result.foods, result.note);
            } catch (err) {
              console.warn('AI 识别失败，降级到本地估算：', err);
              const stats = E.analyzeImage(img);
              this.renderKcalResult(dataUrl, stats);
              this.showToast(aiErrorMessage(err), 'warn');
            }
          };
          img.onerror = () => this.showToast('照片无法解析，请改用 JPEG 图片或截图', 'warn');
          img.src = dataUrl;
        };
        reader.onerror = () => { input.value = ''; this.showToast('照片读取失败，请重试', 'warn'); };
        reader.onabort = () => { input.value = ''; };
        reader.readAsDataURL(file);
      });
    },
    renderKcalResult(dataUrl, stats) {
      const picks = E.detectFoodsFromImage(stats);
      const draw = () => {
        const est = E.estimateMeal(picks);
        $('#kcalResult').innerHTML = `
          <img class="preview-img" src="${dataUrl}" alt="餐食照片" />
          <div class="kcal-total"><strong>${est.kcal}</strong><span>kcal 估算总量</span></div>
          <div class="kcal-macros">
            <div><b>${est.p}g</b><span>蛋白质</span></div>
            <div><b>${est.c}g</b><span>碳水</span></div>
            <div><b>${est.f}g</b><span>脂肪</span></div>
          </div>
          <div class="result-section-title">识别到的食物（可调整克数）</div>
          <div class="food-chips">
            ${picks.map((p, i) => `<div class="food-chip"><b>${esc(p.name)}</b><input type="number" class="food-g" data-i="${i}" value="${p.g}" min="0" /><small>g</small></div>`).join('')}
          </div>
          <p class="kcal-note">⚠️ 本地智能引擎基于照片色调的启发式估算，仅供粗略参考。调整克数可获得更贴近的结果。</p>
          <button type="button" class="btn-dark log-diary-btn" id="logFoodBtn">＋ 记入今日饮食日记</button>`;
        $$('#kcalResult .food-g').forEach(inp => inp.addEventListener('change', () => {
          const i = +inp.getAttribute('data-i');
          picks[i].g = Math.max(0, +inp.value || 0);
          const est = E.estimateMeal(picks);
          const totalEl = $('#kcalResult .kcal-total strong');
          if (totalEl) totalEl.textContent = est.kcal;
          const macros = $('#kcalResult .kcal-macros').querySelectorAll('b');
          if (macros.length === 3) { macros[0].textContent = est.p + 'g'; macros[1].textContent = est.c + 'g'; macros[2].textContent = est.f + 'g'; }
        }));
        const logBtn = $('#logFoodBtn');
        if (logBtn) logBtn.addEventListener('click', () => {
          const est = E.estimateMeal(picks);
          const foods = picks.map(p => ({ name: p.name, grams: p.g, kcal: est.kcal / Math.max(1, picks.length), p: est.p / Math.max(1, picks.length), c: est.c / Math.max(1, picks.length), f: est.f / Math.max(1, picks.length) }));
          this.logRecognizedFood(foods, inferMeal());
          logBtn.textContent = '✓ 已记入日记'; logBtn.disabled = true;
        });
      };
      draw();
    },
    renderAIKcalResult(dataUrl, foods, note) {
      const paint = () => {
        const t = sumAIFoods(foods);
        $('#kcalResult').innerHTML = `
          <div class="ai-badge"><span class="ai-dot"></span>AI 视觉识别</div>
          <img class="preview-img" src="${dataUrl}" alt="餐食照片" />
          <div class="kcal-total"><strong>${Math.round(t.kcal)}</strong><span>kcal 估算总量</span></div>
          <div class="kcal-macros">
            <div><b>${Math.round(t.p)}g</b><span>蛋白质</span></div>
            <div><b>${Math.round(t.c)}g</b><span>碳水</span></div>
            <div><b>${Math.round(t.f)}g</b><span>脂肪</span></div>
          </div>
          ${note ? `<p class="ai-note">${esc(note)}</p>` : ''}
          <div class="result-section-title">识别到的食物（可调整克数）</div>
          <div class="food-chips">
            ${foods.map((p, i) => `<div class="food-chip"><b>${esc(p.name)}</b><input type="number" class="food-g" data-i="${i}" value="${p.grams}" min="0" /><small>g</small></div>`).join('')}
          </div>
          <p class="kcal-note">AI 视觉模型的估算仅供参考，实际热量因烹饪方式、食材差异会有浮动。调整克数可获得更贴近的结果。</p>
          <button type="button" class="btn-dark log-diary-btn" id="logFoodBtn">＋ 记入今日饮食日记</button>`;
        $$('#kcalResult .food-g').forEach(inp => inp.addEventListener('change', () => {
          const i = +inp.getAttribute('data-i');
          foods[i].grams = Math.max(1, +inp.value || 0);
          const s = sumAIFoods(foods);
          const totalEl = $('#kcalResult .kcal-total strong');
          if (totalEl) totalEl.textContent = Math.round(s.kcal);
          const macros = $('#kcalResult .kcal-macros').querySelectorAll('b');
          if (macros.length === 3) {
            macros[0].textContent = Math.round(s.p) + 'g';
            macros[1].textContent = Math.round(s.c) + 'g';
            macros[2].textContent = Math.round(s.f) + 'g';
          }
        }));
        const logBtn = $('#logFoodBtn');
        if (logBtn) logBtn.addEventListener('click', () => {
          this.logRecognizedFood(foods, inferMeal());
          logBtn.textContent = '✓ 已记入日记'; logBtn.disabled = true;
        });
      };
      paint();
    },

    /* ---------- 运动方案 ---------- */
    bindExercise() {
      $('#exerciseForm').addEventListener('submit', e => {
        e.preventDefault();
        const profile = currentProfile || { weight: 65, goal: 'maintain' };
        const days = +$('#exDays').value, minutes = +$('#exMinutes').value, equip = $('#exEquip').value;
        if (days < 1 || days > 7) { this.showToast('训练天数 1-7 之间', 'warn'); return; }
        const plan = E.buildExercise(profile, days, minutes, equip);
        S.saveExercise(plan);
        this.renderExercise(plan);
      });
      const saved = S.getExercise();
      if (saved) this.renderExercise(saved);
    },
    renderExercise(plan) {
      const list = plan.schedule.map(x => `
        <div class="ex-item"><span class="ex-day">${x.day}</span><div><b>${esc(x.name)}</b><small>${esc(x.desc)} · ${x.minutes} 分钟</small></div><span class="ex-type">${esc(x.type)} · 约${x.burn}kcal</span></div>
      `).join('');
      $('#exerciseResult').innerHTML = `
        <div class="ex-summary">
          <div><span>每周训练</span><strong>${plan.days} 天</strong></div>
          <div><span>单次时长</span><strong>${plan.minutes} 分</strong></div>
          <div class="ex-burn"><span>预计周消耗</span><strong>${plan.totalBurn} kcal</strong></div>
        </div>
        <div class="ex-list">${list}</div>`;
    },

    /* ---------- 运动打卡 + 地图轨迹 ---------- */
    bindFitness() {
      $('#checkinForm').addEventListener('submit', e => {
        e.preventDefault();
        const typeId = $('#checkinType').value;
        const minutes = +$('#checkinMinutes').value;
        const distance = parseFloat($('#checkinDistance').value) || 0;
        if (!isFinite(minutes) || minutes < 1 || minutes > 600) { this.showToast('时长请填 1-600 分钟', 'warn'); return; }
        if (distance < 0 || distance > 500) { this.showToast('距离数值不合理', 'warn'); return; }
        const weight = (currentProfile && currentProfile.weight) || 65;
        const mult = { easy: .85, normal: 1, hard: 1.2 }[$('#checkinIntensity').value] || 1;
        const kcal = Math.round(metFor(typeId) * mult * weight * minutes / 60);
        S.addLog({
          id: 'c' + Date.now(), date: todayStr(), time: nowTime(),
          typeId: typeId, typeLabel: labelFor(typeId, $('#checkinType')),
          minutes: minutes, kcal: kcal,
          distance: +distance.toFixed(2),
          avgSpeed: distance > 0 ? +(distance / (minutes / 60)).toFixed(1) : 0,
          note: $('#checkinNote').value.trim().slice(0, 200), source: 'manual'
        });
        $('#checkinNote').value = '';
        this.renderFitness();
        if (this.renderEnergy) this.renderEnergy();
        this.showToast('打卡成功，继续保持！', 'success');
      });

      $$('#sportMode .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#sportMode .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
        if (T && this.mapReady) T.setMode(btn.getAttribute('data-mode'));
      }));

      $('#trackStart').addEventListener('click', () => {
        if (!T || !this.mapReady) { this.showToast('地图组件未就绪', 'warn'); return; }
        if (T.start()) this.showToast('开始记录，请保持移动', 'success');
        else this.showToast('无法启动定位', 'warn');
      });
      $('#trackPause').addEventListener('click', () => { if (T && T.pause()) this.showToast('已暂停，可继续记录'); });
      $('#trackStop').addEventListener('click', () => this.finishTrack());

      this.renderFitness();
    },

    onFitnessShown() {
      if (this.mapReady || !T || !$('#map')) return;
      this.mapReady = true;
      const saved = S.getPlan();
      const weight = (currentProfile && currentProfile.weight) ||
        (saved && saved.profile && saved.profile.weight) || 65;
      const self = this;
      T.init($('#map'), {
        mode: 'run',
        weight: weight,
        onUpdate: (s, msg) => self.mapUpdate(s, msg)
      });
    },

    mapUpdate(s, msg) {
      if (!$('#tkDistance')) return;
      $('#tkDistance').textContent = s.distanceKm.toFixed(2);
      $('#tkSpeed').textContent = s.avgSpeed.toFixed(1);
      $('#tkDuration').textContent = s.duration;
      $('#tkKcal').textContent = s.kcal;
      const status = $('#mapStatus');
      status.textContent = s.status === 'running' ? '记录中 · GPS' : s.status === 'paused' ? '已暂停' : s.status === 'finished' ? '已完成' : '未开始';
      status.className = 'map-status' + (s.status === 'running' ? ' running' : s.status === 'paused' ? ' paused' : '');
      $('#trackStart').textContent = s.status === 'paused' ? '继续记录' : '开始记录';
      $('#trackStart').disabled = s.status === 'running';
      $('#trackPause').disabled = s.status !== 'running';
      $('#trackStop').disabled = !(s.status === 'running' || s.status === 'paused') || s.points < 2;
      if (msg && msg.indexOf('已就绪') !== -1) this.showToast(msg, 'success');
      else if (msg) this.showToast(msg, 'warn');
    },

    finishTrack() {
      if (!T) return;
      const s = T.stop();
      if (!s) return;
      if (s.points < 2 || s.distanceKm < .01) { this.showToast('轨迹太短，未生成打卡', 'warn'); return; }
      const entry = {
        id: 'c' + Date.now(), date: todayStr(), time: nowTime(),
        typeId: T.mode, typeLabel: s.modeLabel,
        minutes: Math.max(1, Math.round(s.minutes)),
        duration: s.duration, seconds: Math.floor(s.minutes * 60),
        kcal: s.kcal, distance: +s.distanceKm.toFixed(2),
        avgSpeed: +s.avgSpeed.toFixed(1), note: '', source: 'map'
      };
      S.addLog(entry);
      this.renderFitness();
      if (this.renderEnergy) this.renderEnergy();
      const box = $('#trackFinish');
      box.hidden = false;
      box.innerHTML = `
        <b>✓ 本次${esc(entry.typeLabel)}已记录</b><br />
        ${entry.distance} km · ${entry.duration || entry.minutes + ' 分钟'} · 平均 ${entry.avgSpeed} km/h · 约 ${entry.kcal} kcal<br />
        <button type="button" class="link-btn" id="shareTrackBtn" style="margin-top:8px">分享到运动社区 →</button>`;
      $('#shareTrackBtn').addEventListener('click', () => this.shareTrack(entry));
      this.showToast('运动已打卡', 'success');
    },

    shareTrack(entry) {
      pendingShare = { text: `刚完成${entry.typeLabel} ${entry.distance} km，用时 ${entry.duration || entry.minutes + ' 分钟'}，平均 ${entry.avgSpeed} km/h，消耗约 ${entry.kcal} kcal。`, type: entry.typeLabel };
      this.goPage('sport-community');
      $('#sportPostText').value = pendingShare.text;
      $('#sportPostType').value = pendingShare.type;
      $$('#sportCategorySeg .seg-opt').forEach(b => b.classList.toggle('active', b.getAttribute('data-val') === 'share'));
      pendingShare = null;
    },

    renderFitness() {
      const logs = S.getLog();
      const today = logs.filter(e => e.date === todayStr());
      const since = new Date(); since.setDate(since.getDate() - 6);
      const weekStart = dateStr(since);
      const week = logs.filter(e => e.date && e.date >= weekStart);
      const sumMin = arr => arr.reduce((a, b) => a + (Number(b.minutes) || 0), 0);
      const sumKcal = arr => arr.reduce((a, b) => a + (Number(b.kcal) || 0), 0);
      $('#fitStats').innerHTML = `
        <div class="fit-stat"><strong>${sumMin(today)}</strong><span>今日运动（分钟）</span></div>
        <div class="fit-stat"><strong>${sumKcal(today)}</strong><span>今日消耗（kcal）</span></div>
        <div class="fit-stat"><strong>${calcStreak(logs)}</strong><span>连续打卡（天）</span></div>
        <div class="fit-stat"><strong>${sumKcal(week)}</strong><span>近 7 天消耗（kcal）</span></div>`;

      $('#checkinHistory').innerHTML = logs.length ? logs.slice(0, 8).map(e => `
        <div class="checkin-item" data-id="${esc(e.id)}">
          <div class="checkin-icon">${e.source === 'map' ? '⌁' : '✓'}</div>
          <div class="checkin-info">
            <b>${esc(e.typeLabel || '运动')} · ${esc(e.duration || (e.minutes || 0) + ' 分钟')}</b>
            <small>${esc(e.date || '')} ${esc(e.time || '')}${e.distance ? ' · ' + e.distance + ' km' : ''}${e.avgSpeed ? ' · ' + e.avgSpeed + ' km/h' : ''}${e.note ? ' · ' + esc(e.note) : ''}</small>
          </div>
          <span class="checkin-kcal">${esc(e.kcal || 0)} kcal</span>
          <button type="button" class="checkin-del" title="删除这条记录">删除</button>
        </div>`).join('') : '<div class="checkin-empty">还没有打卡记录，今天就开始吧。</div>';
      $$('#checkinHistory .checkin-del').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.closest('.checkin-item').getAttribute('data-id');
        if (!confirm('删除这条打卡记录？')) return;
        S.deleteLog(id);
        this.renderFitness();
        if (this.renderEnergy) this.renderEnergy();
        this.showToast('已删除');
      }));

      const sel = $('#sportPostLog');
      if (sel) {
        sel.innerHTML = '<option value="">不关联</option>' + logs.slice(0, 10).map(e =>
          `<option value="${esc(e.id)}">${esc(e.date)} ${esc(e.typeLabel || '运动')} ${esc(e.minutes || 0)} 分钟</option>`
        ).join('');
      }
    },

    /* ---------- 运动分享社区（云端） ---------- */
    bindSportCommunity() {
      this.sportFilter = 'all';
      $$('#sportCategorySeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#sportCategorySeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
      }));
      $$('#sportFeedTabs .feed-tab').forEach(btn => btn.addEventListener('click', () => {
        $$('#sportFeedTabs .feed-tab').forEach(b => b.classList.toggle('active', b === btn));
        this.sportFilter = btn.getAttribute('data-filter');
        this.renderSportFeed(this.sportFilter);
      }));

      const sportFile = $('#sportPostImage');
      let sportDataUrl = null;
      sportFile.addEventListener('change', e => {
        const input = e.target;
        const file = input.files && input.files[0];
        if (!file) return;
        if (!isImageFile(file)) { this.showToast('请上传图片文件', 'warn'); input.value = ''; return; }
        const reader = new FileReader();
        reader.onload = ev => {
          sportDataUrl = ev.target.result;
          $('#sportPostPreview').src = sportDataUrl;
          $('#sportPostPreview').hidden = false;
          $('#sportPostUploadText').textContent = '已选择照片，点击可更换';
          input.value = '';
        };
        reader.onerror = () => { input.value = ''; this.showToast('照片读取失败，请重试', 'warn'); };
        reader.onabort = () => { input.value = ''; };
        reader.readAsDataURL(file);
      });

      $('#sportPostForm').addEventListener('submit', async e => {
        e.preventDefault();
        if (!this.requireLogin()) return;
        const text = $('#sportPostText').value.trim();
        if (!text && !sportDataUrl) { this.showToast('写点内容再发布吧', 'warn'); return; }
        const submit = e.target.querySelector('button[type="submit"]');
        submit.disabled = true; submit.textContent = '发布中…';
        try {
          let imagePath = null;
          if (sportDataUrl) {
            this.showToast('正在上传照片…');
            imagePath = await C.uploadImage(sportDataUrl);
          }
          const cat = $('#sportCategorySeg .seg-opt.active').getAttribute('data-val');
          const logId = $('#sportPostLog').value;
          const log = logId ? S.getLog().find(x => x.id === logId) : null;
          await C.addPost('sport', {
            category: cat,
            sport: $('#sportPostType').value,
            text: text || '分享我的运动瞬间 📷',
            imagePath: imagePath,
            emoji: imagePath ? null : '🏃',
            stats: log ? { minutes: log.minutes || 0, distance: log.distance || 0, kcal: log.kcal || 0 } : null
          });
          $('#sportPostText').value = '';
          sportDataUrl = null;
          $('#sportPostPreview').hidden = true;
          $('#sportPostUploadText').textContent = '点击上传运动照片（可选）';
          sportFile.value = '';
          $$('#sportFeedTabs .feed-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-filter') === 'all'));
          this.sportFilter = 'all';
          await this.loadCloudFeed();
          this.showToast('发布成功，已同步到社区', 'success');
        } catch (err) {
          this.showToast(this.cloudErrorMessage(err), 'warn');
        } finally {
          submit.disabled = false; submit.textContent = '发布到运动社区';
        }
      });

      $('#sportFeed').addEventListener('click', e => this.onFeedAction(e, 'sport', '#sportFeed'));
      $('#sportFeed').addEventListener('submit', e => this.onCommentSubmit(e, 'sport', '#sportFeed'));
    },

    renderSportFeed(filter) {
      const container = $('#sportFeed');
      if (!container) return;
      let posts = this.feedRows('sport');
      if (filter && filter !== 'all') posts = posts.filter(p => p.category === filter);
      container.innerHTML = posts.length
        ? posts.map(p => this.postCardHTML(p, 'sport')).join('')
        : '<div class="empty-state wide"><div class="empty-icon">🏃</div><h3>这个分类还没有动态</h3><p>来发第一条吧。</p></div>';
    },

    /* ---------- 其他 ---------- */
    bindMisc() {
      $('#resetBtn').addEventListener('click', () => {
        if (!confirm('确定要清除本地的个人数据吗？此操作不可恢复。')) return;
        S.resetAll();
        this.showToast('本地个人数据已清除');
        location.hash = 'home';
        location.reload();
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') this.closeAuth(); });
    }
  };

  global.BalanceApp = App;
  document.addEventListener('DOMContentLoaded', () => App.init());
})(window);
