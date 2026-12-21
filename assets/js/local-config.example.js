/**
 * balance · 本地密钥配置模板
 * ------------------------------------------------------------------
 * 用途：高德地图 Key / 安全密钥不属于公开信息，不应硬编码在公开仓库的 index.html。
 *
 * 使用方法：
 *   1) 复制本文件为同目录下的 local-config.js（该文件已被 .gitignore 忽略，不会入库）；
 *   2) 把下面两个占位符替换为你自己申请的高德 Key 与安全密钥 jscode；
 *   3) 刷新页面即可启用地图轨迹；未配置时地图自动降级为「轨迹示意图」，不影响打卡。
 *
 * 申请步骤：
 *   - 打开 https://lbs.amap.com/ 注册开发者账号；
 *   - 控制台 → 应用管理 → 创建新应用 → 添加 Key，服务平台选「Web端(JS API)」；
 *   - 配置域名白名单；2021-12-02 之后申请的 Key 必须配套安全密钥 jscode。
 *
 * 生产环境：若需真正隐藏密钥，请改用服务端代理或部署平台的环境变量注入，
 * 不要把这个文件连同真实 Key 一起提交或上传到公开静态托管。
 */
(function (global) {
  'use strict';
  global.BALANCE_AMAP_KEY = 'YOUR_AMAP_KEY';            // 替换为你的高德 Key
  global.BALANCE_AMAP_SECURITY_CODE = 'YOUR_AMAP_SECURITY_CODE'; // 替换为你的安全密钥 jscode
})(window);
