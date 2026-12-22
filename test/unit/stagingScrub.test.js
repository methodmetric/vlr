// lib/stagingScrub.js: the rules that turn a production dump into staging data.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const scrub = require('../../lib/stagingScrub');

const doc = (extra) => Object.assign({ _id: '65bee14cedeea53ae14cde31' }, extra);

test('users, viewing requests and leads lose every personal field', () => {
    const u = scrub.maskUpdate('users', doc({ email: 'jane@gmail.com', name: 'Jane', phone: '604-555-0101' }));
    assert.deepStrictEqual(u, {
        email: 'user-65bee14cedeea53ae14cde31@staging.invalid', name: 'Test User 4cde31', phone: ''
    });
    const s = scrub.maskUpdate('schedules', doc({ fullName: 'Jane', email: 'j@x.com', phone: 6045550101,
        message: 'call me', creditCard: '4111' }));
    assert.deepStrictEqual(s, {
        fullName: 'Test Viewer 4cde31', email: 'viewer-65bee14cedeea53ae14cde31@staging.invalid',
        phone: null, message: '', creditCard: ''
    });
    const l = scrub.maskUpdate('leads', doc({ fullName: 'Bob', email: 'b@x.com', phone: '1',
        location: '1234 W 5th Ave, Vancouver', comment: 'c' }));
    assert.deepStrictEqual(l, {
        fullName: 'Test Owner 4cde31', email: 'lead-65bee14cedeea53ae14cde31@staging.invalid', phone: '',
        location: '', comment: ''
    });
});

