'use strict';
// Starting data for the automatic New Listings slider (Scripts/seed_new_listings.js).
// Pure functions, so the seed table and the "expected slider" can be tested without a database.
var newListings = require('./newListings');

// The 5 properties on the slider before it became automatic. The old slider showed
// them in ascending id order and the new one is newest first, so 4954 gets the latest date.
var SEED = [
  { propertyId: 4954, listedAt: new Date('2026-12-01T00:05:00Z') },
  { propertyId: 6045, listedAt: new Date('2026-12-01T00:04:00Z') },
  { propertyId: 6155, listedAt: new Date('2026-12-01T00:03:00Z') },
  { propertyId: 6214, listedAt: new Date('2026-12-01T00:02:00Z') },
  { propertyId: 6215, listedAt: new Date('2026-12-01T00:01:00Z') },
];

// Why a property would not show on the slider, as plain-language warnings.
// Empty when it would. The "has a date" rule is not checked: the seed gives it one.
function problems(doc) {
  if (!doc) return ['not found'];
  var out = [];
  if (doc.status !== 'Available') out.push('status is ' + JSON.stringify(doc.status) + ', not Available');
  if (typeof doc.rent !== 'number') out.push('rent is a ' + typeof doc.rent + ' (' + JSON.stringify(doc.rent) + '), so the rent filter will not match it');
  else if (doc.rent < newListings.MIN_RENT) out.push('rent ' + doc.rent + ' is under ' + newListings.MIN_RENT);
  if (!doc.coverImg) out.push('no cover image');
  return out;
}

// Same order as newListings.SORT: listedAt newest first, then propertyId descending.
function compareBySort(a, b) {
  var byDate = b.listedAt.getTime() - a.listedAt.getTime();
  if (byDate !== 0) return byDate;
  return b.propertyId - a.propertyId;
}

// The slider as it will look after --apply: the rows the live query returns now,
// with the seed dates laid over them for seed properties that would qualify and
// have no listedAt yet. A property that already has a date keeps it, as --apply does.
// seedDocsById: the seed properties as stored now, keyed by propertyId (missing ones absent).
function expectedSlider(currentRows, seedDocsById, seed) {
  var byId = {};
  currentRows.forEach(function (row) {
    byId[row.propertyId] = { propertyId: row.propertyId, rent: row.rent, listedAt: row.listedAt };
  });
  seed.forEach(function (entry) {
    var doc = seedDocsById[entry.propertyId];
    if (!doc || problems(doc).length > 0) {
      delete byId[entry.propertyId];
    } else if (doc.listedAt) {
      byId[entry.propertyId] = { propertyId: entry.propertyId, rent: doc.rent, listedAt: doc.listedAt };
    } else {
      byId[entry.propertyId] = { propertyId: entry.propertyId, rent: doc.rent, listedAt: entry.listedAt };
    }
  });
  return Object.keys(byId)
    .map(function (id) { return byId[id]; })
    .sort(compareBySort)
    .slice(0, newListings.LIMIT);
}

module.exports = { SEED, problems, compareBySort, expectedSlider };
