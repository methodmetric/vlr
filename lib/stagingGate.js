/**
 * Password gate for the staging site.
 *
 * When STAGING_BASIC_AUTH is set to "user:password", every request must carry
 * those HTTP Basic credentials, every response tells search engines not to
 * index it, and HTML pages have their analytics and ads tags disabled (see
 * TRACKING_HOSTS). When it is unset or empty (production, local dev) the gate does
 * nothing.
 *
 * Requests from the server itself (loopback) skip the password, so deploy.sh's
 * health check (curl http://localhost/) still gets a 200. Through Cloudflare the
 * remote address is always Cloudflare's, never loopback.
 */

var crypto = require('crypto');

var REALM = 'VLR staging';

// Tracking hosts the views load tags from (Tag Manager, gtag, Google Ads,
// Universal Analytics). On staging each HTML page has them rewritten to
// "<host>.invalid", which never resolves, so no tag loads and nothing reaches
// production's analytics or ads accounts. The pages' own dataLayer.push calls
// guard with `window.dataLayer || []`, so they stay harmless.
var TRACKING_HOSTS = /\b(www\.googletagmanager\.com|www\.google-analytics\.com)\b/g;

function stripTracking(html) {
    return html.replace(TRACKING_HOSTS, '$1.invalid');
}

// Wraps res.send so HTML strings (what res.render sends) lose their tracking.
function blockTracking(res) {
    var send = res.send;
    res.send = function (body) {
        if (typeof body === 'string') {
            var type = String(res.getHeader('Content-Type') || '');
            if (type === '' || type.indexOf('text/html') === 0) body = stripTracking(body);
        }
        arguments[0] = body;
        return send.apply(this, arguments);
    };
}

/** Parses "user:password". Returns null when unset, throws when malformed. */
function parseSetting(value) {
    if (value === undefined || value === '') return null;
    var i = value.indexOf(':');
    if (i < 1 || i === value.length - 1) {
        throw new Error('STAGING_BASIC_AUTH must be "user:password" (both non-empty)');
    }
    return { user: value.slice(0, i), password: value.slice(i + 1) };
}

function isLoopback(address) {
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

// Compares two strings in constant time for a given length.
function safeEqual(a, b) {
    var ha = crypto.createHash('sha256').update(String(a)).digest();
    var hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

function credentialsFrom(header) {
    var m = /^Basic\s+(.+)$/i.exec(header || '');
    if (!m) return null;
    var decoded = Buffer.from(m[1], 'base64').toString('utf8');
    var i = decoded.indexOf(':');
    if (i < 0) return null;
    return { user: decoded.slice(0, i), password: decoded.slice(i + 1) };
}

/**
 * Express middleware, or null when the gate is off. Takes the environment so
 * tests can pass their own.
 */
function middleware(env) {
    var setting = parseSetting((env || process.env).STAGING_BASIC_AUTH);
    if (!setting) return null;

    return function stagingGate(req, res, next) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        blockTracking(res);
        if (isLoopback(req.socket && req.socket.remoteAddress)) return next();

        var given = credentialsFrom(req.headers.authorization);
        // Check both parts, always, so a wrong user and a wrong password take the same time.
        var userOk = safeEqual(given ? given.user : '', setting.user);
        var passwordOk = safeEqual(given ? given.password : '', setting.password);
        if (given && userOk && passwordOk) return next();

        res.setHeader('WWW-Authenticate', 'Basic realm="' + REALM + '", charset="UTF-8"');
        res.status(401).type('text/plain').send('Authentication required.');
    };
}

module.exports = {
    middleware: middleware,
    parseSetting: parseSetting,
    stripTracking: stripTracking
};
