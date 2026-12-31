// Replay geometry uses local time and pitch coordinates. Overview seeking,
// recording storage and export always stay on the full recording clock.
'use strict';
const MeterChart=(()=>{
 const left=51,right=13,top=21,bottom=8,accent='#f52952',muted='#646e82';
 const names=new Map();
 const name=n=>{if(!names.has(n))names.set(n,note(n));return names.get(n)};
 const join=(a,b)=>a?.y&&b?.y&&b.time-a.time<.12&&Math.abs(a.y-b.y)<2.6;
 const minSpan=take=>Math.min(take.duration,1);
 const maxSpan=take=>Math.min(take.duration,12);

 function defaultSpan(take,width){
  if(take.duration<=8&&take.segs.length<=3)return take.duration;
  if(!take.spacing){
   const intervals=[];
   for(let i=1;i<take.segs.length;i++){
    const gap=take.segs[i].start-take.segs[i-1].start;
    if(gap>0&&gap<2)intervals.push(gap);
   }
   intervals.sort((a,b)=>a-b);
   take.spacing=intervals[Math.floor(intervals.length*.35)]||.75;
  }
  // Give a typical note room for its name. Short, sparse takes fit in one view.
  const pixels=clamp(29/take.spacing,47,105);
  const seconds=clamp(Math.round(width/pixels),2,8);
  return Math.min(take.duration,take.duration<=seconds*1.25?take.duration:seconds);
 }
 function firstSegment(segs,start){
  let a=0,b=segs.length;
  while(a<b){const m=(a+b)>>1;if(segs[m].end<start)a=m+1;else b=m}
  return a;
 }
 function localRange(take,from,to,old){
  const fs=take.frames;
  let lo=Infinity,hi=-Infinity;
  // A one-frame outlier has no connected path. Don't let it flatten the
  // melody. A real jump followed by a sustained note still expands the range.
  for(let i=from;i<to;i++){
   const f=fs[i];
   if(!f.y||!(join(fs[i-1],f)||join(f,fs[i+1])))continue;
   lo=Math.min(lo,f.y);hi=Math.max(hi,f.y);
  }
  if(!isFinite(lo))return old||take.bounds;
  const mid=Math.round((lo+hi)/2);
  lo=Math.min(mid-6,Math.floor(lo)-2);hi=Math.max(mid+6,Math.ceil(hi)+2);
  if(old&&lo>=old[0]-1&&hi<=old[1]+1&&old[1]-old[0]<hi-lo+6)return old;
  return [lo,hi];
 }
 // Avoid both the drawn polyline and the other labels. Coordinates are in
 // CSS pixels for the app and half-resolution pixels for the MP4 renderer.
 function placeLabels(view,take,active,measure,video=false){
  const {width,height,start,span,X,Y,points}=view;
  const labels=[];
  function place(x,y,n,current){
   const text=name(n),w=measure(text),h=16;
   x=clamp(x,w/2+2,width-w/2-2);
   for(const move of [-17,17,-26,26,-35,35]){
    const cy=y+move;
    if(cy<h/2+1||cy>height-h/2-1)continue;
    if(labels.some(p=>Math.abs(p.x-x)<(p.w+w)/2+4&&Math.abs(p.y-cy)<h+3))continue;
    const l=x-w/2-2,r=x+w/2+2,u=cy-h/2-3,d=cy+h/2+3;
    if(active&&active.x>=l-5&&active.x<=r+5&&active.y>=u-3&&active.y<=d+3)continue;
    let blocked=false;
    for(const p of points){
     if(p.x<l)continue;
     if(p.left>r)break;
     if(p.low<=d&&p.high>=u){blocked=true;break}
    }
    if(!blocked){labels.push({x,y:cy,text,w,h,current});break}
   }
  }
  if(active)place(active.x,active.y,active.n,true);
  for(let i=firstSegment(take.segs,start);i<take.segs.length;i++){
   const s=take.segs[i];
   if(s.start>start+span)break;
   if(active&&s.start-.04<=active.time&&s.end+.04>=active.time)continue;
   // Video pages are stationary. A single held note can span several pages.
   // Anchor its label to the visible portion on each of them.
   const a=video?Math.max(start,s.start):s.start;
   const b=video?Math.min(start+span,s.end):s.end;
   if(b-a<.12-1e-6)continue;
   const x=X((a+b)/2);
   if(x<0||x>width)continue;
   place(x,Y(s.y),s.n,false);
  }
  return labels;
 }
 function layout(take,start,span,width,height,previous=null){
  const fs=take.frames;
  const from=Math.max(0,Music.lower(fs,start)-1);
  const to=Math.min(fs.length,Music.lower(fs,start+span)+1);
  const bounds=localRange(take,from,to,previous);
  const [lo,hi]=bounds,step=height/(hi-lo+1),scale=width/span;
  const X=t=>(t-start)*scale,Y=n=>(hi-n+.5)*step;
  const points=[];
  for(let i=from;i<to;i++){
   const f=fs[i];if(!f.y)continue;
   const x=X(f.time),y=Y(f.y);
   const last=i>from&&join(fs[i-1],f)?points[points.length-1]:null;
   if(!last&&!join(f,fs[i+1]))continue;
   points.push({x,y,linked:!!last,left:last?last.x:x,low:last?Math.min(last.y,y):y,high:last?Math.max(last.y,y):y});
  }
  return {start,span,width,height,bounds,step,scale,X,Y,points};
 }
 function ticks(g,view,total){
  const {start,span,width,height,X,scale}=view;
  const tick=[.05,.1,.2,.5,1,2,5,10,15,30,60].find(v=>v*scale>=(total>=60?51:38))||60;
  const labels=[];
  let end=-Infinity;
  for(let i=Math.ceil((start-1e-7)/tick);i*tick<=start+span+1e-7;i++){
   const sec=+(i*tick).toFixed(2),x=X(sec);
   const text=total<60?sec+'s':time(Math.floor(sec))+(sec%1?String(sec.toFixed(2)).slice(-3).replace(/0$/,''):'');
   const w=g.measureText(text).width;
   g.fillStyle='#11131814';g.fillRect(x,0,1,height);
   if(x-w/2<end+5||x+w/2>width+right-1)continue;
   g.fillStyle=muted;g.fillText(text,x,-11);
   labels.push({x,w,text});end=x+w/2;
  }
  return labels;
 }
 function draw(canvas,take,pos,pitch){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(w<=left+right+48||h<top+bottom+28)return;
  const dpr=Math.min(devicePixelRatio||1,2.5);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
   canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  const width=w-left-right,height=h-top-bottom;
  const span=canvas.span||defaultSpan(take,width);
  const start=clamp(canvas.hold??pos-span*.42,0,take.duration-span);
  const old=canvas.grid;
  const near=old&&old.span===span&&Math.abs(start-old.start)<span*.3;
  const grid=canvas.grid=near&&old.start===start&&old.width===width&&old.height===height?old:
     layout(take,start,span,width,height,near?old.bounds:null);
  const {X,Y,step,bounds:[lo,hi]}=grid;
  const x=X(pos),n=Math.round(pitch),py=clamp(Y(pitch),1,height-1);
  const active=pitch?{x,y:py,n,time:pos}:null;
  const g=canvas.getContext('2d');
  g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
  g.save();g.translate(left,top);
  g.textAlign='center';g.textBaseline='middle';g.font='600 10px sans-serif';
  const keyY=clamp(Y(n),6,height-6);
  grid.keys=[];
  for(let m=lo;m<=hi;m++){
   const y=Y(m),black=[1,3,6,8,10].includes((m%12+12)%12);
   g.fillStyle=m===n?accent:black?'#232730':'#dee4ef';
   g.fillRect(-left,y-step/2,black?13:20,Math.max(1,step-.7));
   if(black){g.fillStyle='#1113180c';g.fillRect(0,y-step/2,width,step)}
   if(m%12===0&&(!active||Math.abs(y-keyY)>=14)&&!grid.keys.some(k=>Math.abs(k.y-y)<14)){
    g.fillStyle=muted;g.fillText(name(m),-17,y);grid.keys.push({n:m,y});
   }
  }
  if(active){
   g.fillStyle='#ff2d5515';g.fillRect(0,clamp(Y(n)-step/2,0,height-step),width,step);
   g.fillStyle=accent;g.fillText(name(n),-17,keyY);grid.keys.push({n,y:keyY});
  }
  grid.ticks=ticks(g,grid,take.duration);
  g.save();g.beginPath();g.rect(0,0,width,height);g.clip();
  g.strokeStyle=accent;g.lineWidth=2.25;g.lineCap=g.lineJoin='round';g.beginPath();
  for(const p of grid.points){if(p.linked)g.lineTo(p.x,p.y);else g.moveTo(p.x,p.y)}
  g.stroke();g.restore();
  g.fillStyle='#192033bd';g.fillRect(x-.7,-2,1.4,height+2);
  g.font='bold 10.5px sans-serif';
  const sizes=canvas.labelSizes??=new Map();
  grid.labels=placeLabels(grid,take,active,text=>{
   if(!sizes.has(text))sizes.set(text,Math.max(22,Math.ceil(g.measureText(text).width)+8));
   return sizes.get(text);
  });
  for(const p of grid.labels){
   g.beginPath();
   if(g.roundRect)g.roundRect(p.x-p.w/2,p.y-8,p.w,16,p.current?8:5);
   else g.rect(p.x-p.w/2,p.y-8,p.w,16);
   g.fillStyle=p.current?accent:'#ffffff';g.fill();
   g.fillStyle=p.current?'#fff':accent;g.fillText(p.text,p.x,p.y+.5);
  }
  if(active){
   g.beginPath();g.arc(x,py,4.6,0,Math.PI*2);g.fillStyle=accent;g.fill();
   g.strokeStyle='#fff';g.lineWidth=2;g.stroke();
  }
  g.restore();
  return grid;
 }
 // Keep the video encoder independent of UI zoom. Its chart is 494 x 454.
 // Slightly overlapping pages keep the current note away from either edge.
 function videoPages(take){
  const width=247,height=227,span=defaultSpan(take,width);
  const distance=take.duration-span,steps=Math.ceil(distance/(span*.75));
  const pages=[];
  let previous=null;
  for(let i=0;i<=steps;i++){
   const start=steps?distance*i/steps:0;
   const view=layout(take,start,span,width,height,previous);
   previous=view.bounds;
   const labels=placeLabels(view,take,null,()=>32,true).map(p=>[p.x*2,p.y*2,p.text]);
   pages.push([start,span,...view.bounds,labels]);
  }
  return pages;
 }
 return {left,right,draw,defaultSpan,minSpan,maxSpan,videoPages,layout,placeLabels};
})();
