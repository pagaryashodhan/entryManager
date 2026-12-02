async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message = typeof data === 'object' && data?.error ? data.error : `Request failed (${res.status})`;
    const error = new Error(message);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  getSamples: () => request('/api/samples'),
  decodeQr: (rawPayload) =>
    request('/api/scans/decode', {
      method: 'POST',
      body: JSON.stringify({ rawPayload }),
    }),
  saveScan: ({ rawPayload, scanSource, allowDuplicate = false }) =>
    request('/api/scans', {
      method: 'POST',
      body: JSON.stringify({ rawPayload, scanSource, allowDuplicate }),
    }),
  saveManualEntry: ({ name, phone, email, allowDuplicate = false }) =>
    request('/api/scans/manual', {
      method: 'POST',
      body: JSON.stringify({ name, phone, email, allowDuplicate }),
    }),
  verifyContact: (id, { mobile, email }) =>
    request(`/api/scans/${id}/verify-contact`, {
      method: 'POST',
      body: JSON.stringify({ mobile, email }),
    }),

  // Auth
  me: () => request('/api/auth/me'),
  login: (username, password) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),

  // Admin
  getAnalytics: () => request('/api/admin/analytics'),
  listRecords: ({ search = '', status = 'ALL', format = 'ALL', page = 1, pageSize = 15 }) => {
    const params = new URLSearchParams({
      search,
      status,
      format,
      page: String(page),
      pageSize: String(pageSize),
    });
    return request(`/api/admin/records?${params.toString()}`);
  },
  getRecord: (id) => request(`/api/admin/records/${id}`),
  updateRecord: (id, payload) =>
    request(`/api/admin/records/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRecord: (id) =>
    request(`/api/admin/records/${id}`, {
      method: 'DELETE',
    }),
  getExportUrl: ({ format = 'csv', search = '', status = 'ALL', qrFormat = 'ALL' }) => {
    const params = new URLSearchParams({ format, search, status, qrFormat });
    return `/api/admin/export?${params.toString()}`;
  },
};
