import { psegState, fetchPseg } from '../../src/ingest/pseg.ts';
import { conedDirectory, fetchConed } from '../../src/ingest/coned.ts';
const t0=Date.now();
const st = await psegState(); console.log(st);
const p = await fetchPseg(st); console.log('pseg', p.custOut, p.nOutages, 'points', p.points.length, 'sum', p.points.reduce((a,b)=>a+b.cust,0), 'clusters', p.clusters.length, 'areas', p.areas.length, Date.now()-t0);
console.log(p.points.slice(0,2));
const d = await conedDirectory(); const c = await fetchConed(d);
console.log('coned', c.custOut, c.nOutages, 'points', c.points.length, 'sum', c.points.reduce((a,b)=>a+b.cust,0), 'clusters', c.clusters.length, c.clusters.reduce((a,b)=>a+b.cust,0), 'areas', c.areas.length, Date.now()-t0);
console.log(c.areas.slice(0,3));
