// lib/s3Location.js: public S3 URLs built from the configured bucket and region.
// The production cases pin the URLs browsers ended up with before the bucket
// became configurable (only the host spelling and http -> https changed).

var test = require('node:test');
var assert = require('node:assert');
var s3Location = require('../../lib/s3Location');

var PROD = 'vancouverluxuryrental.com';

test('base URL is path-style in the given region', function () {
    assert.strictEqual(
        s3Location.bucketBaseUrl(PROD, 'us-west-2'),
        'https://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com'
    );
});

test('region defaults to us-west-2', function () {
    assert.strictEqual(
        s3Location.bucketBaseUrl(PROD),
        'https://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com'
    );
});

test('listing and favourites photo URL keeps the "+" for spaces', function () {
    // Before: http://vancouverluxuryrental.com.s3-website-us-west-2.amazonaws.com/4391/IMG+01.jpg,
    // rewritten in the browser to http://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com/4391/IMG+01.jpg
    assert.strictEqual(
        s3Location.photoUrlFor(PROD, 'us-west-2', '4391/IMG 01.jpg'),
        'https://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com/4391/IMG+01.jpg'
    );
});

test('object URL uses the key as given and drops leading slashes', function () {
    assert.strictEqual(
        s3Location.objectUrlFor(PROD, 'us-west-2', '/team/jane-doe.png'),
        'https://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com/team/jane-doe.png'
    );
    assert.strictEqual(
        s3Location.objectUrlFor(PROD, 'us-west-2', 'uploadForms/Pet Form.pdf'),
        'https://s3.us-west-2.amazonaws.com/vancouverluxuryrental.com/uploadForms/Pet Form.pdf'
    );
});

test('another bucket and region flow through', function () {
    assert.strictEqual(
        s3Location.photoUrlFor('vlr-staging', 'ca-central-1', '12/a b.jpg'),
        'https://s3.ca-central-1.amazonaws.com/vlr-staging/12/a+b.jpg'
    );
});

test('the configured helpers use config.bucket and AWS_REGION', function () {
    var saved = process.env.AWS_REGION;
    try {
        process.env.AWS_REGION = 'eu-west-1';
        assert.strictEqual(
            s3Location.objectUrl('x.jpg'),
            'https://s3.eu-west-1.amazonaws.com/' + s3Location.bucket() + '/x.jpg'
        );
    } finally {
        if (saved === undefined) delete process.env.AWS_REGION;
        else process.env.AWS_REGION = saved;
    }
});
