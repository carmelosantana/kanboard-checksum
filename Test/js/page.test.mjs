import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { create, verdict, SELECTORS } = require('../../Assets/js/checksum.js');
const vectors = JSON.parse(readFileSync(new URL('../Fixtures/vectors.json', import.meta.url), 'utf8'));
const { id, input_hex, ...abc } = vectors.find(vector => vector.id === 'abc');
const { sha256 } = abc;

class Element {
    constructor({ id = '', dataset = {}, hidden = false, value = '', disabled = false } = {}) {
        Object.assign(this, { id, dataset, hidden, value, disabled });
        this.textContent = '';
        this.attributes = new Map();
        this.listeners = new Map();
    }

    addEventListener(type, listener) {
        this.listeners.set(type, listener);
    }

    fire(type, fields = {}) {
        const event = { preventDefault() {}, stopPropagation() {}, ...fields };
        return this.listeners.get(type)?.(event);
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    getAttribute(name) {
        return this.attributes.get(name);
    }

    focus() {}
}

function setup({ attachment, clipboard, brokenWorker = false, lang = 'en-US' } = {}) {
    const nodes = new Map();
    const selection = { range: null, removeAllRanges() {}, addRange(range) { this.range = range; } };
    const root = new Element({
        dataset: {
            workerUrl: '/plugins/Checksum/Assets/js/checksum-worker.js',
            sourceUrl: attachment?.url ?? '',
            sourceName: attachment?.name ?? '',
            sourceSize: attachment?.size ?? '',
        },
    });
    root.ownerDocument = {
        documentElement: { lang },
        createRange: () => ({ selectNodeContents(node) { this.node = node; } }),
        getSelection: () => selection,
    };
    const el = selector => nodes.get(selector)?.[0];
    root.querySelector = el;
    root.querySelectorAll = selector => nodes.get(selector) ?? [];
    function add(selector, options) {
        const element = new Element(options);
        nodes.set(selector, [...(nodes.get(selector) ?? []), element]);
        if (element.id) {
            nodes.set('#' + element.id, [element]);
            nodes.set(`[id="${element.id}"]`, [element]);
        }
        return element;
    }

    const tabs = ['hash', 'verify', 'codec'].map(tab => add('[data-tab]', {
        id: 'checksum-' + tab + '-tab', dataset: { tab },
    }));
    const sources = (attachment ? ['text', 'file', 'attachment'] : ['text', 'file'])
        .map(source => add('[data-source]', { dataset: { source } }));
    for (const kind of ['text', 'file']) {
        const panel = add('[data-source-panel]', { dataset: { sourcePanel: kind } });
        if (kind === 'file') nodes.set('[data-drop-zone]', [panel]);
    }
    const formats = ['hex', 'HEX', 'base64'].map(format => add('[data-format]', { dataset: { format } }));
    const directions = ['encode', 'decode'].map(direction => add('[data-direction]', { dataset: { direction } }));
    for (const id of [
        'checksum-text', 'checksum-file', 'checksum-expected', 'checksum-hash-panel',
        'checksum-codec-panel', 'checksum-codec-input',
    ]) add(null, { id });
    add(null, { id: 'checksum-codec', value: 'base64' });
    for (const selector of [
        '[data-verify]', '[data-verdict]', '[data-verdict-title]', '[data-verdict-body]', '[data-file-details]',
        '[data-file-name]', '[data-file-size]', '[data-hash-progress]', '[data-cancel]', '[data-progress]',
        '[data-hash-status]', '[data-download]', '[data-codec-status]', '[data-copy-status]', '[data-swap]',
    ]) add(selector, { hidden: true });

    el('[data-file-size]').textContent = attachment?.sizeLabel ?? '';

    for (const algorithm of Object.keys(abc)) add('[data-algorithm]', { dataset: { algorithm } });
    const copies = {};
    for (const id of [...Object.keys(abc).map(name => 'checksum-digest-' + name), 'checksum-codec-output']) {
        add('[data-copy-output]', { id });
        copies[id] = add('[data-copy-target]', { dataset: { copyTarget: id, checksumCopy: '' }, disabled: true });
    }

    const timers = new Map();
    const workers = [];
    let nextTimer = 0;
    class Worker {
        constructor(url) {
            assert.equal(url, root.dataset.workerUrl);
            if (brokenWorker) throw new Error('Worker blocked');
            workers.push(this);
        }

        postMessage(job) {
            assert.equal(this.job, undefined);
            this.job = job;
        }

        emit(message) {
            this.onmessage?.({ data: { run: this.job.run, ...message } });
        }

        terminate() {
            this.terminated = true;
        }
    }
    create({
        root, Worker, clipboard,
        setTimeout(fn, delay) {
            timers.set(++nextTimer, { fn, delay });
            return nextTimer;
        },
        clearTimeout: id => timers.delete(id),
    });

    return {
        el, tabs, sources, formats, directions, copies, selection, workers, timers,
        input(selector, value) {
            el(selector).value = value;
            el(selector).fire('input');
        },
        tick() {
            for (const [id, { fn, delay }] of [...timers]) {
                assert.equal(delay, 150);
                timers.delete(id);
                fn();
            }
        },
    };
}

function assertCleared(page) {
    assert.equal(page.el('#checksum-digest-sha256').textContent, '');
    assert.equal(page.el('[data-verdict]').hidden, true);
    assert.equal(page.el('[data-verdict-title]').textContent, '');
    assert.equal(page.el('[data-verdict-body]').textContent, '');
    assert.equal(page.copies['checksum-digest-sha256'].dataset.checksumCopy, '');
    assert.equal(page.copies['checksum-digest-sha256'].disabled, true);
}

test('Verify labels the shared panel and only the current job updates its contents', () => {
    const page = setup();
    page.tabs[1].fire('click');
    assert.deepEqual(page.tabs.map(tab => tab.getAttribute('aria-selected')), ['false', 'true', 'false']);
    assert.equal(page.el('#checksum-hash-panel').getAttribute('aria-labelledby'), 'checksum-verify-tab');
    assert.equal(page.el('[data-verify]').hidden, false);
    page.input('#checksum-expected', sha256);
    page.input('#checksum-text', 'abc');
    page.tick();
    const [first] = page.workers;
    assert.equal(first.job.kind, 'text');
    assert.equal(first.job.text, 'abc');
    first.emit({ type: 'result', digests: abc });
    assert.equal(page.el('[data-verdict-title]').textContent, 'Checksum matches — SHA-256');
    assert.equal(page.el('#checksum-digest-sha256').textContent, sha256);
    assert.equal(page.copies['checksum-digest-sha256'].dataset.checksumCopy, sha256);

    page.input('#checksum-text', 'def');
    assertCleared(page);
    page.tick();
    const second = page.workers[1];
    assert.notEqual(first.job.run, second.job.run);
    assert.equal(first.terminated, true);
    second.emit({ run: first.job.run, type: 'error', code: 'read', message: 'old error' });
    assert.equal(page.el('[data-hash-status]').hidden, true);
    first.emit({ type: 'progress', done: 3, total: 3 });
    assert.equal(page.el('[data-progress]').value, 0);
    first.emit({ type: 'result', digests: abc });
    assertCleared(page);
    second.emit({ type: 'error', code: 'read', message: 'Current read error' });
    assert.equal(page.el('[data-hash-status]').textContent, 'Current read error');
    assertCleared(page);
});

test('source change and Cancel terminate work, invalidate results and clear the debounce', () => {
    const page = setup();
    page.input('#checksum-text', 'a');
    page.input('#checksum-text', 'ab');
    assert.equal(page.timers.size, 1);
    assert.equal(page.el('[data-hash-progress]').hidden, false);
    page.el('[data-cancel]').fire('click');
    assertCleared(page);
    assert.equal(page.timers.size, 0);
    page.tick();
    assert.equal(page.workers.length, 0);
    assert.equal(page.el('[data-hash-status]').textContent, 'Cancelled');

    page.input('#checksum-text', 'abc');
    page.tick();
    const [first] = page.workers;
    page.sources[1].fire('click');
    assert.equal(first.terminated, true);
    assertCleared(page);
    first.emit({ type: 'result', digests: abc });
    assertCleared(page);

    const blob = { name: '<file>.zip', size: 3 };
    page.el('#checksum-file').files = [blob];
    page.el('#checksum-file').fire('change');
    const second = page.workers[1];
    assert.equal(second.job.kind, 'blob');
    assert.equal(second.job.blob, blob);
    assert.equal(page.el('[data-file-name]').textContent, blob.name);
    second.emit({ type: 'progress', done: 1, total: 2 });
    assert.equal(page.el('[data-progress]').value, 50);
    page.el('[data-cancel]').fire('click');
    assert.equal(second.terminated, true);
    second.emit({ type: 'error', code: 'read', message: 'old error' });
    assert.equal(page.el('[data-hash-status]').textContent, 'Cancelled');
    assertCleared(page);
});

test('an empty text box never starts a job and deleting text clears the results', () => {
    const page = setup();
    page.tick();
    assert.equal(page.workers.length, 0);
    page.input('#checksum-text', 'abc');
    page.tick();
    page.workers[0].emit({ type: 'result', digests: abc });
    assert.equal(page.el('#checksum-digest-sha256').textContent, sha256);

    page.input('#checksum-text', '');
    assert.equal(page.el('#checksum-digest-sha256').textContent, '');
    assert.equal(page.timers.size, 0);
    assert.equal(page.el('[data-hash-progress]').hidden, true);
    page.tick();
    assert.equal(page.workers.length, 1);
});

test('the attachment keeps its server size label and local file sizes use the page language', () => {
    const attachment = { url: '/download', size: '3145745', sizeLabel: '3,145,745 octets (3.0 MiB)' };
    for (const [lang, expected] of [
        ['en-US', '3,145,745 bytes (3.0 MiB)'],
        ['de-DE', '3.145.745 bytes (3,0 MiB)'],
    ]) {
        const page = setup({ attachment, lang });
        assert.equal(page.el('[data-file-size]').textContent, attachment.sizeLabel);
        page.el('#checksum-file').files = [{ name: 'local.zip', size: 3145745 }];
        page.el('#checksum-file').fire('change');
        assert.equal(page.el('[data-file-size]').textContent, expected);
        page.sources[2].fire('click');
        assert.equal(page.el('[data-file-size]').textContent, attachment.sizeLabel);
    }
});

test('clicking the active attachment retries after Cancel and after a read error', () => {
    const page = setup({ attachment: { url: '/download', size: '12' } });
    const button = page.sources[2];
    const [first] = page.workers;
    button.fire('click');
    assert.equal(page.workers.length, 1);

    page.el('[data-cancel]').fire('click');
    assert.equal(first.terminated, true);
    button.fire('click');
    assert.equal(page.workers.length, 2, 'Cancel allows retrying the active attachment');
    const second = page.workers[1];
    assert.deepEqual(second.job, { ...first.job, run: second.job.run });
    assert.notEqual(second.job.run, first.job.run);
    assert.equal(page.el('[data-hash-status]').hidden, true);
    first.emit({ type: 'error', code: 'read', message: 'Stale error' });
    assert.equal(page.el('[data-hash-status]').hidden, true);

    second.emit({ type: 'error', code: 'read', message: 'Read error' });
    button.fire('click');
    assert.equal(page.workers.length, 3, 'An error allows retrying the active attachment');
    const third = page.workers[2];
    assert.deepEqual(third.job, { ...first.job, run: third.job.run });
    assert.notEqual(third.job.run, second.job.run);
    assert.equal(page.el('[data-hash-status]').hidden, true);
    third.emit({ type: 'result', digests: abc });
    button.fire('click');
    assert.equal(page.workers.length, 3);
    assert.equal(page.el('#checksum-digest-sha256').textContent, sha256);
});

test('digest rows use a full-width value below the algorithm and Copy button on phones', () => {
    const css = readFileSync(new URL('../../Assets/css/checksum.css', import.meta.url), 'utf8');
    const phone = css.match(/@media\s*\(max-width:\s*40rem\)\s*\{([\s\S]*?)^\}/m)?.[1] ?? '';
    assert.match(phone, /\[data-digests\][^{]*\btr\b[^{}]*\{[^}]*display:\s*grid/);
    assert.match(phone, /\[data-digests\][^{]*\btd\b[^{}]*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
});

test('exports the attribute selectors used by the binding', () => {
    assert.ok(Array.isArray(SELECTORS));
    assert.ok(SELECTORS.includes('[data-tab]'));
    assert.ok(SELECTORS.includes('[data-copy-target]'));
    assert.ok(SELECTORS.every(selector => /^\[[^\]]+\]$/.test(selector)));
});

test('replacing an auto-started attachment with text ignores all attachment messages', () => {
    const url = '/?controller=FileViewerController';
    const page = setup({ attachment: { url, size: '12', name: '<attachment>.zip' } });
    const [attachment] = page.workers;
    assert.deepEqual(attachment.job, { run: attachment.job.run, kind: 'url', url, size: 12 });
    assert.equal(page.el('[data-file-name]').textContent, '<attachment>.zip');
    page.sources[0].fire('click');
    page.input('#checksum-text', 'abc');
    assert.equal(attachment.terminated, true);
    page.tick();
    page.workers[1].emit({ type: 'result', digests: abc });
    attachment.emit({ type: 'result', digests: { ...abc, sha256: '0'.repeat(64) } });
    attachment.emit({ type: 'error', code: 'short', message: 'old error' });
    assert.equal(page.el('#checksum-digest-sha256').textContent, sha256);
    assert.equal(page.el('[data-hash-status]').hidden, true);
});

test('invalid attachment metadata starts no worker and a zero byte attachment is valid', () => {
    for (const size of ['', ' ', '-1', '1.5', '9007199254740992']) {
        const page = setup({ attachment: { url: '/download', size } });
        assert.equal(page.workers.length, 0, JSON.stringify(size));
        assert.match(page.el('[data-hash-status]').textContent, /Couldn't read the attachment/);
    }
    const page = setup({ attachment: { url: '/download', size: '0' } });
    assert.equal(page.workers[0].job.size, 0);
    page.workers[0].emit({ type: 'error', code: 'unsupported', message: 'Download it, then choose the file.' });
    assert.equal(page.el('[data-download]').hidden, false);
    assert.equal(page.el('[data-download]').getAttribute('href'), '/download');
});

test('format switches update outputs and copy values without another job', () => {
    const page = setup();
    page.input('#checksum-text', 'abc');
    page.tick();
    page.workers[0].emit({ type: 'result', digests: abc });
    for (const [index, expected] of [
        [1, sha256.toUpperCase()], [2, Buffer.from(sha256, 'hex').toString('base64')], [0, sha256],
    ]) {
        page.formats[index].fire('click');
        assert.equal(page.el('#checksum-digest-sha256').textContent, expected);
        assert.equal(page.copies['checksum-digest-sha256'].dataset.checksumCopy, expected);
    }
    page.tick();
    assert.equal(page.workers.length, 1);
});

test('codecs still work when Worker construction throws, including Swap and decode failures', () => {
    const page = setup({ brokenWorker: true });
    page.input('#checksum-text', 'abc');
    page.tick();
    assert.match(page.el('[data-hash-status]').textContent, /can't run Checksum's hashing worker/);
    page.tabs[2].fire('click');
    assert.equal(page.el('#checksum-hash-panel').hidden, true);
    assert.equal(page.el('#checksum-codec-panel').hidden, false);
    page.input('#checksum-codec-input', '<b>café</b>');
    const output = page.el('#checksum-codec-output');
    const encoded = Buffer.from('<b>café</b>').toString('base64');
    assert.equal(output.textContent, encoded);
    page.el('[data-swap]').fire('click');
    assert.equal(page.el('#checksum-codec-input').value, encoded);
    assert.equal(page.directions[1].getAttribute('aria-pressed'), 'true');
    assert.equal(output.textContent, '<b>café</b>');
    page.input('#checksum-codec-input', '/w==');
    assert.equal(output.textContent, 'ff');
    assert.equal(page.el('[data-codec-status]').textContent, 'Not text — shown as hex');
    page.input('#checksum-codec-input', '*');
    assert.equal(output.textContent, '');
    assert.equal(page.copies['checksum-codec-output'].dataset.checksumCopy, '');
    assert.match(page.el('[data-codec-status]').textContent, /unexpected character at 0/);
});

for (const outcome of ['success', 'missing', 'rejected']) {
    test(`copy with clipboard ${outcome}`, async () => {
        const writes = [];
        const clipboard = outcome === 'missing' ? undefined : {
            async writeText(value) {
                writes.push(value);
                if (outcome === 'rejected') throw new Error('Permission denied');
            },
        };
        const page = setup({ clipboard });
        page.tabs[2].fire('click');
        page.input('#checksum-codec-input', 'abc');
        await page.copies['checksum-codec-output'].fire('click');
        assert.deepEqual(writes, outcome === 'missing' ? [] : ['YWJj']);
        assert.equal(page.el('[data-copy-status]').textContent,
            outcome === 'success' ? 'Copied' : 'Press Ctrl+C to copy');
        assert.equal(page.selection.range?.node, outcome === 'success' ? undefined : page.el('#checksum-codec-output'));
        for (const button of Object.values(page.copies)) {
            assert.equal(button.dataset.copy, undefined);
        }
    });
}

test('verdict distinguishes matching, mismatching, labelled, blank and invalid checksums', () => {
    assert.deepEqual(verdict(abc, 'SHA-256: ' + sha256.toUpperCase()), {
        tone: 'success',
        title: 'Checksum matches — SHA-256',
        body: "This file matches the checksum you supplied. A match doesn't show who made the file — get the checksum from a source you trust. MD5, SHA-1 and CRC32 only catch accidents, not tampering.",
    });
    assert.deepEqual(verdict(abc, 'sha1=' + sha256), {
        tone: 'error', title: "That's 32 bytes; SHA-1 checksums are 20 bytes.", body: '',
    });
    const labelled = verdict(abc, 'sha1=' + '0'.repeat(40));
    assert.equal(labelled.title, 'Checksum differs');
    assert.match(labelled.body, /SHA-1/);
    assert.doesNotMatch(labelled.body, /SHA-256/);
    const unlabelled = verdict(abc, '0'.repeat(64));
    assert.equal(unlabelled.title, 'Checksum differs');
    assert.match(unlabelled.body, /SHA-256/);
    assert.equal(verdict(abc, ' ').tone, 'info');
    assert.equal(verdict(abc, '???').title, 'Not a checksum: use hex or base64');
});
