import { useState, useMemo } from 'react';
import { useFilteredOutages, useOutageStore } from '../../store/outageStore';
import { formatETR, getCrewStatusLabel, formatNumber } from '../../lib/formatters';

type SortKey = 'customersAffected' | 'cause' | 'crewStatus' | 'etr';
type SortDir = 'asc' | 'desc';

const thStyle: React.CSSProperties = {
  padding: '12px 16px',
  textAlign: 'left' as const,
  fontSize: 11,
  fontWeight: 600,
  color: '#64748b',
  textTransform: 'uppercase' as const,
  letterSpacing: '0.05em',
  whiteSpace: 'nowrap' as const,
};

const tdStyle: React.CSSProperties = {
  padding: '10px 16px',
  whiteSpace: 'nowrap' as const,
};

export function CrewStatusTable() {
  const outages = useFilteredOutages();
  const setSelectedOutageId = useOutageStore((s) => s.setSelectedOutageId);
  const selectedOutageId = useOutageStore((s) => s.selectedOutageId);

  const [sortKey, setSortKey] = useState<SortKey>('customersAffected');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const sorted = useMemo(() => {
    return [...outages].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'customersAffected':
          cmp = a.customersAffected - b.customersAffected;
          break;
        case 'cause':
          cmp = (a.cause ?? '').localeCompare(b.cause ?? '');
          break;
        case 'crewStatus':
          cmp = (a.crewStatus ?? '').localeCompare(b.crewStatus ?? '');
          break;
        case 'etr':
          cmp = (a.etr ?? '').localeCompare(b.etr ?? '');
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [outages, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  function getCauseBadge(cause: string | null) {
    switch (cause) {
      case 'Weather Related':
        return { bg: 'rgba(59,130,246,0.1)', border: 'rgba(59,130,246,0.2)', text: '#60a5fa', dot: '#60a5fa' };
      case 'Not Supplied':
        return { bg: 'rgba(100,116,139,0.1)', border: 'rgba(100,116,139,0.2)', text: '#94a3b8', dot: '#94a3b8' };
      default:
        return { bg: 'rgba(168,85,247,0.1)', border: 'rgba(168,85,247,0.2)', text: '#c084fc', dot: '#c084fc' };
    }
  }

  const SortTh = ({ label, col }: { label: string; col: SortKey }) => {
    const active = sortKey === col;
    return (
      <th
        style={{ ...thStyle, color: active ? '#94a3b8' : '#64748b', cursor: 'pointer' }}
        onClick={() => toggleSort(col)}
      >
        {label}
        {active && (
          <span style={{ marginLeft: 4 }}>{sortDir === 'desc' ? ' ▼' : ' ▲'}</span>
        )}
      </th>
    );
  };

  return (
    <div style={{
      background: 'linear-gradient(135deg, rgba(17,28,50,0.8), rgba(10,22,40,0.6))',
      border: '1px solid rgba(99,179,237,0.08)',
      borderRadius: 14,
      overflow: 'hidden',
      flexShrink: 0,
    }}>
      {/* Header */}
      <div style={{
        padding: '16px 20px',
        borderBottom: '1px solid rgba(255,255,255,0.05)',
      }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: '#cbd5e1' }}>Active Outages</div>
        <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
          {outages.length} outage{outages.length !== 1 ? 's' : ''} matching filters
        </div>
      </div>

      {/* Table scroll container */}
      <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: 600 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'auto' }}>
          <thead>
            <tr style={{
              borderBottom: '1px solid rgba(255,255,255,0.05)',
              background: '#0a1228',
              position: 'sticky' as const,
              top: 0,
              zIndex: 2,
            }}>
              <th style={thStyle}>ID</th>
              <SortTh label="Customers" col="customersAffected" />
              <SortTh label="Cause" col="cause" />
              <th style={thStyle}>Problem</th>
              <SortTh label="Status" col="crewStatus" />
              <SortTh label="ETR" col="etr" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '48px 16px', textAlign: 'center', color: '#475569', fontSize: 14 }}>
                  No outages match current filters
                </td>
              </tr>
            ) : (
              sorted.map((o, i) => {
                const etr = formatETR(o.etr);
                const crew = getCrewStatusLabel(o.crewStatus);
                const cause = getCauseBadge(o.cause);
                const isSelected = selectedOutageId === o.outageId;

                return (
                  <tr
                    key={o.outageId}
                    onClick={() => setSelectedOutageId(isSelected ? null : o.outageId)}
                    style={{
                      borderBottom: '1px solid rgba(255,255,255,0.03)',
                      cursor: 'pointer',
                      background: isSelected
                        ? 'rgba(59,130,246,0.1)'
                        : i % 2 === 1
                        ? 'rgba(255,255,255,0.015)'
                        : 'transparent',
                    }}
                  >
                    <td style={tdStyle}>
                      <span style={{ fontSize: 12, fontFamily: '"Courier New", monospace', color: '#64748b' }}>
                        {o.isCluster ? `C-${o.outageId}` : `#${o.outageId}`}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: '#e2e8f0' }}>
                        {formatNumber(o.customersAffected)}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 10px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 500,
                        border: `1px solid ${cause.border}`,
                        background: cause.bg,
                        color: cause.text,
                      }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: cause.dot }} />
                        {o.cause ?? 'Unknown'}
                      </span>
                    </td>
                    <td style={{ ...tdStyle, fontSize: 12, color: '#64748b' }}>
                      {o.reportedProblem ?? '--'}
                    </td>
                    <td style={tdStyle}>
                      <span style={{
                        display: 'inline-block',
                        padding: '4px 10px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 500,
                        background: crew.bgColor,
                        color: crew.textColor,
                      }}>
                        {crew.label}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <span style={{ fontSize: 12, fontWeight: etr.urgent ? 700 : 500, color: etr.hexColor }}>
                        {etr.label}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
