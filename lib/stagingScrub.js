/**
 * Rules for turning a production database dump into staging data.
 * Pure functions, unit-tested in test/unit/stagingScrub.test.js; applied by
 * ops/staging/scrub.js inside a throwaway mongod (see ops/staging/README.md).
 *
 * Tenant and lead data is covered by BC's PIPA, so the approach is default-deny:
 *  - only the collections in COLLECTIONS reach staging; anything else in the
 *    dump (sessions, vendor leftovers) is excluded and reported;
 *  - personal fields in those collections are replaced or blanked;
 *  - findLeaks() then walks every string of every copied document and fails
 *    the run on an email address that is neither masked nor staff.
 *
 * Staff (admins, meetteams) keep their names and emails: listings are matched
 * to agents by admin name, and staff log in to staging with their email. Admin
 * passwords are replaced, so production hashes (salted SHA-1) never leave
 * production.
 */

var crypto = require('crypto');

var MASK_DOMAIN = 'staging.invalid';

// Mongoose collection names of every model in models/. Only these are copied.
var COLLECTIONS = [
    'admins', 'attributes', 'dbstatuses', 'leads', 'meetteams', 'pageseos',
    'properties', 'propertyfavorites', 'redirects', 'schedules', 'showrooms', 'users'
];

// Collections whose people are staff: their emails are allowed to remain.
var STAFF_COLLECTIONS = ['admins', 'meetteams'];

// Domains that may appear in listing text and settings (the business's own).
var ALLOWED_DOMAINS = [MASK_DOMAIN, 'vancouverluxuryrealty.com', 'vancouverluxuryrentals.com', 'vlr.ca'];

function shortId(doc) {
    return String(doc._id).slice(-6);
}

function maskedEmail(prefix, doc) {
    return prefix + '-' + String(doc._id) + '@' + MASK_DOMAIN;
}

/**
 * The $set for one document of `collection`, or null when nothing changes.
 * Admin passwords need `opts.adminPassword`; without it the call throws, so a
 * run can never copy production hashes by omission.
 */
function maskUpdate(collection, doc, opts) {
    opts = opts || {};
    switch (collection) {
        case 'users':
            return {
                email: maskedEmail('user', doc),
                name: 'Test User ' + shortId(doc),
                phone: ''
            };
        case 'schedules':
            return {
                fullName: 'Test Viewer ' + shortId(doc),
                email: maskedEmail('viewer', doc),
                phone: null,
                message: '',
                creditCard: ''
            };
        case 'leads':
            return {
                fullName: 'Test Owner ' + shortId(doc),
                email: maskedEmail('lead', doc),
                phone: '',
                location: '',   // the owner's property address
                comment: ''
            };
        case 'admins':
            if (!opts.adminPassword) throw new Error('adminPassword is required to mask admins');
            var salt = opts.salt || crypto.randomBytes(12).toString('hex');
            return {
                salt: salt,
                hashed_password: hashAdminPassword(opts.adminPassword, salt)
            };
        case 'pageseos':
            return doc.updatedBy ? { updatedBy: '' } : null;
        default:
            return null;
    }
}

/** Same scheme as models/admins.js encryptPassword, so staging logins work. */
function hashAdminPassword(password, salt) {
    return crypto.createHmac('sha1', salt).update(password).digest('hex');
}

var EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

/** Every email-like substring in `value` (walks objects and arrays). */
function emailsIn(value, out) {
    out = out || [];
    if (typeof value === 'string') {
        var m;
        EMAIL_RE.lastIndex = 0;
        while ((m = EMAIL_RE.exec(value))) out.push({ email: m[0], domain: m[1].toLowerCase() });
    } else if (Array.isArray(value)) {
        value.forEach(function (v) { emailsIn(v, out); });
    } else if (value && typeof value === 'object' && !Buffer.isBuffer(value) &&
            !(value instanceof Date) && !(value._bsontype)) {
        Object.keys(value).forEach(function (k) { emailsIn(value[k], out); });
    }
    return out;
}

/**
 * Leaks in one scrubbed document: email addresses outside ALLOWED_DOMAINS
 * that are not a staff address. `staffEmails` is a Set of lowercase emails
 * from STAFF_COLLECTIONS. Returns redacted descriptions, never the address.
 */
function findLeaks(collection, doc, staffEmails) {
    if (STAFF_COLLECTIONS.indexOf(collection) !== -1) return [];
    return emailsIn(doc).filter(function (e) {
        return ALLOWED_DOMAINS.indexOf(e.domain) === -1 && !staffEmails.has(e.email.toLowerCase());
    }).map(function (e) {
        return collection + ' ' + String(doc._id) + ': ***@' + e.domain;
    });
}

/** Latest dump key: the backup names them VLR-<UTC stamp>.archive.gz, so the largest name wins. */
function pickLatestDump(keys) {
    var dumps = (keys || []).filter(function (k) { return /VLR-[0-9TZ]+\.archive\.gz$/.test(k); }).sort();
    return dumps.length ? dumps[dumps.length - 1] : null;
}

var LIVE_BUCKETS = ['vancouverluxuryrental.com', 'vlr-backup'];

/**
 * Reasons this environment is not a staging box (empty when it is). The
 * refresh refuses to run unless the instance's own env says email and the
 * daily job are off and its bucket is not a live one, which production never is.
 */
function stagingEnvProblems(env) {
    var problems = [];
    if (env.ENABLE_EMAIL !== 'false') problems.push('ENABLE_EMAIL must be "false" on staging');
    if (env.ENABLE_DAILY_JOB !== 'false') problems.push('ENABLE_DAILY_JOB must be "false" on staging');
    if (!env.S3_BUCKET) problems.push('S3_BUCKET is not set');
    else if (LIVE_BUCKETS.indexOf(env.S3_BUCKET) !== -1) problems.push('S3_BUCKET is a live bucket (' + env.S3_BUCKET + ')');
    var url = env.MONGO_URL || '';
    if (url && !/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
        problems.push('MONGO_URL must point at this machine (localhost or 127.0.0.1)');
    }
    return problems;
}

/**
 * Property ids whose photos staging copies: every property, whatever its status, so a
 * tester can set any listing to Available and see its photos, plus the showroom lists.
 */
function photoPropertyIds(properties, showrooms) {
    var ids = new Set();
    (properties || []).forEach(function (p) {
        if (p.propertyId != null) ids.add(String(p.propertyId));
    });
    (showrooms || []).forEach(function (s) {
        if (/Properties$/.test(s.category || '')) (s.value || []).forEach(function (id) { ids.add(String(id)); });
    });
    return Array.from(ids).sort(function (a, b) { return Number(a) - Number(b) || (a < b ? -1 : 1); });
}

module.exports = {
    MASK_DOMAIN: MASK_DOMAIN,
    COLLECTIONS: COLLECTIONS,
    STAFF_COLLECTIONS: STAFF_COLLECTIONS,
    ALLOWED_DOMAINS: ALLOWED_DOMAINS,
    LIVE_BUCKETS: LIVE_BUCKETS,
    maskUpdate: maskUpdate,
    hashAdminPassword: hashAdminPassword,
    emailsIn: emailsIn,
    findLeaks: findLeaks,
    pickLatestDump: pickLatestDump,
    stagingEnvProblems: stagingEnvProblems,
    photoPropertyIds: photoPropertyIds
};
