(() => {
    const Codec = window.DropBeam.Codec;
    const QR = window.DropBeam.QR;
    const { PeerSession } = window.DropBeam.RTC;

    let session = null;
    let currentOfferQrText = '';
    let currentAnswerQrText = '';
    let scannerCallback = null;
    const downloadUrls = [];

    const els = {
        statusBadge: document.getElementById('status-badge'),
        btnResetTop: document.getElementById('btn-reset-top'),
        setupView: document.getElementById('setup-view'),
        beamView: document.getElementById('beam-view'),
        roleCards: document.getElementById('role-cards'),
        networkNote: document.getElementById('network-note'),

        btnRoleSend: document.getElementById('btn-role-send'),
        btnRoleReceive: document.getElementById('btn-role-receive'),

        senderPanel: document.getElementById('sender-panel'),
        senderGathering: document.getElementById('sender-gathering'),
        senderReady: document.getElementById('sender-ready'),
        offerQrCanvas: document.getElementById('offer-qr-canvas'),
        offerQrMeta: document.getElementById('offer-qr-meta'),
        btnZoomOffer: document.getElementById('btn-zoom-offer'),
        offerCodeText: document.getElementById('offer-code-text'),
        btnCopyOffer: document.getElementById('btn-copy-offer'),
        btnScanAnswer: document.getElementById('btn-scan-answer'),
        answerPasteInput: document.getElementById('answer-paste-input'),
        btnSubmitAnswer: document.getElementById('btn-submit-answer'),
        btnSenderCancel: document.getElementById('btn-sender-cancel'),

        receiverPanel: document.getElementById('receiver-panel'),
        receiverStep1: document.getElementById('receiver-step1'),
        btnScanOffer: document.getElementById('btn-scan-offer'),
        offerPasteInput: document.getElementById('offer-paste-input'),
        btnSubmitOffer: document.getElementById('btn-submit-offer'),
        receiverGathering: document.getElementById('receiver-gathering'),
        receiverStep2: document.getElementById('receiver-step2'),
        answerQrCanvas: document.getElementById('answer-qr-canvas'),
        answerQrMeta: document.getElementById('answer-qr-meta'),
        btnZoomAnswer: document.getElementById('btn-zoom-answer'),
        answerCodeText: document.getElementById('answer-code-text'),
        btnCopyAnswer: document.getElementById('btn-copy-answer'),
        btnReceiverCancel: document.getElementById('btn-receiver-cancel'),

        connTypeBadge: document.getElementById('conn-type-badge'),
        sasCode: document.getElementById('sas-code'),
        btnDisconnect: document.getElementById('btn-disconnect'),
        dropZone: document.getElementById('drop-zone'),
        fileInput: document.getElementById('file-input'),
        btnPickFiles: document.getElementById('btn-pick-files'),
        autoDownloadToggle: document.getElementById('auto-download-toggle'),
        activeTransfers: document.getElementById('active-transfers'),
        transferLog: document.getElementById('transfer-log'),
        btnClearLog: document.getElementById('btn-clear-log'),
        textBeamInput: document.getElementById('text-beam-input'),
        btnSendText: document.getElementById('btn-send-text'),
        textLog: document.getElementById('text-log'),

        scannerModal: document.getElementById('scanner-modal'),
        scannerTitle: document.getElementById('scanner-title'),
        scannerVideo: document.getElementById('scanner-video'),
        scannerCanvas: document.getElementById('scanner-canvas'),
        scannerStatus: document.getElementById('scanner-status'),
        scannerFileInput: document.getElementById('scanner-file-input'),
        btnScanFile: document.getElementById('btn-scan-file'),
        btnCloseScanner: document.getElementById('btn-close-scanner'),

        zoomModal: document.getElementById('zoom-modal'),
        zoomTitle: document.getElementById('zoom-title'),
        zoomQrCanvas: document.getElementById('zoom-qr-canvas'),
        btnCloseZoom: document.getElementById('btn-close-zoom'),

        toast: document.getElementById('toast')
    };

    function showToast(msg) {
        els.toast.textContent = msg;
        els.toast.classList.remove('hidden');
        clearTimeout(showToast.t);
        showToast.t = setTimeout(() => els.toast.classList.add('hidden'), 2800);
    }

    function setStatus(label, highlight = false) {
        els.statusBadge.textContent = label;
        els.statusBadge.className = highlight
            ? 'bg-[#FFC93C] text-[#2B2D31] px-3 py-2 rounded-lg font-bold'
            : 'bg-[#232529] border border-[#383A40] px-3 py-2 rounded-lg text-[#FFC93C] font-semibold';
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatBytes(bytes) {
        if (!bytes || bytes < 1024) return `${bytes || 0} B`;
        const units = ['KB', 'MB', 'GB'];
        let val = bytes / 1024;
        let idx = 0;
        while (val >= 1024 && idx < units.length - 1) {
            val /= 1024;
            idx++;
        }
        return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
    }

    function ensureEmptyCleared(container) {
        const placeholder = container.querySelector('p.text-center');
        if (placeholder) placeholder.remove();
    }

    function upsertActiveRow(id, direction, name, pct, detail, allowCancel) {
        let row = document.getElementById(`active-${id}`);
        if (!row) {
            row = document.createElement('div');
            row.id = `active-${id}`;
            row.className = 'bg-[#1E2024] border border-[#383A40] rounded-lg p-3 space-y-1.5';
            row.innerHTML = `
                <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="truncate font-semibold text-white">${direction === 'out' ? 'Sending' : 'Receiving'}: ${escapeHtml(name)}</span>
                    <div class="flex items-center gap-2 shrink-0">
                        <span class="row-pct font-mono text-[#FFC93C]">0%</span>
                        ${allowCancel ? `<button type="button" data-cancel-id="${escapeHtml(id)}" class="text-[11px] font-mono text-[#94969C] hover:text-rose-300">Cancel</button>` : ''}
                    </div>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
                <div class="row-detail text-[11px] font-mono text-[#94969C]"></div>
            `;
            els.activeTransfers.appendChild(row);
        }
        row.querySelector('.row-pct').textContent = `${Math.round(pct)}%`;
        row.querySelector('.progress-fill').style.width = `${pct}%`;
        row.querySelector('.row-detail').textContent = detail;
    }

    function removeActiveRow(id) {
        const row = document.getElementById(`active-${id}`);
        if (row) row.remove();
    }

    function addLogRow(info) {
        ensureEmptyCleared(els.transferLog);
        const row = document.createElement('div');
        row.id = `log-${info.id}`;
        row.className = 'bg-[#1E2024] border border-[#383A40] rounded-lg p-3 flex items-center justify-between gap-3';

        const badgeClass = info.status === 'cancelled' || info.status === 'error'
            ? 'text-rose-300'
            : info.status === 'warning'
                ? 'text-amber-300'
                : 'text-emerald-300';

        const statusLabel = info.status === 'sent'
            ? 'Sent'
            : info.status === 'received'
                ? (info.verified ? 'Received & Verified' : 'Received')
                : info.status === 'warning'
                    ? 'Check Size/Hash'
                    : info.status === 'cancelled'
                        ? 'Cancelled'
                        : 'Failed';

        const left = document.createElement('div');
        left.className = 'min-w-0';
        left.innerHTML = `
            <div class="text-xs font-semibold text-white truncate">${escapeHtml(info.name)}</div>
            <div class="text-[11px] font-mono text-[#94969C] mt-0.5">
                ${escapeHtml(formatBytes(info.size))} &middot; <span class="log-state ${badgeClass}">${escapeHtml(statusLabel)}</span>
            </div>
        `;
        row.appendChild(left);

        if (info.blob) {
            const url = URL.createObjectURL(info.blob);
            downloadUrls.push(url);
            const a = document.createElement('a');
            a.href = url;
            a.download = info.name;
            a.className = 'px-3 py-1.5 rounded-lg bg-[#FFC93C] hover:bg-[#FFD566] text-[#2B2D31] text-xs font-bold shrink-0';
            a.textContent = 'Save';
            row.appendChild(a);

            if (els.autoDownloadToggle.checked && info.status !== 'warning') {
                a.click();
            }
        }

        els.transferLog.prepend(row);
    }

    function addTextLog(text, isOutgoing) {
        ensureEmptyCleared(els.textLog);
        const card = document.createElement('div');
        card.className = 'bg-[#1E2024] border border-[#383A40] rounded-lg p-3 space-y-2';

        const top = document.createElement('div');
        top.className = 'flex items-center justify-between text-[10px] font-mono uppercase text-[#94969C]';
        top.innerHTML = `<span>${isOutgoing ? 'You sent' : 'Received'}</span>`;

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'text-[#FFC93C] hover:underline';
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(text);
                showToast('Text copied to clipboard.');
            } catch {
                showToast('Clipboard copy blocked.');
            }
        });
        top.appendChild(copyBtn);

        const body = document.createElement('pre');
        body.className = 'text-xs text-white whitespace-pre-wrap break-words font-sans';
        body.textContent = text;

        card.appendChild(top);
        card.appendChild(body);
        els.textLog.prepend(card);
    }

    function createSession() {
        if (session) session.close();
        session = new PeerSession({
            onOpen: ({ sas, connType }) => {
                closeScanner();
                els.zoomModal.classList.add('hidden');
                els.sasCode.textContent = sas;
                els.connTypeBadge.textContent = connType;
                els.setupView.classList.add('hidden');
                els.beamView.classList.remove('hidden');
                els.btnResetTop.classList.remove('hidden');
                setStatus('Connected', true);
                showToast('Peer connection established.');
            },
            onConnectionState: (state) => {
                if (state === 'connecting') setStatus('Pairing...');
                else if (state === 'disconnected') setStatus('Reconnecting...');
            },
            onDisconnect: () => {
                setStatus('Disconnected');
                showToast('Peer disconnected. Start a new session to reconnect.');
            },
            onSendQueued: ({ id, file }) => {
                upsertActiveRow(id, 'out', file.name, 0, `Queued (${formatBytes(file.size)})`, true);
            },
            onSendProgress: ({ id, name, sent, total, speedBps }) => {
                const pct = total > 0 ? (sent / total) * 100 : 100;
                const detail = `${formatBytes(sent)} / ${formatBytes(total)}  (${formatBytes(speedBps)}/s)`;
                upsertActiveRow(id, 'out', name, pct, detail, true);
            },
            onSendDone: (info) => {
                removeActiveRow(info.id);
                addLogRow(info);
            },
            onSendAck: ({ id, verified }) => {
                const row = document.getElementById(`log-${id}`);
                if (row) {
                    const st = row.querySelector('.log-state');
                    if (st) st.textContent = verified ? 'Delivered & Verified' : 'Delivered';
                }
            },
            onReceiveStart: ({ id, name, size }) => {
                upsertActiveRow(id, 'in', name, 0, `0 B / ${formatBytes(size)}`, false);
            },
            onReceiveProgress: ({ id, name, received, total, speedBps }) => {
                const pct = total > 0 ? (received / total) * 100 : 100;
                const detail = `${formatBytes(received)} / ${formatBytes(total)}  (${formatBytes(speedBps)}/s)`;
                upsertActiveRow(id, 'in', name, pct, detail, false);
            },
            onReceiveDone: (info) => {
                removeActiveRow(info.id);
                addLogRow(info);
                if (info.status === 'received') showToast(`Received ${info.name}`);
            },
            onText: (text) => {
                addTextLog(text, false);
                showToast('New text snippet received.');
            }
        });
    }

    function resetToHome() {
        closeScanner();
        els.zoomModal.classList.add('hidden');
        if (session) {
            session.close();
            session = null;
        }
        currentOfferQrText = '';
        currentAnswerQrText = '';
        els.activeTransfers.innerHTML = '';
        els.offerPasteInput.value = '';
        els.answerPasteInput.value = '';

        els.beamView.classList.add('hidden');
        els.senderPanel.classList.add('hidden');
        els.receiverPanel.classList.add('hidden');
        els.setupView.classList.remove('hidden');
        els.roleCards.classList.remove('hidden');
        els.networkNote.classList.remove('hidden');
        els.btnResetTop.classList.add('hidden');
        setStatus('Idle');
    }

    // Role: Device A (Sender / Offerer)
    async function startSenderFlow() {
        els.roleCards.classList.add('hidden');
        els.networkNote.classList.add('hidden');
        els.senderPanel.classList.remove('hidden');
        els.senderGathering.classList.remove('hidden');
        els.senderReady.classList.add('hidden');
        setStatus('Preparing...');

        try {
            createSession();
            const offer = await session.createOffer();
            currentOfferQrText = await Codec.encodeSession(offer);
            const meta = QR.renderToCanvas(els.offerQrCanvas, currentOfferQrText, 300);
            els.offerQrMeta.textContent = `QR v${meta.version} (${meta.length} chars)`;
            els.offerCodeText.value = Codec.wrapForCopy(currentOfferQrText);
            els.senderGathering.classList.add('hidden');
            els.senderReady.classList.remove('hidden');
            setStatus('Show Offer QR');
        } catch (err) {
            showToast(err.message || 'Could not create Offer QR.');
            resetToHome();
        }
    }

    async function handleIncomingAnswer(rawText) {
        try {
            const desc = await Codec.decodeSession(rawText);
            if (desc.type !== 'answer') {
                showToast('Expected an Answer code from Device B, not an Offer code.');
                return;
            }
            setStatus('Connecting...');
            await session.acceptAnswer(desc);
        } catch (err) {
            showToast(err.message || 'Invalid Answer code.');
        }
    }

    // Role: Device B (Receiver / Answerer)
    function startReceiverFlow() {
        els.roleCards.classList.add('hidden');
        els.networkNote.classList.add('hidden');
        els.receiverPanel.classList.remove('hidden');
        els.receiverStep1.classList.remove('hidden');
        els.receiverGathering.classList.add('hidden');
        els.receiverStep2.classList.add('hidden');
        setStatus('Scan Offer QR');
    }

    async function handleIncomingOffer(rawText) {
        let desc;
        try {
            desc = await Codec.decodeSession(rawText);
            if (desc.type !== 'offer') {
                showToast('Expected an Offer code from Device A, not an Answer code.');
                return;
            }
        } catch (err) {
            showToast(err.message || 'Invalid Offer code.');
            return;
        }

        els.receiverStep1.classList.add('hidden');
        els.receiverGathering.classList.remove('hidden');
        setStatus('Generating Reply...');

        try {
            createSession();
            const answer = await session.acceptOfferAndCreateAnswer(desc);
            currentAnswerQrText = await Codec.encodeSession(answer);
            const meta = QR.renderToCanvas(els.answerQrCanvas, currentAnswerQrText, 300);
            els.answerQrMeta.textContent = `QR v${meta.version} (${meta.length} chars)`;
            els.answerCodeText.value = Codec.wrapForCopy(currentAnswerQrText);
            els.receiverGathering.classList.add('hidden');
            els.receiverStep2.classList.remove('hidden');
            setStatus('Show Answer QR');
        } catch (err) {
            showToast(err.message || 'Failed to generate reply QR.');
            els.receiverGathering.classList.add('hidden');
            els.receiverStep1.classList.remove('hidden');
        }
    }

    // Scanner Modal
    function openScanner(title, onDetect) {
        scannerCallback = onDetect;
        els.scannerTitle.textContent = title;
        els.scannerStatus.textContent = 'Align the QR code inside the frame.';
        els.scannerModal.classList.remove('hidden');

        QR.startCameraScan(
            els.scannerVideo,
            els.scannerCanvas,
            (decoded) => {
                els.scannerModal.classList.add('hidden');
                if (scannerCallback) scannerCallback(decoded);
            },
            (errMsg) => {
                els.scannerStatus.textContent = errMsg;
            }
        );
    }

    function closeScanner() {
        QR.stopScan();
        els.scannerModal.classList.add('hidden');
        scannerCallback = null;
    }

    function openZoom(title, payload) {
        if (!payload) return;
        els.zoomTitle.textContent = title;
        const size = Math.min(460, Math.max(260, window.innerWidth - 90));
        QR.renderToCanvas(els.zoomQrCanvas, payload, size);
        els.zoomModal.classList.remove('hidden');
    }

    async function copyInput(inputEl, label) {
        try {
            await navigator.clipboard.writeText(inputEl.value);
            showToast(`${label} copied.`);
        } catch {
            inputEl.select();
            showToast('Select and copy manually.');
        }
    }

    // Event Wiring
    els.btnRoleSend.addEventListener('click', startSenderFlow);
    els.btnRoleReceive.addEventListener('click', startReceiverFlow);
    els.btnSenderCancel.addEventListener('click', resetToHome);
    els.btnReceiverCancel.addEventListener('click', resetToHome);
    els.btnDisconnect.addEventListener('click', resetToHome);
    els.btnResetTop.addEventListener('click', resetToHome);

    els.btnCopyOffer.addEventListener('click', () => copyInput(els.offerCodeText, 'Offer code'));
    els.btnCopyAnswer.addEventListener('click', () => copyInput(els.answerCodeText, 'Answer code'));
    els.btnZoomOffer.addEventListener('click', () => openZoom('Offer QR Code (Device A)', currentOfferQrText));
    els.btnZoomAnswer.addEventListener('click', () => openZoom('Answer QR Code (Device B)', currentAnswerQrText));
    els.btnCloseZoom.addEventListener('click', () => els.zoomModal.classList.add('hidden'));

    els.btnScanOffer.addEventListener('click', () => openScanner('Scan Offer QR', handleIncomingOffer));
    els.btnScanAnswer.addEventListener('click', () => openScanner('Scan Answer QR', handleIncomingAnswer));
    els.btnCloseScanner.addEventListener('click', closeScanner);

    els.btnSubmitOffer.addEventListener('click', () => handleIncomingOffer(els.offerPasteInput.value));
    els.btnSubmitAnswer.addEventListener('click', () => handleIncomingAnswer(els.answerPasteInput.value));

    els.btnScanFile.addEventListener('click', () => els.scannerFileInput.click());
    els.scannerFileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
            const decoded = await QR.scanImageFile(file);
            const cb = scannerCallback;
            closeScanner();
            if (cb) cb(decoded);
        } catch (err) {
            els.scannerStatus.textContent = err.message;
        }
    });

    // File Picking & Drag-Drop
    els.btnPickFiles.addEventListener('click', (e) => {
        e.stopPropagation();
        els.fileInput.click();
    });
    els.dropZone.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', (e) => {
        if (session && e.target.files && e.target.files.length > 0) {
            session.enqueueFiles(e.target.files);
        }
        e.target.value = '';
    });

    ['dragenter', 'dragover'].forEach(evtName => {
        els.dropZone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.dropZone.classList.add('is-dragover');
        });
    });
    ['dragleave', 'drop'].forEach(evtName => {
        els.dropZone.addEventListener(evtName, (e) => {
            e.preventDefault();
            els.dropZone.classList.remove('is-dragover');
        });
    });
    els.dropZone.addEventListener('drop', (e) => {
        if (session && e.dataTransfer && e.dataTransfer.files.length > 0) {
            session.enqueueFiles(e.dataTransfer.files);
        }
    });

    els.activeTransfers.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-cancel-id]');
        if (btn && session) session.cancelSend(btn.dataset.cancelId);
    });

    els.btnSendText.addEventListener('click', () => {
        const val = els.textBeamInput.value.trim();
        if (!val || !session) return;
        if (session.sendText(val)) {
            addTextLog(val, true);
            els.textBeamInput.value = '';
        } else {
            showToast('Not connected.');
        }
    });

    els.btnClearLog.addEventListener('click', () => {
        downloadUrls.forEach(u => URL.revokeObjectURL(u));
        downloadUrls.length = 0;
        els.transferLog.innerHTML = '<p class="text-xs text-[#94969C] py-4 text-center">Sent and received files will appear here.</p>';
    });
})();