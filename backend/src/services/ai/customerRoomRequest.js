import { INTENTS, removeVietnameseTones } from './intentService.js';
import { formatVND } from './pricingService.js';
import { resolveSlotPrices } from '../pricingConfigService.js';

const actions = ['list', 'compare', 'advise', 'select', 'schedule'];
const capability = {
  'IMAX Laser': ['large screen, immersive projection', 'màn hình khổ lớn, hình ảnh bao trùm'],
  'Dolby Atmos': ['directional surround sound', 'âm thanh vòm, tiếng động theo nhiều hướng'],
  'Gold Class': ['premium comfort', 'trải nghiệm hạng sang, ưu tiên sự thoải mái'],
};
const focusByRoom = { 'IMAX Laser': 'large_image', 'Dolby Atmos': 'spatial_audio', 'Gold Class': 'comfort' };
const tariffByRoom = { 'IMAX Laser':'IMAX', 'Dolby Atmos':'2D', 'Gold Class':'GOLD_CLASS' };
const nameByAlias = { imax:'IMAX Laser', dolby:'Dolby Atmos', 'gold class':'Gold Class' };

export function readPublicRoomComparison(question, roomTypes) {
  const text = removeVietnameseTones(question);
  if (!/\b(?:so sanh|so voi|giua|khac nhau|compare|versus|vs\.?|difference between)\b/.test(text)) return null;
  if (/\b(?:lich chieu|showtimes?|screenings?|con ghe|ghe trong|may suat)\b/.test(text) ||
      /\d{1,2}:\d{2}|\b\d{1,2}\s*(?:h|gio)\b/.test(text)) return null;
  const available = new Set(roomTypes.map(room=>room.roomType));
  const rooms = [...new Set([...text.matchAll(/\b(imax|dolby|gold class)\b/g)].map(match=>nameByAlias[match[1]]))]
    .filter(room=>available.has(room));
  if (rooms.length < 2) return null;
  const focus = /\b(?:nghe thoai|loi thoai|am thanh|dialogue|audio|sound)\b/.test(text) ? 'spatial_audio' :
    /\b(?:man hinh|khung hinh|large screen|large image)\b/.test(text) ? 'large_image' :
    /\b(?:thoai mai|ghe nga|reclin|comfort|legroom)\b/.test(text) ? 'comfort' : null;
  return {action:'compare',rooms,focus};
}

export const roomRequestSchema = {
  type: 'object', additionalProperties: false, required: ['action', 'evidence'],
  properties: {
    action: { type: 'string', enum: actions },
    evidence: { type: 'string' },
    focus: { type: 'string', enum: ['large_image', 'spatial_audio', 'comfort'],
      description: 'For advise only, the customer’s single strongest stated viewing priority.' },
    rooms: { type: 'array', maxItems: 8, items: { type: 'string' } },
    excluded: { type: 'array', maxItems: 8, items: { type: 'string' } },
    compareWithRest: { type:'boolean' },
    useSelectedRoom: { type: 'boolean' },
  },
};

export function interpretRoomRequest(candidate, roomTypes, selectedRoom, supports) {
  if (!actions.includes(candidate?.action) || !supports(candidate.evidence, 420)) return null;
  const available = new Set(roomTypes.map(room => room.roomType));
  const verified = values => Array.isArray(values) ? [...new Set(values)].filter(value => available.has(value)) : [];
  const excluded = verified(candidate.excluded);
  let rooms = verified(candidate.rooms);
  if (candidate.action === 'advise' && candidate.focus) {
    rooms = [...available].filter(room => focusByRoom[room] === candidate.focus);
  }
  if (candidate.useSelectedRoom && available.has(selectedRoom)) rooms = [selectedRoom];
  if (candidate.action === 'list' || candidate.action === 'compare' && candidate.compareWithRest) {
    rooms = [...new Set([...rooms, ...available])];
  }
  rooms = rooms.filter(room => !excluded.includes(room));
  if (!rooms.length || ['select', 'schedule'].includes(candidate.action) && rooms.length !== 1) return null;
  return { action: candidate.action, rooms };
}

