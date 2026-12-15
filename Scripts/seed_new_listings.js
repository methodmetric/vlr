/**
 * One-time seed for the automatic homepage "New Listings" slider.
 *
 * Gives the 5 properties that were on the hand-picked slider a `listedAt` date so
 * they are still there when the automatic slider goes live. Run it before the
 * deploy, on the server, from the git checkout, with /etc/vlr/env loaded:
 *
 *     node Scripts/seed_new_listings.js            # dry run: prints what would change and the expected slider
 *     node Scripts/seed_new_listings.js --apply    # writes listedAt on the 5 properties
 *
 * With --apply it runs `updateOne({ propertyId }, { $set: { listedAt } })` for each
 * and nothing else (no save(), so no hooks and no other field changes). Safe to
 * re-run: it sets the same dates again.
 */
'use strict';
var path = require('path');
var mongoose = require('../lib/mongooseCompat');
var config = require('config-lite')(path.join(__dirname, '..'));

var args = process.argv.slice(2);
var apply = false;
args.forEach(function (arg) {
    if (arg === '--apply') apply = true;
    else {
        console.error('Unknown argument: ' + arg);
        console.error('Options: --apply (the default is a dry run)');
        process.exit(1);
    }
});

var PropertyModel = require('../models/properties');
var newListings = require('../lib/newListings');
var seedData = require('../lib/newListingsSeed');

var uri = process.env.MONGO_URL || config.mongodb;

// Host and database only, never the credentials.
function describeTarget(url) {
    try {
        var u = new URL(url);
        return u.host + u.pathname;
    } catch (e) {
        return '(could not parse the connection string)';
    }
}

function iso(d) {
    return d ? new Date(d).toISOString() : '(none)';
}

function printRows(rows) {
    if (!rows.length) console.log('  (empty: the heading and slider would be hidden)');
    rows.forEach(function (r, i) {
        console.log('  ' + (i + 1) + '. id ' + r.propertyId + '  rent ' + r.rent + '  listedAt ' + iso(r.listedAt));
    });
}

async function main() {
    console.log('Database: ' + describeTarget(uri));
    console.log(apply ? 'APPLY: writing listedAt.\n' : 'DRY RUN: nothing will be written.\n');

    var ids = seedData.SEED.map(function (s) { return s.propertyId; });
    var docs = await PropertyModel.find({ propertyId: { $in: ids } }).lean().exec();
    var seedDocs = seedData.SEED.map(function (s) {
        return docs.filter(function (d) { return d.propertyId === s.propertyId; })[0] || null;
    });

    seedData.SEED.forEach(function (s, i) {
        var d = seedDocs[i];
        if (!d) {
            console.log('id ' + s.propertyId + ': WARNING not found');
            return;
        }
        console.log('id ' + s.propertyId + ': status ' + JSON.stringify(d.status) +
            '  rent ' + JSON.stringify(d.rent) + ' (' + typeof d.rent + ')' +
            '  coverImg ' + (d.coverImg ? 'yes' : 'NO') +
            '  listedAt now ' + iso(d.listedAt) + '  new ' + iso(s.listedAt));
        seedData.problems(d).forEach(function (p) { console.log('  WARNING: ' + p); });
    });

    if (apply) {
        console.log('');
        for (var i = 0; i < seedData.SEED.length; i++) {
            var s = seedData.SEED[i];
            var result = await PropertyModel.updateOne({ propertyId: s.propertyId }, { $set: { listedAt: s.listedAt } }).exec();
            console.log('id ' + s.propertyId + ': matched ' + result.matchedCount + ', modified ' + result.modifiedCount);
        }
    }

    var current = await newListings.findNewListings();
    if (!apply) {
        console.log('\nSlider right now (what the query returns today):');
        printRows(current);
        console.log('\nExpected slider after --apply:');
        printRows(seedData.expectedSlider(current, seedDocs, seedData.SEED));
    } else {
        console.log('\nSlider now (newListings.findNewListings):');
        printRows(current);
    }
}

mongoose.connect(uri).then(main).then(function () {
    return mongoose.connection.close();
}).then(function () {
    process.exit(0);
}, function (err) {
    console.error('Failed: ' + err.message);
    mongoose.connection.close().then(function () { process.exit(1); }, function () { process.exit(1); });
});
