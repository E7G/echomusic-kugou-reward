const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const entryPath = path.resolve(__dirname, '../src/entry.ts');
const source = fs.readFileSync(entryPath, 'utf8');

const cryptoStart = source.indexOf('function utf8Bytes');
const cryptoEnd = source.indexOf('function cancelledError');
assert.ok(cryptoStart >= 0 && cryptoEnd > cryptoStart, 'crypto helpers found in entry.ts');
const cryptoSnippet = "const SIGN_SECRET = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';\n" +
  source.slice(cryptoStart, cryptoEnd) +
  '\nglobalThis.__md5 = md5;\nglobalThis.__signature = signature;';
const cryptoSandbox = {};
vm.runInNewContext(ts.transpile(cryptoSnippet, { target: ts.ScriptTarget.ES2016 }), cryptoSandbox);

for (const value of ['', 'abc', 'message digest', '酷狗奖励助手']) {
  const actual = cryptoSandbox.__md5(value);
  const expected = crypto.createHash('md5').update(value, 'utf8').digest('hex');
  assert.equal(actual, expected, 'MD5 vector: ' + value);
}

const params = { dfid: 'test', userid: '123', appid: 3116, clientver: 11436 };
const body = JSON.stringify({ mixsongid: 456 });
const canonical = Object.keys(params).sort().map((key) => key + '=' + String(params[key])).join('');
const secret = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
const expectedSignature = crypto.createHash('md5').update(secret + canonical + body + secret).digest('hex');
assert.equal(cryptoSandbox.__signature(params, body), expectedSignature, 'Kugou request signature');

const helperStart = source.indexOf('const asRecord');
const helperEnd = source.indexOf('class GatewayError');
const trackStart = source.indexOf('function normalizeTrack');
const trackEnd = source.indexOf('function trackEventKey');
const authStart = source.indexOf('function parseAuth');
const authEnd = source.indexOf('function utf8Bytes');
assert.ok(helperStart >= 0 && helperEnd > helperStart && trackEnd > trackStart && authEnd > authStart);
const helperSnippet =
  'const MAX_LOGS = 80;\n' +
  "const TASK_IDS = ['dailyClaim', 'listenReward', 'adReward', 'vipStatus'];\n" +
  "const DONE_STATES = new Set(['success', 'already', 'exhausted']);\n" +
  source.slice(helperStart, helperEnd) +
  source.slice(trackStart, trackEnd) +
  source.slice(authStart, authEnd) +
  '\nglobalThis.__normalizeTrack = normalizeTrack;\nglobalThis.__parseAuth = parseAuth;\nglobalThis.__migrateState = migrateState;';
const helperSandbox = {};
vm.runInNewContext(ts.transpile(helperSnippet, { target: ts.ScriptTarget.ES2016 }), helperSandbox);

const normalized = helperSandbox.__normalizeTrack({
  track: { id: 'local-row-id', songId: '0', data: { mixSongId: '123456' }, title: '测试歌曲', artist: '测试歌手' },
});
assert.equal(normalized.id, '123456', 'fallback to MixSongID when host songId is zero');
assert.equal(normalized.title, '测试歌曲');

const auth = helperSandbox.__parseAuth({
  revision: 'account-r1',
  Authorization: 'token=token-value;userid=12345;t1=ignored;dfid=device-id;KUGOU_API_MID=ignored',
});
assert.deepEqual({ revision: auth.revision, token: auth.token, userid: auth.userid, dfid: auth.dfid },
  { revision: 'account-r1', token: 'token-value', userid: '12345', dfid: 'device-id' });

const migrated = helperSandbox.__migrateState({
  settings: { autoAd: false, adMaxTimes: 3 },
  ledger: {
    date: helperSandbox.__migrateState({}).ledger.date,
    tasks: {
      dailyClaim: { status: 'success', completedAt: 100 },
      adReward: { status: 'running', completed: 1, total: 8 },
    },
  },
});
assert.equal(migrated.settings.autoAd, false, 'persisted auto setting');
assert.equal(migrated.ledger.tasks.dailyClaim.status, 'success', 'same-day ledger retained');
assert.equal(migrated.ledger.tasks.adReward.total, 3, 'ad total normalized to setting');
assert.equal(migrated.ledger.tasks.adReward.completed, 1, 'ad progress retained');

process.stdout.write('PASS: 4 MD5 vectors, request signature, MixSongID fallback, auth parsing, ledger migration\n');
