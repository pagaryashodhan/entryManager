import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  Upload,
  FileCode2,
  StopCircle,
  Play,
  QrCode,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Download,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import ResidentCard from './ResidentCard';

async function decodeWithNativeBarcodeDetector(source) {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) return null;
  try {
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    const bitmap = await createImageBitmap(source);
    try {
      const codes = await detector.detect(bitmap);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        return codes[0].rawValue;
      }
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
  return null;
}

async function enhanceQrImageFile(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = bitmap.width < 900 ? 2 : 1;
    const pad = 40;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width * scale + pad * 2;
    canvas.height = bitmap.height * scale + pad * 2;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, pad, pad, bitmap.width * scale, bitmap.height * scale);

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const val = lum > 140 ? 255 : 0;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new File([blob], 'enhanced-qr.png', { type: 'image/png' });
  } finally {
    bitmap.close();
  }
}

export default function QrScannerView() {
  const [mode, setMode] = useState('camera'); // 'camera' | 'upload' | 'manual'
  const [cameras, setCameras] = useState([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const [manualText, setManualText] = useState('');
  const [samples, setSamples] = useState([]);
  const [dragging, setDragging] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState(null);
  const [lastRecord, setLastRecord] = useState(null);
  const [lastRawPayload, setLastRawPayload] = useState('');

  const scannerRef = useRef(null);
  const fileScannerRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    api
      .getSamples()
      .then((res) => setSamples(res.samples || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (mode !== 'camera') {
      stopCamera();
      return;
    }

    let cancelled = false;
    Html5Qrcode.getCameras()
      .then((devices) => {
        if (cancelled) return;
        setCameras(devices || []);
        if (devices && devices.length > 0 && !selectedCamera) {
          const backCam = devices.find((d) => /back|rear|environment/i.test(d.label));
          setSelectedCamera((backCam || devices[0]).id);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(
            'Camera access is unavailable or permission was denied. You can still upload a QR screenshot or paste QR data.'
          );
        }
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [mode]);

  async function stopCamera() {
    if (scannerRef.current) {
      try {
        if (scannerRef.current.isScanning) {
          await scannerRef.current.stop();
        }
        scannerRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      scannerRef.current = null;
    }
    setScanning(false);
  }

  async function startCamera() {
    setError('');
    setCameraError('');
    setStatusNotice(null);

    if (!selectedCamera && cameras.length === 0) {
      setCameraError('No camera device found.');
      return;
    }

    try {
      await stopCamera();
      const qr = new Html5Qrcode('aadhaar-qr-reader', {
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });
      scannerRef.current = qr;
      setScanning(true);

      await qr.start(
        selectedCamera || { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(180, Math.min(280, Math.floor(minEdge * 0.72)));
            return { width: size, height: size };
          },
        },
        async (decodedText) => {
          await stopCamera();
          await handleDecodedPayload(decodedText, 'CAMERA');
        },
        () => {}
      );
    } catch (err) {
      setScanning(false);
      setCameraError(
        err?.message || 'Unable to start camera stream. Allow camera permissions or use Upload Image.'
      );
    }
  }

  async function handleDecodedPayload(rawPayload, scanSource, allowDuplicate = false) {
    setProcessing(true);
    setError('');
    setStatusNotice(null);
    setLastRawPayload(rawPayload);

    try {
      const res = await api.saveScan({ rawPayload, scanSource, allowDuplicate });
      setLastRecord(res.record);
      if (res.duplicate) {
        setStatusNotice({
          type: 'warning',
          text: `${res.message} Record #${res.record.id} loaded below.`,
          canForceSave: true,
          scanSource,
        });
      } else {
        setStatusNotice({
          type: 'success',
          text: `${res.message} Saved as Record #${res.record.id}.`,
        });
      }
    } catch (err) {
      setError(err.message || 'Failed to decode Aadhaar QR payload');
      setLastRecord(null);
    } finally {
      setProcessing(false);
    }
  }

  async function handleImageFile(file) {
    if (!file) return;
    setProcessing(true);
    setError('');
    setStatusNotice(null);

    try {
      // Pass 1: Native BarcodeDetector (great for dense Version 30+ Aadhaar QR screenshots)
      let decoded = await decodeWithNativeBarcodeDetector(file);

      // Pass 2: Html5Qrcode file scan
      if (!decoded) {
        if (!fileScannerRef.current) {
          fileScannerRef.current = new Html5Qrcode('aadhaar-file-qr-helper', {
            experimentalFeatures: { useBarCodeDetectorIfSupported: true },
            verbose: false,
          });
        }
        try {
          decoded = await fileScannerRef.current.scanFile(file, false);
        } catch {
          // Pass 3: Upscale + binarize image and retry
          const enhancedFile = await enhanceQrImageFile(file);
          decoded =
            (await decodeWithNativeBarcodeDetector(enhancedFile)) ||
            (await fileScannerRef.current.scanFile(enhancedFile, false));
        }
      }

      if (!decoded) {
        throw new Error('Could not detect a readable QR code in the uploaded image.');
      }

      await handleDecodedPayload(decoded, 'IMAGE_UPLOAD');
    } catch (err) {
      setProcessing(false);
      setError(
        err?.message ||
          'Could not read a QR code from this image. Try cropping closely around the QR code with good contrast.'
      );
    }
  }

  return (
    <div className="scanner-grid">
      {/* Left column: Scanner Controls */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <QrCode size={18} color="var(--primary)" /> Scan Aadhaar QR Code
          </h2>
          <span className="badge badge-neutral">App vCard, Secure V1–V4 &amp; XML</span>
        </div>

        <div className="card-body">
          <div className="mode-tabs">
            <button
              type="button"
              className={`mode-btn ${mode === 'camera' ? 'active' : ''}`}
              onClick={() => setMode('camera')}
            >
              <Camera size={16} /> Live Camera
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'upload' ? 'active' : ''}`}
              onClick={() => setMode('upload')}
            >
              <Upload size={16} /> Upload Screenshot
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'manual' ? 'active' : ''}`}
              onClick={() => setMode('manual')}
            >
              <FileCode2 size={16} /> Paste / Samples
            </button>
          </div>

          {error && (
            <div className="alert alert-error">
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>{error}</div>
            </div>
          )}

          {mode === 'camera' && (
            <div>
              {cameras.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <label className="field-label">Camera Device</label>
                  <select
                    className="select"
                    value={selectedCamera}
                    onChange={(e) => setSelectedCamera(e.target.value)}
                    disabled={scanning}
                  >
                    {cameras.map((cam) => (
                      <option key={cam.id} value={cam.id}>
                        {cam.label || `Camera ${cam.id.slice(0, 8)}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="camera-stage">
                <div id="aadhaar-qr-reader" style={{ display: scanning ? 'block' : 'none' }} />
                {!scanning && (
                  <div style={{ padding: 28, textAlign: 'center', color: '#cbd5e1' }}>
                    <Camera size={40} style={{ opacity: 0.7, marginBottom: 10 }} />
                    <div style={{ fontSize: 14, fontWeight: 500, color: '#f8fafc' }}>
                      Point camera at the QR code in the Aadhaar / mAadhaar app
                    </div>
                    <div style={{ fontSize: 12, marginTop: 6, color: '#94a3b8' }}>
                      Hold steady in bright lighting so high-density Secure QR dots focus clearly.
                    </div>
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="alert alert-warning" style={{ marginTop: 14, marginBottom: 0 }}>
                  <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>{cameraError}</div>
                </div>
              )}

              <div style={{ marginTop: 16, display: 'flex', gap: 10 }}>
                {!scanning ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={startCamera}
                    disabled={processing}
                    style={{ flex: 1 }}
                  >
                    <Play size={16} /> Start Camera Scanner
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={stopCamera}
                    style={{ flex: 1 }}
                  >
                    <StopCircle size={16} /> Stop Camera
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === 'upload' && (
            <div>
              <div
                className={`dropzone ${dragging ? 'dragging' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleImageFile(file);
                }}
              >
                <Upload size={34} color="var(--primary)" style={{ marginBottom: 10 }} />
                <div style={{ fontWeight: 600, fontSize: 15 }}>
                  {processing ? 'Decoding QR image...' : 'Drop Aadhaar QR screenshot here or click to browse'}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-light)', marginTop: 6 }}>
                  Supports PNG, JPG, WebP screenshots from mAadhaar / Aadhaar app or cropped e-Aadhaar
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImageFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              <div id="aadhaar-file-qr-helper" style={{ display: 'none' }} />
            </div>
          )}

          {mode === 'manual' && (
            <div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleDecodedPayload(manualText, 'MANUAL_PASTE');
                }}
              >
                <label className="field-label">Raw QR Payload (Aadhaar App vCard / Secure BigInt / XML / JSON)</label>
                <textarea
                  className="textarea mono"
                  rows={5}
                  placeholder="Paste the raw string decoded from an Aadhaar QR code..."
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                />
                <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={processing || !manualText.trim()}
                  >
                    <Sparkles size={16} /> {processing ? 'Decoding...' : 'Decode & Save to Database'}
                  </button>
                </div>
              </form>

              {samples.length > 0 && (
                <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--border)' }}>
                  <div className="field-label">Test With Synthetic Sample Aadhaar QRs</div>
                  <div className="sample-grid">
                    {samples.map((s) => (
                      <div key={s.id} className="sample-card">
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{s.label}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-light)' }}>{s.description}</div>
                        {s.qrImageDataUrl && (
                          <img src={s.qrImageDataUrl} alt={s.label} className="sample-qr-thumb" />
                        )}
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ flex: 1 }}
                            disabled={processing}
                            onClick={() => handleDecodedPayload(s.payload, 'SAMPLE')}
                          >
                            Scan &amp; Save
                          </button>
                          {s.qrImageDataUrl && (
                            <a
                              href={s.qrImageDataUrl}
                              download={`${s.id}.png`}
                              className="btn btn-secondary btn-sm"
                              title="Download QR PNG to test Upload Screenshot"
                            >
                              <Download size={14} />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right column: Decoded Result Preview */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <CheckCircle2 size={18} color="var(--success)" /> Decoded Aadhaar Details
          </h2>
          {lastRecord && <span className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>Record #{lastRecord.id}</span>}
        </div>

        <div className="card-body">
          {statusNotice && (
            <div className={`alert alert-${statusNotice.type}`}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ flex: 1 }}>
                <div>{statusNotice.text}</div>
                {statusNotice.canForceSave && lastRawPayload && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => handleDecodedPayload(lastRawPayload, statusNotice.scanSource, true)}
                  >
                    <RefreshCw size={13} /> Save New Scan Entry Anyway
                  </button>
                )}
              </div>
            </div>
          )}

          {lastRecord ? (
            <ResidentCard record={lastRecord} showContactVerifier />
          ) : (
            <div style={{ textAlign: 'center', padding: '56px 20px', color: 'var(--text-light)' }}>
              <QrCode size={46} style={{ opacity: 0.3, marginBottom: 12 }} />
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-muted)' }}>
                No QR scanned yet
              </div>
              <div style={{ fontSize: 13, marginTop: 6, maxWidth: 340, marginInline: 'auto' }}>
                Scan a live Aadhaar QR code, upload a screenshot from the Aadhaar app, or try a sample
                QR under <strong>Paste / Samples</strong>.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
