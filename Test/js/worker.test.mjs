import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
require('../../Assets/js/checksum-hashers.js');
const { handleMessage, readResponse } = require('../../Assets/js/checksum-worker.js');
const vectors = JSON.parse(readFileSync(new URL('../Fixtures/vectors.json', import.meta.url), 'utf8'));
const algorithms = ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'crc32'];
const MiB = 1024 * 1024;
const location = new URL('https://kanboard.test/plugins/Checksum/Assets/js/checksum-worker.js');
const url = '/?controller=FileViewerController&action=download';

function expectedDigests(id) {
    const vector = vectors.find(entry => entry.id === id);
    return Object.fromEntries(algorithms.map(name => [name, vector[name]]));
}

async function run(request, overrides = {}) {
    const messages = [];
    const run = 97;
    await handleMessage({ run, ...request }, {
        post: msg => messages.push(msg),
        fetch: async () => assert.fail('Unexpected fetch'),
        now: () => 0,
        location,
        ...overrides,
    });
    assert.ok(messages.length > 0);
    assert.ok(messages.every(msg => msg.run === run));
    assert.ok(messages.slice(0, -1).every(msg => msg.type === 'progress'));
    assert.ok(['result', 'error'].includes(messages.at(-1).type));
    return messages;
}

function attachment(size, urlOverride = url) {
    return { kind: 'url', url: urlOverride, size };
}

function response(chunks) {
    return new Response(new ReadableStream({
        pull(controller) {
            const { done, value } = chunks.next();
            if (done) controller.close();
            else controller.enqueue(value);
        },
    }));
}

function assertError(messages, code, message) {
    const error = messages.at(-1);
    assert.deepEqual(Object.keys(error).sort(), ['code', 'message', 'run', 'type']);
    assert.equal(error.type, 'error');
    assert.equal(error.code, code);
    if (message) assert.match(error.message, message);
}

function assertResult(messages, digests, total) {
    assert.deepEqual(messages.at(-1), { run: 97, type: 'result', digests });
    assert.deepEqual(Object.keys(messages.at(-1).digests), algorithms);
    assert.deepEqual(messages.at(-2), { run: 97, type: 'progress', done: total, total });
}

test('the classic worker loads its hashers with the same version query and handles messages through onmessage', async () => {
    const workerUrl = new URL('../../Assets/js/checksum-worker.js', import.meta.url);
    const context = {
        TextEncoder,
        performance,
        location: new URL('?v=2.3.4', location),
        fetch: async () => assert.fail('Unexpected fetch'),
        postMessage(msg) { messages.push(JSON.parse(JSON.stringify(msg))); },
        importScripts(path) {
            assert.equal(path, './checksum-hashers.js?v=2.3.4');
            runInNewContext(readFileSync(new URL(path, workerUrl), 'utf8'), context);
        },
    };
    context.self = context;
    const messages = [];
    runInNewContext(readFileSync(workerUrl, 'utf8'), context);
    await context.onmessage({ data: { run: 97, kind: 'text', text: 'abc' } });
    assertResult(messages, expectedDigests('abc'), 3);
});

test('text and blob messages return the lowercase digests from the shared vectors', async () => {
    assertResult(await run({ kind: 'text', text: 'abc' }), expectedDigests('abc'), 3);
    const vector = vectors.find(entry => entry.id === 'nist-896');
    const bytes = Buffer.from(vector.input_hex, 'hex');
    assertResult(await run({ kind: 'blob', blob: new Blob([bytes]) }), expectedDigests(vector.id), bytes.length);
});

test('blob reads use one bounded slice at a time', async () => {
    const source = new Blob([Buffer.alloc(2 * MiB + 5, 0xba)]);
    const slices = [];
    let reading = false;
    const blob = {
        size: source.size,
        slice(start, end) {
            assert.equal(reading, false);
            slices.push([start, end]);
            return {
                async arrayBuffer() {
                    reading = true;
                    const read = await source.slice(start, end).arrayBuffer();
                    reading = false;
                    return read;
                },
            };
        },
    };
    const messages = await run({ kind: 'blob', blob });
    assert.equal(messages.at(-1).type, 'result');
    assert.deepEqual(slices, [[0, MiB], [MiB, 2 * MiB], [2 * MiB, source.size]]);
});

test('odd response boundaries and a single 5 MiB chunk give the Node digests', async () => {
    const backing = Buffer.alloc(5 * MiB + 7, 0x8c);
    const chunks = [Buffer.from('abc'), backing.subarray(7), Buffer.alloc(131, 0x11)];
    const total = chunks.reduce((size, chunk) => size + chunk.length, 0);
    const fetch = async (input, options) => {
        assert.equal(String(input), new URL(url, location).href);
        assert.deepEqual(options, { credentials: 'same-origin', redirect: 'error' });
        return response(chunks.values());
    };
    const messages = await run(attachment(total), { fetch });
    const digests = messages.at(-1).digests;
    for (const algorithm of algorithms.slice(0, -1)) {
        const oracle = createHash(algorithm);
        chunks.forEach(chunk => oracle.update(chunk));
        assert.equal(digests[algorithm], oracle.digest('hex'));
    }
    assert.match(digests.crc32, /^[0-9a-f]{8}$/);
    assertResult(messages, digests, total);

    const slices = [];
    await readResponse(response([chunks[1]].values()), 5 * MiB, {
        update: bytes => slices.push(bytes.length),
    }, { now: () => 0, progress: () => {} });
    assert.deepEqual(slices, Array(5).fill(MiB));
});

