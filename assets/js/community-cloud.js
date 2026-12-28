/**
 * balance · 多模态 AI 客户端
 *
 * 账号、社区发言、订单与举报统一由 BalanceBackend（同源 Node 后端）负责；
 * 本模块仅提供免密钥多模态大模型的 SDK 实例，用于拍照识别热量，
 * 不再发起 WorkBuddy 账号认证或已退役的云数据库请求。
 */
(function (global) {
  'use strict';

  let cloud = null;
  let initTried = false;

  function client() {
    if (cloud) return cloud;
    if (initTried) return null;
    initTried = true;
    try {
      const C = global.BalanceCloudConfig;
      const SDK = global.WorkBuddyCloud;
      if (!C || !SDK || typeof SDK.createWorkBuddyCloud !== 'function') return null;
      cloud = SDK.createWorkBuddyCloud({
        endpoint: C.endpoint,
        oauthRelayBaseUrl: C.oauthRelayBaseUrl,
        publishableKey: C.publishableKey,
        storage: global.localStorage
      });
      return cloud;
    } catch (e) {
      console.warn('[ai-client] 初始化失败', e);
      return null;
    }
  }

  /** 兼容旧调用点的安全空实现：账号体系已统一走独立登录页与 BalanceBackend */
  global.BalanceCommunityCloud = {
    client: client,
    isLoggedIn: () => false,
    user: () => null,
    restore: async () => null,
    signIn: async () => ({ ok: false, msg: '请使用登录页登录账号' }),
    signOut: async () => ({ ok: true }),
    onAuthChange: () => () => {},
    MAX_POSTS: 120
  };
})(window);
