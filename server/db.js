const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function resolveWritableDbPath() {
  const candidates = [
    path.resolve(__dirname, '..', 'data'),
    path.join(os.tmpdir(), 'aadhaar-qr-data'),
  ];

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const testFile = path.join(dir, '.write_test');
      fs.writeFileSync(testFile, 'ok');
      fs.unlinkSync(testFile);
      return path.join(dir, 'aadhaar_scans.db');
    } catch {
      // Try next directory
    }
  }
  return null; // In-memory fallback
}

const SCHEMA_SQL = `
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS aadhaar_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    qr_format TEXT NOT NULL,
    version TEXT,
    reference_id TEXT,
    aadhaar_last4 TEXT,
    name TEXT,
    dob TEXT,
    yob TEXT,
    gender TEXT,
    care_of TEXT,
    house TEXT,
    street TEXT,
    landmark TEXT,
    locality TEXT,
    vtc TEXT,
    post_office TEXT,
    sub_district TEXT,
    district TEXT,
    state TEXT,
    pincode TEXT,
    full_address TEXT,
    email_mobile_indicator INTEGER DEFAULT 0,
    email TEXT,
    phone TEXT,
    email_hash TEXT,
    mobile_hash TEXT,
    photo_data_url TEXT,
    signature_present INTEGER DEFAULT 0,
    signature_hex_preview TEXT,
    raw_payload TEXT NOT NULL,
    raw_payload_hash TEXT NOT NULL,
    scan_source TEXT NOT NULL DEFAULT 'CAMERA',
    verification_status TEXT NOT NULL DEFAULT 'PENDING',
    notes TEXT,
    scanned_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_records_scanned_at ON aadhaar_records(scanned_at DESC);
  CREATE INDEX IF NOT EXISTS idx_records_status ON aadhaar_records(verification_status);
  CREATE INDEX IF NOT EXISTS idx_records_hash ON aadhaar_records(raw_payload_hash);
  CREATE INDEX IF NOT EXISTS idx_records_name ON aadhaar_records(name);
`;

let dbInstance = null;
let initPromise = null;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, keyHex] = String(storedHash).split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function applySchemaAndSeed(db) {
  db.exec(SCHEMA_SQL);

  const existingCols = new Set(
    db.prepare('PRAGMA table_info(aadhaar_records)').all().map((c) => c.name)
  );
  if (!existingCols.has('email')) {
    db.exec('ALTER TABLE aadhaar_records ADD COLUMN email TEXT');
  }
  if (!existingCols.has('phone')) {
    db.exec('ALTER TABLE aadhaar_records ADD COLUMN phone TEXT');
  }

  try {
    const rawUser = typeof process.env.ADMIN_USER === 'string' ? process.env.ADMIN_USER.trim() : '';
    const rawPass =
      typeof process.env.ADMIN_PASSWORD === 'string' ? process.env.ADMIN_PASSWORD.trim() : '';

    const username = rawUser && rawUser.length <= 64 ? rawUser : 'admin';
    const password = rawPass && rawPass.length >= 4 ? rawPass : 'admin123';

    if (process.env.ADMIN_USER && username === 'admin' && rawUser !== 'admin') {
      console.warn('Invalid ADMIN_USER provided; falling back to default admin user.');
    }
    if (process.env.ADMIN_PASSWORD && password === 'admin123' && rawPass !== 'admin123') {
      console.warn('Invalid or short ADMIN_PASSWORD provided; falling back to default admin password.');
    }

    const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
    const hasCustomEnvPass = Boolean(rawPass && rawPass.length >= 4);
    if (!existing) {
      db.prepare(
        'INSERT INTO admins (username, password_hash, full_name, created_at) VALUES (?, ?, ?, ?)'
      ).run(username, hashPassword(password), 'System Administrator', new Date().toISOString());
    } else if (hasCustomEnvPass) {
      db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(
        hashPassword(password),
        existing.id
      );
    }

    if (process.env.NODE_ENV === 'production' && (!rawUser || !rawPass)) {
      console.warn(
        'SECURITY WARNING: ADMIN_USER or ADMIN_PASSWORD is not set in environment variables.'
      );
    }
  } catch (err) {
    console.warn('Admin seeding warning (server will continue):', err?.message || err);
  }
}

