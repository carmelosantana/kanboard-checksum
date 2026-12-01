import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const { CodecError, encode, decodeBytes, decode, toHex, toBase64, parseExpected, identify } =
    require('../../Assets/js/checksum-codecs.js');

test('classic script exposes the codec API', () => {
    const context = { TextEncoder, TextDecoder };
    runInNewContext(readFileSync(new URL('../../Assets/js/checksum-codecs.js', import.meta.url), 'utf8'), context);
    assert.equal(context.ChecksumCodecs.encode('base64url', 'f'), 'Zg');
});

test('RFC 4648 base64 and base16 vectors encode and decode', () => {
    const vectors = [
        ['', '', ''],
        ['f', 'Zg==', '66'],
        ['fo', 'Zm8=', '666F'],
        ['foo', 'Zm9v', '666F6F'],
        ['foob', 'Zm9vYg==', '666F6F62'],
        ['fooba', 'Zm9vYmE=', '666F6F6261'],
        ['foobar', 'Zm9vYmFy', '666F6F626172'],
    ];
    for (const [text, base64, hex] of vectors) {
        const bytes = new TextEncoder().encode(text);
        assert.equal(toBase64(bytes), base64);
        assert.equal(toHex(bytes, true), hex);
        assert.equal(encode('base64', text), base64);
        assert.equal(encode('hex', text), hex.toLowerCase());
        assert.deepEqual(decode('base64', base64), { text });
        assert.deepEqual(decode('hex', hex), { text });
    }
});

test('base64url uses its own alphabet and accepts omitted or correct padding', () => {
    assert.equal(encode('base64', '✓'), '4pyT');
    assert.equal(encode('base64url', '😀'), '8J-YgA');
    assert.equal(encode('base64url', 'ÿÿ'), 'w7_Dvw');
    assert.deepEqual(decode('base64url', '8J-YgA'), { text: '😀' });
    assert.deepEqual(decode('base64url', 'Zg=='), { text: 'f' });
});

test('malformed input reports zero-based positions in the original string', () => {
    const invalid = [
        ['base64', 'ab$c', 2],
        ['base64', 'Zm8=\n', 4],
        ['base64', 'Zg', 2],
        ['base64', 'Zh==', 1],
        ['base64url', 'Zg=', 2],
        ['base64url', 'Zg===', 4],
        ['base64url', '8J+YgA', 2],
        ['hex', '01x0', 2],
        ['hex', '01f', 2],
        ['url', 'é %GG', 2],
        ['url', '%E2%9C', 0],
        ['url', 'x%F0%9F%98', 1],
    ];
    for (const [kind, input, position] of invalid) {
        assert.throws(() => decodeBytes(kind, input), {
            name: 'CodecError',
            position,
            message: new RegExp(` at ${position}$`),
        });
        assert.throws(() => decode(kind, input), CodecError);
    }
});

test('URL converts percent escapes to bytes and preserves literal text and plus signs', () => {
    assert.equal(encode('url', 'a b&c/é'), 'a%20b%26c%2F%C3%A9');
    assert.deepEqual(decode('url', '%E2%9C%93'), { text: '✓' });
    assert.deepEqual(decode('url', 'é+%E2%9C%93'), { text: 'é+✓' });
    assert.deepEqual(decodeBytes('url', '%FF'), Uint8Array.of(0xff));
    assert.deepEqual(decode('url', '%FF'), { hex: 'ff', notText: true });
    assert.deepEqual(decode('url', '%FF%FE%00'), { hex: 'fffe00', notText: true });
    assert.deepEqual(decode('url', '%E2%28'), { hex: 'e228', notText: true });
});

test('fatal UTF-8 decoding returns lowercase hex for binary and preserves a text BOM', () => {
    assert.deepEqual(decode('base64', '//4A'), { hex: 'fffe00', notText: true });
    assert.deepEqual(decode('base64url', '__4A'), { hex: 'fffe00', notText: true });
    assert.deepEqual(decode('hex', 'FFFE00'), { hex: 'fffe00', notText: true });
    assert.deepEqual(decode('hex', 'efbbbf61'), { text: '\ufeffa' });
});

