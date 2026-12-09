'use strict';

const { ValidationError, ForbiddenError, NotFoundError } = require('../errors');
const { now, deepClone } = require('../util');

function registerPlanRoutes(router, app) {
  const plans = app.db.collections.plans;
  const recipes = app.db.collections.recipes;
  const challenges = app.db.collections.challenges;
  const members = app.db.collections.challengeMembers;

  router.get('/api/plans', async ctx => {
    const me = ctx.requireAuth();
    const list = plans.find(p => p.userId === me.id);
    list.sort((a, b) => b.createdAt - a.createdAt);
    return { items: list.map(deepClone), total: list.length };
  });

  router.post('/api/plans', async ctx => {
    const me = ctx.requireAuth();
    const body = ctx.jsonBody();
    const targetKcal = Number(body.targetKcal);
    if (!Number.isFinite(targetKcal) || targetKcal < 800 || targetKcal > 6000) {
      throw new ValidationError('目标热量需在 800-6000 之间');
    }
    const goal = body.goal || 'maintain';
    if (!['lose', 'maintain', 'gain'].includes(goal)) throw new ValidationError('目标类型不支持');
    const plan = plans.insert({
      userId: me.id,
      goal,
      targetKcal,
      protein: Number(body.protein) || Math.round(targetKcal * 0.3 / 4),
      carbs: Number(body.carbs) || Math.round(targetKcal * 0.4 / 4),
      fat: Number(body.fat) || Math.round(targetKcal * 0.3 / 9),
      mealsPerDay: body.mealsPerDay === 4 ? 4 : 3,
      note: String(body.note || '').slice(0, 500),
      active: true,
      createdAt: now()
    });
    return plan;
  });

  router.get('/api/plans/:id', async ctx => {
    const me = ctx.requireAuth();
    const plan = plans.requireById(ctx.params.id);
    if (plan.userId !== me.id) throw new ForbiddenError();
    return plan;
  });

  router.patch('/api/plans/:id', async ctx => {
    const me = ctx.requireAuth();
    const plan = plans.requireById(ctx.params.id);
    if (plan.userId !== me.id) throw new ForbiddenError();
    const body = ctx.jsonBody();
    const allowed = {};
    ['targetKcal', 'protein', 'carbs', 'fat', 'mealsPerDay', 'note', 'active', 'goal'].forEach(k => {
      if (body[k] !== undefined) allowed[k] = body[k];
    });
    return plans.update(plan.id, allowed);
  });

  router.delete('/api/plans/:id', async ctx => {
    const me = ctx.requireAuth();
    const plan = plans.requireById(ctx.params.id);
    if (plan.userId !== me.id) throw new ForbiddenError();
    plans.delete(plan.id);
    return { deleted: true };
  });

  router.get('/api/recipes', async ctx => {
    const me = ctx.requireAuth();
    const board = ctx.queryString('meal', '');
    let list = recipes.find(r => r.userId === me.id);
    if (board) list = list.filter(r => r.meal === board);
    list.sort((a, b) => b.createdAt - a.createdAt);
    const page = ctx.paging();
    return { items: list.slice(page.offset, page.offset + page.limit), total: list.length };
  });

  router.post('/api/recipes', async ctx => {
    const me = ctx.requireAuth();
    const body = ctx.jsonBody();
    const meal = body.meal || '早餐';
    if (!['早餐', '午餐', '晚餐', '加餐'].includes(meal)) throw new ValidationError('餐次不支持');
    return recipes.insert({
      userId: me.id,
      meal,
      name: String(body.name || '').slice(0, 100),
      desc: String(body.desc || '').slice(0, 300),
      kcal: Number(body.kcal) || 0,
      items: body.items || [],
      steps: body.steps || [],
      tags: body.tags || [],
      date: body.date || now(),
      done: false
    });
  });

  router.patch('/api/recipes/:id/done', async ctx => {
    const me = ctx.requireAuth();
    const recipe = recipes.requireById(ctx.params.id);
    if (recipe.userId !== me.id) throw new ForbiddenError();
    return recipes.update(recipe.id, { done: !recipe.done });
  });

  router.get('/api/challenges', async ctx => {
    const list = challenges.all().filter(c => !c.deleted);
    return {
      items: list.map(c => Object.assign(deepClone(c), {
        members: members.count(m => m.challengeId === c.id)
      }))
    };
  });

  router.post('/api/challenges/:id/join', async ctx => {
    const me = ctx.requireAuth();
    const challenge = challenges.findById(ctx.params.id);
    if (!challenge) throw new NotFoundError('挑战不存在');
    const existing = members.findOne(m => m.challengeId === challenge.id && m.userId === me.id);
    if (existing) return { joined: true };
    members.insert({ challengeId: challenge.id, userId: me.id, joinedAt: now(), progress: 0 });
    return { joined: true };
  });

  router.delete('/api/challenges/:id/join', async ctx => {
    const me = ctx.requireAuth();
    const removed = members.deleteWhere(m => m.challengeId === ctx.params.id && m.userId === me.id);
    return { joined: false, removed };
  });

  router.get('/api/challenges/:id/leaderboard', async ctx => {
    const list = members.find(m => m.challengeId === ctx.params.id);
    list.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    const users = app.db.collections.users;
    return {
      items: list.slice(0, 20).map(m => {
        const u = users.findById(m.userId);
        return { userId: m.userId, name: u ? u.username : '用户', progress: m.progress || 0 };
      })
    };
  });
}

module.exports = { registerPlanRoutes };
