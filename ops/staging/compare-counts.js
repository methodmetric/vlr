/**
 * After refresh-data.sh copies the masked database to staging, check that it
 * landed: every allowlisted collection has the same document count in the
 * target (TARGET_URL) as in the masked copy (TEMP_URI), and the copy is not
 * empty. Exits 1 otherwise. A mongorestore that silently restores nothing
 * (for instance a database name in its --uri) fails here.
 */
'use strict';

var mongoose = require('mongoose');
var rules = require('../../lib/stagingScrub');

async function counts(uri) {
    var conn = await mongoose.createConnection(uri).asPromise();
    try {
        var out = {};
        for (var i = 0; i < rules.COLLECTIONS.length; i++) {
            out[rules.COLLECTIONS[i]] = await conn.db.collection(rules.COLLECTIONS[i]).countDocuments({});
        }
        return out;
    } finally {
        await conn.close();
    }
}

async function main() {
    if (!process.env.TEMP_URI || !process.env.TARGET_URL) throw new Error('TEMP_URI and TARGET_URL must be set');
    var source = await counts(process.env.TEMP_URI);
    var target = await counts(process.env.TARGET_URL);
    var total = 0, bad = [];
    rules.COLLECTIONS.forEach(function (c) {
        total += source[c];
        if (source[c] !== target[c]) bad.push(c + ': masked copy ' + source[c] + ', staging ' + target[c]);
    });
    if (!total) bad.push('the masked copy is empty');
    if (bad.length) {
        console.error('FAILED: staging does not match the masked copy:\n  ' + bad.join('\n  '));
        process.exitCode = 1;
        return;
    }
    console.log('staging matches the masked copy (' + total + ' documents in ' + rules.COLLECTIONS.length + ' collections)');
}

main().catch(function (err) {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
});
