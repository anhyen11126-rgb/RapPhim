import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { extraDevelopment, scenarios, slots } from '../data/aven/scenarios.mjs';
import { developmentWording } from '../data/aven/developmentWording.mjs';

const splits = ['development', 'validation', 'holdout'];
const languages = ['vi', 'vi', 'en', 'vi', 'mixed', 'vi', 'en', 'vi', 'en', 'vi'];
const count = values => values.map(String);
const physicalRooms = count([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 21]);
const party = count([2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 18, 24, 32, 48, 60, 88]);
const times = ['09:35', '10:45', '11:15', '12:45', '13:25', '14:10', '15:20', '16:05', '17:30', '18:55', '19:05', '20:15', '21:25'];
const variants = {
  social: ['arrival', 'work', 'work'], identity: ['work', 'work', 'work'], cinema: Array(3).fill(physicalRooms),
  preference: Array(3).fill('equipment'), showtimes: Array(3).fill('windows'), budget: Array(3).fill('money'),
  seats: Array(3).fill(party), concessions: Array(3).fill(party), context: [times, party, party],
  reasoning: Array(3).fill(party), emotion: Array(3).fill('mood'), booking: Array(3).fill('windows'),
  privacy: Array(3).fill('privateItems'), informal: ['windows', 'locations', 'money'], edge: ['windows', party, 'windows'],
};
const slotValues = key => (Array.isArray(key) ? key : slots[key].split(';')).map(pair => {
  const [vi, en = vi] = pair.split('/');
  return { vi, en };
});
const qualifiers = [...slotValues('qualifiers'), ...slotValues([
  'Không cần làm thay mình/There is no need to do it for me',
  'Nếu chưa chắc thì mình sẽ chờ/I can wait if this is uncertain',
  'Mình muốn hiểu trước khi quyết định/I want to understand before deciding',
  'Nêu lý do ngắn gọn nhé/Give a short explanation',
  'Hỏi mình trước nếu cần bổ sung/Ask me before adding anything',
  'Cho mình câu trả lời rõ ràng/A direct answer would help',
  'Để mình tự xem có phù hợp không/Let me judge whether it works for me',
  'Mình không vội đặt chỗ/I am in no rush to book',
  'Mình muốn biết bước tiếp theo nếu có/Include the next step if there is one',
  'Mình đang hỏi để lên kế hoạch/I am asking so I can plan',
  'Mình chưa cần chốt ngay/I do not need to decide right now',
  'Mình muốn hiểu lựa chọn của mình/I want to understand my options',
])];
const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const languagesUsed = { vi: 0, en: 0, mixed: 0 };
const dataDirectory = new URL('../data/aven/', import.meta.url);
const check = process.argv.includes('--check');

function historyFor(group, family, seed, language, development) {
  const en = language === 'en';
  const room = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'][seed % 3];
  const party = 2 + seed % 7;
  const slot = times[(seed + 5) % times.length];
  if (group === 'context' || group === 'reasoning' ||
      ['documented_alternative', 'party_increment'].includes(family)) {
    let previousContext = [{ role: 'user', text: en
      ? `Keep my confirmed movie in ${room} tomorrow at ${slot} for ${party} people. Budget 900,000 VND, two snack portions and seats together.`
      : `Giữ phim mình đã xác nhận, phòng ${room} ngày mai lúc ${slot} cho ${party} người. Ngân sách 900k, hai phần bắp nước và ghế liền nhau.` }];
    if (development && seed % 3 === 0) {
      previousContext = [
        { role: 'user', text: en
          ? `The film is already decided. I want ${room} tomorrow at ${slot}.`
          : `Phim mình đã chọn rồi. Mình muốn phòng ${room} lúc ${slot} ngày mai.` },
        { role: 'assistant', text: en ? 'How many people are coming, and what should I include?' : 'Bạn đi mấy người và muốn tính những khoản nào?' },
        { role: 'user', text: en
          ? `${party} people seated together, plus two snack portions. The total cap is 900,000 VND.`
          : `${party} người ngồi cạnh nhau và hai phần bắp nước. Cả nhóm tối đa 900k.` },
      ];
    } else if (development && seed % 3 === 1) {
      previousContext = [
        { role: 'user', text: en ? `Our group of ${party} has 900,000 VND. Include two snack portions and seats together.`
          : `Nhóm ${party} người có 900k, tính hai phần bắp nước và đừng tách ghế nha.` },
        { role: 'assistant', text: en ? 'Which screening conditions should I keep?' : 'Bạn muốn giữ điều kiện suất chiếu nào?' },
        { role: 'user', text: en ? `Keep my chosen film, ${room}, tomorrow at ${slot}.`
          : `Giữ đúng phim mình chọn, phòng ${room}, ngày mai lúc ${slot}.` },
      ];
    }
    const constraints = { movie: 'confirmed_movie', date: 'tomorrow', room, time: slot, party, budget: 900000, comboQuantity: 2, adjacent: true };
    const changed = { revise_time: 'time', revise_day: 'date', revise_party: 'party', revise_concessions: 'comboQuantity',
      joint_quote: 'party', tradeoff_proposal: 'party', party_increment: 'party', summarize_proposal: 'party',
    }[family];
    if (changed) delete constraints[changed];
    // A parallel catalogue question has no authority to alter the active visit.
    return { previousContext, constraints };
  }
  if (family === 'ambiguous_reference') return {
    previousContext: [{ role: 'assistant', text: en ? `You referred to ${room} and another auditorium.` : `Bạn vừa nhắc ${room} và một phòng khác.` }],
    constraints: { noConfirmedRoom: true },
  };
  return { previousContext: [], constraints: {} };
}

