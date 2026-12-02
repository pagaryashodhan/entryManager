const zlib = require('node:zlib');
const crypto = require('node:crypto');

let openJpegModulePromise = null;
let fastPngPromise = null;

async function getOpenJpegModule() {
  if (!openJpegModulePromise) {
    openJpegModulePromise = import('@cornerstonejs/codec-openjpeg').catch((err) => {
      openJpegModulePromise = null;
      throw err;
    });
  }
  return openJpegModulePromise;
}

async function getEncodePng() {
  if (!fastPngPromise) {
    fastPngPromise = import('fast-png').then((m) => m.encode);
  }
  return fastPngPromise;
}

/**
 * Converts a JPEG 2000 (.jp2 / .j2k) buffer to a PNG data URL when possible.
 * Returns null gracefully if the buffer is empty or not a decodable image.
 */
async function convertPhotoBytesToDataUrl(photoBytes) {
  if (!photoBytes || photoBytes.length < 16) return null;

  // Check if it's already standard JPEG or PNG
  if (photoBytes[0] === 0xff && photoBytes[1] === 0xd8 && photoBytes[2] === 0xff) {
    return `data:image/jpeg;base64,${Buffer.from(photoBytes).toString('base64')}`;
  }
  if (
    photoBytes[0] === 0x89 &&
    photoBytes[1] === 0x50 &&
    photoBytes[2] === 0x4e &&
    photoBytes[3] === 0x47
  ) {
    return `data:image/png;base64,${Buffer.from(photoBytes).toString('base64')}`;
  }

  // Check for JP2 box signature (00 00 00 0C 6A 50 20 20) or J2K codestream (FF 4F FF 51)
  const isJp2 =
    (photoBytes[4] === 0x6a && photoBytes[5] === 0x50) ||
    (photoBytes[0] === 0xff && photoBytes[1] === 0x4f && photoBytes[2] === 0xff && photoBytes[3] === 0x51);

  if (!isJp2) {
    return null;
  }

  try {
    const mod = await getOpenJpegModule();
    const factory = mod.default || mod;
    const wasm = typeof factory === 'function' ? await factory() : await (mod.OpenJPEGWASM || mod);
    const DecoderClass = wasm?.J2KDecoder || mod?.J2KDecoder;
    if (!DecoderClass) return null;

    const decoder = new DecoderClass();
    try {
      const encodedBuffer = decoder.getEncodedBuffer(photoBytes.length);
      encodedBuffer.set(photoBytes);
      decoder.decode();

      const frameInfo = decoder.getFrameInfo();
      const decodedBuffer = decoder.getDecodedBuffer();
      const width = frameInfo.width;
      const height = frameInfo.height;
      const components = frameInfo.componentCount || 3;

      if (!width || !height || !decodedBuffer?.length) return null;

      let rgba;
      const src = new Uint8Array(decodedBuffer);
      if (components === 4) {
        rgba = src;
      } else if (components === 3) {
        rgba = new Uint8Array(width * height * 4);
        for (let i = 0, j = 0; i < src.length && j < rgba.length; i += 3, j += 4) {
          rgba[j] = src[i];
          rgba[j + 1] = src[i + 1];
          rgba[j + 2] = src[i + 2];
          rgba[j + 3] = 255;
        }
      } else if (components === 1) {
        rgba = new Uint8Array(width * height * 4);
        for (let i = 0, j = 0; i < src.length && j < rgba.length; i++, j += 4) {
          rgba[j] = src[i];
          rgba[j + 1] = src[i];
          rgba[j + 2] = src[i];
          rgba[j + 3] = 255;
        }
      } else {
        return null;
      }

      const encodePng = await getEncodePng();
      const pngBytes = encodePng({
        width,
        height,
        data: rgba,
        channels: 4,
      });

      return `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`;
    } finally {
      if (typeof decoder.delete === 'function') {
        decoder.delete();
      }
    }
  } catch {
    return null;
  }
}

function bigIntStringToBuffer(decimalStr) {
  const big = BigInt(decimalStr.trim());
  let hex = big.toString(16);
  if (hex.length % 2 !== 0) {
    hex = `0${hex}`;
  }
  return Buffer.from(hex, 'hex');
}

function decompressPayload(buf) {
  try {
    return zlib.gunzipSync(buf);
  } catch {
    try {
      return zlib.inflateSync(buf);
    } catch {
      return zlib.unzipSync(buf);
    }
  }
}