const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const md5 = '900150983cd24fb0d6963f7d28e17f72';
const sha256Base64 = 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=';

test('expected checksums accept bare values and supported whole-line checksum formats', () => {
    const cases = [
        [sha256, sha256, null],
        [sha256.toUpperCase(), sha256, null],
        [`sha256:${sha256}`, sha256, 'sha256'],
        [`SHA256 (file.zip) = ${sha256}`, sha256, 'sha256'],
        [`${sha256}  file name.zip`, sha256, null],
        [`${sha256} *file.zip`, sha256, null],
        [`\n  ${sha256Base64}\r\n`, sha256, null],
        ['ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0', sha256, null],
        [`md5=${md5}`, md5, 'md5'],
        [`ShA-256:${sha256}`, sha256, 'sha256'],
        ['ab'.repeat(20), 'ab'.repeat(20), null],
        ['deadbeef', 'deadbeef', null],
        ['A'.repeat(22), '00'.repeat(16), null],
    ];
    for (const [input, hex, algorithm] of cases) {
        assert.deepEqual(parseExpected(input), {
            bytes: Uint8Array.from(Buffer.from(hex, 'hex')),
            algorithm,
        });
    }
});

test('expected checksums reject invalid widths, padding and extra text', () => {
    const invalid = [
        'hello',
        `${sha256} junk`,
        `${sha256Base64}=`,
        `sha256:${sha256}  file.zip`,
        `sha256 (file.zip) = ${sha256} junk`,
        `${sha256}  file.zip\n${sha256}`,
        `unknown:${sha256}`,
    ];
    for (const input of invalid) {
        assert.throws(() => parseExpected(input), { message: 'Not a checksum: use hex or base64' });
    }
});

test('expected checksum labels map accepted spellings to canonical algorithm IDs', () => {
    const cases = [
        ['md5', 16, ['md5']],
        ['sha1', 20, ['sha1', 'sha-1']],
        ['sha256', 32, ['sha256', 'sha-256']],
        ['sha384', 48, ['sha384', 'sha-384']],
        ['sha512', 64, ['sha512', 'sha-512']],
        ['crc32', 4, ['crc32', 'crc-32']],
    ];
    for (const [algorithm, length, spellings] of cases) {
        const hex = 'ab'.repeat(length);
        for (const spelling of spellings) {
            for (const label of [spelling, spelling.toUpperCase()]) {
                for (const input of [`${label}:${hex}`, `${label}=${hex}`, `${label} (file.zip) = ${hex}`]) {
                    assert.deepEqual(parseExpected(input), { bytes: new Uint8Array(length).fill(0xab), algorithm }, input);
                }
            }
        }
    }
});

test('expected checksums reject noncanonical labels in every labeled format', () => {
    const cases = [
        ['s-ha256', sha256], ['-sha256', sha256], ['sha256-', sha256], ['m-d5', md5],
        ['sha--256', sha256], ['sha_256', sha256],
    ];
    for (const [label, hex] of cases) {
        for (const input of [`${label}:${hex}`, `${label}=${hex}`, `${label} (file.zip) = ${hex}`]) {
            assert.throws(() => parseExpected(input), {
                name: 'CodecError',
                message: 'Not a checksum: use hex or base64',
            }, input);
        }
    }
});

test('identify maps supported byte lengths to algorithm IDs', () => {
    const lengths = [[4, 'crc32'], [16, 'md5'], [20, 'sha1'], [32, 'sha256'], [48, 'sha384'], [64, 'sha512']];
    for (const [length, algorithm] of lengths) assert.deepEqual(identify(length), [algorithm]);
    assert.deepEqual(identify(0), []);
    assert.deepEqual(identify(40), []);
});
