import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { useDashboardStats } from '../../store/outageStore';

const COLORS = ['#3b82f6', '#64748b', '#a855f7', '#f59e0b', '#22c55e'];

export function CauseBreakdown() {
  const { problemCounts } = useDashboardStats();

  const data = Object.entries(problemCounts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  const total = data.reduce((sum, d) => sum + d.value, 0);

  return (
    <div className="glass-card" style={{ padding: '20px' }}>
      <div style={{ marginBottom: '20px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#cbd5e1' }}>Problem Breakdown</h3>
        <p style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>Outages by reported problem</p>
      </div>

      {data.length === 0 ? (
        <div className="h-56 flex items-center justify-center text-slate-600 text-xs">
          No outage data available
        </div>
      ) : (
        <div className="flex flex-col items-center gap-5">
          <div className="relative w-44 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={70}
                  paddingAngle={3}
                  dataKey="value"
                  stroke="none"
                >
                  {data.map((_entry, index) => (
                    <Cell
                      key={index}
                      fill={COLORS[index % COLORS.length]}
                    />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold text-slate-200">{total}</span>
              <span className="text-[10px] text-slate-600 font-medium uppercase tracking-wider">Total</span>
            </div>
          </div>

          <div className="w-full space-y-2.5">
            {data.map((entry, index) => {
              const pct = total > 0 ? Math.round((entry.value / total) * 100) : 0;
              return (
                <div key={entry.name}>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <div
                        className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ backgroundColor: COLORS[index % COLORS.length] }}
                      />
                      <span className="text-xs text-slate-400">{entry.name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">{entry.value}</span>
                      <span className="text-[10px] text-slate-600 w-8 text-right">{pct}%</span>
                    </div>
                  </div>
                  <div className="h-1 rounded-full bg-white/[0.03] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: COLORS[index % COLORS.length],
                        opacity: 0.6,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
