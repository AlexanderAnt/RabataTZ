// Проверка импорта паков .siq (старая и новая схема)
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const siq = require('../lib/siq.js');
for (const f of ['sample-v4.siq', 'sample-v5.siq']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siq-'));
  const r = siq.convert(fs.readFileSync(path.join(__dirname, 'fixtures', f)), { mediaDir: dir, mediaUrl: '/media/t/' });
  const q = r.pack.rounds[0].categories[0].questions;
  assert.ok(q[0].image && fs.existsSync(path.join(dir, path.basename(q[0].image))), f + ': картинка');
  assert.ok(q[1].audio, f + ': звук');
  if (f.includes('v4')) {
    assert.equal(r.info.skippedFinals, 1);
    assert.equal(q[1].text, 'Угадай мелодию'); // после marker — не показываем
    assert.equal(r.pack.rounds[0].categories[1].questions[0].text, 'Сколько будет 2 < 3?');
  }
}
console.log('OK: импорт .siq');
