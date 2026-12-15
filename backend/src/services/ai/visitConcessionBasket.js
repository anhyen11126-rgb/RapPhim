import { normalizeGenZVietnamese } from './intentService.js';
import { describeConcession, matchesConcession } from './concessionQuery.js';
import { formatVND } from './pricingService.js';

const kinds = ['POPCORN', 'DRINK'];
const names = { POPCORN: 'bắp', DRINK: 'nước' };
const words = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
const count = '(\\d{1,2}|' + Object.keys(words).join('|') + ')';
const item = '(bap(?: rang)?|nuoc(?: ngot)?|soda)';
const drinkMeasure = '(?:ly|coc|chai|lon|cups?|bottles?|cans?)';
// Checkout applies the selected Caramel flavor per unit of POPCORN or COMBO.
const caramelSurcharge = 5000;
const isCaramel = detail => /\bcaramel\b/.test(normalizeGenZVietnamese(detail));
const countedProduct = '(?:bap(?: rang)?|popcorn|nuoc(?: ngot)?|drinks?|soda|'+drinkMeasure+')';
const productCategory = word=>/^(?:bap|popcorn)/.test(word)?'POPCORN':'DRINK';

export function excludesPopcorn(message) {
  return /\b(?:khong|dung)\s+(?:lay |them |mua |kem )?bap\b/.test(normalizeGenZVietnamese(message));
}

export function readVisitFoodNeeds(message, requirements) {
  return readFoodNeeds(normalizeGenZVietnamese(message),requirements,false);
}

