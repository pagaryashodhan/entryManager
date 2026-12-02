import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  Upload,
  UserPlus,
  StopCircle,
  Play,
  QrCode,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
  Copy,
  Check,
  Eye,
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

function formatRecordSummary(record) {
  if (!record) return '';
  return [
    record.name ? `Name: ${record.name}` : null,
    record.aadhaar_last4
      ? `Aadhaar: XXXX-XXXX-${record.aadhaar_last4}`
      : record.reference_id
      ? `Ref ID: ${record.reference_id}`
      : null,
    record.phone ? `Phone: ${record.phone}` : null,
    record.email ? `Email: ${record.email}` : null,
    record.dob || record.yob ? `DOB: ${record.dob || record.yob}` : null,
    record.gender ? `Gender: ${record.gender}` : null,
    record.full_address ? `Address: ${record.full_address}` : null,
    `Format: ${record.qr_format}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export default function QrScannerView() {
  const [mode, setMode] = useState('camera'); // 'camera' | 'upload' | 'manual'
  const [cameras, setCameras] = useState([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');

  // Manual entry state (no QR available)
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [lastManualEntry, setLastManualEntry] = useState(null);

  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState(null);
  const [lastRecord, setLastRecord] = useState(null);
  const [lastRawPayload, setLastRawPayload] = useState('');
  const [showResultPopup, setShowResultPopup] = useState(false);
  const [copied, setCopied] = useState(false);

  const scannerRef = useRef(null);
  const fileScannerRef = useRef(null);
  const fileInputRef = useRef(null);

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
          if (backCam) {
            setSelectedCamera(backCam.id);
          }
        }
      })
      .catch(() => {
        // Pre-permission enumeration may fail on mobile; startCamera uses facingMode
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
        err?.message ||
          'Unable to start camera stream. Allow camera permissions, upload a screenshot, or use Manual Entry.'
      );
    }
  }

  async function handleDecodedPayload(rawPayload, scanSource, allowDuplicate = false) {
    setProcessing(true);
    setError('');
    setStatusNotice(null);
    setLastRawPayload(rawPayload);
    setLastManualEntry(null);
    setCopied(false);

    try {
      const res = await api.saveScan({ rawPayload, scanSource, allowDuplicate });
      setLastRecord(res.record);
      if (res.duplicate) {
        setStatusNotice({
          type: 'warning',
          text: `${res.message} Record #${res.record.id} loaded below.`,
          canForceSave: true,
          kind: 'qr',
          scanSource,
        });
      } else {
        setStatusNotice({
          type: 'success',
          text: `${res.message} Saved as Record #${res.record.id}.`,
        });
      }
      setShowResultPopup(true);
    } catch (err) {
      setError(err.message || 'Failed to decode Aadhaar QR payload');
      setShowResultPopup(false);
    } finally {
      setProcessing(false);
    }
  }

  async function handleManualSubmit(e, overridePayload = null, allowDuplicate = false) {
    if (e) e.preventDefault();
    const payload = overridePayload || {
      name: manualName.trim(),
      phone: manualPhone.trim(),
      email: manualEmail.trim(),
    };

    if (!payload.name || payload.name.length < 2) {
      setError('Full Name is mandatory.');
      return;
    }
    const phoneDigits = payload.phone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      setError('Please enter a valid mandatory Phone Number (10–15 digits).');
      return;
    }
    if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      setError('Please enter a valid Email Address or leave it blank.');
      return;
    }

    setProcessing(true);
    setError('');
    setStatusNotice(null);
    setLastRawPayload('');
    setLastManualEntry(payload);
    setCopied(false);

    try {
      const res = await api.saveManualEntry({ ...payload, allowDuplicate });
      setLastRecord(res.record);
      if (res.duplicate) {
        setStatusNotice({
          type: 'warning',
          text: `${res.message} Record #${res.record.id} loaded below.`,
          canForceSave: true,
          kind: 'manual',
        });
      } else {
        setStatusNotice({
          type: 'success',
          text: `${res.message} Saved as Record #${res.record.id}.`,
        });
        setManualName('');
        setManualPhone('');
        setManualEmail('');
      }
      setShowResultPopup(true);
    } catch (err) {
      setError(err.message || 'Failed to save visitor details');
      setShowResultPopup(false);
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
      let decoded = await decodeWithNativeBarcodeDetector(file);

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
          'Could not read a QR code from this image. Try cropping closely around the QR code or use Manual Entry.'
      );
    }
  }

  function handleScanAnother() {
    setShowResultPopup(false);
    setError('');
    if (mode === 'camera') {
      requestAnimationFrame(() => {
        startCamera();
      });
    }
  }

  async function handleCopyDetails() {
    if (!lastRecord || !navigator?.clipboard) return;
    try {
      await navigator.clipboard.writeText(formatRecordSummary(lastRecord));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }

  const isPopupVisible = showResultPopup && Boolean(lastRecord);

  return (
    <div className="scanner-shell">
      {/* Scanner / Manual Entry Card (hidden when result popup is open) */}
      <div className="card" style={{ display: isPopupVisible ? 'none' : 'block' }}>
        <div className="card-header">
          <h2 className="card-title">
            <QrCode size={18} color="var(--primary)" /> Check-In &amp; QR Scan
          </h2>
          <span className="badge badge-neutral">QR Scan · Manual Entry</span>
        </div>

        <div className="card-body">
          <div className="mode-tabs">
            <button
              type="button"
              className={`mode-btn ${mode === 'camera' ? 'active' : ''}`}
              onClick={() => {
                setError('');
                setMode('camera');
              }}
            >
              <Camera size={16} /> Live Camera
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'upload' ? 'active' : ''}`}
              onClick={() => {
                setError('');
                setMode('upload');
              }}
            >
              <Upload size={16} /> Upload QR
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'manual' ? 'active' : ''}`}
              onClick={() => {
                setError('');
                setMode('manual');
              }}
            >
              <UserPlus size={16} /> Manual Entry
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
              {cameras.length > 1 && (
                <div style={{ marginBottom: 14 }}>
                  <label className="field-label">Camera Device</label>
                  <select
                    className="select"
                    value={selectedCamera}
                    onChange={(e) => setSelectedCamera(e.target.value)}
                    disabled={scanning}
                  >
                    <option value="">Auto (Rear Camera)</option>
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
                    <div style={{ fontSize: 15, fontWeight: 600, color: '#f8fafc' }}>
                      Ready to scan Aadhaar QR
                    </div>
                    <div style={{ fontSize: 13, marginTop: 6, color: '#94a3b8' }}>
                      Don&apos;t have a QR code? Switch to <strong>Manual Entry</strong> above.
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
                    style={{ flex: 1, minHeight: 46 }}
                  >
                    <Play size={16} /> Start Camera Scanner
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={stopCamera}
                    style={{ flex: 1, minHeight: 46 }}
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
                  {processing ? 'Decoding QR image...' : 'Tap to upload Aadhaar QR screenshot'}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-light)', marginTop: 6 }}>
                  Supports PNG, JPG, WebP screenshots from the Aadhaar / mAadhaar app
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
            <form
              onSubmit={(e) => handleManualSubmit(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Don&apos;t have an Aadhaar QR right now? Enter your details below.
              </div>

              <div>
                <label className="field-label" htmlFor="manual-name">
                  Full Name <span style={{ color: 'var(--danger)' }}>*</span>
                </label>
                <input
                  id="manual-name"
                  type="text"
                  className="input"
                  autoComplete="name"
                  placeholder="Enter full name"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="field-label" htmlFor="manual-phone">
                  Phone Number <span style={{ color: 'var(--danger)' }}>*</span>
                </label>
                <input
                  id="manual-phone"
                  type="tel"
                  inputMode="tel"
                  className="input"
                  autoComplete="tel"
                  placeholder="e.g. 9876543210"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="field-label" htmlFor="manual-email">
                  Email Address <span style={{ fontWeight: 400, textTransform: 'none' }}>(Optional)</span>
                </label>
                <input
                  id="manual-email"
                  type="email"
                  inputMode="email"
                  className="input"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={manualEmail}
                  onChange={(e) => setManualEmail(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%', minHeight: 46, marginTop: 4 }}
                disabled={processing}
              >
                <UserPlus size={16} /> {processing ? 'Saving...' : 'Save Details'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Quick reopen bar when popup was closed */}
      {!isPopupVisible && lastRecord && (
        <div className="last-scan-banner">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--text-light)', fontWeight: 600 }}>
              LAST SAVED RECORD #{lastRecord.id}
            </div>
            <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {lastRecord.name || lastRecord.phone || 'Saved Entry'}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowResultPopup(true)}
          >
            <Eye size={15} /> View Details
          </button>
        </div>
      )}

      {/* Result Popup Card (shown immediately after scan/entry while scanner hides) */}
      {isPopupVisible && (
        <div className="scan-popup-wrap" role="dialog" aria-modal="true" aria-label="Saved Resident Details">
          <div className="scan-popup-card">
            <div className="card-header">
              <h2 className="card-title">
                <CheckCircle2 size={18} color="var(--success)" />{' '}
                {lastRecord.qr_format === 'MANUAL_ENTRY'
                  ? 'Saved Entry Details'
                  : 'Scanned Aadhaar Details'}
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>
                  Record #{lastRecord.id}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-label="Close result popup"
                  onClick={() => setShowResultPopup(false)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="card-body">
              {statusNotice && (
                <div className={`alert alert-${statusNotice.type}`}>
                  <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div style={{ flex: 1 }}>
                    <div>{statusNotice.text}</div>
                    {statusNotice.canForceSave && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: 8 }}
                        onClick={() => {
                          if (statusNotice.kind === 'manual' && lastManualEntry) {
                            handleManualSubmit(null, lastManualEntry, true);
                          } else if (lastRawPayload) {
                            handleDecodedPayload(lastRawPayload, statusNotice.scanSource, true);
                          }
                        }}
                      >
                        <RefreshCw size={13} /> Save New Entry Anyway
                      </button>
                    )}
                  </div>
                </div>
              )}

              <ResidentCard record={lastRecord} showContactVerifier />
            </div>

            <div className="scan-popup-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowResultPopup(false)}
              >
                Close
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleCopyDetails}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? 'Copied!' : 'Copy Details'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={handleScanAnother}
              >
                <QrCode size={16} />{' '}
                {mode === 'manual' ? 'Add Another Entry' : 'Scan Another QR'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
