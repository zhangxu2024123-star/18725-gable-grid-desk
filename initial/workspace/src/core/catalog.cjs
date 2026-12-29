'use strict';

/**
 * Gable & Grid print catalogue.
 *
 * All prices are integer USD cents. Quantity tiers are *unit* prices per job,
 * listed in ascending order of `minQty`; the applicable tier is the one with
 * the highest `minQty` that is <= quantity.
 */
const { AppError } = require('./errors.cjs');

const PAPER_STOCKS = Object.freeze(['cotton-rag', 'recycled-kraft', 'linen-ivory', 'speckled-buff']);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

const TEMPLATES = deepFreeze([
  {
    id: 'postcard',
    name: 'Postcard',
    finish: 'Letterpress on cotton rag, deckled edge',
    sheetsPerBatch: 4,
    baseSheetCents: 7400,
    tiers: [
      { minQty: 1, unitCents: 310 },
      { minQty: 50, unitCents: 270 },
      { minQty: 100, unitCents: 235 },
    ],
    maxQty: 2000,
  },
  {
    id: 'broadsheet',
    name: 'Broadsheet',
    finish: 'Two-colour broadside on recycled kraft',
    sheetsPerBatch: 6,
    baseSheetCents: 10800,
    tiers: [
      { minQty: 1, unitCents: 520 },
      { minQty: 75, unitCents: 465 },
      { minQty: 150, unitCents: 410 },
    ],
    maxQty: 3000,
  },
  {
    id: 'bookmark',
    name: 'Bookmark',
    finish: 'Die-cut bookmark on linen ivory',
    sheetsPerBatch: 3,
    baseSheetCents: 4800,
    tiers: [
      { minQty: 1, unitCents: 175 },
      { minQty: 40, unitCents: 150 },
      { minQty: 120, unitCents: 125 },
    ],
    maxQty: 5000,
  },
]);

const byId = new Map(TEMPLATES.map((t) => [t.id, t]));

function getTemplate(id) {
  return typeof id === 'string' ? byId.get(id) || null : null;
}

function templateList() {
  return TEMPLATES.map((t) => JSON.parse(JSON.stringify(t)));
}

/**
 * Price of a print job: base sheet cost plus (unit price from the tier table
 * x quantity). Unknown templates or out-of-range quantities are validation
 * failures, never silent zero prices.
 */
function priceJob({ templateId, quantity } = {}) {
  const template = getTemplate(templateId);
  if (!template) {
    throw new AppError('UNKNOWN_TEMPLATE', `No print template with id "${String(templateId)}".`);
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > template.maxQty) {
    throw new AppError('VALIDATION', `Quantity for ${template.name} must be a whole number from 1 to ${template.maxQty}.`);
  }
  let tier = template.tiers[0];
  for (const candidate of template.tiers) {
    if (quantity >= candidate.minQty) tier = candidate;
  }
  return {
    templateId: template.id,
    quantity,
    tierMinQty: tier.minQty,
    unitCents: tier.unitCents,
    baseSheetCents: template.baseSheetCents,
    unitTotalCents: unitCentsMul(tier.unitCents, quantity),
    totalCents: template.baseSheetCents + unitCentsMul(tier.unitCents, quantity),
  };
}

function unitCentsMul(unitCents, quantity) {
  return unitCents * quantity;
}

module.exports = { TEMPLATES, PAPER_STOCKS, getTemplate, templateList, priceJob, deepFreeze };
