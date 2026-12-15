import { normalizeGenZVietnamese } from './intentService.js';
import { formatVND } from './pricingService.js';

const normalize = text => normalizeGenZVietnamese(text || '').replace(/[^a-z0-9]+/g, ' ').trim();
const contains = (text, phrase) => Boolean(phrase && (' ' + text + ' ').includes(' ' + phrase + ' '));
const numbers = { mot: 1, hai: 2, ba: 3, bon: 4, one: 1, two: 2, three: 3, four: 4 };
const flavorKey = value => {
  const key = normalize(value).replace(/^(?:bap rang|bap|popcorn)\s+(?:vi\s+)?/, '');
  return /^(?:vi )?(?:man|salty|salted)$/.test(key) ? 'man' : key;
};

const genericPopcorn = '(?:bap(?: rang)?|popcorn)';
const genericDrink = '(?:nuoc(?: ngot)?|soft drinks?|drinks?|sodas?)';
const genericPair = new RegExp('^(?:combos? )?' + genericPopcorn + ' (?:(?:va|and|with) )?' + genericDrink + '(?: combos?)?$');
const genericByKind = {
  POPCORN: new RegExp('^' + genericPopcorn + '$'),
  DRINK: new RegExp('^' + genericDrink + '$'),
};

export function concessionRequirements(text, semantic = [], inventory = []) {
  const requirements = semantic.map(requirement => {
    const {kind, detail, ...rest} = requirement;
    const label = normalize(detail);
    const generic = genericByKind[kind]?.test(label) || genericByKind[kind] && genericPair.test(label);
    // A component category identifies what must be present, without specifying
    // a flavour, size or SKU within that category.
    return generic ? {kind,...rest} : requirement;
  });
  if (/\b(?:popcorn|bap rang)\s+(?:and|va|with)\s+(?:drinks?|sodas?|nuoc)\b/.test(text) ||
      /\bcombo\s+bap(?:\s+rang)?\s+(?:(?:va|and|with)\s+)?nuoc\b/.test(text)) {
    for (const kind of ['POPCORN','DRINK']) {
      if (!requirements.some(requirement=>requirement.kind===kind)) requirements.push({kind,quantity:1});
    }
  }
  const drink = text.match(/\b(\d+|mot|hai|ba|bon|one|two|three|four)\s*(?:ly |chai |lon |cups? (?:of )?)?(?:nuoc|drinks?|sodas?)\b/);
  const salted = /\b(?:vi man|bap (?:rang )?man|salted popcorn|salty popcorn)\b/.test(text);
  if (drink) requirements.push({ kind: 'DRINK', quantity: Number(drink[1]) || numbers[drink[1]] });
  if (salted) requirements.push({ kind: 'POPCORN', detail: 'mặn' });
  if (!/\b(?:khong|tru|without|except|avoid)\b/.test(text)) {
    for (const item of inventory) {
      for (const { kind, flavor, size, options = [] } of item.components || []) {
        for (const detail of [flavor, size, ...options].filter(Boolean)) {
          if (contains(normalize(text), normalize(detail)) &&
              !requirements.some(row => row.kind === kind && flavorKey(row.detail) === flavorKey(detail))) {
            requirements.push({ kind, detail });
          }
        }
      }
    }
  }
  return requirements;
}

export function matchesConcession(item, requirements) {
  return requirements.every(({ kind, quantity, detail }) => {
    const matching = (item.components || []).filter(component => component.kind === kind &&
      (!detail || [component.name, component.flavor, component.size, ...(component.options || [])]
        .some(value => contains(flavorKey(value), flavorKey(detail)))));
    return matching.reduce((count, component) => count + component.quantity, 0) >= (quantity || 1);
  });
}

export function describeConcession(item) {
  const components = (item.components || []).map(component => [
    component.quantity + ' × ' + component.name,
    component.flavor && 'vị ' + component.flavor,
    component.size && 'cỡ ' + component.size,
    component.options?.length ? 'tùy chọn ' + component.options.join(', ') : '',
  ].filter(Boolean).join(' · '));
  const detail = components.length ? components.join('; ') : item.description
    ? 'mô tả: ' + item.description : 'chưa có dữ liệu thành phần';
  return item.name + ': ' + formatVND(item.price) + ' · ' + detail;
}
