const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const {
  ensureDbReady,
  getDbStatus,
  authenticateAdmin,
  deleteRecord,
  deleteSession,
  findRecordByPayloadHash,
  getAnalytics,
  getRecordById,
  getSessionAdmin,
  insertAadhaarRecord,
  listRecords,
  updateRecord,
} = require('./db.js');
const {
  generateSampleLegacyXmlString,
  generateSampleSecureQrString,
  generateSampleVCardString,
  parseAadhaarQr,
} = require('./aadhaarParser.js');

const app = express();
const COOKIE_NAME = 'aadhaar_admin_token';

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/api') || req.path.startsWith('/admin')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

// Health check responds immediately with DB status
app.get('/api/health', async (_req, res) => {
  try {
    await ensureDbReady();
  } catch {
    // Still report health status
  }
  const dbStatus = getDbStatus();
  res.json({
    ok: true,
    dbEngine: dbStatus.engine,
    timestamp: new Date().toISOString(),
  });
});

// Ensure database is ready before handling API routes
app.use('/api', async (_req, res, next) => {
  try {
    await ensureDbReady();
    next();
  } catch (err) {
    console.error('Database initialization error:', err);
    res.status(500).json({ error: 'Database initialization failed' });
  }
});

function extractToken(req) {
  const cookieToken = req.cookies?.[COOKIE_NAME];
  if (cookieToken) return cookieToken;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

async function requireAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    const admin = await getSessionAdmin(token);
    if (!admin) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.admin = admin;
    req.authToken = token;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Authentication check failed' });
  }
}

function sanitizePublicRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    qr_format: row.qr_format,
    version: row.version,
    reference_id: row.reference_id,
    aadhaar_last4: row.aadhaar_last4,
    name: row.name,
    dob: row.dob,
    yob: row.yob,
    gender: row.gender,
    care_of: row.care_of,
    house: row.house,
    street: row.street,
    landmark: row.landmark,
    locality: row.locality,
    vtc: row.vtc,
    post_office: row.post_office,
    sub_district: row.sub_district,
    district: row.district,
    state: row.state,
    pincode: row.pincode,
    full_address: row.full_address,
    email_mobile_indicator: row.email_mobile_indicator,
    email: row.email,
    phone: row.phone,
    has_email_hash: Boolean(row.email_hash),
    has_mobile_hash: Boolean(row.mobile_hash),
    photo_data_url: row.photo_data_url,
    signature_present: Boolean(row.signature_present),
    signature_hex_preview: row.signature_hex_preview,
    scan_source: row.scan_source,
    verification_status: row.verification_status,
    notes: row.notes,
    scanned_at: row.scanned_at,
    updated_at: row.updated_at,
  };
}

function computeUidaiHash(value, lastDigit) {
  let rounds = Number.parseInt(lastDigit, 10);
  if (Number.isNaN(rounds) || rounds <= 1) rounds = 1;
  let current = Buffer.from(value, 'utf8');
  for (let i = 0; i < rounds; i++) {
    current = crypto.createHash('sha256').update(current).digest();
  }
  return current.toString('hex');
}

// Auth routes
app.post('/api/auth/login', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const rateCheck = checkLoginRateLimit(clientIp);
    if (!rateCheck.allowed) {
      return res
        .status(429)
        .json({ error: `Too many login attempts. Try again in ${rateCheck.retryAfterSec}s.` });
    }

    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }
    const session = await authenticateAdmin(String(username).trim(), String(password));
    if (!session) {
      recordFailedLogin(clientIp);
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    loginAttempts.delete(clientIp);
    res.cookie(COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean(req.secure),
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    res.json({ admin: session.admin, expiresAt: session.expiresAt });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed due to server error' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = extractToken(req);
    if (token) await deleteSession(token);
  } catch {
    // Ignore session cleanup errors
  }
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const token = extractToken(req);
    const admin = await getSessionAdmin(token);
    if (!admin) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    res.json({ admin });
  } catch (err) {
    console.error('Session check error:', err);
    res.status(500).json({ error: 'Failed to verify session' });
  }
});

// Public Scanner routes
app.post('/api/scans/decode', async (req, res) => {
  try {
    const { rawPayload } = req.body || {};
    const parsed = await parseAadhaarQr(rawPayload);
    res.json({ parsed: sanitizePublicRecord(parsed) });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to decode Aadhaar QR payload' });
  }
});

