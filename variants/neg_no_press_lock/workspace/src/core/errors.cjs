'use strict';

/**
 * AppError - the single error shape thrown by the Gable & Grid core and mapped
 * to HTTP status codes by the server. `code` is stable and machine-readable;
 * `message` is a human sentence that the renderer may show to the operator.
 */
class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details === undefined ? null : details;
  }
}

const HTTP_STATUS = Object.freeze({
  VALIDATION: 400,
  UNKNOWN_TEMPLATE: 400,
  UNKNOWN_JOB: 404,
  JOB_UNAVAILABLE: 409,
  JOB_MISMATCH: 422,
  RUSH_MISMATCH: 422,
  IDEMPOTENCY_CONFLICT: 409,
  UNKNOWN_BATCH: 404,
  ILLEGAL_TRANSITION: 409,
  INSUFFICIENT_STOCK: 409,
  CONFLICT: 409,
  NOTHING_TO_UNDO: 409,
  UNDO_NOT_POSSIBLE: 409,
  CLOCK_REGRESSION: 409,
  ORDER_EXISTS: 409,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  PAYLOAD_TOO_LARGE: 413,
  STORE_CORRUPT: 500,
  INTERNAL: 500,
});

function statusFor(code) {
  return HTTP_STATUS[code] || 500;
}

module.exports = { AppError, HTTP_STATUS, statusFor };
