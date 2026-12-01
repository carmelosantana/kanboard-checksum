(function (global) {
    'use strict';

    const codecs = typeof module === 'undefined' ? global.ChecksumCodecs : require('./checksum-codecs.js');
    const algorithms = {
        md5: { label: 'MD5', width: 16 },
        sha1: { label: 'SHA-1', width: 20 },
        sha256: { label: 'SHA-256', width: 32 },
        sha384: { label: 'SHA-384', width: 48 },
        sha512: { label: 'SHA-512', width: 64 },
        crc32: { label: 'CRC32', width: 4 },
    };
    const trust = "This file matches the checksum you supplied. A match doesn't show who made the file — get the checksum from a source you trust. MD5, SHA-1 and CRC32 only catch accidents, not tampering.";
    const workerUnavailable = "This browser can't run Checksum's hashing worker";

    // Keep this registry JSON-compatible for the template contract test.
    const selectors = {
        "root": "[id=\"checksum\"]",
        "tabs": "[data-tab]",
        "sources": "[data-source]",
        "formats": "[data-format]",
        "directions": "[data-direction]",
        "sourcePanels": "[data-source-panel]",
        "rows": "[data-algorithm]",
        "textInput": "[id=\"checksum-text\"]",
        "fileInput": "[id=\"checksum-file\"]",
        "expected": "[id=\"checksum-expected\"]",
        "hashPanel": "[id=\"checksum-hash-panel\"]",
        "codecPanel": "[id=\"checksum-codec-panel\"]",
        "verifyPanel": "[data-verify]",
        "verdictBox": "[data-verdict]",
        "verdictTitle": "[data-verdict-title]",
        "verdictBody": "[data-verdict-body]",
        "fileDetails": "[data-file-details]",
        "fileName": "[data-file-name]",
        "fileSize": "[data-file-size]",
        "progressBlock": "[data-hash-progress]",
        "progress": "[data-progress]",
        "hashStatus": "[data-hash-status]",
        "download": "[data-download]",
        "codec": "[id=\"checksum-codec\"]",
        "codecInput": "[id=\"checksum-codec-input\"]",
        "codecOutput": "[id=\"checksum-codec-output\"]",
        "codecStatus": "[data-codec-status]",
        "swap": "[data-swap]",
        "copyStatus": "[data-copy-status]",
        "copies": "[data-copy-target]",
        "outputs": "[data-copy-output]",
        "dropZone": "[data-drop-zone]",
        "cancel": "[data-cancel]"
    };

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
        if (algorithm && bytes.length !== algorithms[algorithm].width) {
            const { label, width } = algorithms[algorithm];
            return {
                tone: 'error', title: `That's ${bytes.length} bytes; ${label} checksums are ${width} bytes.`, body: '',
            };
        }
        const candidates = algorithm ? [algorithm] : codecs.identify(bytes.length);
        const hex = codecs.toHex(bytes);
        const match = candidates.find(name => digests[name] === hex);
        if (match) {
            return {
                tone: 'success', title: 'Checksum matches — ' + algorithms[match].label, body: trust, match,
            };
        }
        return {
            tone: 'error', title: 'Checksum differs',
            body: 'Compared against ' + candidates.map(name => algorithms[name].label).join(', ') + '.',
        };
    }

    function verdict(digests, expected) {
        const { tone, title, body } = compare(digests, expected);
        return { tone, title, body };
    }

    function create({ root, Worker, setTimeout, clearTimeout, clipboard }) {
        const find = selector => root.querySelector(selector);
        const all = selector => Array.from(root.querySelectorAll(selector));
        const tabs = all(selectors.tabs);
        const sources = all(selectors.sources);
        const formats = all(selectors.formats);
        const directions = all(selectors.directions);
        const sourcePanels = all(selectors.sourcePanels);
        const rows = all(selectors.rows);
        const textInput = find(selectors.textInput);
        const fileInput = find(selectors.fileInput);
        const expected = find(selectors.expected);
        const hashPanel = find(selectors.hashPanel);
        const codecPanel = find(selectors.codecPanel);
        const verifyPanel = find(selectors.verifyPanel);
        const verdictBox = find(selectors.verdictBox);
        const verdictTitle = find(selectors.verdictTitle);
        const verdictBody = find(selectors.verdictBody);
        const fileDetails = find(selectors.fileDetails);
        const fileName = find(selectors.fileName);
        const fileSize = find(selectors.fileSize);
        const progressBlock = find(selectors.progressBlock);
        const progress = find(selectors.progress);
        const hashStatus = find(selectors.hashStatus);
        const download = find(selectors.download);
        const codec = find(selectors.codec);
        const codecInput = find(selectors.codecInput);
        const codecOutput = find(selectors.codecOutput);
        const codecStatus = find(selectors.codecStatus);
        const swap = find(selectors.swap);
        const copyStatus = find(selectors.copyStatus);
        const copies = new Map(all(selectors.copies).map(button => [button.dataset.copyTarget, button]));
        const outputs = new Map(all(selectors.outputs).map(output => [output.id, output]));
        const attachmentSizeLabel = fileSize.textContent;
        const { sourceUrl, sourceName, sourceSize, workerUrl } = root.dataset;
        const lang = root.ownerDocument.documentElement.lang || undefined;
        const byteCount = new Intl.NumberFormat(lang, { useGrouping: true });
        const mebibytes = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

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
            button.dataset.checksumCopy = value;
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

        function changeSource(next) {
            clearHash();
            source = next;
            pressed(sources, 'source', source);
            for (const panel of sourcePanels) panel.hidden = panel.dataset.sourcePanel !== source;

            const attachment = source === 'attachment';
            const file = source === 'file' ? localFile : null;
            fileDetails.hidden = !attachment && !file;
            fileName.textContent = attachment ? sourceName : file?.name ?? '';
            let sizeLabel = attachment ? attachmentSizeLabel : '';
            if (file) {
                sizeLabel = `${byteCount.format(file.size)} bytes (${mebibytes.format(file.size / 1048576)} MiB)`;
            }
            if (sizeLabel !== fileSize.textContent) fileSize.textContent = sizeLabel;

            if (attachment) {
                const size = Number(sourceSize);
                if (!/^\d+$/.test(sourceSize) || !Number.isSafeInteger(size) || size < 0) {
                    status(hashStatus, "Couldn't read the attachment", 'error');
                    return;
                }
                start({ kind: 'url', url: sourceUrl, size }, run);
            } else if (file) {
                start({ kind: 'blob', blob: file }, run);
            } else if (source === 'text' && textInput.value) {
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
                const canRetry = worker === null && timer === null && digests === null;
                if (button.dataset.source !== source || canRetry) changeSource(button.dataset.source);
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

        textInput.addEventListener('input', () => changeSource('text'));
        expected.addEventListener('input', renderVerdict);
        fileInput.addEventListener('change', () => {
            const file = fileInput.files[0];
            fileInput.value = '';
            if (file) {
                localFile = file;
                changeSource('file');
            }
        });
        const dropZone = find(selectors.dropZone);
        dropZone.addEventListener('dragover', event => event.preventDefault());
        dropZone.addEventListener('drop', event => {
            event.preventDefault();
            const file = event.dataTransfer?.files[0];
            if (file) {
                localFile = file;
                changeSource('file');
            }
        });
        find(selectors.cancel).addEventListener('click', () => {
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

        // Checksum owns copy (data-checksum-copy, not data-copy) because Harbor's copy handler fails silently without a clipboard — Kanboard #7741. Switch to data-copy once Checksum's Harbor min_version includes the fix.
        for (const [id, button] of copies) {
            button.addEventListener('click', async () => {
                if (button.disabled) return;
                const attempt = ++copyAttempt;
                if (clipboard) {
                    try {
                        await clipboard.writeText(button.dataset.checksumCopy);
                        if (attempt === copyAttempt) status(copyStatus, 'Copied');
                        return;
                    } catch {
                        // Select the output for manual copying when clipboard access is denied.
                    }
                }
                if (attempt !== copyAttempt) return;
                const selection = root.ownerDocument.getSelection();
                const range = root.ownerDocument.createRange();
                range.selectNodeContents(outputs.get(id));
                selection?.removeAllRanges();
                selection?.addRange(range);
                status(copyStatus, 'Press Ctrl+C to copy');
            });
        }

        changeSource(sourceUrl ? 'attachment' : 'text');
        renderCodec();
    }

    const api = { create, verdict, SELECTORS: Object.freeze(Object.values(selectors)) };
    if (typeof module !== 'undefined') module.exports = api;
    global.ChecksumPage = api;
    const root = global.document?.querySelector(selectors.root);
    if (root) {
        create({
            root, Worker: global.Worker, clipboard: global.navigator.clipboard,
            setTimeout: global.setTimeout.bind(global), clearTimeout: global.clearTimeout.bind(global),
        });
    }
})(globalThis);