app.post('/api/scans', async (req, res) => {
  try {
    const { rawPayload, scanSource = 'CAMERA', allowDuplicate = false } = req.body || {};
    const parsed = await parseAadhaarQr(rawPayload);

    if (!allowDuplicate) {
      const existing = await findRecordByPayloadHash(parsed.raw_payload_hash);
      if (existing) {
        return res.status(200).json({
          duplicate: true,
          message: 'This QR payload was already scanned and stored in the database.',
          record: sanitizePublicRecord(existing),
        });
      }
    }

    const saved = await insertAadhaarRecord({
      ...parsed,
      scan_source: ['CAMERA', 'IMAGE_UPLOAD', 'MANUAL_PASTE', 'SAMPLE'].includes(scanSource)
        ? scanSource
        : 'CAMERA',
      verification_status: 'PENDING',
    });

    res.status(201).json({
      duplicate: false,
      message: 'Aadhaar QR decoded and saved successfully.',
      record: sanitizePublicRecord(saved),
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to parse and save Aadhaar QR payload' });
  }
});

app.post('/api/scans/manual', async (req, res) => {
  try {
    const { name, phone, email = '', allowDuplicate = false } = req.body || {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim() : '';

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Full name is mandatory (at least 2 characters).' });
    }

    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      return res.status(400).json({ error: 'A valid phone number (at least 10 digits) is mandatory.' });
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address or leave it blank.' });
    }

    const rawPayload = JSON.stringify({
      type: 'MANUAL_ENTRY',
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail || null,
    });
    const rawPayloadHash = crypto.createHash('sha256').update(rawPayload).digest('hex');

    if (!allowDuplicate) {
      const existing = await findRecordByPayloadHash(rawPayloadHash);
      if (existing) {
        return res.status(200).json({
          duplicate: true,
          message: 'An entry with these exact details already exists in the database.',
          record: sanitizePublicRecord(existing),
        });
      }
    }

    const saved = await insertAadhaarRecord({
      qr_format: 'MANUAL_ENTRY',
      version: 'MANUAL',
      reference_id: null,
      aadhaar_last4: null,
      name: cleanName,
      dob: null,
      yob: null,
      gender: null,
      care_of: null,
      house: null,
      street: null,
      landmark: null,
      locality: null,
      vtc: null,
      post_office: null,
      sub_district: null,
      district: null,
      state: null,
      pincode: null,
      full_address: null,
      email_mobile_indicator: (cleanEmail ? 1 : 0) + 2,
      email: cleanEmail || null,
      phone: cleanPhone,
      email_hash: null,
      mobile_hash: null,
      photo_data_url: null,
      signature_present: false,
      signature_hex_preview: null,
      raw_payload: rawPayload,
      raw_payload_hash: rawPayloadHash,
      scan_source: 'MANUAL_ENTRY',
      verification_status: 'PENDING',
      notes: null,
    });

    res.status(201).json({
      duplicate: false,
      message: 'Visitor details saved successfully.',
      record: sanitizePublicRecord(saved),
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to save manual entry' });
  }
});

app.post('/api/scans/:id/verify-contact', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const record = await getRecordById(id);
    if (!record) {
      return res.status(404).json({ error: 'Record not found' });
    }
  const { mobile, email } = req.body || {};
  const lastDigit = record.aadhaar_last4 ? record.aadhaar_last4.slice(-1) : '1';
  const result = {};

  if (mobile && record.mobile_hash) {
    const cleanMobile = String(mobile).trim();
    const directSha = crypto.createHash('sha256').update(cleanMobile).digest('hex');
    const uidaiSha = computeUidaiHash(cleanMobile, lastDigit);
    result.mobileMatched =
      directSha === record.mobile_hash || uidaiSha === record.mobile_hash;
  }

  if (email && record.email_hash) {
    const cleanEmail = String(email).trim().toLowerCase();
    const origEmail = String(email).trim();
    const directSha = crypto.createHash('sha256').update(origEmail).digest('hex');
    const directLower = crypto.createHash('sha256').update(cleanEmail).digest('hex');
    const uidaiSha = computeUidaiHash(origEmail, lastDigit);
    const uidaiLower = computeUidaiHash(cleanEmail, lastDigit);
    result.emailMatched =
      directSha === record.email_hash ||
      directLower === record.email_hash ||
      uidaiSha === record.email_hash ||
      uidaiLower === record.email_hash;
  }

  res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Failed to verify contact hash' });
  }
});

app.get('/api/samples', async (_req, res) => {
  try {
    const securePayload = generateSampleSecureQrString();
    const legacyPayload = generateSampleLegacyXmlString();
    const vcardPayload = generateSampleVCardString();

    const [secureQrImage, legacyQrImage, vcardQrImage] = await Promise.all([
      QRCode.toDataURL(securePayload, { width: 420, margin: 2, errorCorrectionLevel: 'L' }),
      QRCode.toDataURL(legacyPayload, { width: 420, margin: 2, errorCorrectionLevel: 'M' }),
      QRCode.toDataURL(vcardPayload, { width: 420, margin: 2, errorCorrectionLevel: 'H' }),
    ]);

    res.json({
      samples: [
        {
          id: 'aadhaar-vcard',
          label: 'Sample Aadhaar App vCard QR',
          description: 'Aadhaar app selective-share vCard 3.0 payload (Name, Phone, Email)',
          payload: vcardPayload,
          qrImageDataUrl: vcardQrImage,
        },
        {
          id: 'secure-v2',
          label: 'Sample Secure QR (V2 Binary)',
          description: 'UIDAI V2 base-10 GZIP-compressed payload with 0xFF delimiters & 256B signature',
          payload: securePayload,
          qrImageDataUrl: secureQrImage,
        },
        {
          id: 'legacy-xml',
          label: 'Sample Legacy XML QR',
          description: 'Classic <PrintLetterBarcodeData> XML barcode payload',
          payload: legacyPayload,
          qrImageDataUrl: legacyQrImage,
        },
      ],
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to generate sample QR codes' });
  }
});

// Protected Admin routes
app.get('/api/admin/analytics', requireAdmin, async (_req, res) => {
  try {
    res.json(await getAnalytics());
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
});

app.get('/api/admin/records', requireAdmin, async (req, res) => {
  try {
    const { search = '', status = 'ALL', format = 'ALL', page = 1, pageSize = 20 } = req.query;
    const result = await listRecords({ search, status, format, page, pageSize });
    res.json({
      ...result,
      records: result.records.map((r) => ({
        ...sanitizePublicRecord(r),
        raw_payload_hash: r.raw_payload_hash,
      })),
    });
  } catch (err) {
    console.error('List records error:', err);
    res.status(500).json({ error: 'Failed to list records' });
  }
});

app.get('/api/admin/records/:id', requireAdmin, async (req, res) => {
  try {
    const record = await getRecordById(Number(req.params.id));
    if (!record) {
      return res.status(404).json({ error: 'Record not found' });
    }
    res.json({ record });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load record' });
  }
});

app.patch('/api/admin/records/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { verification_status, notes } = req.body || {};
    if (
      verification_status !== undefined &&
      !['PENDING', 'VERIFIED', 'FLAGGED'].includes(verification_status)
    ) {
      return res.status(400).json({ error: 'Invalid verification_status' });
    }

    const updated = await updateRecord(id, { verification_status, notes });
    if (!updated) {
      return res.status(404).json({ error: 'Record not found' });
    }
    res.json({ record: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update record' });
  }
});

app.delete('/api/admin/records/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await deleteRecord(Number(req.params.id));
    if (!deleted) {
      return res.status(404).json({ error: 'Record not found' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete record' });
  }
});

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

app.get('/api/admin/export', requireAdmin, async (req, res) => {
  try {
    const { format = 'csv', search = '', status = 'ALL', qrFormat = 'ALL' } = req.query;
    const { records } = await listRecords({
      search,
      status,
      format: qrFormat,
      page: 1,
      pageSize: 500,
    });

    if (format === 'json') {
      const clean = records.map(sanitizePublicRecord);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="aadhaar-records.json"');
      return res.send(JSON.stringify(clean, null, 2));
    }

    const headers = [
      'ID',
      'Name',
      'Phone',
      'Email',
      'Reference ID',
      'Aadhaar Last 4',
      'DOB',
      'Gender',
      'Care Of',
      'Full Address',
      'District',
      'State',
      'Pincode',
      'QR Format',
      'Scan Source',
      'Verification Status',
      'Signature Present',
      'Notes',
      'Scanned At',
    ];

    const lines = [headers.join(',')];
    for (const r of records) {
      lines.push(
        [
          r.id,
          r.name,
          r.phone,
          r.email,
          r.reference_id,
          r.aadhaar_last4,
          r.dob || r.yob,
          r.gender,
          r.care_of,
          r.full_address,
          r.district,
          r.state,
          r.pincode,
          r.qr_format,
          r.scan_source,
          r.verification_status,
          r.signature_present ? 'Yes' : 'No',
          r.notes,
          r.scanned_at,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="aadhaar-records.csv"');
    res.send(lines.join('\r\n'));
  } catch (err) {
    res.status(500).json({ error: 'Failed to export records' });
  }
});

// Serve built frontend in production / when dist exists
const distDir = path.resolve(__dirname, '..', 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .send('AadhaarScan API is running, but frontend dist/ is not built yet. Run "npm run build".');
  });
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 5000;
  ensureDbReady().catch((err) => console.error('Initial DB setup warning:', err));
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aadhaar QR Server running on http://0.0.0.0:${PORT}`);
  });
}

module.exports = { app, ensureDbReady };
