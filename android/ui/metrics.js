// Deterministic practice calculations. Pitch values are continuous MIDI notes.
function stableRange(frames){
 const notes=[];
 let group=[];
 function flush(){
  if(group.length<2||group.at(-1).time-group[0].time<.44)return;
  const a=group.map(f=>f.y).sort((x,y)=>x-y);
  const mid=a[Math.floor(a.length/2)];
  if(a[Math.floor(a.length*.9)]-a[Math.floor(a.length*.1)]<.8)
   notes.push(Math.round(mid));
 }
 for(const f of frames){
  if(!f.y||group.length&&(Math.abs(group[0].y-f.y)>.85||f.time-group.at(-1).time>.1)){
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
 let voiced=0,hit=0,sum=0;
 const errors=[],perNote=targets.map(()=>({count:0,hits:0}));
 for(const f of frames){
  if(f.time>seconds||f.time<.12||!f.y)continue;
  const u=f.time/seconds,index=Math.min(targets.length-1,Math.floor(u*targets.length));
  const ref=glide?targets[0]+u*(targets[1]-targets[0]):targets[index];
  const error=100*(f.y-ref);
  voiced++;perNote[index].count++;errors.push(error);sum+=error;
  if(Math.abs(error)<=50){hit++;perNote[index].hits++}
 }
 if(!voiced)return null;
 const mean=sum/voiced;
 const spread=Math.sqrt(errors.reduce((s,x)=>s+(x-mean)**2,0)/voiced);
 const coverage=Math.min(100,Math.round(4*voiced/Math.max(.04,seconds-.12)));
 const score=Math.round(hit/voiced*100);
 return {coverage,score,bias:Math.round(mean),deviation:Math.round(spread),perNote};
}
if(typeof module!=='undefined')module.exports.vocalDrill=vocalDrill;
