// Deterministic practice calculations. Pitch values are continuous MIDI notes.
function stableRange(frames){
 const notes=[];
 let group=[];
 function flush(){
  if(group.length<2||group.at(-1).time-group[0].time+1e-9<.44)return;
  const a=group.map(f=>f.y).sort((x,y)=>x-y);
  const mid=a[Math.floor(a.length/2)];
  if(a[Math.floor(a.length*.9)]-a[Math.floor(a.length*.1)]<.8)
   notes.push(Math.round(mid));
 }
 for(const f of frames){
  if(!f.y||group.length&&(Math.abs(group[0].y-f.y)>.85||f.time-group.at(-1).time>.1+1e-9)){
   flush();group=[];
  }
  if(f.y)group.push(f);
 }
 flush();
 return notes.length?{low:Math.min(...notes),high:Math.max(...notes),count:new Set(notes).size}:null;
}
function fitKey(blocks,range,shift){
 let cost=0,total=0,outside=0;
 const issues=[];
 for(const b of blocks){
  const n=b.n+shift,dist=Math.max(range.low-n,n-range.high,0),duration=b.end-b.start;
  total+=duration;
  if(dist>0){
   cost+=duration*(1+dist**2);outside+=duration;
   issues.push({n,at:b.start,dist});
  }
 }
 return {shift,issues,cost,percent:total?Math.round((1-outside/total)*100):null};
}
function bestKey(blocks,range){
 let best=fitKey(blocks,range,0);
 for(let i=1;i<=12;i++)for(const shift of [-i,i]){
  const candidate=fitKey(blocks,range,shift);
  if(candidate.cost<best.cost)best=candidate;
 }
 return best;
}
if(typeof module!=='undefined')module.exports={stableRange,fitKey,bestKey};

function vocalDrill(frames,targets,seconds,glide=false){
 // Microphone timestamps mark the end of a read (normally 640 samples at
 // 16 kHz). A short read, silence or a gap must never count as a whole beat.
 let covered=0,scored=0,hits=0,sum=0,squares=0,previous=0;
 const perNote=targets.map(()=>({count:0,hits:0}));
 for(const f of frames){
  const start=Math.max(previous,f.time-(f.duration??.04)),end=Math.min(seconds,f.time);
  previous=Math.max(previous,end);
  const dt=end-start;
  if(!f.y||dt<1e-9)continue;
  covered+=dt;
  if(end+1e-9<.12)continue; // Allow for pitch acquisition at the attack.
  const index=Math.min(targets.length-1,Math.floor((start+dt/2)/seconds*targets.length));
  const ref=glide?targets[0]+end/seconds*(targets[1]-targets[0]):targets[index];
  const error=100*(f.y-ref);
  scored+=dt;perNote[index].count++;sum+=error*dt;squares+=error*error*dt;
  if(Math.abs(error)<=50){hits+=dt;perNote[index].hits++}
 }
 if(!scored)return null;
 const mean=sum/scored;
 const spread=Math.sqrt(Math.max(0,squares/scored-mean*mean));
 const coverage=Math.min(100,Math.round(100*covered/seconds));
 const score=Math.round(100*hits/scored);
 return {coverage,score,bias:Math.round(mean),deviation:Math.round(spread),perNote};
}
if(typeof module!=='undefined')module.exports.vocalDrill=vocalDrill;
