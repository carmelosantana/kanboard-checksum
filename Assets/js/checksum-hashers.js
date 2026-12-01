(function (root) {
    'use strict';

    const ALGORITHMS = Object.freeze(['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'crc32']);
    const WORD_RANGE = 0x100000000;
    const lengthSeams = new WeakMap();

    function requireOpen(finalized) {
        if (finalized) throw new Error('Hasher already finalized');
    }

    // Each compression function consumes one block. Only a partial block is copied on update.
    function blockHasher(blockSize, lengthBytes, littleEndian, compress, output) {
        const buffer = new Uint8Array(blockSize);
        const block = new DataView(buffer.buffer);
        let buffered = 0;
        let byteHigh = 0;
        let byteLow = 0;
        let finalized = false;
        let observePadding;

        const hasher = {
            update(bytes) {
                requireOpen(finalized);
                const length = bytes.byteLength;
                if (length === 0) return;

                const totalLow = byteLow + length;
                byteLow = totalLow >>> 0;
                byteHigh = (byteHigh + Math.floor(totalLow / WORD_RANGE)) >>> 0;

                let offset = 0;
                if (buffered !== 0) {
                    offset = Math.min(blockSize - buffered, length);
                    buffer.set(bytes.subarray(0, offset), buffered);
                    buffered += offset;
                    if (buffered < blockSize) return;
                    compress(block, 0);
                    buffered = 0;
                }

                const view = new DataView(bytes.buffer, bytes.byteOffset, length);
                for (; offset + blockSize <= length; offset += blockSize) {
                    compress(view, offset);
                }
                buffered = length - offset;
                if (buffered !== 0) buffer.set(bytes.subarray(offset), 0);
            },

            digest() {
                requireOpen(finalized);
                finalized = true;

                buffer[buffered++] = 0x80;
                buffer.fill(0, buffered);
                if (buffered > blockSize - lengthBytes) {
                    observePadding?.(buffer);
                    compress(block, 0);
                    buffer.fill(0);
                }

                const bitLow = byteLow << 3;
                const bitHigh = (byteHigh << 3) | (byteLow >>> 29);
                if (littleEndian) {
                    block.setUint32(blockSize - 8, bitLow, true);
                    block.setUint32(blockSize - 4, bitHigh, true);
                } else {
                    if (lengthBytes === 16) block.setUint32(blockSize - 12, byteHigh >>> 29);
                    block.setUint32(blockSize - 8, bitHigh);
                    block.setUint32(blockSize - 4, bitLow);
                }

                observePadding?.(buffer);
                compress(block, 0);
                return output();
            },
        };

        // The test seam changes the byte count independently of the buffered data.
        lengthSeams.set(hasher, (bytesSoFar, observer) => {
            requireOpen(finalized);
            byteLow = bytesSoFar >>> 0;
            byteHigh = Math.floor(bytesSoFar / WORD_RANGE) >>> 0;
            observePadding = observer;
        });
        return hasher;
    }

    function wordsToBytes(words, littleEndian = false) {
        const bytes = new Uint8Array(words.length * 4);
        const view = new DataView(bytes.buffer);
        words.forEach((word, i) => view.setUint32(i * 4, word, littleEndian));
        return bytes;
    }

    function rotl(word, bits) {
        return (word << bits) | (word >>> (32 - bits));
    }

    function rotr(word, bits) {
        return (word >>> bits) | (word << (32 - bits));
    }

    const MD5_ROTATIONS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    // RFC 1321, floor(2^32 × abs(sin(i + 1))).
    // These signed constants are operands of sums normalized with >>> 0.
    const MD5_K = new Int32Array([
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ]);

    function md5() {
        const state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
        const words = new Uint32Array(16);
        return blockHasher(64, 8, true, (view, offset) => {
            for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4, true);
            let a = state[0], b = state[1], c = state[2], d = state[3];
            for (let i = 0; i < 16; i++) {
                const f = choose(b, c, d);
                const sum = (a + f + MD5_K[i] + words[i]) >>> 0;
                a = d;
                d = c;
                c = b;
                b = (b + rotl(sum, MD5_ROTATIONS[(i & 3)])) >>> 0;
            }
            for (let i = 16; i < 32; i++) {
                const f = choose(d, b, c);
                const sum = (a + f + MD5_K[i] + words[(5 * i + 1) & 15]) >>> 0;
                a = d;
                d = c;
                c = b;
                b = (b + rotl(sum, MD5_ROTATIONS[4 + (i & 3)])) >>> 0;
            }
            for (let i = 32; i < 48; i++) {
                const f = b ^ c ^ d;
                const sum = (a + f + MD5_K[i] + words[(3 * i + 5) & 15]) >>> 0;
                a = d;
                d = c;
                c = b;
                b = (b + rotl(sum, MD5_ROTATIONS[8 + (i & 3)])) >>> 0;
            }
            for (let i = 48; i < 64; i++) {
                const f = c ^ (b | ~d);
                const sum = (a + f + MD5_K[i] + words[(7 * i) & 15]) >>> 0;
                a = d;
                d = c;
                c = b;
                b = (b + rotl(sum, MD5_ROTATIONS[12 + (i & 3)])) >>> 0;
            }
            state[0] = (state[0] + a) >>> 0;
            state[1] = (state[1] + b) >>> 0;
            state[2] = (state[2] + c) >>> 0;
            state[3] = (state[3] + d) >>> 0;
        }, () => wordsToBytes(state, true));
    }

    function sha1() {
        const state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
        const words = new Uint32Array(80);
        return blockHasher(64, 8, false, (view, offset) => {
            for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
            for (let i = 16; i < 80; i++) {
                words[i] = rotl(words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16], 1);
            }
            let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4];
            for (let i = 0; i < 80; i++) {
                let f, k;
                if (i < 20) {
                    f = choose(b, c, d);
                    k = 0x5a827999;
                } else if (i < 40) {
                    f = b ^ c ^ d;
                    k = 0x6ed9eba1;
                } else if (i < 60) {
                    f = majority(b, c, d);
                    k = 0x8f1bbcdc;
                } else {
                    f = b ^ c ^ d;
                    k = 0xca62c1d6;
                }
                const next = (rotl(a, 5) + f + e + k + words[i]) >>> 0;
                e = d;
                d = c;
                c = rotl(b, 30);
                b = a;
                a = next;
            }
            state[0] = (state[0] + a) >>> 0;
            state[1] = (state[1] + b) >>> 0;
            state[2] = (state[2] + c) >>> 0;
            state[3] = (state[3] + d) >>> 0;
            state[4] = (state[4] + e) >>> 0;
        }, () => wordsToBytes(state));
    }

    function choose(x, y, z) {
        return (x & y) ^ (~x & z);
    }

    function majority(x, y, z) {
        return (x & y) ^ (x & z) ^ (y & z);
    }

    // FIPS 180-4 initial states and round constants. Each 64-bit word is high half, then low half.
    const SHA512_IV = [
        0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1,
        0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179,
    ];
    const SHA384_IV = [
        0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17, 0x152fecd8, 0xf70e5939,
        0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511, 0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4,
    ];
    // These signed halves are added in >>> 0 sums so carry checks compare unsigned values.
    const SHA512_K = new Int32Array([
        0x428a2f98, 0xd728ae22, 0x71374491, 0x23ef65cd, 0xb5c0fbcf, 0xec4d3b2f, 0xe9b5dba5, 0x8189dbbc,
        0x3956c25b, 0xf348b538, 0x59f111f1, 0xb605d019, 0x923f82a4, 0xaf194f9b, 0xab1c5ed5, 0xda6d8118,
        0xd807aa98, 0xa3030242, 0x12835b01, 0x45706fbe, 0x243185be, 0x4ee4b28c, 0x550c7dc3, 0xd5ffb4e2,
        0x72be5d74, 0xf27b896f, 0x80deb1fe, 0x3b1696b1, 0x9bdc06a7, 0x25c71235, 0xc19bf174, 0xcf692694,
        0xe49b69c1, 0x9ef14ad2, 0xefbe4786, 0x384f25e3, 0x0fc19dc6, 0x8b8cd5b5, 0x240ca1cc, 0x77ac9c65,
        0x2de92c6f, 0x592b0275, 0x4a7484aa, 0x6ea6e483, 0x5cb0a9dc, 0xbd41fbd4, 0x76f988da, 0x831153b5,
        0x983e5152, 0xee66dfab, 0xa831c66d, 0x2db43210, 0xb00327c8, 0x98fb213f, 0xbf597fc7, 0xbeef0ee4,
        0xc6e00bf3, 0x3da88fc2, 0xd5a79147, 0x930aa725, 0x06ca6351, 0xe003826f, 0x14292967, 0x0a0e6e70,
        0x27b70a85, 0x46d22ffc, 0x2e1b2138, 0x5c26c926, 0x4d2c6dfc, 0x5ac42aed, 0x53380d13, 0x9d95b3df,
        0x650a7354, 0x8baf63de, 0x766a0abb, 0x3c77b2a8, 0x81c2c92e, 0x47edaee6, 0x92722c85, 0x1482353b,
        0xa2bfe8a1, 0x4cf10364, 0xa81a664b, 0xbc423001, 0xc24b8b70, 0xd0f89791, 0xc76c51a3, 0x0654be30,
        0xd192e819, 0xd6ef5218, 0xd6990624, 0x5565a910, 0xf40e3585, 0x5771202a, 0x106aa070, 0x32bbd1b8,
        0x19a4c116, 0xb8d2d0c8, 0x1e376c08, 0x5141ab53, 0x2748774c, 0xdf8eeb99, 0x34b0bcb5, 0xe19b48a8,
        0x391c0cb3, 0xc5c95a63, 0x4ed8aa4a, 0xe3418acb, 0x5b9cca4f, 0x7763e373, 0x682e6ff3, 0xd6b2b8a3,
        0x748f82ee, 0x5defb2fc, 0x78a5636f, 0x43172f60, 0x84c87814, 0xa1f0ab72, 0x8cc70208, 0x1a6439ec,
        0x90befffa, 0x23631e28, 0xa4506ceb, 0xde82bde9, 0xbef9a3f7, 0xb2c67915, 0xc67178f2, 0xe372532b,
        0xca273ece, 0xea26619c, 0xd186b8c7, 0x21c0c207, 0xeada7dd6, 0xcde0eb1e, 0xf57d4f7f, 0xee6ed178,
        0x06f067aa, 0x72176fba, 0x0a637dc5, 0xa2c898a6, 0x113f9804, 0xbef90dae, 0x1b710b35, 0x131c471b,
        0x28db77f5, 0x23047d84, 0x32caab7b, 0x40c72493, 0x3c9ebe0a, 0x15c9bebc, 0x431d67c4, 0x9c100d4c,
        0x4cc5d4be, 0xcb3e42b6, 0x597f299c, 0xfc657e2a, 0x5fcb6fab, 0x3ad6faec, 0x6c44198c, 0x4a475817,
    ]);

    // SHA-256 takes the first 32 fractional bits of the same roots.
    const SHA256_IV = SHA512_IV.filter((_, i) => i % 2 === 0);
    // The sliced constants stay signed and are used in sums normalized with >>> 0.
    const SHA256_K = SHA512_K.slice(0, 128).filter((_, i) => i % 2 === 0);

    function sha256() {
        const state = new Uint32Array(SHA256_IV);
        const words = new Uint32Array(64);
        return blockHasher(64, 8, false, (view, offset) => {
            for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
            for (let i = 16; i < 64; i++) {
                const x = words[i - 15], y = words[i - 2];
                const sigma0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
                const sigma1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
                words[i] = (words[i - 16] + sigma0 + words[i - 7] + sigma1) >>> 0;
            }
            let a = state[0], b = state[1], c = state[2], d = state[3];
            let e = state[4], f = state[5], g = state[6], h = state[7];
            for (let i = 0; i < 64; i++) {
                const sigma1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
                const t1 = (h + sigma1 + choose(e, f, g) + SHA256_K[i] + words[i]) >>> 0;
                const sigma0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
                const t2 = (sigma0 + majority(a, b, c)) >>> 0;
                h = g;
                g = f;
                f = e;
                e = (d + t1) >>> 0;
                d = c;
                c = b;
                b = a;
                a = (t1 + t2) >>> 0;
            }
            state[0] = (state[0] + a) >>> 0;
            state[1] = (state[1] + b) >>> 0;
            state[2] = (state[2] + c) >>> 0;
            state[3] = (state[3] + d) >>> 0;
            state[4] = (state[4] + e) >>> 0;
            state[5] = (state[5] + f) >>> 0;
            state[6] = (state[6] + g) >>> 0;
            state[7] = (state[7] + h) >>> 0;
        }, () => wordsToBytes(state));
    }

    // Rotate one half of a 64-bit word right by 1–31 bits. Swap the halves
    // first for distances of 32 + n, then rotate by n.
    function rotrHalf(half, other, bits) {
        return (half >>> bits) | (other << (32 - bits));
    }

    function sha512(initialState, outputWords) {
        const state = new Uint32Array(initialState);
        const words = new Uint32Array(160);

        function addToState(index, high, low) {
            const previousLow = state[index + 1];
            const sumLow = (previousLow + low) >>> 0;
            state[index] = (state[index] + high + (sumLow < previousLow)) >>> 0;
            state[index + 1] = sumLow;
        }

        return blockHasher(128, 16, false, (view, offset) => {
            for (let i = 0; i < 32; i++) words[i] = view.getUint32(offset + i * 4);
            // Schedule indexes advance by pairs, so word distances are doubled.
            for (let i = 32; i < words.length; i += 2) {
                const xHigh = words[i - 30], xLow = words[i - 29];
                const yHigh = words[i - 4], yLow = words[i - 3];
                const sigma0High = rotrHalf(xHigh, xLow, 1) ^ rotrHalf(xHigh, xLow, 8) ^ (xHigh >>> 7);
                const sigma0Low = rotrHalf(xLow, xHigh, 1) ^ rotrHalf(xLow, xHigh, 8) ^ rotrHalf(xLow, xHigh, 7);
                const sigma1High = rotrHalf(yHigh, yLow, 19) ^ rotrHalf(yLow, yHigh, 29) ^ (yHigh >>> 6);
                const sigma1Low = rotrHalf(yLow, yHigh, 19) ^ rotrHalf(yHigh, yLow, 29) ^ rotrHalf(yLow, yHigh, 6);
                const firstLow = words[i - 31];
                const sum1 = (firstLow + sigma0Low) >>> 0;
                const sum2 = (sum1 + words[i - 13]) >>> 0;
                const sum3 = (sum2 + sigma1Low) >>> 0;
                const carry = (sum1 < firstLow) + (sum2 < sum1) + (sum3 < sum2);
                words[i] = (words[i - 32] + sigma0High + words[i - 14] + sigma1High + carry) >>> 0;
                words[i + 1] = sum3;
            }

            let aHigh = state[0], aLow = state[1];
            let bHigh = state[2], bLow = state[3];
            let cHigh = state[4], cLow = state[5];
            let dHigh = state[6], dLow = state[7];
            let eHigh = state[8], eLow = state[9];
            let fHigh = state[10], fLow = state[11];
            let gHigh = state[12], gLow = state[13];
            let hHigh = state[14], hLow = state[15];
            for (let i = 0; i < words.length; i += 2) {
                const sigma1High = rotrHalf(eHigh, eLow, 14) ^ rotrHalf(eHigh, eLow, 18) ^ rotrHalf(eLow, eHigh, 9);
                const sigma1Low = rotrHalf(eLow, eHigh, 14) ^ rotrHalf(eLow, eHigh, 18) ^ rotrHalf(eHigh, eLow, 9);
                const chooseHigh = choose(eHigh, fHigh, gHigh);
                const chooseLow = choose(eLow, fLow, gLow);
                // An unsigned low half that wraps below its previous value carries into the high half.
                const sum1 = (hLow + sigma1Low) >>> 0;
                const sum2 = (sum1 + chooseLow) >>> 0;
                const sum3 = (sum2 + SHA512_K[i + 1]) >>> 0;
                const t1Low = (sum3 + words[i + 1]) >>> 0;
                const carry = (sum1 < hLow) + (sum2 < sum1) + (sum3 < sum2) + (t1Low < sum3);
                const t1High = (hHigh + sigma1High + chooseHigh + SHA512_K[i] + words[i] + carry) >>> 0;

                const sigma0High = rotrHalf(aHigh, aLow, 28) ^ rotrHalf(aLow, aHigh, 2) ^ rotrHalf(aLow, aHigh, 7);
                const sigma0Low = rotrHalf(aLow, aHigh, 28) ^ rotrHalf(aHigh, aLow, 2) ^ rotrHalf(aHigh, aLow, 7);
                const t2Low = (sigma0Low + majority(aLow, bLow, cLow)) >>> 0;
                const t2High = (sigma0High + majority(aHigh, bHigh, cHigh) + (t2Low < (sigma0Low >>> 0))) >>> 0;

                hHigh = gHigh;
                hLow = gLow;
                gHigh = fHigh;
                gLow = fLow;
                fHigh = eHigh;
                fLow = eLow;
                eLow = (dLow + t1Low) >>> 0;
                eHigh = (dHigh + t1High + (eLow < dLow)) >>> 0;
                dHigh = cHigh;
                dLow = cLow;
                cHigh = bHigh;
                cLow = bLow;
                bHigh = aHigh;
                bLow = aLow;
                aLow = (t1Low + t2Low) >>> 0;
                aHigh = (t1High + t2High + (aLow < t1Low)) >>> 0;
            }
            addToState(0, aHigh, aLow);
            addToState(2, bHigh, bLow);
            addToState(4, cHigh, cLow);
            addToState(6, dHigh, dLow);
            addToState(8, eHigh, eLow);
            addToState(10, fHigh, fLow);
            addToState(12, gHigh, gLow);
            addToState(14, hHigh, hLow);
        }, () => wordsToBytes(state.subarray(0, outputWords * 2)));
    }

    // Reflected IEEE CRC32 polynomial.
    const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
        let remainder = byte;
        for (let bit = 0; bit < 8; bit++) {
            remainder = (remainder >>> 1) ^ (remainder & 1 ? 0xedb88320 : 0);
        }
        return remainder;
    });

    function crc32() {
        let state = 0xffffffff;
        let finalized = false;
        const hasher = {
            update(bytes) {
                requireOpen(finalized);
                let remainder = state;
                for (let i = 0; i < bytes.length; i++) {
                    remainder = (remainder >>> 8) ^ CRC32_TABLE[(remainder ^ bytes[i]) & 0xff];
                }
                state = remainder;
            },
            digest() {
                requireOpen(finalized);
                finalized = true;
                return wordsToBytes([state ^ 0xffffffff]);
            },
        };
        // CRC32 has no padding or encoded length.
        lengthSeams.set(hasher, () => requireOpen(finalized));
        return hasher;
    }

    const factories = new Map([
        ['md5', md5],
        ['sha1', sha1],
        ['sha256', sha256],
        ['sha384', () => sha512(SHA384_IV, 6)],
        ['sha512', () => sha512(SHA512_IV, 8)],
        ['crc32', crc32],
    ]);

    function create(name) {
        const factory = factories.get(name);
        if (!factory) throw new RangeError('Unknown checksum algorithm: ' + name);
        return factory();
    }

    function createAll() {
        const hashers = ALGORITHMS.map(create);
        return {
            update(bytes) {
                for (const hasher of hashers) hasher.update(bytes);
            },
            digest() {
                return Object.fromEntries(ALGORITHMS.map((name, i) => [name, hashers[i].digest()]));
            },
        };
    }

    function _withLength(hasher, bytesSoFar, observePadding) {
        const setLength = lengthSeams.get(hasher);
        if (!setLength) throw new RangeError('_withLength takes a single hasher');
        if (!Number.isSafeInteger(bytesSoFar) || bytesSoFar < 0) {
            throw new RangeError('Expected a nonnegative safe byte count');
        }
        setLength(bytesSoFar, observePadding);
        return hasher;
    }

    const api = { ALGORITHMS, create, createAll, _withLength };
    if (typeof module !== 'undefined') module.exports = api;
    root.ChecksumHashers = api;
})(globalThis);