export function explicitlySelectedRoom(question, roomTypes) {
  const text = removeVietnameseTones(question);
  const clauses = text.split(/[,;.!?]+/);
  const matches = new Set();
  for (const raw of clauses) {
    const clause = raw.trim();
    if (/\b(?:khong|chua|dung|not|don'?t|no longer)\s+(?:chon|chot|giu|ung|select|choose|keep)\b/.test(clause)) {
      for (const name of matches) if (clause.includes(removeVietnameseTones(name))) matches.delete(name);
      continue;
    }
    const selected = /^(?:(?:minh|toi|tui|em|chung minh|i|we|please|vay|thoi|cu)\s+)*(?:(?:muon|quyet dinh|want to|decided to)\s+)?(?:chon|chot|giu|ung|select|choose|keep|settle on)\s+(?:(?:dung|the)\s+)?(?:(?:phong|room|auditorium)\s+)?(.+)/.exec(clause)?.[1];
    if (!selected || /\b(?:hay|hoac|or|neu|if)\b/.test(selected)) continue;
    for (const { roomType } of roomTypes) {
      const name = removeVietnameseTones(roomType);
      if (selected.startsWith(name) && !/^[\p{L}\p{N}]/u.test(selected.slice(name.length))) matches.add(roomType);
    }
  }
  if (matches.size === 1) return { action: 'select', rooms: [...matches] };
  return null;
}

export function inferRoomAdviceFocus(question) {
  const text = removeVietnameseTones(question);
  const asksForFit = /\b(?:phong (?:nao|gi)|nen chon phong|(?:what|which) (?:room|auditorium|screen)|(?:phong|room|auditorium)\b[^.!?]*\b(?:recommend|suggest|choose|phu hop|hop hon))\b/.test(text);
  if (!asksForFit) return null;
  const sound = /\b(?:am thanh|tieng (?:dong|mua|buoc chan|noi)|sound|audio|footsteps|voices?|dialogue|speakers?)\b/;
  const spatial = /\b(?:am thanh vom|bao quanh|nhieu (?:huong|phia)|tu (?:sau lung|tran nha|tren dau)|xung quanh|surround(?:ing)?|spatial|directional|all around|from everywhere|(?:behind|above) (?:and|me|us)|from (?:behind|above|different directions)|overhead|ceiling)\b/;
  const positive = text.split(/[,;.!?]|\b(?:nhung|but|while|hon la|rather than|more than)\b/)
    .filter(clause => !/\b(?:khong (?:thich|muon|can|quan tam)|chang can|not (?:interested|looking|after)|don['’]t (?:like|want|care)|less important)\b/.test(clause));
  return positive.some(clause => sound.test(clause) && spatial.test(clause)) ? 'spatial_audio' : null;
}

export function describeRoomRequest(request, roomTypes, language, pricingConfig = null) {
  const en = language === 'en';
  const lines = request.rooms.map(name => {
    const room = roomTypes.find(row => row.roomType === name);
    const explanation = capability[name]?.[Number(!en)];
    const rule = request.action==='compare' && pricingConfig?.formats?.[tariffByRoom[name]];
    const prices = rule ? ['weekday','weekend'].flatMap(day=>Object.values(rule[day]||{})
      .map(row=>resolveSlotPrices(row,rule.vipSurcharge))).map(row=>row.standard).filter(price=>Number.isFinite(price)&&price>0) : [];
    const tariff = prices.length && (en?'Standard tariff: ':'Khung giá Standard: ')+
      [...new Set([Math.min(...prices),Math.max(...prices)])].map(formatVND).join('–');
    const details = [en && explanation ? null : room?.sampleFeature, explanation, tariff].filter(Boolean);
    return `**${name}**${details.length ? ' — ' + details.join(' · ') : ''}`;
  });
  const intro = request.action === 'select' ? (en ? 'Room preference noted' : 'Mình ghi nhận bạn chọn') :
    request.action === 'advise' ? (en ? 'For that experience, try' : 'Với trải nghiệm bạn muốn, mình gợi ý') : '';
  const suggested=request.focus && request.rooms.find(room=>focusByRoom[room]===request.focus);
  const recommendation = suggested && (en ? `\nFor your priority, I suggest ${suggested}.` : `\nVới ưu tiên đó, mình gợi ý ${suggested}.`);
  const detail = suggested==='Dolby Atmos' ? (en?' Dialogue clarity also depends on the film mix and your seat.' :
    ' Độ rõ lời thoại còn tùy bản phối âm và vị trí ghế.') : '';
  return {
    intent: INTENTS.ROOM_INFO, source: 'DATABASE_RAG',
    reply: intro ? `${intro} ${lines.join('; ')}.` : lines.map(line => '• ' + line).join('\n')+(recommendation||'')+detail,
    movieCard: null, movieCards: [], quickReplies: [],
  };
}

export function roomProviderCatalogue(roomTypes) {
  return roomTypes.slice(0, 12).map(room => ({
    name: room.roomType,
    feature: removeVietnameseTones(room.sampleFeature || '').slice(0, 80),
    capability: capability[room.roomType]?.[0],
    specialty: focusByRoom[room.roomType],
  }));
}
