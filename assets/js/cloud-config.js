/**
 * balance · 云服务公开配置（与当前发布域名精确匹配）
 * 这些值来自 WorkBuddy 云服务环境，可安全下发到前端（publishableKey 本身不含权限，服务端按 Origin 校验）。
 * endpoint 必须与站点域名一致，否则云服务调用会被拒绝（the request origin is not allowed for this client）。
 * 拍照识别热量使用平台免密钥多模态大模型；LLM 访问模式为 anonymous（无需登录，直接识别并消耗账号 AI 积分）。
 */
(function (global) {
  'use strict';
  global.BalanceCloudConfig = {
    endpoint: 'https://balance-health-hub.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_dKs4oub9nWtGh2L2Q6r2CM_Ws5GimCQlW8gyA1vIZmPgEKnGC8wvo1B',
    visionModel: 'auto',
    recipeModel: 'auto'
  };
})(window);
