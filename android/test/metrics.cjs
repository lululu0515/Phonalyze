const assert=require('node:assert/strict');
const {stableRange,bestKey,fitKey}=require('../ui/metrics.js');
const frames=[45,50,59].flatMap((n,i)=>Array.from({length:24},(_,j)=>({time:i+j*.04,y:n+.1*Math.sin(j)})));
assert.deepEqual(stableRange(frames),{low:45,high:59,count:3});
assert.equal(stableRange(frames.slice(0,6)),null);
assert.equal(stableRange([{time:0,y:80},{time:3,y:80}]),null);
const blocks=[52,56,64,67].map((n,i)=>({n,start:i,end:i+1}));
assert.equal(bestKey(blocks,{low:49,high:64}).shift,-3);
assert.equal(bestKey(blocks,{low:30,high:70}).shift,0);
assert.equal(fitKey(blocks,{low:52,high:65},0).percent,75);
assert.equal(bestKey([],{low:52,high:65}).percent,null);
// Identical 440 ms spans must survive floating point rounding at any position.
for(const start of [0,1,13.12]){
 const steady=Array.from({length:12},(_,i)=>({time:start+i*.04,y:57}));
 assert.equal(stableRange(steady).low,57);
 assert.equal(stableRange(steady.slice(1)),null);
}
console.log('Range and transposition checks passed');
const {vocalDrill}=require('../ui/metrics.js');
const held=(n,len)=>Array.from({length:len*25},(_,j)=>({time:(j+1)/25,y:n}));
assert.equal(vocalDrill([], [60],6),null);
assert.equal(vocalDrill(held(60,6),[60],6).score,100);
assert.equal(vocalDrill(held(61,6),[60],6).score,0);
assert.equal(vocalDrill(held(60.1,6),[60],6).bias,10);
assert.equal(vocalDrill(held(60,6),[60],6).deviation,0);
assert.equal(vocalDrill(held(60,4).map(f=>({...f,y:f.y+5*f.time/4})),[60,65],4,true).score,100);
// A frame describes the samples ending at its timestamp, not a full second.
assert.equal(vocalDrill([{time:1,y:60}],[60],6).coverage,1);
assert.equal(vocalDrill(held(60,3),[60],6).coverage,50);
assert.equal(vocalDrill(held(60,6),[60],6).coverage,100);
assert.equal(vocalDrill(held(60,6).map((f,i)=>i%2?f:{...f,y:0}),[60],6).coverage,50);
assert.equal(vocalDrill(held(60,3).map(f=>({...f,duration:.02})),[60],6).coverage,25);
const steps=[60,62,64].flatMap((n,i)=>held(n,1).map(f=>({...f,time:f.time+i})));
assert.equal(vocalDrill(steps,[60,62,64],3).score,100);
assert.equal(vocalDrill(steps,[60,62,64],3).perNote[2].count,25);
console.log('Pitch training checks passed');
