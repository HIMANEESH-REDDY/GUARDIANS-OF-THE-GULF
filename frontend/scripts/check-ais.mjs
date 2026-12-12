// Actual network smoke check. No credentials, frontend dependencies, or synthetic fallback.
import {OpenWatersAdapter} from '../src/data/live.ts';
const adapter = new OpenWatersAdapter([5,72,15,82]);
try {
  const snap = await adapter.getSnapshot();
  const status = await adapter.getStatus();
  const recent = snap.vessels.filter(v => Date.now() - Date.parse(v.observedAt) <= 30*60_000).length;
  console.log(JSON.stringify({provider:status.source,transport:status.mode,receivedAt:status.receivedAt,validObservations:snap.vessels.length,recentObservations:recent,latestObservedAt:snap.latestObservedAt},null,2));
  if (!recent) { console.error('API reachable, but no recent AIS observations in the selected region. Live data gate not passed.'); process.exitCode=2; }
  else console.log('PASS: actual REST response contains recent timestamped observations. SSE and browser rendering are separate checks.');
} catch (error) {
  console.error('FAIL: actual AIS REST request failed:',error.message,error.cause?.code ?? ''); process.exitCode=1;
}
