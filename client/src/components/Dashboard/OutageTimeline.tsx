import { useState } from 'react';
import {
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Line,
  ComposedChart,
} from 'recharts';
import { useHistoricalData } from '../../hooks/useHistoricalData';
import { formatTimestamp, formatNumber } from '../../lib/formatters';

const TIME_RANGES = [
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
  { label: '30d', hours: 720 },
] as const;

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="glass-card px-4 py-3 !border-blue-500/20">
      <p className="text-[11px] text-slate-500 mb-2 font-medium">{label}</p>
      {payload.map((entry: any, i: number) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          <div className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-slate-400">
            {entry.dataKey === 'totalCustomersAffected' ? 'Customers' : 'Outages'}:
          </span>
          <span className="font-semibold text-slate-200">{formatNumber(entry.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function OutageTimeline() {
  const [rangeIdx, setRangeIdx] = useState(0);
  const { history, loading } = useHistoricalData(TIME_RANGES[rangeIdx].hours);

  const chartData = history.map((h) => ({
    ...h,
    time: formatTimestamp(h.timestamp),
    ts: new Date(h.timestamp).getTime(),
  }));

  return (
    <div className="glass-card" style={{ padding: '20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
        <div>
          <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#cbd5e1' }}>Outage Timeline</h3>
          <p style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>Customers affected & outage count over time</p>
        </div>
        <div style={{ display: 'flex', gap: '2px', padding: '2px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.05)' }}>
          {TIME_RANGES.map((range, i) => (
            <button
              key={range.label}
              onClick={() => setRangeIdx(i)}
              style={{
                padding: '6px 14px',
                fontSize: '12px',
                fontWeight: 500,
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                transition: 'all 0.15s',
                background: i === rangeIdx ? 'rgba(59,130,246,0.2)' : 'transparent',
                color: i === rangeIdx ? '#60a5fa' : '#64748b',
              }}
            >
              {range.label}
            </button>
          ))}
        </div>
      </div>

      {loading && chartData.length === 0 ? (
        <div style={{ height: '224px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
          <div style={{ width: '20px', height: '20px', border: '2px solid rgba(59,130,246,0.3)', borderTop: '2px solid #3b82f6', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
          <span style={{ fontSize: '12px', color: '#475569' }}>Loading history...</span>
        </div>
      ) : chartData.length === 0 ? (
        <div style={{ height: '224px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', color: '#475569' }}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#334155" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
          </svg>
          <span style={{ fontSize: '12px' }}>Collecting data... Chart will populate with snapshots.</span>
        </div>
      ) : (
        <div style={{ marginTop: '8px' }}>
          {/* Legend */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '20px', marginBottom: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px' }}>
              <div style={{ width: '24px', height: '8px', borderRadius: '2px', background: 'linear-gradient(to right, rgba(59,130,246,0.4), rgba(59,130,246,0.1))' }} />
              <span style={{ color: '#64748b' }}>Customers</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px' }}>
              <div style={{ width: '24px', height: '2px', borderRadius: '1px', background: '#f59e0b' }} />
              <span style={{ color: '#64748b' }}>Outages</span>
            </div>
          </div>

          <ResponsiveContainer width="100%" height={220}>
            <ComposedChart data={chartData} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
              <defs>
                <linearGradient id="customersGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="time"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 10, fill: '#4a5568' }}
              />
              <YAxis
                yAxisId="customers"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 10, fill: '#4a5568' }}
              />
              <YAxis
                yAxisId="outages"
                orientation="right"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 10, fill: '#4a5568' }}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                yAxisId="customers"
                type="monotone"
                dataKey="totalCustomersAffected"
                fill="url(#customersGradient)"
                stroke="#3b82f6"
                strokeWidth={2}
              />
              <Line
                yAxisId="outages"
                type="monotone"
                dataKey="totalOutages"
                stroke="#f59e0b"
                strokeWidth={2}
                dot={false}
                strokeDasharray=""
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
