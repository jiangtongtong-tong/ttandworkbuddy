/**
 * balance · 本地密钥配置模板
 * ------------------------------------------------------------------
 * 用途：独立部署或在 WorkBuddy 预览之外的域名使用时，需要自有腾讯地图 Key。
 *       Key 不属于公开信息，不应硬编码在公开仓库的 index.html。
 *
 * 使用方法：
 *   1) 复制本文件为同目录下的 local-config.js（该文件已被 .gitignore 忽略，不会入库）；
 *   2) 把下面的占位符替换为你自己申请的腾讯地图 Key；
 *   3) 刷新页面即可启用真实底图；未配置且代理不可用时降级为「轨迹示意图」，不影响打卡。
 *
 * 申请步骤：
 *   - 打开 https://lbs.qq.com/ 注册开发者账号；
 *   - 控制台 → 应用管理 → 创建应用 → 添加 Key，勾选「WebServiceAPI / JavaScript GL」；
 *   - 配置 Referer 域名白名单（如 balance-health-hub.app.workbuddy.host）；
 *   - 个人使用务必配置域名白名单，商用请改用服务端代理，切勿把真实 Key 提交到公开仓库。
 */
(function (global) {
  'use strict';
  global.BALANCE_TMAP_KEY = '请自行在腾讯位置服务开放平台申请 Key 并替换此占位符';
})(window);
