(function (root) {
    'use strict';

    const CHUNK_BYTES = 1048576;

    class WorkerError extends Error {
        constructor(code, message) {
            super(message);
            this.code = code;
        }
    }

    function throttleProgress(total, { now, progress }) {
        let lastTime = now();
        let lastDone = 0;
        return done => {
            // Reserve 100% for a complete read, including the final size check.
            if (done <= lastDone || done >= total) return;
            const time = now();
            if (time - lastTime >= 250 || done - lastDone >= total / 100) {
                progress(done, total);
                lastTime = time;
                lastDone = done;
            }
        };
    }

    async function readBlob(blob, sink, opts) {
        const total = blob.size;
        const report = throttleProgress(total, opts);
        for (let start = 0; start < total; start += CHUNK_BYTES) {
            const end = Math.min(start + CHUNK_BYTES, total);
            const buffer = await blob.slice(start, end).arrayBuffer();
            sink.update(new Uint8Array(buffer));
            report(end);
        }
        opts.progress(total, total);
    }

    async function readResponse(response, expectedSize, sink, opts) {
        if (!response.body) {
            throw new WorkerError('unsupported', "This browser can't stream the attachment. Download it, then choose the file.");
        }
        const report = throttleProgress(expectedSize, opts);
        const reader = response.body.getReader();
        let received = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (received + value.length > expectedSize) {
                    // Cancellation may finish later. Report the size mismatch immediately.
                    void reader.cancel().catch(() => {});
                    throw new WorkerError('short', `The attachment is larger than expected: got more than ${expectedSize} bytes`);
                }
                for (let start = 0; start < value.length; start += CHUNK_BYTES) {
                    const chunk = value.subarray(start, start + CHUNK_BYTES);
                    sink.update(chunk);
                    received += chunk.length;
                    report(received);
                }
            }
        } finally {
            reader.releaseLock();
        }

        if (received !== expectedSize) {
            throw new WorkerError('short', `The attachment ended early: got ${received} of ${expectedSize} bytes`);
        }
        opts.progress(received, expectedSize);
    }

    async function handleMessage({ run, kind, text, blob, url, size }, { post, fetch, now, location }) {
        const progress = (done, total) => post({ run, type: 'progress', done, total });
        try {
            const sink = root.ChecksumHashers.createAll();
            if (kind === 'text') {
                const bytes = new TextEncoder().encode(text);
                sink.update(bytes);
                progress(bytes.length, bytes.length);
            } else if (kind === 'blob') {
                await readBlob(blob, sink, { now, progress });
            } else if (kind === 'url') {
                const source = new URL(url, location);
                if (source.origin !== location.origin) {
                    throw new WorkerError('read', "Only this Kanboard's attachments can be checked");
                }
                let response;
                try {
                    response = await fetch(source.href, { credentials: 'same-origin', redirect: 'error' });
                } catch (error) {
                    // Fetch exposes a refused redirect as a TypeError, just like a network failure.
                    if (!(error instanceof TypeError)) throw error;
                    throw new WorkerError('redirect', "Couldn't fetch the attachment — you may have been signed out or lost the connection. Reload the page and try again.");
                }
                if (response.status !== 200) {
                    throw new WorkerError('http', `Couldn't read the attachment (HTTP ${response.status})`);
                }
                await readResponse(response, size, sink, { now, progress });
            } else {
                throw new WorkerError('read', 'Unknown checksum source');
            }

            const digests = Object.fromEntries(Object.entries(sink.digest()).map(([name, bytes]) => [
                name, Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''),
            ]));
            post({ run, type: 'result', digests });
        } catch (error) {
            const code = error instanceof WorkerError ? error.code : 'read';
            post({ run, type: 'error', code, message: error?.message || "Couldn't read the checksum source" });
        }
    }

    const api = { readBlob, readResponse, handleMessage };
    root.ChecksumWorker = api;
    if (typeof module !== 'undefined') module.exports = api;
    if (typeof importScripts === 'function') {
        importScripts('./checksum-hashers.js' + self.location.search);
        root.onmessage = event => handleMessage(event.data, {
            post: message => root.postMessage(message),
            fetch: (url, options) => root.fetch(url, options),
            now: () => root.performance.now(),
            location: root.location,
        });
    }
})(globalThis);
