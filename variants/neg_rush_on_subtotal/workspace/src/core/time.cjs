'use strict';

/**
 * Deterministic clock helpers.
 *
 * Every timestamp the core accepts is a "local shop time" written without a
 * zone suffix: `YYYY-MM-DDTHH:mm` (seconds `.sss` optional). It is converted
 * with Date.UTC into a plain epoch-millisecond number. Using UTC arithmetic
 * only means the result is identical on every host, whatever its own timezone.
 */
const { AppError } = require('./errors.cjs');

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Format epoch ms as `YYYY-MM-DDTHH:mm` in shop-local time. */
function formatLocal(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/**
 * Parse a shop-local timestamp to epoch ms. Empty/absent -> null; anything
 * malformed or not a real calendar date -> AppError('VALIDATION').
 */
function parseLocal(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const name = field || 'timestamp';
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION', `${name} must be a timestamp string such as 2027-03-05T09:30.`);
  }
  const m = LOCAL_RE.exec(value);
  if (!m) {
    throw new AppError('VALIDATION', `${name} must look like YYYY-MM-DDTHH:mm (optionally :ss or .sss).`);
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const s = m[6] === undefined ? 0 : Number(m[6]);
  const frac = m[7] === undefined ? '0' : m[7].padEnd(3, '0');
  const ms = Number(frac);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) {
    throw new AppError('VALIDATION', `${name} is not a valid shop-local date/time.`);
  }
  const epoch = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  const check = new Date(epoch);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new AppError('VALIDATION', `${name} is not a real calendar date.`);
  }
  return epoch;
}

/** 1 = Monday ... 7 = Sunday (pure UTC arithmetic, no host timezone). */
function weekday(epochMs) {
  const day = new Date(epochMs).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Shop-local date key `YYYY-MM-DD` for an epoch ms value. */
function dateKey(epochMs) {
  return formatLocal(epochMs).slice(0, 10);
}

module.exports = { LOCAL_RE, formatLocal, parseLocal, weekday, dateKey };