function buildFullAddress(parts) {
  return [
    parts.care_of,
    parts.house,
    parts.street,
    parts.landmark,
    parts.locality,
    parts.vtc,
    parts.post_office ? `PO: ${parts.post_office}` : '',
    parts.sub_district,
    parts.district,
    parts.state,
    parts.pincode,
  ]
    .map((v) => (v || '').trim())
    .filter(Boolean)
    .join(', ');
}

function normalizeGender(raw) {
  const g = (raw || '').trim().toUpperCase();
  if (g === 'M' || g === 'MALE') return 'M';
  if (g === 'F' || g === 'FEMALE') return 'F';
  if (g === 'T' || g === 'TRANSGENDER' || g === 'O') return 'T';
  return g || null;
}

function parseXmlAttributes(xml) {
  const attrs = {};
  const regex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const key = match[1].toLowerCase();
    const val = (match[2] ?? match[3] ?? '').trim();
    attrs[key] = val;
  }
  return attrs;
}

async function parseSecureQr(rawString) {
  const byteBuf = bigIntStringToBuffer(rawString);
  const decompressed = decompressPayload(byteBuf);

  // Extract first chunk up to 0xFF to detect V2/V3/V4 prefix
  const firstDelimiter = decompressed.indexOf(255);
  if (firstDelimiter === -1) {
    throw new Error('Decompressed payload does not contain UIDAI 0xFF field delimiters');
  }

  const firstField = decompressed.subarray(0, firstDelimiter).toString('latin1').trim();
  const hasVersionHeader = /^V\d+$/i.test(firstField);
  const version = hasVersionHeader ? firstField.toUpperCase() : 'V1';
  const expectedTextChunks = hasVersionHeader ? 17 : 16;

  const chunks = [];
  let cursor = 0;
  while (chunks.length < expectedTextChunks && cursor < decompressed.length) {
    const nextDelim = decompressed.indexOf(255, cursor);
    if (nextDelim === -1) {
      chunks.push(decompressed.subarray(cursor).toString('latin1'));
      cursor = decompressed.length;
      break;
    }
    chunks.push(decompressed.subarray(cursor, nextDelim).toString('latin1'));
    cursor = nextDelim + 1;
  }

  if (chunks.length < expectedTextChunks) {
    throw new Error(`Expected ${expectedTextChunks} demographic fields, found ${chunks.length}`);
  }

  const offset = hasVersionHeader ? 1 : 0;
  const indicator = Number.parseInt(chunks[offset], 10) || 0;
  const referenceId = (chunks[offset + 1] || '').trim();
  const name = (chunks[offset + 2] || '').trim();
  const dob = (chunks[offset + 3] || '').trim();
  const gender = normalizeGender(chunks[offset + 4]);
  const care_of = (chunks[offset + 5] || '').trim();
  const district = (chunks[offset + 6] || '').trim();
  const landmark = (chunks[offset + 7] || '').trim();
  const house = (chunks[offset + 8] || '').trim();
  const locality = (chunks[offset + 9] || '').trim();
  const pincode = (chunks[offset + 10] || '').trim();
  const post_office = (chunks[offset + 11] || '').trim();
  const state = (chunks[offset + 12] || '').trim();
  const street = (chunks[offset + 13] || '').trim();
  const sub_district = (chunks[offset + 14] || '').trim();
  const vtc = (chunks[offset + 15] || '').trim();

  // Remaining bytes from `cursor` to end: [photo] + [hashes] + [256-byte signature]
  const remainingLen = decompressed.length - cursor;
  let signaturePresent = false;
  let signatureHexPreview = null;
  let emailHash = null;
  let mobileHash = null;
  let photoDataUrl = null;

  if (remainingLen >= 256) {
    const sigStart = decompressed.length - 256;
    const sigBytes = decompressed.subarray(sigStart);
    signaturePresent = true;
    signatureHexPreview = Buffer.from(sigBytes.subarray(0, 16)).toString('hex');

    let hashBytesTotal = 0;
    if (indicator === 1 || indicator === 2) hashBytesTotal = 32;
    else if (indicator === 3) hashBytesTotal = 64;

    const hashStart = sigStart - hashBytesTotal;
    if (hashStart >= cursor) {
      if (indicator === 1) {
        emailHash = Buffer.from(decompressed.subarray(hashStart, sigStart)).toString('hex');
      } else if (indicator === 2) {
        mobileHash = Buffer.from(decompressed.subarray(hashStart, sigStart)).toString('hex');
      } else if (indicator === 3) {
        emailHash = Buffer.from(decompressed.subarray(hashStart, hashStart + 32)).toString('hex');
        mobileHash = Buffer.from(decompressed.subarray(hashStart + 32, sigStart)).toString('hex');
      }

      if (hashStart > cursor) {
        const photoBytes = decompressed.subarray(cursor, hashStart);
        photoDataUrl = await convertPhotoBytesToDataUrl(photoBytes);
      }
    }
  } else if (remainingLen > 0) {
    const photoBytes = decompressed.subarray(cursor);
    photoDataUrl = await convertPhotoBytesToDataUrl(photoBytes);
  }

  const aadhaarLast4Match = referenceId.match(/^(\d{4})/);
  const aadhaarLast4 = aadhaarLast4Match ? aadhaarLast4Match[1] : null;
  const yobMatch = dob.match(/(\d{4})/);
  const yob = yobMatch ? yobMatch[1] : null;

  const addressParts = {
    care_of,
    house,
    street,
    landmark,
    locality,
    vtc,
    post_office,
    sub_district,
    district,
    state,
    pincode,
  };

  return {
    qr_format: `SECURE_QR_${version}`,
    version,
    reference_id: referenceId || null,
    aadhaar_last4: aadhaarLast4,
    name: name || null,
    dob: dob || null,
    yob,
    gender,
    ...addressParts,
    full_address: buildFullAddress(addressParts) || null,
    email_mobile_indicator: indicator,
    email_hash: emailHash,
    mobile_hash: mobileHash,
    photo_data_url: photoDataUrl,
    signature_present: signaturePresent,
    signature_hex_preview: signatureHexPreview,
  };
}

