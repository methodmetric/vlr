'use strict';
// Homepage "New Listings": which properties show, and when a property counts as newly listed.
// The rule and the query live here so they can be tested without the routes.
var PropertyModel = require('../models/properties');

var MIN_RENT = 5000;
var LIMIT = 12;

// A property is (re)listed when it becomes Available from any other status,
// including no status at all (a brand-new property's first save).
function isListing(oldStatus, newStatus) {
  return oldStatus !== 'Available' && newStatus === 'Available';
}

// Sets doc.listedAt when the change from oldStatus to doc.status is a listing.
// Returns true when it stamped.
function stampIfListing(doc, oldStatus, now) {
  if (!isListing(oldStatus, doc.status)) return false;
  doc.listedAt = now || new Date();
  return true;
}

var QUERY = {
  status: 'Available',
  rent: { $gte: MIN_RENT },
  listedAt: { $ne: null },
  coverImg: { $nin: [null, ''] },
};
var SORT = { listedAt: -1, propertyId: -1 };

function findNewListings() {
  return PropertyModel.find(QUERY).sort(SORT).limit(LIMIT).exec();
}

module.exports = { isListing, stampIfListing, findNewListings, QUERY, SORT, LIMIT, MIN_RENT };
