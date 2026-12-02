import { app } from './server/index.js';

const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 5000;
const HOST = '0.0.0.0';

app.listen(PORT, HOST, () => {
  console.log(`Aadhaar QR Server running on http://${HOST}:${PORT}`);
});