function parseLegacyXmlQr(rawString) {
  const attrs = parseXmlAttributes(rawString);
  if (!attrs.name && !attrs.uid) {
    throw new Error('Legacy Aadhaar XML is missing expected attributes (uid / name)');
  }

  const uidDigits = (attrs.uid || '').replace(/\D/g, '');
  const last4 = uidDigits.length >= 4 ? uidDigits.slice(-4) : null;
  const maskedRef = last4 ? `XXXX-XXXX-${last4}` : attrs.uid || null;

  const addressParts = {
    care_of: attrs.co || attrs.gname || '',
    house: attrs.house || '',
    street: attrs.street || '',
    landmark: attrs.lm || '',
    locality: attrs.loc || '',
    vtc: attrs.vtc || '',
    post_office: attrs.po || '',
    sub_district: attrs.subdist || '',
    district: attrs.dist || '',
    state: attrs.state || '',
    pincode: attrs.pc || '',
  };

  const dob = attrs.dob || null;
  const yob = attrs.yob || (dob ? dob.match(/(\d{4})/)?.[1] : null) || null;

  return {
    qr_format: 'LEGACY_XML',
    version: 'XML',
    reference_id: maskedRef,
    aadhaar_last4: last4,
    name: attrs.name || null,
    dob,
    yob,
    gender: normalizeGender(attrs.gender),
    ...addressParts,
    full_address: buildFullAddress(addressParts) || null,
    email_mobile_indicator: 0,
    email_hash: null,
    mobile_hash: null,
    photo_data_url: null,
    signature_present: false,
    signature_hex_preview: null,
  };
}

function parseJsonOrJwtQr(rawString) {
  let obj = null;
  let qrFormat = 'JSON_VC';

  const trimmed = rawString.trim();
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    const parts = trimmed.split('.');
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    obj = JSON.parse(payloadJson);
    qrFormat = 'JWT_VC';
  } else {
    obj = JSON.parse(trimmed);
  }

  const src = obj.credentialSubject || obj.data || obj.aadhaar || obj;
  if (!src || typeof src !== 'object') {
    throw new Error('Invalid structured QR payload');
  }

  const addr = typeof src.address === 'object' && src.address ? src.address : {};
  const uidStr = String(src.uid || src.aadhaarNumber || src.referenceId || src.reference_id || '');
  const last4Match = uidStr.match(/(\d{4})$/);
  const last4 = src.aadhaarLast4 || src.last4 || (last4Match ? last4Match[1] : null);

  const addressParts = {
    care_of: src.careOf || src.co || addr.careOf || addr.co || '',
    house: src.house || addr.house || '',
    street: src.street || addr.street || '',
    landmark: src.landmark || addr.landmark || '',
    locality: src.locality || src.loc || addr.locality || '',
    vtc: src.vtc || addr.vtc || '',
    post_office: src.postOffice || src.po || addr.postOffice || '',
    sub_district: src.subDistrict || src.subdist || addr.subDistrict || '',
    district: src.district || src.dist || addr.district || '',
    state: src.state || addr.state || '',
    pincode: src.pincode || src.pc || addr.pincode || addr.pc || '',
  };

  const fullAddr =
    typeof src.address === 'string'
      ? src.address
      : src.fullAddress || buildFullAddress(addressParts) || null;

  const dob = src.dob || src.dateOfBirth || null;
  const yob = src.yob || (dob ? String(dob).match(/(\d{4})/)?.[1] : null) || null;

  return {
    qr_format: qrFormat,
    version: qrFormat === 'JWT_VC' ? 'JWT' : 'JSON',
    reference_id: src.referenceId || src.reference_id || (last4 ? `XXXX-XXXX-${last4}` : null),
    aadhaar_last4: last4,
    name: src.name || src.fullName || null,
    dob,
    yob,
    gender: normalizeGender(src.gender),
    ...addressParts,
    full_address: fullAddr,
    email_mobile_indicator: 0,
    email: src.email || src.emailAddress || null,
    phone: src.phone || src.mobile || src.phoneNumber || null,
    email_hash: null,
    mobile_hash: null,
    photo_data_url: src.photo || src.photoDataUrl || null,
    signature_present: qrFormat === 'JWT_VC',
    signature_hex_preview: null,
  };
}

