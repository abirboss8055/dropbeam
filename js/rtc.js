window.DropBeam = window.DropBeam || {};

window.DropBeam.RTC = (() => {
    const ICE_SERVERS = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ];

    const CHUNK_SIZE = 16384;       // 16 KB cross-browser safe SCTP payload
    const LOW_THRESHOLD = 262144;   // 256 KB
    const HIGH_THRESHOLD = 1048576; // 1 MB
    const MAX_HASH_BYTES = 30 * 1024 * 1024; // Compute SHA-256 up to 30 MB

    function extractFingerprint(sdp) {
        const match = (sdp || '').match(/a=fingerprint:\s*sha-256\s+([0-9a-fA-F:]+)/);
        return match ? match[1].toUpperCase() : '';
    }

    async function computeSasCode(sdpA, sdpB) {
        const fpA = extractFingerprint(sdpA);
        const fpB = extractFingerprint(sdpB);
        if (!fpA || !fpB) return '----';
        const combined = [fpA, fpB].sort().join('|');
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(combined));
        const view = new DataView(digest);
        const num = view.getUint32(0) % 10000;
        return String(num).padStart(4, '0');
    }

    async function sha256Hex(blobOrBuffer) {
        if (!crypto.subtle) return '';
        const buf = blobOrBuffer instanceof ArrayBuffer ? blobOrBuffer : await blobOrBuffer.arrayBuffer();
        const hash = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    function waitForIceComplete(pc, maxWaitMs = 4500) {
        return new Promise((resolve) => {
            if (pc.iceGatheringState === 'complete') {
                resolve();
                return;
            }
            let finished = false;
            let graceTimer = null;
            const totalTimer = setTimeout(done, maxWaitMs);

            function done() {
                if (finished) return;
                finished = true;
                clearTimeout(totalTimer);
                if (graceTimer) clearTimeout(graceTimer);
                pc.removeEventListener('icegatheringstatechange', onState);
                pc.removeEventListener('icecandidate', onCand);
                resolve();
            }

            function onState() {
                if (pc.iceGatheringState === 'complete') done();
            }

            function onCand(ev) {
                if (!ev.candidate) {
                    done();
                } else if (!graceTimer) {
                    // Finish shortly after first candidate so slow STUN servers do not stall setup
                    graceTimer = setTimeout(done, 2500);
                }
            }

            pc.addEventListener('icegatheringstatechange', onState);
            pc.addEventListener('icecandidate', onCand);
        });
    }

    class PeerSession {
        constructor(callbacks) {
            this.cb = callbacks || {};
            this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
            this.dc = null;
            this.localSdp = '';
            this.remoteSdp = '';
            this.sendQueue = [];
            this.isSending = false;
            this.activeSend = null;
            this.incoming = null;
            this.closed = false;

            this.pc.addEventListener('connectionstatechange', () => {
                if (this.cb.onConnectionState) this.cb.onConnectionState(this.pc.connectionState);
                if (['failed', 'disconnected', 'closed'].includes(this.pc.connectionState) && !this.closed) {
                    if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') {
                        if (this.cb.onDisconnect) this.cb.onDisconnect(this.pc.connectionState);
                    }
                }
            });

            this.pc.addEventListener('datachannel', (ev) => {
                this.bindChannel(ev.channel);
            });
        }

        bindChannel(ch) {
            this.dc = ch;
            this.dc.binaryType = 'arraybuffer';
            this.dc.bufferedAmountLowThreshold = LOW_THRESHOLD;

            this.dc.addEventListener('open', async () => {
                const sas = await computeSasCode(this.localSdp, this.remoteSdp);
                const connType = await this.detectConnectionType();
                if (this.cb.onOpen) this.cb.onOpen({ sas, connType });
            });

            this.dc.addEventListener('close', () => {
                if (!this.closed && this.cb.onDisconnect) {
                    this.cb.onDisconnect('closed');
                }
            });

            this.dc.addEventListener('message', (ev) => {
                this.handleMessage(ev.data);
            });
        }

        async detectConnectionType() {
            try {
                const stats = await this.pc.getStats();
                let pair = null;
                stats.forEach(r => {
                    if (r.type === 'transport' && r.selectedCandidatePairId) {
                        pair = stats.get(r.selectedCandidatePairId);
                    }
                });
                if (!pair) {
                    stats.forEach(r => {
                        if (r.type === 'candidate-pair' && (r.selected || r.nominated) && r.state === 'succeeded') {
                            pair = r;
                        }
                    });
                }
                if (pair) {
                    const local = stats.get(pair.localCandidateId);
                    const remote = stats.get(pair.remoteCandidateId);
                    if (local && remote) {
                        if (local.candidateType === 'host' && remote.candidateType === 'host') {
                            return 'Direct LAN';
                        }
                        return 'P2P WAN (STUN)';
                    }
                }
            } catch {
                // Ignore stats errors
            }
            return 'P2P Direct';
        }

        async createOffer() {
            const ch = this.pc.createDataChannel('dropbeam', { ordered: true });
            this.bindChannel(ch);
            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            await waitForIceComplete(this.pc);
            this.localSdp = this.pc.localDescription.sdp;
            return { type: this.pc.localDescription.type, sdp: this.localSdp };
        }

        async acceptOfferAndCreateAnswer(offerDesc) {
            this.remoteSdp = offerDesc.sdp;
            await this.pc.setRemoteDescription(offerDesc);
            const answer = await this.pc.createAnswer();
            await this.pc.setLocalDescription(answer);
            await waitForIceComplete(this.pc);
            this.localSdp = this.pc.localDescription.sdp;
            return { type: this.pc.localDescription.type, sdp: this.localSdp };
        }

        async acceptAnswer(answerDesc) {
            this.remoteSdp = answerDesc.sdp;
            await this.pc.setRemoteDescription(answerDesc);
        }

        sendText(text) {
            if (!this.dc || this.dc.readyState !== 'open') return false;
            this.dc.send(JSON.stringify({ type: 'text', text, ts: Date.now() }));
            return true;
        }

        enqueueFiles(fileList) {
            const items = Array.from(fileList).map(file => ({
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                file,
                cancelled: false
            }));
            items.forEach(item => {
                this.sendQueue.push(item);
                if (this.cb.onSendQueued) this.cb.onSendQueued(item);
            });
            if (!this.isSending) this.processSendQueue();
        }

        cancelSend(id) {
            if (this.activeSend && this.activeSend.id === id) {
                this.activeSend.cancelled = true;
                return;
            }
            const idx = this.sendQueue.findIndex(item => item.id === id);
            if (idx >= 0) {
                const removed = this.sendQueue.splice(idx, 1)[0];
                if (this.cb.onSendDone) {
                    this.cb.onSendDone({ id: removed.id, name: removed.file.name, size: removed.file.size, status: 'cancelled' });
                }
            }
        }

        waitBufferLow() {
            return new Promise((resolve, reject) => {
                if (!this.dc || this.dc.readyState !== 'open') {
                    reject(new Error('Data channel closed.'));
                    return;
                }
                if (this.dc.bufferedAmount <= LOW_THRESHOLD) {
                    resolve();
                    return;
                }
                const cleanup = () => {
                    this.dc.removeEventListener('bufferedamountlow', onLow);
                    this.dc.removeEventListener('close', onClose);
                };
                const onLow = () => { cleanup(); resolve(); };
                const onClose = () => { cleanup(); reject(new Error('Channel closed during transfer.')); };
                this.dc.addEventListener('bufferedamountlow', onLow);
                this.dc.addEventListener('close', onClose);
            });
        }

        async processSendQueue() {
            if (this.isSending || !this.dc || this.dc.readyState !== 'open') return;
            this.isSending = true;

            while (this.sendQueue.length > 0 && !this.closed && this.dc.readyState === 'open') {
                const item = this.sendQueue.shift();
                this.activeSend = item;
                const { file, id } = item;

                try {
                    const hash = file.size <= MAX_HASH_BYTES ? await sha256Hex(file) : '';
                    if (item.cancelled) {
                        if (this.cb.onSendDone) this.cb.onSendDone({ id, name: file.name, size: file.size, status: 'cancelled' });
                        continue;
                    }

                    this.dc.send(JSON.stringify({
                        type: 'file-start',
                        id,
                        name: file.name,
                        size: file.size,
                        mime: file.type || 'application/octet-stream',
                        sha256: hash
                    }));

                    let offset = 0;
                    const startedAt = performance.now();
                    let lastTick = 0;

                    while (offset < file.size) {
                        if (item.cancelled || this.closed || this.dc.readyState !== 'open') {
                            break;
                        }
                        if (this.dc.bufferedAmount > HIGH_THRESHOLD) {
                            await this.waitBufferLow();
                        }
                        const slice = file.slice(offset, offset + CHUNK_SIZE);
                        const buf = await slice.arrayBuffer();
                        this.dc.send(buf);
                        offset += buf.byteLength;

                        const now = performance.now();
                        if (now - lastTick > 90 || offset >= file.size) {
                            lastTick = now;
                            const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
                            if (this.cb.onSendProgress) {
                                this.cb.onSendProgress({
                                    id,
                                    name: file.name,
                                    sent: offset,
                                    total: file.size,
                                    speedBps: offset / elapsedSec
                                });
                            }
                        }
                    }

                    if (item.cancelled) {
                        if (this.dc.readyState === 'open') {
                            this.dc.send(JSON.stringify({ type: 'file-cancel', id }));
                        }
                        if (this.cb.onSendDone) this.cb.onSendDone({ id, name: file.name, size: file.size, status: 'cancelled' });
                    } else {
                        this.dc.send(JSON.stringify({ type: 'file-end', id }));
                        if (this.cb.onSendDone) this.cb.onSendDone({ id, name: file.name, size: file.size, status: 'sent', hasHash: Boolean(hash) });
                    }
                } catch {
                    if (this.cb.onSendDone) this.cb.onSendDone({ id, name: file.name, size: file.size, status: 'error' });
                } finally {
                    this.activeSend = null;
                }
            }

            this.isSending = false;
        }

        async handleMessage(data) {
            if (typeof data === 'string') {
                let msg;
                try {
                    msg = JSON.parse(data);
                } catch {
                    return;
                }

                if (msg.type === 'text') {
                    if (this.cb.onText) this.cb.onText(msg.text, msg.ts);
                } else if (msg.type === 'file-start') {
                    this.incoming = {
                        id: msg.id,
                        name: msg.name,
                        size: msg.size,
                        mime: msg.mime || 'application/octet-stream',
                        sha256: msg.sha256 || '',
                        chunks: [],
                        received: 0,
                        startedAt: performance.now(),
                        lastTick: 0
                    };
                    if (this.cb.onReceiveStart) this.cb.onReceiveStart(this.incoming);
                } else if (msg.type === 'file-cancel' && this.incoming && this.incoming.id === msg.id) {
                    const name = this.incoming.name;
                    const size = this.incoming.size;
                    this.incoming = null;
                    if (this.cb.onReceiveDone) this.cb.onReceiveDone({ id: msg.id, name, size, status: 'cancelled' });
                } else if (msg.type === 'file-end' && this.incoming && this.incoming.id === msg.id) {
                    const inc = this.incoming;
                    this.incoming = null;
                    const blob = new Blob(inc.chunks, { type: inc.mime });
                    let verified = false;
                    let hashMismatch = false;

                    if (inc.sha256) {
                        const actual = await sha256Hex(blob);
                        verified = actual === inc.sha256;
                        hashMismatch = !verified;
                    }
                    const sizeOk = blob.size === inc.size;

                    if (this.dc && this.dc.readyState === 'open') {
                        this.dc.send(JSON.stringify({ type: 'file-ack', id: inc.id, verified, sizeOk }));
                    }

                    if (this.cb.onReceiveDone) {
                        this.cb.onReceiveDone({
                            id: inc.id,
                            name: inc.name,
                            size: blob.size,
                            blob,
                            verified,
                            status: (!sizeOk || hashMismatch) ? 'warning' : 'received'
                        });
                    }
                } else if (msg.type === 'file-ack') {
                    if (this.cb.onSendAck) this.cb.onSendAck(msg);
                }
                return;
            }

            // Binary chunk
            if (this.incoming && data instanceof ArrayBuffer) {
                this.incoming.chunks.push(data);
                this.incoming.received += data.byteLength;
                const now = performance.now();
                if (now - this.incoming.lastTick > 90 || this.incoming.received >= this.incoming.size) {
                    this.incoming.lastTick = now;
                    const elapsedSec = Math.max(0.05, (now - this.incoming.startedAt) / 1000);
                    if (this.cb.onReceiveProgress) {
                        this.cb.onReceiveProgress({
                            id: this.incoming.id,
                            name: this.incoming.name,
                            received: this.incoming.received,
                            total: this.incoming.size,
                            speedBps: this.incoming.received / elapsedSec
                        });
                    }
                }
            }
        }

        close() {
            this.closed = true;
            this.sendQueue = [];
            if (this.activeSend) this.activeSend.cancelled = true;
            if (this.dc) {
                try { this.dc.close(); } catch { /* noop */ }
            }
            if (this.pc) {
                try { this.pc.close(); } catch { /* noop */ }
            }
        }
    }

    return { PeerSession };
})();