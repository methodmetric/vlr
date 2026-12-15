/**
 * Where the site's S3 objects live, and their public URLs.
 *
 * The bucket comes from config (`S3_BUCKET` in production, see config/*.js)
 * and the region from `AWS_REGION`, so staging can use its own bucket. Build
 * every browser-facing S3 URL here; never write a bucket name or region into
 * a route or a view.
 *
 * URLs are path-style (https://s3.<region>.amazonaws.com/<bucket>/<key>): the
 * production bucket name contains dots, which breaks TLS certificate matching
 * on virtual-hosted-style URLs (<bucket>.s3.amazonaws.com).
 */

var path = require('path');
var config = require('config-lite')(path.join(__dirname, '..'));

var DEFAULT_REGION = 'us-west-2';

/** Base URL of a bucket: https://s3.<region>.amazonaws.com/<bucket> */
function bucketBaseUrl(bucket, region) {
    return 'https://s3.' + (region || DEFAULT_REGION) + '.amazonaws.com/' + bucket;
}

/** Public URL of one object. The key is used as given (no encoding). */
function objectUrlFor(bucket, region, key) {
    return bucketBaseUrl(bucket, region) + '/' + String(key).replace(/^\/+/, '');
}

/**
 * URL of a property photo as the listing and favourites pages have always
 * emitted it: spaces in the key become "+". Kept as-is so production URLs do
 * not change.
 */
function photoUrlFor(bucket, region, key) {
    return objectUrlFor(bucket, region, String(key).replace(/ /g, '+'));
}

function region() {
    return process.env.AWS_REGION || DEFAULT_REGION;
}

module.exports = {
    bucket: function () { return config.bucket; },
    region: region,
    baseUrl: function () { return bucketBaseUrl(config.bucket, region()); },
    objectUrl: function (key) { return objectUrlFor(config.bucket, region(), key); },
    photoUrl: function (key) { return photoUrlFor(config.bucket, region(), key); },
    // Pure versions, for tests.
    bucketBaseUrl: bucketBaseUrl,
    objectUrlFor: objectUrlFor,
    photoUrlFor: photoUrlFor
};
