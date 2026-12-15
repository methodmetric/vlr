// views/tenant-forms.ejs: download links built from stored file names.
// Renders the view, then runs its inline script against a stub jQuery to see
// the HTML it would insert. No server, browser or database.
//     node --test test/unit/tenantForms.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ejs = require('ejs');

const VIEWS = path.join(__dirname, '..', '..', 'views');
const BASE = 'https://s3.us-west-2.amazonaws.com/vlr-staging';

async function renderedLinks(files) {
    const value = JSON.stringify(files.map(f => ({ file: f, url: 'ignored' })));
    const html = await ejs.renderFile(path.join(VIEWS, 'tenant-forms.ejs'), {
        data: { category: 'uploadForms', value: [value] },
        s3BaseUrl: BASE,
        faqItems: [], structuredData: [], page: {}
    }, { views: [VIEWS] });
    const scripts = [...html.matchAll(/<script type='text\/javascript'>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    const script = scripts.find(s => s.includes('Forms Download'));
    assert.ok(script, 'forms script found intact');
    let inserted = null;
    const $ = arg => typeof arg === 'function'
        ? { ready: fn => fn() }
        : { html: h => { inserted = h; }, ready: fn => fn() };
    const document = { getElementById: () => ({ click() {} }) };
    new Function('$', 'document', script)($, document);
    return { html, inserted };
}

test('plain file name: link to the configured bucket', async () => {
    const { inserted } = await renderedLinks(['Pet Form.pdf']);
    assert.match(inserted, new RegExp('href="' + BASE + '/uploadForms/Pet%20Form\\.pdf"'));
    assert.match(inserted, /<span>Pet Form\.pdf<\/span>/);
});

test('"#" and "?" in a name are encoded, not read as fragment or query', async () => {
    const { inserted } = await renderedLinks(['Form #2?.pdf']);
    assert.ok(inserted.includes('/uploadForms/Form%20%232%3F.pdf"'), inserted);
});

test('markup in a name is shown as text, never inserted as HTML', async () => {
    const evil = 'x"><img src=x onerror=alert(1)>.pdf';
    const { inserted } = await renderedLinks([evil]);
    assert.ok(!inserted.includes('<img src=x'), inserted);
    assert.ok(inserted.includes('&lt;img src=x onerror=alert(1)&gt;.pdf'), inserted);
});

test('a name containing </script> cannot close the inline script', async () => {
    const { html, inserted } = await renderedLinks(['a</script><script>alert(1)</script>.pdf']);
    assert.ok(!html.includes('</script><script>alert(1)'), 'raw script break-out in page');
    assert.ok(inserted.includes('&lt;/script&gt;'), inserted);
});
