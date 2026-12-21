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
        getHeader(k) { return headers[k.toLowerCase()]; },
        status(c) { this.statusCode = c; return this; },
        type(t) { headers['content-type'] = t; return this; },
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

test('stripTracking points the tag hosts at .invalid and leaves the rest', () => {
    const html = '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-X"></script>' +
        "<script>j.src='https://www.googletagmanager.com/gtag/js?id='+i;</script>" +
        '<script src="https://www.google-analytics.com/analytics.js"></script>' +
        '<a href="https://www.linkedin.com/company/vlr">in</a>';
    const out = gate.stripTracking(html);
    assert.doesNotMatch(out, /googletagmanager\.com\//);
    assert.doesNotMatch(out, /google-analytics\.com\//);
    assert.strictEqual((out.match(/\.invalid\//g) || []).length, 3);
    assert.match(out, /https:\/\/www\.linkedin\.com\/company\/vlr/);
});

test('through express: HTML pages lose tracking, JSON and other apps untouched', async () => {
    const express = require('express');
    const http = require('http');
    const page = '<script src="https://www.googletagmanager.com/gtm.js"></script>';
    const serve = (mw) => {
        const app = express();
        if (mw) app.use(mw);
        app.get('/page', (req, res) => res.send(page));
        app.get('/json', (req, res) => res.json({ src: 'https://www.googletagmanager.com/x' }));
        return new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    };
    const get = (s, path) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: s.address().port, path }, (r) => {
            let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve({ status: r.statusCode, body: b, headers: r.headers }));
        }).on('error', reject);
    });

    const gated = await serve(gate.middleware(env)); // loopback, so no password needed
    try {
        const p = await get(gated, '/page');
        assert.strictEqual(p.status, 200);
        assert.match(p.body, /googletagmanager\.com\.invalid\/gtm\.js/);
        assert.strictEqual(p.headers['x-robots-tag'], 'noindex, nofollow');
        const j = await get(gated, '/json');
        assert.match(j.body, /googletagmanager\.com\/x/);
    } finally { gated.close(); }

    const plain = await serve(gate.middleware({})); // production: gate off
    try {
        const p = await get(plain, '/page');
        assert.strictEqual(p.body, page);
        assert.strictEqual(p.headers['x-robots-tag'], undefined);
    } finally { plain.close(); }
});
