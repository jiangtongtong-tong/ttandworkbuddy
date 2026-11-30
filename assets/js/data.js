/**
 * balance · 知识库
 * 本地营养/菜谱/运动数据。所有热量为每 100g 可食部的近似值（kcal / 蛋白质g / 碳水g / 脂肪g）。
 * 数据来源为常见食物成分表的近似整理，仅用于估算，不构成医疗建议。
 */
(function (global) {
  'use strict';

  // ---------- 食物营养库 ----------
  // cat: protein 蛋白 / carb 主食 / veg 蔬果 / fat 脂肪坚果 / dairy 奶制品
  const FOODS = [
    // 蛋白
    { id: 'chicken_breast', name: '鸡胸肉', cat: 'protein', kcal: 165, p: 31, c: 0, f: 3.6, unit: '100g' },
    { id: 'egg', name: '鸡蛋', cat: 'protein', kcal: 143, p: 12.6, c: 0.7, f: 9.5, unit: '个(50g)' },
    { id: 'salmon', name: '三文鱼', cat: 'protein', kcal: 208, p: 20, c: 0, f: 13, unit: '100g' },
    { id: 'shrimp', name: '虾仁', cat: 'protein', kcal: 99, p: 24, c: 0.2, f: 0.3, unit: '100g' },
    { id: 'beef_lean', name: '瘦牛肉', cat: 'protein', kcal: 250, p: 26, c: 0, f: 15, unit: '100g' },
    { id: 'tofu', name: '北豆腐', cat: 'protein', kcal: 116, p: 12.2, c: 3, f: 6.5, unit: '100g' },
    { id: 'tuna', name: '金枪鱼(水浸)', cat: 'protein', kcal: 116, p: 26, c: 0, f: 0.8, unit: '100g' },
    { id: 'pork_lean', name: '瘦猪里脊', cat: 'protein', kcal: 143, p: 20.2, c: 0, f: 6.2, unit: '100g' },

    // 主食
    { id: 'rice', name: '米饭(熟)', cat: 'carb', kcal: 116, p: 2.6, c: 25.9, f: 0.3, unit: '100g' },
    { id: 'brown_rice', name: '糙米饭(熟)', cat: 'carb', kcal: 123, p: 2.7, c: 25.6, f: 1, unit: '100g' },
    { id: 'oats', name: '燕麦片', cat: 'carb', kcal: 389, p: 16.9, c: 66.3, f: 6.9, unit: '100g' },
    { id: 'whole_bread', name: '全麦面包', cat: 'carb', kcal: 247, p: 13, c: 41, f: 3.4, unit: '100g' },
    { id: 'sweet_potato', name: '红薯', cat: 'carb', kcal: 86, p: 1.6, c: 20.1, f: 0.1, unit: '100g' },
    { id: 'quinoa', name: '藜麦(熟)', cat: 'carb', kcal: 120, p: 4.4, c: 21.3, f: 1.9, unit: '100g' },
    { id: 'noodles', name: '面条(熟)', cat: 'carb', kcal: 138, p: 4.5, c: 25, f: 2.1, unit: '100g' },
    { id: 'corn', name: '玉米', cat: 'carb', kcal: 112, p: 4, c: 22.8, f: 1.2, unit: '100g' },

    // 蔬果
    { id: 'broccoli', name: '西兰花', cat: 'veg', kcal: 34, p: 2.8, c: 6.6, f: 0.4, unit: '100g' },
    { id: 'spinach', name: '菠菜', cat: 'veg', kcal: 23, p: 2.9, c: 3.6, f: 0.4, unit: '100g' },
    { id: 'tomato', name: '番茄', cat: 'veg', kcal: 18, p: 0.9, c: 3.9, f: 0.2, unit: '100g' },
    { id: 'cucumber', name: '黄瓜', cat: 'veg', kcal: 15, p: 0.7, c: 3.6, f: 0.1, unit: '100g' },
    { id: 'avocado', name: '牛油果', cat: 'veg', kcal: 160, p: 2, c: 8.5, f: 14.7, unit: '100g' },
    { id: 'apple', name: '苹果', cat: 'veg', kcal: 52, p: 0.3, c: 13.8, f: 0.2, unit: '100g' },
    { id: 'banana', name: '香蕉', cat: 'veg', kcal: 89, p: 1.1, c: 22.8, f: 0.3, unit: '100g' },
    { id: 'blueberry', name: '蓝莓', cat: 'veg', kcal: 57, p: 0.7, c: 14.5, f: 0.3, unit: '100g' },
    { id: 'carrot', name: '胡萝卜', cat: 'veg', kcal: 41, p: 0.9, c: 9.6, f: 0.2, unit: '100g' },
    { id: 'mushroom', name: '香菇', cat: 'veg', kcal: 34, p: 2.2, c: 6.8, f: 0.5, unit: '100g' },

    // 脂肪坚果
    { id: 'olive_oil', name: '橄榄油', cat: 'fat', kcal: 884, p: 0, c: 0, f: 100, unit: '10g' },
    { id: 'almond', name: '杏仁', cat: 'fat', kcal: 579, p: 21, c: 21.6, f: 49.9, unit: '100g' },
    { id: 'peanut_butter', name: '花生酱', cat: 'fat', kcal: 588, p: 25, c: 20, f: 50, unit: '100g' },
    { id: 'chia', name: '奇亚籽', cat: 'fat', kcal: 486, p: 16.5, c: 42.1, f: 30.7, unit: '100g' },
    { id: 'walnut', name: '核桃', cat: 'fat', kcal: 654, p: 15.2, c: 13.7, f: 65.2, unit: '100g' },

    // 奶制品
    { id: 'greek_yogurt', name: '希腊酸奶(无糖)', cat: 'dairy', kcal: 59, p: 10, c: 3.6, f: 0.4, unit: '100g' },
    { id: 'milk', name: '牛奶(低脂)', cat: 'dairy', kcal: 45, p: 3.4, c: 5, f: 1, unit: '100ml' },
    { id: 'cheese', name: '奶酪', cat: 'dairy', kcal: 402, p: 25, c: 1.3, f: 33, unit: '100g' }
  ];

  // ---------- 菜谱模板 ----------
  // 每份模板给出一份"食材组合"，引擎会按目标热量缩放份量。
  const RECIPE_TEMPLATES = [
    {
      id: 'r1', name: '香煎鸡胸藜麦碗', tags: ['增肌', '高蛋白', '低脂'], meal: '午餐',
      items: [
        { food: 'chicken_breast', g: 150 }, { food: 'quinoa', g: 100 },
        { food: 'broccoli', g: 100 }, { food: 'olive_oil', g: 8 }
      ],
      steps: ['鸡胸肉用盐、黑胡椒、少许橄榄油腌制 15 分钟', '平底锅小火煎至两面金黄熟透', '藜麦煮熟，西兰花焯水', '所有食材装碗，淋少许柠檬汁即可']
    },
    {
      id: 'r2', name: '牛油果鸡蛋全麦吐司', tags: ['早餐', '优质脂肪', '轻食'], meal: '早餐',
      items: [
        { food: 'whole_bread', g: 60 }, { food: 'egg', g: 100 },
        { food: 'avocado', g: 60 }, { food: 'spinach', g: 30 }
      ],
      steps: ['全麦面包烤至微脆', '鸡蛋水煮 7 分钟或煎至喜欢的熟度', '牛油果压成泥涂抹在吐司上', '铺上鸡蛋与菠菜，撒黑胡椒']
    },
    {
      id: 'r3', name: '三文鱼糙米能量碗', tags: ['增肌', 'Omega-3', '均衡'], meal: '晚餐',
      items: [
        { food: 'salmon', g: 120 }, { food: 'brown_rice', g: 120 },
        { food: 'spinach', g: 80 }, { food: 'avocado', g: 40 }
      ],
      steps: ['三文鱼撒盐和黑胡椒', '烤箱 200℃ 烤 12-15 分钟', '糙米饭煮熟，菠菜焯水', '组合装碗，点缀牛油果']
    },
    {
      id: 'r4', name: '虾仁西兰花糙米饭', tags: ['减脂', '低卡', '高蛋白'], meal: '午餐',
      items: [
        { food: 'shrimp', g: 150 }, { food: 'brown_rice', g: 100 },
        { food: 'broccoli', g: 150 }, { food: 'carrot', g: 50 }
      ],
      steps: ['虾仁去虾线焯水至变色', '西兰花、胡萝卜焯水', '糙米饭打底', '少油快炒后铺在饭上']
    },
    {
      id: 'r5', name: '希腊酸奶莓果燕麦杯', tags: ['早餐', '高纤', '快手'], meal: '早餐',
      items: [
        { food: 'greek_yogurt', g: 150 }, { food: 'oats', g: 40 },
        { food: 'blueberry', g: 60 }, { food: 'chia', g: 8 }
      ],
      steps: ['希腊酸奶倒入杯中', '加入燕麦与奇亚籽', '铺上蓝莓', '静置 5 分钟后食用']
    },
    {
      id: 'r6', name: '番茄牛肉藜麦意面', tags: ['增肌', '复合碳水', '家常'], meal: '晚餐',
      items: [
        { food: 'beef_lean', g: 120 }, { food: 'quinoa', g: 100 },
        { food: 'tomato', g: 120 }, { food: 'mushroom', g: 60 }, { food: 'olive_oil', g: 8 }
      ],
      steps: ['牛肉切片用生抽腌制', '番茄炒出汁，加香菇', '藜麦煮熟拌入', '牛肉快炒后浇在藜麦上']
    },
    {
      id: 'r7', name: '金枪鱼牛油果沙拉', tags: ['减脂', '低卡', '快手'], meal: '午餐',
      items: [
        { food: 'tuna', g: 120 }, { food: 'avocado', g: 50 },
        { food: 'tomato', g: 80 }, { food: 'cucumber', g: 80 }, { food: 'spinach', g: 60 }
      ],
      steps: ['金枪鱼沥干水分', '蔬菜洗净切块', '牛油果切丁', '所有食材拌匀，加黑胡椒和柠檬汁']
    },
    {
      id: 'r8', name: '红薯鸡胸能量餐', tags: ['减脂', '饱腹', '高纤'], meal: '晚餐',
      items: [
        { food: 'chicken_breast', g: 140 }, { food: 'sweet_potato', g: 180 },
        { food: 'broccoli', g: 120 }, { food: 'almond', g: 10 }
      ],
      steps: ['红薯蒸熟', '鸡胸煎熟或烤熟', '西兰花焯水', '搭配几颗杏仁补充优质脂肪']
    },
    {
      id: 'r9', name: '豆腐虾仁蔬菜煲', tags: ['素食友好', '低脂', '清淡'], meal: '晚餐',
      items: [
        { food: 'tofu', g: 150 }, { food: 'shrimp', g: 80 },
        { food: 'mushroom', g: 80 }, { food: 'spinach', g: 80 }
      ],
      steps: ['豆腐切块煎至微黄', '虾仁与香菇翻炒', '加入豆腐和少量水炖煮', '起锅前放入菠菜']
    },
    {
      id: 'r10', name: '香蕉花生酱燕麦粥', tags: ['增重', '高热量', '早餐'], meal: '早餐',
      items: [
        { food: 'oats', g: 60 }, { food: 'milk', g: 200 },
        { food: 'banana', g: 100 }, { food: 'peanut_butter', g: 15 }
      ],
      steps: ['燕麦加牛奶煮至浓稠', '香蕉切片铺上', '淋入花生酱', '可撒少许肉桂粉']
    },
    {
      id: 'r11', name: '瘦猪里脊彩椒饭', tags: ['均衡', '家常', '高蛋白'], meal: '午餐',
      items: [
        { food: 'pork_lean', g: 130 }, { food: 'rice', g: 130 },
        { food: 'tomato', g: 60 }, { food: 'carrot', g: 60 }, { food: 'olive_oil', g: 8 }
      ],
      steps: ['里脊切丝腌制', '蔬菜切丝备用', '热锅少油炒肉丝', '加入蔬菜翻炒后配米饭']
    },
    {
      id: 'r12', name: '核桃蓝莓酸奶碗', tags: ['加餐', '优质脂肪', '抗氧化'], meal: '加餐',
      items: [
        { food: 'greek_yogurt', g: 150 }, { food: 'walnut', g: 15 },
        { food: 'blueberry', g: 60 }, { food: 'oats', g: 20 }
      ],
      steps: ['酸奶打底', '撒上核桃碎与燕麦', '点缀蓝莓', '即可食用']
    }
  ];

  // ---------- 运动库 ----------
  // met: 代谢当量，用于估算消耗；level: 强度；types: 有氧/力量/柔韧/高强度
  const EXERCISES = [
    { id: 'e1', name: '快走', type: '有氧', level: '低', met: 4.3, desc: '配速较快、微微出汗的行走', equip: '无需器械' },
    { id: 'e2', name: '慢跑', type: '有氧', level: '中', met: 7.0, desc: '稳定的有氧耐力训练', equip: '跑鞋' },
    { id: 'e3', name: '骑行', type: '有氧', level: '中', met: 7.5, desc: '户外或动感单车', equip: '自行车' },
    { id: 'e4', name: '游泳', type: '有氧', level: '中', met: 8.0, desc: '全身低冲击有氧', equip: '泳池' },
    { id: 'e5', name: '跳绳', type: '有氧', level: '高', met: 11.8, desc: '高效燃脂，注意膝盖', equip: '跳绳' },
    { id: 'e6', name: 'HIIT 高强度间歇', type: '高强度', level: '高', met: 10.0, desc: '短时间高强度交替训练', equip: '无需器械' },
    { id: 'e7', name: '自重深蹲', type: '力量', level: '中', met: 5.0, desc: '下肢与核心力量', equip: '无需器械' },
    { id: 'e8', name: '俯卧撑', type: '力量', level: '中', met: 5.0, desc: '胸肩手臂力量', equip: '无需器械' },
    { id: 'e9', name: '哑铃训练', type: '力量', level: '中', met: 6.0, desc: '全身肌群力量训练', equip: '哑铃' },
    { id: 'e10', name: '臀桥/平板支撑', type: '力量', level: '中', met: 3.8, desc: '核心与臀部激活', equip: '瑜伽垫' },
    { id: 'e11', name: '瑜伽', type: '柔韧', level: '低', met: 3.0, desc: '提升柔韧与身心放松', equip: '瑜伽垫' },
    { id: 'e12', name: '拉伸放松', type: '柔韧', level: '低', met: 2.3, desc: '训练后恢复', equip: '无需器械' }
  ];

  // ---------- 社区示例动态 ----------
  const SEED_POSTS = [
    { id: 'p1', author: '小林', avatar: '林', goal: '减脂', text: '周末的轻食碗：香煎鸡胸 + 藜麦 + 西兰花，颜色好看又顶饱！', emoji: '🥗', likes: 128, time: '2 小时前', kcal: 420 },
    { id: 'p2', author: 'Amy', avatar: 'A', goal: '增肌', text: '增肌期也要好好吃，三文鱼能量碗是我的最爱，Omega-3 拉满 🐟', emoji: '🍣', likes: 96, time: '5 小时前', kcal: 610 },
    { id: 'p3', author: '大熊', avatar: '熊', goal: '减脂', text: '坚持第 30 天！今天的早餐：希腊酸奶莓果燕麦杯，简单又好吃。', emoji: '🫐', likes: 215, time: '昨天', kcal: 320 },
    { id: 'p4', author: 'Nina', avatar: 'N', goal: '塑形', text: '牛油果全麦吐司，优质脂肪真的会让皮肤变好～', emoji: '🥑', likes: 74, time: '昨天', kcal: 380 }
  ];

  // ---------- 运动社区 ----------
  const SPORT_CATEGORIES = {
    help: { label: '求助', icon: '🙋', desc: '遇到运动问题？问问大家' },
    tip: { label: '心得', icon: '💡', desc: '分享你的运动小技巧' },
    share: { label: '打卡分享', icon: '🏃', desc: '晒出今天的运动记录' }
  };

  const SEED_SPORT_POSTS = [
    {
      id: 's1', author: '阿哲', avatar: '哲', category: 'help', sport: '跑步',
      text: '刚开始慢跑两周，跑 3 公里左右膝盖外侧就会有点酸，是鞋子问题还是姿势问题？有没有类似经历的伙伴？',
      stats: null, likes: 24, time: '1 小时前', liked: false,
      comments: [{ author: 'Nina', text: '我以前也是，后来把步频提高、步幅缩小就缓解很多，可以试试 180 步/分左右。', time: '40 分钟前' }]
    },
    {
      id: 's2', author: '小雨', avatar: '雨', category: 'tip', sport: '骑行',
      text: '通勤骑行的小心得：把导航提前设好再出发，路上不要临时操作手机；坡度大的路段保持踏频比猛踩更省力。',
      stats: { minutes: 45, distance: 12.6, kcal: 320 }, likes: 58, time: '3 小时前', liked: false, comments: []
    },
    {
      id: 's3', author: '大熊', avatar: '熊', category: 'share', sport: '慢走',
      text: '午休绕园区快走一圈，出点汗下午精神好多了，坚持第 12 天！',
      stats: { minutes: 32, distance: 3.1, kcal: 146 }, likes: 91, time: '昨天', liked: false, comments: []
    },
    {
      id: 's4', author: 'Amy', avatar: 'A', category: 'help', sport: '力量训练',
      text: '想问下力量训练和有氧放同一天练，先做哪个更合理？目标是以减脂为主。',
      stats: null, likes: 17, time: '昨天', liked: false,
      comments: [{ author: '阿哲', text: '一般建议先力量后有氧，体力更充沛、动作质量也更好。', time: '昨天' }]
    }
  ];

  // ---------- 健康状况规则 ----------
  // 每种状况列出：应规避的食物 id、说明、以及给用户的饮食提醒。
  // 注意：这是通用营养提醒，不能替代医生/营养师的个体化指导。
  const HEALTH_RULES = {
    diabetes: {
      label: '高血糖 / 糖尿病',
      avoid: ['rice', 'noodles', 'banana', 'corn', 'sweet_potato', 'whole_bread'],
      prefer: ['brown_rice', 'quinoa', 'oats', 'broccoli', 'spinach', 'tofu'],
      tip: '优先低升糖（低 GI）主食如糙米、藜麦、燕麦；避免白米饭、白面条与高糖水果，水果放在两餐之间少量食用。'
    },
    hypertension: {
      label: '高血压',
      avoid: ['cheese', 'peanut_butter', 'beef_lean'],
      prefer: ['spinach', 'banana', 'oats', 'salmon', 'avocado'],
      tip: '控制钠盐摄入，少吃腌制与加工肉类；增加富钾蔬果（香蕉、菠菜）与全谷物，有助于血压管理。'
    },
    hyperlipidemia: {
      label: '高血脂',
      avoid: ['cheese', 'beef_lean', 'pork_lean', 'egg'],
      prefer: ['salmon', 'oats', 'chia', 'tofu', 'broccoli'],
      tip: '减少饱和脂肪与胆固醇来源（肥肉、奶酪、过量蛋黄）；多选深海鱼、燕麦、豆制品等有助调节血脂的食物。'
    },
    gout: {
      label: '痛风 / 高尿酸',
      avoid: ['shrimp', 'salmon', 'tuna', 'beef_lean', 'pork_lean', 'mushroom'],
      prefer: ['egg', 'tofu', 'greek_yogurt', 'spinach', 'cucumber'],
      tip: '限制高嘌呤食物（部分海鲜、浓肉汤、动物内脏），多喝水促进尿酸排出；蛋类与低脂奶是优质低嘌呤蛋白。'
    },
    celiac: {
      label: '乳糜泻 / 麸质不耐',
      avoid: ['whole_bread', 'noodles', 'oats'],
      prefer: ['rice', 'brown_rice', 'quinoa', 'corn', 'sweet_potato'],
      tip: '严格避免含麸质谷物（小麦、大麦、黑麦）；主食可选大米、藜麦、玉米、红薯等天然无麸质食物。'
    }
  };

  // ---------- 过敏原规则 ----------
  const ALLERGEN_RULES = {
    peanut: { label: '花生 / 坚果', avoid: ['peanut_butter', 'almond', 'walnut'] },
    seafood: { label: '海鲜 / 鱼类', avoid: ['shrimp', 'salmon', 'tuna'] },
    dairy: { label: '乳制品', avoid: ['milk', 'greek_yogurt', 'cheese'] },
    egg: { label: '鸡蛋', avoid: ['egg'] },
    soy: { label: '大豆', avoid: ['tofu'] },
    gluten: { label: '麸质', avoid: ['whole_bread', 'noodles', 'oats'] }
  };

  // ---------- 身份 / 做饭条件 ----------
  const ROLES = {
    office: { label: '上班族', canCook: true, desc: '时间相对规律、有条件自己做饭，菜谱可以做得更丰盛。' },
    student: { label: '学生党', canCook: false, desc: '以食堂/外卖为主，优先快手、易获取的搭配。' },
    home: { label: '居家 / 自由职业', canCook: true, desc: '时间灵活、方便开火，菜谱可以更讲究。' }
  };

  global.BalanceData = {
    FOODS, RECIPE_TEMPLATES, EXERCISES, SEED_POSTS,
    SPORT_CATEGORIES, SEED_SPORT_POSTS,
    HEALTH_RULES, ALLERGEN_RULES, ROLES
  };
})(window);
