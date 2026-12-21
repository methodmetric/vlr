const test = require('node:test');
const assert = require('node:assert');
const gate = require('../../lib/stagingGate');

function run(mw, { auth, address = '203.0.113.9' } = {}) {
    const headers = {};
    const res = {
        statusCode: 200,
        headers,
        body: undefined,
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        status(c) { this.statusCode = c; return this; },
        type() { return this; },
        send(b) { this.body = b; return this; }
    };
    const req = {
        headers: auth === undefined ? {} : { authorization: auth },
        socket: { remoteAddress: address }
    };
    let passed = false;
    mw(req, res, () => { passed = true; });
    return { passed, res };
}

const basic = (u, p) => 'Basic ' + Buffer.from(u + ':' + p).toString('base64');
const env = { STAGING_BASIC_AUTH: 'team:s3cret:with:colons' };

test('off when unset or empty', () => {
    assert.strictEqual(gate.middleware({}), null);
    assert.strictEqual(gate.middleware({ STAGING_BASIC_AUTH: '' }), null);
});

test('malformed setting throws', () => {
    for (const v of ['nocolon', ':pass', 'user:']) {
        assert.throws(() => gate.middleware({ STAGING_BASIC_AUTH: v }), /user:password/);
    }
});

test('password may contain colons', () => {
    assert.deepStrictEqual(gate.parseSetting('team:a:b'), { user: 'team', password: 'a:b' });
});

test('no credentials: 401 with a challenge and noindex', () => {
    const { passed, res } = run(gate.middleware(env));
    assert.strictEqual(passed, false);
    assert.strictEqual(res.statusCode, 401);
    assert.match(res.headers['www-authenticate'], /^Basic realm=/);
    assert.strictEqual(res.headers['x-robots-tag'], 'noindex, nofollow');
});

test('wrong user or password: 401', () => {
    const mw = gate.middleware(env);
    assert.strictEqual(run(mw, { auth: basic('team', 'wrong') }).res.statusCode, 401);
    assert.strictEqual(run(mw, { auth: basic('other', 's3cret:with:colons') }).res.statusCode, 401);
    assert.strictEqual(run(mw, { auth: 'Bearer abc' }).res.statusCode, 401);
    assert.strictEqual(run(mw, { auth: 'Basic !!!' }).res.statusCode, 401);
});

test('right credentials pass, still noindex', () => {
    const { passed, res } = run(gate.middleware(env), { auth: basic('team', 's3cret:with:colons') });
    assert.strictEqual(passed, true);
    assert.strictEqual(res.headers['x-robots-tag'], 'noindex, nofollow');
});

test('loopback skips the password (deploy health check)', () => {
    const mw = gate.middleware(env);
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
        assert.strictEqual(run(mw, { address }).passed, true, address);
    }
});
