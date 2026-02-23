import { CircleMarker, Popup } from 'react-leaflet';
import type { Outage } from '../../types/outage';
import { formatETR, getCrewStatusLabel, getMarkerColor, getMarkerRadius, formatNumber } from '../../lib/formatters';
import { useOutageStore } from '../../store/outageStore';

interface Props {
  outage: Outage;
}

export function OutageMarker({ outage }: Props) {
  const selectedOutageId = useOutageStore((s) => s.selectedOutageId);
  const isSelected = selectedOutageId === outage.outageId;

  if (outage.latitude === null || outage.longitude === null) return null;

  const color = getMarkerColor(outage.customersAffected);
  const radius = getMarkerRadius(outage.customersAffected);
  const etr = formatETR(outage.etr);
  const crewStatus = getCrewStatusLabel(outage.crewStatus);

  return (
    <CircleMarker
      center={[outage.latitude, outage.longitude]}
      radius={isSelected ? radius + 3 : radius}
      pathOptions={{
        color: isSelected ? '#ffffff' : color,
        fillColor: color,
        fillOpacity: 0.7,
        weight: isSelected ? 3 : 1.5,
      }}
    >
      <Popup>
        <div className="min-w-[200px]">
          <div className="font-semibold text-sm mb-2">
            {outage.isCluster ? 'Area Outage' : 'Outage'} #{outage.outageId}
          </div>

          <div className="space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Customers:</span>
              <span className="font-medium">{formatNumber(outage.customersAffected)}</span>
            </div>

            {outage.isCluster && outage.numOutagesInCluster && (
              <div className="flex justify-between">
                <span className="text-slate-400">Outages in area:</span>
                <span className="font-medium">{outage.numOutagesInCluster}</span>
              </div>
            )}

            {outage.cause && (
              <div className="flex justify-between">
                <span className="text-slate-400">Cause:</span>
                <span>{outage.cause}</span>
              </div>
            )}

            {outage.reportedProblem && (
              <div className="flex justify-between">
                <span className="text-slate-400">Problem:</span>
                <span>{outage.reportedProblem}</span>
              </div>
            )}

            {outage.crewStatus && (
              <div className="flex justify-between">
                <span className="text-slate-400">Crew:</span>
                <span>{crewStatus.label}</span>
              </div>
            )}

            <div className="flex justify-between">
              <span className="text-slate-400">ETR:</span>
              <span className={etr.urgent ? 'font-bold' : ''}>{etr.label}</span>
            </div>
          </div>
        </div>
      </Popup>
    </CircleMarker>
  );
}
