/**
 * balance · 进阶工具子导航（不占用顶栏 10 项导航）
 * 为五个新分区注入统一的分区切换条与返回首页入口。
 */
(function (global) {
  'use strict';

  const PAGES = [
    { id: 'food-atlas', label: '食物图鉴', icon: '📖' },
    { id: 'workout-lab', label: '训练计划', icon: '🏋️' },
    { id: 'insights', label: '数据洞察', icon: '📊' },
    { id: 'meal-prep', label: '周备餐', icon: '🍱' },
    { id: 'challenges', label: '打卡挑战', icon: '🏅' }
  ];

  function subnavHTML(active) {
    return '<nav class="adv-subnav" aria-label="进阶工具切换">' +
      '<span class="adv-subnav-label">进阶工具</span>' +
      PAGES.map(p => '<button type="button" class="adv-subnav-btn' + (p.id === active ? ' active' : '') +
        '" data-adv-page="' + p.id + '">' + p.icon + ' ' + p.label + '</button>').join('') +
      '<button type="button" class="adv-subnav-home" data-adv-page="home">← 返回首页</button>' +
    '</nav>';
  }

  function mount() {
    for (const p of PAGES) {
      const sec = document.getElementById(p.id);
      if (!sec || sec.querySelector('.adv-subnav')) continue;
      sec.insertAdjacentHTML('afterbegin', subnavHTML(p.id));
    }
    document.addEventListener('click', e => {
      const btn = e.target.closest('[data-adv-page]');
      if (!btn) return;
      const id = btn.getAttribute('data-adv-page');
      const app = global.BalanceApp;
      if (app && app.goPage) app.goPage(id);
      else if (global.location) global.location.hash = id;
    });
  }

  global.BalanceAdvancedUI = { PAGES, subnavHTML, mount };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})(window);
