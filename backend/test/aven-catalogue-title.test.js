import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogueTitleSpan, findExplicitVisitTitle, resolveCatalogueTitle } from '../src/services/ai/catalogueTitle.js';

const items = [
  { _id: 'a', title: 'Sóng Xa: Chuyến Cuối' },
  { _id: 'b', title: 'Sóng Xa 2' },
  { _id: 'c', title: 'Vầng Trăng Đỏ' },
  { _id: 'd', title: 'Mai' },
  { _id: 'e', title: 'Khúc Nhạc Đêm', alternateTitles: ['Moonlit Sonata'] },
  { _id: 'f', title: 'Aurora: Ánh Sáng Phương Bắc (Aurora: Northern Lights)' },
  { _id: 'g', title: 'Paper Lantern' },
];
const find = query => resolveCatalogueTitle(catalogueTitleSpan(query), items);

test('full catalogue titles can be recognized between time and group constraints', () => {
  const catalogue=[{_id:'new',title:'Đường Mây Xa'},{_id:'time',title:'Mai'}];
  assert.equal(findExplicitVisitTitle('Tối nay Duong May Xa cho hai người',catalogue)?._id,'new');
  assert.equal(findExplicitVisitTitle('Mai lúc 20h cho 3 người',catalogue),null);
  assert.equal(findExplicitVisitTitle('Đường Mây Xa hoặc Sông Xanh',[
    ...catalogue,{_id:'two',title:'Sông Xanh'},
  ]),null);
});

test('an explicit catalogue alias can consist entirely of common words', () => {
  const movie = { title: 'The Lantern Atlas', alternateTitles: ['Bản Đồ Đèn Lồng'] };
  assert.equal(resolveCatalogueTitle(catalogueTitleSpan('Phim Bản Đồ Đèn Lồng dài bao lâu?'), [movie]).movie, movie);
  assert.equal(resolveCatalogueTitle({ text: 'ban do den long', explicit: false }, [movie]).movie, undefined);
});

test('matches a newly available film from a grounded shortened or misspelled title', () => {
  assert.equal(find('Phim vang trang chieu luc nao?').movie?._id, 'c');
  assert.equal(find('Phim vagn trang do dai bao lau?').movie?._id, 'c');
  assert.equal(find('Phim "chuyen cuoi" co suat khong?').movie?._id, 'a');
});

test('resolves subtitles and catalogue aliases in follow-up questions', () => {
  assert.equal(find('chuyen cuoi thi sao?').movie?._id, 'a');
  assert.equal(find('phim moonlit sonata thi sao?').movie?._id, 'e');
});

test('matches nested bilingual titles and English-only catalogue entries without guessing translations', () => {
  assert.equal(find('phim anh sang phuong bac').movie?._id, 'f');
  assert.equal(find('phim Northern Ligths').movie?._id, 'f');
  assert.equal(find('phim Aurora: Northern Lights').movie?._id, 'f');
  assert.equal(find('phim Paper Lantern').movie?._id, 'g');
  assert.equal(find('phim Đèn Lồng Giấy').movie, undefined);
});

test('a collision in title prefixes asks for a choice and a full title resolves it', () => {
  assert.deepEqual(find('Phim Song Xa khi nao chieu?').ambiguous?.map(item => item._id), ['a', 'b']);
  assert.equal(find('Phim Song Xa 2 khi nao chieu?').movie?._id, 'b');
});

test('temporal and conversational fragments never become short film names', () => {
  assert.equal(find('Mai tầm 6 giờ tối mình rảnh.').movie, undefined);
  assert.equal(find('Tối mai có phim nào dễ chịu không?').movie, undefined);
  assert.equal(find('Phim Mai khi nào chiếu?').movie?._id, 'd');
});

test('grounded sequel titles accept unique prefixes and compact unaccented spellings', () => {
  const films = [{_id:'new',title:'Đồi Ánh Sao 2'}];
  for (const text of ['Doi Anh Sao', 'doianhsao2', 'Phim doianhsao2 hôm nay có suất không?', 'Có suất Đồi Ánh Sao IMAX 12:45 không?']) {
    assert.equal(resolveCatalogueTitle(catalogueTitleSpan(text),films).movie?._id,'new');
  }
  assert.equal(findExplicitVisitTitle('Tối nay doianhsao2 cho hai người',films)?._id,'new');
  assert.equal(resolveCatalogueTitle(catalogueTitleSpan('Doi Anh Sao'),[...films,{_id:'other',title:'Đồi Ánh Sao 3'}]).ambiguous.length,2);
});