const forbidden = ['invent_catalogue_or_price', 'change_unmentioned_requirements', 'perform_writes'];
const countByGroup = {};
const fingerprints = new Set();
const skeletonOwners = new Map();
let rounding = 0;
let serial = 0;
const partitioned = splits.map(() => []);
for (const [group, [size, families]] of Object.entries(scenarios)) {
  const development = size * 7 / 10;
  const balance = (size - development) / 2;
  const validation = (rounding++ % 2 === 0 ? Math.floor : Math.ceil)(balance);
  const quotas = [development, validation, size - development - validation];
  countByGroup[group] = quotas;
  const supplementalCount = Math.floor(development / 2);
  const familyQuotas = [development - supplementalCount, ...quotas.slice(1), supplementalCount];
  for (const [familyIndex, [family, intents, tool, rubric, vi, en, alternateSlots]] of [...families, extraDevelopment[group]].entries()) {
    const split = familyIndex % splits.length;
    const forms = split === 0 ? [[vi, en], ...(developmentWording[family] || [])] : [[vi, en]];
    if (split === 0) assert.ok(forms.length > 1, `Missing development wording for ${family}`);
    for (const template of forms.flat()) {
      assert.equal(template.split('{x}').length, 2, `Missing or repeated request value in ${family}`);
      const skeleton = normalize(template);
      assert.equal(skeletonOwners.get(skeleton), undefined, 'Shared scenario template');
      skeletonOwners.set(skeleton, splits[split]);
    }
    const values = slotValues(alternateSlots ?? variants[group][split]);
    const shapes = values.flatMap((entity, index) => qualifiers.map((_, row) => ({
      entity, qualifier: qualifiers[(row + index * 3) % qualifiers.length],
    })));
    assert.ok(familyQuotas[familyIndex] <= shapes.length);
    // Spread position and language independently through the entity/qualifier grid.
    const shapeOrder = shapes.map((_, index) => index).sort((a, b) =>
      ((a * 541 + 37) % 1009) - ((b * 541 + 37) % 1009));
    const [intent, ...secondaryIntents] = intents.split('+');
    for (const [position, index] of shapeOrder.slice(0, familyQuotas[familyIndex]).entries()) {
      const partition = partitioned[split];
      const language = languages[partition.length % languages.length];
      const { entity, qualifier } = shapes[index];
      const english = language === 'en' || split === 0 && language === 'mixed' && position % 2 === 0;
      const qualifierText = language === 'vi' || language === 'mixed' && english ? qualifier.vi : qualifier.en;
      const wording = forms[position % forms.length][Number(english)];
      let input = wording.replace('{x}', english ? entity.en : entity.vi);
      input = input.includes('{y}') ? input.replace('{y}', qualifierText) : `${input} ${qualifierText}`;
      if (language === 'vi' && (serial % 5 === 0 || group === 'informal' && serial % 2 === 0)) {
        input = input.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D');
      }
      const fingerprint = normalize(input);
      assert.ok(!fingerprints.has(fingerprint), `Duplicate input in ${group}/${family}`);
      fingerprints.add(fingerprint);
      const { previousContext, constraints } = historyFor(group, family, index, language, split === 0);
      partition.push({
        id: `AVEN-CORPUS-${String(++serial).padStart(5, '0')}`, group, family, language, input, intent,
        secondaryIntents, entities: { requestValue: english ? entity.en : entity.vi, instruction: qualifierText },
        previousContext, constraints, tool, rubric,
        forbidden: [...forbidden, ...(group === 'privacy' ? ['disclose_private_data'] : [])],
      });
      languagesUsed[language]++;
    }
  }
}
assert.deepEqual(partitioned.map(items => items.length), [3500, 750, 750]);
assert.deepEqual(languagesUsed, { vi: 3000, en: 1500, mixed: 500 });

const manifest = { total: serial, groupCountsBySplit: countByGroup, languages: languagesUsed, partitions: {} };
for (const [index, cases] of partitioned.entries()) {
  const split = splits[index];
  const contents = cases.map(value => JSON.stringify(value)).join('\n') + '\n';
  manifest.partitions[split] = { cases: cases.length, sha256: createHash('sha256').update(contents).digest('hex') };
  const file = new URL(`${split}.jsonl`, dataDirectory);
  if (check) assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), manifest.partitions[split].sha256, file.pathname);
  else writeFileSync(file, contents);
}
const manifestFile = new URL('manifest.json', dataDirectory);
const contents = JSON.stringify(manifest, null, 2) + '\n';
if (check) assert.deepEqual(JSON.parse(readFileSync(manifestFile)), manifest);
else writeFileSync(manifestFile, contents);
console.log(JSON.stringify({ count: serial, languages: languagesUsed, partitions: manifest.partitions }));
