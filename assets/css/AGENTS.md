# assets/css 模块规约

> 遵循根目录 [AGENTS.md](../../AGENTS.md)。本目录只有 `style.css`，禁止拆分成多个样式文件（会增加请求与加载顺序风险）。

## 1. 设计令牌

所有颜色、圆角、阴影、间距优先复用 `:root` 中的 CSS 变量：

- `--ink` / `--ink-2` / `--ink-3`：主文字 / 次级 / 弱化文字
- `--mint` 系列：首页薄荷青玻璃质感
- `--bg` / `--card`：背景与卡片底色

新增颜色若确需硬编码，必须同时说明使用场景，并优先收敛为变量。

## 2. 命名约定

- 区块前缀：`.page-home`、`.recipe-*`、`.dash-*`、`.weight-*`、`.diary-*`、`.ex-*`、`.checkin-*`。
- 状态类：`.is-loading`、`.open`、`.active`、`.warn`。
- 禁止用无语义的缩写类名（如 `.a1`、`.box2`）。

## 3. 视觉一致性

- 首页采用玻璃质感：半透明背景 + `backdrop-filter: blur()` + 细高光。
- 菜谱卡片正文优先，配图只有 46px、30% 透明度（hover 略微加深），不得抢文字。
- 图表用内联 SVG（由 JS 生成），CSS 只负责容器尺寸与留白。
- 超出目标的数字用红色（`#c0392b`），保持与 `renderEnergy()` 一致。

## 4. 响应式

- 断点沿用文件底部已有的媒体查询段；新增样式必须在移动端验证。
- 移动端玻璃卡片的 `backdrop-filter` 需要降级处理（见现有 `@media` 段）。
- 表单在窄屏下应纵向排列，输入框宽度自适应。

## 5. 修改后自检

用 Chrome headless 截图确认无重叠、截断、错位：

```bash
"/c/Program Files/Google/Chrome/Application/chrome.exe" \
  --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
  --virtual-time-budget=3500 --window-size=1280,1800 \
  --screenshot=<临时路径> "file://<项目路径>/index.html"
```

截图属于临时产物，验证后删除，不要留在项目目录。
