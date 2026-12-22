// views/myFavorites.ejs: its inline script must parse. A stray "\" after a
// statement once made the whole block a SyntaxError, so the page never ran.
//     node --test test/unit/myFavorites.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('myFavorites inline script parses', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'views', 'myFavorites.ejs'), 'utf8');
    const blocks = [...src.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    assert.ok(blocks.length > 0, 'found an inline script');
    blocks.forEach((js, i) => {
        // Output tags become a literal; the page has no logic tags inside scripts.
        const stubbed = js.replace(/<%[-=][\s\S]*?%>/g, '[]');
        assert.ok(!/<%/.test(stubbed), 'script ' + (i + 1) + ' has EJS logic tags; extend this test');
        assert.doesNotThrow(() => new Function(stubbed), 'script ' + (i + 1));
    });
});
