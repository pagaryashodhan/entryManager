const { app, ensureDbReady } = require('./server/index.js');

const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 5000;
const HOST = '0.0.0.0';

ensureDbReady().catch((err) => {
  console.error('Database initialization warning:', err?.message || err);
});

app.listen(PORT, HOST, () => {
  console.log(`Aadhaar QR Server running on http://${HOST}:${PORT}`);
});