test('progress uses the elapsed time or byte threshold, then reports completion once', async () => {
    let time = 0;
    const total = 1000;
    const timeByRead = [0, 100, 249, 250, 251, 252, 253, 254];
    const sizes = [1, 1, 1, 1, 9, 1, 986];
    let index = 0;
    const reader = {
        async read() {
            time = timeByRead[index];
            if (index === sizes.length) return { done: true };
            return { value: new Uint8Array(sizes[index++]), done: false };
        },
        releaseLock() {},
    };
    const messages = await run(attachment(total), {
        now: () => time,
        fetch: async () => ({ status: 200, body: { getReader: () => reader } }),
    });
    assert.deepEqual(messages.slice(0, -1), [4, 14, total].map(done => ({
        run: 97, type: 'progress', done, total,
    })));
    assert.equal(messages.at(-1).type, 'result');
});

test('a short 200 response produces no digest and reports both sizes', async () => {
    const fetch = async () => response([new Uint8Array(90)].values());
    assertError(await run(attachment(100), { fetch }), 'short', /^The attachment ended early: got 90 of 100 bytes$/);
});

test('an oversized 200 response cancels immediately and produces no digest', async () => {
    const chunks = [new Uint8Array(100), new Uint8Array(10)].values();
    let readsAfterOverflow = 0;
    let cancellations = 0;
    let released = false;
    const reader = {
        async read() {
            const next = chunks.next();
            if (next.done) readsAfterOverflow++;
            return next;
        },
        cancel() {
            cancellations++;
            // A slow underlying cancellation must not delay the error message.
            return new Promise(() => {});
        },
        releaseLock() { released = true; },
    };
    const fetch = async () => ({ status: 200, body: { getReader: () => reader } });
    const messages = await run(attachment(100), { fetch });
    assert.equal(readsAfterOverflow, 0, 'read again after receiving excess bytes');
    assert.equal(cancellations, 1);
    assert.equal(released, true);
    assertError(messages, 'short', /^The attachment is larger than expected: got more than 100 bytes$/);
});

test('a genuine zero-byte attachment produces the empty-input digests', async () => {
    const fetch = async () => response([].values());
    assertResult(await run(attachment(0), { fetch }), expectedDigests('empty'), 0);
});

test('non-200 and missing response body use distinct error codes', async () => {
    assertError(await run(attachment(10), {
        fetch: async () => new Response(null, { status: 403 }),
    }), 'http', /HTTP 403/);
    assertError(await run(attachment(10), {
        fetch: async () => new Response(null),
    }), 'unsupported');
});

test('fetch TypeErrors report that a redirect or a lost connection may have occurred', async () => {
    assertError(await run(attachment(10), {
        fetch: async () => { throw new TypeError('Failed to fetch'); },
    }), 'redirect', /^Couldn't fetch the attachment — you may have been signed out or lost the connection\. Reload the page and try again\.$/);
});

test('cross-origin attachment URLs are refused before fetch', async () => {
    let fetched = false;
    const messages = await run(attachment(10, 'https://elsewhere.test/file'), {
        fetch: async () => { fetched = true; },
    });
    assert.equal(fetched, false);
    assertError(messages, 'read', /^Only this Kanboard's attachments can be checked$/);
});

test('a read failure on chunk three releases the reader and produces no digest', async () => {
    let reads = 0;
    let released = false;
    const reader = {
        async read() {
            if (++reads === 3) throw new TypeError('Storage read failed');
            return { done: false, value: new Uint8Array(10) };
        },
        releaseLock() { released = true; },
    };
    const fetch = async () => ({ status: 200, body: { getReader: () => reader } });
    const messages = await run(attachment(30), { fetch });
    assert.equal(reads, 3);
    assert.equal(released, true);
    assertError(messages, 'read', /Storage read failed/);
});

test('a 256 MiB stream matches the Node oracle with less than 64 MiB memory growth', async t => {
    const oracle = createHash('sha256');
    const usage = () => {
        const { arrayBuffers, heapUsed } = process.memoryUsage();
        return arrayBuffers + heapUsed;
    };
    const baseline = usage();
    let peak = baseline;
    function* chunks() {
        for (let index = 0; index < 256; index++) {
            const chunk = new Uint8Array(MiB).fill(index);
            oracle.update(chunk);
            peak = Math.max(peak, usage());
            yield chunk;
        }
    }
    const messages = await run(attachment(256 * MiB), { fetch: async () => response(chunks()) });
    assert.equal(messages.at(-1).type, 'result');
    assert.equal(messages.at(-1).digests.sha256, oracle.digest('hex'));
    const growth = Math.max(peak, usage()) - baseline;
    t.diagnostic(`Peak sampled memory growth: ${(growth / MiB).toFixed(2)} MiB`);
    assert.ok(growth < 64 * MiB);
});
