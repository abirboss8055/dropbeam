window.DropBeam = window.DropBeam || {};

window.DropBeam.QR = (() => {
    let scanStream = null;
    let scanRaf = null;
    let scanActive = false;

    function renderToCanvas(canvas, text, targetSize = 300) {
        const qr = qrcode(0, 'L');
        try {
            qr.addData(text, 'Alphanumeric');
        } catch {
            qr.addData(text, 'Byte');
        }
        qr.make();

        const moduleCount = qr.getModuleCount();
        const quietModules = 4;
        const totalModules = moduleCount + quietModules * 2;
        const cellSize = Math.max(2, Math.floor(targetSize / totalModules));
        const pxSize = totalModules * cellSize;

        canvas.width = pxSize;
        canvas.height = pxSize;
        canvas.classList.add('qr-crisp');

        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, pxSize, pxSize);

        ctx.fillStyle = '#000000';
        for (let r = 0; r < moduleCount; r++) {
            for (let c = 0; c < moduleCount; c++) {
                if (qr.isDark(r, c)) {
                    ctx.fillRect(
                        (c + quietModules) * cellSize,
                        (r + quietModules) * cellSize,
                        cellSize,
                        cellSize
                    );
                }
            }
        }

        const version = Math.round((moduleCount - 17) / 4);
        return { version, moduleCount, length: text.length };
    }

    function stopScan() {
        scanActive = false;
        if (scanRaf) {
            cancelAnimationFrame(scanRaf);
            scanRaf = null;
        }
        if (scanStream) {
            scanStream.getTracks().forEach(t => t.stop());
            scanStream = null;
        }
    }

    async function startCameraScan(videoEl, canvasEl, onDetected, onError) {
        stopScan();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            onError('Camera access unavailable. Use screenshot scan or paste code.');
            return;
        }

        try {
            scanStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                },
                audio: false
            });
            videoEl.srcObject = scanStream;
            await videoEl.play();
        } catch {
            onError('Camera permission denied or no camera found. Use screenshot scan or paste code.');
            return;
        }

        const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
        scanActive = true;

        const tick = () => {
            if (!scanActive) return;
            if (videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA) {
                const w = videoEl.videoWidth;
                const h = videoEl.videoHeight;
                if (w > 0 && h > 0) {
                    const maxDim = 900;
                    const scale = Math.min(1, maxDim / Math.max(w, h));
                    const dw = Math.floor(w * scale);
                    const dh = Math.floor(h * scale);
                    canvasEl.width = dw;
                    canvasEl.height = dh;
                    ctx.drawImage(videoEl, 0, 0, dw, dh);
                    const imgData = ctx.getImageData(0, 0, dw, dh);
                    const result = jsQR(imgData.data, dw, dh, { inversionAttempts: 'dontInvert' });
                    if (result && result.data) {
                        stopScan();
                        onDetected(result.data);
                        return;
                    }
                }
            }
            scanRaf = requestAnimationFrame(tick);
        };

        scanRaf = requestAnimationFrame(tick);
    }

    function scanImageFile(file) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                const maxDim = 1600;
                const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
                const w = Math.floor(img.naturalWidth * scale);
                const h = Math.floor(img.naturalHeight * scale);
                const off = document.createElement('canvas');
                off.width = w;
                off.height = h;
                const ctx = off.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(url);

                const imgData = ctx.getImageData(0, 0, w, h);
                const result = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
                if (result && result.data) {
                    resolve(result.data);
                } else {
                    reject(new Error('No QR code detected in that image.'));
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('Could not read the selected image.'));
            };
            img.src = url;
        });
    }

    return {
        renderToCanvas,
        startCameraScan,
        stopScan,
        scanImageFile
    };
})();