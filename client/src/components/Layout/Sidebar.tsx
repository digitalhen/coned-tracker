import { useMemo } from 'react';
import { useOutageStore } from '../../store/outageStore';
import { getCrewStatusLabel } from '../../lib/formatters';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
}

export function Sidebar({ open, onClose }: SidebarProps) {
  const outages = useOutageStore((s) => s.outages);
  const filters = useOutageStore((s) => s.filters);
  const setFilters = useOutageStore((s) => s.setFilters);

  const { causes, statuses, problems } = useMemo(() => {
    const causeSet = new Set<string>();
    const statusSet = new Set<string>();
    const problemSet = new Set<string>();

    for (const o of outages) {
      if (o.cause) causeSet.add(o.cause);
      if (o.crewStatus) statusSet.add(o.crewStatus);
      if (o.reportedProblem) problemSet.add(o.reportedProblem);
    }

    return {
      causes: [...causeSet].sort(),
      statuses: [...statusSet].sort(),
      problems: [...problemSet].sort(),
    };
  }, [outages]);

  function toggleCause(cause: string) {
    const next = filters.causes.includes(cause)
      ? filters.causes.filter((c) => c !== cause)
      : [...filters.causes, cause];
    setFilters({ causes: next });
  }

  function toggleStatus(status: string) {
    const next = filters.statuses.includes(status)
      ? filters.statuses.filter((s) => s !== status)
      : [...filters.statuses, status];
    setFilters({ statuses: next });
  }

  function toggleProblem(problem: string) {
    const next = filters.problems.includes(problem)
      ? filters.problems.filter((p) => p !== problem)
      : [...filters.problems, problem];
    setFilters({ problems: next });
  }

  function clearAll() {
    setFilters({ causes: [], statuses: [], problems: [], minCustomers: 0 });
  }

  const hasFilters =
    filters.causes.length > 0 ||
    filters.statuses.length > 0 ||
    filters.problems.length > 0 ||
    filters.minCustomers > 0;

  const Checkbox = ({ active }: { active: boolean }) => (
    <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center transition-all ${
      active ? 'border-blue-400 bg-blue-400' : 'border-slate-600'
    }`}>
      {active && (
        <svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="white" strokeWidth="2">
          <polyline points="2,5 4,7 8,3" />
        </svg>
      )}
    </div>
  );

  const btnClass = (active: boolean) =>
    `w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs transition-all ${
      active
        ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
        : 'text-slate-400 hover:bg-white/[0.03] border border-transparent'
    }`;

  return (
    <aside className={`sidebar-drawer ${open ? 'open' : ''}`} style={{ width: '240px', minWidth: '240px', borderRight: '1px solid rgba(255,255,255,0.05)', background: '#060d1e', padding: '20px', display: 'flex', flexDirection: 'column', gap: '28px', overflowY: 'auto' }}>
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
          Filters
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {hasFilters && (
            <button
              onClick={clearAll}
              className="text-[11px] font-medium text-blue-400/70 hover:text-blue-400 transition-colors"
            >
              Reset
            </button>
          )}
          <button className="sidebar-close-btn" onClick={onClose} aria-label="Close sidebar">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>

      {/* Cause filter */}
      {causes.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-3">
            Cause
          </h3>
          <div className="space-y-1">
            {causes.map((cause) => {
              const isActive = filters.causes.includes(cause);
              return (
                <button key={cause} onClick={() => toggleCause(cause)} className={btnClass(isActive)}>
                  <Checkbox active={isActive} />
                  {cause}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Status filter */}
      {statuses.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-3">
            Crew Status
          </h3>
          <div className="space-y-1">
            {statuses.map((status) => {
              const isActive = filters.statuses.includes(status);
              const { label } = getCrewStatusLabel(status);
              return (
                <button key={status} onClick={() => toggleStatus(status)} className={btnClass(isActive)}>
                  <Checkbox active={isActive} />
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Problem filter */}
      {problems.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-3">
            Problem
          </h3>
          <div className="space-y-1">
            {problems.map((problem) => {
              const isActive = filters.problems.includes(problem);
              return (
                <button key={problem} onClick={() => toggleProblem(problem)} className={btnClass(isActive)}>
                  <Checkbox active={isActive} />
                  {problem}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Min customers */}
      <div>
        <h3 className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-3">
          Min. Customers
        </h3>
        <div className="px-1">
          <div className="flex items-center justify-between mb-2">
            <span className="text-lg font-bold text-slate-300">
              {filters.minCustomers || 'All'}
            </span>
            {filters.minCustomers > 0 && (
              <span className="text-[10px] text-slate-600">+</span>
            )}
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={filters.minCustomers}
            onChange={(e) =>
              setFilters({ minCustomers: parseInt(e.target.value, 10) })
            }
            className="w-full h-1 rounded-full appearance-none cursor-pointer accent-blue-500"
            style={{
              background: `linear-gradient(to right, #3b82f6 ${filters.minCustomers}%, #1e293b ${filters.minCustomers}%)`,
            }}
          />
          <div className="flex justify-between text-[10px] text-slate-700 mt-1.5">
            <span>0</span>
            <span>50</span>
            <span>100+</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