async function openDatabase() {
  const dbPath = resolveWritableDbPath();

  // Attempt built-in node:sqlite first
  if (dbPath) {
    try {
      const sqliteMod = require('node:sqlite');
      if (sqliteMod?.DatabaseSync) {
        const nativeDb = new sqliteMod.DatabaseSync(dbPath);
        applySchemaAndSeed(nativeDb);
        return nativeDb;
      }
    } catch {
      // Fall back to sql.js WASM SQLite
    }
  }

  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  let initialData;
  if (dbPath && fs.existsSync(dbPath)) {
    try {
      initialData = fs.readFileSync(dbPath);
    } catch {
      initialData = undefined;
    }
  }
  const sqlDb = initialData ? new SQL.Database(initialData) : new SQL.Database();

  const persist = () => {
    if (!dbPath) return;
    try {
      const data = sqlDb.export();
      fs.writeFileSync(dbPath, Buffer.from(data));
    } catch {
      // Continue in memory if disk write fails
    }
  };

  const wrapped = {
    exec(sql) {
      sqlDb.run(sql);
      persist();
    },
    prepare(sql) {
      return {
        get(...params) {
          const clean = params.map((v) => (v === undefined ? null : v));
          const stmt = sqlDb.prepare(sql);
          try {
            stmt.bind(clean);
            if (!stmt.step()) return undefined;
            return stmt.getAsObject();
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const clean = params.map((v) => (v === undefined ? null : v));
          const stmt = sqlDb.prepare(sql);
          const rows = [];
          try {
            stmt.bind(clean);
            while (stmt.step()) {
              rows.push(stmt.getAsObject());
            }
            return rows;
          } finally {
            stmt.free();
          }
        },
        run(...params) {
          const clean = params.map((v) => (v === undefined ? null : v));
          const stmt = sqlDb.prepare(sql);
          try {
            stmt.run(clean);
          } finally {
            stmt.free();
          }
          const changes = sqlDb.getRowsModified();
          const lastIdRes = sqlDb.exec('SELECT last_insert_rowid() AS id');
          const lastInsertRowid = lastIdRes?.[0]?.values?.[0]?.[0] ?? 0;
          persist();
          return { lastInsertRowid, changes };
        },
      };
    },
  };

  applySchemaAndSeed(wrapped);
  return wrapped;
}

async function ensureDbReady() {
  if (dbInstance) return dbInstance;
  if (!initPromise) {
    initPromise = openDatabase()
      .then((db) => {
        dbInstance = db;
        return db;
      })
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

function getDb() {
  if (!dbInstance) {
    throw new Error('Database not initialized yet');
  }
  return dbInstance;
}

function authenticateAdmin(username, password) {
  const db = getDb();
  const admin = db
    .prepare('SELECT id, username, password_hash, full_name FROM admins WHERE username = ?')
    .get(username);
  if (!admin || !verifyPassword(password, admin.password_hash)) {
    return null;
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token, admin_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(token, admin.id, expiresAt, now.toISOString());

  return {
    token,
    expiresAt,
    admin: {
      id: admin.id,
      username: admin.username,
      fullName: admin.full_name,
    },
  };
}

function getSessionAdmin(token) {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT s.token, s.expires_at, a.id, a.username, a.full_name
       FROM sessions s
       JOIN admins a ON a.id = s.admin_id
       WHERE s.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
  };
}

function deleteSession(token) {
  if (!token) return;
  getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function findRecordByPayloadHash(hash) {
  return getDb()
    .prepare('SELECT * FROM aadhaar_records WHERE raw_payload_hash = ? ORDER BY id DESC LIMIT 1')
    .get(hash);
}

function getRecordById(id) {
  return getDb().prepare('SELECT * FROM aadhaar_records WHERE id = ?').get(id);
}

function insertAadhaarRecord(record) {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO aadhaar_records (
      qr_format, version, reference_id, aadhaar_last4, name, dob, yob, gender,
      care_of, house, street, landmark, locality, vtc, post_office, sub_district,
      district, state, pincode, full_address, email_mobile_indicator, email, phone, email_hash,
      mobile_hash, photo_data_url, signature_present, signature_hex_preview,
      raw_payload, raw_payload_hash, scan_source, verification_status, notes,
      scanned_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?
    )
  `);

  const result = stmt.run(
    record.qr_format,
    record.version ?? null,
    record.reference_id ?? null,
    record.aadhaar_last4 ?? null,
    record.name ?? null,
    record.dob ?? null,
    record.yob ?? null,
    record.gender ?? null,
    record.care_of ?? null,
    record.house ?? null,
    record.street ?? null,
    record.landmark ?? null,
    record.locality ?? null,
    record.vtc ?? null,
    record.post_office ?? null,
    record.sub_district ?? null,
    record.district ?? null,
    record.state ?? null,
    record.pincode ?? null,
    record.full_address ?? null,
    record.email_mobile_indicator ?? 0,
    record.email ?? null,
    record.phone ?? null,
    record.email_hash ?? null,
    record.mobile_hash ?? null,
    record.photo_data_url ?? null,
    record.signature_present ? 1 : 0,
    record.signature_hex_preview ?? null,
    record.raw_payload,
    record.raw_payload_hash,
    record.scan_source || 'CAMERA',
    record.verification_status || 'PENDING',
    record.notes ?? null,
    now,
    now
  );

  return getRecordById(result.lastInsertRowid);
}

function listRecords({ search = '', status = 'ALL', format = 'ALL', page = 1, pageSize = 20 }) {
  const db = getDb();
  const conditions = [];
  const params = [];

  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    conditions.push(`(
      name LIKE ? OR
      reference_id LIKE ? OR
      aadhaar_last4 LIKE ? OR
      phone LIKE ? OR
      email LIKE ? OR
      pincode LIKE ? OR
      district LIKE ? OR
      state LIKE ? OR
      full_address LIKE ?
    )`);
    params.push(q, q, q, q, q, q, q, q, q);
  }

  if (status && status !== 'ALL') {
    conditions.push('verification_status = ?');
    params.push(status);
  }

  if (format && format !== 'ALL') {
    if (format === 'SECURE_QR') {
      conditions.push("qr_format LIKE 'SECURE_QR%'");
    } else {
      conditions.push('qr_format = ?');
      params.push(format);
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS total FROM aadhaar_records ${whereClause}`)
    .get(...params);

  const safeLimit = Math.min(Math.max(Number(pageSize) || 20, 1), 500);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const rows = db
    .prepare(
      `SELECT * FROM aadhaar_records ${whereClause}
       ORDER BY datetime(scanned_at) DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, safeLimit, offset);

  return {
    records: rows,
    total: totalRow.total,
    page: safePage,
    pageSize: safeLimit,
    totalPages: Math.max(Math.ceil(totalRow.total / safeLimit), 1),
  };
}

function getAnalytics() {
  const db = getDb();
  const summary = db
    .prepare(`
      SELECT
        COUNT(*) AS totalScans,
        SUM(CASE WHEN verification_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verifiedCount,
        SUM(CASE WHEN verification_status = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount,
        SUM(CASE WHEN verification_status = 'FLAGGED' THEN 1 ELSE 0 END) AS flaggedCount,
        SUM(CASE WHEN qr_format LIKE 'SECURE_QR%' THEN 1 ELSE 0 END) AS secureQrCount,
        SUM(CASE WHEN qr_format = 'LEGACY_XML' THEN 1 ELSE 0 END) AS legacyXmlCount,
        SUM(CASE WHEN date(scanned_at) = date('now') THEN 1 ELSE 0 END) AS todayScans
      FROM aadhaar_records
    `)
    .get();

  const byState = db
    .prepare(`
      SELECT COALESCE(NULLIF(TRIM(state), ''), 'Unknown') AS state, COUNT(*) AS count
      FROM aadhaar_records
      GROUP BY COALESCE(NULLIF(TRIM(state), ''), 'Unknown')
      ORDER BY count DESC
      LIMIT 6
    `)
    .all();

  return {
    totalScans: summary.totalScans || 0,
    verifiedCount: summary.verifiedCount || 0,
    pendingCount: summary.pendingCount || 0,
    flaggedCount: summary.flaggedCount || 0,
    secureQrCount: summary.secureQrCount || 0,
    legacyXmlCount: summary.legacyXmlCount || 0,
    todayScans: summary.todayScans || 0,
    byState,
  };
}

function updateRecord(id, { verification_status, notes }) {
  const existing = getRecordById(id);
  if (!existing) return null;

  const nextStatus = verification_status ?? existing.verification_status;
  const nextNotes = notes !== undefined ? notes : existing.notes;
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `UPDATE aadhaar_records
       SET verification_status = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(nextStatus, nextNotes, now, id);

  return getRecordById(id);
}

function deleteRecord(id) {
  const result = getDb().prepare('DELETE FROM aadhaar_records WHERE id = ?').run(id);
  return result.changes > 0;
}

module.exports = {
  ensureDbReady,
  hashPassword,
  verifyPassword,
  authenticateAdmin,
  getSessionAdmin,
  deleteSession,
  findRecordByPayloadHash,
  insertAadhaarRecord,
  getRecordById,
  listRecords,
  getAnalytics,
  updateRecord,
  deleteRecord,
};
