/**
 * balance · 云服务公开配置
 * 这些值来自 WorkBuddy 云服务环境，可安全下发到前端（publishableKey 本身不含权限，服务端按 Origin 校验）。
 * endpoint 为发布保留域名，必须与站点域名一致，否则云服务调用会被拒绝（origin not allowed）。
 */
(function (global) {
  'use strict';
  global.BalanceCloudConfig = {
    endpoint: 'https://sport-market.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_H9pk1zTU2bSaA0WOyiwhR8_0VAlrhAmiYftG5VZ0zVrslNi0awi1ec8',
    visionModel: 'auto',
    recipeModel: 'auto'
  };
})(window);
