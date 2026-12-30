window.DropBeam = window.DropBeam || {};

window.DropBeam.Codec = (() => {
    // RFC 9285 Base45 alphabet (matches QR Alphanumeric character set exactly)
    const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
    const DEC_MAP = new Map();
    for (let i = 0; i < ALPHABET.length; i++) {
        DEC_MAP.set(ALPHABET[i], i);
    }

    function base45Encode(bytes) {
        let out = '';
        for (let i = 0; i < bytes.length; i += 2) {
            if (i + 1 < bytes.length) {
                const val = (bytes[i] << 8) + bytes[i + 1];
                const c = val % 45;
                const d = Math.floor(val / 45) % 45;
                const e = Math.floor(val / 2025);
                out += ALPHABET[c] + ALPHABET[d] + ALPHABET[e];
            } else {
                const val = bytes[i];
                const c = val % 45;
                const d = Math.floor(val / 45);
                out += ALPHABET[c] + ALPHABET[d];
            }
        }
        return out;
    }

    function base45Decode(str) {
        const clean = str.replace(/[\r\n\t]/g, '');
        if (clean.length % 3 === 1) {
            throw new Error('Invalid Base45 code length.');
        }
        const out = [];
        for (let i = 0; i < clean.length; i += 3) {
            const c = DEC_MAP.get(clean[i]);
            const d = DEC_MAP.get(clean[i + 1]);
            if (c === undefined || d === undefined) {
                throw new Error('Invalid character in code.');
            }
            if (i + 2 < clean.length) {
                const e = DEC_MAP.get(clean[i + 2]);
                if (e === undefined) throw new Error('Invalid character in code.');
                const val = c + d * 45 + e * 2025;
                if (val > 65535) throw new Error('Base45 value overflow.');
                out.push((val >> 8) & 0xff, val & 0xff);
            } else {
                const val = c + d * 45;
                if (val > 255) throw new Error('Base45 trailing byte overflow.');
                out.push(val);
            }
        }
        return new Uint8Array(out);
    }

    async function deflateRaw(bytes) {
        const cs = new CompressionStream('deflate-raw');
        const writer = cs.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const ab = await new Response(cs.readable).arrayBuffer();
        return new Uint8Array(ab);
    }

    async function inflateRaw(bytes) {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const ab = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(ab);
    }

    function compactSdp(sdp) {
        const lines = sdp.split(/\r?\n/).filter(Boolean);
        const kept = [];
        const candidates = [];

        for (const line of lines) {
            if (line === 'a=ice-options:trickle' || line === 'a=extmap-allow-mixed') {
                continue;
            }
            if (line.startsWith('a=candidate:')) {
                const parts = line.slice(12).split(/\s+/);
                const proto = (parts[2] || '').toLowerCase();
                const ip = parts[4] || '';
                const port = parts[5] || '';
                const typIdx = parts.indexOf('typ');
                const candType = typIdx >= 0 ? (parts[typIdx + 1] || '').toLowerCase() : '';
                if (proto !== 'udp' || candType === 'relay') continue;

                const isMdns = ip.endsWith('.local');
                const isIpv4 = /^\d+\.\d+\.\d+\.\d+$/.test(ip);
                const priorityRank = candType === 'srflx' ? 0 : isMdns ? 1 : isIpv4 ? 2 : 3;
                candidates.push({
                    line,
                    dedupeKey: `${ip}:${port}:${candType}`,
                    rank: priorityRank
                });
                continue;
            }
            kept.push(line);
        }

        const seen = new Set();
        const selected = candidates
            .sort((a, b) => a.rank - b.rank)
            .filter(c => {
                if (seen.has(c.dedupeKey)) return false;
                seen.add(c.dedupeKey);
                return true;
            })
            .slice(0, 6)
            .map(c => c.line);

        return kept.concat(selected).join('\n');
    }

    async function encodeSession(desc) {
        const prefix = desc.type === 'offer' ? 'O\n' : 'A\n';
        const compacted = prefix + compactSdp(desc.sdp);
        const rawBytes = new TextEncoder().encode(compacted);

        if (typeof CompressionStream !== 'undefined') {
            const compressed = await deflateRaw(rawBytes);
            return `DB1:${base45Encode(compressed)}`;
        }
        return `DB0:${base45Encode(rawBytes)}`;
    }

    async function decodeSession(input) {
        if (!input || typeof input !== 'string') {
            throw new Error('Empty pairing code.');
        }
        let body = input.replace(/[\r\n\t]/g, '');
        const endBracket = body.indexOf(']');
        if (endBracket >= 0) body = body.slice(0, endBracket);

        let compressed = true;
        const idx1 = body.indexOf('DB1:');
        const idx0 = body.indexOf('DB0:');

        if (idx1 >= 0) {
            body = body.slice(idx1 + 4);
            compressed = true;
        } else if (idx0 >= 0) {
            body = body.slice(idx0 + 4);
            compressed = false;
        } else {
            throw new Error('Unrecognized DropBeam code format.');
        }

        const decodedBytes = base45Decode(body);
        const plainBytes = compressed
            ? await (async () => {
                if (typeof DecompressionStream === 'undefined') {
                    throw new Error('Browser lacks DecompressionStream support.');
                }
                return inflateRaw(decodedBytes);
            })()
            : decodedBytes;

        const text = new TextDecoder().decode(plainBytes);
        if (!text.startsWith('O\n') && !text.startsWith('A\n')) {
            throw new Error('Corrupted pairing payload.');
        }

        const type = text.startsWith('O\n') ? 'offer' : 'answer';
        const sdpBody = text.slice(2).split('\n').filter(Boolean).join('\r\n') + '\r\n';
        return { type, sdp: sdpBody };
    }

    function wrapForCopy(qrPayload) {
        return `[${qrPayload}]`;
    }

    return {
        encodeSession,
        decodeSession,
        wrapForCopy
    };
})();