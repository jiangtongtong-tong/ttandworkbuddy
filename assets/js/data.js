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
    { id: 'tofu', name: '北豆腐', cat: 'protein', kcal: 116, p: 12.2, c: 3, f: 6.5, unit: '100g', plant: true },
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
    { id: 'cheese', name: '奶酪', cat: 'dairy', kcal: 402, p: 25, c: 1.3, f: 33, unit: '100g' },

    // —— 扩展蛋白（含植物蛋白，plant 标记供素食偏好放行）——
    { id: 'chicken_thigh', name: '鸡腿肉(去皮)', cat: 'protein', kcal: 146, p: 18, c: 0, f: 8, unit: '100g' },
    { id: 'duck_breast', name: '鸭胸肉', cat: 'protein', kcal: 133, p: 19, c: 0, f: 6, unit: '100g' },
    { id: 'lamb_lean', name: '瘦羊肉', cat: 'protein', kcal: 176, p: 21, c: 0, f: 9.5, unit: '100g' },
    { id: 'cod', name: '鳕鱼', cat: 'protein', kcal: 82, p: 18, c: 0, f: 0.7, unit: '100g' },
    { id: 'tilapia', name: '罗非鱼', cat: 'protein', kcal: 96, p: 20, c: 0, f: 1.7, unit: '100g' },
    { id: 'sardine', name: '沙丁鱼', cat: 'protein', kcal: 208, p: 24.6, c: 0, f: 11.5, unit: '100g' },
    { id: 'egg_white', name: '蛋清', cat: 'protein', kcal: 52, p: 10.9, c: 0.7, f: 0.2, unit: '100g' },
    { id: 'edamame', name: '毛豆(熟)', cat: 'protein', kcal: 122, p: 11.9, c: 8.9, f: 5.2, unit: '100g', plant: true },
    { id: 'tofu_dry', name: '豆干', cat: 'protein', kcal: 140, p: 16.2, c: 4.8, f: 6.5, unit: '100g', plant: true },
    { id: 'tofu_skin', name: '豆腐皮', cat: 'protein', kcal: 204, p: 22, c: 6, f: 11, unit: '100g', plant: true },
    { id: 'chickpea', name: '鹰嘴豆(熟)', cat: 'protein', kcal: 164, p: 8.9, c: 27.4, f: 2.6, unit: '100g', plant: true },
    { id: 'tempeh', name: '天贝', cat: 'protein', kcal: 192, p: 19, c: 9.4, f: 10.8, unit: '100g', plant: true },

    // —— 扩展主食（中式常见）——
    { id: 'millet_porridge', name: '小米粥', cat: 'carb', kcal: 46, p: 1.4, c: 8.4, f: 0.7, unit: '100g' },
    { id: 'mantou', name: '馒头', cat: 'carb', kcal: 223, p: 7, c: 47, f: 1.1, unit: '100g' },
    { id: 'buckwheat_noodles', name: '荞麦面(熟)', cat: 'carb', kcal: 99, p: 5.1, c: 21.3, f: 0.3, unit: '100g' },
    { id: 'pasta', name: '意面(熟)', cat: 'carb', kcal: 158, p: 5.8, c: 30.9, f: 0.9, unit: '100g' },
    { id: 'potato', name: '土豆(蒸)', cat: 'carb', kcal: 87, p: 2, c: 20, f: 0.1, unit: '100g' },
    { id: 'purple_sweet_potato', name: '紫薯', cat: 'carb', kcal: 82, p: 1.6, c: 19, f: 0.1, unit: '100g' },
    { id: 'yam', name: '山药', cat: 'carb', kcal: 57, p: 1.9, c: 12.4, f: 0.2, unit: '100g' },
    { id: 'taro', name: '芋头', cat: 'carb', kcal: 81, p: 2.2, c: 18.1, f: 0.2, unit: '100g' },
    { id: 'dumpling', name: '猪肉白菜饺子', cat: 'carb', kcal: 210, p: 9.5, c: 28, f: 6.8, unit: '100g' },
    { id: 'rice_cake', name: '年糕', cat: 'carb', kcal: 154, p: 3.3, c: 34, f: 0.6, unit: '100g' },

    // —— 扩展蔬果 ——
    { id: 'lettuce', name: '生菜', cat: 'veg', kcal: 15, p: 1.4, c: 2.9, f: 0.2, unit: '100g' },
    { id: 'cabbage', name: '娃娃菜', cat: 'veg', kcal: 13, p: 1.5, c: 2.4, f: 0.2, unit: '100g' },
    { id: 'bell_pepper', name: '彩椒', cat: 'veg', kcal: 31, p: 1, c: 6, f: 0.3, unit: '100g' },
    { id: 'eggplant', name: '茄子', cat: 'veg', kcal: 25, p: 1, c: 5.9, f: 0.2, unit: '100g' },
    { id: 'pumpkin', name: '南瓜', cat: 'veg', kcal: 26, p: 1, c: 5.6, f: 0.1, unit: '100g' },
    { id: 'winter_melon', name: '冬瓜', cat: 'veg', kcal: 12, p: 0.4, c: 2.6, f: 0.1, unit: '100g' },
    { id: 'asparagus', name: '芦笋', cat: 'veg', kcal: 22, p: 2.2, c: 3.9, f: 0.2, unit: '100g' },
    { id: 'green_beans', name: '四季豆', cat: 'veg', kcal: 31, p: 1.8, c: 7, f: 0.2, unit: '100g' },
    { id: 'onion', name: '洋葱', cat: 'veg', kcal: 40, p: 1.1, c: 9.3, f: 0.1, unit: '100g' },
    { id: 'strawberry', name: '草莓', cat: 'veg', kcal: 32, p: 0.7, c: 7.7, f: 0.3, unit: '100g' },
    { id: 'orange', name: '橙子', cat: 'veg', kcal: 47, p: 0.9, c: 11.8, f: 0.1, unit: '100g' },
    { id: 'kiwi', name: '猕猴桃', cat: 'veg', kcal: 61, p: 1.1, c: 14.7, f: 0.5, unit: '100g' },
    { id: 'pear', name: '梨', cat: 'veg', kcal: 57, p: 0.4, c: 15.2, f: 0.1, unit: '100g' },
    { id: 'cherry_tomato', name: '圣女果', cat: 'veg', kcal: 22, p: 0.9, c: 4.8, f: 0.2, unit: '100g' },
    { id: 'watermelon', name: '西瓜', cat: 'veg', kcal: 30, p: 0.6, c: 7.6, f: 0.2, unit: '100g' },

    // —— 扩展脂肪坚果 ——
    { id: 'sesame', name: '芝麻', cat: 'fat', kcal: 573, p: 17.7, c: 23.4, f: 49.7, unit: '100g' },
    { id: 'cashew', name: '腰果', cat: 'fat', kcal: 553, p: 18.2, c: 30.2, f: 43.8, unit: '100g' },
    { id: 'pistachio', name: '开心果', cat: 'fat', kcal: 562, p: 20.3, c: 27.5, f: 45.3, unit: '100g' },
    { id: 'flaxseed', name: '亚麻籽', cat: 'fat', kcal: 534, p: 18.3, c: 28.9, f: 42.2, unit: '100g' },
    { id: 'avocado_oil', name: '牛油果油', cat: 'fat', kcal: 884, p: 0, c: 0, f: 100, unit: '10g' },

    // —— 扩展奶/豆饮 ——
    { id: 'soy_milk', name: '无糖豆浆', cat: 'dairy', kcal: 31, p: 3, c: 1.5, f: 1.6, unit: '100ml', plant: true },
    { id: 'skim_milk', name: '脱脂牛奶', cat: 'dairy', kcal: 35, p: 3.4, c: 5, f: 0.2, unit: '100ml' },
    { id: 'lowfat_yogurt', name: '低脂酸奶(无糖)', cat: 'dairy', kcal: 72, p: 4.5, c: 10, f: 1.5, unit: '100g' },
    { id: 'whey_protein', name: '乳清蛋白粉', cat: 'dairy', kcal: 380, p: 80, c: 6, f: 4, unit: '100g' },
    { id: 'coconut_milk_unsweet', name: '无糖椰奶', cat: 'dairy', kcal: 45, p: 0.5, c: 2, f: 4, unit: '100ml', plant: true }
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
  // met: 代谢当量，用于估算消耗；level: 强度；parts: 针对部位；primary: 主练部位
  const BODY_PARTS = {
    legs: { label: '腿部', icon: '🦵', desc: '股四头、腘绳与小腿，练出紧致下肢线条' },
    glutes: { label: '臀部', icon: '🍑', desc: '激活臀大肌，改善臀部下垂与左右不均' },
    back: { label: '背部', icon: '🔙', desc: '强化背阔与上背，改善圆肩驼背' },
    core: { label: '腹部核心', icon: '🔥', desc: '腹直肌与深层核心，收紧腰腹' },
    arms: { label: '手臂', icon: '💪', desc: '肱二与肱三头，告别松弛蝴蝶袖' },
    chest: { label: '胸部', icon: '🫀', desc: '胸大肌推类动作，提升上肢力量' },
    shoulders: { label: '肩部', icon: '🎯', desc: '三角肌训练，改善溜肩、肩线更利落' },
    full: { label: '全身燃脂', icon: '⚡', desc: '多关节复合动作，单位时间消耗最高' }
  };

  const EXERCISES = [
    { id: 'e1', name: '快走', type: '有氧', level: '低', met: 4.3, desc: '配速较快、微微出汗的行走', equip: '无需器械', parts: ['legs', 'full'], sets: '持续 30–45 分钟', tip: '挺胸收腹，步幅略大于日常走路。' },
    { id: 'e2', name: '慢跑', type: '有氧', level: '中', met: 7.0, desc: '稳定的有氧耐力训练', equip: '跑鞋', parts: ['legs', 'full'], sets: '持续 20–40 分钟', tip: '落地轻盈，膝盖别内扣。' },
    { id: 'e3', name: '骑行', type: '有氧', level: '中', met: 7.5, desc: '户外或动感单车', equip: '自行车', parts: ['legs', 'glutes'], sets: '持续 30–60 分钟', tip: '踏频保持在 80–100 转/分更护膝。' },
    { id: 'e4', name: '游泳', type: '有氧', level: '中', met: 8.0, desc: '全身低冲击有氧', equip: '泳池', parts: ['back', 'shoulders', 'full'], sets: '持续 20–40 分钟', tip: '注意换气节奏，肩部放松。' },
    { id: 'e5', name: '跳绳', type: '有氧', level: '高', met: 11.8, desc: '高效燃脂，注意膝盖', equip: '跳绳', parts: ['legs', 'full'], sets: '1 分钟 × 8 组', tip: '前脚掌轻点地面，膝盖微屈缓冲。' },
    { id: 'e6', name: 'HIIT 高强度间歇', type: '高强度', level: '高', met: 10.0, desc: '短时间高强度交替训练', equip: '无需器械', parts: ['full', 'core'], sets: '30 秒动 / 30 秒歇 × 8 组', tip: '新手从 6 组起步，动作变形就停下。' },
    { id: 'e7', name: '自重深蹲', type: '力量', level: '中', met: 5.0, desc: '下肢与核心力量', equip: '无需器械', parts: ['legs', 'glutes'], primary: 'legs', sets: '3 组 × 12 次', tip: '臀向后坐，膝盖方向与脚尖一致。' },
    { id: 'e8', name: '俯卧撑', type: '力量', level: '中', met: 5.0, desc: '胸肩手臂力量', equip: '无需器械', parts: ['chest', 'arms', 'shoulders'], primary: 'chest', sets: '3 组 × 8–12 次', tip: '身体保持一条直线，手肘约 45°。' },
    { id: 'e9', name: '哑铃训练', type: '力量', level: '中', met: 6.0, desc: '全身肌群力量训练', equip: '哑铃', parts: ['arms', 'back', 'shoulders', 'chest'], sets: '3 组 × 10 次', tip: '先练大肌群再练小肌群。' },
    { id: 'e10', name: '臀桥/平板支撑', type: '力量', level: '中', met: 3.8, desc: '核心与臀部激活', equip: '瑜伽垫', parts: ['glutes', 'core'], sets: '各 3 组 × 30 秒', tip: '臀桥顶到最高时停 1 秒再下落。' },
    { id: 'e11', name: '瑜伽', type: '柔韧', level: '低', met: 3.0, desc: '提升柔韧与身心放松', equip: '瑜伽垫', parts: ['full'], sets: '持续 20–40 分钟', tip: '做到有拉伸感但不疼痛的位置。' },
    { id: 'e12', name: '拉伸放松', type: '柔韧', level: '低', met: 2.3, desc: '训练后恢复', equip: '无需器械', parts: ['full'], sets: '每个部位 30 秒', tip: '训练后做，不要弹震式拉伸。' },
    { id: 'e13', name: '弓步蹲', type: '力量', level: '中', met: 5.5, desc: '单腿力量与臀部塑形', equip: '无需器械', parts: ['legs', 'glutes'], primary: 'legs', sets: '3 组 × 每侧 10 次', tip: '前膝不超过脚尖，后膝轻触地面。' },
    { id: 'e14', name: '靠墙静蹲', type: '力量', level: '低', met: 3.5, desc: '股四头肌耐力，膝盖友好', equip: '无需器械', parts: ['legs'], primary: 'legs', sets: '3 组 × 45 秒', tip: '背部贴墙，大腿与地面尽量平行。' },
    { id: 'e15', name: '站姿提踵', type: '力量', level: '低', met: 3.2, desc: '小腿泵感，改善腿部线条', equip: '无需器械', parts: ['legs'], sets: '3 组 × 20 次', tip: '顶点停 1 秒，慢速下放。' },
    { id: 'e16', name: '单腿臀桥', type: '力量', level: '中', met: 4.2, desc: '集中刺激单侧臀部', equip: '瑜伽垫', parts: ['glutes'], primary: 'glutes', sets: '3 组 × 每侧 12 次', tip: '骨盆不要歪斜，顶峰收紧臀部。' },
    { id: 'e17', name: '俯身哑铃划船', type: '力量', level: '中', met: 6.0, desc: '背阔肌厚度与线条', equip: '哑铃', parts: ['back'], primary: 'back', sets: '3 组 × 每侧 12 次', tip: '肩胛骨向后夹紧再拉肘。' },
    { id: 'e18', name: '弹力带划船', type: '力量', level: '低', met: 4.5, desc: '居家练背的入门动作', equip: '弹力带', parts: ['back'], primary: 'back', sets: '3 组 × 15 次', tip: '保持躯干稳定，别用腰甩。' },
    { id: 'e19', name: '超人式', type: '力量', level: '低', met: 3.5, desc: '激活下背与臀部', equip: '瑜伽垫', parts: ['back', 'glutes'], sets: '3 组 × 12 次', tip: '俯卧抬起手脚，停 2 秒再放下。' },
    { id: 'e20', name: '卷腹', type: '力量', level: '低', met: 3.8, desc: '上腹集中训练', equip: '瑜伽垫', parts: ['core'], primary: 'core', sets: '3 组 × 15 次', tip: '只抬肩胛骨，腰部贴地。' },
    { id: 'e21', name: '平板支撑', type: '力量', level: '中', met: 3.8, desc: '整体核心稳定', equip: '瑜伽垫', parts: ['core'], primary: 'core', sets: '3 组 × 30–60 秒', tip: '屁股不要翘或塌，收紧腹部。' },
    { id: 'e22', name: '俄罗斯转体', type: '力量', level: '中', met: 4.5, desc: '腹斜肌与腰侧线条', equip: '瑜伽垫', parts: ['core'], sets: '3 组 × 每侧 15 次', tip: '慢速转动，不要靠惯性甩。' },
    { id: 'e23', name: '哑铃弯举', type: '力量', level: '低', met: 4.0, desc: '肱二头肌训练', equip: '哑铃', parts: ['arms'], primary: 'arms', sets: '3 组 × 12 次', tip: '大臂贴身不动，只动小臂。' },
    { id: 'e24', name: '俯身臂屈伸', type: '力量', level: '低', met: 4.0, desc: '肱三头肌，改善手臂松弛', equip: '哑铃', parts: ['arms'], sets: '3 组 × 每侧 12 次', tip: '大臂与地面平行，向后伸直。' },
    { id: 'e25', name: '哑铃肩推', type: '力量', level: '中', met: 5.0, desc: '三角肌前束与中束', equip: '哑铃', parts: ['shoulders'], primary: 'shoulders', sets: '3 组 × 10 次', tip: '核心收紧，别用腰顶重量。' },
    { id: 'e26', name: '哑铃侧平举', type: '力量', level: '低', met: 3.5, desc: '肩部宽度与肩线', equip: '哑铃', parts: ['shoulders'], sets: '3 组 × 15 次', tip: '手肘微屈，抬到肩高即可。' },
    { id: 'e27', name: '哑铃卧推', type: '力量', level: '中', met: 5.5, desc: '胸大肌基础推类动作', equip: '哑铃', parts: ['chest'], primary: 'chest', sets: '3 组 × 10 次', tip: '下放到胸部两侧，推起时不要锁死手肘。' },
    { id: 'e28', name: '跪姿俯卧撑', type: '力量', level: '低', met: 4.0, desc: '俯卧撑的入门替代', equip: '无需器械', parts: ['chest', 'arms'], sets: '3 组 × 10 次', tip: '膝盖着地但身体仍保持直线。' },
    { id: 'e29', name: '俯身 W 伸展', type: '力量', level: '低', met: 3.2, desc: '徒手激活上背与肩胛', equip: '无需器械', parts: ['back'], sets: '3 组 × 12 次', tip: '俯身约 45°，双臂呈 W 形向后打开。' },
    { id: 'e30', name: '墙天使', type: '力量', level: '低', met: 3.0, desc: '靠墙改善圆肩与背部姿态', equip: '无需器械', parts: ['back', 'shoulders'], sets: '3 组 × 12 次', tip: '后脑、上背贴墙，手臂沿墙缓慢上下滑动。' }
  ];

  // ---------- 社区示例动态 ----------
  const SEED_POSTS = [
    { id: 'p1', author: '小林', avatar: '林', goal: '减脂', text: '周末的轻食碗：香煎鸡胸 + 藜麦 + 西兰花，颜色好看又顶饱！ #今日轻食 #减脂餐', emoji: '🥗', image_path: 'local:food-salad-bowl.jpg', likes: 128, time: '2 小时前', kcal: 420, stats: { title: '香煎鸡胸藜麦轻食碗，好吃到不想点外卖', tags: ['今日轻食', '减脂餐'], kcal: 420 } },
    { id: 'p2', author: 'Amy', avatar: 'A', goal: '增肌', text: '增肌期也要好好吃，香煎牛排配时蔬和坚果，蛋白质拉满 🥩 #增肌餐 #高蛋白', emoji: '🍣', image_path: 'local:food-grilled.jpg', likes: 96, time: '5 小时前', kcal: 610, stats: { title: '增肌期的高蛋白晚餐，这样吃更有力气', tags: ['增肌餐', '高蛋白'], kcal: 610 } },
    { id: 'p3', author: '大熊', avatar: '熊', goal: '减脂', text: '坚持第 30 天！今天的早餐：水波蛋牛油果全麦吐司，简单又好吃。 #坚持日记 #减脂早餐', emoji: '🍳', image_path: 'local:food-breakfast.jpg', likes: 215, time: '昨天', kcal: 320, stats: { title: '坚持第 30 天：水波蛋牛油果吐司', tags: ['坚持日记', '减脂早餐'], kcal: 320 } },
    { id: 'p4', author: 'Nina', avatar: 'N', goal: '塑形', text: '牛油果鹰嘴豆彩虹碗，优质脂肪 + 膳食纤维，下午都不饿～ #轻食碗 #塑形', emoji: '🥑', image_path: 'local:food-veggie-bowl.jpg', likes: 74, time: '昨天', kcal: 380, stats: { title: '牛油果鹰嘴豆彩虹碗，颜色一整个治愈', tags: ['轻食碗', '塑形'], kcal: 380 } },
    { id: 'p5', author: '小满', avatar: '满', goal: '减脂', text: '一人食早午餐：溏心蛋、羽衣甘蓝和牛油果，15 分钟搞定，低卡又满足。 #减脂早餐 #一人食', emoji: '🥗', image_path: 'local:food-balanced-meal.jpg', likes: 162, time: '2 天前', kcal: 355, stats: { title: '15 分钟低卡早午餐，溏心蛋配羽衣甘蓝', tags: ['减脂早餐', '一人食'], kcal: 355 } },
    { id: 'p6', author: '阿柚', avatar: '柚', goal: '塑形', text: '周日备餐日｜把一周的蔬菜洗切分装好，工作日带饭再也不慌了 🥦 #备餐 #健康饮食', emoji: '🥦', image_path: 'local:food-healthy-plate.jpg', likes: 243, time: '3 天前', kcal: 390, stats: { title: '周日备餐：一周蔬菜分装，工作日带饭不翻车', tags: ['备餐', '健康饮食'], kcal: 390 } },
    { id: 'p7', author: '林间', avatar: '林', goal: '减脂', text: '柠檬虾仁香料饭，用糙米代替白米，香气足又不升糖太快 🍋 #减脂餐 #高蛋白', emoji: '🍤', image_path: 'local:food-yogurt-bowl.jpg', likes: 87, time: '4 天前', kcal: 465, stats: { title: '柠檬虾仁糙米饭，减脂期也能吃得有仪式感', tags: ['减脂餐', '高蛋白'], kcal: 465 } },
    { id: 'p8', author: '夏夏', avatar: '夏', goal: '增肌', text: '训练后的恢复餐：香煎牛肉 + 大量绿叶菜，补蛋白也补铁 💪 #增肌餐 #训练后', emoji: '🥩', image_path: 'local:food-grilled.jpg', likes: 118, time: '5 天前', kcal: 540, stats: { title: '训练后怎么吃？一份补蛋白又补铁的恢复餐', tags: ['增肌餐', '训练后'], kcal: 540 } }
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
      text: '刚开始慢跑两周，跑 3 公里左右膝盖外侧就会有点酸，是鞋子问题还是姿势问题？有没有类似经历的伙伴？ #跑步答疑 #新手跑者',
      image_path: 'local:sport/morning-run.jpg',
      stats: { title: '慢跑两周膝盖外侧酸，是鞋子还是跑姿的问题？', tags: ['跑步答疑', '新手跑者'] },
      likes: 24, time: '1 小时前', liked: false,
      comments: [{ author: 'Nina', text: '我以前也是，后来把步频提高、步幅缩小就缓解很多，可以试试 180 步/分左右。', time: '40 分钟前' }]
    },
    {
      id: 's2', author: '小雨', avatar: '雨', category: 'tip', sport: '骑行',
      text: '通勤骑行的小心得：把导航提前设好再出发，路上不要临时操作手机；坡度大的路段保持踏频比猛踩更省力。 #骑行心得 #通勤运动',
      image_path: 'local:sport/cycling.jpg',
      stats: { title: '通勤骑行 45 分钟，几个让膝盖更轻松的小技巧', tags: ['骑行心得', '通勤运动'], minutes: 45, distance: 12.6, kcal: 320 },
      likes: 58, time: '3 小时前', liked: false, comments: []
    },
    {
      id: 's3', author: '大熊', avatar: '熊', category: 'share', sport: '慢走',
      text: '午休绕园区快走一圈，出点汗下午精神好多了，坚持第 12 天！ #坚持打卡 #午休运动',
      image_path: 'local:sport/morning-run.jpg',
      stats: { title: '午休快走 3.1 km，坚持第 12 天啦', tags: ['坚持打卡', '午休运动'], minutes: 32, distance: 3.1, kcal: 146 },
      likes: 91, time: '昨天', liked: false, comments: []
    },
    {
      id: 's4', author: 'Amy', avatar: 'A', category: 'help', sport: '力量训练',
      text: '想问下力量训练和有氧放同一天练，先做哪个更合理？目标是以减脂为主。 #力量训练 #减脂答疑',
      image_path: 'local:sport/strength.jpg',
      stats: { title: '力量 + 有氧同一天练，先做哪个更合理？', tags: ['力量训练', '减脂答疑'] },
      likes: 17, time: '昨天', liked: false,
      comments: [{ author: '阿哲', text: '一般建议先力量后有氧，体力更充沛、动作质量也更好。', time: '昨天' }]
    },
    {
      id: 's5', author: 'Nina', avatar: 'N', category: 'share', sport: '瑜伽',
      text: '晨起 20 分钟拉伸瑜伽，把肩颈和髋都打开，一整天都不容易累～ #晨间瑜伽 #拉伸放松',
      image_path: 'local:sport/yoga-stretch.jpg',
      stats: { title: '晨起 20 分钟拉伸，肩颈松了一整天', tags: ['晨间瑜伽', '拉伸放松'], minutes: 20, kcal: 88 },
      likes: 136, time: '2 天前', liked: false, comments: []
    },
    {
      id: 's6', author: '小林', avatar: '林', category: 'tip', sport: '跑步',
      text: '跑了三个月终于换了新跑鞋，上脚第一感觉是缓震更稳，长距离脚底不酸了，选鞋一定要试穿！ #跑鞋测评 #装备分享',
      image_path: 'local:market/1.jpg',
      stats: { title: '轻风缓震跑鞋实测：跑了一个月后的真实感受', tags: ['跑鞋测评', '装备分享'] },
      likes: 78, time: '3 天前', liked: false, comments: []
    },
    {
      id: 's7', author: '小满', avatar: '满', category: 'share', sport: '力量训练',
      text: '垫上核心 15 分钟，全程不用器械，跟着节奏做就行，腰腹发热刚刚好 #居家训练 #核心训练',
      image_path: 'local:market/5.jpg',
      stats: { title: '15 分钟垫上核心，零器械居家也能练到位', tags: ['居家训练', '核心训练'], minutes: 15, kcal: 112 },
      likes: 105, time: '4 天前', liked: false, comments: []
    },
    {
      id: 's8', author: '阿柚', avatar: '柚', category: 'tip', sport: '力量训练',
      text: '练完别急着躺平，用泡沫轴滚一滚小腿和大腿前侧，第二天酸痛感真的会轻很多 #拉伸恢复 #训练后',
      image_path: 'local:market/10.jpg',
      stats: { title: '泡沫轴放松指南：练后 5 分钟缓解酸痛', tags: ['拉伸恢复', '训练后'], minutes: 5, kcal: 24 },
      likes: 64, time: '5 天前', liked: false, comments: []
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
    FOODS, RECIPE_TEMPLATES, EXERCISES, BODY_PARTS, SEED_POSTS,
    SPORT_CATEGORIES, SEED_SPORT_POSTS,
    HEALTH_RULES, ALLERGEN_RULES, ROLES
  };
})(window);
