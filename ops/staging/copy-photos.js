/**
 * Copy the photos staging needs from the live bucket into the staging bucket,
 * server-side (nothing is downloaded). Run by refresh-data.sh after the
 * scrubbed data is in the staging database, with the staging-sync key
 * (read-only on the live bucket, write on the staging bucket).
 *
 *     DB_URI=mongodb://… node ops/staging/copy-photos.js <staging bucket> [--apply]
 *
 * DB_URI is the masked database to read listings from (it may carry a password,
 * so it is not an argument).
 *
 * Copies <propertyId>/* for every property, whatever its status, and every
 * property in a showroom list (lib/stagingScrub.js photoPropertyIds), plus team/
 * and uploadForms/. About 15 GB the first time; later runs copy only changes.
 * Objects already in the staging bucket with the same size are skipped, so
 * re-runs only copy what changed. Dry run unless --apply.
 */
'use strict';

var AWS = require('aws-sdk');
var mongoose = require('mongoose');
var rules = require('../../lib/stagingScrub');

var SOURCE = 'vancouverluxuryrental.com';

function copySource(bucket, key) {
    return bucket + '/' + key.split('/').map(encodeURIComponent).join('/');
}

async function listPrefix(s3, bucket, prefix) {
    var objects = new Map();
    var token;
    do {
        var page = await s3.listObjectsV2({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }).promise();
        (page.Contents || []).forEach(function (o) { objects.set(o.Key, o.Size); });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
}

async function main() {
    var uri = process.env.DB_URI;
    var dest = process.argv[2];
    var apply = process.argv.indexOf('--apply') !== -1;
    if (!uri || !dest || dest === '--apply') throw new Error('usage: DB_URI=… copy-photos.js <staging bucket> [--apply]');
    if (rules.LIVE_BUCKETS.indexOf(dest) !== -1) throw new Error('destination ' + dest + ' is a live bucket. Refusing.');

    await mongoose.connect(uri);
    var properties, showrooms;
    try {
        var db = mongoose.connection.db;
        properties = await db.collection('properties').find({}, { projection: { propertyId: 1, status: 1 } }).toArray();
        showrooms = await db.collection('showrooms').find({}).toArray();
    } finally {
        await mongoose.connection.close();
    }

    var prefixes = rules.photoPropertyIds(properties, showrooms).map(function (id) { return id + '/'; })
        .concat(['team/', 'uploadForms/']);
    var s3 = new AWS.S3({ region: process.env.AWS_REGION || 'us-west-2' });
    var copied = 0, skipped = 0, bytes = 0, failed = 0;
    for (var i = 0; i < prefixes.length; i++) {
        var source = await listPrefix(s3, SOURCE, prefixes[i]);
        var existing = await listPrefix(s3, dest, prefixes[i]);
        for (var [key, size] of source) {
            if (existing.get(key) === size) { skipped++; continue; }
            if (apply) {
                try {
                    await s3.copyObject({ Bucket: dest, Key: key, CopySource: copySource(SOURCE, key),
                        MetadataDirective: 'COPY' }).promise();
                } catch (err) {
                    failed++;
                    console.error('copy failed: ' + key + ': ' + err.code);
                    continue;
                }
            }
            copied++;
            bytes += size;
        }
    }
    console.log((apply ? 'copied ' : 'would copy ') + copied + ' objects (' + (bytes / 1048576).toFixed(1) +
        ' MiB) for ' + (prefixes.length - 2) + ' listings plus team/ and uploadForms/; ' +
        skipped + ' already there' + (failed ? '; ' + failed + ' FAILED' : ''));
    if (failed) process.exitCode = 1;
}

main().catch(function (err) {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
});
