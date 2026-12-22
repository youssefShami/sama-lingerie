(() => {
  'use strict';

  // Keep labels latched while they are in view, including intermittent failed frames.
  function scanGate({ clearFor = 450, minimumMisses = 3 } = {}) {
    const seen = new Set();
    let lastHit = -Infinity, misses = 0;
    return (label, now) => {
      if (!label) {
        if (++misses >= minimumMisses && now - lastHit >= clearFor) seen.clear();
        return false;
      }
      lastHit = now;
      misses = 0;
      if (seen.has(label)) return false;
      seen.add(label);
      return true;
    };
  }

  function cropForFrame(sourceWidth, sourceHeight, preview, frame) {
    // The camera preview uses object-fit: cover, so its visible crop can be offset.
    const scale = Math.max(preview.width / sourceWidth, preview.height / sourceHeight);
    const offsetX = (preview.width - sourceWidth * scale) / 2;
    const offsetY = (preview.height - sourceHeight * scale) / 2;
    const left = Math.max(0, Math.floor((frame.left - preview.left - offsetX) / scale));
    const top = Math.max(0, Math.floor((frame.top - preview.top - offsetY) / scale));
    const right = Math.min(sourceWidth, Math.ceil((frame.right - preview.left - offsetX) / scale));
    const bottom = Math.min(sourceHeight, Math.ceil((frame.bottom - preview.top - offsetY) / scale));
    return { left, top, width: right - left, height: bottom - top };
  }

  async function createDecoder(loadReader, Detector = globalThis.BarcodeDetector) {
    const required = ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a'];
    const optional = ['upc_e', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix', 'pdf417', 'aztec'];
    let fast;
    if (Detector) {
      try {
        const supported = new Set(await Detector.getSupportedFormats());
        if (required.every(format => supported.has(format))) {
          fast = new Detector({ formats: required.concat(optional.filter(format => supported.has(format))) });
        }
      } catch {
        // Some browsers expose the interface without a usable implementation.
      }
    }

    let fallback;
    if (!fast) fallback = await loadReader();
    // A native reader can miss a format the JS decoder supports. Give it a few
    // frames before trying the JS reader, and keep using JS if native calls fail.
    let emptyFrames = 0;
    return async canvas => {
      if (fast) {
        try {
          const matches = await fast.detect(canvas);
          const centerDistance = ({ boundingBox: box }) => box
            ? Math.hypot(box.x + box.width / 2 - canvas.width / 2, box.y + box.height / 2 - canvas.height / 2) : 0;
          const match = matches.filter(item => item.rawValue).sort((a, b) => centerDistance(a) - centerDistance(b))[0];
          if (match) { emptyFrames = 0; return match.rawValue; }
          if (++emptyFrames % 4 !== 0) return undefined;
        } catch {
          fast = null;
        }
      }
      fallback ||= await loadReader();
      try { return fallback.decodeFromCanvas(canvas).getText(); }
      catch (error) {
        const kind = error?.getKind?.() || error?.kind || error?.name;
        if (!['NotFoundException', 'ChecksumException', 'FormatException'].includes(kind)) throw error;
        return '';
      }
    };
  }

  const scanner = { scanGate, cropForFrame, createDecoder };
  if (typeof module !== 'undefined' && module.exports) module.exports = scanner;
  else window.SamaScanEngine = scanner;
})();
