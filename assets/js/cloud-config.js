/**
 * balance · 云服务公开配置
 * 这些值来自 WorkBuddy 云服务环境，可安全下发到前端（publishableKey 本身不含权限，服务端按 Origin 校验）。
 * 视觉模型识别（拍照估算热量）通过此配置初始化客户端。
 */
(function (global) {
  'use strict';
  global.BalanceCloudConfig = {
    endpoint: 'https://balance-ai-recipes.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_oZns6cyqALhOVfjGmq5v9d_PNDeGSzkBYnM1hcenrB2UYp6ZD65tSIr',
    // 视觉模型：原生多模态、支持图片、积分开销低
    visionModel: 'glm-5.3-flash',
    // 文本生成模型（AI 菜谱）：auto 为平台默认可用模型，避免因具体模型下线导致调用失败
    recipeModel: 'auto'
  };
})(window);
