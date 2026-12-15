/**
 * Scrub a restored production dump for staging. Run by refresh-data.sh against
 * its throwaway mongod; never against a real database.
 *
 *     TEMP_URI=mongodb://… STAGING_ADMIN_PASSWORD=… node ops/staging/scrub.js
 *
 * The URI comes from the environment, not an argument, because it carries the
 * throwaway database's password.
 *
 * Refuses unless the database holds the marker collection refresh-data.sh
 * writes right after the restore, so it cannot be pointed at production or
 * staging by mistake. Then, in that database:
 *   1. drops every collection not in lib/stagingScrub.js COLLECTIONS (reported);
 *   2. masks personal fields and replaces admin passwords;
 *   3. scans every remaining document for email addresses that are neither
 *      masked nor staff, and exits 1 if it finds any (redacted in the output).
 * Exit 0 means the database is safe to copy to staging.
 */
'use strict';

var mongoose = require('mongoose');
var rules = require('../../lib/stagingScrub');

var MARKER = '_staging_scrub_marker';

async function main() {
    var uri = process.env.TEMP_URI;
    var adminPassword = process.env.STAGING_ADMIN_PASSWORD;
    if (!uri) throw new Error('TEMP_URI must be set to the throwaway database');
    if (!adminPassword || adminPassword.length < 12) {
        throw new Error('STAGING_ADMIN_PASSWORD must be set (12+ characters)');
    }
    await mongoose.connect(uri);
    var db = mongoose.connection.db;
    try {
        var names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(function (c) { return c.name; });
        if (names.indexOf(MARKER) === -1) {
            throw new Error('no ' + MARKER + ' collection: this is not a throwaway restore. Refusing.');
        }

        // 1. Default deny: anything not modelled is dropped here and never copied.
        var excluded = names.filter(function (n) { return n !== MARKER && rules.COLLECTIONS.indexOf(n) === -1; });
        for (var i = 0; i < excluded.length; i++) {
            var count = await db.collection(excluded[i]).countDocuments({});
            console.log('excluded  ' + excluded[i] + ' (' + count + ' documents)');
            await db.collection(excluded[i]).drop();
        }
        var missing = rules.COLLECTIONS.filter(function (n) { return names.indexOf(n) === -1; });
        missing.forEach(function (n) { console.log('absent    ' + n + ' (not in the dump)'); });

        // 2. Mask.
        var present = rules.COLLECTIONS.filter(function (n) { return names.indexOf(n) !== -1; });
        for (var j = 0; j < present.length; j++) {
            var name = present[j];
            var masked = 0;
            var cursor = db.collection(name).find({});
            for await (var doc of cursor) {
                var update = rules.maskUpdate(name, doc, { adminPassword: adminPassword });
                if (update) {
                    await db.collection(name).updateOne({ _id: doc._id }, { $set: update });
                    masked++;
                }
            }
            var total = await db.collection(name).countDocuments({});
            console.log('kept      ' + name + ' (' + total + ' documents' + (masked ? ', ' + masked + ' masked' : '') + ')');
        }

        // 3. Verify.
        var staffEmails = new Set();
        for (var k = 0; k < rules.STAFF_COLLECTIONS.length; k++) {
            var staffDocs = await db.collection(rules.STAFF_COLLECTIONS[k]).find({}, { projection: { email: 1 } }).toArray();
            staffDocs.forEach(function (d) { if (d.email) staffEmails.add(String(d.email).toLowerCase()); });
        }
        var leaks = [];
        for (var m = 0; m < present.length; m++) {
            for await (var d of db.collection(present[m]).find({})) {
                leaks = leaks.concat(rules.findLeaks(present[m], d, staffEmails));
            }
        }
        await db.collection(MARKER).drop();
        if (leaks.length) {
            console.error('\nFAILED: ' + leaks.length + ' email address(es) left after masking:');
            leaks.slice(0, 50).forEach(function (l) { console.error('  ' + l); });
            if (leaks.length > 50) console.error('  ... and ' + (leaks.length - 50) + ' more');
            console.error('Add a rule to lib/stagingScrub.js (or allow the domain) and re-run. Nothing was copied.');
            process.exitCode = 1;
            return;
        }
        console.log('\nverified: no unmasked email addresses outside staff records');
    } finally {
        await mongoose.connection.close();
    }
}

main().catch(function (err) {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
});
