// Regression case: 10 minutes, a note every 160 ms, rests, and a few
// isolated octave errors. Exercise the same chart code that ships in the APK.
async()=>{
 const check=(ok,why)=>{if(!ok)throw Error(why)};
 const dense=(duration,stride)=>{
  const frames=Array.from({length:duration*25},(_,i)=>{
   const k=Math.floor(i/stride);
   let y=58+Math.round(Math.sin(k*.97)*5)+Math.sin(i*.42)*.18;
   if(k%20===13)y=0;
   if(i===1200)y=91;
   if(i===1400)y=37;
   return Object.freeze({time:(i+1)*.04,y});
  });
  return {duration,at:Date.now(),frames:Object.freeze(frames),samples:duration*16000,chunks:[]};
 };
 const pairs=(list,test,why)=>{
  for(let i=0;i<list.length;i++)for(const b of list.slice(i+1))check(test(list[i],b),why);
 };
 const big=dense(600,4);
 meterReplayPanel(big);
 const cv=$('mrChart');
 check(big.segs.length>3000,'lost four-frame notes');
 for(const [w,h] of [[230,100],[260,140],[310,190],[530,200]]){
  cv.style.width=w+'px';cv.style.height=h+'px';
  cv.grid=null;
  for(const t of [0,.05,.34,1.6,23.2,47.99,48.04,53.6,56.04,121.8,321.2,597.9,599.8,600]){
   meterPos=t;drawMeterReplay();
   const g=cv.grid;
   check(g.start<=t+1e-6&&g.start+g.span>=t-1e-6,'playhead outside view');
   check(g.span<=5&&g.points.length<135,'entire recording compressed onto one screen');
   check(g.step>3.5&&g.bounds[0]>38&&g.bounds[1]<90,'outlier flattened the local melody');
   check(g.labels.length>=2&&g.labels.filter(p=>p.current).length<=1,'missing or duplicated labels');
   pairs(g.labels,(a,b)=>Math.abs(a.x-b.x)>=(a.w+b.w)/2+3||Math.abs(a.y-b.y)>=18,'overlapping notes');
   pairs(g.keys,(a,b)=>Math.abs(a.y-b.y)>=14,'overlapping key names');
   pairs(g.ticks,(a,b)=>Math.abs(a.x-b.x)>=(a.w+b.w)/2+4,'overlapping time labels');
   for(const p of g.labels){
    check(p.x>=p.w/2&&p.x+p.w/2<=g.width&&p.y>=8&&p.y+8<=g.height,'clipped name');
    check(!g.points.some(q=>q.x>=p.x-p.w/2&&q.left<=p.x+p.w/2&&q.low<=p.y+9&&q.high>=p.y-9),'name covers curve');
   }
  }
 }
 const pages=MeterChart.videoPages(big);
 check(pages.length>100&&pages[0][0]===0,'missing video pages');
 let end=0;
 for(const [start,span,lo,hi,labels] of pages){
  check((!end||start<end)&&start+span>end&&span<=4,'gap in video');
  check(hi-lo<30&&hi>lo&&labels.length>=2,'unreadable video pitch scale');
  for(const [x,y,name] of labels)check(x>=32&&x<=494-32&&y>=17&&y<=454-17&&name,'clipped video label');
  pairs(labels,(a,b)=>Math.abs(a[0]-b[0])>=64||Math.abs(a[1]-b[1])>=36,'overlapping video labels');
  end=start+span;
 }
 check(Math.abs(end-big.duration)<1e-6,'video missing ending');
 // A sustained high note must still change the pitch scale. Silence has no note.
 const jump=dense(1,6);
 jump.frames=jump.frames.map((f,i)=>({...f,y:i>15?86:48}));
 meterReplayPanel(jump);drawMeterReplay();
 const limits=$('mrChart').grid.bounds;
 check(limits[0]<=48&&limits[1]>=86,'sustained high note was lost');
 jump.frames=jump.frames.map(f=>({...f,y:0}));
 meterReplayPanel({...jump,bounds:null,segs:null});drawMeterReplay();
 check(!$('mrChart').grid.labels.length&&$('mrNote').textContent==='—','labels during silence');
 check($('mrIn').disabled&&$('mrOut').disabled,'zoom out of bounds on short take');
 // Leave a real chart for mouse, touch and keyboard checks in ui.py.
 const take=dense(95,6);
 take.chunks=[new Int16Array(take.samples)];
 meterReplayPanel(take);drawMeterReplay();
 check($('mrChart').grid.span===2,'dense automatic time scale');
}
