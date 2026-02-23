import { useOutageStore } from '../../store/outageStore';

export function AlertBanner() {
  const summary = useOutageStore((s) => s.summary);
  const alerts = useOutageStore((s) => s.alerts);

  const isStorm = summary?.pageMode === 'STORM';

  if (!isStorm && alerts.length === 0) return null;

  return (
    <div>
      {isStorm && (
        <div className="relative overflow-hidden bg-gradient-to-r from-red-900/40 via-red-900/20 to-red-900/40 border-b border-red-500/20 px-6 py-2.5">
          <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent,transparent_10px,rgba(239,68,68,0.03)_10px,rgba(239,68,68,0.03)_20px)]" />
          <div className="relative flex items-center gap-3 text-sm">
            <div className="flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-red-500/20 border border-red-500/30">
              <span className="w-1.5 h-1.5 rounded-full bg-red-400 pulse-live" style={{ color: '#f87171' }} />
              <span className="text-[11px] font-bold text-red-400 uppercase tracking-wider">Storm Mode</span>
            </div>
            <span className="text-red-300/80 text-xs">
              ConEd has activated storm response. ETRs may be extended and outage counts elevated.
            </span>
          </div>
        </div>
      )}

      {alerts.map((alert, i) => (
        <div
          key={i}
          className="bg-amber-900/15 border-b border-amber-500/10 px-6 py-2 text-xs text-amber-300/80"
        >
          <span className="font-semibold text-amber-300">{alert.title}</span>
          {' -- '}
          {alert.text}
        </div>
      ))}
    </div>
  );
}
