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
  return null;
}

const SQLITE_SCHEMA_SQL = `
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

const MYSQL_TABLES = [
  `CREATE TABLE IF NOT EXISTS admins (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    created_at VARCHAR(40) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sessions (
    token VARCHAR(128) NOT NULL PRIMARY KEY,
    admin_id INT UNSIGNED NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    CONSTRAINT fk_sessions_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS aadhaar_records (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    qr_format VARCHAR(50) NOT NULL,
    version VARCHAR(32) NULL,
    reference_id VARCHAR(128) NULL,
    aadhaar_last4 VARCHAR(8) NULL,
    name VARCHAR(255) NULL,
    dob VARCHAR(32) NULL,
    yob VARCHAR(16) NULL,
    gender VARCHAR(16) NULL,
    care_of VARCHAR(255) NULL,
    house VARCHAR(255) NULL,
    street VARCHAR(255) NULL,
    landmark VARCHAR(255) NULL,
    locality VARCHAR(255) NULL,
    vtc VARCHAR(255) NULL,
    post_office VARCHAR(255) NULL,
    sub_district VARCHAR(255) NULL,
    district VARCHAR(255) NULL,
    state VARCHAR(128) NULL,
    pincode VARCHAR(16) NULL,
    full_address TEXT NULL,
    email_mobile_indicator TINYINT DEFAULT 0,
    email VARCHAR(255) NULL,
    phone VARCHAR(64) NULL,
    email_hash VARCHAR(128) NULL,
    mobile_hash VARCHAR(128) NULL,
    photo_data_url MEDIUMTEXT NULL,
    signature_present TINYINT(1) DEFAULT 0,
    signature_hex_preview VARCHAR(128) NULL,
    raw_payload MEDIUMTEXT NOT NULL,
    raw_payload_hash CHAR(64) NOT NULL,
    scan_source VARCHAR(32) NOT NULL DEFAULT 'CAMERA',
    verification_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    notes TEXT NULL,
    scanned_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    INDEX idx_records_scanned_at (scanned_at),
    INDEX idx_records_status (verification_status),
    INDEX idx_records_hash (raw_payload_hash),
    INDEX idx_records_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

let adapter = null;
let initPromise = null;
let dbErrorMessage = null;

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

async function seedDefaultAdmin(db) {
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

    const existing = await db.queryOne('SELECT id FROM admins WHERE username = ?', [username]);
    const hasCustomEnvPass = Boolean(rawPass && rawPass.length >= 4);
    if (!existing) {
      await db.execute(
        'INSERT INTO admins (username, password_hash, full_name, created_at) VALUES (?, ?, ?, ?)',
        [username, hashPassword(password), 'System Administrator', new Date().toISOString()]
      );
    } else if (hasCustomEnvPass) {
      await db.execute('UPDATE admins SET password_hash = ? WHERE id = ?', [
        hashPassword(password),
        existing.id,
      ]);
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

function getMysqlConfig() {
  const url = process.env.MYSQL_URL || process.env.DATABASE_URL;
  if (url && url.startsWith('mysql://')) {
    return { uri: url };
  }

  const password = process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD;
  if (password === undefined || password === '') {
    return null;
  }

  return {
    host: process.env.MYSQL_HOST || process.env.DB_HOST || 'srv947.hstgr.io',
    port: Number(process.env.MYSQL_PORT || process.env.DB_PORT) || 3306,
    database: process.env.MYSQL_DATABASE || process.env.DB_NAME || 'u774300461_entryManager',
    user: process.env.MYSQL_USER || process.env.DB_USER || 'u774300461_entryManager',
    password,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    enableKeepAlive: true,
    connectTimeout: 10000,
    charset: 'utf8mb4',
  };
}

async function openMysqlAdapter(cfg) {
  const mysql = require('mysql2/promise');
  const pool = cfg.uri ? mysql.createPool(cfg.uri) : mysql.createPool(cfg);

  // Verify connectivity
  await pool.query('SELECT 1');

  for (const ddl of MYSQL_TABLES) {
    await pool.query(ddl);
  }

  const dbAdapter = {
    engine: 'mysql',
    async queryOne(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      const [rows] = await pool.query(sql, clean);
      return rows[0];
    },
    async queryAll(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      const [rows] = await pool.query(sql, clean);
      return rows;
    },
    async execute(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      const [result] = await pool.query(sql, clean);
      return {
        insertId: result.insertId || 0,
        affectedRows: result.affectedRows || 0,
      };
    },
  };

  await seedDefaultAdmin(dbAdapter);
  console.log(
    `Connected to MySQL database (${cfg.database || 'uri'}@${cfg.host || 'host'})`
  );
  return dbAdapter;
}

function wrapSqliteSync(syncDb) {
  return {
    engine: 'sqlite',
    async queryOne(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      return syncDb.prepare(sql).get(...clean);
    },
    async queryAll(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      return syncDb.prepare(sql).all(...clean);
    },
    async execute(sql, params = []) {
      const clean = params.map((v) => (v === undefined ? null : v));
      const res = syncDb.prepare(sql).run(...clean);
      return {
        insertId: res.lastInsertRowid || 0,
        affectedRows: res.changes || 0,
      };
    },
  };
}

async function openSqliteAdapter() {
  const dbPath = resolveWritableDbPath();

  if (dbPath) {
    try {
      const sqliteMod = require('node:sqlite');
      if (sqliteMod?.DatabaseSync) {
        const nativeDb = new sqliteMod.DatabaseSync(dbPath);
        nativeDb.exec(SQLITE_SCHEMA_SQL);
        const cols = new Set(
          nativeDb.prepare('PRAGMA table_info(aadhaar_records)').all().map((c) => c.name)
        );
        if (!cols.has('email')) nativeDb.exec('ALTER TABLE aadhaar_records ADD COLUMN email TEXT');
        if (!cols.has('phone')) nativeDb.exec('ALTER TABLE aadhaar_records ADD COLUMN phone TEXT');
        const dbAdapter = wrapSqliteSync(nativeDb);
        await seedDefaultAdmin(dbAdapter);
        return dbAdapter;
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
      // Continue in memory
    }
  };

  const syncWrapper = {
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

  syncWrapper.exec(SQLITE_SCHEMA_SQL);
  const cols = new Set(
    syncWrapper.prepare('PRAGMA table_info(aadhaar_records)').all().map((c) => c.name)
  );
  if (!cols.has('email')) syncWrapper.exec('ALTER TABLE aadhaar_records ADD COLUMN email TEXT');
  if (!cols.has('phone')) syncWrapper.exec('ALTER TABLE aadhaar_records ADD COLUMN phone TEXT');

  const dbAdapter = wrapSqliteSync(syncWrapper);
  await seedDefaultAdmin(dbAdapter);
  return dbAdapter;
}

async function openDatabase() {
  const mysqlCfg = getMysqlConfig();
  if (mysqlCfg) {
    try {
      dbErrorMessage = null;
      return await openMysqlAdapter(mysqlCfg);
    } catch (err) {
      dbErrorMessage = err?.message || String(err);
      console.error(
        'MySQL connection failed, falling back to SQLite so server stays available:',
        dbErrorMessage
      );
    }
  }
  return openSqliteAdapter();
}

async function ensureDbReady() {
  if (adapter) return adapter;
  if (!initPromise) {
    initPromise = openDatabase()
      .then((db) => {
        adapter = db;
        return db;
      })
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

function getDbEngine() {
  return adapter ? adapter.engine : 'initializing';
}

function getDbStatus() {
  return {
    engine: getDbEngine(),
    mysqlFallbackError: dbErrorMessage,
  };
}

async function getDb() {
  return ensureDbReady();
}

async function authenticateAdmin(username, password) {
  const db = await getDb();
  const admin = await db.queryOne(
    'SELECT id, username, password_hash, full_name FROM admins WHERE username = ?',
    [username]
  );
  if (!admin || !verifyPassword(password, admin.password_hash)) {
    return null;
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.execute(
    'INSERT INTO sessions (token, admin_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    [token, admin.id, expiresAt, now.toISOString()]
  );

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

async function getSessionAdmin(token) {
  if (!token) return null;
  const db = await getDb();
  const row = await db.queryOne(
    `SELECT s.token, s.expires_at, a.id, a.username, a.full_name
     FROM sessions s
     JOIN admins a ON a.id = s.admin_id
     WHERE s.token = ?`,
    [token]
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.execute('DELETE FROM sessions WHERE token = ?', [token]);
    return null;
  }
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
  };
}

async function deleteSession(token) {
  if (!token) return;
  const db = await getDb();
  await db.execute('DELETE FROM sessions WHERE token = ?', [token]);
}

async function findRecordByPayloadHash(hash) {
  const db = await getDb();
  return db.queryOne(
    'SELECT * FROM aadhaar_records WHERE raw_payload_hash = ? ORDER BY id DESC LIMIT 1',
    [hash]
  );
}

async function getRecordById(id) {
  const db = await getDb();
  return db.queryOne('SELECT * FROM aadhaar_records WHERE id = ?', [id]);
}

async function insertAadhaarRecord(record) {
  const db = await getDb();
  const now = new Date().toISOString();
  const result = await db.execute(
    `INSERT INTO aadhaar_records (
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
    )`,
    [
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
      now,
    ]
  );

  return getRecordById(result.insertId);
}

async function listRecords({ search = '', status = 'ALL', format = 'ALL', page = 1, pageSize = 20 }) {
  const db = await getDb();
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
  const totalRow = await db.queryOne(
    `SELECT COUNT(*) AS total FROM aadhaar_records ${whereClause}`,
    params
  );

  const safeLimit = Math.min(Math.max(Number(pageSize) || 20, 1), 500);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const rows = await db.queryAll(
    `SELECT * FROM aadhaar_records ${whereClause}
     ORDER BY scanned_at DESC, id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeLimit, offset]
  );

  const total = Number(totalRow?.total) || 0;
  return {
    records: rows,
    total,
    page: safePage,
    pageSize: safeLimit,
    totalPages: Math.max(Math.ceil(total / safeLimit), 1),
  };
}

async function getAnalytics() {
  const db = await getDb();
  const todayPrefix = `${new Date().toISOString().slice(0, 10)}%`;
  const summary = await db.queryOne(
    `SELECT
      COUNT(*) AS totalScans,
      SUM(CASE WHEN verification_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verifiedCount,
      SUM(CASE WHEN verification_status = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount,
      SUM(CASE WHEN verification_status = 'FLAGGED' THEN 1 ELSE 0 END) AS flaggedCount,
      SUM(CASE WHEN qr_format LIKE 'SECURE_QR%' THEN 1 ELSE 0 END) AS secureQrCount,
      SUM(CASE WHEN qr_format = 'LEGACY_XML' THEN 1 ELSE 0 END) AS legacyXmlCount,
      SUM(CASE WHEN scanned_at LIKE ? THEN 1 ELSE 0 END) AS todayScans
    FROM aadhaar_records`,
    [todayPrefix]
  );

  const byState = await db.queryAll(
    `SELECT COALESCE(NULLIF(TRIM(state), ''), 'Unknown') AS state, COUNT(*) AS count
     FROM aadhaar_records
     GROUP BY COALESCE(NULLIF(TRIM(state), ''), 'Unknown')
     ORDER BY count DESC
     LIMIT 6`
  );

  return {
    totalScans: Number(summary?.totalScans) || 0,
    verifiedCount: Number(summary?.verifiedCount) || 0,
    pendingCount: Number(summary?.pendingCount) || 0,
    flaggedCount: Number(summary?.flaggedCount) || 0,
    secureQrCount: Number(summary?.secureQrCount) || 0,
    legacyXmlCount: Number(summary?.legacyXmlCount) || 0,
    todayScans: Number(summary?.todayScans) || 0,
    byState: byState.map((row) => ({ state: row.state, count: Number(row.count) || 0 })),
  };
}

async function updateRecord(id, { verification_status, notes }) {
  const existing = await getRecordById(id);
  if (!existing) return null;

  const nextStatus = verification_status ?? existing.verification_status;
  const nextNotes = notes !== undefined ? notes : existing.notes;
  const now = new Date().toISOString();

  const db = await getDb();
  await db.execute(
    `UPDATE aadhaar_records
     SET verification_status = ?, notes = ?, updated_at = ?
     WHERE id = ?`,
    [nextStatus, nextNotes, now, id]
  );

  return getRecordById(id);
}

async function deleteRecord(id) {
  const db = await getDb();
  const result = await db.execute('DELETE FROM aadhaar_records WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

module.exports = {
  ensureDbReady,
  getDbEngine,
  getDbStatus,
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
