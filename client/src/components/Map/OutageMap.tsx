import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useFilteredOutages } from '../../store/outageStore';
import { OutageMarker } from './OutageMarker';
import 'leaflet/dist/leaflet.css';

const NYC_CENTER: [number, number] = [40.72, -73.93];
const DEFAULT_ZOOM = 11;

function FitBounds({ outages }: { outages: { latitude: number | null; longitude: number | null }[] }) {
  const map = useMap();
  const hasFitted = useRef(false);

  useEffect(() => {
    if (hasFitted.current || outages.length === 0) return;

    const coords = outages.filter(
      (o): o is typeof o & { latitude: number; longitude: number } =>
        o.latitude != null && o.longitude != null
    );
    if (coords.length === 0) return;

    const bounds = L.latLngBounds(coords.map((o) => [o.latitude, o.longitude]));
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 });
    hasFitted.current = true;
  }, [outages, map]);

  return null;
}

export function OutageMap() {
  const outages = useFilteredOutages();

  return (
    <div className="glass-card" style={{ height: '100%', width: '100%', overflow: 'hidden', padding: 0 }}>
      <MapContainer
        center={NYC_CENTER}
        zoom={DEFAULT_ZOOM}
        zoomControl={true}
        scrollWheelZoom={true}
        style={{ height: '100%', width: '100%', borderRadius: '14px' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://carto.com/">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />

        <FitBounds outages={outages} />

        {outages.map((outage) => (
          <OutageMarker key={outage.outageId} outage={outage} />
        ))}
      </MapContainer>
    </div>
  );
}
