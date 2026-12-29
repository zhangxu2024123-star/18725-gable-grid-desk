'use strict';

// Public surface of the Gable & Grid core, as documented in TASK.md.
// Candidate code may add exports, but must not remove or change the meaning of
// these existing ones.
const { createDesk, Desk, dollars } = require('./desk.cjs');
const { JsonStore, parseDocument } = require('./store.cjs');
const { AppError, HTTP_STATUS, statusFor } = require('./errors.cjs');
const { TEMPLATES, PAPER_STOCKS, getTemplate, templateList, priceJob } = require('./catalog.cjs');
const time = require('./time.cjs');

module.exports = {
  createDesk,
  Desk,
  dollars,
  JsonStore,
  parseDocument,
  AppError,
  HTTP_STATUS,
  statusFor,
  TEMPLATES,
  PAPER_STOCKS,
  getTemplate,
  templateList,
  priceJob,
  time,
};
