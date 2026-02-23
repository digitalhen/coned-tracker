export function formatETR(etr: string | null): { label: string; urgent: boolean; color: string; hexColor: string } {
  if (!etr || etr === 'ETR-NULL') {
    return { label: 'No estimate', urgent: false, color: 'text-slate-400', hexColor: '#94a3b8' };
  }
  if (etr === 'ETR-EXP') {
    return { label: 'Extended', urgent: true, color: 'text-red-400', hexColor: '#f87171' };
  }

  const etrDate = new Date(etr);
  const now = new Date();
  const diffMs = etrDate.getTime() - now.getTime();

  if (diffMs < 0) {
    return { label: 'Overdue', urgent: true, color: 'text-red-400', hexColor: '#f87171' };
  }

  const hours = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);

  if (hours === 0 && mins < 30) {
    return { label: `${mins}m`, urgent: true, color: 'text-amber-400', hexColor: '#fbbf24' };
  }
  if (hours === 0) {
    return { label: `${mins}m`, urgent: false, color: 'text-amber-300', hexColor: '#fcd34d' };
  }
  return { label: `${hours}h ${mins}m`, urgent: false, color: 'text-slate-300', hexColor: '#cbd5e1' };
}

export function formatNumber(n: number): string {
  return n.toLocaleString();
}

export function formatTimestamp(ts: string): string {
  const date = new Date(ts);
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDate(ts: string): string {
  const date = new Date(ts);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getCrewStatusLabel(status: string | null): { label: string; color: string; bgColor: string; textColor: string } {
  switch (status) {
    case 'DSP':
      return { label: 'Dispatched', color: 'bg-green-500/20 text-green-400', bgColor: 'rgba(34,197,94,0.15)', textColor: '#4ade80' };
    case 'NEW':
      return { label: 'Reported', color: 'bg-yellow-500/20 text-yellow-400', bgColor: 'rgba(234,179,8,0.15)', textColor: '#facc15' };
    case 'UNA':
      return { label: 'Unassigned', color: 'bg-slate-500/20 text-slate-400', bgColor: 'rgba(100,116,139,0.15)', textColor: '#94a3b8' };
    default:
      return { label: status ?? 'Unknown', color: 'bg-slate-500/20 text-slate-400', bgColor: 'rgba(100,116,139,0.15)', textColor: '#94a3b8' };
  }
}

export function getCauseColor(cause: string | null): string {
  switch (cause) {
    case 'Weather Related':
      return 'bg-blue-500/20 text-blue-400';
    case 'Not Supplied':
      return 'bg-slate-500/20 text-slate-400';
    default:
      return 'bg-purple-500/20 text-purple-400';
  }
}

export function getMarkerColor(customersAffected: number): string {
  if (customersAffected >= 50) return '#ef4444';
  if (customersAffected >= 10) return '#f97316';
  return '#eab308';
}

export function getMarkerRadius(customersAffected: number): number {
  if (customersAffected >= 100) return 14;
  if (customersAffected >= 50) return 11;
  if (customersAffected >= 10) return 8;
  return 6;
}
