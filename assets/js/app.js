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

  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 社区图片上限：10 MB

  let currentProfile = null; // 当前填的身体数据
  let pendingShare = null;   // 地图打卡后带到运动社区的内容

  /** 社区图片校验：类型 + 大小，避免超大 base64 拖慢主线程或耗尽云存储 */
  function validateImageFile(file) {
    if (!isImageFile(file)) return '请上传图片文件';
    if (file.size && file.size > MAX_UPLOAD_BYTES) return '图片不能超过 10 MB，请压缩后重试';
    return '';
  }

  /** 读取并压缩图片：统一上传到 1024px / JPEG，避免超大 base64 */
  function readCompressedImage(file, done, fail) {
    const reader = new FileReader();
    reader.onload = ev => {
      const src = String(ev.target.result || '');
      const img = new Image();
      img.onload = () => {
        let out = src;
        try { out = compressImage(img, 1024, 0.82); } catch (e) { out = src; }
        done(out);
      };
      img.onerror = () => done(src);
      img.src = src;
    };
    reader.onerror = () => fail();
    reader.onabort = () => { /* 用户取消，不提示 */ };
    reader.readAsDataURL(file);
  }

  /** 云端不可用时的本地兜底：把种子数据与本地发帖转换为云端同构行 */
  function buildOfflineFeedRows() {
    const rows = [];
    const toRow = (p, board) => ({
      kind: 'post', board: board, id: 'offline-' + p.id,
      owner_name: p.author || 'balance 用户', owner_id: '',
      category: board === 'food' ? (p.goal || p.category || '') : (p.category || ''),
      sport: p.sport || '', text: p.text || '', emoji: p.emoji || '',
      stats: p.stats || null,
      image_path: String(p.image_path || '').indexOf('local:') === 0 ? p.image_path : (String(p.image_path || '').indexOf('data:') === 0 ? p.image_path : ''),
      time: p.time || '', created_at: '', offline: true,
      seed_likes: Number(p.likes) || 0,
      seed_comments: (p.comments || []).map(c => ({ author: c.author || 'balance 用户', text: c.text || '', time: c.time || '' }))
    });
    try {
      (S.getPosts() || []).forEach(p => rows.push(toRow(p, 'food')));
      (S.getSportPosts() || []).forEach(p => rows.push(toRow(p, 'sport')));
    } catch (e) {
      console.warn('[offline] 本地动态读取失败', e);
    }
    return rows;
  }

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
  const RECIPE_SCHEMA_VERSION = 4;
  const MEAL_SLOTS = ['早餐', '午餐', '晚餐', '加餐'];
  /** 默认三餐，用户可在页面上切换到四餐（含加餐） */
  function mealSlots(count) {
    return Number(count) === 4 ? MEAL_SLOTS.slice() : MEAL_SLOTS.slice(0, 3);
  }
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
    '你是一位有 10 年经验的专业中文减脂营养师兼私厨，擅长用丰富多样的普通食材做得好吃、好坚持。' +
    '按用户指定的餐次数搭配：三餐为早餐/午餐/晚餐，四餐再加加餐；不得自行增加或减少餐次。' +
    '严格只输出 JSON，不要输出解释文字、不要 markdown 代码块。' +
    '输出格式：{"meals":[{"meal":"早餐","name":"菜名","desc":"一句具体的推荐语，20-35 字，写出食材搭配的口感/香气/为什么适合减脂","kcal":整数,"p":整数,"c":整数,"f":整数,"time":"约15分钟","level":"简单","tags":["标签1","标签2"],"items":[{"food":"食材中文名","grams":整数克数}],"steps":["做法步骤1","做法步骤2"],"tip":"一条具体可操作的小贴士"}]}。' +
    '硬性要求：meals 数量与用户指定一致，meal 依次为早餐/午餐/晚餐（四餐时再加加餐）；' +
    '全天累计至少 12 种不同食材（油盐酱醋等调味料不计），每餐 items 5-8 项，且覆盖蛋白、主食、蔬菜/水果/奶 中的至少 3 类；' +
    '除调味料外任何食材都不得出现在两餐中，菜名不重复、主料不重复、碳水来源不重复，烹饪手法至少覆盖 3 种（煎/炒/蒸/煮/烤/拌/炖）；' +
    '严禁把同一批食材换个克数重新组合成几道菜；用户给的食材只用在最合适的 1 餐，其余餐次换用其他种类的平价食材；' +
    '如果几餐看起来像同一道菜的份量变化，视为不合格，必须重写。' +
    '早餐偏谷物奶香、15 分钟内搞定；午餐偏咸鲜扎实，有肉有菜有主食；晚餐偏清鲜少油，用蒸煮炖或大拌菜；四餐的加餐是果香/坚果/酸奶类小份，绝不是缩小版正餐；' +
    '每餐 kcal 为正整数且各餐之和约等于目标热量（误差 ±8%）；p/c/f 为蛋白质/碳水/脂肪克数（整数），与 kcal 大致符合 4/4/9 换算；' +
    'desc 必须具体，禁止「营养均衡」「简单好吃」这类空话，要提到至少一种真实食材，并体现这餐自己的风味（奶香/咸鲜/清鲜/果香）；' +
    'time 写具体分钟数如「约 20 分钟」；level 只能是 简单/适中/进阶 之一；tags 2-3 个中文短标签；' +
    'items 食材名具体（如「鸡胸肉」而不是「肉类」），grams 一律写克数（玉米写 200、鸡蛋写 50、香蕉写 120），不要写「1 根 / 1 个」，调味料可写少量；' +
    'tags 必须和 steps 一致：步骤里出现煮/炒/蒸/煎/烤/加热，就不要写「免开火」「免烹饪」；' +
    'steps 为 3-5 条具体做法，每条要写清动作、火候或时间、调味量，像真人菜谱，不要只写「清淡烹调」；' +
    'tip 是一条能提升味道或方便备餐的具体建议（如「鸡胸逆纹切薄片更嫩」「西兰花先焯 30 秒再炒」）。' +
    '不要使用用户明确列出的过敏/忌口食材，也不要安排用户要求避免的食物。';

  /** 配图库：每张图给关键词与偏好餐次，打分后分配，同一天各餐次不重复用图 */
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
  function normalizeMeal(m, targetKcal, slot, fallbackKcal) {
    const meal = slot || (MEAL_SLOTS.indexOf(m.meal) >= 0 ? m.meal : '加餐');
    const items = Array.isArray(m.items) ? m.items.slice(0, 8).map(it => ({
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
      kcal: Math.max(50, Math.min(3000, Math.round(toNumber(m.kcal) || Math.round(fallbackKcal || targetKcal / 4)))),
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
   * 程序化保障总热量：超出目标 ±8% 时按同一比例缩放克数与营养素，
   * 避免只靠提示词约束导致模型给数不可信。
   */
  function reconcileMenuKcal(menu, targetKcal) {
    const list = menu || [];
    const target = Number(targetKcal) || 0;
    if (!list.length || !target) return list;
    const total = list.reduce((s, r) => s + (Number(r && r.kcal) || 0), 0);
    if (!total) return list;
    const ratio = target / total;
    if (Math.abs(ratio - 1) <= 0.08) return list;
    return list.map(r => {
      const scaleKcal = k => Math.max(0, Math.round((Number(k) || 0) * ratio));
      return Object.assign({}, r, {
        kcal: Math.max(50, Math.min(3000, scaleKcal(r.kcal))),
        p: scaleKcal(r.p), c: scaleKcal(r.c), f: scaleKcal(r.f),
        items: (r.items || []).map(it => Object.assign({}, it, {
          grams: Math.max(1, Math.min(2000, Math.round((Number(it.grams) || 0) * ratio)))
        }))
      });
    });
  }

  /**
   * 把模型输出规整为菜单结构。
   * 默认三餐；options.mealCount=4 或 options.slots 指定四餐；options.single=true 时不补齐（用于单餐换菜）。
   */
  function normalizeMenuResult(text, targetKcal, options) {
    const opts = options || {};
    const slots = opts.slots || mealSlots(opts.mealCount);
    const fallbackKcal = Math.round(targetKcal / Math.max(1, slots.length));
    const result = parseModelJSON(text);
    const meals = result.meals;
    if (!meals || !Array.isArray(meals) || meals.length < 1) throw new Error('EMPTY_RESULT');
    const list = meals.slice(0, slots.length).map((m, i) => normalizeMeal(m, targetKcal, slots[i], fallbackKcal));
    if (!opts.single && list.length < slots.length) {
      const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
      const extra = (E && E.generateDayMenu ? E.generateDayMenu(profile, targetKcal, { meals: slots }) : []) || [];
      for (let i = list.length; i < slots.length && i < extra.length; i++) list.push(polishLocalMeal(extra[i]));
    }
    return reconcileMenuKcal(list, targetKcal);
  }

  /** 油盐酱醋这类调味料跨餐出现不算食材重叠 */
  const SHARED_PANTRY = ['橄榄油', '油', '盐', '黑胡椒', '胡椒', '生抽', '醋', '柠檬汁', '蜂蜜', '调味料', '少量', '清水', '水'];

  function recipeFoodNames(r) {
    return (r && r.items || []).map(it => String(it.food || '').trim()).filter(Boolean);
  }

  /** 判断整份菜单是否太像：菜名、主料、任何食材都不得重复，做法也要有变化 */
  function isTooSimilar(menu) {
    if (!menu || menu.length < 2) return false;
    const names = Object.create(null), mains = Object.create(null);
    const ingredients = Object.create(null), methods = Object.create(null);
    let nameCount = 0, mainCount = 0, shared = false;
    const methodRe = /煎|炒|蒸|煮|烤|拌|炖|焯|焖|煲|炸/;
    (menu || []).forEach(r => {
      const name = String(r.name || '').trim();
      const foods = recipeFoodNames(r);
      const main = foods[0] || '';
      if (name && !names[name]) { names[name] = 1; nameCount++; }
      if (main && !mains[main]) { mains[main] = 1; mainCount++; }
      const here = Object.create(null);
      foods.forEach(food => {
        if (SHARED_PANTRY.indexOf(food) >= 0 || here[food]) return;
        here[food] = 1;
        if (ingredients[food]) shared = true;
        ingredients[food] = 1;
      });
      const found = ((r.steps || []).join(' ')).match(methodRe);
      methods[found ? found[0] : '其他'] = 1;
    });
    const methodKinds = Object.keys(methods).length;
    return nameCount < menu.length || mainCount < menu.length ||
      shared || (menu.length >= 3 && methodKinds < 2);
  }

  /** 模型仍固执重复时，用本地菜谱替换有重叠的餐次，保证各餐真正不一样 */
  function diversifyWithLocal(menu, kcal) {
    const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
    const slots = (menu || []).map(r => r.meal);
    const local = (E && E.generateDayMenu ? E.generateDayMenu(profile, kcal, { meals: slots }) : []) || [];
    const usedNames = Object.create(null);
    const usedFoods = Object.create(null);
    return (menu || []).map((r, i) => {
      const foods = recipeFoodNames(r).filter(f => SHARED_PANTRY.indexOf(f) < 0);
      const clash = usedNames[r.name] || foods.some(f => usedFoods[f]);
      if (i > 0 && clash) {
        const alt = local.find(x => x.meal === r.meal && !usedNames[x.name] &&
          !recipeFoodNames(x).some(f => usedFoods[f]));
        if (alt) r = polishLocalMeal(alt);
      }
      usedNames[r.name] = 1;
      recipeFoodNames(r).forEach(f => {
        if (SHARED_PANTRY.indexOf(f) < 0) usedFoods[f] = 1;
      });
      return r;
    });
  }

  /** 把忌口食物 id 转成中文食材名，避免把内部代码直接丢给模型 */
  function avoidFoodNames(ids) {
    const foods = (E && E.FOODS) || [];
    return (ids || []).map(id => {
      const f = foods.find(x => x.id === id);
      return f ? f.name : id;
    }).filter(Boolean);
  }

  /** 组装给模型的上下文：身体数据 + 忌口（中文标签与具体食材）+ 厨房条件 + 餐次数 */
  function buildRecipeContext(kcal, mealCount) {
    const p = currentProfile || {};
    const kitchen = $('#recipeKitchen');
    const kitchenText = KITCHEN_LABELS[kitchen && kitchen.value] || '';
    const conditionText = (p.conditions || []).map(c => {
      const rule = D && D.HEALTH_RULES && D.HEALTH_RULES[c];
      if (!rule) return c;
      return '【' + rule.label + '】避免：' + avoidFoodNames(rule.avoid).join('、');
    }).filter(Boolean);
    const allergyText = (p.allergies || []).map(a => {
      const rule = D && D.ALLERGEN_RULES && D.ALLERGEN_RULES[a];
      if (!rule) return a;
      return '【' + rule.label + '过敏】绝对不要使用：' + avoidFoodNames(rule.avoid).join('、');
    }).filter(Boolean);
    const dietLabel = p.diet && E && E.DIET_LABEL ? E.DIET_LABEL[p.diet] : p.diet;
    const slots = Number(mealCount) === 1 ? ['这一餐'] : mealSlots(mealCount);
    return [
      '全天目标热量：' + kcal + ' kcal。',
      '餐次数：' + slots.length + ' 餐（' + slots.join('/') + '）。',
      p.goal ? '目标：' + p.goal + '。' : '',
      p.weight ? '体重：' + p.weight + ' kg。' : '',
      conditionText.length ? '健康状况需遵守：' + conditionText.join('；') + '。' : '',
      allergyText.length ? '过敏/忌口：' + allergyText.join('；') + '；上述食材一味都不能出现。' : '',
      p.diet && p.diet !== 'normal' ? '饮食偏好：' + (dietLabel || p.diet) + '。' : '',
      kitchenText
    ].filter(Boolean).join(' ');
  }

  /** 组装用户诉求；meal 为空表示生成整份菜单，否则只生成这一餐 */
  function buildRecipeUserText(input, mode, meal, mealCount) {
    const lead = mode === 'craving'
      ? '用户的想法：' + input + '。'
      : '用户手头现有的食材：' + input + '。';
    if (meal) {
      return lead + '请只为「' + meal + '」设计一道菜，输出 meals 恰好 1 项，不要输出其他餐次。';
    }
    const slots = mealSlots(mealCount);
    const label = slots.length === 4 ? '四餐（早餐/午餐/晚餐/加餐）' : '三餐（早餐/午餐/晚餐）';
    return mode === 'craving'
      ? lead + '请在不违背上述热量与忌口的前提下，尽量满足这个口味/愿望来设计' + label + '，' +
        '每餐至少 5 种食材，各餐风味、主料、做法和碳水来源都不同。'
      : lead + '请把这些食材只分配到最合适的 1 餐里，其余餐次换用其他种类的平价食材，' +
        '设计' + label + '，每餐至少 5 种食材，严禁把同一批食材换克数重复出现在多餐。';
  }

  /** 统一的 LLM 文本请求：SDK 强制 stream:true，这里聚合流式片段 */
  async function askLLM(systemText, userText, extraSystem, jsonMode) {
    const cloud = getCloud();
    if (!cloud) throw new Error('SDK_UNAVAILABLE');
    const model = (global.BalanceCloudConfig && global.BalanceCloudConfig.recipeModel) || 'auto';
    const base = {
      model: model,
      messages: [
        { role: 'system', content: systemText + (extraSystem ? ' ' + extraSystem : '') },
        { role: 'user', content: userText }
      ]
    };
    // 菜谱/识别需要 JSON 输出；教练问答用纯文本，避免模型返回 JSON 包裹
    if (jsonMode !== false) base.response_format = { type: 'json_object' };
    return collectAnswer(cloud.llm.chat.completions.create(Object.assign({ stream: true }, base)));
  }

  /** 生成整份菜单（默认三餐）；太相似时自动重试一次，仍相似则用本地菜谱替换重复餐次 */
  async function generateRecipesWithAI(input, mode, kcal, mealCount) {
    const slots = mealSlots(mealCount);
    const context = buildRecipeContext(kcal, mealCount);
    const userText = buildRecipeUserText(input, mode, null, mealCount);
    const requestOnce = extraSystem =>
      askLLM(RECIPE_SYSTEM_PROMPT + ' ' + context, userText, extraSystem)
        .then(answer => normalizeMenuResult(answer, kcal, { mealCount: slots.length }));
    let menu = await requestOnce('');
    if (isTooSimilar(menu)) {
      const names = menu.map(r => r.name).join('、');
      menu = await requestOnce(
        '上一版' + slots.length + '餐太相似（' + names + '），这一版必须重写：' +
        slots.join('/') + '各是一道真正不同的菜，菜名、主料、碳水来源和任何食材都不重复，' +
        '每餐至少 5 种食材，烹饪手法至少覆盖 3 种，不要再把同一批食材用在每一餐。'
      );
      if (isTooSimilar(menu)) menu = diversifyWithLocal(menu, kcal);
    }
    return menu;
  }

  /** 只重做某一餐；把其余菜名写进提示词，避免换出来还是一样的 */
  async function generateSingleRecipeWithAI(meal, input, mode, mealKcal, otherMeals) {
    const context = buildRecipeContext(mealKcal, 1);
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

  /** 从文本里提取 #话题# 或 #话题，去重并限制长度；用于社区话题筛选 */
  function parseTopics(text) {
    const found = String(text || '').match(/#([^\s#,，。!！?？#]{1,16})#?/g) || [];
    const out = [];
    found.forEach(t => {
      const tag = t.replace(/^#|#$/g, '').trim();
      if (tag && out.indexOf(tag) < 0) out.push(tag);
    });
    return out.slice(0, 6);
  }

  /** 文本里的话题渲染成可点击标签（data-topic），其余部分保持转义 */
  function renderTopicText(text) {
    const src = String(text || '');
    const re = /#([^\s#,，。!！?？#]{1,16})#?/g;
    let html = '', last = 0, m;
    while ((m = re.exec(src)) !== null) {
      html += esc(src.slice(last, m.index));
      html += '<span class="inline-topic" data-topic="' + esc(m[1]) + '">#' + esc(m[1]) + '</span>';
      last = m.index + m[0].length;
    }
    html += esc(src.slice(last));
    return html.replace(/\n/g, '<br />');
  }

  /** 社区动态筛选：keyword 命中文本/作者/话题，topic 命中话题，sort=new|hot */
  function filterFeedRows(rows, opts) {
    const o = opts || {};
    let list = (rows || []).slice();
    const kw = String(o.query || '').trim().toLowerCase();
    if (kw) {
      list = list.filter(p =>
        String(p.text || '').toLowerCase().indexOf(kw) >= 0 ||
        String(p.author || '').toLowerCase().indexOf(kw) >= 0 ||
        (p.topics || []).some(t => t.toLowerCase().indexOf(kw) >= 0) ||
        String(p.sport || '').toLowerCase().indexOf(kw) >= 0
      );
    }
    if (o.topic) list = list.filter(p => (p.topics || []).indexOf(o.topic) >= 0);
    if (o.sort === 'hot') {
      list.sort((a, b) => hotScore(b) - hotScore(a));
    }
    return list;
  }

  function hotScore(p) {
    const replies = Array.isArray(p.comments) ? p.comments.length : 0;
    return (Number(p.likes) || 0) * 3 + replies * 2 +
      (Number(p.saves) || 0) * 2 + (Number(p.shares) || 0);
  }

  /**
   * 挑战赛定义：progress 从本地数据计算（0-1），unit 为目标天数。
   * 纯函数便于单测；实际进度在 renderChallenges 里注入。
   */
  const CHALLENGES = [
    { id: 'move7', icon: '🏃', name: '7 天运动挑战', desc: '连续 7 天完成一次运动打卡，让身体先动起来。', goal: 7, kind: 'log' },
    { id: 'water14', icon: '💧', name: '14 天饮水打卡', desc: '每天喝够目标水量，坚持两周养成习惯。', goal: 14, kind: 'water' },
    { id: 'weight30', icon: '⚖️', name: '30 天体重记录', desc: '每天记录体重，用趋势而非单日数字衡量进步。', goal: 30, kind: 'weight' }
  ];

  /** 统计某挑战的当前进度天数（基于本地记录，Unique 日期） */
  function challengeProgress(kind, data) {
    const d = data || {};
    let dates = [];
    if (kind === 'log') dates = (d.logs || []).map(x => x.date).filter(Boolean);
    else if (kind === 'water') dates = (d.water || []).map(x => x.date).filter(Boolean);
    else if (kind === 'weight') dates = (d.weights || []).map(x => x.date).filter(Boolean);
    return new Set(dates).size;
  }

  /** 社区贡献榜：按 owner 聚合发帖/获赞/回复，score = 发帖*5 + 获赞*2 + 回复 */
  function rankContributors(rows) {
    const map = Object.create(null);
    (rows || []).forEach(r => {
      const name = r.owner_name || 'balance 用户';
      if (!map[name]) map[name] = { name: name, posts: 0, likes: 0, comments: 0 };
      if (r.kind === 'post') map[name].posts++;
      else if (r.kind === 'comment') map[name].comments++;
      else if (r.kind === 'reaction' && r.category === 'like') map[name].likes++;
    });
    return Object.keys(map).map(k => {
      const m = map[k];
      m.score = m.posts * 5 + m.likes * 2 + m.comments;
      return m;
    }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 10);
  }

  /** 从文本中提取 @提及 的名字（去重，最多 5 个） */
  function parseMentions(text) {
    const found = String(text || '').match(/@([^\s@#,，。!！?？]{1,20})/g) || [];
    const out = [];
    found.forEach(m => {
      const name = m.slice(1).trim();
      if (name && out.indexOf(name) < 0) out.push(name);
    });
    return out.slice(0, 5);
  }

  /** 统计话题热度：出现次数降序，最多 8 个 */
  function rankTopics(rows) {
    const counter = Object.create(null);
    (rows || []).forEach(p => (p.topics || []).forEach(t => { counter[t] = (counter[t] || 0) + 1; }));
    return Object.keys(counter).map(t => ({ tag: t, count: counter[t] }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 8);
  }

  /** 按当前时间推断餐次，用于手动补记 */
  function inferMeal(d) {
    const h = (d || new Date()).getHours();
    if (h < 10) return '早餐';
    if (h < 14) return '午餐';
    if (h < 18) return '加餐';
    return '晚餐';
  }

  /**
   * 体重趋势折线图（内联 SVG，无第三方依赖）
   * options: { goal: 目标体重, days: 近 N 天，0 或省略表示最多 30 条 }
   */
  function weightChartSVG(points, options) {
    const opts = options || {};
    let list = (points || []).slice();
    if (opts.days > 0) {
      const d = new Date();
      d.setDate(d.getDate() - (opts.days - 1));
      const cutoff = dateStr(d);
      list = list.filter(p => p && p.date && p.date >= cutoff);
    } else {
      list = list.slice(-30);
    }
    if (!list.length) {
      return '<div class="chart-empty">' + (opts.days > 0 ? '所选时间范围内还没有体重记录。' : '还没有体重记录，用上面的表单记一次就能看到趋势。') + '</div>';
    }
    const w = 320, h = 118, padX = 22, padY = 20;
    const goal = Number(opts.goal);
    const hasGoal = Number.isFinite(goal) && goal >= 20 && goal <= 300;
    const vals = list.map(p => Number(p.weight)).filter(Number.isFinite);
    if (!vals.length) return '<div class="chart-empty">体重数据异常，请重新记录。</div>';
    let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    const showGoal = hasGoal && goal >= lo - 5 && goal <= hi + 5;
    if (showGoal) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
    if (hi - lo < 1) { const mid = (hi + lo) / 2; lo = mid - .5; hi = mid + .5; }
    const bottom = h - padY;
    const toY = v => padY + (1 - (v - lo) / (hi - lo)) * (bottom - padY);
    const stepX = list.length > 1 ? (w - padX * 2) / (list.length - 1) : 0;
    const xy = list.map((p, i) => ({
      x: list.length > 1 ? padX + i * stepX : w / 2,
      y: toY(Number(p.weight)), p
    }));
    const first = xy[0], last = xy[xy.length - 1];
    const line = xy.map((pt, i) => (i ? 'L' : 'M') + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1)).join(' ');
    const area = line + ' L ' + last.x.toFixed(1) + ' ' + bottom + ' L ' + first.x.toFixed(1) + ' ' + bottom + ' Z';
    const dots = xy.map((pt, i) => `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${i === xy.length - 1 ? 4 : 2.5}" fill="${i === xy.length - 1 ? '#1d1d1f' : '#8e8e93'}" />`).join('');
    const goalLine = showGoal
      ? `<line x1="${padX}" y1="${toY(goal).toFixed(1)}" x2="${w - padX}" y2="${toY(goal).toFixed(1)}" stroke="#ff9f0a" stroke-width="1" stroke-dasharray="4 3" />` +
        `<text x="${w - padX}" y="${(toY(goal) - 5).toFixed(1)}" font-size="10" fill="#c77d00" text-anchor="end">目标 ${goal.toFixed(1)}</text>`
      : '';
    const valueLabel = `<text x="${Math.min(w - padX, last.x + 6).toFixed(1)}" y="${Math.max(10, last.y - 7).toFixed(1)}" font-size="11" font-weight="600" fill="#1d1d1f">${esc(last.p.weight)}</text>`;
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="体重趋势折线图">
      <path d="${area}" fill="#f2f2f7" stroke="none" />
      ${goalLine}
      <path d="${line}" fill="none" stroke="#1d1d1f" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
      ${valueLabel}
      <text x="${padX}" y="${h - 2}" font-size="10" fill="#86868b">${esc(first.p.date.slice(5))}</text>
      <text x="${w - padX}" y="${h - 2}" font-size="10" fill="#86868b" text-anchor="end">${esc(last.p.date.slice(5))}</text>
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
      this.offlineFeed = false;    // 云端社区不可用时启用本地兜底
      this.feedState = {           // 社区搜索 / 排序 / 话题筛选状态
        food: { query: '', topic: '', sort: 'new' },
        sport: { query: '', topic: '', sort: 'new' }
      };
      this.weightRange = 30;       // 体重曲线默认看近 30 天
      this.themeMode = S.getTheme();      // light / dark / system
      this.applyTheme(this.themeMode, false); // 恢复本地主题偏好（不重复写入）
      this.watchSystemTheme();
      this.bindNav();
      this.bindReveal();
      this.bindAuth();
      this.bindPlan();
      this.bindRecipes();
      this.bindCommunity();
      this.bindNotifications();
      this.bindFeedToolbar('food');
      this.bindFeedToolbar('sport');
      this.bindWellness();
      this.bindDashboard();
      this.bindKcal();
      this.bindExercise();
      this.bindFitness();
      this.bindSettings();
      this.bindSportCommunity();
      this.bindChallenges();
      this.bindCoach();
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
        this.offlineFeed = false;
      } catch (e) {
        console.warn('[community] 云端加载失败，使用本地示例', e);
        this.offlineFeed = true;
        this.cloudCache = buildOfflineFeedRows();
        this.imageUrls = {};
        this.showToast('社区暂不可用，已切换到本地示例', 'warn');
      }
      this.renderFeed();
      this.renderSportFeed(this.sportFilter || 'all');
    },

    /** 离线模式下重新读取本地动态并刷新列表 */
    refreshOfflineFeed() {
      if (!this.offlineFeed) return;
      this.cloudCache = buildOfflineFeedRows();
      this.imageUrls = {};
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
        ownerId: p.owner_id || '',
        own: !!uid && p.owner_id === uid,
        streak: !!uid && p.owner_id === uid ? calcStreak(S.getLog()) : 0,
        category: p.category || '',
        sport: p.sport || '',
        text: p.text || '',
        imagePath: p.image_path || '',
        imageUrl: !p.image_path ? '' : (p.image_path.indexOf('local:') === 0
          ? 'assets/images/' + p.image_path.slice(6)
          : (p.image_path.indexOf('data:') === 0 ? p.image_path : (this.imageUrls[p.image_path] || ''))),
        emoji: p.emoji || '',
        stats: p.stats || null,
        topics: parseTopics(p.text),
        time: p.time || this.timeAgo(p.created_at),
        offline: !!p.offline,
        rawId: String(p.id || '').replace(/^offline-/, ''),
        comments: p.seed_comments
          ? p.seed_comments.map(c => ({ author: c.author, text: c.text, time: c.time }))
          : comments.filter(c => c.parent_id === p.id).map(c => ({
              id: c.id, author: c.owner_name || 'balance 用户', text: c.text || '', time: this.timeAgo(c.created_at)
            })),
        likes: reactions.filter(r => r.parent_id === p.id && r.category === 'like').length + (p.seed_likes || 0),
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

    /** 把 light/dark/system 解析为实际外观 */
    resolveTheme(mode) {
      if (mode === 'dark' || mode === 'light') return mode;
      const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      return mq && mq.matches ? 'dark' : 'light';
    },

    /** 系统外观变化时，仅在「跟随系统」模式下重新应用；persist=false 仅恢复界面 */
    watchSystemTheme() {
      const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      if (!mq) return;
      const onChange = () => { if (this.themeMode === 'system') this.applyTheme('system', false); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    },

    applyTheme(mode, persist = true) {
      const target = mode === 'dark' || mode === 'light' || mode === 'system' ? mode : 'system';
      const actual = this.resolveTheme(target);
      this.themeMode = target;
      document.documentElement.setAttribute('data-theme', actual);
      document.documentElement.setAttribute('data-theme-mode', target);
      $$('#themeModeSeg [data-theme-mode]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-theme-mode') === target);
      });
      const note = $('#themeModeNote');
      if (note) note.textContent = target === 'system'
        ? '当前跟随系统外观；切换设备深色模式后会自动变化。'
        : target === 'dark' ? '当前固定为深色主题。' : '当前固定为浅色主题。';
      if (persist) S.setTheme(target);
      return actual;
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
      if (id === 'settings') this.renderSettings();
      if (id === 'challenges') this.renderChallenges();
      if (id === 'coach') this.renderCoachContext();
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
      // 云账号切换后，个人数据键随账号变化，需要重新渲染，避免看到上一个账号的数据
      if (C) C.onAuthChange(() => {
        this.refreshAuthUI();
        this.renderDashboard();
        this.renderWellness();
        const ex = S.getExercise();
        if (ex) this.renderExercise(ex);
        this.renderRecipes(S.getMenu() || []);
        this.renderFitness();
        this.loadCloudFeed();
      });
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
        const slots = mealSlots($('#recipeMealCount').value);
        const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
        const menu = E.generateDayMenu(profile, kcal, { meals: slots }).map(polishLocalMeal);
        this.persistMenu(menu);
        this.renderRecipes(menu);
        if (!menu.length) {
          this.showToast('当前忌口组合无可用本地菜谱', 'warn');
          $('#recipeAiNote').textContent = '当前忌口组合下没有安全的本地菜谱，请减少过敏原或疾病忌口后重试；AI 生成时会严格按你的忌口筛选。';
        } else {
          this.showToast('今日菜谱已生成', 'success');
        }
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
        if (genBtn.disabled) return; // Enter 与点击共用同一把并发锁
        const text = input.value.trim();
        if (!text) {
          this.showToast(this.recipeMode === 'craving' ? '说说你想吃什么吧' : '先告诉我你有哪些食材', 'warn');
          input.focus();
          return;
        }
        const request = text.slice(0, 160);
        const kcal = Math.max(1000, Math.min(5000, +$('#recipeKcal').value || 2000));
        const mealCount = Number($('#recipeMealCount').value) === 4 ? 4 : 3;
        const slots = mealSlots(mealCount);
        const bar = $('.recipe-ai-bar');
        genBtn.disabled = true;
        bar.classList.add('is-loading');
        genBtn.textContent = 'AI 思考中…';
        $('#recipeAiNote').textContent = '正在为你搭配' + slots.length + '餐（' + slots.join('/') + '），通常需要几秒钟…';
        try {
          const menu = await generateRecipesWithAI(request, this.recipeMode, kcal, mealCount);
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
          const menu = E.generateDayMenu(profile, kcal, { meals: slots }).map(polishLocalMeal);
          this.persistMenu(menu);
          this.renderRecipes(menu);
          if (!menu.length) {
            this.showToast('当前忌口组合无可用本地菜谱', 'warn');
            $('#recipeAiNote').textContent = '当前忌口组合下没有安全的本地菜谱，请减少过敏原或疾病忌口后重试。';
            return;
          }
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
          if (note) note.textContent = '你的菜谱来自旧版本或餐次之间比较相似，点「AI 生成」可换成新版（三餐/四餐可选、食材更多样、不重复、支持单餐换菜）。';
        }
      }
    },

    /** 只重做某一餐，其余餐次保持不变 */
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
        $('#recipeAiNote').textContent = '✓ 已单独替换' + target.meal + '，其余餐次没变。';
      } catch (err) {
        console.warn('单餐换菜失败：', err);
        this.showToast('换菜失败，请稍后重试', 'warn');
        $('#recipeAiNote').textContent = '换菜失败：' + aiErrorMessage(err);
        if (btn) { btn.disabled = false; btn.textContent = '↻ 换这餐'; }
      }
    },

    renderRecipes(menu) {
      this.currentMenu = menu || [];
      if (!this.currentMenu.length) {
        $('#recipeGrid').innerHTML = '<div class="empty-state wide"><div class="empty-icon">✦</div><h3>暂无可用菜谱</h3><p>当前忌口组合下没有安全的本地菜谱，请减少过敏原或疾病忌口后重试。</p></div>';
        return;
      }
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
              <button class="recipe-swap" data-i="${i}" title="只重做这一餐，其余餐次不变">↻ 换这餐</button>
              <button class="recipe-favorite" data-i="${i}" title="收藏这道菜">${S.isFavorite(r) ? '★ 已收藏' : '☆ 收藏'}</button>
              <button class="recipe-done ${S.isRecipeDone(r) ? 'done' : ''}" data-i="${i}" title="记录你做过这道菜">${S.isRecipeDone(r) ? '✓ 已做过' : '✓ 做过了'}</button>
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
      $$('.recipe-done').forEach(btn => btn.addEventListener('click', () => {
        const recipe = this.currentMenu[+btn.getAttribute('data-i')];
        if (!recipe) return;
        const wasDone = S.isRecipeDone(recipe);
        S.markRecipeDone(recipe);
        btn.textContent = '✓ 已做过';
        btn.classList.add('done');
        this.syncAchievements();
        this.showToast(wasDone ? '已更新完成时间' : '已记入成就进度，继续加油', 'success');
      }));
      this.syncAchievements();
    },

    /* ---------- 饮食社区（云端） ---------- */
    bindCommunity() {
      const postFile = $('#postImage');
      let postDataUrl = null;
      postFile.addEventListener('change', e => {
        const input = e.target;
        const file = input.files && input.files[0];
        if (!file) return;
        const err = validateImageFile(file);
        if (err) { this.showToast(err, 'warn'); input.value = ''; return; }
        readCompressedImage(file, dataUrl => {
          postDataUrl = dataUrl;
          $('#postPreview').src = postDataUrl;
          $('#postPreview').hidden = false;
          $('#postUploadText').textContent = '已选择照片（已压缩），点击可更换';
          input.value = '';
        }, () => { input.value = ''; this.showToast('照片读取失败，请重试', 'warn'); });
      });
      $('#postForm').addEventListener('submit', async e => {
        e.preventDefault();
        if (this.offlineFeed) {
          if (!S.currentUser() && !(C && C.isLoggedIn())) { this.showToast('请先登录后再发布', 'warn'); return; }
        } else if (!this.requireLogin()) return;
        const text = $('#postText').value.trim();
        if (!text && !postDataUrl) { this.showToast('写点什么或上传一张照片吧', 'warn'); return; }
        const submit = e.target.querySelector('button[type="submit"]');
        submit.disabled = true; submit.textContent = '发布中…';
        if (this.offlineFeed) {
          S.addPost({
            id: 'local-' + Date.now(),
            author: S.currentUser() || (C && C.user() ? C.user().name : '我'),
            goal: $('#postGoal').value,
            text: text || '分享我的健康一餐 📷',
            image_path: postDataUrl || '', emoji: postDataUrl ? null : '🍽️',
            likes: 0, time: '刚刚', comments: []
          });
          $('#postText').value = '';
          postDataUrl = null;
          $('#postPreview').hidden = true;
          $('#postUploadText').textContent = '点击上传你的餐食照片（可选）';
          postFile.value = '';
          this.refreshOfflineFeed();
          submit.disabled = false; submit.textContent = '发布动态';
          this.showToast('已保存到本地，联网后请重新发布以同步', 'warn');
          return;
        }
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
      // 事件委托：点赞 / 收藏 / 转发 / 评论 / 话题 / 作者
      $('#feed').addEventListener('click', e => this.onFeedClick(e, 'food', '#feed'));
      $('#feed').addEventListener('submit', e => this.onCommentSubmit(e, 'food', '#feed'));
    },

    /** 通知中心：打开时拉取我的通知，未登录提示登录 */
    bindNotifications() {
      const btn = $('#notifBtn');
      const modal = $('#notifModal');
      if (!btn || !modal) return;
      $$('[data-close-notif]').forEach(el => el.addEventListener('click', () => { modal.hidden = true; }));
      btn.addEventListener('click', async () => {
        if (!(C && C.isLoggedIn())) { this.requireLogin(); return; }
        modal.hidden = false;
        const list = $('#notifList');
        if (list) list.innerHTML = '<div class="author-empty">加载中…</div>';
        try {
          const rows = await C.myNotifications();
          const iconOf = t => t === 'like' ? '♥' : t === 'comment' ? '💬' : t === 'follow' ? '＋' : t === 'mention' ? '@' : t === 'save' ? '★' : '↗';
          const labelOf = t => t === 'follow' ? '关注' : t === 'mention' ? '提及' : t === 'like' ? '点赞' : t === 'comment' ? '评论' : t === 'save' ? '收藏' : '互动';
          list.innerHTML = rows.length
            ? rows.map(r => `<div class="notif-item"><span class="notif-icon">${iconOf(r.category)}</span><div><b>${esc(r.owner_name || 'balance 用户')}</b> ${esc(r.text || labelOf(r.category))}<small>${labelOf(r.category)} · ${esc(this.timeAgo(r.created_at))}</small></div></div>`).join('')
            : '<div class="author-empty">还没有通知，去社区互动一下吧</div>';
          const dot = $('#notifDot');
          if (dot) dot.hidden = true;
        } catch (err) {
          list.innerHTML = '<div class="author-empty">通知加载失败，请稍后重试</div>';
        }
      });
    },

    /** feed 区块统一点击入口：话题筛选 / 作者主页 / 互动按钮 */
    onFeedClick(e, board, selector) {
      const topic = e.target.closest('.inline-topic');
      if (topic) {
        const tag = topic.getAttribute('data-topic') || '';
        this.feedStateFor(board).topic = tag;
        this.renderFeedByBoard(board);
        // 滚动到话题栏，让选中态可见
        const bar = $(board === 'food' ? '#feedTopics' : '#sportFeedTopics');
        if (bar) bar.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      const author = e.target.closest('.author-link');
      if (author) {
        this.openAuthorProfile(author.getAttribute('data-author') || '', author.getAttribute('data-owner-id') || '');
        return;
      }
      this.onFeedAction(e, board, selector);
    },

    /** 绑定社区搜索 / 排序 / 话题栏（两种板块共用） */
    bindFeedToolbar(board) {
      const isFood = board === 'food';
      const search = $(isFood ? '#feedSearch' : '#sportFeedSearch');
      const sortBox = $(isFood ? '#feedSort' : '#sportFeedSort');
      const topicBox = $(isFood ? '#feedTopics' : '#sportFeedTopics');
      const state = this.feedStateFor(board);
      if (search) {
        let timer = null;
        search.addEventListener('input', () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            state.query = search.value.trim();
            this.renderFeedByBoard(board);
          }, 180);
        });
      }
      if (sortBox) sortBox.addEventListener('click', e => {
        const btn = e.target.closest('.sort-btn');
        if (!btn) return;
        state.sort = btn.getAttribute('data-sort') || 'new';
        Array.from(sortBox.querySelectorAll('.sort-btn')).forEach(b => b.classList.toggle('active', b === btn));
        this.renderFeedByBoard(board);
      });
      if (topicBox) {
        topicBox.addEventListener('click', e => {
          const chip = e.target.closest('.topic-chip');
          if (!chip) return;
          const tag = chip.getAttribute('data-topic') || '';
          state.topic = state.topic === tag ? '' : tag;
          Array.from(topicBox.querySelectorAll('.topic-chip')).forEach(c => c.classList.toggle('active', c.getAttribute('data-topic') === state.topic));
          this.renderFeedByBoard(board);
        });
      }
    },

    /** 打开作者主页：聚合该作者在饮食/运动社区的全部动态与互动数据 */
    async openAuthorProfile(author, ownerId) {
      const modal = $('#authorModal');
      const body = $('#authorProfileBody');
      if (!modal || !body || !author) return;
      const posts = this.feedRows('food').concat(this.feedRows('sport'))
        .filter(p => p.author === author);
      const likes = posts.reduce((n, p) => n + (Number(p.likes) || 0), 0);
      const comments = posts.reduce((n, p) => n + (p.comments || []).length, 0);
      const list = posts.slice(0, 12).map(p =>
        `<div class="author-post"><b>${p.category === 'sport' || p.sport ? '🏃' : '🍽️'} ${esc(p.author)}</b> · ${esc(p.time)}<br />${renderTopicText(p.text).slice(0, 220)}</div>`
      ).join('');
      const me = C && C.user();
      const isSelf = !!(me && ownerId && me.id === ownerId);
      const canFollow = !!(C && C.isLoggedIn() && ownerId && !isSelf);
      let following = false;
      if (canFollow) following = await C.isFollowing(ownerId);
      const followBtn = isSelf
        ? '<span class="topic-none">这是你</span>'
        : canFollow
          ? `<button type="button" class="follow-btn${following ? ' following' : ''}" id="authorFollowBtn" data-owner-id="${esc(ownerId)}" data-name="${esc(author)}">${following ? '✓ 已关注' : '＋ 关注'}</button>`
          : '<span class="topic-none">登录后可关注</span>';
      body.innerHTML =
        `<div class="author-head">
          <div class="post-avatar">${esc(author.charAt(0).toUpperCase())}</div>
          <div><h3>${esc(author)}</h3><p>balance 社区成员</p></div>
          <div style="margin-left:auto">${followBtn}</div>
        </div>
        <div class="author-stats">
          <div class="author-stat"><strong>${posts.length}</strong><span>动态</span></div>
          <div class="author-stat"><strong>${likes}</strong><span>获赞</span></div>
          <div class="author-stat"><strong>${comments}</strong><span>回复</span></div>
        </div>
        <div class="author-subtitle">TA 的动态</div>
        <div class="author-posts">${list || '<div class="author-empty">这位成员还没有公开动态</div>'}</div>`;
      const fb = $('#authorFollowBtn');
      if (fb) fb.addEventListener('click', async () => {
        fb.disabled = true;
        try {
          const res = await C.toggleFollow(fb.getAttribute('data-owner-id'), fb.getAttribute('data-name'));
          fb.classList.toggle('following', res.active);
          fb.textContent = res.active ? '✓ 已关注' : '＋ 关注';
          if (res.active) await C.notify(fb.getAttribute('data-owner-id'), 'follow', '关注了你', null);
          this.showToast(res.active ? '已关注' : '已取消关注', 'success');
        } catch (err) { this.showToast(this.cloudErrorMessage(err), 'warn'); }
        fb.disabled = false;
      });
      modal.hidden = false;
    },

    /** 按板块渲染动态（应用搜索/排序/话题），并刷新话题栏与计数 */
    renderFeedByBoard(board) {
      if (board === 'food') this.renderFeed();
      else this.renderSportFeed(this.sportFilter || 'all');
    },

    /** 渲染话题栏；点击话题由 bindFeedToolbar 处理 */
    renderTopics(board, posts) {
      const box = $(board === 'food' ? '#feedTopics' : '#sportFeedTopics');
      if (!box) return;
      const topics = rankTopics(posts);
      if (!topics.length) { box.innerHTML = '<span class="topic-none">还没有话题，发帖时用 #话题 创建一个吧</span>'; return; }
      const active = this.feedStateFor(board).topic;
      box.innerHTML = topics.map(t =>
        `<button type="button" class="topic-chip${t.tag === active ? ' active' : ''}${t.count >= 3 ? ' topic-hot' : ''}" data-topic="${esc(t.tag)}">#${esc(t.tag)} ${t.count}</button>`
      ).join('');
    },

    /** 对外只显示可行动的固定文案，服务端原始错误只写日志 */
    cloudErrorMessage(err) {
      const msg = String((err && err.message) || '');
      console.warn('[cloud] 操作失败', err);
      if (err && err.kind === 'unauthenticated') return '登录已过期，请退出后重新登录';
      if (err && err.status === 401) return '登录已过期，请退出后重新登录';
      if (err && err.status === 403) return '没有权限执行此操作，请确认社区访问规则';
      if (err && (err.status === 429 || /quota|rate.?limit/i.test(msg))) return '操作太频繁或云存储额度不足，请稍后再试';
      if (err && (err.status >= 500 || /gateway|network|fetch|timeout/i.test(msg))) return '网络或服务暂时不可用，请稍后重试';
      if (msg.indexOf('请先登录') >= 0) return '请先登录后再操作';
      if (msg.indexOf('存储组件未就绪') >= 0) return '云服务未就绪，请稍后刷新页面重试';
      return '操作失败，请稍后重试';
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
      return `<article class="post-card" data-id="${p.id}" data-offline="${p.offline ? '1' : '0'}" data-raw-id="${esc(p.rawId || p.id)}" data-owner-id="${esc(p.ownerId)}">
        ${p.offline ? '<span class="post-own-badge">离线示例</span>' : (p.own ? '<span class="post-own-badge">我的</span>' : '')}
        <div class="post-head">
          <div class="post-avatar author-link" data-author="${esc(p.author)}" data-owner-id="${esc(p.ownerId)}" role="button" tabindex="0" title="查看作者主页">${esc((p.author || 'B').charAt(0).toUpperCase())}</div>
          <div class="post-meta"><b class="author-link" data-author="${esc(p.author)}" data-owner-id="${esc(p.ownerId)}" role="button" tabindex="0" title="查看作者主页">${esc(p.author)}</b>${p.own && p.streak > 0 ? `<span class="streak-badge">🔥 ${p.streak}天</span>` : ''}<span>${esc(p.time)}${!isFood && p.sport ? ' · ' + esc(p.sport) : ''}</span></div>
          ${cat}
        </div>
        ${p.text ? `<p class="post-text">${renderTopicText(p.text)}</p>` : ''}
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
      const offline = card.getAttribute('data-offline') === '1';
      const rawId = card.getAttribute('data-raw-id') || id;
      if (offline) {
        if (act === 'like') {
          if (board === 'food') S.toggleLike(rawId); else S.toggleSportLike(rawId);
          this.refreshOfflineFeed();
          return;
        }
        this.showToast('离线示例暂不支持收藏或转发，联网后重试', 'warn');
        return;
      }
      if (!this.requireLogin()) return;
      btn.disabled = true;
      const ownerId = card.getAttribute('data-owner-id') || '';
      const me = C.user();
      try {
        await C.toggleReaction(board, id, act);
        // 点赞/收藏/转发时通知作者（取消互动不通知、自己给自己不通知）
        const wasActive = btn.classList.contains('liked') || btn.classList.contains('saved') || btn.classList.contains('shared');
        if (!wasActive && ownerId && me && ownerId !== me.id) {
          const label = act === 'like' ? '赞了你的动态' : act === 'save' ? '收藏了你的动态' : '转发了你的动态';
          await C.notify(ownerId, act, label, id);
        }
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
      const card = form.closest('.post-card');
      const id = card.getAttribute('data-id');
      if (card.getAttribute('data-offline') === '1') {
        const rawId = card.getAttribute('data-raw-id') || id;
        const comment = { author: S.currentUser() || '我', text: text, time: nowTime() };
        if (board === 'food') S.addPostComment(rawId, comment); else S.addSportComment(rawId, comment);
        input.value = '';
        this.refreshOfflineFeed();
        this.showToast('回复已保存在本地，联网后不会自动同步', 'warn');
        return;
      }
      if (!C.isLoggedIn()) return;
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await C.addComment(board, id, text);
        // 通知作者；@提及 的成员也通知（按名字在云端缓存里匹配 owner_id）
        const ownerId = card.getAttribute('data-owner-id') || '';
        const me = C.user();
        if (ownerId && me && ownerId !== me.id) {
          await C.notify(ownerId, 'comment', '回复了你的动态', id);
        }
        const mentioned = parseMentions(text);
        if (mentioned.length && this.cloudCache) {
          const notified = Object.create(null);
          mentioned.forEach(name => {
            const hit = this.cloudCache.find(r => r.kind === 'post' && r.owner_name === name && r.owner_id);
            if (hit && hit.owner_id !== me.id && !notified[hit.owner_id]) {
              notified[hit.owner_id] = 1;
              C.notify(hit.owner_id, 'mention', '在评论中 @了你', id);
            }
          });
        }
        input.value = '';
        await this.loadCloudFeed();
        this.showToast('回复已发布', 'success');
      } catch (err) {
        this.showToast(this.cloudErrorMessage(err), 'warn');
        btn.disabled = false;
      }
    },

    /** 取社区筛选状态，兼容测试环境未初始化 feedState 的情况 */
    feedStateFor(board) {
      if (!this.feedState) this.feedState = {};
      if (!this.feedState[board]) this.feedState[board] = { query: '', topic: '', sort: 'new' };
      return this.feedState[board];
    },

    renderFeed() {
      const container = $('#feed');
      if (!container) return;
      const all = this.feedRows('food');
      this.renderTopics('food', all);
      const state = this.feedStateFor('food');
      const posts = filterFeedRows(all, state);
      const count = $('#feedCount');
      if (count) count.textContent = posts.length ? '共 ' + posts.length + ' 条动态' : '';
      if (!this.cloudCache || !this.cloudCache.length) {
        container.innerHTML = '<div class="feed-empty-inline">' + (this.offlineFeed ? '本地示例为空，请检查本地存储或稍后重试。' : '还没有动态，登录后来发第一条吧。') + '</div>';
        return;
      }
      container.innerHTML = posts.length
        ? posts.map(p => this.postCardHTML(p, 'food')).join('')
        : '<div class="feed-empty-inline">' + (state.query || state.topic ? '没有匹配的动态，试试其他关键词或话题。' : '饮食社区还没有动态，来发第一条吧。') + '</div>';
    },

    /* ---------- 首页今日总览 ---------- */
    /* ---------- 设置：主题 / 每日目标 / 本地数据 ---------- */
    bindSettings() {
      $$('#themeModeSeg [data-theme-mode]').forEach(btn => btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-theme-mode');
        const actual = this.applyTheme(mode);
        const label = mode === 'system' ? '跟随系统' : actual === 'dark' ? '深色' : '浅色';
        this.showToast('已切换为' + label + '主题');
      }));

      const goalForm = $('#settingsGoalForm');
      if (goalForm) goalForm.addEventListener('submit', e => {
        e.preventDefault();
        const kcalRaw = $('#settingsKcalGoal').value.trim();
        const waterRaw = $('#settingsWaterGoal').value.trim();
        const weightRaw = $('#settingsWeightGoal').value.trim();
        const kcal = Number(kcalRaw), water = Number(waterRaw), weight = Number(weightRaw);
        if (kcalRaw && (!Number.isFinite(kcal) || kcal < 800 || kcal > 6000)) { this.showToast('热量目标需在 800–6000 kcal 之间', 'warn'); return; }
        if (waterRaw && (!Number.isFinite(water) || water < 500 || water > 6000)) { this.showToast('饮水目标需在 500–6000 ml 之间', 'warn'); return; }
        if (weightRaw && (!Number.isFinite(weight) || weight < 20 || weight > 300)) { this.showToast('目标体重需在 20–300 kg 之间', 'warn'); return; }
        if (kcalRaw) S.setKcalGoal(kcal);
        if (waterRaw) S.setWaterGoal(water);
        if (weightRaw) S.setWeightGoal(weight);
        this.renderDashboard();
        this.renderWater();
        this.renderSettings();
        this.showToast('每日目标已保存', 'success');
      });

      const exportBtn = $('#exportDataBtn');
      if (exportBtn) exportBtn.addEventListener('click', () => {
        try {
          const data = S.exportData();
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'balance-data-' + (S.dataUserId() || 'guest') + '.json';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          this.showToast('数据已导出为 JSON 文件', 'success');
        } catch (e) {
          this.showToast('导出失败，请重试', 'warn');
        }
      });

      const resetBtn = $('#resetSettingsBtn');
      if (resetBtn) resetBtn.addEventListener('click', () => {
        if (!confirm('确定清空当前浏览器的个人数据？此操作不可撤销。')) return;
        S.resetAll();
        this.renderDashboard();
        this.renderWellness();
        this.renderRecipes([]);
        this.renderFitness();
        this.renderSettings();
        this.showToast('个人数据已清空');
      });
    },

    renderSettings() {
      this.applyTheme(this.themeMode || S.getTheme(), false);
      const kcal = $('#settingsKcalGoal');
      if (kcal) {
        const plan = S.getPlan();
        kcal.value = S.getKcalGoal() || (plan && plan.target && plan.target.kcal) || '';
      }
      const water = $('#settingsWaterGoal');
      if (water) water.value = S.getWaterGoal() || '';
      const weight = $('#settingsWeightGoal');
      if (weight) weight.value = S.getWeightGoal() || '';
      const note = $('#settingsDataNote');
      if (note) note.textContent = '当前数据归属：' + (S.dataUserId() || '未登录') + '。导出文件包含当前账号的个人数据，请妥善保管。';
    },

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

    /** 达成条件即写入本地徽章；返回当前状态，避免重复解锁打扰 */
    syncAchievements() {
      const badges = S.getBadges();
      const data = {
        logs: S.getLog(), food: S.getFoodLog(), weights: S.getWeights(),
        water: S.getWaterLog(), doneRecipes: S.getDoneRecipes()
      };
      const list = E.achievementStatus(data, badges, Date.now());
      let changed = false;
      list.forEach(a => {
        if (a.reached && !badges[a.id]) {
          S.unlockBadge(a.id, Date.now());
          this.showToast('成就解锁：' + a.title, 'success');
          changed = true;
        }
      });
      const status = changed ? E.achievementStatus(data, S.getBadges(), Date.now()) : list;
      this.renderAchievements(status);
      return status;
    },

    renderAchievements(status) {
      const box = $('#achievementList');
      if (!box) return;
      const list = status || this.syncAchievements();
      const count = $('#badgeCount');
      if (count) count.textContent = list.filter(a => a.unlocked).length + ' / ' + list.length + ' 已解锁';
      box.innerHTML = list.map(a => {
        const pct = Math.round(Math.min(1, a.value / a.target) * 100);
        const date = a.unlockedAt ? new Date(a.unlockedAt).toLocaleDateString('zh-CN') : '';
        return `<div class="badge-item ${a.unlocked ? 'unlocked' : ''}">
          <div class="badge-icon" aria-hidden="true">${esc(a.icon)}</div>
          <div class="badge-info">
            <b>${esc(a.title)}</b><span>${esc(a.desc)}</span>
            <div class="badge-progress"><i style="width:${pct}%"></i></div>
            <small>${a.value} / ${a.target} ${esc(a.unit)}${date ? ' · ' + esc(date) + ' 解锁' : ''}</small>
          </div>
          <em class="badge-state">${a.unlocked ? '已解锁' : '进行中'}</em>
        </div>`;
      }).join('');
    },

    renderWellness() {
      this.renderFavorites();
      this.renderShopping();
      this.renderWeeklyReport();
      this.syncAchievements();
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

      $$('#weightRange .range-btn').forEach(btn => btn.addEventListener('click', () => {
        this.weightRange = Number(btn.getAttribute('data-days')) || 0;
        this.renderWeightCard();
      }));
      const weightRecords = $('#weightRecords');
      if (weightRecords) weightRecords.addEventListener('click', e => {
        const del = e.target.closest('.weight-record-del');
        if (!del) return;
        const date = del.getAttribute('data-date');
        if (!date || !confirm('删除 ' + date + ' 的体重记录？')) return;
        S.deleteWeight(date);
        this.renderWeightCard();
        this.showToast('已删除该条体重记录');
      });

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
      this.syncAchievements();
    },

    renderWeightCard() {
      const chart = $('#weightChart');
      if (!chart) return;
      const weights = S.getWeights();
      const days = this.weightRange || 0;
      const goal = S.getWeightGoal();
      chart.innerHTML = weightChartSVG(weights, { goal: goal, days: days });
      $$('#weightRange .range-btn').forEach(b => b.classList.toggle('active', Number(b.getAttribute('data-days')) === days));

      let visible = weights.slice();
      if (days > 0) {
        const d = new Date();
        d.setDate(d.getDate() - (days - 1));
        const cutoff = dateStr(d);
        visible = visible.filter(w => w.date >= cutoff);
      }
      const records = $('#weightRecords');
      if (records) {
        const recent = (visible.length ? visible : weights).slice(-8).reverse();
        records.innerHTML = recent.length
          ? '<div class="weight-records-title">最近记录（× 可删除）</div>' + recent.map(w =>
              `<div class="weight-record"><span>${esc(w.date)}</span><b>${esc(w.weight)} kg</b><button type="button" class="weight-record-del" data-date="${esc(w.date)}" aria-label="删除 ${esc(w.date)} 的体重记录">×</button></div>`).join('')
          : '';
      }

      const delta = $('#weightDelta');
      const progress = $('#weightProgress');
      if (!weights.length) {
        if (delta) delta.textContent = '';
        progress.innerHTML = '';
        return;
      }
      const scope = visible.length ? visible : weights;
      const first = scope[0], last = scope[scope.length - 1];
      const diff = +(last.weight - first.weight).toFixed(1);
      const rangeLabel = days ? '近' + days + '天 ' : '较首次 ';
      if (delta) delta.textContent = diff < 0 ? rangeLabel + '−' + Math.abs(diff) + ' kg' : diff > 0 ? rangeLabel + '+' + diff + ' kg' : rangeLabel + '持平';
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

      // 瘦局部：部位选择 + 器械筛选 + 一键带入打卡
      this.localPart = 'legs';
      const partsBox = $('#localParts');
      if (partsBox) {
        partsBox.innerHTML = Object.keys(E.BODY_PARTS || {}).map(k => {
          const p = E.BODY_PARTS[k];
          return `<button type="button" class="local-part chip-opt ${k === this.localPart ? 'active' : ''}" data-part="${k}" title="${esc(p.desc)}">${p.icon} ${esc(p.label)}</button>`;
        }).join('');
        partsBox.addEventListener('click', e => {
          const btn = e.target.closest('.local-part');
          if (!btn) return;
          this.localPart = btn.getAttribute('data-part');
          $$('#localParts .local-part').forEach(b => b.classList.toggle('active', b === btn));
          this.renderLocalRecommend();
        });
      }
      const localEquip = $('#localEquip');
      if (localEquip) localEquip.addEventListener('change', () => this.renderLocalRecommend());
      const localBtn = $('#localRecommendBtn');
      if (localBtn) localBtn.addEventListener('click', () => this.renderLocalRecommend());
      const localResult = $('#localResult');
      if (localResult) localResult.addEventListener('click', e => {
        const add = e.target.closest('.local-add');
        if (!add) return;
        const id = add.getAttribute('data-id');
        const sel = $('#checkinType');
        if (sel) {
          let opt = Array.from(sel.options || []).find(o => o.value === id);
          if (!opt) {
            const ex = (D.EXERCISES || []).find(x => x.id === id);
            if (ex) {
              opt = document.createElement('option');
              opt.value = ex.id; opt.textContent = ex.name;
              sel.appendChild(opt);
            }
          }
          if (opt) sel.value = id;
        }
        if ($('#checkinMinutes')) $('#checkinMinutes').value = 30;
        if ($('#checkinForm') && $('#checkinForm').scrollIntoView) {
          $('#checkinForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        this.showToast('已带入快速打卡，确认后点「完成打卡」');
      });

      this.renderFitness();
      this.renderLocalRecommend();
    },

    /** 渲染瘦局部推荐：数据来自引擎，器械不足时只放宽器械不放宽部位 */
    renderLocalRecommend() {
      const box = $('#localResult');
      if (!box || !E || !E.recommendLocal) return;
      const part = this.localPart || 'legs';
      const meta = (E.BODY_PARTS || {})[part] || { label: '该部位', desc: '' };
      const equip = ($('#localEquip') && $('#localEquip').value) || 'none';
      const list = E.recommendLocal(part, equip, 5);
      if (!list.length) {
        box.innerHTML = '<div class="local-empty">当前条件下没有可用动作，换个部位或器械试试。</div>';
        return;
      }
      const savedWeight = (S.getWeights().slice(-1)[0] || {}).weight;
      const weight = Number(savedWeight) > 0 ? Number(savedWeight) : 65;
      box.innerHTML = '<div class="local-summary"><b>' + meta.icon + ' ' + esc(meta.label) + '</b><span>' + esc(meta.desc) + '</span></div>' +
        list.map(ex => {
          const burn = Math.round(ex.met * weight * 0.5); // 30 分钟估算
          return `<div class="local-item">
            <div class="local-item-head"><b>${esc(ex.name)}</b><span class="local-tag">${esc(ex.level)} · ${esc(ex.equip)}</span></div>
            <p>${esc(ex.desc)}</p>
            <div class="local-meta"><span>${esc(ex.sets)}</span><span>约 ${burn} kcal / 30 分钟</span></div>
            <div class="local-tip">${esc(ex.tip)}</div>
            <button type="button" class="btn-ghost local-add" data-id="${esc(ex.id)}">带入快速打卡</button>
          </div>`;
        }).join('');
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
      this.syncAchievements();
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
        const err = validateImageFile(file);
        if (err) { this.showToast(err, 'warn'); input.value = ''; return; }
        readCompressedImage(file, dataUrl => {
          sportDataUrl = dataUrl;
          $('#sportPostPreview').src = sportDataUrl;
          $('#sportPostPreview').hidden = false;
          $('#sportPostUploadText').textContent = '已选择照片（已压缩），点击可更换';
          input.value = '';
        }, () => { input.value = ''; this.showToast('照片读取失败，请重试', 'warn'); });
      });

      $('#sportPostForm').addEventListener('submit', async e => {
        e.preventDefault();
        if (this.offlineFeed) {
          if (!S.currentUser() && !(C && C.isLoggedIn())) { this.showToast('请先登录后再发布', 'warn'); return; }
        } else if (!this.requireLogin()) return;
        const text = $('#sportPostText').value.trim();
        if (!text && !sportDataUrl) { this.showToast('写点内容再发布吧', 'warn'); return; }
        const submit = e.target.querySelector('button[type="submit"]');
        submit.disabled = true; submit.textContent = '发布中…';
        const logId = $('#sportPostLog').value;
        const log = logId ? S.getLog().find(x => x.id === logId) : null;
        if (this.offlineFeed) {
          const cat = $('#sportCategorySeg .seg-opt.active').getAttribute('data-val');
          S.addSportPost({
            id: 'local-' + Date.now(),
            author: S.currentUser() || (C && C.user() ? C.user().name : '我'),
            category: cat, sport: $('#sportPostType').value,
            text: text || '分享我的运动瞬间 📷',
            image_path: sportDataUrl || '', emoji: sportDataUrl ? null : '🏃',
            stats: log ? { minutes: log.minutes || 0, distance: log.distance || 0, kcal: log.kcal || 0 } : null,
            likes: 0, time: '刚刚', comments: []
          });
          $('#sportPostText').value = '';
          sportDataUrl = null;
          $('#sportPostPreview').hidden = true;
          $('#sportPostUploadText').textContent = '点击上传运动照片（可选）';
          sportFile.value = '';
          this.refreshOfflineFeed();
          submit.disabled = false; submit.textContent = '发布到运动社区';
          this.showToast('已保存到本地，联网后请重新发布以同步', 'warn');
          return;
        }
        try {
          let imagePath = null;
          if (sportDataUrl) {
            this.showToast('正在上传照片…');
            imagePath = await C.uploadImage(sportDataUrl);
          }
          const cat = $('#sportCategorySeg .seg-opt.active').getAttribute('data-val');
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

      $('#sportFeed').addEventListener('click', e => this.onFeedClick(e, 'sport', '#sportFeed'));
      $('#sportFeed').addEventListener('submit', e => this.onCommentSubmit(e, 'sport', '#sportFeed'));
    },

    renderSportFeed(filter) {
      const container = $('#sportFeed');
      if (!container) return;
      const all = this.feedRows('sport');
      this.renderTopics('sport', all);
      const state = this.feedStateFor('sport');
      let posts = filterFeedRows(all, state);
      if (filter && filter !== 'all') posts = posts.filter(p => p.category === filter);
      const count = $('#sportFeedCount');
      if (count) count.textContent = posts.length ? '共 ' + posts.length + ' 条动态' : '';
      container.innerHTML = posts.length
        ? posts.map(p => this.postCardHTML(p, 'sport')).join('')
        : '<div class="empty-state wide"><div class="empty-icon">🏃</div><h3>' + (state.query || state.topic ? '没有匹配的动态' : '这个分类还没有动态') + '</h3><p>' + (state.query || state.topic ? '试试其他关键词或话题。' : '来发第一条吧。') + '</p></div>';
    },

    /* ---------- 挑战赛 / 贡献榜 ---------- */
    bindChallenges() {
      const refresh = $('#boardRefresh');
      if (refresh) refresh.addEventListener('click', () => this.renderLeaderboard());
    },

    renderChallenges() {
      const grid = $('#challengeGrid');
      if (!grid) return;
      const data = {
        logs: S.getLog(),
        water: S.getWaterLog(),
        weights: S.getWeights()
      };
      grid.innerHTML = CHALLENGES.map(c => {
        const done = challengeProgress(c.kind, data);
        const pct = Math.min(100, Math.round(done / c.goal * 100));
        const joined = this.isChallengeJoined(c.id);
        return `<div class="challenge-card">
          <div class="challenge-icon">${c.icon}</div>
          <h3>${esc(c.name)}</h3>
          <p>${esc(c.desc)}</p>
          <div class="challenge-progress"><span>已坚持 ${done}/${c.goal} 天</span><span>${pct}%</span></div>
          <div class="challenge-bar"><i style="width:${pct}%"></i></div>
          <div class="challenge-meta">${pct >= 100 ? '🎉 已达成挑战' : joined ? '进行中 · 继续加油' : '加入后进度自动同步'}</div>
          <button type="button" class="${joined ? 'btn-ghost' : 'btn-dark'}" data-challenge="${esc(c.id)}">${joined ? '退出挑战' : '＋ 加入挑战'}</button>
        </div>`;
      }).join('');
      grid.querySelectorAll('[data-challenge]').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-challenge');
        if (this.isChallengeJoined(id)) {
          S.leaveChallenge(id);
          this.showToast('已退出挑战');
        } else {
          S.joinChallenge(id);
          this.showToast('已加入挑战，进度会自动更新', 'success');
        }
        this.renderChallenges();
      }));
      this.renderLeaderboard();
    },

    isChallengeJoined(id) {
      return (S.getChallenges() || []).indexOf(id) >= 0;
    },

    renderLeaderboard() {
      const box = $('#leaderboard');
      if (!box) return;
      const list = rankContributors(this.cloudCache || []);
      box.innerHTML = list.length
        ? list.map((m, i) => `<div class="leader-row">
            <div class="leader-rank">${i + 1}</div>
            <div class="leader-name">${esc(m.name)}</div>
            <div class="leader-score"><b>${m.score}</b> 分 · ${m.posts} 帖 / ${m.likes} 赞 / ${m.comments} 回复</div>
          </div>`).join('')
        : '<div class="author-empty">社区还没有贡献数据，登录后来发第一条动态吧</div>';
    },

    /* ---------- AI 教练 ---------- */
    renderCoachContext() {
      const box = $('#coachContext');
      if (!box) return;
      const kcal = S.getKcalGoal() || (S.getPlan() && S.getPlan().target && S.getPlan().target.kcal);
      const water = S.getWaterGoal();
      if (kcal || water) {
        box.textContent = '教练已了解你的目标：' + (kcal ? '每日热量 ' + kcal + ' kcal' : '') + (kcal && water ? '，' : '') + (water ? '饮水 ' + water + ' ml' : '') + '。';
      } else {
        box.textContent = '未设置每日目标，回答将以通用建议为主。可在设置里填写。';
      }
    },

    bindCoach() {
      const form = $('#coachForm');
      const quick = $('#coachQuick');
      if (quick) quick.addEventListener('click', e => {
        const btn = e.target.closest('[data-q]');
        if (!btn) return;
        const input = $('#coachInput');
        if (input) { input.value = btn.getAttribute('data-q') || ''; input.focus(); }
      });
      if (!form) return;
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const input = $('#coachInput');
        const send = $('#coachSend');
        const box = $('#coachMessages');
        const q = String(input.value || '').trim();
        if (!q || !box || !send) return;
        const append = (cls, text) => {
          const d = document.createElement('div');
          d.className = 'coach-msg ' + cls;
          d.textContent = text;
          box.appendChild(d);
          box.scrollTop = box.scrollHeight;
          return d;
        };
        append('me', q);
        input.value = '';
        send.disabled = true;
        const wait = append('bot wait', '教练思考中…');
        try {
          const kcal = S.getKcalGoal() || (S.getPlan() && S.getPlan().target && S.getPlan().target.kcal);
          const context = '你是 balance 健康管理平台的 AI 教练。用简洁、可操作的中文回答用户的健康饮食与运动问题，' +
            '回答控制在 200 字以内，给出具体建议，不做医疗诊断。' +
            (kcal ? '用户每日热量目标为 ' + kcal + ' kcal。' : '');
          const answer = await askLLM(context, q, '', false);
          wait.classList.remove('wait');
          wait.textContent = String(answer || '').trim() || '暂时没有生成回答，请换个问题试试。';
        } catch (err) {
          wait.classList.remove('wait');
          wait.textContent = '教练暂时不可用：' + aiErrorMessage(err);
        }
        send.disabled = false;
        input.focus();
      });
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
      $$('[data-close-author]').forEach(el => el.addEventListener('click', () => { $('#authorModal').hidden = true; }));
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') { this.closeAuth(); const m = $('#authorModal'); if (m) m.hidden = true; }
        if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && e.target.classList.contains('author-link')) {
          e.preventDefault();
          this.openAuthorProfile(e.target.getAttribute('data-author') || '');
        }
      });
    }
  };

  global.BalanceApp = App;
  document.addEventListener('DOMContentLoaded', () => App.init());
})(window);
