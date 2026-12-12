import { normalizeGenZVietnamese } from './intentService.js';
import { describeConcession, matchesConcession } from './concessionQuery.js';
import { formatVND } from './pricingService.js';

const kinds = ['POPCORN', 'DRINK'];
const names = { POPCORN: 'bắp', DRINK: 'nước' };
const words = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
const count = '(\\d{1,2}|' + Object.keys(words).join('|') + ')';
const item = '(bap(?: rang)?|nuoc(?: ngot)?|soda)';
// Checkout applies the selected Caramel flavor per unit of POPCORN or COMBO.
const caramelSurcharge = 5000;
const isCaramel = detail => /\bcaramel\b/.test(normalizeGenZVietnamese(detail));

export function excludesPopcorn(message) {
  return /\b(?:khong|dung)\s+(?:lay |them |mua |kem )?bap\b/.test(normalizeGenZVietnamese(message));
}

export function readVisitFoodNeeds(message, requirements) {
  const text = normalizeGenZVietnamese(message);
  const guestMarker = /\b(?:moi (?:nguoi|khach|ban|dua)|nguoi nao cung|tren moi nguoi)\b|\/\s*nguoi\b/;
  const markers = /\b(?:moi (?:nguoi|khach|ban|dua)|nguoi nao cung|tren moi nguoi|ca nhom|tong cong|tong so|(?:an|dung|chia) chung|chung)\b/g;
  const sharedSuffix = /^\s+(?:(?:an|dung|chia|de|cho)\s+)?(?:chung|ca nhom)\b/;
  const guestSuffix = /^\s*(?:\/\s*nguoi\b|\s+(?:(?:cho|tren)\s+)?moi (?:nguoi|khach|ban|dua)\b)/;
  const pattern = new RegExp('\\b'+count+'\\s*(?:phan |hop |ly |chai |lon |coc )?'+item+'\\b','g');
  const amounts = new Map();
  for (const match of text.matchAll(pattern)) {
    const [mention, amount, product] = match;
    const kind = product.startsWith('bap') ? 'POPCORN' : 'DRINK';
    const prefix=text.slice(0,match.index);
    const marker=[...prefix.matchAll(markers)].at(-1);
    const suffix = text.slice(match.index+mention.length);
    const explicitGuest=guestMarker.test(marker?.[0]||'') &&
      /^\s*(?:(?:lay|dung|goi|co)\s+)?$/.test(prefix.slice(marker.index+marker[0].length));
    const groupSummary=explicitGuest && /^\s+cho ca nhom\b/.test(suffix);
    const perGuest = (groupSummary || !sharedSuffix.test(suffix)) &&
      (guestMarker.test(marker?.[0] || '') || guestSuffix.test(suffix));
    const previous = amounts.get(kind);
    const quantity = previous && (previous.perGuest!==perGuest || previous.quantity==null)
      ? null : (previous?.quantity || 0) + (words[amount] ?? Number(amount));
    amounts.set(kind,{quantity,perGuest});
  }
  const sharedPopcorn = /\b(?:chung\s+(?:(?:phan|hop)\s+)?bap|bap(?: rang)?\s+(?:(?:an|dung|chia|de|cho)\s+)?(?:chung|ca nhom))\b/.test(text);
  if (!guestMarker.test(text) && !amounts.size && !sharedPopcorn) return [];
  return kinds.flatMap(kind => {
    if (kind==='POPCORN' && excludesPopcorn(text)) return [];
    const mentioned = kind === 'POPCORN' ? /\bbap\b/.test(text) : /\b(?:nuoc|soda)\b/.test(text);
    if (!mentioned) return [];
    const wantsCaramel=kind==='POPCORN' && text.split(/[,;.!?]/).some(clause=>
      /\b(?:bap|vi|chon|lay)\b[^,.!?]*\bcaramel\b/.test(clause) &&
      !/\b(?:khong|dung|tru)\b[^,.!?]*\bcaramel\b|\b(?:hoac|hay)\b/.test(clause));
    const details = [...new Set(requirements.filter(row=>row.kind===kind&&row.detail &&
      (wantsCaramel || kind!=='POPCORN' || !isCaramel(row.detail))).map(row=>row.detail))];
    if (wantsCaramel && !details.some(isCaramel)) details.push('caramel');
    const shared = kind === 'POPCORN' && sharedPopcorn;
    return [{kind, ...(amounts.get(kind) || {quantity:null,perGuest:!shared && guestMarker.test(text)}), details}];
  });
}

export function readVisitFoodEdits(text) {
  return text.split(/[,;.!?]|\bva\s+(?=(?:them|bot|giam|bo|khong lay)\b)/).flatMap(clause => {
    const edit = /\b(them|bot|giam|bo|khong lay)\s+(?:(?:het|tat ca)\s+)?/.exec(clause);
    if (!edit || /\b(?:dung|khong(?: muon| can)?)\s*$/.test(clause.slice(0,edit.index))) return [];
    const tail=clause.slice(edit.index+edit[0].length);
    const counted=readVisitFoodNeeds(clause,[]).filter(need=>need.quantity!=null);
    const direction=edit[1]==='them' ? 1 : -1;
    if (counted.length) return counted.map(need=>({...need,direction}));
    const target=/^(?:(?:phan|hop|ly|chai|lon|coc)\s+)?(bap|nuoc|soda)\b/.exec(tail)?.[1];
    if (!target) return [];
    return [{kind:target==='bap'?'POPCORN':'DRINK',direction,
      removeAll:['bo','khong lay'].includes(edit[1])}];
  });
}

