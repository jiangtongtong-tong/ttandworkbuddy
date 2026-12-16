# assets/images 模块规约

> 遵循根目录 [AGENTS.md](../../AGENTS.md)。

## 1. 图片清单

目录内为 7 张本地轻食配图，供 AI 菜谱卡片使用：

| 文件 | 适用菜型 |
| --- | --- |
| `food-breakfast.jpg` | 吐司 / 鸡蛋 / 燕麦粥 |
| `food-yogurt-bowl.jpg` | 酸奶 / 莓果 / 奶昔 / 布丁 |
| `food-salad-bowl.jpg` | 沙拉 / 金枪鱼 / 凉拌 |
| `food-grilled.jpg` | 煎烤 / 牛排 / 鸡胸 / 虾仁 |
| `food-veggie-bowl.jpg` | 藜麦 / 谷物 / 能量碗 / 红薯 |
| `food-healthy-plate.jpg` | 豆腐 / 蔬菜 / 汤煲 |
| `food-balanced-meal.jpg` | 兜底均衡餐 |

## 2. 使用约定

- 图片路径由 `app.js` 的 `pickRecipeImages()` 统一分配，不要在 HTML 或 CSS 里硬编码。
- 同一天四餐必须分配四张不同的图（打分 + 稳定散列保证）。
- 卡片中缩略图固定 46px、透明度 30%，`loading="lazy"`，`alt=""`（纯装饰）。
- 新增图片必须同时更新 `RECIPE_IMAGE_LIBRARY` 与 `pickRecipeImages()` 的匹配规则。

## 3. 约束

- 只用本地图片，禁止外链 CDN（避免加载失败与版权风险）。
- 新增图片需压缩到合理体积（建议单张 < 100KB），保持轻量化定位。
- 不要在此目录存放截图、临时文件或其他非配图资源。
