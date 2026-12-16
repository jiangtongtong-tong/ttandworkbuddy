/**
 * balance · 云服务公开配置
 * 这些值来自 WorkBuddy 云服务环境，可安全下发到前端（publishableKey 本身不含权限，服务端按 Origin 校验）。
 * 视觉模型识别（拍照估算热量）通过此配置初始化客户端。
 */
(function (global) {
  'use strict';
  global.BalanceCloudConfig = {
    // 与本应用的云服务环境绑定：endpoint 为发布保留域名，服务端按 Origin 精确校验，
    // 必须与站点域名一致，否则社区与 AI 调用会被拒绝（origin not allowed）。
    endpoint: 'https://balance-health-plan.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_X50qwP0IUvXuiJUbG98752_affch0EOAaqJKCm8kfEFXKn0DYVExuPh',
    // 视觉识别：auto 为平台默认可用模型，运行时动态挑选支持图片的模型，避免写死模型导致 request_ 错误
    visionModel: 'auto',
    // 文本生成模型（AI 菜谱）：auto 为平台默认可用模型，避免因具体模型下线导致调用失败
    recipeModel: 'auto'
  };
})(window);
