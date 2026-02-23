import { useOutageStore } from '../../store/outageStore';
import { formatTimestamp } from '../../lib/formatters';

interface HeaderProps {
  onToggleSidebar: () => void;
}

export function Header({ onToggleSidebar }: HeaderProps) {
  const lastUpdated = useOutageStore((s) => s.lastUpdated);
  const connected = useOutageStore((s) => s.connected);

  return (
    <header className="app-header" style={{ position: 'relative', padding: '16px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.05)', background: 'linear-gradient(to right, #050a18, #0a1628, #050a18)', flexShrink: 0 }}>
      {/* Subtle gradient line at top */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '1px', background: 'linear-gradient(to right, transparent, rgba(59,130,246,0.3), transparent)' }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <button className="hamburger-btn" onClick={onToggleSidebar} aria-label="Toggle sidebar">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="3" y1="6" x2="21" y2="6"/>
            <line x1="3" y1="12" x2="21" y2="12"/>
            <line x1="3" y1="18" x2="21" y2="18"/>
          </svg>
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'linear-gradient(135deg, #f59e0b, #ea580c)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(245,158,11,0.25)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
            </svg>
          </div>
          <h1 style={{ fontSize: '18px', fontWeight: 700, letterSpacing: '-0.025em', color: 'white' }}>
            ConEd Outage Tracker
          </h1>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
        {lastUpdated && (
          <div className="header-timestamp" style={{ fontSize: '12px', color: '#64748b' }}>
            Last update{' '}
            <span style={{ color: '#94a3b8', fontWeight: 500 }}>
              {formatTimestamp(lastUpdated.toISOString())}
            </span>
          </div>
        )}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 14px',
          borderRadius: '9999px',
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.05)',
        }}>
          <div
            className={connected ? 'pulse-live' : ''}
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              backgroundColor: connected ? '#34d399' : '#f87171',
              color: connected ? '#34d399' : '#f87171',
            }}
          />
          <span style={{
            fontSize: '12px',
            fontWeight: 500,
            color: connected ? 'rgba(52,211,153,0.8)' : 'rgba(248,113,113,0.8)',
          }}>
            {connected ? 'Live' : 'Offline'}
          </span>
        </div>
      </div>
    </header>
  );
}