function readFoodNeeds(text, requirements, measuredDrinks) {
  const guestMarker = /\b(?:moi (?:nguoi|khach|ban|dua)|nguoi nao cung|tren moi nguoi)\b|\/\s*nguoi\b/;
  const markers = /\b(?:moi (?:nguoi|khach|ban|dua)|nguoi nao cung|tren moi nguoi|ca nhom|tong cong|tong so|(?:an|dung|chia) chung|chung)\b/g;
  const sharedSuffix = /^\s+(?:(?:an|dung|chia|de|cho)\s+)?(?:chung|ca nhom)\b/;
  const guestSuffix = /^\s*(?:\/\s*nguoi\b|\s+(?:(?:cho|tren)\s+)?moi (?:nguoi|khach|ban|dua)\b)/;
  const productPattern = measuredDrinks ? '(?:'+item+'|'+drinkMeasure+'|popcorn|drinks?)' : item;
  const pattern = new RegExp('\\b'+count+'\\s*(?:phan |hop |ly |chai |lon |coc )?'+productPattern+'\\b','g');
  const amounts = new Map();
  for (const match of text.matchAll(pattern)) {
    const [mention, amount, product] = match;
    const kind = /^(?:bap|popcorn)/.test(product) ? 'POPCORN' : 'DRINK';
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
    if (!mentioned && !amounts.has(kind)) return [];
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

// An outer count describes complete servings. Counts within the description
// describe one serving and must not be mistaken for the order quantity.
export function readServingOrder(message, requirements = []) {
  const text = normalizeGenZVietnamese(message);
  const order = new RegExp('\\b(?:lay|them|mua|du tru (?:cho)?|order|add|get|budget for)\\s+(?:them\\s+)?(?:(?:dung|exactly)\\s+)?'+count+
    '\\s+(?:phan|servings?|sets?|combos?)\\s+(?:giong nhau,?\\s+)?(?:(?:loai|gom|moi phan (?:co|gom)|with|of|each with)\\s+)?(?='+count+'\\s+)').exec(text);
  if (!order || /\b(?:khong|dung|chua|do not|not)\s*$/.test(text.slice(0,order.index))) return null;
  let description = text.slice(order.index+order[0].length).split(/[,;.!?]/,1)[0];
  // Common English numbers are accepted by the same component grammar.
  description = description.replace(/\b(?:one|two|three|four|five)\b/g,word=>({one:'1',two:'2',three:'3',four:'4',five:'5'})[word]);
  const components = readFoodNeeds(description,requirements,true);
  const quantity = words[order[1]] ?? Number(order[1]);
  if (!(quantity>0) || components.length<2 || components.some(row=>!row.quantity || row.perGuest)) return null;
  return {quantity,needs:components.map(row=>({...row,quantity:row.quantity*quantity}))};
}

// A standalone concession estimate uses product lines. Edits to singles can
// never remove the components bundled in a selected combo.
export function resolveConcessionDraft(message, inventory, previous, language='vi') {
  const text=normalizeGenZVietnamese(message);
  const english=language==='en';
  const standalone=/\b(?:khong (?:tinh|gom) ve|(?:bo|de|gat) (?:phan |chuyen )?ve (?:qua mot ben|sang mot ben)|chua (?:ban|tinh) (?:toi |den )?ve|chi (?:(?:tinh|du toan|du tru) )?(?:bap nuoc|(?:quay )?do an)|without tickets|snacks only)\b/.test(text);
  const order=standalone && readServingOrder(text);
  const active=inventory.filter(row=>row.isActive!==false && Number.isSafeInteger(row.price) && row.price>=0);
  const basketOnly=standalone || /\b(?:tinh|du tru|du toan|budget|quote|lay|mua|them|bot|giam|add|remove)\b/.test(text) &&
    !/\b(?:ve|suat|ghe|tickets?|screenings?|seats?)\b/.test(text);
  const namedOrders=basketOnly ? active.filter(row=>row.category==='COMBO').flatMap(product=>{
    const name=normalizeGenZVietnamese(product.name.split(/\s*\(/,1)[0]).replace(/[^a-z0-9 ]/g,' ').trim();
    const match=name && new RegExp('\\b'+count+'\\s+(?:phan\\s+)?'+name+'\\b').exec(text);
    const negated=match && /\b(?:khong|dung|chua|no|do not)\s+(?:lay |mua |tinh |them |add |buy |include )?$/.test(text.slice(0,match.index));
    const operation=match && /\b(them|tang|bot|giam|bo|add|remove)\s+(?:dung\s+)?$/.exec(text.slice(0,match.index))?.[1];
    const delta=operation && (['them','tang','add'].includes(operation)?1:-1);
    return match && !negated ? [{id:String(product._id),quantity:words[match[1]]??Number(match[1]),delta}] : [];
  }) : [];
  const inquiry=readMenuInquiry(text,inventory.filter(product=>product.category==='COMBO'));
  const comparingSingles=inquiry && /\b(?:mua rieng|mon le|buy separately|individual items)\b/.test(text) &&
    /\b(?:it tien hon|re hon|tiet kiem|cheaper|less expensive)\b/.test(text);
  const editable=previous && /\b(?:le|separate|individual)\b/.test(text) &&
    new RegExp('\\b(them|tang|gach|bot|giam|bo|add|remove)\\s+(?:le\\s+)?(?:dung\\s+)?'+count+
      '\\s+(?:(?:phan|hop|ly|chai|lon)\\s+)?('+countedProduct+')\\b').exec(text);
  const standaloneLine='(?:mon\\s+)?('+countedProduct+')\\s+(?:(?:mua )?le(?: (?:vua|moi) them)?|(?:vua|moi) them)';
  const replacementTarget=count+'\\s+(?:(?:phan|hop|ly|chai|lon)\\s+)?('+countedProduct+')\\b';
  const replacement=previous && (
    new RegExp('\\b(?:doi|thay|replace|swap)\\s+'+standaloneLine+'\\s+(?:sang|bang|thanh|with|for)\\s+'+replacementTarget).exec(text) ||
    new RegExp('\\b'+standaloneLine+'\\s+(?:doi|thay)\\s+(?:sang|bang)\\s+'+replacementTarget).exec(text)
  );
  const optionInquiry=previous && /\b(?:phoi|tron|mix|different)\b/.test(text) &&
    /\b(?:vi nuoc|flavou?rs?|drinks?)\b/.test(text) && /\b(?:hoi|menu|can|confirm)\b/.test(text);
  if(optionInquiry) return {reply:english?'The catalogue lists available drink options. It does not verify that two flavours can be mixed in one combo. Your estimate stays the same.' :
    'Danh mục có tùy chọn nước nhưng chưa xác minh được cách phối hai vị trong cùng một phần. Bạn có thể hỏi quầy. Mình giữ nguyên dự trù.'};
  const recap=previous?.length && /\b(?:nhac|doc|tom tat|xem|review|recap|remind)\b/.test(text) &&
    /\b(?:gio (?:bap nuoc|do an|combo)|(?:snack|concession) (?:basket|order))\b/.test(text);
  if (!order && !namedOrders.length && !comparingSingles && !editable && !replacement && !recap) return null;
  if (comparingSingles) {
    const named=inquiry.matches.find(item=>(' '+text+' ').includes(' '+normalizeGenZVietnamese(item.name.split(/\s*\(/,1)[0])+' '));
    const combo=named || (inquiry.matches.length===1 ? inquiry.matches[0] : null);
    const singles=quoteVisitBasket(active.filter(item=>item.category!=='COMBO'),inquiry.needs,null,null,{exact:true});
    if (!combo || singles.state!=='QUOTED') return {reply:'Mình chưa xác minh được cả hai phương án để so giá.'};
    const difference=combo.price-singles.price;
    return {reply:combo.name+' '+formatVND(combo.price)+'; mua lẻ '+formatVND(singles.price)+'. '+
      (difference===0?'Hai phương án bằng giá.':(difference>0?'Mua lẻ':'Combo')+' rẻ hơn '+formatVND(Math.abs(difference))+'.')+
      ' Kích cỡ và loại món có thể khác. Giỏ tư vấn chưa thay đổi.'};
  }
  let lines=previous || [];
  if (namedOrders.length) {
    const revised=new Map(lines.map(({id,quantity})=>[id,quantity]));
    for (const {id,quantity,delta} of namedOrders) {
      const total=delta ? (revised.get(id)||0)+delta*quantity : quantity;
      if (total<0) return {reply:english?'There are not enough of that combo to remove. Your estimate stays the same.' :
        'Dự trù không có đủ phần combo đó để bớt. Mình giữ nguyên các món.'};
      if (total) revised.set(id,total);
      else revised.delete(id);
    }
    lines=[...revised].map(([id,quantity])=>({id,quantity}));
  } else if (order) {
    const quoted=quoteVisitBasket(active,order.needs,null,{quantity:order.quantity},{exact:true});
    if (quoted.state!=='QUOTED') return {reply:'Mình chưa xác minh được đủ số phần theo thành phần đã nêu.'};
    lines=quoted.lines.map(({product,quantity})=>({id:String(product._id),quantity}));
  } else if (replacement) {
    if (/\b(?:dung|khong|chua|do not|don.t)\s*$/.test(text.slice(0,replacement.index))) return null;
    const [,from,amountText,to]=replacement;
    const fromMatches=active.filter(row=>row.category===productCategory(from)&&lines.some(line=>line.id===String(row._id)));
    const toMatches=active.filter(row=>row.category===productCategory(to));
    if (fromMatches.length!==1 || toMatches.length!==1 || fromMatches[0]._id===toMatches[0]._id) {
      return {reply:english?'Which standalone items should I swap? I’ve kept your estimate.':
        'Bạn muốn đổi chính xác món lẻ nào? Mình giữ nguyên dự trù.'};
    }
    const fromId=String(fromMatches[0]._id), toId=String(toMatches[0]._id);
    const amount=words[amountText]??Number(amountText);
    const fromQuantity=lines.find(line=>line.id===fromId).quantity;
    if (!Number.isSafeInteger(amount) || amount<1 || fromQuantity!==1) {
      return {reply:'Bạn muốn đổi bao nhiêu món lẻ? Mình giữ nguyên dự trù.'};
    }
    const toQuantity=lines.find(line=>line.id===toId)?.quantity||0;
    lines=[...lines.filter(line=>line.id!==fromId&&line.id!==toId),{id:toId,quantity:toQuantity+amount}];
  } else if (editable) {
    const [,action,amountText,productText]=editable;
    if (/\b(?:dung|khong|chua|do not)\s*$/.test(text.slice(0,editable.index))) return null;
    const amount=words[amountText]??Number(amountText);
    const singles=active.filter(row=>row.category===productCategory(productText));
    const adding=['them','tang','add'].includes(action);
    const present=singles.filter(row=>lines.some(line=>line.id===String(row._id)));
    const product=present.length===1 ? present[0] : adding&&singles.length===1?singles[0]:null;
    if (!product) return {reply:'Bạn muốn chỉnh món lẻ nào? Mình giữ nguyên dự trù.'};
    const id=String(product._id);
    const quantity=(lines.find(line=>line.id===id)?.quantity||0)+(adding?amount:-amount);
    if (quantity<0) return {reply:'Dự trù không có đủ '+names[product.category]+' lẻ để bớt. Mình giữ nguyên các phần đã tính.'};
    lines=[...lines.filter(line=>line.id!==id),...(quantity?[{id,quantity}]:[])];
  }
  const rows=lines.map(line=>({ ...line,product:active.find(row=>String(row._id)===line.id) }));
  if(rows.some(({product,quantity})=>!product || !Number.isSafeInteger(quantity) || quantity<1 ||
      (product.stock!=null && product.stock<quantity))) {
    return {reply:'Mình chưa xác minh được giá hoặc tồn cho dự trù này. Các phần trước vẫn được giữ.'};
  }
  const totals={POPCORN:0,DRINK:0};
  let price=0;
  const details=rows.map(({product,quantity})=>{
    price+=product.price*quantity;
    for (const item of product.category==='COMBO' ? product.components||[] : [{kind:product.category,quantity:1}]) {
      if (Object.hasOwn(totals,item.kind)) totals[item.kind]+=item.quantity*quantity;
    }
    return quantity+' × '+product.name+' = '+formatVND(product.price*quantity);
  });
  return {lines,reply:details.join('\n')+'\nCả nhóm: '+totals.POPCORN+' bắp, '+totals.DRINK+' nước. Tổng bắp nước: '+formatVND(price)+
    '. Đây là dự trù.'+(/\blon\b/.test(text)?' Danh mục đang hiển thị dạng ly; chưa xác minh được lon.':'')};
}

export function readMenuInquiry(message, inventory) {
  const text = normalizeGenZVietnamese(message);
  const segments = text.split(/[.;!?]/);
  const question = segments.find(clause=>/\b(?:phan|combo|set|serving)\b/.test(clause) &&
    /\b(?:nao|co (?:loai|phan|combo)|which|any|what)\b/.test(clause));
  if (!question || /\b(?:tinh tong|bao gom tien ve|including tickets)\b/.test(text)) return null;
  const needs = readFoodNeeds(question,[],true).filter(row=>row.quantity>0 && !row.perGuest);
  if (needs.length<2) return null;
  const matches = inventory.filter(item=>needs.every(need=>
    (item.components||[]).filter(component=>component.kind===need.kind)
      .reduce((sum,component)=>sum+component.quantity,0)===need.quantity));
  const optionNames = [...new Set(matches.flatMap(item=>item.components?.flatMap(part=>part.options||[])||[]))];
  const requestedOptions = optionNames.filter(option=>(' '+text+' ').includes(' '+normalizeGenZVietnamese(option)+' '));
  return {needs,matches,requestedOptions};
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

export function quoteVisitBasket(inventory, needs, party, requiredCombo = null, {exact = false} = {}) {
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
    if (exact && category === 'COMBO') {
      const quantities = kinds.map(kind => (product.components || []).reduce((total, component) =>
        component.kind === kind && Number.isSafeInteger(component.quantity) ? total+component.quantity : total,0));
      if (quantities.some((count,index)=>count!==units[index])) continue;
    }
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
        const totals=state.counts.map((value,index)=>value+quantity*units[index]);
        if (exact && totals.some((value,index)=>value>limits[index])) continue;
        const counts=totals.map((value,index)=>Math.min(limits[index],value));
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
