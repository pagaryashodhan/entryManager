# AadhaarScan Portal (`entryManager`)

A mobile-responsive web application to scan Aadhaar QR codes (Aadhaar App vCard, UIDAI Secure QR V1–V4, Legacy XML, and JSON/JWT), store decoded resident details in SQLite, and manage/verify entries from an authenticated Admin Panel.

## Features

- **Multi-Mode QR Scanner**:
  - **Live Camera**: Mobile and desktop webcam scanning via `html5-qrcode` and native `BarcodeDetector`.
  - **Upload Screenshot**: Drag-and-drop or file picker with quiet-zone & contrast fallback for dense QR images and logo-overlaid Aadhaar QRs.
  - **Paste / Test Samples**: Direct raw payload input plus built-in synthetic samples (`AADHAAR_VCARD`, `SECURE_QR_V2`, `LEGACY_XML`).
- **Aadhaar QR Decoding**:
  - **Aadhaar App vCard (`BEGIN:VCARD`)**: Extracts name, phone, email, address, DOB, and metadata.
  - **UIDAI Secure QR (`V1`–`V4`)**: Base-10 BigInt → GZIP/Zlib decompression → `0xFF` delimiter parsing, SHA-256 mobile/email hash verification, 2048-bit RSA signature check, and JPEG 2000 (`.jp2`/`.j2k`) photo decoding to PNG.
  - **Legacy XML (`<PrintLetterBarcodeData>`)** & **JSON/JWT**.
- **SQLite Storage & Admin Panel**:
  - Built-in `node:sqlite` database (`data/aadhaar_scans.db`) with salted `scrypt` admin authentication.
  - Analytics strip, search & filters, verification status (`PENDING`, `VERIFIED`, `FLAGGED`), reviewer notes, mobile card view, and CSV/JSON export.

## Getting Started

```bash
npm install
npm run build
npm start
```

For development (Express backend + Vite hot reload):

```bash
npm run dev
```

Open `http://localhost:5000` (or `http://localhost:5173` in dev mode) for the public QR Scanner.

The Admin Panel is **hidden from the homepage** and accessible directly at `/admin` (or a custom route set via `VITE_ADMIN_PATH` at build time, e.g. `VITE_ADMIN_PATH=/secure-console`).

Set strong Admin credentials and MySQL connection details in your production environment variables:
- `MYSQL_HOST` (`srv947.hstgr.io`)
- `MYSQL_PORT` (`3306`)
- `MYSQL_DATABASE` (`u774300461_entryManager`)
- `MYSQL_USER` (`u774300461_entryManager`)
- `MYSQL_PASSWORD` (your Hostinger MySQL password; falls back to local SQLite if unset)
- `ADMIN_USER` (defaults to `admin` locally if unset)
- `ADMIN_PASSWORD` (defaults to `admin123` locally if unset)
