# assets 模块规约

> 遵循根目录 [AGENTS.md](../AGENTS.md)。本目录只含 `css/`、`images/`、`js/` 三个子目录，具体规约以各子目录为准。

## 1. 子目录规约索引

| 子目录 | 内容 | 规约 |
| --- | --- | --- |
| `assets/js/` | 全部前端浏览器脚本（IIFE + `window.BalanceXxx`） | [assets/js/AGENTS.md](js/AGENTS.md) |
| `assets/css/` | `style.css`（基础设计令牌与响应式）+ `advanced.css`（进阶工具样式） | [assets/css/AGENTS.md](css/AGENTS.md) |
| `assets/images/` | 轻食 / 运动场景配图与集市商品实拍图 | [assets/images/AGENTS.md](images/AGENTS.md) |

## 2. 通用约束

- 新增静态资源必须被 `index.html` 或对应 JS 模块真实引用，不留孤儿文件；图片压缩后入库，避免仓库膨胀。
- 密钥类配置只允许出现在 `assets/js/local-config.js`（gitignore），不得以图片名、CSS 变量或注释形式变相保存密钥。
- 资源路径统一使用相对路径 `assets/...`，保证双击 `index.html`（`file://`）与静态托管均可直接加载。
