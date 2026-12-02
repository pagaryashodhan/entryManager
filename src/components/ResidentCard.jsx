import React, { useState } from 'react';
import {
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Clock,
  MapPin,
  Mail,
  Smartphone,
  UserCheck,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../api';

export function StatusBadge({ status }) {
  if (status === 'VERIFIED') {
    return (
      <span className="badge badge-success">
        <CheckCircle2 size={13} /> Verified
      </span>
    );
  }
  if (status === 'FLAGGED') {
    return (
      <span className="badge badge-danger">
        <AlertTriangle size={13} /> Flagged
      </span>
    );
  }
  return (
    <span className="badge badge-warning">
      <Clock size={13} /> Pending Review
    </span>
  );
}

export function FormatBadge({ format }) {
  const isSecure = format?.startsWith('SECURE_QR') || format === 'AADHAAR_VCARD';
  return (
    <span className={`badge ${isSecure ? 'badge-primary' : 'badge-neutral'}`}>
      {isSecure ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
      {format || 'UNKNOWN'}
    </span>
  );
}

function getInitials(name) {
  if (!name) return 'AA';
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export default function ResidentCard({ record, showContactVerifier = false }) {
  const [mobileInput, setMobileInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [verifyResult, setVerifyResult] = useState(null);
  const [verifying, setVerifying] = useState(false);

  if (!record) return null;

  const canVerifyContact =
    showContactVerifier && record.id && (record.has_mobile_hash || record.has_email_hash);

  async function handleVerifyContact(e) {
    e.preventDefault();
    if (!mobileInput.trim() && !emailInput.trim()) return;
    setVerifying(true);
    try {
      const res = await api.verifyContact(record.id, {
        mobile: mobileInput.trim() || undefined,
        email: emailInput.trim() || undefined,
      });
      setVerifyResult(res);
    } catch {
      setVerifyResult({ error: 'Verification check failed' });
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="id-card">
      <div className="id-card-banner" />
      <div className="id-card-top">
        {record.photo_data_url ? (
          <img
            src={record.photo_data_url}
            alt={record.name || 'Resident photo'}
            className="resident-photo"
          />
        ) : (
          <div className="resident-photo" title="No embedded photo in this QR format">
            {getInitials(record.name)}
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
            <FormatBadge format={record.qr_format} />
            <StatusBadge status={record.verification_status} />
          </div>
          <h3 style={{ margin: '0 0 2px', fontSize: 18, fontWeight: 700 }}>
            {record.name || 'Unnamed Resident'}
          </h3>
          <div className="mono" style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            {record.aadhaar_last4
              ? `Aadhaar: XXXX-XXXX-${record.aadhaar_last4}`
              : record.reference_id || 'Reference unavailable'}
          </div>
          {record.reference_id && (
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-light)', marginTop: 2 }}>
              Ref ID: {record.reference_id}
            </div>
          )}
        </div>
      </div>

      <div className="detail-grid">
        <div>
          <div className="detail-key">Date / Year of Birth</div>
          <div className="detail-val">{record.dob || record.yob || '—'}</div>
        </div>
        <div>
          <div className="detail-key">Gender</div>
          <div className="detail-val">
            {record.gender === 'M'
              ? 'Male (M)'
              : record.gender === 'F'
              ? 'Female (F)'
              : record.gender === 'T'
              ? 'Transgender (T)'
              : record.gender || '—'}
          </div>
        </div>
        <div>
          <div className="detail-key">Care Of (C/O)</div>
          <div className="detail-val">{record.care_of || '—'}</div>
        </div>
        <div>
          <div className="detail-key">PIN Code</div>
          <div className="detail-val mono">{record.pincode || '—'}</div>
        </div>

        {(record.phone || record.email) && (
          <>
            <div>
              <div className="detail-key" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Smartphone size={12} /> Phone / Mobile
              </div>
              <div className="detail-val mono">{record.phone || '—'}</div>
            </div>
            <div>
              <div className="detail-key" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Mail size={12} /> Email Address
              </div>
              <div className="detail-val">{record.email || '—'}</div>
            </div>
          </>
        )}

        <div className="detail-item-full">
          <div className="detail-key" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <MapPin size={12} /> Full Address
          </div>
          <div className="detail-val">{record.full_address || '—'}</div>
        </div>

        <div>
          <div className="detail-key">District / State</div>
          <div className="detail-val">
            {[record.district, record.state].filter(Boolean).join(', ') || '—'}
          </div>
        </div>
        <div>
          <div className="detail-key">Verification Metadata</div>
          <div className="detail-val" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
            {record.qr_format === 'MANUAL_ENTRY' ? (
              <span className="badge badge-neutral">Manual Entry (No QR)</span>
            ) : (
              <span className={`badge ${record.signature_present ? 'badge-success' : 'badge-neutral'}`}>
                {record.signature_present ? '2048-bit Sig Present' : 'No Signature'}
              </span>
            )}
            {record.has_mobile_hash && (
              <span className="badge badge-primary">
                <Smartphone size={11} /> Mobile Hash
              </span>
            )}
            {record.has_email_hash && (
              <span className="badge badge-primary">
                <Mail size={11} /> Email Hash
              </span>
            )}
          </div>
        </div>
      </div>

      {canVerifyContact && (
        <div
          style={{
            borderTop: '1px solid var(--border)',
            padding: '14px 20px',
            background: 'var(--surface-subtle)',
          }}
        >
          <div className="detail-key" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
            <UserCheck size={13} /> Verify Resident Mobile / Email Against QR SHA-256 Hash
          </div>
          <form onSubmit={handleVerifyContact} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {record.has_mobile_hash && (
              <input
                type="text"
                className="input"
                style={{ flex: '1 1 150px' }}
                placeholder="10-digit mobile"
                value={mobileInput}
                onChange={(e) => setMobileInput(e.target.value)}
              />
            )}
            {record.has_email_hash && (
              <input
                type="email"
                className="input"
                style={{ flex: '1 1 180px' }}
                placeholder="Registered email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
              />
            )}
            <button type="submit" className="btn btn-secondary btn-sm" disabled={verifying}>
              {verifying ? 'Checking...' : 'Check Hash'}
            </button>
          </form>
          {verifyResult && (
            <div style={{ marginTop: 8, fontSize: 12, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {verifyResult.mobileMatched !== undefined && (
                <span className={`badge ${verifyResult.mobileMatched ? 'badge-success' : 'badge-danger'}`}>
                  Mobile: {verifyResult.mobileMatched ? 'Matches QR Hash' : 'Does Not Match'}
                </span>
              )}
              {verifyResult.emailMatched !== undefined && (
                <span className={`badge ${verifyResult.emailMatched ? 'badge-success' : 'badge-danger'}`}>
                  Email: {verifyResult.emailMatched ? 'Matches QR Hash' : 'Does Not Match'}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