export function reviseVisitFoodNeeds(needs, edits, party) {
  const basket=new Map(needs.map(need=>[need.kind,need]));
  for (const edit of edits) {
    if (edit.removeAll) {
      basket.delete(edit.kind);
      continue;
    }
    const previous=basket.get(edit.kind);
    if (edit.quantity==null || (previous && previous.quantity==null)) return null;
    const perGuest=previous ? previous.perGuest===edit.perGuest && previous.perGuest : edit.perGuest;
    const units=row=>row ? row.quantity*(row.perGuest && !perGuest ? party : 1) : 0;
    const quantity=units(previous)+edit.direction*units(edit);
    if (!Number.isSafeInteger(quantity)) return null;
    if (quantity<=0) basket.delete(edit.kind);
    else basket.set(edit.kind,{kind:edit.kind,quantity,perGuest,details:previous?.details||[]});
  }
  return [...basket.values()];
}

export function quoteVisitBasket(inventory, needs, party, requiredCombo = null) {
  const requested = kinds.map(kind=>{
    const need = needs.find(row=>row.kind===kind);
    if (!need) return {kind, quantity:0, details:[]};
    return {...need, quantity:need.quantity==null?null:need.quantity*(need.perGuest?party:1)};
  });
  if (requested.some(row=>!Number.isSafeInteger(row.quantity)||row.quantity<0||row.quantity>64)) {
    return {state:'MISSING_QUANTITY',requested};
  }
  const limits = requested.map(row=>row.quantity);
  const hasCaramel = requested.some(row=>row.kind==='POPCORN' && row.quantity>0 && row.details.some(isCaramel));
  const requiredQuantity = requiredCombo?.quantity || 0;
  let states = new Map([['0,0,0',{counts:[0,0],combos:0,price:0,lines:[]}]]);
  for (const product of inventory) {
    const category = String(product.category || '').toUpperCase();
    if (product.isActive===false || ![...kinds,'COMBO'].includes(category) ||
        !Number.isSafeInteger(product.price) || product.price<0) continue;
    const surcharge = hasCaramel && category!=='DRINK' ? caramelSurcharge : 0;
    const units = requested.map(({kind,details})=>{
      if (category===kind) {
        return details.every(detail=>matchesConcession({components:[{kind,quantity:1,name:product.name}]},[{kind,detail}]))?1:0;
      }
      return category==='COMBO'?(product.components||[]).reduce((sum,component)=>sum+
        (component.kind===kind && Number.isSafeInteger(component.quantity) && component.quantity>0 &&
          details.every(detail=>matchesConcession({components:[{
            ...component,options:kind==='POPCORN' && isCaramel(detail) ? component.options : [],
          }]},[{kind,detail}]))?
          component.quantity:0),0):0;
    });
    const isRequiredCombo = category === 'COMBO' && requiredQuantity > 0 &&
      (!requiredCombo.id || String(product._id) === requiredCombo.id);
    if (requiredQuantity && category === 'COMBO' && !isRequiredCombo) continue;
    if (!isRequiredCombo && !units.some((unit,index)=>unit>0&&limits[index]>0)) continue;
    // A combo with no known components cannot satisfy a requested serving.
    if (isRequiredCombo && !units.some(unit=>unit>0)) continue;
    const usefulQuantity = isRequiredCombo ? requiredQuantity :
      Math.max(...units.map((unit,index)=>unit>0?Math.ceil(limits[index]/unit):0));
    const max = Math.min(product.stock ?? Infinity, usefulQuantity);
    const next = new Map(states);
    for (const state of states.values()) {
      for (let quantity=1;quantity<=max;quantity++) {
        const counts=state.counts.map((value,index)=>Math.min(limits[index],value+quantity*units[index]));
        const combos=state.combos+(isRequiredCombo?quantity:0);
        if (combos>requiredQuantity) continue;
        const key=[...counts,combos].join(',');
        const price=state.price+quantity*(product.price+surcharge);
        if ((next.get(key)?.price??Infinity)<=price) continue;
        next.set(key,{counts,combos,price,lines:[...state.lines,{product,quantity,...(surcharge && {surcharge})}]});
      }
    }
    states=next;
  }
  const basket=states.get([...limits,requiredQuantity].join(','));
  return basket?.lines.length?{state:'QUOTED',...basket,requested}:{state:'UNAVAILABLE',requested};
}

export function describeVisitNeeds(requested) {
  const needs=requested.filter(row=>row.quantity>0).map(row=>row.quantity+' '+names[row.kind]).join(', ');
  return 'Nhu cầu cả nhóm: '+needs+'.';
}

export function describeVisitBasket(basket) {
  return describeVisitNeeds(basket.requested)+'\n'+basket.lines.map(({product,quantity,surcharge=0})=>{
    const description = product.category==='COMBO'?describeConcession(product):product.name+': '+formatVND(product.price);
    const extra=surcharge ? ' (phụ thu Caramel '+formatVND(surcharge)+'/món)' : '';
    return quantity+' × '+description+extra+' → '+formatVND(quantity*(product.price+surcharge));
  }).join('\n');
}
