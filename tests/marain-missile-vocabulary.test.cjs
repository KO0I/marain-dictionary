const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const scope = {};
for (const name of ['dict', 'alpha']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'assets/marain/js', name + '.js'), 'utf8'), scope);
}
const api = require('../assets/marain/js/phrase-translator.js')(scope.dict, scope.alpha);

test('new missile and intelligence vocabulary resolves in both directions', () => {
  const cases = {
    'missile': 'vEk',
    'scout missile': 'Entlemi-vEk',
    'knife missile': 'kraS-vEk',
    'surveillance machine': 'Entlemi-lA',
    'scout missile HUD abbreviation': 'EntlevEk',
    'knife missile HUD abbreviation': 'kraSvEk',
    'vision': 'EntlemiwE',
    'surveillance': 'EntlemiwE',
    'espionage': 'EntlemiwE',
    'see': 'Entlemi',
    'observe': 'Entlemi',
    'intelligence': 'Entlemi',
    'reconnaissance': 'Entlemi'
  };
  for (const [english, key] of Object.entries(cases)) {
    assert.ok(scope.dict[key].en.includes(english), english);
    assert.equal(api.translate(english).glyphs, key, english);
  }
  assert.equal(scope.dict.kraS.gloss, 'knife');
  assert.equal(scope.dict.wAtCAr.gloss, 'knife');
  assert.equal(scope.dict.Entlemi.gloss, 'see');
  assert.equal(scope.dict.EntlemiwE.gloss, 'vision');
});

test('operational intelligence is usable as a noun', () => {
  const result = api.translate('I hold intelligence.');
  assert.equal(result.mode, 'draft');
  assert.equal(result.glyphs, 'rayu yaf Entlemiva.');
});
