import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const { ALGORITHMS, create, createAll, _withLength } = require('../../Assets/js/checksum-hashers.js');
const vectors = JSON.parse(readFileSync(new URL('../Fixtures/vectors.json', import.meta.url), 'utf8'));
const names = ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'crc32'];
const seed = 0x5eedcafe;

function randomFrom(initialSeed) {
    let state = initialSeed;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
    };
}

function hex(bytes) {
    assert.ok(bytes instanceof Uint8Array);
    return Buffer.from(bytes).toString('hex');
}

function inputOf(vector) {
    const unit = Buffer.from(vector.input_hex, 'hex');
    const input = Buffer.alloc(unit.length * (vector.repeat ?? 1));
    if (input.length) input.fill(unit);
    return input;
}

function checkVector(hasher, vector, context) {
    const digests = hasher.digest();
    assert.deepEqual(Object.keys(digests), names);
    for (const algorithm of names) {
        assert.equal(hex(digests[algorithm]), vector[algorithm], `${context}: ${algorithm}`);
    }
}

test('classic scripts expose the same ordered algorithm API', () => {
    assert.deepEqual(ALGORITHMS, names);
    const context = {};
    runInNewContext(readFileSync(new URL('../../Assets/js/checksum-hashers.js', import.meta.url), 'utf8'), context);
    assert.deepEqual(Array.from(context.ChecksumHashers.ALGORITHMS), names);
    assert.throws(() => create('unknown'));
    assert.throws(() => create('constructor'));
});

for (const vector of vectors) {
    test(`vector ${vector.id} whole and chunked (seed 0x${seed.toString(16)})`, () => {
        const input = inputOf(vector);
        const whole = createAll();
        whole.update(input);
        checkVector(whole, vector, 'whole');

        const padded = new Uint8Array(input.length + 17);
        padded.set(input, 7);
        const chunked = createAll();
        const random = randomFrom(seed);
        chunked.update(padded.subarray(7, 7));
        for (let offset = 0; offset < input.length;) {
            const end = Math.min(offset + 1 + random() % 8192, input.length);
            chunked.update(padded.subarray(7 + offset, 7 + end));
            chunked.update(padded.subarray(7 + end, 7 + end));
            offset = end;
        }
        checkVector(chunked, vector, 'chunked');
    });

    if (vector.id.startsWith('boundary-')) {
        test(`vector ${vector.id} at every split across the final two blocks`, () => {
            const input = inputOf(vector);
            for (const algorithm of names) {
                const blockSize = algorithm === 'sha384' || algorithm === 'sha512' ? 128 : 64;
                for (let split = Math.max(0, input.length - 2 * blockSize); split <= input.length; split++) {
                    const hasher = create(algorithm);
                    hasher.update(input.subarray(0, split));
                    hasher.update(input.subarray(split));
                    assert.equal(hex(hasher.digest()), vector[algorithm], `${algorithm} at split ${split}`);
                }
            }
        });
    }
}

test(`64 random buffers up to 4 MiB against node:crypto (seed 0x${seed.toString(16)})`, () => {
    const random = randomFrom(seed);
    const maxBytes = 4 * 1024 * 1024;
    for (let sample = 0; sample < 64; sample++) {
        const input = Buffer.alloc(sample === 63 ? maxBytes : random() % maxBytes);
        for (let offset = 0; offset < input.length; offset++) input[offset] = random() & 0xff;

        const hasher = createAll();
        for (let offset = 0; offset < input.length;) {
            const end = Math.min(offset + 1 + random() % 65536, input.length);
            hasher.update(input.subarray(offset, end));
            offset = end;
        }
        const digests = hasher.digest();
        for (const algorithm of names.slice(0, -1)) {
            assert.equal(hex(digests[algorithm]), createHash(algorithm).update(input).digest('hex'),
                `sample ${sample}, ${input.length} bytes, ${algorithm}`);
        }
    }
});

for (const algorithm of names) {
    test(`${algorithm} length encoding across 32-bit carries`, () => {
        const finalByte = Uint8Array.of(0x61);
        for (const count of [2 ** 29 - 1, 2 ** 29, 2 ** 32 - 1, 2 ** 32]) {
            const hasher = create(algorithm);
            const blocks = [];
            _withLength(hasher, count, block => blocks.push(Buffer.from(block)));
            hasher.update(finalByte);
            const digest = hasher.digest();

            if (algorithm === 'crc32') {
                const ordinary = create(algorithm);
                ordinary.update(finalByte);
                assert.deepEqual(digest, ordinary.digest());
                assert.deepEqual(blocks, []);
                continue;
            }

            const wide = algorithm === 'sha384' || algorithm === 'sha512';
            const blockSize = wide ? 128 : 64;
            const lengthBytes = wide ? 16 : 8;
            const expected = Buffer.alloc(blockSize);
            expected.set([0x61, 0x80]);
            const bits = (BigInt(count) + 1n) * 8n;
            if (algorithm === 'md5') {
                expected.writeBigUInt64LE(bits, blockSize - lengthBytes);
            } else {
                expected.writeBigUInt64BE(bits, blockSize - 8);
            }
            assert.deepEqual(blocks, [expected], `${algorithm} after ${count} bytes and one update`);
        }
    });

    test(`${algorithm} rejects digest and updates after finalization`, () => {
        const hasher = create(algorithm);
        hasher.digest();
        assert.throws(() => hasher.digest());
        assert.throws(() => hasher.update(new Uint8Array()));
        assert.throws(() => hasher.update(Uint8Array.of(1)));
    });
}

test('SHA-384 uses its own IV and returns 48 bytes', () => {
    const input = Buffer.from('abc');
    const hasher = create('sha384');
    hasher.update(input);
    const digest = hasher.digest();
    assert.equal(digest.length, 48);
    assert.equal(hex(digest), createHash('sha384').update(input).digest('hex'));
    assert.notEqual(hex(digest), createHash('sha512').update(input).digest('hex').slice(0, 96));
});

test('createAll rejects digest and updates after finalization', () => {
    const hasher = createAll();
    hasher.digest();
    assert.throws(() => hasher.digest());
    assert.throws(() => hasher.update(new Uint8Array()));
});
