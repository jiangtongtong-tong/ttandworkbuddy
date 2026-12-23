'use strict';

class AppError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = this.constructor.name;
    this.status = status || 500;
    this.code = code || 'INTERNAL_ERROR';
    this.details = details || null;
    this.expose = this.status < 500;
    if (Error.captureStackTrace) Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    const out = { error: { code: this.code, message: this.message } };
    if (this.details && this.expose) out.error.details = this.details;
    return out;
  }
}

class BadRequestError extends AppError {
  constructor(message, details) { super(message || '请求参数有误', 400, 'BAD_REQUEST', details); }
}
class UnauthorizedError extends AppError {
  constructor(message) { super(message || '需要先登录', 401, 'UNAUTHORIZED'); }
}
class ForbiddenError extends AppError {
  constructor(message) { super(message || '没有权限执行此操作', 403, 'FORBIDDEN'); }
}
class NotFoundError extends AppError {
  constructor(message) { super(message || '资源不存在', 404, 'NOT_FOUND'); }
}
class ConflictError extends AppError {
  constructor(message, details) { super(message || '资源冲突', 409, 'CONFLICT', details); }
}
class PayloadTooLargeError extends AppError {
  constructor(message) { super(message || '请求体过大', 413, 'PAYLOAD_TOO_LARGE'); }
}
class UnsupportedMediaError extends AppError {
  constructor(message) { super(message || '不支持的内容类型', 415, 'UNSUPPORTED_MEDIA_TYPE'); }
}
class TooManyRequestsError extends AppError {
  constructor(message, retryAfter) {
    super(message || '请求过于频繁', 429, 'TOO_MANY_REQUESTS');
    this.retryAfter = retryAfter || 0;
  }
}
class ValidationError extends BadRequestError {
  constructor(message, details) { super(message || '输入校验失败', details); this.code = 'VALIDATION_ERROR'; }
}

const ERROR_MAP = {
  BAD_REQUEST: BadRequestError,
  UNAUTHORIZED: UnauthorizedError,
  FORBIDDEN: ForbiddenError,
  NOT_FOUND: NotFoundError,
  CONFLICT: ConflictError,
  PAYLOAD_TOO_LARGE: PayloadTooLargeError,
  UNSUPPORTED_MEDIA_TYPE: UnsupportedMediaError,
  TOO_MANY_REQUESTS: TooManyRequestsError,
  VALIDATION_ERROR: ValidationError
};

function normalizeError(err) {
  if (err instanceof AppError) return err;
  if (err && err.code === 'ENOENT') return new NotFoundError('文件不存在');
  if (err && err.code === 'EACCES') return new ForbiddenError('无文件访问权限');
  if (err && err.type === 'entity.too.large') return new PayloadTooLargeError();
  if (err instanceof SyntaxError && err.status === 400) return new BadRequestError('JSON 解析失败');
  return new AppError('服务器内部错误', 500, 'INTERNAL_ERROR');
}

function isOperational(err) {
  return err instanceof AppError && err.status < 500;
}

module.exports = {
  AppError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  PayloadTooLargeError,
  UnsupportedMediaError,
  TooManyRequestsError,
  ValidationError,
  ERROR_MAP,
  normalizeError,
  isOperational
};
