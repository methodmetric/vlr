/**
 * Download the newest production database dump from s3://vlr-backup.
 * Run by refresh-data.sh with the staging-sync key (read-only on the backups).
 *
 *     node ops/staging/fetch-latest-dump.js <output file>
 *
 * Prints the S3 key it downloaded. Uses AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY /
 * AWS_REGION from the environment.
 */
'use strict';

var fs = require('fs');
var AWS = require('aws-sdk');
var rules = require('../../lib/stagingScrub');

var BUCKET = 'vlr-backup';
var PREFIX = 'mongodump/vlr-prod-2026/';

async function listKeys(s3) {
    var keys = [];
    var token;
    do {
        var page = await s3.listObjectsV2({ Bucket: BUCKET, Prefix: PREFIX, ContinuationToken: token }).promise();
        (page.Contents || []).forEach(function (o) { keys.push(o.Key); });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
}

async function main() {
    var out = process.argv[2];
    if (!out) throw new Error('usage: fetch-latest-dump.js <output file>');
    var s3 = new AWS.S3({ region: process.env.AWS_REGION || 'us-west-2' });
    var key = rules.pickLatestDump(await listKeys(s3));
    if (!key) throw new Error('no dumps under s3://' + BUCKET + '/' + PREFIX);
    await new Promise(function (resolve, reject) {
        var file = fs.createWriteStream(out, { mode: 0o600 });
        s3.getObject({ Bucket: BUCKET, Key: key }).createReadStream()
            .on('error', reject)
            .pipe(file)
            .on('error', reject)
            .on('finish', resolve);
    });
    console.log('s3://' + BUCKET + '/' + key + ' -> ' + out + ' (' + fs.statSync(out).size + ' bytes)');
}

main().catch(function (err) {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
});
