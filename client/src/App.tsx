import { Header } from './components/Layout/Header';
import { Sidebar } from './components/Layout/Sidebar';
import { AlertBanner } from './components/Alerts/AlertBanner';
import { SummaryCards } from './components/Dashboard/SummaryCards';
import { OutageMap } from './components/Map/OutageMap';
import { OutageTimeline } from './components/Dashboard/OutageTimeline';
import { CauseBreakdown } from './components/Dashboard/CauseBreakdown';
import { CrewStatusTable } from './components/Dashboard/CrewStatusTable';
import { useOutageData } from './hooks/useOutageData';

function App() {
  useOutageData();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#050a18' }}>
      <Header />
      <AlertBanner />

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <Sidebar />

        <main style={{
          flex: 1,
          overflowY: 'auto',
          padding: '24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
        }}>
          <SummaryCards />

          <div style={{ height: '420px', minHeight: '420px', flexShrink: 0 }}>
            <OutageMap />
          </div>

          <div style={{
            display: 'grid',
            gridTemplateColumns: '2fr 1fr',
            gap: '24px',
            flexShrink: 0,
          }}>
            <OutageTimeline />
            <CauseBreakdown />
          </div>

          <CrewStatusTable />

          {/* Bottom padding */}
          <div style={{ height: '24px', flexShrink: 0 }} />
        </main>
      </div>
    </div>
  );
}

export default App;
