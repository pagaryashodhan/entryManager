import React, { useEffect, useState } from 'react';
import { QrCode, ShieldCheck, ArrowLeft } from 'lucide-react';
import QrScannerView from './components/QrScannerView';
import AdminPanelView from './components/AdminPanelView';

const ADMIN_PATH = (import.meta.env.VITE_ADMIN_PATH || '/admin').replace(/\/+$/, '') || '/admin';

function isAdminRoute(pathname) {
  const normalized = (pathname || '/').replace(/\/+$/, '') || '/';
  return normalized === ADMIN_PATH;
}

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateTo(nextPath) {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
    }
  }

  const onAdminPage = isAdminRoute(pathname);

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">
              <ShieldCheck size={22} />
            </div>
            <div>
              <h1 className="brand-title">AadhaarScan Portal</h1>
              <p className="brand-sub">
                {onAdminPage ? 'Restricted Administration Console' : 'Secure Aadhaar QR Verification'}
              </p>
            </div>
          </div>

          {onAdminPage ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => navigateTo('/')}
            >
              <ArrowLeft size={15} /> Back to Scanner
            </button>
          ) : (
            <span className="badge badge-primary" style={{ alignSelf: 'flex-start' }}>
              <QrCode size={13} /> Scanner Active
            </span>
          )}
        </div>
      </header>

      <main className="container">
        {onAdminPage ? <AdminPanelView /> : <QrScannerView />}
      </main>
    </div>
  );
}
