/**
 * balance · 应用主控
 * 负责：导航、滚动动画、认证、计划、菜谱、社区、工具（拍照热量/运动）的交互与渲染。
 */
(function (global) {
  'use strict';

  const E = global.BalanceEngine;
  const S = global.BalanceStore;
  const D = global.BalanceData;
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = str => String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let currentProfile = null; // 当前填的身体数据

  /* ---------- 云服务（AI 视觉识别） ---------- */
  let cloudClient = null;
  let cloudInitTried = false;
  function getCloud() {
    if (cloudClient) return cloudClient;
    if (cloudInitTried) return null;
    cloudInitTried = true;
    try {
      const C = global.BalanceCloudConfig;
      const SDK = global.WorkBuddyCloud;
      if (!C || !SDK || typeof SDK.createWorkBuddyCloud !== 'function') return null;
      cloudClient = SDK.createWorkBuddyCloud({
        endpoint: C.endpoint,
        oauthRelayBaseUrl: C.oauthRelayBaseUrl,
        publishableKey: C.publishableKey
      });
      return cloudClient;
    } catch (e) {
      console.warn('云服务初始化失败', e);
      return null;
    }
  }

  const VISION_SYSTEM_PROMPT = '你是一个专业的食物营养识别助手。分析用户上传的餐食照片，识别其中每一种食物，并估算其份量与对应营养。严格只输出 JSON，不要输出任何解释文字、也不要使用 markdown 代码块。输出格式：{"foods":[{"name":"食物中文名","grams":整数克数,"kcal":整数千卡,"p":蛋白质克数,"c":碳水克数,"f":脂肪克数}],"note":"一句简短的识别说明"}。要求：foods 最多 6 项，只列照片中能明确看到的食物；kcal/p/c/f 为该 grams 份量下的估值（数字，不要单位）；grams 为正整数。';

  /** 把图片缩放到合适尺寸并转 JPEG base64，降低 token 消耗 */
  function compressImage(img, maxSide, quality) {
    maxSide = maxSide || 1024; quality = quality || 0.82;
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  /** 清洗模型输出，提取 JSON 对象 */
  function parseModelJSON(text) {
    let s = String(text || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new SyntaxError('no json object');
    return JSON.parse(s.slice(a, b + 1));
  }

  /** 调用视觉大模型识别餐食，返回标准化 foods 列表 */
  async function recognizeWithAI(dataUrl) {
    const cloud = getCloud();
    if (!cloud) throw new Error('SDK_UNAVAILABLE');
    const model = (global.BalanceCloudConfig && global.BalanceCloudConfig.visionModel) || 'auto';
    let answer = '';
    for await (const chunk of cloud.llm.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: VISION_SYSTEM_PROMPT },
        { role: 'user', content: [
          { type: 'text', text: '请识别这张餐食照片中的食物，估算每样的份量（克）与热量营养。' },
          { type: 'image_url', image_url: { url: dataUrl } }
        ]}
      ],
      stream: true,
      response_format: { type: 'json_object' }
    })) {
      const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (delta && delta.content) answer += delta.content;
    }
    const result = parseModelJSON(answer);
    if (!result.foods || !Array.isArray(result.foods) || !result.foods.length) throw new Error('EMPTY_RESULT');
    const foods = result.foods.slice(0, 6).map(f => {
      const grams = Math.max(1, Math.round(Number(f.grams) || 100));
      return {
        name: String(f.name || '未知食物').slice(0, 24),
        grams: grams, baseGrams: grams,
        kcal: Math.max(0, Math.round(Number(f.kcal) || 0)),
        p: Math.max(0, Math.round(Number(f.p) || 0)),
        c: Math.max(0, Math.round(Number(f.c) || 0)),
        f: Math.max(0, Math.round(Number(f.f) || 0))
      };
    });
    return { foods, note: String(result.note || '').slice(0, 120) };
  }

  /** 按克数缩放汇总 AI 识别结果 */
  function sumAIFoods(foods) {
    return foods.reduce((s, x) => {
      const r = x.grams / (x.baseGrams || x.grams || 1);
      return { kcal: s.kcal + x.kcal * r, p: s.p + x.p * r, c: s.c + x.c * r, f: s.f + x.f * r };
    }, { kcal: 0, p: 0, c: 0, f: 0 });
  }

  /** 把模型错误映射为面向用户的降级提示 */
  function aiErrorMessage(err) {
    const code = (err && err.error && err.error.code) || (err && err.code) || '';
    if (err && err.message === 'SDK_UNAVAILABLE') return 'AI 组件未就绪，已用本地估算';
    if (String(code).indexOf('quota_') === 0) return 'AI 识别额度已用完，已用本地估算';
    if (String(code).indexOf('auth_') === 0) return 'AI 识别暂不可用，已用本地估算';
    if (String(code).indexOf('gateway_') === 0 || String(code).indexOf('model_') === 0) return 'AI 服务繁忙，已用本地估算';
    if (err instanceof SyntaxError || (err && (err.message === 'EMPTY_RESULT' || err.message === 'no json object'))) return 'AI 返回结果异常，已用本地估算';
    return 'AI 识别暂不可用，已用本地估算';
  }

  const App = {
    init() {
      this.bindNav();
      this.bindReveal();
      this.bindAuth();
      this.bindPlan();
      this.bindRecipes();
      this.bindCommunity();
      this.bindTools();
      this.bindMisc();
      this.refreshAuthUI();
      this.renderFeed();
    },

    /* ---------- 导航 ---------- */
    bindNav() {
      const onScroll = () => $('#nav').classList.toggle('scrolled', window.scrollY > 10);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();

      $$('[data-nav]').forEach(el => el.addEventListener('click', e => {
        e.preventDefault();
        const id = el.getAttribute('data-nav');
        const target = document.getElementById(id);
        if (target) target.scrollIntoView({ behavior: 'smooth' });
        $$('.nav-links a').forEach(a => a.classList.toggle('active', a.getAttribute('data-nav') === id));
      }));
    },

    bindReveal() {
      const io = new IntersectionObserver(entries => {
        entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('visible'); io.unobserve(en.target); } });
      }, { threshold: .12 });
      $$('.reveal').forEach(el => io.observe(el));
    },

    /* ---------- Toast ---------- */
    showToast(msg, type = '') {
      const t = document.createElement('div');
      t.className = 'toast ' + type;
      t.textContent = msg;
      $('#toastWrap').appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(10px)'; }, 2200);
      setTimeout(() => t.remove(), 2600);
    },

    /* ---------- 认证 ---------- */
    bindAuth() {
      $('#authBtn').addEventListener('click', () => this.openAuth());
      $$('[data-close]').forEach(el => el.addEventListener('click', () => this.closeAuth()));
      $$('.auth-tab').forEach(tab => tab.addEventListener('click', () => {
        $$('.auth-tab').forEach(t => t.classList.toggle('active', t === tab));
        this.authMode = tab.getAttribute('data-tab');
        $('#authSubmit').textContent = this.authMode === 'register' ? '注册' : '登录';
      }));
      this.authMode = 'login';
      $('#authForm').addEventListener('submit', e => {
        e.preventDefault();
        const name = $('#authName').value.trim();
        const pass = $('#authPass').value;
        if (!name || !pass) return;
        const res = this.authMode === 'register' ? S.register(name, pass) : S.login(name, pass);
        if (!res.ok) { this.showToast(res.msg, 'warn'); return; }
        this.closeAuth();
        this.refreshAuthUI();
        this.showToast((this.authMode === 'register' ? '注册成功，欢迎 ' : '欢迎回来，') + name, 'success');
        // 登录后尝试恢复已有计划
        const saved = S.getPlan();
        if (saved) { currentProfile = saved.profile; this.renderPlan(saved); $('#recipeKcal').value = saved.target.kcal; }
      });
    },
    openAuth() { $('#authModal').hidden = false; $('#authName').focus(); },
    closeAuth() { $('#authModal').hidden = true; },
    refreshAuthUI() {
      const user = S.currentUser();
      const btn = $('#authBtn');
      if (user) {
        btn.outerHTML = `<div class="user-chip"><div class="post-avatar">${esc(user.charAt(0).toUpperCase())}</div><span>${esc(user)}</span><button class="link-btn" id="logoutBtn" style="margin-left:4px">退出</button></div>`;
        $('#logoutBtn').addEventListener('click', () => {
          S.logout(); this.showToast('已退出登录'); this.refreshAuthUI();
        });
      }
    },

    /* ---------- 专属计划 ---------- */
    bindPlan() {
      $$('#genderSeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#genderSeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
      }));
      $$('#roleSeg .seg-opt').forEach(btn => btn.addEventListener('click', () => {
        $$('#roleSeg .seg-opt').forEach(b => b.classList.toggle('active', b === btn));
      }));
      // 多选标签（健康状况 / 过敏原）
      ['conditionChips', 'allergyChips'].forEach(id => {
        $$('#' + id + ' .chip-opt').forEach(btn => btn.addEventListener('click', () => {
          btn.classList.toggle('active');
        }));
      });
      $('#planForm').addEventListener('submit', e => {
        e.preventDefault();
        const profile = this.readProfile();
        const err = this.validateProfile(profile);
        if (err) { this.showToast(err, 'warn'); return; }
        currentProfile = profile;
        const plan = E.buildPlan(profile);
        S.savePlan(plan);
        this.renderPlan(plan);
        $('#recipeKcal').value = plan.target.kcal;
        this.showToast('专属计划已生成', 'success');
        $('#planResult').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      // 恢复上次计划
      const saved = S.getPlan();
      if (saved) {
        currentProfile = saved.profile;
        this.renderPlan(saved);
        $('#recipeKcal').value = saved.target.kcal;
        this.fillProfileForm(saved.profile);
      }
    },
    readProfile() {
      return {
        gender: $('#genderSeg .seg-opt.active').getAttribute('data-val'),
        age: +$('#age').value, height: +$('#height').value, weight: +$('#weight').value,
        goal: $('#goal').value, activity: $('#activity').value, diet: $('#diet').value,
        role: $('#roleSeg .seg-opt.active').getAttribute('data-val'),
        conditions: $$('#conditionChips .chip-opt.active').map(b => b.getAttribute('data-val')),
        allergies: $$('#allergyChips .chip-opt.active').map(b => b.getAttribute('data-val'))
      };
    },
    fillProfileForm(p) {
      if (!p) return;
      if (p.role) $$('#roleSeg .seg-opt').forEach(b => b.classList.toggle('active', b.getAttribute('data-val') === p.role));
      const activeVals = (arr, sel) => $$('#' + sel + ' .chip-opt').forEach(b => b.classList.toggle('active', (arr || []).includes(b.getAttribute('data-val'))));
      activeVals(p.conditions, 'conditionChips');
      activeVals(p.allergies, 'allergyChips');
    },
    validateProfile(p) {
      if (p.age < 10 || p.age > 100) return '请输入合理年龄（10-100）';
      if (p.height < 120 || p.height > 230) return '请输入合理身高（120-230cm）';
      if (p.weight < 30 || p.weight > 250) return '请输入合理体重（30-250kg）';
      return null;
    },
    renderPlan(plan) {
      const t = plan.target;
      const weeks = plan.weekly.map(w => `<div class="week-item"><b>${w.day}</b><span>${w.focus}</span></div>`).join('');
      const tips = plan.tips.map(x => `<li>${esc(x)}</li>`).join('');
      const s = plan.summary || {};
      const profileTags = [];
      if (s.role) profileTags.push(`<span class="tag">👤 ${esc(s.role)}</span>`);
      (s.conditions || []).forEach(c => profileTags.push(`<span class="tag warn">⚠ ${esc(c)}</span>`));
      (s.allergies || []).forEach(a => profileTags.push(`<span class="tag warn">🚫 ${esc(a)}过敏</span>`));
      if (!profileTags.length) profileTags.push('<span class="tag">✓ 无特殊忌口</span>');
      $('#planResult').innerHTML = `
        <div class="result-card">
          <div class="result-top">
            <div><h3>你的${plan.summary.goal}方案</h3><p style="color:var(--ink-3);font-size:13px">BMI ${plan.summary.bmi} · 基础代谢 ${t.bmr} kcal</p></div>
            <span class="result-badge">每日 ${t.kcal} kcal</span>
          </div>
          <div class="profile-tags">${profileTags.join('')}${(s.avoidCount ? `<span class="tag">已规避 ${s.avoidCount} 类食材</span>` : '')}</div>
          <div class="macro-grid">
            <div class="macro hl"><strong>${t.kcal}</strong><span>目标热量 kcal</span></div>
            <div class="macro"><strong>${t.protein}</strong><span>蛋白质 g</span></div>
            <div class="macro"><strong>${t.carbs}</strong><span>碳水 g</span></div>
            <div class="macro"><strong>${t.fat}</strong><span>脂肪 g</span></div>
          </div>
          <div class="result-section-title">🍽️ 营养目标（每日消耗 ${t.tdee} kcal）</div>
          <div class="tips-list" style="margin-bottom:8px"><li>蛋白质按每公斤体重 ${plan.profile.goal === 'maintain' ? 1.4 : 1.8}g 配置，脂肪占热量的 28%。</li></div>
          <div class="result-section-title">📅 一周训练安排</div>
          <div class="week-list">${weeks}</div>
          <div class="result-section-title">💡 给你的建议</div>
          <ul class="tips-list">${tips}</ul>
        </div>`;
    },

    /* ---------- AI 菜谱 ---------- */
    bindRecipes() {
      $('#genMenuBtn').addEventListener('click', () => {
        const kcal = +$('#recipeKcal').value || 2000;
        const profile = currentProfile || { goal: 'maintain', diet: 'normal', weight: 65, role: 'office', conditions: [], allergies: [] };
        const menu = E.generateDayMenu(profile, kcal);
        S.saveMenu(menu);
        this.renderRecipes(menu);
        this.showToast('今日菜谱已生成', 'success');
      });
      $('#usePlanKcal').addEventListener('click', () => {
        const plan = S.getPlan();
        if (!plan) { this.showToast('请先生成专属计划', 'warn'); return; }
        $('#recipeKcal').value = plan.target.kcal;
        this.showToast('已应用计划目标 ' + plan.target.kcal + ' kcal');
      });
      const saved = S.getMenu();
      if (saved) this.renderRecipes(saved);
    },
    renderRecipes(menu) {
      $('#recipeGrid').innerHTML = menu.map((r, i) => `
        <article class="recipe-card" data-i="${i}">
          <div class="recipe-head">
            <div><div class="recipe-meal">${r.meal}</div><h3>${esc(r.name)}</h3></div>
            <div class="recipe-kcal-badge">${r.kcal}<br><small>kcal</small></div>
          </div>
          <div class="recipe-tags">${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          <div class="recipe-body">
            <button class="recipe-toggle">查看食材与做法 <span class="chev">⌄</span></button>
            <div class="recipe-detail"><div class="recipe-detail-inner">
              <div class="ingredients">${r.items.map(it => `<span class="ingredient">${esc(it.food)} ${it.grams}g</span>`).join('')}</div>
              <ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
            </div></div>
          </div>
        </article>`).join('');
      $$('.recipe-toggle').forEach(btn => btn.addEventListener('click', () => {
        btn.closest('.recipe-card').classList.toggle('open');
      }));
    },

    /* ---------- 社区 ---------- */
    bindCommunity() {
      const postFile = $('#postImage');
      $('#postUploadZone').addEventListener('click', () => postFile.click());
      let postDataUrl = null;
      postFile.addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) { this.showToast('请上传图片文件', 'warn'); return; }
        const reader = new FileReader();
        reader.onload = ev => {
          postDataUrl = ev.target.result;
          $('#postPreview').src = postDataUrl;
          $('#postPreview').hidden = false;
          $('#postUploadText').textContent = '已选择照片，点击可更换';
        };
        reader.readAsDataURL(file);
      });
      $('#postForm').addEventListener('submit', e => {
        e.preventDefault();
        if (!S.requireAuth()) return;
        const text = $('#postText').value.trim();
        if (!text && !postDataUrl) { this.showToast('写点什么或上传一张照片吧', 'warn'); return; }
        const user = S.currentUser();
        S.addPost({
          id: 'p' + Date.now(), author: user, avatar: user.charAt(0).toUpperCase(),
          goal: $('#postGoal').value, text: text || '分享我的健康一餐 📷',
          image: postDataUrl, emoji: postDataUrl ? null : '🍽️',
          likes: 0, time: '刚刚', kcal: null, liked: false
        });
        $('#postText').value = '';
        postDataUrl = null;
        $('#postPreview').hidden = true;
        $('#postUploadText').textContent = '点击上传你的餐食照片（可选）';
        postFile.value = '';
        this.renderFeed();
        this.showToast('发布成功', 'success');
      });
    },
    renderFeed() {
      const posts = S.getPosts();
      $('#feed').innerHTML = posts.map(p => `
        <article class="post-card" data-id="${p.id}">
          <div class="post-head">
            <div class="post-avatar">${esc(p.avatar)}</div>
            <div class="post-meta"><b>${esc(p.author)}</b><span>${esc(p.time)}${p.kcal ? ' · ' + p.kcal + ' kcal' : ''}</span></div>
            <span class="post-goal">${esc(p.goal)}</span>
          </div>
          ${p.text ? `<p class="post-text">${esc(p.text)}</p>` : ''}
          ${p.image ? `<img class="post-image" src="${p.image}" alt="餐食照片" />` : (p.emoji ? `<div class="post-emoji">${p.emoji}</div>` : '')}
          <div class="post-actions">
            <button class="post-action like ${p.liked ? 'liked' : ''}">${p.liked ? '♥' : '♡'} ${p.likes} 赞</button>
            <span class="post-action">💬 健康每一天</span>
          </div>
        </article>`).join('');
      $$('.post-action.like').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.closest('.post-card').getAttribute('data-id');
        S.toggleLike(id);
        const posts = S.getPosts();
        const p = posts.find(x => x.id === id);
        if (p) p.liked = true;
        try { localStorage.setItem('balance_posts', JSON.stringify(posts)); } catch (e) {}
        this.renderFeed();
      }));
    },

    /* ---------- 工具 ---------- */
    bindTools() {
      // 拍照估算热量（AI 视觉识别，失败时降级到本地启发式）
      const kcalFile = $('#kcalImage');
      $('#kcalUploadZone').addEventListener('click', () => kcalFile.click());
      kcalFile.addEventListener('change', async e => {
        const file = e.target.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) { this.showToast('请上传图片文件', 'warn'); return; }
        const reader = new FileReader();
        reader.onload = async ev => {
          const dataUrl = ev.target.result;
          const img = new Image();
          img.onload = async () => {
            $('#kcalUploadText').textContent = '已选择照片，点击可更换';
            $('#kcalResult').innerHTML = `
              <div class="kcal-loading">
                <div class="kcal-spinner"></div>
                <p>AI 正在识别食物…</p>
                <small>首次调用可能需要几秒</small>
              </div>`;
            try {
              const small = compressImage(img, 1024, 0.82);
              const result = await recognizeWithAI(small);
              this.renderAIKcalResult(dataUrl, result.foods, result.note);
            } catch (err) {
              console.warn('AI 识别失败，降级到本地估算：', err);
              const stats = E.analyzeImage(img);
              this.renderKcalResult(dataUrl, stats);
              this.showToast(aiErrorMessage(err), 'warn');
            }
          };
          img.onerror = () => this.showToast('图片读取失败，请换一张试试', 'warn');
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
        e.target.value = ''; // 允许重复上传同一张图
      });

      // 运动方案
      $('#exerciseForm').addEventListener('submit', e => {
        e.preventDefault();
        const profile = currentProfile || { weight: 65, goal: 'maintain' };
        const days = +$('#exDays').value, minutes = +$('#exMinutes').value, equip = $('#exEquip').value;
        if (days < 1 || days > 7) { this.showToast('训练天数 1-7 之间', 'warn'); return; }
        const plan = E.buildExercise(profile, days, minutes, equip);
        S.saveExercise(plan);
        this.renderExercise(plan);
      });
      const saved = S.getExercise();
      if (saved) this.renderExercise(saved);
    },
    renderKcalResult(dataUrl, stats) {
      const picks = E.detectFoodsFromImage(stats);
      const draw = () => {
        const est = E.estimateMeal(picks);
        $('#kcalResult').innerHTML = `
          <img class="preview-img" src="${dataUrl}" alt="餐食照片" />
          <div class="kcal-total"><strong>${est.kcal}</strong><span>kcal 估算总量</span></div>
          <div class="kcal-macros">
            <div><b>${est.p}g</b><span>蛋白质</span></div>
            <div><b>${est.c}g</b><span>碳水</span></div>
            <div><b>${est.f}g</b><span>脂肪</span></div>
          </div>
          <div class="result-section-title">识别到的食物（可调整克数）</div>
          <div class="food-chips">
            ${picks.map((p, i) => `<div class="food-chip"><b>${esc(p.name)}</b><input type="number" class="food-g" data-i="${i}" value="${p.g}" min="0" /><small>g</small></div>`).join('')}
          </div>
          <p class="kcal-note">⚠️ 本地智能引擎基于照片色调的启发式估算，仅供粗略参考。真实图像识别需接入 AI 视觉模型。调整克数可获得更贴近的结果。</p>`;
        $$('.food-g').forEach(inp => inp.addEventListener('change', () => {
          const i = +inp.getAttribute('data-i');
          picks[i].g = Math.max(0, +inp.value || 0);
          // 局部更新数字，避免重新加载图片闪烁
          const est = E.estimateMeal(picks);
          const totalEl = $('#kcalResult .kcal-total strong');
          if (totalEl) totalEl.textContent = est.kcal;
          const macros = $('#kcalResult .kcal-macros').querySelectorAll('b');
          if (macros.length === 3) { macros[0].textContent = est.p + 'g'; macros[1].textContent = est.c + 'g'; macros[2].textContent = est.f + 'g'; }
        }));
      };
      draw();
    },
    /** 渲染 AI 视觉识别结果（支持克数微调，实时重算营养） */
    renderAIKcalResult(dataUrl, foods, note) {
      const paint = () => {
        const t = sumAIFoods(foods);
        $('#kcalResult').innerHTML = `
          <div class="ai-badge"><span class="ai-dot"></span>AI 视觉识别</div>
          <img class="preview-img" src="${dataUrl}" alt="餐食照片" />
          <div class="kcal-total"><strong>${Math.round(t.kcal)}</strong><span>kcal 估算总量</span></div>
          <div class="kcal-macros">
            <div><b>${Math.round(t.p)}g</b><span>蛋白质</span></div>
            <div><b>${Math.round(t.c)}g</b><span>碳水</span></div>
            <div><b>${Math.round(t.f)}g</b><span>脂肪</span></div>
          </div>
          ${note ? `<p class="ai-note">${esc(note)}</p>` : ''}
          <div class="result-section-title">识别到的食物（可调整克数）</div>
          <div class="food-chips">
            ${foods.map((p, i) => `<div class="food-chip"><b>${esc(p.name)}</b><input type="number" class="food-g" data-i="${i}" value="${p.grams}" min="0" /><small>g</small></div>`).join('')}
          </div>
          <p class="kcal-note">AI 视觉模型的估算仅供参考，实际热量因烹饪方式、食材差异会有浮动。调整克数可获得更贴近的结果。</p>`;
        $$('#kcalResult .food-g').forEach(inp => inp.addEventListener('change', () => {
          const i = +inp.getAttribute('data-i');
          foods[i].grams = Math.max(1, +inp.value || 0);
          const s = sumAIFoods(foods);
          const totalEl = $('#kcalResult .kcal-total strong');
          if (totalEl) totalEl.textContent = Math.round(s.kcal);
          const macros = $('#kcalResult .kcal-macros').querySelectorAll('b');
          if (macros.length === 3) {
            macros[0].textContent = Math.round(s.p) + 'g';
            macros[1].textContent = Math.round(s.c) + 'g';
            macros[2].textContent = Math.round(s.f) + 'g';
          }
        }));
      };
      paint();
    },
    renderExercise(plan) {
      const list = plan.schedule.map(x => `
        <div class="ex-item"><span class="ex-day">${x.day}</span><div><b>${esc(x.name)}</b><small>${esc(x.desc)} · ${x.minutes} 分钟</small></div><span class="ex-type">${esc(x.type)} · 约${x.burn}kcal</span></div>
      `).join('');
      $('#exerciseResult').innerHTML = `
        <div class="ex-summary">
          <div><span>每周训练</span><strong>${plan.days} 天</strong></div>
          <div><span>单次时长</span><strong>${plan.minutes} 分</strong></div>
          <div class="ex-burn"><span>预计周消耗</span><strong>${plan.totalBurn} kcal</strong></div>
        </div>
        <div class="ex-list">${list}</div>`;
    },

    /* ---------- 其他 ---------- */
    bindMisc() {
      $('#resetBtn').addEventListener('click', () => {
        if (!confirm('确定要清除本地的所有数据吗？此操作不可恢复。')) return;
        S.resetAll();
        this.showToast('本地数据已清除');
        location.reload();
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') this.closeAuth(); });
    }
  };

  global.BalanceApp = App;
  document.addEventListener('DOMContentLoaded', () => App.init());
})(window);
