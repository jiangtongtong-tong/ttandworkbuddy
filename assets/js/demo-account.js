/**
 * balance · 演示账户与演示数据装配
 *
 * 目标：任何设备打开链接，点一下「进入演示账户」即可看到完整、连贯、可交互的
 * 近 14 天（含最近 7 天）个人数据，而不是空白账号：
 * 专属计划、AI 菜谱、饮食日记、运动打卡、饮水、体重围度、购物清单与收藏、
 * 打卡挑战、饮食/运动社区自发帖与评论、集市订单/物流轨迹/购物车/积分券包。
 *
 * 设计约束：
 * 1. 纯函数生成数据（相对当前本地日期，确定性伪随机），副作用只集中在 install()。
 * 2. 个人数据严格写入 demo 用户命名空间，不影响其他本地账号；社区帖子用固定
 *    前缀 id 幂等去重，重置演示数据时只移除自己的帖子，不动其他人的内容。
 * 3. 生成的数值与项目业务规则自洽（热量目标、宏量、物流轨迹、挑战打卡区间）。
 */
(function (global) {
  'use strict';

  const DEMO_USER = 'demo';
  const DEMO_PASS = 'demo123456';
  const DISPLAY_NAME = '小衡';
  const TAG_PREFIX = 'demo-post-';
  const DAYS = 14;
  const DAY_MS = 86400000;

  // 与 store.js KEY 保持一致；写入时统一经 _userKey 做用户隔离
  const SK = {
    PLAN: 'balance_plan', MENU: 'balance_menu', MENU_VERSION: 'balance_menu_version',
    EXERCISE: 'balance_exercise', LOG: 'balance_log', FOODLOG: 'balance_foodlog',
    WEIGHT: 'balance_weight', WEIGHT_GOAL: 'balance_weight_goal',
    KCAL_GOAL: 'balance_kcal_goal', WATER: 'balance_water', WATER_GOAL: 'balance_water_goal',
    FAVORITES: 'balance_favorites', SHOPPING: 'balance_shopping',
    RECIPE_DONE: 'balance_recipe_done', BADGES: 'balance_badges',
    CUSTOM_FOODS: 'balance_custom_foods', MEAL_TEMPLATES: 'balance_meal_templates',
    BODY_METRICS: 'balance_body_metrics', FORUM_FOLLOWING: 'balance_forum_following',
    FORUM_SAVED: 'balance_forum_saved', FORUM_COMMENT_LIKES: 'balance_forum_comment_likes',
    CHALLENGES: 'balance_challenges'
  };

  // 集市本地存储键（与 market-cloud.js LK 一致）
  const MK = {
    cart: 'balance_market_cart', orders: 'balance_market_orders',
    reviews: 'balance_market_reviews', addresses: 'balance_market_addresses',
    points: 'balance_market_points', coupons: 'balance_market_coupons',
    cartSelected: 'balance_market_cart_selected'
  };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function localDate(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function shiftDate(base, delta) {
    const d = new Date(base + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    return localDate(d);
  }
  function atTime(base, hours, minutes) {
    return base + 'T' + pad2(hours) + ':' + pad2(minutes) + ':00.000Z';
  }
  function clock(hours, minutes) { return pad2(hours) + ':' + pad2(minutes); }
  /** 确定性伪随机（同一 seed 同一序列），保证演示数据每次结构稳定 */
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  function pick(arr, r) { return arr[Math.floor(r() * arr.length) % arr.length]; }
  function round1(n) { return Math.round(n * 10) / 10; }

  /** 近 days 天的日期数组，从旧到新，最后一项为今天 */
  function dateRange(days, end) {
    const stop = end || localDate();
    const out = [];
    for (let i = days - 1; i >= 0; i--) out.push(shiftDate(stop, -i));
    return out;
  }

  // ---------- 真实感餐食池（营养按每餐份量标定，宏量与热量自洽） ----------
  const MEAL_POOL = {
    早餐: [
      { name: '燕麦牛奶蓝莓碗', kcal: 365, p: 18, c: 52, f: 9, fiber: 7 },
      { name: '水波蛋牛油果全麦吐司', kcal: 395, p: 19, c: 36, f: 19, fiber: 8 },
      { name: '希腊酸奶水果坚果杯', kcal: 330, p: 22, c: 34, f: 11, fiber: 5 },
      { name: '鸡胸肉全麦蔬菜卷', kcal: 345, p: 28, c: 37, f: 9, fiber: 6 }
    ],
    午餐: [
      { name: '香煎鸡胸藜麦轻食碗', kcal: 520, p: 44, c: 54, f: 13, fiber: 9 },
      { name: '糙米三文鱼配西兰花', kcal: 585, p: 38, c: 56, f: 22, fiber: 8 },
      { name: '番茄牛肉荞麦面', kcal: 545, p: 36, c: 62, f: 15, fiber: 7 },
      { name: '虾仁牛油果糙米饭', kcal: 510, p: 34, c: 56, f: 16, fiber: 9 }
    ],
    加餐: [
      { name: '无糖希腊酸奶 + 杏仁', kcal: 185, p: 14, c: 12, f: 9, fiber: 2 },
      { name: '苹果 + 乳清蛋白奶昔', kcal: 210, p: 24, c: 22, f: 2, fiber: 4 },
      { name: '香蕉 + 花生酱', kcal: 225, p: 7, c: 27, f: 11, fiber: 4 },
      { name: '蓝莓 + 核桃仁', kcal: 195, p: 5, c: 18, f: 12, fiber: 4 }
    ],
    晚餐: [
      { name: '清蒸鲈鱼配时蔬', kcal: 430, p: 42, c: 28, f: 15, fiber: 6 },
      { name: '豆腐菌菇汤配杂粮饭', kcal: 455, p: 26, c: 58, f: 12, fiber: 9 },
      { name: '烤鸡胸配羽衣甘蓝', kcal: 415, p: 45, c: 22, f: 16, fiber: 7 },
      { name: '牛肉彩椒蔬菜锅', kcal: 465, p: 39, c: 34, f: 18, fiber: 8 }
    ]
  };
  const MEAL_TIMES = { 早餐: [7, 45], 午餐: [12, 20], 加餐: [15, 40], 晚餐: [18, 50] };

  /** 生成近 days 天饮食日记：每天 4 餐，分量与宏量带轻微自然波动 */
  function buildFoodLog(days, end) {
    const dates = dateRange(days || DAYS, end);
    const r = rng(20261227);
    const out = [];
    dates.forEach((date, di) => {
      ['早餐', '午餐', '加餐', '晚餐'].forEach((meal, mi) => {
        const src = MEAL_POOL[meal];
        const base = src[(di + mi + Math.floor(r() * 2)) % src.length];
        const scale = 0.92 + r() * 0.16;
        const hour = MEAL_TIMES[meal][0] + Math.floor(r() * 3) - 1;
        const minute = 10 + Math.floor(r() * 5) * 10;
        out.push({
          id: 'demo-f-' + date + '-' + mi,
          date: date,
          time: clock(hour, minute),
          meal: meal,
          name: base.name,
          kcal: Math.round(base.kcal * scale),
          p: round1(base.p * scale),
          c: round1(base.c * scale),
          f: round1(base.f * scale),
          fiber: round1(base.fiber * scale),
          source: (di + mi) % 5 === 0 ? 'atlas' : 'manual'
        });
      });
    });
    return out.reverse(); // 最新在前，与 store.addFoodEntry 语义一致
  }

  // ---------- 运动项目池 ----------
  const SPORT_POOL = {
    run: { typeLabel: '跑步', minutes: 36, km: 6.0, pace: 5.8, note: '晨跑配速稳定，呼吸节奏比上周更顺' },
    strength_lower: { typeLabel: '力量训练', minutes: 45, km: 0, pace: 0, note: '深蹲 + 箭步蹲 + 臀桥，下肢力量稳步提升' },
    cycle: { typeLabel: '骑行', minutes: 50, km: 14.2, pace: 17.0, note: '沿江绿道通勤骑行，踏频保持 85' },
    yoga: { typeLabel: '瑜伽', minutes: 30, km: 0, pace: 0, note: '跑后髋部与腘绳肌拉伸，放松效果明显' },
    walk: { typeLabel: '快走', minutes: 40, km: 4.1, pace: 6.1, note: '午休绕园区快走，下午精神好很多' },
    jump: { typeLabel: '跳绳', minutes: 20, km: 0, pace: 0, note: '间歇跳绳 5 组，每组 3 分钟，心率上来了' },
    strength_upper: { typeLabel: '力量训练', minutes: 42, km: 0, pace: 0, note: '俯卧撑 + 划船 + 肩推，上肢泵感不错' }
  };
  // 近 14 天训练安排（从旧到新）：休息与轻量交替，符合减脂周期
  const SPORT_PLAN = [
    'run', 'strength_lower', 'walk', 'yoga', 'cycle', null,
    'strength_upper', 'run', 'jump', 'walk', 'strength_lower', null,
    'yoga', 'run'
  ];

  /** 生成近 days 天运动打卡日志，含地图轨迹常用字段 */
  function buildSportLogs(days, end) {
    const dates = dateRange(days || DAYS, end);
    const r = rng(20261228);
    const out = [];
    dates.forEach((date, di) => {
      const key = SPORT_PLAN[di % SPORT_PLAN.length];
      if (!key) return;
      const p = SPORT_POOL[key];
      const scale = 0.94 + r() * 0.12;
      const minutes = Math.round(p.minutes * scale);
      const distance = p.km ? round1(p.km * scale) : 0;
      const avgSpeed = distance > 0 ? round1(distance / (minutes / 60)) : 0;
      // MET 近似估算，与 app.js 打卡消耗量级一致
      const met = { run: 8.3, strength_lower: 5.0, strength_upper: 4.8, cycle: 7.2, yoga: 2.8, walk: 4.3, jump: 11.0 }[key];
      const kcal = Math.round(met * 67 * minutes / 60);
      out.push({
        id: 'demo-c-' + date,
        date: date,
        time: clock(key === 'run' ? 7 : 18, key === 'run' ? 10 : 30),
        typeId: key,
        typeLabel: p.typeLabel,
        minutes: minutes,
        kcal: kcal,
        distance: distance,
        avgSpeed: avgSpeed,
        note: p.note,
        source: 'manual'
      });
    });
    return out.reverse();
  }

  /** 生成近 days 天饮水记录，每天 6–8 次，绝大多数达成 2000ml 目标 */
  function buildWaterLog(days, end) {
    const dates = dateRange(days || DAYS, end);
    const r = rng(20261229);
    const slots = [[7, 40], [9, 30], [11, 15], [13, 50], [15, 40], [17, 30], [19, 20], [21, 0]];
    const out = [];
    dates.forEach((date, di) => {
      // 第 6 天刻意少一杯，制造真实波动；其余天数均达成 2000 ml 目标
      const count = di === 5 ? 6 : (di % 4 === 0 ? 8 : 7);
      for (let i = 0; i < count; i++) {
        const ml = pick([300, 300, 300, 300, 350], r);
        out.push({
          id: 'demo-w-' + date + '-' + i,
          date: date,
          ml: ml,
          time: clock(slots[i][0] + Math.floor(r() * 2) - 1, slots[i][1])
        });
      }
    });
    return out;
  }

  /** 近 days 天体重：从 68.6 缓慢下降至 67.1，含真实小幅波动 */
  function buildWeights(days, end) {
    const dates = dateRange(days || DAYS, end);
    const r = rng(20261230);
    const out = [];
    dates.forEach((date, di) => {
      if (di % 2 !== 0 && di !== dates.length - 1) return;
      const trend = 68.6 - di * 0.11;
      const noise = (r() - 0.5) * 0.22;
      out.push({ date: date, weight: round1(trend + noise), time: clock(7, 15) });
    });
    return out;
  }

  /** 围度与体脂：每 4 天一次 */
  function buildBodyMetrics(days, end) {
    const dates = dateRange(days || DAYS, end);
    return dates.filter((_, i) => i % 4 === 0 || i === dates.length - 1).map((date, i) => ({
      date: date,
      waist: round1(84.2 - i * 0.32),
      hip: round1(96.4 - i * 0.18),
      bodyFat: round1(24.6 - i * 0.16)
    }));
  }

  /** 挑战打卡：加入 3 个内置挑战，近 14 天有连续打卡记录 */
  function buildChallengeState(days, end) {
    const dates = dateRange(days || DAYS, end);
    const all = dates.slice(-14);
    return {
      joined: {
        food7: {
          joinedAt: all[0],
          checkins: all.slice(-7),
          notes: { [all[all.length - 1]]: '一周轻食完成，午餐基本都自己带', [all[all.length - 2]]: '今天加了一份西兰花，饱腹感很好' }
        },
        sport21: {
          joinedAt: all[0],
          checkins: all.filter((_, i) => i !== 5 && i !== 11),
          notes: { [all[all.length - 1]]: '晨跑 6km，状态越来越稳' }
        },
        water14: {
          joinedAt: all[0],
          checkins: all.filter((_, i) => i !== 5),
          notes: {}
        }
      },
      created: []
    };
  }

  // ---------- 演示用户在两个社区发布的原创帖子 ----------
  function buildFoodPosts(end) {
    const t3 = shiftDate(end || localDate(), -3);
    const t6 = shiftDate(end || localDate(), -6);
    const t9 = shiftDate(end || localDate(), -9);
    const t12 = shiftDate(end || localDate(), -12);
    return [
      {
        id: TAG_PREFIX + 'food-1', author: DEMO_USER, goal: '减脂',
        text: '坚持第 14 天！今天的午餐是香煎鸡胸 + 藜麦 + 西兰花，提前一晚腌好鸡胸，中午 10 分钟就能出锅。 #今日轻食 #坚持日记',
        emoji: '🥗', image_path: 'local:food-salad-bowl.jpg',
        stats: { title: '第 14 天轻食打卡：香煎鸡胸藜麦碗，10 分钟出锅', tags: ['今日轻食', '坚持日记'], kcal: 420 },
        likes: 86, saves: 24, shares: 5, liked: false, saved: true, shared: false,
        time: '今天 12:30',
        comments: [
          { author: '小林', text: '这个搭配太治愈了，鸡胸怎么腌的呀？', time: '今天 12:48' },
          { author: DEMO_USER, text: '黑胡椒 + 一点点海盐 + 半个柠檬汁，冷藏一夜就够～', time: '今天 13:02' },
          { author: 'Nina', text: '坚持 14 天太棒了，继续加油！', time: '今天 13:20' }
        ]
      },
      {
        id: TAG_PREFIX + 'food-2', author: DEMO_USER, goal: '减脂',
        text: '周日备餐实录：一次做好三天的午餐分装，鸡胸、糙米、彩椒和西兰花按份称重贴标签，工作日再也不慌了。 #减脂食谱 #备餐',
        emoji: '🥦', image_path: 'local:food-healthy-plate.jpg',
        stats: { title: '周日备餐实录：三天的午餐一次搞定，工作日带饭不翻车', tags: ['减脂食谱', '备餐'], kcal: 465 },
        likes: 142, saves: 51, shares: 12, liked: true, saved: true, shared: false,
        time: t3 + ' 16:10',
        comments: [
          { author: '阿柚', text: '分装盒用的哪种呀，我每次带饭都漏汤', time: t3 + ' 17:05' },
          { author: DEMO_USER, text: '用的带硅胶圈的玻璃分隔盒，汤汁单独装小罐就稳了', time: t3 + ' 17:22' }
        ]
      },
      {
        id: TAG_PREFIX + 'food-3', author: DEMO_USER, goal: '减脂',
        text: '外食也能吃得干净：便利店组合 = 茶叶蛋 + 无糖酸奶 + 一份沙拉 + 即食鸡胸，合计 430 kcal，蛋白质 32g。 #外食攻略 #避坑测评',
        emoji: '🍱', image_path: 'local:food-balanced-meal.jpg',
        stats: { title: '便利店减脂组合实测：430 kcal、32g 蛋白质，加班党友好', tags: ['外食攻略', '避坑测评'], kcal: 430 },
        likes: 64, saves: 31, shares: 3, liked: false, saved: false, shared: false,
        time: t6 + ' 19:25',
        comments: [{ author: '大熊', text: '收藏了，加班时终于不用只啃面包了', time: t6 + ' 20:11' }]
      },
      {
        id: TAG_PREFIX + 'food-4', author: DEMO_USER, goal: '减脂',
        text: '15 分钟早餐：水波蛋 + 牛油果 + 全麦吐司，蛋白质和优质脂肪都有，上午不饿也不会犯困。 #坚持日记 #今日轻食',
        emoji: '🍳', image_path: 'local:food-breakfast.jpg',
        stats: { title: '15 分钟低卡早餐：水波蛋牛油果吐司，上午不饿不犯困', tags: ['坚持日记', '今日轻食'], kcal: 395 },
        likes: 97, saves: 28, shares: 4, liked: false, saved: true, shared: false,
        time: t9 + ' 08:05',
        comments: []
      }
    ];
  }

  function buildSportPosts(end) {
    const t2 = shiftDate(end || localDate(), -2);
    const t5 = shiftDate(end || localDate(), -5);
    const t10 = shiftDate(end || localDate(), -10);
    return [
      {
        id: TAG_PREFIX + 'sport-1', author: DEMO_USER, category: 'share', sport: '跑步',
        text: '晨跑 6.2 km，配速终于稳在 5\'40" 左右，心率没飙上去，跑完拉伸 10 分钟膝盖很舒服。 #打卡分享 #经验心得',
        image_path: 'local:sport/morning-run.jpg',
        stats: { title: '晨跑 6.2 km，配速稳在 5\'40"，心率终于压住了', tags: ['打卡分享', '经验心得'], minutes: 36, distance: 6.2, kcal: 340 },
        likes: 73, saves: 11, shares: 2, liked: true, saved: false, shared: false,
        time: '今天 08:20',
        comments: [
          { author: '阿哲', text: '步频提速之后我也稳多了，一起继续！', time: '今天 08:42' },
          { author: DEMO_USER, text: '嗯嗯，现在刻意把步幅收小一点，轻松不少', time: '今天 09:01' }
        ]
      },
      {
        id: TAG_PREFIX + 'sport-2', author: DEMO_USER, category: 'share', sport: '力量训练',
        text: '下肢力量日：杠铃深蹲 4×8 + 箭步蹲 3×12 + 臀桥 3×15，练完第二天楼梯才是真考验 😂 #力量训练 #打卡分享',
        image_path: 'local:sport/strength.jpg',
        stats: { title: '下肢力量日记录：深蹲 + 箭步蹲 + 臀桥，第二天楼梯见', tags: ['力量训练', '打卡分享'], minutes: 45, kcal: 260 },
        likes: 58, saves: 14, shares: 1, liked: false, saved: false, shared: false,
        time: t2 + ' 19:40',
        comments: [{ author: 'Amy', text: '深蹲记得膝盖跟脚尖同向，别内扣～', time: t2 + ' 20:15' }]
      },
      {
        id: TAG_PREFIX + 'sport-3', author: DEMO_USER, category: 'tip', sport: '瑜伽',
        text: '分享一套跑后 15 分钟拉伸顺序：小腿 → 股四头 → 臀部梨状肌 → 髋屈肌，每个动作 45 秒，坚持两周膝盖轻松很多。 #拉伸恢复 #运动答疑',
        image_path: 'local:sport/yoga-stretch.jpg',
        stats: { title: '跑后 15 分钟拉伸顺序，坚持两周膝盖真的轻松了', tags: ['拉伸恢复', '运动答疑'], minutes: 15, kcal: 60 },
        likes: 41, saves: 39, shares: 6, liked: false, saved: true, shared: false,
        time: t5 + ' 20:30',
        comments: []
      },
      {
        id: TAG_PREFIX + 'sport-4', author: DEMO_USER, category: 'share', sport: '骑行',
        text: '沿江绿道骑行 14 km，傍晚的风刚好，把通勤和有氧合二为一，一周第三次啦。 #打卡分享 #坚持挑战',
        image_path: 'local:sport/cycling.jpg',
        stats: { title: '傍晚沿江骑行 14 km，通勤顺便把有氧完成了', tags: ['打卡分享', '坚持挑战'], minutes: 50, distance: 14.2, kcal: 395 },
        likes: 35, saves: 7, shares: 1, liked: false, saved: false, shared: false,
        time: t10 + ' 18:50',
        comments: []
      }
    ];
  }

  /** 生成集市演示订单（含物流轨迹、分包裹、优惠券与积分结算） */
  function buildMarketData(end) {
    const now = end || localDate();
    const products = (global.BalanceMarketCloud && global.BalanceMarketCloud.LOCAL_PRODUCTS) || [];
    const byId = id => {
      const p = products.find(x => x.id === id) || { id, name: '运动商品', price: 99, originalPrice: 129, image: 'assets/images/market/1.jpg' };
      return { id: p.id, name: p.name, price: p.price, originalPrice: p.originalPrice, qty: 1, image: p.image, category: p.category };
    };
    const L = global.BalanceMarketLogistics;
    const address = '浙江省杭州市西湖区文三路 88 号 3 幢 502 室';
    const makeOrder = (orderNo, status, daysAgo, items, shipExtra) => {
      const created = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
      const subtotal = items.reduce((s, it) => s + it.price * it.qty, 0);
      const o = {
        order_no: orderNo,
        owner_name: DEMO_USER,
        items: items,
        subtotal: subtotal,
        total: Math.max(0, subtotal - (shipExtra.discount || 0) + (shipExtra.fee || 0)),
        discount: shipExtra.discount || 0,
        status: status,
        shipping: Object.assign({
          name: DISPLAY_NAME, phone: '138****9527', address: address,
          delivery: 'express', fee: 0, discount: 0,
          payment: { method: 'wechat', method_name: '微信支付', paid_at: created },
          points: { used: 0, discount: 0, earned: Math.round(subtotal) },
          breakdown: [], addons: [], remote: false,
          coupon: shipExtra.coupon || null
        }, shipExtra),
        remark: '',
        created_at: created,
        local: true
      };
      if (L && L.buildTracking) o.shipping.tracking = L.buildTracking(o, status, Date.now() - daysAgo * DAY_MS);
      return o;
    };
    const orders = [
      makeOrder('SMDEMO202612200001', 'completed', 5,
        [Object.assign(byId(101), { qty: 1 }), Object.assign(byId(106), { qty: 1 })],
        { discount: 30, fee: 0, coupon: { key: 'SPORT30', name: '运动装备券', type: 'cash', discount: 30 } }),
      makeOrder('SMDEMO202612240002', 'shipped', 1,
        [Object.assign(byId(103), { qty: 1 }), Object.assign(byId(102), { qty: 1 })],
        { discount: 0, fee: 0 }),
      makeOrder('SMDEMO' + now.replace(/-/g, '') + '0003', 'paid', 0,
        [Object.assign(byId(108), { qty: 1 })],
        { discount: 0, fee: 0 })
    ];
    const coupons = [
      { key: 'NEW15', instance_id: 'demo-NEW15-1', claimed_at: atTime(shiftDate(now, -8), 10, 0), expires_at: atTime(shiftDate(now, 6), 10, 0), used: false },
      { key: 'FREESHIP', instance_id: 'demo-FREESHIP-1', claimed_at: atTime(shiftDate(now, -4), 12, 0), expires_at: atTime(shiftDate(now, 10), 12, 0), used: false },
      { key: 'NUTRI25', instance_id: 'demo-NUTRI25-1', claimed_at: atTime(shiftDate(now, -2), 9, 0), expires_at: atTime(shiftDate(now, 5), 9, 0), used: false },
      { key: 'SPORT30', instance_id: 'demo-SPORT30-0', claimed_at: atTime(shiftDate(now, -12), 8, 0), expires_at: atTime(shiftDate(now, 2), 8, 0), used: true, used_at: atTime(shiftDate(now, -5), 11, 0) }
    ];
    return {
      orders: orders,
      cart: [
        { product_id: 112, quantity: 1, created_at: atTime(shiftDate(now, -1), 20, 10) },
        { product_id: 109, quantity: 2, created_at: atTime(now, 9, 15) }
      ],
      cartSelected: ['112', '109'],
      points: 860,
      coupons: coupons,
      addresses: [{
        id: 'demo-addr-1', name: DISPLAY_NAME, phone: '13800139527',
        province: '浙江省', city: '杭州市', district: '西湖区',
        detail: '文三路 88 号 3 幢 502 室', address: address, isDefault: true
      }]
    };
  }

  /** 生成完整演示快照（纯函数，不写任何存储） */
  function buildSnapshot(end) {
    const today = end || localDate();
    const E = global.BalanceEngine;
    const profile = {
      gender: 'female', age: 27, height: 165, weight: 67.2,
      goal: 'lose', activity: 'moderate', diet: 'balanced', role: 'office',
      conditions: [], allergies: []
    };
    const plan = E && E.buildPlan ? E.buildPlan(profile) : {
      profile: profile,
      target: { kcal: 1650, p: 105, c: 190, f: 48, water: 2000 },
      tips: ['保持规律作息与温和热量缺口'],
      weekly: []
    };
    const kcalGoal = (plan.target && plan.target.kcal) || 1650;
    let menu = E && E.generateDayMenu ? E.generateDayMenu(profile, kcalGoal) : [];
    menu = menu.map(r => Object.assign({}, r, {
      p: Math.round((r.kcal || 0) * 0.065),
      c: Math.round((r.kcal || 0) * 0.115),
      f: Math.round((r.kcal || 0) * 0.028),
      time: { 早餐: '约 10 分钟', 午餐: '约 15 分钟', 晚餐: '约 20 分钟', 加餐: '约 5 分钟' }[r.meal] || '约 10 分钟',
      level: '简单',
      desc: (r.items || []).slice(0, 4).map(i => i.food + ' ' + i.grams + 'g').join(' · ')
    }));
    const foods = buildFoodLog(DAYS, today);
    const logs = buildSportLogs(DAYS, today);
    return {
      user: DEMO_USER,
      profile: profile,
      plan: plan,
      menu: menu,
      targets: { kcalGoal: kcalGoal, waterGoal: 2000, weightGoal: 62 },
      foodLog: foods,
      logs: logs,
      waterLog: buildWaterLog(DAYS, today),
      weights: buildWeights(DAYS, today),
      bodyMetrics: buildBodyMetrics(DAYS, today),
      challenges: buildChallengeState(DAYS, today),
      customFoods: [
        { id: 'demo-cf-1', name: '自制鸡胸蔬菜卷', cat: 'protein', kcal: 148, p: 22, c: 11, f: 2, unit: '100g', custom: true },
        { id: 'demo-cf-2', name: '低糖燕麦奶', cat: 'dairy', kcal: 45, p: 1, c: 6, f: 1.5, unit: '100g', custom: true }
      ],
      mealTemplates: [
        { id: 'demo-mt-1', name: '燕麦牛奶蓝莓碗', meal: '早餐', kcal: 365, p: 18, c: 52, f: 9 },
        { id: 'demo-mt-2', name: '香煎鸡胸藜麦轻食碗', meal: '午餐', kcal: 520, p: 44, c: 54, f: 13 },
        { id: 'demo-mt-3', name: '无糖希腊酸奶 + 杏仁', meal: '加餐', kcal: 185, p: 14, c: 12, f: 9 }
      ],
      doneRecipes: menu.slice(0, 3).map(r => ({
        key: r.name + '|' + r.meal, name: r.name, meal: r.meal,
        kcal: r.kcal || 0, doneAt: Date.now() - 3600000
      })),
      favorites: menu.slice(0, 2).map(r => Object.assign({}, r, { savedAt: Date.now() - 86400000 })),
      shopping: [
        { id: 'demo-s-1', name: '鸡胸肉', grams: 500, checked: false },
        { id: 'demo-s-2', name: '西兰花', grams: 300, checked: false },
        { id: 'demo-s-3', name: '藜麦', grams: 200, checked: true },
        { id: 'demo-s-4', name: '无糖希腊酸奶', grams: 400, checked: false },
        { id: 'demo-s-5', name: '蓝莓', grams: 150, checked: true }
      ],
      following: ['小林', 'Nina', '阿哲', '阿柚'],
      bookmarks: ['p1', 's2', TAG_PREFIX + 'food-2'],
      badges: { export_1: Date.now() - 3 * DAY_MS },
      foodPosts: buildFoodPosts(today),
      sportPosts: buildSportPosts(today),
      market: buildMarketData(today)
    };
  }

  // ---------- 存储装配（副作用集中区） ----------
  function ls() { return global.localStorage; }
  function jread(key, fallback) {
    try {
      const raw = ls() && ls().getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function jwrite(key, val) {
    try { if (ls()) { ls().setItem(key, JSON.stringify(val)); return true; } }
    catch (e) {}
    return false;
  }
  function userKey(base) {
    const S = global.BalanceStore;
    if (S && typeof S._userKey === 'function') return S._userKey(base);
    return base + '::' + (S && S.currentUser ? S.currentUser() : DEMO_USER);
  }

  /** 装配个人数据到当前演示账号命名空间；force=true 时先清空当前账号个人数据 */
  function installPersonal(snap, force) {
    const S = global.BalanceStore;
    if (!S) return { ok: false, msg: '存储模块未就绪' };
    if (force && typeof S.resetAll === 'function') S.resetAll();
    const put = (key, val) => jwrite(userKey(key), val);
    put(SK.PLAN, snap.plan);
    put(SK.MENU, snap.menu);
    put(SK.MENU_VERSION, 2);
    put(SK.KCAL_GOAL, snap.targets.kcalGoal);
    put(SK.WATER_GOAL, snap.targets.waterGoal);
    put(SK.WEIGHT_GOAL, snap.targets.weightGoal);
    put(SK.FOODLOG, snap.foodLog);
    put(SK.LOG, snap.logs);
    put(SK.WATER, snap.waterLog);
    put(SK.WEIGHT, snap.weights);
    put(SK.BODY_METRICS, snap.bodyMetrics);
    put(SK.CHALLENGES, snap.challenges);
    put(SK.CUSTOM_FOODS, snap.customFoods);
    put(SK.MEAL_TEMPLATES, snap.mealTemplates);
    put(SK.DONE_RECIPES, snap.doneRecipes);
    put(SK.FAVORITES, snap.favorites);
    put(SK.SHOPPING, snap.shopping);
    put(SK.FORUM_FOLLOWING, snap.following);
    put(SK.FORUM_SAVED, snap.bookmarks);
    put(SK.FORUM_COMMENT_LIKES, [TAG_PREFIX + 'food-1|0', TAG_PREFIX + 'sport-1|0']);
    put(SK.BADGES, snap.badges);
    return { ok: true };
  }

  /** 幂等插入演示用户帖子：只移除自己的旧演示帖，不动其他用户内容 */
  function installPosts(snap) {
    const S = global.BalanceStore;
    if (!S) return;
    const own = p => String(p && p.id || '').indexOf(TAG_PREFIX) === 0;
    const foods = (S.getPosts() || []).filter(p => !own(p));
    const sports = (S.getSportPosts() || []).filter(p => !own(p));
    // 演示帖放在最前，方便打开社区立刻看到「我的」笔记
    foods.unshift.apply(foods, snap.foodPosts);
    sports.unshift.apply(sports, snap.sportPosts);
    jwrite('balance_posts', foods);
    jwrite('balance_sport_posts', sports);
  }

  function installMarket(snap) {
    jwrite(MK.orders, snap.market.orders);
    jwrite(MK.cart, snap.market.cart);
    jwrite(MK.cartSelected, snap.market.cartSelected);
    jwrite(MK.points, { [DEMO_USER]: snap.market.points });
    jwrite(MK.coupons, { [DEMO_USER]: snap.market.coupons });
    jwrite(MK.addresses, snap.market.addresses);
  }

  function install(options) {
    const opts = options || {};
    const S = global.BalanceStore;
    if (!S) return { ok: false, msg: '存储模块未就绪' };
    if (S.currentUser() !== DEMO_USER) return { ok: false, msg: '请先登录演示账户' };
    // 云账号优先级高于本地账号，避免把演示数据写进云账号命名空间
    if (S.dataUserId && S.dataUserId() !== DEMO_USER) return { ok: false, msg: '请先退出云账号再进入演示账户' };
    const snap = buildSnapshot(opts.endDate || localDate());
    const r = installPersonal(snap, !!opts.force);
    if (!r.ok) return r;
    installPosts(snap);
    installMarket(snap);
    jwrite(userKey('balance_demo_installed'), { at: Date.now(), days: DAYS, posts: snap.foodPosts.length + snap.sportPosts.length });
    return { ok: true, snapshot: snap };
  }

  function isInstalled() {
    const S = global.BalanceStore;
    if (!S || S.currentUser() !== DEMO_USER) return false;
    if (S.dataUserId && S.dataUserId() !== DEMO_USER) return false;
    return !!jread(userKey('balance_demo_installed'), null);
  }

  /** 装配完成后刷新所有可见页面，不需要手动刷新浏览器 */
  function refreshAll() {
    const A = global.BalanceApp;
    if (A) {
      if (A.renderDashboard) A.renderDashboard();
      if (A.renderRecipes) A.renderRecipes((global.BalanceStore && global.BalanceStore.getMenu()) || []);
      if (A.renderWellness) A.renderWellness();
      if (A.renderFitness) A.renderFitness();
      if (A.renderSettings) A.renderSettings();
      if (A.refreshAuthUI) A.refreshAuthUI();
      if (A.loadCloudFeed) {
        try { const p = A.loadCloudFeed(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
      }
    }
    const F = global.BalanceCommunityForumUI;
    if (F) {
      if (F.renderBoard) { F.renderBoard('food'); F.renderBoard('sport'); }
      if (F.syncLogs && global.BalanceStore) F.syncLogs(global.BalanceStore.getLog());
    }
    ['BalanceInsightsUI', 'BalanceAchievements', 'BalanceChallengeUI',
      'BalanceMealPrep', 'BalanceFoodAtlas', 'BalanceWorkoutLab'].forEach(k => {
      const m = global[k];
      if (m && typeof m.render === 'function') {
        try { m.render(); } catch (e) { /* 页面容器尚未挂载时忽略 */ }
      }
    });
    const M = global.BalanceMarketUI;
    if (M && M.reload) {
      try { const p = M.reload(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 集市未在当前页时忽略 */ }
    }
  }

  /** 一键进入演示账户：退出云账号 + 登录 + 首次自动装配 + 全站刷新 */
  async function enterDemo(options) {
    const opts = options || {};
    const S = global.BalanceStore;
    const A = global.BalanceApp;
    if (!S) return { ok: false, msg: '存储模块未就绪' };
    const C = global.BalanceCommunityCloud;
    if (C && C.isLoggedIn && C.isLoggedIn() && C.signOut) {
      try { await C.signOut(); } catch (e) { /* 忽略云退出异常，继续本地演示 */ }
    }
    const res = S.login(DEMO_USER, DEMO_PASS);
    if (!res.ok) return res;
    const needInstall = opts.force || !isInstalled();
    if (needInstall) {
      const ir = install({ force: !!opts.force });
      if (!ir.ok) return ir;
    }
    if (A && A.closeAuth) A.closeAuth();
    refreshAll();
    if (A && A.showToast) A.showToast(opts.force ? '演示数据已重置，近 14 天记录已重新生成' : '已进入演示账户，近 14 天数据已就绪', 'success');
    return { ok: true, installed: needInstall };
  }

  /** 设置页演示卡片渲染与事件绑定 */
  function renderDemoCard() {
    const box = document.getElementById('demoDataStatus');
    if (!box) return;
    const S = global.BalanceStore;
    const isDemo = S && S.currentUser() === DEMO_USER;
    const ready = isDemo && isInstalled();
    box.textContent = !isDemo
      ? '当前不是演示账户。点击下方按钮可直接进入「' + DEMO_USER + '」并载入近 14 天完整数据。'
      : ready
        ? '当前为演示账户：已预置近 14 天饮食 / 运动 / 饮水 / 体重、7 篇自发帖、3 笔集市订单与 3 个进行中挑战。'
        : '当前为演示账户，尚未载入演示数据。点击即可一键生成。';
    const btn = document.getElementById('demoDataBtn');
    if (btn) btn.textContent = !isDemo ? '进入演示账户 →' : (ready ? '重置近 14 天演示数据' : '一键载入演示数据');
  }

  function bind() {
    const fill = document.getElementById('demoFillBtn');
    if (fill) {
      fill.textContent = '一键进入演示账户（含近 14 天数据）→';
      fill.addEventListener('click', () => enterDemo());
    }
    const btn = document.getElementById('demoDataBtn');
    if (btn) btn.addEventListener('click', () => {
      const S = global.BalanceStore;
      const force = !!(S && S.currentUser() === DEMO_USER && isInstalled());
      enterDemo({ force: force });
      renderDemoCard();
    });
    renderDemoCard();
  }

  global.BalanceDemoAccount = {
    DEMO_USER, DEMO_PASS, DISPLAY_NAME, DAYS, TAG_PREFIX, SK, MK,
    localDate, shiftDate, dateRange, rng,
    buildFoodLog, buildSportLogs, buildWaterLog, buildWeights, buildBodyMetrics,
    buildChallengeState, buildFoodPosts, buildSportPosts, buildMarketData, buildSnapshot,
    install, isInstalled, enterDemo, refreshAll, renderDemoCard, bind
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})(window);
