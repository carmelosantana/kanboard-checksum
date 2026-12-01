(function (global) {
    'use strict';

    const codecs = typeof module === 'undefined' ? global.ChecksumCodecs : require('./checksum-codecs.js');
    const algorithms = {
        md5: 'MD5',
        sha1: 'SHA-1',
        sha256: 'SHA-256',
        sha384: 'SHA-384',
        sha512: 'SHA-512',
        crc32: 'CRC32',
    };
    const trust = "This file matches the checksum you supplied. A match doesn't show who made the file — get the checksum from a source you trust. MD5, SHA-1 and CRC32 only catch accidents, not tampering.";
    const workerUnavailable = "This browser can't run Checksum's hashing worker";

    function compare(digests, expected) {
        if (!expected.trim()) {
            return { tone: 'info', title: 'Enter an expected checksum', body: '' };
        }

        let parsed;
        try {
            parsed = codecs.parseExpected(expected);
        } catch (error) {
            return { tone: 'error', title: error.message, body: '' };
        }

        const { bytes, algorithm } = parsed;
        const candidates = algorithm ? [algorithm] : codecs.identify(bytes.length);
        const hex = codecs.toHex(bytes);
        const match = candidates.find(name => digests[name] === hex);
        if (match) {
            return {
                tone: 'success', title: 'Checksum matches — ' + algorithms[match], body: trust, match,
            };
        }
        return {
            tone: 'error', title: 'Checksum differs',
            body: 'Compared against ' + candidates.map(name => algorithms[name]).join(', ') + '.',
        };
    }

    function verdict(digests, expected) {
        const { tone, title, body } = compare(digests, expected);
        return { tone, title, body };
    }

    function create({ root, Worker, setTimeout, clearTimeout, clipboard }) {
        const find = selector => root.querySelector(selector);
        const all = selector => Array.from(root.querySelectorAll(selector));
        const tabs = all('[data-tab]');
        const sources = all('[data-source]');
        const formats = all('[data-format]');
        const directions = all('[data-direction]');
        const sourcePanels = all('[data-source-panel]');
        const rows = all('[data-algorithm]');
        const textInput = find('#checksum-text');
        const fileInput = find('#checksum-file');
        const expected = find('#checksum-expected');
        const hashPanel = find('#checksum-hash-panel');
        const codecPanel = find('#checksum-codec-panel');
        const verifyPanel = find('[data-verify]');
        const verdictBox = find('[data-verdict]');
        const verdictTitle = find('[data-verdict-title]');
        const verdictBody = find('[data-verdict-body]');
        const fileDetails = find('[data-file-details]');
        const fileName = find('[data-file-name]');
        const fileSize = find('[data-file-size]');
        const progressBlock = find('[data-hash-progress]');
        const progress = find('progress');
        const hashStatus = find('[data-hash-status]');
        const download = find('[data-download]');
        const codec = find('#checksum-codec');
        const codecInput = find('#checksum-codec-input');
        const codecOutput = find('#checksum-codec-output');
        const codecStatus = find('[data-codec-status]');
        const swap = find('[data-swap]');
        const copyStatus = find('[data-copy-status]');
        const copies = new Map(all('[data-copy-target]').map(button => [button.dataset.copyTarget, button]));
        const outputs = new Map([...copies.keys()].map(id => [id, find('#' + id)]));
        const { sourceUrl, sourceName, sourceSize, workerUrl } = root.dataset;

        let run = 0;
        let timer = null;
        let worker = null;
        let digests = null;
        let localFile = null;
        let source = null;
        let tab = 'hash';
        let format = 'hex';
        let direction = 'encode';
        let copyAttempt = 0;

        function pressed(buttons, key, active) {
            for (const button of buttons) {
                button.setAttribute('aria-pressed', button.dataset[key] === active);
            }
        }

        function status(element, message = '', tone = 'info') {
            element.textContent = message;
            element.setAttribute('data-tone', tone);
            element.hidden = !message;
        }

        function clearCopyStatus() {
            copyAttempt++;
            status(copyStatus);
        }

        function setOutput(id, value) {
            outputs.get(id).textContent = value;
            const button = copies.get(id);
            button.dataset.copy = value;
            button.disabled = value === '';
        }

        function renderVerdict() {
            const result = tab === 'verify' && digests ? compare(digests, expected.value) : null;
            verdictBox.hidden = !result;
            verdictBox.setAttribute('data-tone', result?.tone ?? 'info');
            verdictTitle.textContent = result?.title ?? '';
            verdictBody.textContent = result?.body ?? '';
            verdictBody.hidden = !result?.body;
            for (const row of rows) {
                if (row.dataset.algorithm === result?.match) row.setAttribute('data-match', '');
                else row.removeAttribute('data-match');
            }
        }

        function renderDigests() {
            for (const name of Object.keys(algorithms)) {
                let value = digests?.[name] ?? '';
                if (value && format === 'HEX') value = value.toUpperCase();
                if (value && format === 'base64') value = codecs.toBase64(codecs.decodeBytes('hex', value));
                setOutput('checksum-digest-' + name, value);
            }
        }

        function stopWorker() {
            const active = worker;
            worker = null;
            active?.terminate();
            progressBlock.hidden = true;
        }

        function clearHash() {
            run++;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            stopWorker();
            progress.value = 0;
            status(hashStatus);
            download.hidden = true;
            digests = null;
            renderDigests();
            renderVerdict();
            clearCopyStatus();
        }

        function start(job, generation) {
            if (generation !== run) return;
            progressBlock.hidden = false;
            try {
                const active = new Worker(workerUrl);
                worker = active;
                active.onmessage = ({ data }) => {
                    if (worker !== active || data.run !== run) return;
                    if (data.type === 'progress') {
                        progress.value = data.total ? 100 * data.done / data.total : 100;
                    } else if (data.type === 'result') {
                        stopWorker();
                        digests = data.digests;
                        renderDigests();
                        renderVerdict();
                    } else if (data.type === 'error') {
                        stopWorker();
                        status(hashStatus, data.message, 'error');
                        if (job.kind === 'url' && data.code === 'unsupported') {
                            download.setAttribute('href', job.url);
                            download.hidden = false;
                        }
                    }
                };
                active.onerror = () => {
                    if (worker !== active || generation !== run) return;
                    stopWorker();
                    status(hashStatus, workerUnavailable, 'error');
                };
                active.postMessage({ run: generation, ...job });
            } catch {
                stopWorker();
                status(hashStatus, workerUnavailable, 'error');
            }
        }

        function queueText() {
            const generation = run;
            const text = textInput.value;
            progressBlock.hidden = false;
            timer = setTimeout(() => {
                if (generation !== run) return;
                timer = null;
                start({ kind: 'text', text }, generation);
            }, 150);
        }

        function changeSource(next, hashText = false) {
            clearHash();
            source = next;
            pressed(sources, 'source', source);
            for (const panel of sourcePanels) panel.hidden = panel.dataset.sourcePanel !== source;

            const attachment = source === 'attachment';
            const file = source === 'file' ? localFile : null;
            fileDetails.hidden = !attachment && !file;
            fileName.textContent = attachment ? sourceName : file?.name ?? '';
            const rawSize = attachment ? sourceSize : file?.size;
            fileSize.textContent = rawSize === undefined || rawSize === '' ? '' : rawSize + ' bytes';

            if (attachment) {
                const size = Number(sourceSize);
                if (!/^\d+$/.test(sourceSize) || !Number.isSafeInteger(size) || size < 0) {
                    status(hashStatus, "Couldn't read the attachment", 'error');
                    return;
                }
                start({ kind: 'url', url: sourceUrl, size }, run);
            } else if (file) {
                start({ kind: 'blob', blob: file }, run);
            } else if (source === 'text' && (hashText || textInput.value)) {
                queueText();
            }
        }

        function selectTab(button) {
            tab = button.dataset.tab;
            for (const item of tabs) {
                item.setAttribute('aria-selected', item === button);
                item.tabIndex = item === button ? 0 : -1;
            }
            hashPanel.hidden = tab === 'codec';
            codecPanel.hidden = tab !== 'codec';
            verifyPanel.hidden = tab !== 'verify';
            if (tab !== 'codec') hashPanel.setAttribute('aria-labelledby', button.id);
            clearCopyStatus();
            renderVerdict();
        }

        function renderCodec() {
            clearCopyStatus();
            let value = '';
            let binary = false;
            status(codecStatus);
            try {
                if (direction === 'encode') {
                    value = codecs.encode(codec.value, codecInput.value);
                } else {
                    const result = codecs.decode(codec.value, codecInput.value);
                    binary = result.notText === true;
                    value = binary ? result.hex : result.text;
                    if (binary) status(codecStatus, 'Not text — shown as hex');
                }
            } catch (error) {
                status(codecStatus, error.message, 'error');
            }

            setOutput(codecOutput.id, value);
            swap.disabled = !value || binary;
        }

        function changeDirection(next) {
            direction = next;
            pressed(directions, 'direction', direction);
            renderCodec();
        }

        for (const [index, button] of tabs.entries()) {
            button.addEventListener('click', () => selectTab(button));
            button.addEventListener('keydown', event => {
                const destinations = {
                    ArrowLeft: (index + tabs.length - 1) % tabs.length,
                    ArrowRight: (index + 1) % tabs.length,
                    Home: 0,
                    End: tabs.length - 1,
                };
                if (!Object.prototype.hasOwnProperty.call(destinations, event.key)) return;
                event.preventDefault();
                const target = tabs[destinations[event.key]];
                selectTab(target);
                target.focus();
            });
        }
        for (const button of sources) {
            button.addEventListener('click', () => {
                if (button.dataset.source !== source) changeSource(button.dataset.source);
            });
        }
        for (const button of formats) {
            button.addEventListener('click', () => {
                format = button.dataset.format;
                pressed(formats, 'format', format);
                clearCopyStatus();
                renderDigests();
            });
        }
        for (const button of directions) {
            button.addEventListener('click', () => changeDirection(button.dataset.direction));
        }

        textInput.addEventListener('input', () => changeSource('text', true));
        expected.addEventListener('input', renderVerdict);
        fileInput.addEventListener('change', () => {
            const file = fileInput.files[0];
            fileInput.value = '';
            if (file) {
                localFile = file;
                changeSource('file');
            }
        });
        const dropZone = find('[data-drop-zone]');
        dropZone.addEventListener('dragover', event => event.preventDefault());
        dropZone.addEventListener('drop', event => {
            event.preventDefault();
            const file = event.dataTransfer?.files[0];
            if (file) {
                localFile = file;
                changeSource('file');
            }
        });
        find('[data-cancel]').addEventListener('click', () => {
            clearHash();
            status(hashStatus, 'Cancelled');
        });
        codec.addEventListener('change', renderCodec);
        codecInput.addEventListener('input', renderCodec);
        swap.addEventListener('click', () => {
            if (swap.disabled) return;
            codecInput.value = codecOutput.textContent;
            changeDirection(direction === 'encode' ? 'decode' : 'encode');
        });

        if (root.classList.contains('checksum--no-harbor')) {
            for (const [id, button] of copies) {
                button.addEventListener('click', async event => {
                    // Older Harbor versions can still delegate copy clicks from document.
                    event.stopPropagation();
                    if (button.disabled) return;
                    const attempt = ++copyAttempt;
                    const value = button.dataset.copy;
                    try {
                        await clipboard.writeText(value);
                        if (attempt === copyAttempt) status(copyStatus, 'Copied');
                    } catch {
                        if (attempt !== copyAttempt) return;
                        const selection = root.ownerDocument.getSelection();
                        const range = root.ownerDocument.createRange();
                        range.selectNodeContents(outputs.get(id));
                        selection?.removeAllRanges();
                        selection?.addRange(range);
                        status(copyStatus, 'Press Ctrl+C to copy');
                    }
                });
            }
        }

        changeSource(sourceUrl ? 'attachment' : 'text');
        renderCodec();
    }

    const api = { create, verdict };
    if (typeof module !== 'undefined') module.exports = api;
    global.ChecksumPage = api;
    const root = global.document?.getElementById('checksum');
    if (root) {
        create({
            root, Worker: global.Worker, clipboard: global.navigator.clipboard,
            setTimeout: global.setTimeout.bind(global), clearTimeout: global.clearTimeout.bind(global),
        });
    }
})(globalThis);
