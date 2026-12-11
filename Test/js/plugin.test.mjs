import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'));

test('plugin.json names Checksum 1.1.0', () => {
    assert.equal(manifest.name, 'Checksum');
    assert.equal(manifest.version, '1.1.0');
});
