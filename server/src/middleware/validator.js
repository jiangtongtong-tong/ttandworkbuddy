'use strict';

const { ValidationError } = require('../errors');
const { isPlainObject } = require('../util');

function validate(schema) {
  return async function validator(ctx, next) {
    const errors = [];
    const source = Object.assign({}, ctx.body || {}, Object.fromEntries(ctx.query.entries()), ctx.params);
    const cleaned = {};
    for (const [field, rules] of Object.entries(schema)) {
      const value = source[field];
      const result = applyRules(field, value, rules, errors);
      if (result !== undefined) cleaned[field] = result;
    }
    if (errors.length) throw new ValidationError('输入校验失败', errors);
    ctx.state.validated = cleaned;
    return next();
  };
}

function applyRules(field, value, rules, errors) {
  const list = Array.isArray(rules) ? rules : [rules];
  let current = value;
  for (const rule of list) {
    if (typeof rule === 'function') {
      current = rule(current, field, errors);
      continue;
    }
    if (!rule || typeof rule !== 'object') continue;
    if (rule.required && (current == null || current === '')) {
      errors.push({ field, message: '必填' });
      return undefined;
    }
    if (current == null || current === '') {
      if (rule.default !== undefined) return rule.default;
      return undefined;
    }
    if (rule.type === 'string') {
      current = String(current);
      if (rule.trim !== false) current = current.trim();
      if (rule.minLength != null && current.length < rule.minLength) errors.push({ field, message: '长度不足' });
      if (rule.maxLength != null && current.length > rule.maxLength) errors.push({ field, message: '长度超限' });
      if (rule.pattern && !rule.pattern.test(current)) errors.push({ field, message: '格式不正确' });
      if (rule.enum && !rule.enum.includes(current)) errors.push({ field, message: '取值不在允许范围内' });
    } else if (rule.type === 'number') {
      const n = Number(current);
      if (!Number.isFinite(n)) { errors.push({ field, message: '必须是数字' }); return undefined; }
      current = n;
      if (rule.integer && !Number.isInteger(n)) errors.push({ field, message: '必须是整数' });
      if (rule.min != null && n < rule.min) errors.push({ field, message: '小于最小值' });
      if (rule.max != null && n > rule.max) errors.push({ field, message: '大于最大值' });
    } else if (rule.type === 'boolean') {
      current = current === true || current === 'true' || current === 1 || current === '1';
    } else if (rule.type === 'array') {
      if (!Array.isArray(current)) { errors.push({ field, message: '必须是数组' }); return undefined; }
      if (rule.maxItems != null && current.length > rule.maxItems) errors.push({ field, message: '元素过多' });
      if (rule.itemType === 'string') current = current.map(String);
    } else if (rule.type === 'object') {
      if (!isPlainObject(current)) { errors.push({ field, message: '必须是对象' }); return undefined; }
    }
    if (rule.custom) {
      const msg = rule.custom(current);
      if (msg) errors.push({ field, message: msg });
    }
  }
  return current;
}

const rules = {
  required: { required: true },
  str: (min, max) => ({ type: 'string', minLength: min, maxLength: max }),
  num: (min, max) => ({ type: 'number', min, max }),
  int: (min, max) => ({ type: 'number', integer: true, min, max }),
  bool: { type: 'boolean' },
  oneOf: values => ({ type: 'string', enum: values })
};

module.exports = { validate, applyRules, rules };
