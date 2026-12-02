import React, { useState } from 'react';
import { QrCode, ShieldCheck, LayoutDashboard } from 'lucide-react';
import QrScannerView from './components/QrScannerView';
import AdminPanelView from './components/AdminPanelView';

export default function App() {
  const [activeTab, setActiveTab] = useState('scanner'); // 'scanner' | 'admin'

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
              <p className="brand-sub">Secure QR Decoder, SQLite Storage &amp; Admin Console</p>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-tab ${activeTab === 'scanner' ? 'active' : ''}`}
              onClick={() => setActiveTab('scanner')}
            >
              <QrCode size={16} /> QR Scanner
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'admin' ? 'active' : ''}`}
              onClick={() => setActiveTab('admin')}
            >
              <LayoutDashboard size={16} /> Admin Panel
            </button>
          </nav>
        </div>
      </header>

      <main className="container">
        {activeTab === 'scanner' ? <QrScannerView /> : <AdminPanelView />}
      </main>
    </div>
  );
}