test('masked emails are unique per document (users.email is unique-indexed)', () => {
    const a = scrub.maskUpdate('users', { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }).email;
    const b = scrub.maskUpdate('users', { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb' }).email;
    assert.notStrictEqual(a, b);
});

test('admins keep name and email but get the staging password', () => {
    const u = scrub.maskUpdate('admins', doc({ email: 'agent@vlr.ca', name: 'Agent', hashed_password: 'prod', salt: 'prod' }),
        { adminPassword: 'staging-pass', salt: 'fixedsalt' });
    assert.deepStrictEqual(Object.keys(u).sort(), ['hashed_password', 'salt']);
    assert.strictEqual(u.salt, 'fixedsalt');
    assert.strictEqual(u.hashed_password, scrub.hashAdminPassword('staging-pass', 'fixedsalt'));
    assert.notStrictEqual(u.hashed_password, 'prod');
});

test('the staging hash matches what models/admins.js checks at login', () => {
    const AdminModel = require('../../models/admins').Admin;
    const u = scrub.maskUpdate('admins', doc({}), { adminPassword: 'staging-pass' });
    const admin = new AdminModel({ email: 'a@vlr.ca', hashed_password: u.hashed_password, salt: u.salt });
    assert.strictEqual(admin.authenticate('staging-pass'), true);
    assert.strictEqual(admin.authenticate('wrong'), false);
});

test('masking admins without a staging password refuses', () => {
    assert.throws(() => scrub.maskUpdate('admins', doc({})), /adminPassword/);
});

test('pageseos drops the editor email; other collections are untouched', () => {
    assert.deepStrictEqual(scrub.maskUpdate('pageseos', doc({ updatedBy: 'a@vlr.ca' })), { updatedBy: '' });
    assert.strictEqual(scrub.maskUpdate('pageseos', doc({ updatedBy: '' })), null);
    assert.strictEqual(scrub.maskUpdate('properties', doc({ address: '1 Main' })), null);
});

test('findLeaks flags any non-masked, non-staff email, anywhere in the document, redacted', () => {
    const staff = new Set(['agent@gmail.com']);
    const leaks = scrub.findLeaks('properties', doc({
        details: 'Contact owner at owner@hotmail.com or agent@gmail.com',
        nested: { list: ['x', { note: 'tenant@yahoo.ca' }] },
        email: 'user-1@staging.invalid',
        site: 'info@vancouverluxuryrealty.com'
    }), staff);
    assert.deepStrictEqual(leaks, [
        'properties 65bee14cedeea53ae14cde31: ***@hotmail.com',
        'properties 65bee14cedeea53ae14cde31: ***@yahoo.ca'
    ]);
    assert.ok(leaks.every(l => !l.includes('owner') && !l.includes('tenant')), 'addresses are not printed');
});

test('findLeaks skips staff collections and ignores Buffers and Dates', () => {
    assert.deepStrictEqual(scrub.findLeaks('admins', doc({ email: 'x@gmail.com' }), new Set()), []);
    assert.deepStrictEqual(scrub.findLeaks('meetteams', doc({ email: 'x@gmail.com' }), new Set()), []);
    assert.deepStrictEqual(scrub.findLeaks('users', doc({
        profile: { data: Buffer.from('a@b.com') }, createdAt: new Date()
    }), new Set()), []);
});

test('an unmasked user is caught by findLeaks', () => {
    assert.strictEqual(scrub.findLeaks('users', doc({ email: 'jane@gmail.com' }), new Set()).length, 1);
    const masked = Object.assign(doc({ email: 'jane@gmail.com' }), scrub.maskUpdate('users', doc({})));
    assert.deepStrictEqual(scrub.findLeaks('users', masked, new Set()), []);
});

test('pickLatestDump takes the newest backup name', () => {
    assert.strictEqual(scrub.pickLatestDump([
        'mongodump/vlr-prod-2026/VLR-20261102T194045Z.archive.gz',
        'mongodump/vlr-prod-2026/VLR-20261214T103012Z.archive.gz',
        'mongodump/vlr-prod-2026/VLR-20261213T103001Z.archive.gz',
        'mongodump/vlr-prod-2026/notes.txt'
    ]), 'mongodump/vlr-prod-2026/VLR-20261214T103012Z.archive.gz');
    assert.strictEqual(scrub.pickLatestDump([]), null);
});

test('stagingEnvProblems accepts a staging env and rejects production', () => {
    const staging = { ENABLE_EMAIL: 'false', ENABLE_DAILY_JOB: 'false', S3_BUCKET: 'vlr-staging',
        MONGO_URL: 'mongodb://127.0.0.1:27017/VLR' };
    assert.deepStrictEqual(scrub.stagingEnvProblems(staging), []);
    const prod = { ENABLE_EMAIL: 'true', ENABLE_DAILY_JOB: 'true', S3_BUCKET: 'vancouverluxuryrental.com' };
    assert.strictEqual(scrub.stagingEnvProblems(prod).length, 3);
    assert.strictEqual(scrub.stagingEnvProblems(Object.assign({}, staging, { S3_BUCKET: 'vlr-backup' })).length, 1);
    assert.strictEqual(scrub.stagingEnvProblems(Object.assign({}, staging, { ENABLE_EMAIL: undefined })).length, 1);
    assert.strictEqual(scrub.stagingEnvProblems(Object.assign({}, staging,
        { MONGO_URL: 'mongodb://32.191.149.254:27017/VLR' })).length, 1);
});

test('photoPropertyIds: every property whatever its status, plus the showroom lists, deduplicated', () => {
    // Every status, so a tester can set any Rented property to Available and still see its photos.
    const ids = scrub.photoPropertyIds(
        [{ propertyId: 12, status: 'Available' }, { propertyId: 7, status: 'Rented' }, { propertyId: 3 },
            { propertyId: 20, status: 'Not list property' }, { status: 'Available' }],
        [{ category: 'recentlyRentedProperties', value: ['7', '12', '45'] }, { category: 'faq', value: ['999'] }]
    );
    assert.deepStrictEqual(ids, ['3', '7', '12', '20', '45']);
});

test('the allowlist covers every model in models/', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const mongoose = require('../../lib/mongooseCompat');
    fs.readdirSync(path.join(__dirname, '..', '..', 'models')).forEach(f => require('../../models/' + f));
    const names = mongoose.modelNames().map(n => mongoose.model(n).collection.collectionName).sort();
    assert.deepStrictEqual(names, scrub.COLLECTIONS.slice().sort());
});
