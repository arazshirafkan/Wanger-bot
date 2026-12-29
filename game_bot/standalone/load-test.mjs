import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const origin=(process.env.LOAD_API_ORIGIN||'').replace(/\/$/,'');
const cookie=process.env.LOAD_SESSION_COOKIE||'';
const room=process.env.LOAD_ROOM_ID||'';
const total=Number(process.env.LOAD_REQUESTS||1000);
const concurrency=Number(process.env.LOAD_CONCURRENCY||25);
const timeout=Number(process.env.LOAD_TIMEOUT_MS||10000);
if(!/^https?:\/\//.test(origin)) throw new Error('LOAD_API_ORIGIN must be an HTTP(S) origin.');
if(!cookie || !room) throw new Error('LOAD_SESSION_COOKIE and LOAD_ROOM_ID are required.');
if(!Number.isInteger(total)||total<1||total>100000) throw new Error('LOAD_REQUESTS must be 1..100000.');
if(!Number.isInteger(concurrency)||concurrency<1||concurrency>250) throw new Error('LOAD_CONCURRENCY must be 1..250.');

const endpoint=origin+'/api/getState';
const latencies=[];
const failures=[];
let next=0;
const start=performance.now();
async function worker(){
  while(true){
    const index=next++;
    if(index>=total) return;
    const began=performance.now();
    try{
      const response=await fetch(endpoint,{
        method:'POST',
        headers:{'content-type':'application/json','origin':origin,'cookie':cookie},
        body:JSON.stringify({room,since:0}),
        signal:AbortSignal.timeout(timeout)
      });
      const elapsed=performance.now()-began;
      latencies.push(elapsed);
      if(!response.ok) failures.push({index,status:response.status});
      await response.arrayBuffer();
    }catch(error){failures.push({index,error:error.name||'REQUEST_FAILED'});}
  }
}
await Promise.all(Array.from({length:Math.min(concurrency,total)},worker));
const duration=(performance.now()-start)/1000;
latencies.sort((a,b)=>a-b);
const percentile=(p)=>latencies.length?Number(latencies[Math.min(latencies.length-1,Math.ceil(latencies.length*p)-1)].toFixed(1)):null;
const report={
  total,
  concurrency,
  durationSeconds:Number(duration.toFixed(2)),
  requestsPerSecond:Number((total/duration).toFixed(1)),
  p50Ms:percentile(.50),
  p95Ms:percentile(.95),
  p99Ms:percentile(.99),
  maxMs:latencies.length?Number(latencies.at(-1).toFixed(1)):null,
  failures:failures.length
};
console.log(JSON.stringify(report,null,2));
assert.equal(failures.length,0,'load test must not produce HTTP or network failures');
