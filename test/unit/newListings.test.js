// New Listings: the listing rule and the homepage query (lib/newListings.js).
// No database: PropertyModel.find is replaced.
//     node --test test/unit/newListings.test.js
'use strict';
const test = require('node:test');
const { afterEach } = test;
const assert = require('node:assert');
const mongoose = require('../../lib/mongooseCompat');

const PropertyModel = require('../../models/properties');
const newListings = require('../../lib/newListings');

const REAL_FIND = PropertyModel.find;
afterEach(() => {
    PropertyModel.find = REAL_FIND;
});

test('isListing: any status other than Available becoming Available is a listing', () => {
    for (const oldStatus of [undefined, '', 'Rented', 'Coming Soon', 'Month-to-Month', 'Not list property']) {
        assert.strictEqual(newListings.isListing(oldStatus, 'Available'), true, 'from ' + JSON.stringify(oldStatus));
    }
});

test('isListing: Available to Available, and anything to another status, is not', () => {
    assert.strictEqual(newListings.isListing('Available', 'Available'), false);
    for (const oldStatus of [undefined, 'Available', 'Rented', 'Coming Soon']) {
        assert.strictEqual(newListings.isListing(oldStatus, 'Rented'), false);
    }
});

test('stampIfListing: stamps the given time on a listing', () => {
    const now = new Date('2026-12-15T10:00:00Z');
    const doc = { status: 'Available' };
    assert.strictEqual(newListings.stampIfListing(doc, 'Rented', now), true);
    assert.strictEqual(doc.listedAt, now);
});

test('stampIfListing: leaves an existing date alone on Available to Available', () => {
    const before = new Date('2026-12-01T00:00:00Z');
    const doc = { status: 'Available', listedAt: before };
    assert.strictEqual(newListings.stampIfListing(doc, 'Available', new Date()), false);
    assert.strictEqual(doc.listedAt, before);
});

test('stampIfListing: does not stamp when the new status is not Available', () => {
    const doc = { status: 'Rented' };
    assert.strictEqual(newListings.stampIfListing(doc, 'Available'), false);
    assert.strictEqual(doc.listedAt, undefined);
});

test('the query, sort and limit are the agreed rule', () => {
    assert.deepStrictEqual(newListings.QUERY, {
        status: 'Available',
        rent: { $gte: 5000 },
        listedAt: { $ne: null },
        coverImg: { $nin: [null, ''] }
    });
    assert.deepStrictEqual(newListings.SORT, { listedAt: -1, propertyId: -1 });
    assert.strictEqual(newListings.LIMIT, 12);
    assert.strictEqual(newListings.MIN_RENT, 5000);
});

test('findNewListings: runs the query with the sort and limit and resolves from exec()', async () => {
    const calls = {};
    const rows = [{ propertyId: 2 }, { propertyId: 1 }];
    PropertyModel.find = query => {
        calls.query = query;
        const chain = {
            sort: s => { calls.sort = s; return chain; },
            limit: n => { calls.limit = n; return chain; },
            exec: () => Promise.resolve(rows)
        };
        return chain;
    };
    const result = await newListings.findNewListings();
    assert.strictEqual(result, rows);
    assert.deepStrictEqual(calls.query, newListings.QUERY);
    assert.deepStrictEqual(calls.sort, newListings.SORT);
    assert.strictEqual(calls.limit, 12);
});

test('a new property has no listedAt (no default)', () => {
    const doc = new PropertyModel({ propertyId: 1 });
    assert.strictEqual(doc.listedAt, undefined);
    assert.ok(mongoose);
});
