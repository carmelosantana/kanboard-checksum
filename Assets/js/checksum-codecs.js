(function (root) {
    'use strict';

    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const base64urlAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const algorithms = new Map([
        [16, 'md5'], [20, 'sha1'], [32, 'sha256'], [48, 'sha384'], [64, 'sha512'], [4, 'crc32'],
    ]);
    const labels = new Map([
        ['md5', 'md5'],
        ['sha1', 'sha1'], ['sha-1', 'sha1'],
        ['sha256', 'sha256'], ['sha-256', 'sha256'],
        ['sha384', 'sha384'], ['sha-384', 'sha384'],
        ['sha512', 'sha512'], ['sha-512', 'sha512'],
        ['crc32', 'crc32'], ['crc-32', 'crc32'],
    ]);

    class CodecError extends Error {
        constructor(message, position) {
            super(message);
            this.name = 'CodecError';
            this.position = position;
        }
    }

    function invalidEncoding(kind, reason, position) {
        return new CodecError(`Not valid ${kind}: ${reason} at ${position}`, position);
    }

    function toHex(bytes, upper = false) {
        const digits = upper ? '0123456789ABCDEF' : '0123456789abcdef';
        let text = '';
        for (const byte of bytes) text += digits[byte >> 4] + digits[byte & 15];
        return text;
    }

    function hexDigit(character) {
        const code = character.charCodeAt(0);
        if (code >= 48 && code <= 57) return code - 48;
        const lower = code | 32;
        return lower >= 97 && lower <= 102 ? lower - 87 : -1;
    }

    function fromHex(text) {
        const bytes = new Uint8Array(Math.floor(text.length / 2));
        for (let i = 0; i < text.length; i += 2) {
            const high = hexDigit(text[i]);
            if (high < 0) throw invalidEncoding('hex', 'unexpected character', i);
            if (i + 1 === text.length) throw invalidEncoding('hex', 'incomplete byte', i);
            const low = hexDigit(text[i + 1]);
            if (low < 0) throw invalidEncoding('hex', 'unexpected character', i + 1);
            bytes[i / 2] = (high << 4) | low;
        }
        return bytes;
    }

    function toBase64(bytes) {
        let text = '';
        for (let i = 0; i < bytes.length; i += 3) {
            const first = bytes[i];
            const second = bytes[i + 1] ?? 0;
            const third = bytes[i + 2] ?? 0;
            text += base64Alphabet[first >> 2];
            text += base64Alphabet[((first & 3) << 4) | (second >> 4)];
            text += i + 1 < bytes.length ? base64Alphabet[((second & 15) << 2) | (third >> 6)] : '=';
            text += i + 2 < bytes.length ? base64Alphabet[third & 63] : '=';
        }
        return text;
    }

    function fromBase64(kind, text) {
        const url = kind === 'base64url';
        const alphabet = url ? base64urlAlphabet : base64Alphabet;
        const firstPad = text.indexOf('=');
        const length = firstPad === -1 ? text.length : firstPad;
        const bytes = new Uint8Array(Math.floor(length * 6 / 8));
        let buffer = 0;
        let bits = 0;
        let written = 0;
        for (let i = 0; i < length; i++) {
            const value = alphabet.indexOf(text[i]);
            if (value < 0) throw invalidEncoding(kind, 'unexpected character', i);
            buffer = (buffer << 6) | value;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                bytes[written++] = (buffer >> bits) & 255;
            }
        }
        const padding = text.length - length;
        const needed = (4 - length % 4) % 4;
        if (needed === 3) throw invalidEncoding(kind, 'incomplete group', length - 1);
        for (let i = length; i < text.length; i++) {
            if (text[i] !== '=') throw invalidEncoding(kind, 'unexpected character', i);
            if (i >= length + needed) throw invalidEncoding(kind, 'incorrect padding', i);
        }
        if (padding !== needed && !(url && padding === 0)) {
            throw invalidEncoding(kind, 'incorrect padding', length);
        }
        if (buffer & ((1 << bits) - 1)) {
            throw invalidEncoding(kind, 'nonzero padding bits', length - 1);
        }
        return bytes;
    }

    function toUrl(bytes) {
        let text = '';
        for (const byte of bytes) {
            const character = String.fromCharCode(byte);
            text += /[A-Za-z0-9_.!~*'()-]/.test(character)
                ? character
                : '%' + byte.toString(16).toUpperCase().padStart(2, '0');
        }
        return text;
    }

    function checkEscapedTail(bytes, begin, end, position) {
        // An otherwise valid UTF-8 prefix at the end of an escape run is truncated.
        let lead = end - 1;
        while (lead > begin && end - lead < 4 && (bytes[lead] & 0xc0) === 0x80) lead--;
        const first = bytes[lead];
        let width = 0;
        if (first >= 0xc2 && first <= 0xdf) width = 2;
        else if (first >= 0xe0 && first <= 0xef) width = 3;
        else if (first >= 0xf0 && first <= 0xf4) width = 4;
        if (width <= end - lead) return;

        const second = bytes[lead + 1];
        if ((first === 0xe0 && second < 0xa0) || (first === 0xed && second > 0x9f) ||
            (first === 0xf0 && second < 0x90) || (first === 0xf4 && second > 0x8f)) return;
        throw invalidEncoding('url', 'incomplete UTF-8 escape', position - 3 * (end - lead));
    }

    function fromUrl(text) {
        const bytes = new Uint8Array(text.length * 3);
        let offset = 0;
        let written = 0;
        while (offset < text.length) {
            if (text[offset] !== '%') {
                const nextEscape = text.indexOf('%', offset);
                const end = nextEscape === -1 ? text.length : nextEscape;
                written += encoder.encodeInto(text.slice(offset, end), bytes.subarray(written)).written;
                offset = end;
                continue;
            }
            const begin = written;
            do {
                if (offset + 2 >= text.length) throw invalidEncoding('url', 'incomplete percent escape', offset);
                const high = hexDigit(text[offset + 1]);
                const low = hexDigit(text[offset + 2]);
                if (high < 0 || low < 0) throw invalidEncoding('url', 'invalid percent escape', offset);
                bytes[written++] = (high << 4) | low;
                offset += 3;
            } while (text[offset] === '%');
            checkEscapedTail(bytes, begin, written, offset);
        }
        return bytes.subarray(0, written);
    }

    function encode(kind, text) {
        const bytes = encoder.encode(text);
        switch (kind) {
            case 'hex': return toHex(bytes);
            case 'base64': return toBase64(bytes);
            case 'base64url': return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
            case 'url': return toUrl(bytes);
            default: throw new RangeError(`Unknown codec: ${kind}`);
        }
    }

    function decodeBytes(kind, text) {
        switch (kind) {
            case 'hex': return fromHex(text);
            case 'base64':
            case 'base64url': return fromBase64(kind, text);
            case 'url': return fromUrl(text);
            default: throw new RangeError(`Unknown codec: ${kind}`);
        }
    }

    function decode(kind, text) {
        const bytes = decodeBytes(kind, text);
        try {
            return { text: decoder.decode(bytes) };
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            return { hex: toHex(bytes), notText: true };
        }
    }

    function identify(byteLength) {
        const algorithm = algorithms.get(byteLength);
        return algorithm ? [algorithm] : [];
    }

    function parseExpected(input) {
        const position = input.length - input.trimStart().length;
        const invalid = new CodecError('Not a checksum: use hex or base64', position);
        const line = input.trim();
        if (/[\r\n\u2028\u2029]/.test(line)) throw invalid;

        let digest = line;
        let algorithm = null;
        const labeled = /^([a-z0-9-]+)[\t ]*[:=][\t ]*(\S+)$/i.exec(line) ||
            /^([a-z0-9-]+) \(.+\)[\t ]*=[\t ]*(\S+)$/i.exec(line);
        if (labeled) {
            algorithm = labels.get(labeled[1].toLowerCase());
            if (!algorithm) throw invalid;
            digest = labeled[2];
        } else {
            const sum = /^(\S+) (?: |\*).+$/.exec(line);
            if (sum) digest = sum[1];
        }

        if (algorithms.has(digest.length / 2) && /^[0-9a-f]+$/i.test(digest)) {
            return { bytes: fromHex(digest), algorithm };
        }
        let bytes;
        try {
            bytes = fromBase64(/[+/]/.test(digest) ? 'base64' : 'base64url', digest);
        } catch (error) {
            if (!(error instanceof CodecError)) throw error;
            throw invalid;
        }
        if (!algorithms.has(bytes.length)) throw invalid;
        return { bytes, algorithm };
    }

    const api = { CodecError, encode, decodeBytes, decode, toHex, toBase64, parseExpected, identify };
    if (typeof module !== 'undefined') module.exports = api;
    root.ChecksumCodecs = api;
})(globalThis);