function unescapeVCardValue(val) {
  return String(val || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseVCardQr(rawString) {
  // Unfold RFC 6350 folded lines (CRLF/LF followed by space or tab)
  const unfolded = rawString.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  let version = '3.0';
  let fullName = '';
  let structuredName = '';
  let phone = '';
  let email = '';
  let dob = '';
  let gender = '';
  let uid = '';
  let photoDataUrl = null;
  const adrParts = {
    house: '',
    street: '',
    locality: '',
    vtc: '',
    district: '',
    state: '',
    pincode: '',
  };
  let rawAdrText = '';

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const left = line.slice(0, colonIdx);
    const val = line.slice(colonIdx + 1).trim();
    const [rawProp, ...paramParts] = left.split(';');
    const prop = rawProp.toUpperCase();
    const paramsUpper = paramParts.join(';').toUpperCase();

    if (prop === 'VERSION') {
      version = val || version;
    } else if (prop === 'FN' && !fullName) {
      fullName = unescapeVCardValue(val);
    } else if (prop === 'N' && !structuredName) {
      if (val.includes(';')) {
        const [last, first, middle, prefix, suffix] = val.split(';').map(unescapeVCardValue);
        structuredName = [prefix, first, middle, last, suffix].filter(Boolean).join(' ');
      } else {
        structuredName = unescapeVCardValue(val);
      }
    } else if (prop === 'TEL' && !phone) {
      phone = unescapeVCardValue(val);
    } else if (prop === 'EMAIL' && !email) {
      email = unescapeVCardValue(val);
    } else if (prop === 'BDAY' && !dob) {
      dob = unescapeVCardValue(val);
    } else if ((prop === 'GENDER' || prop === 'X-GENDER') && !gender) {
      gender = normalizeGender(val.split(';')[0]) || '';
    } else if ((prop === 'UID' || prop === 'X-AADHAAR' || prop === 'X-REFERENCE-ID') && !uid) {
      uid = unescapeVCardValue(val);
    } else if (prop === 'ADR' && !rawAdrText) {
      const segs = val.split(';').map(unescapeVCardValue);
      // ADR format: poBox;extended;street;locality/city;region/state;postalCode;country
      if (segs.length >= 3) {
        adrParts.house = segs[1] || '';
        adrParts.street = segs[2] || '';
        adrParts.vtc = segs[3] || '';
        adrParts.state = segs[4] || '';
        adrParts.pincode = segs[5] || '';
        rawAdrText = segs.filter(Boolean).join(', ');
      } else {
        rawAdrText = unescapeVCardValue(val);
      }
    } else if (prop === 'PHOTO' && !photoDataUrl && val) {
      if (val.startsWith('data:image/')) {
        photoDataUrl = val;
      } else if (paramsUpper.includes('BASE64') || paramsUpper.includes('ENCODING=B')) {
        const mime = paramsUpper.includes('PNG') ? 'image/png' : 'image/jpeg';
        photoDataUrl = `data:${mime};base64,${val}`;
      }
    }
  }

  const name = fullName || structuredName || null;
  if (!name && !phone && !email && !rawAdrText) {
    throw new Error('vCard QR payload does not contain readable contact or identity fields');
  }

  const uidDigits = uid.replace(/\D/g, '');
  const last4 = uidDigits.length >= 4 ? uidDigits.slice(-4) : null;
  const maskedRef = last4 ? `XXXX-XXXX-${last4}` : uid || null;
  const yob = dob ? dob.match(/(\d{4})/)?.[1] || null : null;

  return {
    qr_format: 'AADHAAR_VCARD',
    version,
    reference_id: maskedRef,
    aadhaar_last4: last4,
    name,
    dob: dob || null,
    yob,
    gender: gender || null,
    care_of: null,
    house: adrParts.house || null,
    street: adrParts.street || null,
    landmark: null,
    locality: adrParts.locality || null,
    vtc: adrParts.vtc || null,
    post_office: null,
    sub_district: null,
    district: null,
    state: adrParts.state || null,
    pincode: adrParts.pincode || null,
    full_address: rawAdrText || buildFullAddress(adrParts) || null,
    email_mobile_indicator: (email ? 1 : 0) + (phone ? 2 : 0),
    email: email || null,
    phone: phone || null,
    email_hash: null,
    mobile_hash: null,
    photo_data_url: photoDataUrl,
    signature_present: false,
    signature_hex_preview: null,
  };
}

async function parseAadhaarQr(rawPayload) {
  if (typeof rawPayload !== 'string' || !rawPayload.trim()) {
    throw new Error('QR payload is empty');
  }

  const trimmed = rawPayload.trim();
  const payloadHash = crypto.createHash('sha256').update(trimmed).digest('hex');

  let parsed;
  if (/^\d{20,}$/.test(trimmed)) {
    parsed = await parseSecureQr(trimmed);
  } else if (/^BEGIN:VCARD\b/i.test(trimmed)) {
    parsed = parseVCardQr(trimmed);
  } else if (trimmed.includes('<PrintLetterBarcodeData') || (trimmed.startsWith('<') && trimmed.includes('uid='))) {
    parsed = parseLegacyXmlQr(trimmed);
  } else if (trimmed.startsWith('{') || /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    parsed = parseJsonOrJwtQr(trimmed);
  } else {
    throw new Error(
      'Unrecognized QR format. Expected Aadhaar App vCard, UIDAI Secure QR (numeric), Legacy XML (<PrintLetterBarcodeData>), or Signed JSON/JWT credential.'
    );
  }

  return {
    ...parsed,
    raw_payload: trimmed,
    raw_payload_hash: payloadHash,
  };
}

/**
 * Generates a realistic synthetic UIDAI V2 Secure QR Base-10 payload for local testing/demo.
 */
function generateSampleSecureQrString({
  referenceId = '482912022026131500123',
  name = 'Aarav Sharma',
  dob = '14-08-1996',
  gender = 'M',
  careOf = 'S/O Rajesh Sharma',
  house = 'Flat 402, Lotus Residency',
  street = 'MG Road',
  landmark = 'Near Metro Station',
  locality = 'Indiranagar',
  vtc = 'Bengaluru',
  postOffice = 'Indiranagar SO',
  subDistrict = 'Bengaluru East',
  district = 'Bengaluru Urban',
  state = 'Karnataka',
  pincode = '560038',
} = {}) {
  const fields = [
    'V2',
    '3', // both email and mobile hashes present
    referenceId,
    name,
    dob,
    gender,
    careOf,
    district,
    landmark,
    house,
    locality,
    pincode,
    postOffice,
    state,
    street,
    subDistrict,
    vtc,
  ];

  const textBuf = Buffer.from(fields.join('\xff') + '\xff', 'latin1');
  const mockEmailHash = crypto.createHash('sha256').update('aarav.sharma@example.com').digest();
  const mockMobileHash = crypto.createHash('sha256').update('9876543210').digest();
  const mockSignature = crypto.randomBytes(256);

  const combined = Buffer.concat([textBuf, mockEmailHash, mockMobileHash, mockSignature]);
  const gzipped = zlib.gzipSync(combined);

  // Convert big-endian bytes to Base-10 BigInt string
  const hex = gzipped.toString('hex');
  return BigInt(`0x${hex}`).toString(10);
}

function generateSampleLegacyXmlString() {
  return `<PrintLetterBarcodeData uid="999988887777" name="Priya Nair" gender="F" yob="1994" co="D/O Krishnan Nair" house="18/B" street="Marine Drive" lm="Opposite Sea View Park" loc="Ernakulam" vtc="Kochi" po="Kochi HO" dist="Ernakulam" subdist="Kanayannur" state="Kerala" pc="682011" dob="22/05/1994"/>`;
}

function generateSampleVCardString() {
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Ananya Deshmukh',
    'FN:Ananya Deshmukh',
    'TEL;TYPE=CELL:9820112233',
    'EMAIL;TYPE=INTERNET:ananya.deshmukh@example.com',
    'END:VCARD',
  ].join('\n');
}

module.exports = {
  convertPhotoBytesToDataUrl,
  parseAadhaarQr,
  generateSampleSecureQrString,
  generateSampleLegacyXmlString,
  generateSampleVCardString,
};
