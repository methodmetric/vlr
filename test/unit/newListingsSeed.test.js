// New Listings seed: the fixed table and the "expected slider" the dry run prints.
//     node --test test/unit/newListingsSeed.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SEED, problems, compareBySort, expectedSlider } = require('../../lib/newListingsSeed');
const newListings = require('../../lib/newListings');

const byId = docs => docs.reduce((m, d) => { if (d) m[d.propertyId] = d; return m; }, {});
const good = id => ({ propertyId: id, status: 'Available', rent: 6000, coverImg: 'a.jpg' });

test('seed: the five starting properties with the agreed dates', () => {
    assert.deepStrictEqual(
        SEED.map(s => [s.propertyId, s.listedAt.toISOString()]),
        [
            [4954, '2026-12-01T00:05:00.000Z'],
            [6045, '2026-12-01T00:04:00.000Z'],
            [6155, '2026-12-01T00:03:00.000Z'],
            [6214, '2026-12-01T00:02:00.000Z'],
            [6215, '2026-12-01T00:01:00.000Z']
        ]
    );
});

test('expectedSlider: with an empty slider now, the seed shows in order 4954, 6045, 6155, 6214, 6215', () => {
    const docs = SEED.map(s => good(s.propertyId));
    const slider = expectedSlider([], byId(docs), SEED);
    assert.deepStrictEqual(slider.map(r => r.propertyId), [4954, 6045, 6155, 6214, 6215]);
});

test('expectedSlider: rows already listed are merged and sorted newest first, capped at 12', () => {
    const later = [];
    for (let i = 0; i < 10; i++) later.push({ propertyId: 7000 + i, rent: 5000, listedAt: new Date('2026-12-10T00:00:0' + i + 'Z') });
    const slider = expectedSlider(later, byId(SEED.map(s => good(s.propertyId))), SEED);
    assert.strictEqual(slider.length, 12);
    assert.deepStrictEqual(slider.slice(0, 3).map(r => r.propertyId), [7009, 7008, 7007]);
    assert.deepStrictEqual(slider.slice(10).map(r => r.propertyId), [4954, 6045]);
});

test('expectedSlider: a seed property that would not qualify is left out', () => {
    const docs = SEED.map(s => good(s.propertyId));
    docs[1].status = 'Rented';
    docs[2].coverImg = '';
    docs[3].rent = 4999;
    docs[4] = null;
    assert.deepStrictEqual(expectedSlider([], byId(docs), SEED).map(r => r.propertyId), [4954]);
});

test('compareBySort: ties on date break by propertyId descending', () => {
    const d = new Date('2026-12-01T00:00:00Z');
    assert.ok(compareBySort({ propertyId: 2, listedAt: d }, { propertyId: 1, listedAt: d }) < 0);
});

test('problems: names what would keep a property off the slider', () => {
    assert.deepStrictEqual(problems(good(1)), []);
    assert.deepStrictEqual(problems(null), ['not found']);
    assert.strictEqual(problems(Object.assign(good(1), { status: 'Rented' })).length, 1);
    assert.strictEqual(problems(Object.assign(good(1), { rent: 4999 })).length, 1);
    assert.strictEqual(problems(Object.assign(good(1), { coverImg: undefined })).length, 1);
    assert.ok(/string/.test(problems(Object.assign(good(1), { rent: '6000' }))[0]));
});

test('expectedSlider: a seed property that already has a listedAt keeps its date', () => {
    const relisted = new Date('2027-01-10T00:00:00Z');
    const docs = SEED.map(s => good(s.propertyId));
    docs[2].listedAt = relisted; // 6155 was re-listed after go-live
    const slider = expectedSlider([{ propertyId: 6155, rent: 6000, listedAt: relisted }], byId(docs), SEED);
    assert.strictEqual(slider[0].propertyId, 6155);
    assert.strictEqual(slider[0].listedAt, relisted);
    assert.strictEqual(slider.length, 5);
});

test('compareBySort matches newListings.SORT', () => {
    assert.deepStrictEqual(newListings.SORT, { listedAt: -1, propertyId: -1 });
    const d = new Date('2026-12-01T00:00:00Z');
    const rows = [{ propertyId: 1, listedAt: d }, { propertyId: 3, listedAt: d }, { propertyId: 2, listedAt: d }];
    assert.deepStrictEqual(rows.sort(compareBySort).map(r => r.propertyId), [3, 2, 1]);
    const older = { propertyId: 9, listedAt: new Date('2026-11-01T00:00:00Z') };
    assert.strictEqual(compareBySort(older, rows[0]) > 0, true);
});
