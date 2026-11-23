const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../_includes/marain-tts.html'), 'utf8')
  .match(/<script>([\s\S]*?)<\/script>/)[1];

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

function page({ nativeVoices = [], nativeSupported = true } = {}) {
  class Element {
    constructor() {
      this.attributes = {};
      this.events = {};
      this.textContent = '';
      this.classes = new Set();
      this.classList = { toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name) };
    }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.events[name] = callback; }
    remove() { scripts.splice(scripts.indexOf(this), 1); }
    click() { this.events.click(); }
  }
  const elements = [], scripts = [], timers = new Map(), spoken = [], utterances = [], inits = [];
  const init = deferred();
  let cancels = 0;
  const sdk = {
    init(options) { inits.push(options); return init.promise; },
    speak(text, voice, callbacks) { spoken.push({ text, voice, callbacks }); },
    cancel() { cancels++; }
  };
  const boxes = ['marainPhraseRoman', 'englishMarainRoman'].map(id => Object.assign(new Element(), {
    id, textContent: id === 'marainPhraseRoman' ? '  marain\n phrase  ' : 'dictionary word',
    parentNode: { insertBefore(element) { element.parentNode = this; elements.push(element); } }
  }));
  const scope = {
    document: {
      readyState: 'complete',
      createElement: () => new Element(),
      getElementById: id => boxes.find(box => box.id === id),
      body: { appendChild: script => scripts.push(script) }
    },
    setTimeout(fn, delay) { const id = {}; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    SpeechSynthesisUtterance: function (text) { this.text = text; }
  };
  if (nativeSupported) scope.speechSynthesis = {
    getVoices: () => nativeVoices,
    addEventListener() {}, cancel() {},
    speak: utterance => utterances.push(utterance)
  };
  scope.window = scope;
  vm.runInNewContext(source, scope);
  return {
    buttons: elements.filter(e => e.className === 'marain-speak-btn'),
    statuses: elements.filter(e => e.className === 'marain-speak-status'),
    boxes, scripts, timers, spoken, utterances, inits, init, sdk,
    get cancels() { return cancels; },
    load() { scope.responsiveVoice = sdk; scripts[0].onload(); },
    expire(delay) {
      for (const [id, timer] of [...timers]) if (timer.delay === delay) {
        timers.delete(id); timer.fn();
      }
    }
  };
}

test('first click after page load awaits SDK initialization and speaks Welsh Female', async () => {
  const p = page();
  p.buttons[0].click();
  assert.equal(p.scripts[0].src, 'https://cdn.responsivevoice.org/sdk/latest/responsivevoice.js');
  assert.equal(p.buttons[0].attributes['aria-busy'], 'true');
  assert.equal(p.buttons[0].attributes['aria-pressed'], 'false');
  p.load();
  await flush();
  assert.equal(p.inits.length, 1);
  assert.equal(p.inits[0].defaultVoice, 'Welsh Female');
  assert.ok(p.inits[0].apiKey);
  assert.equal(p.spoken.length, 0);
  p.init.resolve();
  await flush();
  assert.equal(p.spoken[0].voice, 'Welsh Female');
  assert.equal(p.spoken[0].text, 'marain phrase');
  assert.equal(p.buttons[0].attributes['aria-pressed'], 'false');
  p.spoken[0].callbacks.onstart();
  assert.equal(p.buttons[0].attributes['aria-pressed'], 'true');
  assert.equal(p.buttons[0].attributes['aria-busy'], 'false');
  p.spoken[0].callbacks.onend();
  assert.equal(p.buttons[0].attributes['aria-pressed'], 'false');
  assert.equal(p.statuses[0].textContent, '');
});

test('cancel during initialization prevents delayed speech; retry reuses the SDK', async () => {
  const p = page();
  p.buttons[0].click();
  p.load();
  p.buttons[0].click();
  p.init.resolve();
  await flush();
  assert.equal(p.spoken.length, 0);
  assert.equal(p.buttons[0].attributes['aria-busy'], 'false');
  p.buttons[0].click();
  await flush();
  assert.equal(p.spoken.length, 1);
  assert.equal(p.inits.length, 1);
  p.buttons[0].click();
  assert.ok(p.cancels > 0);
  assert.equal(p.statuses[0].textContent, '');
});

test('switching results while loading speaks only the latest result', async () => {
  const p = page();
  p.buttons[0].click();
  p.buttons[1].click();
  assert.equal(p.scripts.length, 1);
  p.load();
  p.init.resolve();
  await flush();
  assert.equal(p.spoken.length, 1);
  assert.equal(p.spoken[0].text, 'dictionary word');
  assert.equal(p.buttons[0].attributes['aria-busy'], 'false');
});

test('script failure is visible and a later click retries loading', async () => {
  const p = page();
  p.buttons[0].click();
  p.scripts[0].onerror();
  await flush();
  assert.match(p.statuses[0].textContent, /could not play/);
  assert.equal(p.buttons[0].attributes['aria-busy'], 'false');
  p.buttons[0].click();
  assert.equal(p.scripts.length, 1);
  p.load();
  p.init.resolve();
  await flush();
  assert.equal(p.spoken.length, 1);
});

test('initialization rejection and timeout report failure without claiming playback', async () => {
  for (const mode of ['reject', 'timeout']) {
    const p = page();
    p.buttons[0].click();
    p.load();
    await flush();
    if (mode === 'reject') p.init.reject(new Error('network failure'));
    else p.expire(15000);
    await flush();
    assert.match(p.statuses[0].textContent, /could not play/);
    assert.equal(p.buttons[0].attributes['aria-pressed'], 'false');
    if (mode === 'timeout') {
      p.init.resolve();
      await flush();
      assert.equal(p.spoken.length, 0);
    }
  }
});

test('playback errors and missing start callbacks leave a retryable button', async () => {
  for (const mode of ['error', 'timeout', 'throw']) {
    const p = page();
    if (mode === 'throw') p.sdk.speak = () => { throw new Error('playback failed'); };
    p.buttons[0].click();
    p.load();
    p.init.resolve();
    await flush();
    if (mode === 'error') p.spoken[0].callbacks.onerror(new Error('audio denied'));
    if (mode === 'timeout') p.expire(20000);
    assert.match(p.statuses[0].textContent, /Please try again/);
    assert.equal(p.buttons[0].attributes['aria-busy'], 'false');
    assert.equal(p.buttons[0].attributes['aria-pressed'], 'false');
  }
});

test('Welsh device voices work locally and ignore callbacks from canceled requests', () => {
  const voice = { lang: 'cy_GB', name: 'Welsh voice' };
  const p = page({ nativeVoices: [voice] });
  p.buttons[0].click();
  assert.equal(p.scripts.length, 0);
  assert.equal(p.utterances[0].voice, voice);
  p.buttons[0].click();
  p.buttons[0].click();
  p.utterances[0].onend();
  p.utterances[0].onerror();
  assert.equal(p.buttons[0].attributes['aria-busy'], 'true');
  p.utterances[1].onstart();
  assert.equal(p.buttons[0].attributes['aria-pressed'], 'true');
});

test('remote speech works without the native speech API', async () => {
  const p = page({ nativeSupported: false });
  p.buttons[1].click();
  p.load();
  p.init.resolve();
  await flush();
  assert.equal(p.spoken[0].voice, 'Welsh Female');
});

test('empty results explain what is needed without loading speech', () => {
  const p = page();
  p.boxes[0].textContent = '  ';
  p.buttons[0].click();
  assert.match(p.statuses[0].textContent, /Generate a Marain result/);
  assert.equal(p.scripts.length, 0);
});
