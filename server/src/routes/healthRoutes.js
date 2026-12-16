'use strict';

const { ValidationError, ForbiddenError, NotFoundError } = require('../errors');
const { dateKey, now, deepClone } = require('../util');

function registerHealthRoutes(router, app) {
  const c = app.db.collections;

  function scope(ctx) {
    const me = ctx.requireAuth();
    return me.id;
  }

  router.get('/api/health/logs', async ctx => {
    const uid = scope(ctx);
    const type = ctx.queryString('type', 'meal');
    const from = ctx.queryString('from', '');
    const to = ctx.queryString('to', '');
    let list = c.mealLogs.find(r => r.userId === uid && r.type === type);
    if (from) list = list.filter(r => r.date >= from);
    if (to) list = list.filter(r => r.date <= to);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { items: list.map(deepClone), total: list.length };
  });

  router.post('/api/health/logs', async ctx => {
    const uid = scope(ctx);
    const body = ctx.jsonBody();
    const type = body.type || 'meal';
    if (!['meal', 'exercise'].includes(type)) throw new ValidationError('记录类型不支持');
    const date = body.date || dateKey();
    const record = c.mealLogs.insert({
      userId: uid,
      type,
      date,
      name: String(body.name || '').slice(0, 100),
      kcal: Number(body.kcal) || 0,
      protein: Number(body.protein) || 0,
      carbs: Number(body.carbs) || 0,
      fat: Number(body.fat) || 0,
      meta: body.meta || {}
    });
    return record;
  });

  router.delete('/api/health/logs/:id', async ctx => {
    const uid = scope(ctx);
    const record = c.mealLogs.requireById(ctx.params.id);
    if (record.userId !== uid) throw new ForbiddenError();
    c.mealLogs.delete(record.id);
    return { deleted: true };
  });

  router.get('/api/health/water', async ctx => {
    const uid = scope(ctx);
    const date = ctx.queryString('date', dateKey());
    const record = c.waterLogs.findOne(r => r.userId === uid && r.date === date);
    return { date, ml: record ? record.ml : 0 };
  });

  router.post('/api/health/water', async ctx => {
    const uid = scope(ctx);
    const body = ctx.jsonBody();
    const date = body.date || dateKey();
    const delta = Number(body.delta || body.ml || 0);
    if (!Number.isFinite(delta)) throw new ValidationError('饮水量必须为数字');
    const match = { userId: uid, date };
    const existing = c.waterLogs.findOne(match);
    const currentMl = Math.max(0, Number((existing || {}).ml) || 0);
    const record = c.waterLogs.upsert(match, {
      userId: uid,
      date,
      ml: Math.max(0, currentMl + delta)
    });
    return { date, ml: record.ml };
  });

  router.get('/api/health/weight', async ctx => {
    const uid = scope(ctx);
    let list = c.weightLogs.find(r => r.userId === uid);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { items: list.map(deepClone), total: list.length };
  });

  router.post('/api/health/weight', async ctx => {
    const uid = scope(ctx);
    const body = ctx.jsonBody();
    const date = body.date || dateKey();
    const kg = Number(body.kg);
    if (!Number.isFinite(kg) || kg <= 0) throw new ValidationError('体重必须为正数');
    c.weightLogs.deleteWhere(r => r.userId === uid && r.date === date);
    const record = c.weightLogs.insert({ userId: uid, date, kg, note: body.note || '', createdAt: now() });
    return record;
  });

  router.get('/api/health/summary', async ctx => {
    const uid = scope(ctx);
    const date = ctx.queryString('date', dateKey());
    const meals = c.mealLogs.find(r => r.userId === uid && r.date === date && r.type === 'meal');
    const exercises = c.mealLogs.find(r => r.userId === uid && r.date === date && r.type === 'exercise');
    const water = c.waterLogs.findOne(r => r.userId === uid && r.date === date);
    const weights = c.weightLogs.find(r => r.userId === uid).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return {
      date,
      intake: {
        kcal: sumField(meals, 'kcal'),
        protein: sumField(meals, 'protein'),
        carbs: sumField(meals, 'carbs'),
        fat: sumField(meals, 'fat')
      },
      burn: { kcal: sumField(exercises, 'kcal') },
      water: water ? water.ml : 0,
      weight: weights.length ? weights[weights.length - 1].kg : null,
      streaks: computeStreak(weights)
    };
  });
}

function sumField(list, field) {
  return (list || []).reduce((acc, r) => acc + (Number(r[field]) || 0), 0);
}

function computeStreak(logs) {
  const days = new Set((logs || []).map(r => r.date));
  let n = 0;
  const d = new Date();
  const key = x => x.toISOString().slice(0, 10);
  if (!days.has(key(d))) d.setDate(d.getDate() - 1);
  while (days.has(key(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

module.exports = { registerHealthRoutes, sumField, computeStreak };
