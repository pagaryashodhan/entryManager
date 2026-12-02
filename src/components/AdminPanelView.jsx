import React, { useEffect, useState, useCallback } from 'react';
import {
  Lock,
  LogOut,
  Search,
  Download,
  RefreshCw,
  Eye,
  Trash2,
  X,
  Save,
  ShieldCheck,
  Database,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../api';
import ResidentCard, { FormatBadge, StatusBadge } from './ResidentCard';

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function AdminPanelView() {
  const [admin, setAdmin] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Login form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  // Data state
  const [analytics, setAnalytics] = useState(null);
  const [recordsData, setRecordsData] = useState({
    records: [],
    total: 0,
    page: 1,
    pageSize: 15,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [formatFilter, setFormatFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  // Selected drawer record
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [editStatus, setEditStatus] = useState('PENDING');
  const [editNotes, setEditNotes] = useState('');
  const [savingRecord, setSavingRecord] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showRawPayload, setShowRawPayload] = useState(false);
  const [drawerNotice, setDrawerNotice] = useState('');

  useEffect(() => {
    api
      .me()
      .then((res) => setAdmin(res.admin))
      .catch(() => setAdmin(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  const loadDashboardData = useCallback(async () => {
    if (!admin) return;
    setLoading(true);
    try {
      const [stats, list] = await Promise.all([
        api.getAnalytics(),
        api.listRecords({
          search,
          status: statusFilter,
          format: formatFilter,
          page,
          pageSize: 15,
        }),
      ]);
      setAnalytics(stats);
      setRecordsData(list);
    } catch (err) {
      if (err.status === 401) {
        setAdmin(null);
      }
    } finally {
      setLoading(false);
    }
  }, [admin, search, statusFilter, formatFilter, page]);

  useEffect(() => {
    if (admin) {
      const timer = setTimeout(loadDashboardData, 180);
      return () => clearTimeout(timer);
    }
  }, [admin, loadDashboardData]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    try {
      const res = await api.login(username, password);
      setAdmin(res.admin);
      setPassword('');
    } catch (err) {
      setLoginError(err.message || 'Sign in failed');
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await api.logout().catch(() => {});
    setAdmin(null);
    setSelectedRecord(null);
  }

  async function openRecordDetail(id) {
    setDrawerLoading(true);
    setDrawerNotice('');
    setConfirmDelete(false);
    setShowRawPayload(false);
    try {
      const res = await api.getRecord(id);
      setSelectedRecord(res.record);
      setEditStatus(res.record.verification_status || 'PENDING');
      setEditNotes(res.record.notes || '');
    } catch {
      setSelectedRecord(null);
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handleSaveRecord(e) {
    e.preventDefault();
    if (!selectedRecord) return;
    setSavingRecord(true);
    setDrawerNotice('');
    try {
      const res = await api.updateRecord(selectedRecord.id, {
        verification_status: editStatus,
        notes: editNotes,
      });
      setSelectedRecord(res.record);
      setDrawerNotice('Changes saved to database.');
      loadDashboardData();
    } catch (err) {
      setDrawerNotice(err.message || 'Failed to update record');
    } finally {
      setSavingRecord(false);
    }
  }

  async function handleDeleteRecord() {
    if (!selectedRecord) return;
    try {
      await api.deleteRecord(selectedRecord.id);
      setSelectedRecord(null);
      loadDashboardData();
    } catch (err) {
      setDrawerNotice(err.message || 'Failed to delete record');
    }
  }

  if (checkingAuth) {
    return (
      <div className="card" style={{ maxWidth: 420, margin: '48px auto', padding: 32, textAlign: 'center' }}>
        Checking admin session...
      </div>
    );
  }

  if (!admin) {
    return (
      <div className="card" style={{ maxWidth: 440, margin: '40px auto' }}>
        <div className="card-header">
          <h2 className="card-title">
            <Lock size={18} color="var(--primary)" /> Admin Panel Sign In
          </h2>
        </div>
        <div className="card-body">
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-muted)' }}>
            Sign in to view scanned Aadhaar records, verify resident details, add review notes, and
            export reports.
          </p>

          {loginError && (
            <div className="alert alert-error">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>{loginError}</div>
            </div>
          )}

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label className="field-label">Username</label>
              <input
                type="text"
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                required
              />
            </div>
            <div>
              <label className="field-label">Password</label>
              <input
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={loggingIn}>
              {loggingIn ? 'Signing in...' : 'Sign In to Admin Panel'}
            </button>
          </form>

          <div
            style={{
              marginTop: 18,
              padding: '12px 14px',
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              fontSize: 12,
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              Default local login: <code className="mono">admin</code> / <code className="mono">admin123</code>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setUsername('admin');
                setPassword('admin123');
              }}
            >
              Fill
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Top Admin Header */}
      <div className="admin-header-bar">
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
            Aadhaar Scan Records &amp; Verification Console
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-light)', marginTop: 2 }}>
            Signed in as <strong>{admin.fullName}</strong> ({admin.username})
          </div>
        </div>
        <div className="admin-header-actions">
          <a
            href={api.getExportUrl({
              format: 'csv',
              search,
              status: statusFilter,
              qrFormat: formatFilter,
            })}
            className="btn btn-secondary btn-sm"
          >
            <Download size={15} /> Export CSV
          </a>
          <a
            href={api.getExportUrl({
              format: 'json',
              search,
              status: statusFilter,
              qrFormat: formatFilter,
            })}
            className="btn btn-secondary btn-sm"
          >
            <Download size={15} /> Export JSON
          </a>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </div>

      {/* Stats Strip */}
      {analytics && (
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-label">Total Scans Stored</div>
            <div className="stat-value">{analytics.totalScans}</div>
            <div className="stat-sub">{analytics.todayScans} scanned today</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Verified Residents</div>
            <div className="stat-value" style={{ color: 'var(--success)' }}>
              {analytics.verifiedCount}
            </div>
            <div className="stat-sub">{analytics.pendingCount} pending review</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Flagged Records</div>
            <div className="stat-value" style={{ color: 'var(--danger)' }}>
              {analytics.flaggedCount}
            </div>
            <div className="stat-sub">Requires manual inspection</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">QR Format Breakdown</div>
            <div className="stat-value" style={{ fontSize: 22, marginTop: 10 }}>
              {analytics.secureQrCount} Secure · {analytics.legacyXmlCount} XML
            </div>
            <div className="stat-sub">
              {analytics.byState?.length > 0
                ? `Top: ${analytics.byState.slice(0, 2).map((s) => `${s.state} (${s.count})`).join(', ')}`
                : 'No geographic data yet'}
            </div>
          </div>
        </div>
      )}

      {/* Records Card */}
      <div className="card">
        <div
          className="card-header"
          style={{ flexWrap: 'wrap', gap: 12, background: 'var(--surface-subtle)' }}
        >
          <div style={{ display: 'flex', flex: '1 1 280px', position: 'relative' }}>
            <Search
              size={16}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-light)',
              }}
            />
            <input
              type="text"
              className="input"
              style={{ paddingLeft: 36 }}
              placeholder="Search name, phone, email, last 4 digits, reference ID, pincode, district..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="admin-toolbar-filters">
            <select
              className="select"
              style={{ width: 'auto' }}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING">Pending Review</option>
              <option value="VERIFIED">Verified</option>
              <option value="FLAGGED">Flagged</option>
            </select>

            <select
              className="select"
              style={{ width: 'auto' }}
              value={formatFilter}
              onChange={(e) => {
                setFormatFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All Formats</option>
              <option value="AADHAAR_VCARD">Aadhaar App vCard</option>
              <option value="SECURE_QR">Secure QR (V1–V4)</option>
              <option value="LEGACY_XML">Legacy XML</option>
              <option value="JSON_VC">JSON VC</option>
              <option value="JWT_VC">JWT VC</option>
            </select>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadDashboardData}
              disabled={loading}
              title="Refresh records"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Resident</th>
                <th>Contact / DOB</th>
                <th>Location</th>
                <th>QR Format</th>
                <th>Source</th>
                <th>Status</th>
                <th>Scanned At</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {recordsData.records.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 48, color: 'var(--text-light)' }}>
                    <Database size={32} style={{ opacity: 0.35, marginBottom: 8 }} />
                    <div>{loading ? 'Loading records...' : 'No matching Aadhaar scan records found.'}</div>
                  </td>
                </tr>
              ) : (
                recordsData.records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>
                      #{rec.id}
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {rec.photo_data_url ? (
                          <img
                            src={rec.photo_data_url}
                            alt={rec.name || ''}
                            style={{
                              width: 36,
                              height: 42,
                              borderRadius: 6,
                              objectFit: 'cover',
                              border: '1px solid var(--border)',
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: 36,
                              height: 42,
                              borderRadius: 6,
                              background: '#e2e8f0',
                              display: 'grid',
                              placeItems: 'center',
                              fontWeight: 700,
                              fontSize: 12,
                              color: 'var(--text-muted)',
                            }}
                          >
                            {(rec.name || 'AA').slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div style={{ fontWeight: 600 }}>{rec.name || 'Unknown'}</div>
                          <div className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>
                            {rec.aadhaar_last4
                              ? `XXXX-XXXX-${rec.aadhaar_last4}`
                              : rec.reference_id || '—'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {rec.phone ? (
                        <div className="mono" style={{ fontSize: 13 }}>{rec.phone}</div>
                      ) : (
                        <div>{rec.dob || rec.yob || '—'}</div>
                      )}
                      <div style={{ fontSize: 12, color: 'var(--text-light)' }}>
                        {rec.email
                          ? rec.email
                          : rec.gender === 'M'
                          ? 'Male'
                          : rec.gender === 'F'
                          ? 'Female'
                          : rec.gender || '—'}
                      </div>
                    </td>
                    <td>
                      <div>{[rec.district, rec.state].filter(Boolean).join(', ') || '—'}</div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>
                        {rec.pincode || ''}
                      </div>
                    </td>
                    <td>
                      <FormatBadge format={rec.qr_format} />
                    </td>
                    <td>
                      <span className="badge badge-neutral" style={{ fontSize: 11 }}>
                        {rec.scan_source}
                      </span>
                    </td>
                    <td>
                      <StatusBadge status={rec.verification_status} />
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {formatDateTime(rec.scanned_at)}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openRecordDetail(rec.id)}
                      >
                        <Eye size={14} /> Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card List (<= 768px) */}
        <div className="mobile-records-list">
          {recordsData.records.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 36, color: 'var(--text-light)' }}>
              <Database size={30} style={{ opacity: 0.35, marginBottom: 8 }} />
              <div>{loading ? 'Loading records...' : 'No matching Aadhaar scan records found.'}</div>
            </div>
          ) : (
            recordsData.records.map((rec) => (
              <div key={rec.id} className="mobile-record-card">
                <div className="mobile-record-top">
                  {rec.photo_data_url ? (
                    <img
                      src={rec.photo_data_url}
                      alt={rec.name || ''}
                      style={{
                        width: 44,
                        height: 52,
                        borderRadius: 6,
                        objectFit: 'cover',
                        border: '1px solid var(--border)',
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 44,
                        height: 52,
                        borderRadius: 6,
                        background: '#e2e8f0',
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 700,
                        fontSize: 14,
                        color: 'var(--text-muted)',
                        flexShrink: 0,
                      }}
                    >
                      {(rec.name || 'AA').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                      <div style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {rec.name || 'Unknown'}
                      </div>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--text-light)' }}>
                        #{rec.id}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 2 }}>
                      {rec.aadhaar_last4
                        ? `XXXX-XXXX-${rec.aadhaar_last4}`
                        : rec.reference_id || rec.phone || '—'}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      <FormatBadge format={rec.qr_format} />
                      <StatusBadge status={rec.verification_status} />
                    </div>
                  </div>
                </div>

                <div className="mobile-record-meta">
                  <div>
                    <div className="detail-key">{rec.phone ? 'Phone' : 'DOB / Gender'}</div>
                    <div style={{ wordBreak: 'break-word' }}>
                      {rec.phone || [rec.dob || rec.yob, rec.gender].filter(Boolean).join(' · ') || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="detail-key">{rec.email ? 'Email' : 'Location'}</div>
                    <div style={{ wordBreak: 'break-word' }}>
                      {rec.email || [rec.district, rec.state].filter(Boolean).join(', ') || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="detail-key">Source</div>
                    <div>{rec.scan_source}</div>
                  </div>
                  <div>
                    <div className="detail-key">Scanned</div>
                    <div>{formatDateTime(rec.scanned_at)}</div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => openRecordDetail(rec.id)}
                >
                  <Eye size={15} /> Inspect &amp; Verify Record
                </button>
              </div>
            ))
          )}
        </div>

        {/* Pagination */}
        <div className="pagination-bar">
          <div>
            Showing page <strong>{recordsData.page}</strong> of{' '}
            <strong>{recordsData.totalPages}</strong> ({recordsData.total} total records)
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
            >
              <ChevronLeft size={15} /> Prev
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={page >= recordsData.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Slide-over Detail Drawer */}
      {(selectedRecord || drawerLoading) && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedRecord(null);
          }}
        >
          <div className="drawer">
            <div className="drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <ShieldCheck size={20} color="var(--primary)" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>
                    {selectedRecord ? `Record #${selectedRecord.id}` : 'Loading record...'}
                  </div>
                  {selectedRecord && (
                    <div style={{ fontSize: 12, color: 'var(--text-light)' }}>
                      Scanned {formatDateTime(selectedRecord.scanned_at)} via {selectedRecord.scan_source}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedRecord(null)}
              >
                <X size={16} />
              </button>
            </div>

            {drawerLoading || !selectedRecord ? (
              <div className="drawer-body">Loading details...</div>
            ) : (
              <div className="drawer-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <ResidentCard record={{ ...selectedRecord, has_email_hash: Boolean(selectedRecord.email_hash), has_mobile_hash: Boolean(selectedRecord.mobile_hash) }} showContactVerifier />

                {/* Structured Address Fields */}
                <div className="card">
                  <div className="card-header" style={{ padding: '12px 16px' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>Structured Address Breakdown</span>
                  </div>
                  <div className="detail-grid" style={{ padding: 16 }}>
                    <div>
                      <div className="detail-key">House</div>
                      <div className="detail-val">{selectedRecord.house || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">Street</div>
                      <div className="detail-val">{selectedRecord.street || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">Landmark</div>
                      <div className="detail-val">{selectedRecord.landmark || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">Locality</div>
                      <div className="detail-val">{selectedRecord.locality || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">VTC</div>
                      <div className="detail-val">{selectedRecord.vtc || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">Post Office</div>
                      <div className="detail-val">{selectedRecord.post_office || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">Sub-District</div>
                      <div className="detail-val">{selectedRecord.sub_district || '—'}</div>
                    </div>
                    <div>
                      <div className="detail-key">District</div>
                      <div className="detail-val">{selectedRecord.district || '—'}</div>
                    </div>
                  </div>
                </div>

                {/* Admin Verification Form */}
                <form className="card" onSubmit={handleSaveRecord}>
                  <div className="card-header" style={{ padding: '12px 16px' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>Admin Verification &amp; Notes</span>
                  </div>
                  <div className="card-body" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {drawerNotice && (
                      <div className="alert alert-success" style={{ marginBottom: 4 }}>
                        <CheckCircle2 size={16} />
                        <div>{drawerNotice}</div>
                      </div>
                    )}
                    <div>
                      <label className="field-label">Verification Status</label>
                      <select
                        className="select"
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value)}
                      >
                        <option value="PENDING">PENDING</option>
                        <option value="VERIFIED">VERIFIED</option>
                        <option value="FLAGGED">FLAGGED</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">Reviewer Notes</label>
                      <textarea
                        className="textarea"
                        rows={3}
                        placeholder="Add verification remarks, purpose of visit, or audit notes..."
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      {!confirmDelete ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ color: 'var(--danger)' }}
                          onClick={() => setConfirmDelete(true)}
                        >
                          <Trash2 size={14} /> Delete Record
                        </button>
                      ) : (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={handleDeleteRecord}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setConfirmDelete(false)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      <button type="submit" className="btn btn-primary btn-sm" disabled={savingRecord}>
                        <Save size={14} /> {savingRecord ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                </form>

                {/* Audit / Raw Payload */}
                <div className="card">
                  <div className="card-header" style={{ padding: '12px 16px' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>Audit Trail</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowRawPayload((v) => !v)}
                    >
                      {showRawPayload ? 'Hide Raw Payload' : 'Show Raw Payload'}
                    </button>
                  </div>
                  <div className="card-body" style={{ padding: 16, fontSize: 12 }}>
                    <div className="detail-key">Payload SHA-256</div>
                    <div className="mono" style={{ wordBreak: 'break-all', marginBottom: 8 }}>
                      {selectedRecord.raw_payload_hash}
                    </div>
                    {selectedRecord.signature_hex_preview && (
                      <>
                        <div className="detail-key">2048-bit RSA Signature (first 16 bytes)</div>
                        <div className="mono" style={{ marginBottom: 8 }}>
                          {selectedRecord.signature_hex_preview}...
                        </div>
                      </>
                    )}
                    {showRawPayload && (
                      <>
                        <div className="detail-key">Raw QR String</div>
                        <pre
                          className="mono"
                          style={{
                            background: '#0f172a',
                            color: '#e2e8f0',
                            padding: 12,
                            borderRadius: 8,
                            overflowX: 'auto',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-all',
                            maxHeight: 200,
                            margin: '6px 0 0',
                          }}
                        >
                          {selectedRecord.raw_payload}
                        </pre>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
