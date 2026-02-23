import { useOutageStore, useDashboardStats, useOutageDelta } from '../../store/outageStore';
import { formatNumber } from '../../lib/formatters';

function DeltaBadge({ value }: { value: number }) {
  if (value === 0) return null;
  const isUp = value > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ml-2 px-1.5 py-0.5 rounded-md ${
      isUp ? 'text-red-400 bg-red-400/10' : 'text-emerald-400 bg-emerald-400/10'
    }`}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" className={isUp ? '' : 'rotate-180'}>
        <path d="M5 2L9 7H1L5 2Z" />
      </svg>
      {Math.abs(value)}
    </span>
  );
}

interface StatCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  delta?: number;
  color: 'amber' | 'red' | 'emerald' | 'blue';
  icon: React.ReactNode;
}

function StatCard({ label, value, subtitle, delta, color, icon }: StatCardProps) {
  const colorMap = {
    amber: { text: '#fbbf24', glow: 'glow-amber', iconBg: 'rgba(245, 158, 11, 0.15)' },
    red: { text: '#f87171', glow: 'glow-red', iconBg: 'rgba(239, 68, 68, 0.15)' },
    emerald: { text: '#34d399', glow: 'glow-green', iconBg: 'rgba(34, 197, 94, 0.15)' },
    blue: { text: '#60a5fa', glow: 'glow-blue', iconBg: 'rgba(59, 130, 246, 0.15)' },
  };
  const c = colorMap[color];

  return (
    <div className={`glass-card ${c.glow}`} style={{ padding: '20px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '12px' }}>
        <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          {label}
        </span>
        <div style={{ width: '36px', height: '36px', borderRadius: '12px', background: c.iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {icon}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline' }}>
        <span className="stat-value" style={{ fontSize: '30px', fontWeight: 800, color: c.text, letterSpacing: '-0.025em' }}>
          {typeof value === 'number' ? formatNumber(value) : value}
        </span>
        {delta !== undefined && <DeltaBadge value={delta} />}
      </div>
      {subtitle && (
        <p style={{ fontSize: '11px', color: '#475569', marginTop: '6px' }}>{subtitle}</p>
      )}
    </div>
  );
}

export function SummaryCards() {
  const summary = useOutageStore((s) => s.summary);
  const stats = useDashboardStats();
  const delta = useOutageDelta();

  if (!summary) {
    return (
      <div className="summary-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px' }}>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="glass-card p-5 animate-pulse">
            <div className="h-3 bg-white/5 rounded w-20 mb-4" />
            <div className="h-8 bg-white/5 rounded w-24" />
          </div>
        ))}
      </div>
    );
  }

  const isStorm = summary.pageMode === 'STORM';

  return (
    <div className="summary-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px' }}>
      <StatCard
        label="Customers Affected"
        value={summary.totalCustomersAffected}
        subtitle={`of ${formatNumber(summary.totalCustomersServed)} total`}
        delta={delta.customersDelta}
        color="amber"
        icon={
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
          </svg>
        }
      />
      <StatCard
        label="Active Outages"
        value={summary.totalOutages}
        delta={delta.outagesDelta}
        color="red"
        icon={
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
        }
      />
      <StatCard
        label="Crews Dispatched"
        value={stats.crewsDispatched}
        color="emerald"
        icon={
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>
          </svg>
        }
      />
      <StatCard
        label="System Status"
        value={isStorm ? 'STORM' : 'Normal'}
        subtitle={isStorm ? 'Storm response active' : 'Blue sky operations'}
        color={isStorm ? 'red' : 'blue'}
        icon={
          isStorm ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 16.9A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><polyline points="13 11 9 17 15 17 11 23"/>
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
            </svg>
          )
        }
      />
    </div>
  );
}
