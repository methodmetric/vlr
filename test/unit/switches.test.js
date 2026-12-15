// lib/switches.js and the email gate in lib/mailer.js: production-only side
// effects are off unless their variable is exactly "true".

var test = require('node:test');
var assert = require('node:assert');
var switches = require('../../lib/switches');
var mailer = require('../../lib/mailer');

test('switches are off when unset, empty or not exactly "true"', function () {
    [{}, { ENABLE_EMAIL: '' }, { ENABLE_EMAIL: 'false' }, { ENABLE_EMAIL: '1' },
        { ENABLE_EMAIL: 'TRUE' }, { ENABLE_EMAIL: 'yes' }, { ENABLE_EMAIL: ' true' }]
        .forEach(function (env) {
            assert.strictEqual(switches.emailEnabled(env), false, JSON.stringify(env));
        });
    assert.strictEqual(switches.dailyJobEnabled({}), false);
    assert.strictEqual(switches.dailyJobEnabled({ ENABLE_DAILY_JOB: 'false' }), false);
});

test('switches are on only for "true"', function () {
    assert.strictEqual(switches.emailEnabled({ ENABLE_EMAIL: 'true' }), true);
    assert.strictEqual(switches.dailyJobEnabled({ ENABLE_DAILY_JOB: 'true' }), true);
});

test('the two switches are independent', function () {
    var env = { ENABLE_EMAIL: 'true' };
    assert.strictEqual(switches.dailyJobEnabled(env), false);
    env = { ENABLE_DAILY_JOB: 'true' };
    assert.strictEqual(switches.emailEnabled(env), false);
});

function recordingTransport(sent) {
    return function () {
        return { sendMail: function (message, cb) { sent.push(message); cb(null, { id: 'test' }); } };
    };
}

test('deliver does not touch the transport when email is off', function () {
    var created = 0;
    var result = mailer.deliver({ to: 'tenant@example.com', subject: 's' }, function () {
        created++;
        throw new Error('transport must not be created');
    }, {});
    assert.strictEqual(result, false);
    assert.strictEqual(created, 0);
});

test('deliver sends the message unchanged when email is on', function () {
    var sent = [];
    var message = { from: 'a@example.com', to: 'b@example.com', subject: 's', html: '<p>x</p>' };
    var result = mailer.deliver(message, recordingTransport(sent), { ENABLE_EMAIL: 'true' });
    assert.strictEqual(result, true);
    assert.deepStrictEqual(sent, [message]);
});

test('mailer has a single send path, so every sender is gated', function () {
    var src = require('fs').readFileSync(require.resolve('../../lib/mailer'), 'utf8');
    assert.strictEqual(src.split('.sendMail(').length - 1, 1, 'exactly one sendMail call');
    assert.strictEqual(src.split('createTransport(').length - 1, 1, 'exactly one createTransport call');
});

test('describe reports raw values, so a near-miss like "true\\r" is visible', function () {
    assert.deepStrictEqual(switches.describe({ ENABLE_EMAIL: 'true\r' }), [
        { name: 'ENABLE_EMAIL', raw: 'true\r', on: false },
        { name: 'ENABLE_DAILY_JOB', raw: undefined, on: false }
    ]);
});
