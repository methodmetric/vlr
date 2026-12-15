// New Listings: the admin save stamps listedAt, the daily job guard, and the homepage endpoint.
// No database: model methods are replaced, and lib/mongo (which would connect)
// is stubbed before routes/properties.js loads.
//     node --test test/unit/newListingsRoutes.test.js
'use strict';
const test = require('node:test');
const { afterEach } = test;
const assert = require('node:assert');
const express = require('express');
const mongoose = require('../../lib/mongooseCompat');

const mongoPath = require.resolve('../../lib/mongo');
require.cache[mongoPath] = { id: mongoPath, filename: mongoPath, loaded: true, exports: mongoose };

// The S3 signer runs offline but wants credentials; never real ones.
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'test-key';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'test-secret';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-west-2';

const PropertyModel = require('../../models/properties');
const PropertyFavoriteModel = require('../../models/propertyFavorite');
const dbStatusModel = require('../../models/dbStatus');
const AdminModel = require('../../models/admins').Admin;
const setAvailable = require('../../lib/setAvailable');
const propertiesRouter = require('../../routes/properties');

const REAL = {
    findOne: PropertyModel.findOne,
    find: PropertyModel.find,
    save: PropertyModel.prototype.save,
    adminFindOne: AdminModel.findOne,
    favFind: PropertyFavoriteModel.find,
    dbStatus: dbStatusModel.findOneAndUpdate
};
afterEach(() => {
    PropertyModel.findOne = REAL.findOne;
    PropertyModel.find = REAL.find;
    PropertyModel.prototype.save = REAL.save;
    AdminModel.findOne = REAL.adminFindOne;
    PropertyFavoriteModel.find = REAL.favFind;
    dbStatusModel.findOneAndUpdate = REAL.dbStatus;
});

async function withApp(fn, opts) {
    opts = opts || {};
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const role = req.get('x-test-role');
        if (role) req.user = { role, email: 'admin@test.local' };
        req.session = opts.sessionUser ? { user: { _id: 'u1' } } : {};
        next();
    });
    app.use('/properties', propertiesRouter);
    app.use((err, req, res, next) => res.status(500).json({ error: String(err.message || err) }));
    const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)); });
    try {
        await fn('http://127.0.0.1:' + server.address().port + '/properties');
    } finally {
        server.close();
    }
}

const SUPER = { 'x-test-role': 'SuperAdmin', 'content-type': 'application/json' };

// A stored property as the route sees it: a plain object with save().
function stored(fields) {
    const doc = Object.assign({ propertyId: 7001, rent: 6000 }, fields);
    doc.saved = null;
    doc.save = function (cb) { this.saved = Object.assign({}, this); cb(null, this); };
    return doc;
}

function put(base, id, body) {
    return fetch(base + '/id/' + id, { method: 'PUT', headers: SUPER, body: JSON.stringify(body) });
}

// ---------------------------------------------------------------------------
// PUT /properties/id/:id stamps listedAt
// ---------------------------------------------------------------------------

test('PUT: Coming Soon to Available stamps listedAt', async () => {
    const doc = stored({ status: 'Coming Soon' });
    PropertyModel.findOne = (q, cb) => cb(null, doc);
    AdminModel.findOne = () => {}; // the back-on-market email path: no mail code runs
    const before = Date.now();
    await withApp(async base => {
        const res = await put(base, 7001, { form: { status: 'Available', rent: '6000' } });
        assert.strictEqual(res.status, 200);
    });
    assert.ok(doc.saved.listedAt instanceof Date);
    assert.ok(doc.saved.listedAt.getTime() >= before);
});

test('PUT: Available to Available with a different rent keeps listedAt', async () => {
    const listedAt = new Date('2026-12-01T00:05:00Z');
    const doc = stored({ status: 'Available', listedAt });
    PropertyModel.findOne = (q, cb) => cb(null, doc);
    AdminModel.findOne = () => {};
    await withApp(async base => {
        const res = await put(base, 7001, { form: { status: 'Available', rent: '7500' } });
        assert.strictEqual(res.status, 200);
    });
    assert.strictEqual(doc.saved.listedAt, listedAt);
});

test('PUT: a listedAt in the request is ignored, on a listing and on a plain save', async () => {
    const forged = '2020-01-01T00:00:00.000Z';
    AdminModel.findOne = () => {};

    const listing = stored({ status: 'Rented' });
    PropertyModel.findOne = (q, cb) => cb(null, listing);
    const before = Date.now();
    await withApp(async base => {
        await put(base, 7001, { listedAt: forged, form: { status: 'Available', listedAt: forged } });
    });
    assert.ok(listing.saved.listedAt.getTime() >= before, 'stamped now, not the forged date');

    const listedAt = new Date('2026-12-01T00:05:00Z');
    const plain = stored({ status: 'Available', listedAt });
    PropertyModel.findOne = (q, cb) => cb(null, plain);
    await withApp(async base => {
        await put(base, 7001, { listedAt: forged, form: { status: 'Available', listedAt: forged } });
    });
    assert.strictEqual(plain.saved.listedAt, listedAt);

    const rented = stored({ status: 'Available', listedAt });
    PropertyModel.findOne = (q, cb) => cb(null, rented);
    await withApp(async base => {
        await put(base, 7001, { listedAt: forged, form: { status: 'Rented', listedAt: forged } });
    });
    assert.strictEqual(rented.saved.listedAt, listedAt, 'marking Rented never touches the date');
});

test('PUT: a new property saved as Available is stamped, one saved as Coming Soon is not', async () => {
    PropertyModel.findOne = (q, cb) => cb(null, null);
    const saved = [];
    PropertyModel.prototype.save = function (cb) { saved.push(this); cb(null, this); };
    dbStatusModel.findOneAndUpdate = () => ({ exec: cb => cb(null, {}) });
    await withApp(async base => {
        assert.strictEqual((await put(base, 7100, { form: { status: 'Available' } })).status, 200);
        assert.strictEqual((await put(base, 7101, { form: { status: 'Coming Soon' } })).status, 200);
    });
    assert.ok(saved[0].listedAt instanceof Date);
    assert.strictEqual(saved[1].listedAt, undefined);
});

// ---------------------------------------------------------------------------
// lib/setAvailable.js (the daily job and the back-on-market email)
// ---------------------------------------------------------------------------

test('sendAvailableForProperty: Rented to Available stamps, Available to Available does not re-date', () => {
    AdminModel.findOne = (q, cb) => cb(null, null);
    PropertyFavoriteModel.find = (q, cb) => cb(null, [{ users: [] }]);

    const listedAt = new Date('2026-12-01T00:05:00Z');
    const already = stored({ status: 'Available', listedAt });
    setAvailable.sendAvailableForProperty(already);
    assert.strictEqual(already.saved.listedAt, listedAt);

    const rented = stored({ status: 'Rented' });
    setAvailable.sendAvailableForProperty(rented);
    assert.strictEqual(rented.saved.status, 'Available');
    assert.ok(rented.saved.listedAt instanceof Date);
});
