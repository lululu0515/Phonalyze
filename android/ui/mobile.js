'use strict';
const $=id=>document.getElementById(id),send=(cmd,data={})=>Phone.send(JSON.stringify({cmd,...data}));
const clamp=Music.clamp,note=n=>Music.note(n,{}),time=t=>Music.time(t,false),esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ui=(id,val)=>{const el=$(id);if(el.textContent!==val)el.textContent=val}, toggle=(el,on)=>el.classList.toggle('active',on);
const item=(title,sub,action,active=false)=>`<button class="list ${active?'active':''}" onclick="${esc(action)}"><div class="grow">${esc(title)}<small>${esc(sub)}</small></div>${active?'✓':'›'}</button>`;
const demo={id:'demo',name:'暮色回声',mode:1,parent:''};
const entries=()=>JSON.parse(Phone.list()).sort((a,b)=>b.at-a.at);
let song=demo,track,lines=[],stem='mix',page=0,t=0,a=-1,b=-1,speed=1,shift=0,run=false,showScores=false,span=6,drag=false,ready=false;
let ctx,mic='',live=[],detector,buf=new Float32Array(2048),session=0,asset,hideTimer,job;
const addons=[];
function toast(message){
 if($('sheet').open)$('sheet').append($('toast'));else document.body.append($('toast'));
 $('toast').hidden=false;ui('toast',message);clearTimeout(hideTimer);hideTimer=setTimeout(()=>$('toast').hidden=true,3000);
}
function panel(name,html){
 ui('heading',name);$('options').innerHTML=html;
 if(!$('sheet').open)$('sheet').showModal();$('sheet').scrollTop=0;$('options').scrollTop=0;
}
function closeSheet(){$('sheet').close()}
function back(){if($('sheet').open)closeSheet();else if(mic)stopMic();else if(page)go(0);else Phone.hide()}
function background(){stopMeterPlay(true);if(live.length)stopMic();addons.forEach(x=>x.background?.())}
function go(n){
 stopMeterPlay();
 if(mic)stopMic();
 if(n===2&&!track)return toast('正在加载歌曲');
 page=n;
 document.querySelectorAll('main>section').forEach((el,i)=>el.hidden=i!==n);
 document.querySelectorAll('nav button').forEach((el,i)=>toggle(el,i===n));
 if(n===1)libraryPage();
 if(n===2){
  $('practice').innerHTML=practicePage();
  setArt($('practiceCover'));
 }
 if(n===3)profilePage();
 document.querySelector('main').scrollTop=0;resize();animateChart();
}
function resize(){document.body.classList.toggle('wide',!page&&innerWidth>innerHeight&&innerHeight<600);draw()}
window.addEventListener('resize',resize);
function boot(){
 if(ready)return;ready=true;initViews();
 const paths=['M3 12h3m0-5v10m4-14v18m4-15v12m4-9v6m1-3h2','M4 4v16M9 4v16M14 5l6 14','M8 5a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0zM4 10a8 8 0 0 0 16 0M12 18v4','M8 7a4 4 0 1 1 8 0a4 4 0 1 1-8 0M4 21a8 7 0 0 1 16 0'];
 document.querySelector('nav').innerHTML=['分析','曲库','练习','我的'].map((v,i)=>`<button onclick="go(${i})"><svg viewBox="0 0 24 24"><path d="${paths[i]}"/></svg>${v}</button>`).join('');
 go(0);choose(localStorage.last||'demo');
 setInterval(()=>{if(!document.hidden)pollPlayer()},110);
 document.addEventListener('visibilitychange',()=>{
  resetClock();
  if(!document.hidden)pollPlayer();
 });
 $('sheet').addEventListener('close',()=>{draw();animateChart()});
}
const modes=['干声分析','快速分离','AI 人声分离'];
function shared(){importPanel('shared')}
function importPanel(kind='song'){
 panel(kind==='take'?'导入我的演唱':kind==='shared'?'接收分享的歌曲':'导入音频或视频',
 '<p>选择分析方式，再从手机中选择文件。</p>'+
 [1,2,0].map(i=>choice(['mic','signal','ai'][i],modes[i],['清唱或独奏，保留原音', '无需模型，适合快速试听',Phone.model()?'已安装模型，适合带伴奏的歌曲':'下载或导入 Voc_FT 模型'][i],`pick('${kind}',${i})`)).join('')+'<p class="privacy">最长 8 分钟 · 单个文件不超过 512 MB</p>');
}
function pick(kind,how){
 if(mic)return toast('请先结束录音');
 closeSheet();
 if(how===2&&!Phone.model()){modelPanel(kind);return}
 Phone.pick(kind,how,song.id);
}
function working(on){
 clearInterval(job);$('busy').hidden=!on;
 const update=()=>{$('busy').firstChild.textContent=Phone.progress()?'本机分析 '+Phone.progress()+'%  ':'正在读取文件  '};
 if(on){update();job=setInterval(update,500)}
}

function imported(x){if(x.parent)addons.forEach(z=>z.imported?.(x));else choose(x.id)}
async function binary(id,file){const res=await fetch(id+'/'+file);return res.ok?res.arrayBuffer():null}
async function readTrack(meta){
 if(meta.id==='demo'){
  const d=createDemo();return {frames:d.frames,duration:d.duration,hop:d.hop,bpm:75,keys:[{start:0,name:'A 小调'}],words:Ly.practice};
 }
 const d=await (await fetch(meta.id+'/pitch.json')).json();
 d.keys=Tonality.identify(d.chroma);delete d.chroma;
 const bytes=await binary(meta.id,'tempo.bin');d.bpm=bytes?detectTempo(new Float32Array(bytes),4410)?.bpm:null;
 const tag=await binary(meta.id,'id3.bin');
 if(tag){const info=readId3(tag);d.cover=info.cover;d.words=info.embedded}
 return d;
}
async function choose(id){
 if(mic)return toast('请先结束录音');
 const turn=++session,next=entries().find(x=>x.id===id&&!x.parent)||demo;
 if(mic)stopMic();
 send('pause');closeSheet();
 try{
  const data=await readTrack(next);if(turn!==session)return;
  Music.prepare(data,{smoothing:1,cutoff:55,tuning:440,minConfidence:+$('limit').value});
  song=next;track=data;t=0;run=false;stem='mix';speed=1;shift=0;setLoop(-1,-1);params();localStorage.last=song.id;
  addons.forEach(x=>x.changed?.());go(0);
  if(asset)URL.revokeObjectURL(asset);
  asset=track.cover?URL.createObjectURL(track.cover):null;
  setArt($('cover'));updatePlay();
  ui('song',titleOf(song));ui('end',time(track.duration));$('seek').max=track.duration;
  stems();openTrack(false);lines=[];await reloadLyrics();draw();
 }catch(e){toast('加载失败 · '+e.message);if(next.id!=='demo')choose('demo')}
}
async function reloadLyrics(){
 const current=song.id,raw=await binary(current,'words.txt');if(current!==song.id)return;
 try{
  const text=raw?Ly.decode(raw):track.words||'';
  lines=Ly.parse(text).lines;track.approx=false;
  if(text&&!lines.length){lines=Ly.parse(Ly.distribute(text,track.duration)).lines;track.approx=true}
 }catch(e){lines=[];toast('歌词无法解析')}
 draw();
}
function stems(){
 const data=song.mode?[['mix','原曲'],['voice',song.id==='demo'?'旋律':'人声'],['back','伴奏']]:[['mix','原曲']];
 for(const x of addons)x.stems?.(data);
 $('stems').innerHTML=data.map(([k,name])=>`<button class="${stem===k?'active':''}" onclick="switchStem('${k}')">${name}</button>`).join('');
}
function switchStem(k){if(mic)return;stem=k;stems();openTrack(run);setLoop(a,b)}
function openTrack(playing){
 resetClock();
 const spec={id:song.id,stem,title:song.name,ms:Math.round(t*1000),run:playing};
 addons.forEach(x=>x.open?.(spec));send('open',spec);pollPlayer();
}
const playbackClock=new AudioClock();
let epoch=0,raf=0;
function resetClock(){epoch++;playbackClock.reset();cancelAnimationFrame(raf);raf=0}
function pollPlayer(){send('state',{sent:performance.now(),epoch})}
function play(){
 if(mic)return stopMic();
 resetClock();
 if(run)send('pause');
 else{if(t>=track.duration-.06)jump(0);send('play')}
 pollPlayer();
}
function animateChart(){
 if(raf||!track||!run||!playbackClock.valid||page||document.hidden||$('sheet').open||drag)return;
 raf=requestAnimationFrame(()=>{
  raf=0;
  if(!run||drag||page||document.hidden||$('sheet').open)return;
  const now=performance.now();
  let position=playbackClock.read(now);
  if(a>=0&&b>a)position=Math.min(position,b);
  t=clamp(position,0,track.duration);
  draw(true);
  if(now-playbackClock.at<450)animateChart();
 });
}
function state(ms,playing,sent=0,reply=epoch){
 if(!track||drag||reply!==epoch)return;
 const now=performance.now();
 if(sent&&now-sent>350)return;
 addons.forEach(x=>x.tick?.(ms,playing));
 let pos=ms/1000;
 for(const x of addons)pos=x.position?.(pos)??pos;
 const changed=run!==playing;
 run=playing;
 if(changed)updatePlay();
 if(page===1&&(changed||Math.floor(t)!==Math.floor(pos)))miniStatus(pos);
 if(!run){
  playbackClock.reset();
  if(changed||t!==pos){t=pos;draw()}
  return;
 }
 // The midpoint approximates when the native thread sampled playback.
 playbackClock.sync(pos,speed,sent?(sent+now)/2:now);
 if(page||$('sheet').open)t=pos;
 animateChart();
}
function jump(v){
 if(mic)stopMic();
 t=clamp(v,0,track.duration);
 if(a>=0&&b>a&&(t<a||t>=b))setLoop(-1,-1);
 let ms=t*1000;for(const x of addons)ms=x.seek?.(ms)??ms;
 resetClock();send('seek',{ms:Math.round(ms)});draw();
}
function setLoop(x,y){
 a=x;b=y;ui('loop',a<0?'A·B':b<0?'设 B':'取消');toggle($('loop'),a>=0);
 const delay=stem==='mine'?offset():0;
 send('range',{a:x<0?-1:Math.round(Math.max(0,x-delay)*1000),b:y<0?-1:Math.round((y-delay)*1000)});
}
function ab(){
 if(a<0){setLoop(t,-1);toast('起点 '+time(t)+'，请在终点设置 B')}
 else if(b>a)setLoop(-1,-1);
 else if(t-a>.35){setLoop(a,t);jump(a)}else toast('终点应晚于起点 0.35 秒以上')
}
function params(){resetClock();send('speed',{speed,pitch:stem==='mine'?1:Math.pow(2,shift/12)});ui('speed',speed+'×');draw()}
function speedPanel(){
 panel('播放速度','<p>调整速度，保留当前音高。</p><div class="rate-row">'+
  [.5,.75,1,1.25,1.5].map(v=>`<button class="${v===speed?'active':''}" onclick="speed=${v};params();closeSheet()">${v}×</button>`).join('')+'</div>');
}
function lyricsPanel(){
 const active=Ly.activeIndex(lines,t*1000,true);
 panel('同步歌词',choice('up','导入歌词',track.approx?'当前为纯文本估时':'支持 LRC、SRT 和纯文本',"pick('lyrics',0)")+
 lines.map((x,i)=>`<button class="lyric-row ${i===active?'active':''}" onclick="jump(${x.start/1000});closeSheet()"><time>${time(x.start/1000)}</time><span>${esc(x.text)}</span></button>`).join(''));
 const row=$('options').querySelector('.lyric-row.active');
 if(row)row.scrollIntoView({block:'center'});
}
function tools(){
 if(mic)return toast('请先结束录音');
 const actions=[
  ['list','同步歌词','lyricsPanel()'],['clock','播放速度','speedPanel()'],['data','音域统计','stats()'],
  ['tune','升降调','fitPanel()'],['lines','逐句练习','lessons()'],['mic','跟唱复盘','duets()']
 ];
 panel('歌曲工具','<div class="tools-grid">'+actions.map(([icon,text,action])=>
  `<button onclick="${action}">${iconFor(icon)}${text}</button>`).join('')+'</div>'+
  choice('signal','麦克风灵敏度',`当前 ${micSens}% · ${sensHint(micSens)}`,'sensitivityPanel()')+
  (lastMeter?choice('play','回放上次测音',`${lastMeter.duration.toFixed(1)} s · ${meterRangeText(lastMeter.frames)}`,'meterReplayPanel()'):'')+
  choice('down','导出音频','保存原曲、分轨或当前演唱','exportsPanel()')+
  (song.id==='demo'?'':'<button class="danger remove" onclick="deleteSong()">从曲库删除</button>'));
}
let micSens=clamp(Number(localStorage.micSens??45),0,100),micGateOpen=false,micDb=-90,micLevel=0;
const gateDbFor=s=>-19-(s/100)*33; // 0%: -19 dBFS (strict), 45% default: -33.9 dBFS, 100%: -52 dBFS
const sensHint=s=>s>=65?'高 · 适合安静环境轻唱':s<=30?'低 · 强抗噪适合嘈杂环境':'均衡 · 过滤底噪与轻响';
function setMicSens(v,syncPanel=false){
 micSens=clamp(Math.round(Number(v)||0),0,100);
 localStorage.micSens=String(micSens);
 const sl=$('sens');if(sl){sl.value=micSens;sl.style.setProperty('--level',micSens+'%')}
 ui('sensVal',micSens+'%');
 if(syncPanel){
  const ps=$('panelSens'),pv=$('panelSensVal'),pd=$('panelSensGate');
  if(ps){ps.value=micSens;ps.style.setProperty('--level',micSens+'%')}
  if(pv)pv.textContent=micSens+'%';
  if(pd)pd.textContent=`门限 ${gateDbFor(micSens).toFixed(0)} dBFS · ${sensHint(micSens)}`;
 }
}
function sensitivityPanel(){
 const cur=gateDbFor(micSens).toFixed(0);
 panel('麦克风灵敏度',
  `<article><strong id="panelSensVal">${micSens}%</strong><p id="panelSensGate">门限 ${cur} dBFS · ${sensHint(micSens)}</p>
  <input id="panelSens" style="width:100%;--level:${micSens}%" type="range" min="0" max="100" value="${micSens}" oninput="setMicSens(this.value,true)"></article>
  <div class="rate-row">${[[20,'抗噪 20%'],[45,'默认 45%'],[70,'轻唱 70%']].map(([v,label])=>
   `<button class="${micSens===v?'active':''}" onclick="setMicSens(${v},true);sensitivityPanel()">${label}</button>`).join('')}</div>
  <p class="privacy">数值越低，需要越大的声音才会被识别；实时测音和跟唱时也可直接在底部滑块调整。</p>`);
}
function deleteSong(){panel('确定删除这首歌？',item('删除','本机分析和关联录音将被删除，原文件不受影响','erase()'))}
function erase(){const id=song.id;localStorage.removeItem('star:'+id);send('pause');for(const x of entries())if(x.id===id||x.parent===id)Phone.remove(x.id);choose('demo')}
function stats(){
 const bins=new Map();
 for(const {n,end,start} of track.notes)bins.set(n,(bins.get(n)||0)+end-start);
 const rows=Array.from(bins.keys()).sort((x,y)=>x-y),peak=Math.max(...bins.values());
 const main=rows.find(n=>bins.get(n)===peak);
 const metric=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
 panel('音域与分布',rows.length?`<article class="score-board">
  ${metric('最低音',note(rows[0]))}${metric('最常唱',note(main))}${metric('最高音',note(rows.at(-1)))}</article>
  <p class="privacy">原调跨度 ${rows.at(-1)-rows[0]} 个半音 · 最低置信度 ${$('limit').value}%</p>`+
  keys()+'<h3>各音高时长</h3>'+bars(rows,bins,peak):'<p>当前阈值下没有稳定音符</p>'+keys());
}
function bars(rows,bins,peak){
 return rows.map(n=>`<div class="row pitch-bin"><small>${note(n)}</small><div class="grow">
  <div class="bar" style="width:${100*bins.get(n)/peak}%"></div></div><small>${bins.get(n).toFixed(1)} s</small></div>`).join('');
}
function keys(){return '<h3>调性与转调</h3>'+ (track.keys.map(k=>item(k.name,time(k.start),`jump(${k.start});closeSheet()`)).join('')||'<p>证据不足，未确定调性</p>')}
$('label').addEventListener('click',()=>{
 showScores=!showScores;
 $('label').setAttribute('aria-pressed',String(showScores));
 toggle($('label'),showScores);
 draw();
});
$('limit').oninput=e=>{ui('pct',e.target.value+'%');e.target.style.setProperty('--level',e.target.value+'%');Music.filterBlocks(track,+e.target.value);draw()};
$('sens').oninput=e=>setMicSens(e.target.value);
setMicSens(micSens);
$('seek').oninput=e=>jump(+e.target.value);
$('seek').onpointerdown=()=>drag=true;
$('seek').onlostpointercapture=()=>{drag=false;pollPlayer()};

function tone(n,d=.65,delay=0){
 ctx??=new AudioContext();ctx.resume();
 const o=ctx.createOscillator(),g=ctx.createGain(),at=ctx.currentTime+delay;
 o.type='triangle';o.frequency.value=440*2**((n-69)/12);
 g.gain.setValueAtTime(.001,at);g.gain.linearRampToValueAtTime(.27,at+.014);g.gain.exponentialRampToValueAtTime(.001,at+d);
 o.connect(g).connect(ctx.destination);o.start(at);o.stop(at+d+.01);
}
let pressed=0,grid,lastReadout=-Infinity;
let chartWidth=0,chartHeight=0,palette=null;
const canvas=$('chart'),c=canvas.getContext('2d');
function draw(animated=false){
 if(!track||page)return;
 if(animated!==true||!chartWidth){chartWidth=canvas.clientWidth;chartHeight=canvas.clientHeight}
 const w=chartWidth,h=chartHeight;if(!w||!h)return;
 const scale=Math.min(devicePixelRatio,2.5,Math.sqrt(1350000/(w*h)));
 if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);c.setTransform(scale,0,0,scale,0,0)}
 c.clearRect(0,0,w,h);
 if(!palette){
  const css=getComputedStyle(document.body);
  palette={};
  for(const key of ['ink','accent','second','soft','line','key-black','key-white','tag-bg','playhead-ring'])
   palette[key]=css.getPropertyValue('--'+key).trim();
  palette['key-black']||='#11152a';
  palette['key-white']||='#e4e7f7';
  palette['tag-bg']||='#101526ed';
  palette['playhead-ring']||=palette.ink;
 }
 const {accent,second,soft:muted}=palette;
 const solo=mic&&mic!=='take';
 const liveNow=solo&&lastMicAt?lastMicTime+clamp((performance.now()-lastMicAt)/1000,0,0.06):solo?(live.at(-1)?.time||0):t;
 const now=liveNow;

 const frame=mic?live.at(-1):stem==='mine'?Music.at(take,mine(t)):Music.at(track,t);
 const rawValue=mic?frame?.y:frame?.y&&frame.y+(stem==='mine'?0:shift);
 const value=mic?smoothDot(rawValue,animated===true):rawValue;
 if(animated!==true||performance.now()-lastReadout>=(mic?90:48)){
 lastReadout=performance.now();
 const key=track.keys.filter(k=>k.start<=t).at(-1);
 ui('info',[song.id==='demo'?'示例':modes[song.mode],key?.name,track.bpm&&track.bpm+' BPM',shift&&((shift>0?'+':'')+shift+' ♫')].filter(Boolean).join(' · '));
 // Hysteresis prevents borderline notes (e.g. +49.8ct / +50.2ct) from flickering during live mic
 let displayMidi=value?Math.round(value):0;
 if(mic&&value&&shownNote&&Math.abs(value-shownNote)<0.58)displayMidi=shownNote;
 shownNote=displayMidi;
 ui('note',note(displayMidi));ui('freq',value?(440*2**((value-69)/12)).toFixed(1)+' Hz':'— Hz');
 ui('cents',value?((value>=displayMidi?'+':'')+Math.round((value-displayMidi)*100)+' ct'):'— ct');
 const lyric=lines[Ly.activeIndex(lines,t*1000)];
 const html=mic==='range'?'保持长音，再逐个换音':solo?'对着麦克风唱一个长音':lyric?lyric.words.length?lyric.words.map(x=>x.start<=t*1000?'<b>'+esc(x.text)+'</b>':esc(x.text)).join(''):'<b>'+esc(lyric.text)+'</b>':lines.length?'···':'＋ 导入歌词';
 if(mic!=='drill'&&(mic!=='range'||live.length<6)&&$('lyric').innerHTML!==html)$('lyric').innerHTML=html;
 ui('elapsed',time(t));$('seek').value=t;$('seek').style.setProperty('--level',100*t/track.duration+'%');
 }
 const at=solo?span*.86:Math.min(span*.42,now);
 const left=now-at,edge=50,px=(w-edge)/span,X=s=>edge+(s-left)*px;
 let low=solo?45:track.low+shift,high=solo?80:track.high+shift;
 if(!isFinite(low)){low=48;high=72}
 if(take&&!solo&&isFinite(take.low)){low=Math.min(low,take.low);high=Math.max(high,take.high)}
 if(solo&&value){low=Math.min(low,Math.floor(value));high=Math.max(high,Math.ceil(value))}
 low-=2;high+=2;const step=(h-18)/(high-low+1),Y=n=>18+(high-n+.5)*step;
 grid={high,step,px};
 c.font='10px sans-serif';c.textAlign='center';c.textBaseline='middle';
 for(let n=low;n<=high;n++){
  const y=Y(n),black=[1,3,6,8,10].includes(n%12),active=pressed===n||!pressed&&Math.round(value)===n;
  c.fillStyle=active?accent:black?palette['key-black']:palette['key-white'];c.fillRect(0,y-step/2,black?17:27,Math.max(1,step-.65));
  c.fillStyle=active?accent:muted;
  if(active||n%12===0&&(!value||Math.abs(value-n)*step>13))c.fillText(note(n),38,y);
  c.globalAlpha=active?.14:black?.055:.0;c.fillRect(edge,y-step/2,w-edge,step-.4);c.globalAlpha=1;
 }
 c.save();c.beginPath();c.rect(edge,0,w-edge,h);c.clip();
 for(let s=Math.ceil(left);s<=left+span;s++){
  if(s<0||span>9&&s%2)continue;
  c.fillStyle=muted;c.fillText(time(s),X(s),9);c.fillStyle=palette.line;c.fillRect(X(s),18,1,h);
 }
 const markers=[];
 if(!solo){
  let first=0,last=track.notes.length;
  while(first<last){
   const mid=(first+last)>>1;
   if(track.notes[mid].end<left)first=mid+1;else last=mid;
  }
  for(let i=first;i<track.notes.length;i++){
   const block=track.notes[i];
   if(block.start>left+span)break;
   let x=X(block.start),y=Y(block.n+shift),width=(block.end-block.start)*px;
   c.fillStyle=second;c.globalAlpha=.35;c.fillRect(x,y-step*.32,width,step*.64);c.globalAlpha=1;
   if(showScores){
    if(x+width>edge&&x<w){
     const mid=(Math.max(edge,x)+Math.min(w,x+width))/2;
     markers.push({x:mid,y,block,start:x,end:x+width});
    }
   }else if(width>23){
    c.fillStyle=palette.ink;c.fillText(note(block.n+shift),x+width/2,y-step*.36-7);
   }
  }
 }
 function curve(frames,ink,delta=0,offset=0){
  let prev,connected=false;
  c.strokeStyle=ink;
  c.beginPath();
  c.lineWidth=2.4;c.lineCap=c.lineJoin='round';
  for(let i=Music.lower(frames,left-offset-.08);i<frames.length;i++){
   const f=frames[i];if(f.time+offset>left+span)break;
   if(f.y&&prev?.y&&f.time-prev.time<.11&&Math.abs(f.y-prev.y)<2.4){
    if(!connected)c.moveTo(X(prev.time+offset),Y(prev.y+delta));
    c.lineTo(X(f.time+offset),Y(f.y+delta));connected=true;
   }else connected=false;
   prev=f;
  }
  c.stroke();
 }
 if(!solo)curve(track.frames,accent,shift);
 if(mic)curve(live,solo?accent:second);
 else addons.forEach(x=>x.plot?.(curve,second));
 for(const p of [a,b])if(!solo&&p>=0){c.fillStyle=second;c.fillRect(X(p),0,2,h)}
 c.fillStyle=palette.ink;c.fillRect(X(now),16,1.4,h);
 if(value){c.beginPath();c.arc(X(now),Y(value),5.2,0,7);c.fillStyle=mic?second:accent;c.fill();c.strokeStyle=palette['playhead-ring'];c.lineWidth=2;c.stroke()}
 if(mic)drawLiveLabels(live,left,span,X,Y,now,value,solo,solo?accent:second,w,h,step);
 if(showScores){
  if(solo&&frame?.y)markers.push({x:X(now),y:Y(frame.y),block:{n:frame.y-shift,confidence:frame.confidence}});
  drawScores(markers,now,edge,w,h,step);
 }
 c.restore();
}

// Paint live sung pitch labels directly on the moving curve for both 实时测音 and 跟唱.
function drawLiveLabels(frames,left,span,X,Y,now,curVal,solo,ink,w,h,step){
 const edge=50,startIdx=Music.lower(frames,left-.5);
 c.font='600 10px sans-serif';
 c.textAlign='center';c.textBaseline='middle';
 let seg=null;
 const flush=()=>{
  if(!seg||seg.end-seg.start<.14)return;
  const mid=(seg.start+seg.end)/2;
  const x=X(mid);
  if(x<edge+12||x>w-12)return;
  // Avoid colliding with the active playhead pill
  if(curVal&&Math.abs(x-X(now))<30&&Math.abs(seg.y-curVal)<1.8)return;
  const label=note(seg.n);
  const cy=solo?Math.max(28,Y(seg.y)-Math.max(10,step*.65)):Math.min(h-10,Y(seg.y)+Math.max(11,step*.7));
  const tw=Math.max(22,c.measureText(label).width+8);
  c.beginPath();
  if(c.roundRect)c.roundRect(x-tw/2,cy-7,tw,14,4);
  else c.rect(x-tw/2,cy-7,tw,14);
  c.fillStyle=palette['tag-bg'];c.fill();
  c.strokeStyle=palette.line;c.lineWidth=.75;c.stroke();
  c.fillStyle=ink;c.fillText(label,x,cy+.5);
 };
 for(let i=startIdx;i<frames.length;i++){
  const f=frames[i];
  if(f.time>left+span+.2)break;
  if(!f.y){flush();seg=null;continue}
  const n=Math.round(f.y);
  if(seg&&Math.abs(f.y-seg.n)<=.58&&f.time-seg.end<.12){
   seg.end=f.time;seg.sum+=f.y;seg.count++;seg.y=seg.sum/seg.count;
  }else{
   flush();seg={n,start:f.time,end:f.time,sum:f.y,count:1,y:f.y};
  }
 }
 flush();
 // Crisp floating pitch pill tracking the active singing dot
 if(curVal&&!(showScores&&solo)){
  const label=note(shownNote||curVal);
  const px=clamp(X(now)+(solo?0:24),edge+18,w-18);
  const py=Y(curVal);
  const cy=py<38?py+16:py-15;
  const tw=Math.max(26,c.measureText(label).width+10);
  c.fillStyle=ink;
  c.beginPath();
  if(c.roundRect)c.roundRect(px-tw/2,cy-8.5,tw,17,8.5);
  else c.rect(px-tw/2,cy-8.5,tw,17);
  c.fill();
  c.fillStyle='#ffffff';
  c.fillText(label,px,cy+.5);
 }
}

// Place the current note first. Alternate rows for short adjacent notes and
// keep the confidence and note name together, clear of the timeline.
function drawScores(markers,now,edge,w,h,step){
 const placed=[];
 const active=markers.find(m=>m.block.start<=now&&now<m.block.end);
 c.font='600 10px sans-serif';
 const paint=({x,y,block})=>{
  const cx=clamp(x,edge+17,w-17);
  const top=y-Math.max(6,step*.36)-12;
  const bottom=y+Math.max(6,step*.36)+12;
  const options=[top,bottom,top-25,bottom+25];
  // Reserve a fallback for the playing note even in a dense passage.
  if(active?.block===block)options.push(top>=31?top:bottom);
  for(const [index,cy] of options.entries()){
   if(cy<31||cy>h-13)continue;
   if(placed.some(p=>Math.abs(p.x-cx)<34&&Math.abs(p.y-cy)<25))continue;
   if(index<4&&markers.some(p=>p.block!==block&&p.start<cx+16&&p.end>cx-16&&Math.abs(p.y-cy)<15+step*.35))continue;
   placed.push({x:cx,y:cy});
   if(Math.abs(cy-y)>30||Math.abs(cx-x)>6){
    const side=Math.sign(cy-y);
    c.strokeStyle=palette.soft;c.lineWidth=.75;
    c.beginPath();c.moveTo(x,y+side*4);c.lineTo(cx,cy-side*12);c.stroke();
   }
   c.fillStyle=palette['tag-bg'];c.fillRect(cx-16,cy-12,32,24);
   c.strokeStyle=palette.line;c.lineWidth=.75;c.strokeRect(cx-16,cy-12,32,24);
   c.fillStyle=palette.accent;c.fillText(Music.percent(block.confidence)+'%',cx,cy-5);
   c.fillStyle=palette.ink;c.fillText(note(block.n+shift),cx,cy+6);
   return;
  }
 };
 if(active)paint(active);
 for(const m of markers)if(m!==active)paint(m);
}
new ResizeObserver(draw).observe(canvas);
let origin;
const distance=ts=>Math.max(10,Math.abs(ts[0].clientX-ts[1].clientX));
canvas.ontouchstart=e=>{
 if(!grid)return;
 const p=e.touches[0],r=canvas.getBoundingClientRect();
 if(e.touches.length===2){origin={gap:distance(e.touches),span};return}
 if(p.clientX-r.x<50){pressed=grid.high-Math.floor((p.clientY-r.y-18)/grid.step);tone(pressed);draw();return}
 if(!mic){drag=true;origin={x:p.clientX,t}}
};
canvas.ontouchmove=e=>{
 if(origin?.gap&&e.touches.length===2){span=clamp(origin.span*origin.gap/distance(e.touches),1.4,18);draw()}
 else if(origin?.x)jump(origin.t+(origin.x-e.touches[0].clientX)/grid.px);
};
canvas.ontouchend=canvas.ontouchcancel=()=>{pressed=0;origin=null;drag=false;draw()};
let liveRaf=0,lastMicAt=0,lastMicTime=0,shownNote=0,dotY=0;
let liveWin=[],liveEma=0,liveMiss=0,liveVoiced=false;
function resetLiveFilter(){
 cancelAnimationFrame(liveRaf);liveRaf=0;lastMicAt=0;lastMicTime=0;
 shownNote=0;dotY=0;liveWin=[];liveEma=0;liveMiss=0;liveVoiced=false;
 micGateOpen=false;micDb=-90;micLevel=0;
}
function toggleMicBar(on){
 $('threshold').hidden=on;
 $('micBar').hidden=!on;
 if(on)setMicSens(micSens);
}
function smoothDot(target,animate){
 if(!target){dotY=0;return 0}
 if(!dotY||!animate||Math.abs(target-dotY)>2.4){dotY=target;return dotY}
 dotY+=(target-dotY)*0.32;
 return dotY;
}
// 2-stage real-time vocal pitch stabilizer:
// 1) 3-frame median kills single-frame breath/reflection spikes
// 2) Adaptive One-Euro EMA suppresses mic jitter while staying crisp on slides/runs
function filterLivePitch(rawY,conf){
 const enter=liveVoiced?0.28:0.40;
 if(!rawY||conf<enter){
  if(liveVoiced&&++liveMiss<=2)return liveEma;
  liveVoiced=false;liveWin=[];liveEma=0;return 0;
 }
 liveVoiced=true;liveMiss=0;
 liveWin.push(rawY);if(liveWin.length>3)liveWin.shift();
 const med=liveWin.length===3?[...liveWin].sort((x,y)=>x-y)[1]:rawY;
 if(!liveEma||Math.abs(med-liveEma)>2.6){liveEma=med;return med}
 const delta=Math.abs(med-liveEma);
 const alpha=clamp(0.24+(delta-0.12)*0.65,0.24,0.88);
 liveEma+=(med-liveEma)*alpha;
 return liveEma;
}
function tickLive(){
 if(!mic||page||document.hidden){liveRaf=0;return}
 liveRaf=requestAnimationFrame(tickLive);
 draw(true);
}
const liveHistoryLimit=15000;
let meterChunks=[],meterSamples=0,lastMeter=null,meterSrc=null,meterPlayAt=0,meterPlayRaf=0,meterPos=0,meterExport=null;
function meterRangeText(frames){
 const ys=frames.filter(f=>f.y>0).map(f=>Math.round(f.y));
 if(!ys.length)return '未检测到稳定音高';
 const lo=Math.min(...ys),hi=Math.max(...ys);
 return lo===hi?note(lo):note(lo)+' – '+note(hi);
}
function meterFloatSamples(){
 const out=new Float32Array(lastMeter.samples);
 let off=0;
 for(const chunk of lastMeter.chunks){
  for(let i=0;i<chunk.length&&off<out.length;i++,off++)out[off]=chunk[i]/32768;
 }
 return out;
}
function meterFrameAt(pos){
 if(!lastMeter?.frames.length)return null;
 const fs=lastMeter.frames;
 let lo=0,hi=fs.length;
 while(lo<hi){const m=(lo+hi)>>1;if(fs[m].time<pos)lo=m+1;else hi=m;}
 const p=fs[lo-1],q=fs[lo];
 return (!q||(p&&pos-p.time<q.time-pos))?p:q;
}
function meterBounds(frames){
 const ys=frames.filter(f=>f.y>0).map(f=>f.y);
 if(!ys.length)return [48,72];
 let lo=Math.floor(Math.min(...ys))-2,hi=Math.ceil(Math.max(...ys))+2;
 if(hi-lo<12){const mid=(lo+hi)/2;lo=Math.floor(mid-6);hi=Math.ceil(mid+6);}
 return [lo,hi];
}
function meterSegments(frames){
 const segs=[];let seg=null;
 const flush=()=>{if(seg&&seg.end-seg.start>=.12)segs.push(seg)};
 for(const f of frames){
  if(!f.y){flush();seg=null;continue}
  const n=Math.round(f.y);
  if(seg&&Math.abs(f.y-seg.n)<=.58&&f.time-seg.end<.12){
   seg.end=f.time;seg.sum+=f.y;seg.count++;seg.y=seg.sum/seg.count;
  }else{flush();seg={n,start:f.time,end:f.time,sum:f.y,count:1,y:f.y};}
 }
 flush();
 return segs;
}
function paintMeterPitch(g,w,h,frames,dur,pos,segs,bounds,opts={}){
 const edge=opts.edge??38,topPad=opts.topPad??18,botPad=opts.botPad??12;
 const px=(w-edge-10)/Math.max(.1,dur),X=s=>edge+clamp(s,0,dur)*px;
 const [lo,hi]=bounds,step=(h-topPad-botPad)/(hi-lo+1),Y=n=>topPad+(hi-n+.5)*step;
 const cur=meterFrameAt(pos),curY=cur?.y||0,curN=curY?Math.round(curY):0;
 const accent=opts.accent||'#ff2d55',ink=opts.ink||'#111318',muted=opts.muted||'#5c6370';
 const fontSize=opts.fontSize??10;
 g.font=`600 ${fontSize}px sans-serif`;g.textAlign='center';g.textBaseline='middle';
 for(let n=lo;n<=hi;n++){
  const y=Y(n),black=[1,3,6,8,10].includes((n%12+12)%12),active=curN===n;
  g.fillStyle=active?accent:black?'#232730':'#ffffff';
  g.fillRect(0,y-step/2,black?edge*.36:edge*.56,Math.max(1,step-.6));
  if(active||n%12===0){g.fillStyle=active?accent:muted;g.fillText(note(n),edge*.78,y);}
  g.globalAlpha=active?.14:black?.05:0;g.fillRect(edge,y-step/2,w-edge,step-.4);g.globalAlpha=1;
 }
 // Time ticks
 const tickStep=dur>14?4:dur>7?2:1;
 g.fillStyle=muted;
 for(let s=0;s<=Math.ceil(dur);s+=tickStep){
  const x=X(s);if(x>w-10)break;
  g.fillText(s.toFixed(0)+'s',x,topPad*.48);
  g.fillStyle='rgba(17,19,24,0.08)';g.fillRect(x,topPad,1,h-topPad-botPad);g.fillStyle=muted;
 }
 // Full trajectory curve
 g.strokeStyle=accent;g.lineWidth=opts.lineWidth??2.4;g.lineCap=g.lineJoin='round';
 g.beginPath();let prev=null,conn=false;
 for(const f of frames){
  if(f.y&&prev?.y&&f.time-prev.time<.12&&Math.abs(f.y-prev.y)<2.6){
   if(!conn)g.moveTo(X(prev.time),Y(prev.y));
   g.lineTo(X(f.time),Y(f.y));conn=true;
  }else conn=false;
  prev=f;
 }
 g.stroke();
 // Note segment pills
 const pillH=Math.round(fontSize*1.45);
 for(const seg of segs){
  const x=X((seg.start+seg.end)/2);
  if(curY&&Math.abs(x-X(pos))<fontSize*3&&Math.abs(seg.y-curY)<1.8)continue;
  const label=note(seg.n),cy=Math.max(topPad+pillH*.6,Y(seg.y)-Math.max(pillH*.72,step*.7));
  const tw=Math.max(fontSize*2.3,g.measureText(label).width+fontSize*.9);
  g.beginPath();if(g.roundRect)g.roundRect(x-tw/2,cy-pillH/2,tw,pillH,pillH*.3);else g.rect(x-tw/2,cy-pillH/2,tw,pillH);
  g.fillStyle='rgba(255,255,255,0.95)';g.fill();
  g.strokeStyle='rgba(17,19,24,0.10)';g.lineWidth=.8;g.stroke();
  g.fillStyle=accent;g.fillText(label,x,cy+.5);
 }
 // Playhead line + dot + floating active pitch pill
 const pxNow=X(pos);
 g.fillStyle=ink;g.fillRect(pxNow,topPad-2,opts.playheadW??1.6,h-topPad-botPad+2);
 if(curY){
  const py=Y(curY);
  g.beginPath();g.arc(pxNow,py,opts.dotR??5,0,7);g.fillStyle=accent;g.fill();
  g.strokeStyle='#ffffff';g.lineWidth=2;g.stroke();
  const label=note(curN);
  const ph=Math.round(fontSize*1.65),tw=Math.max(fontSize*2.7,g.measureText(label).width+fontSize*1.1);
  const tx=clamp(pxNow,edge+tw/2+2,w-tw/2-2),ty=py<topPad+ph+8?py+ph*.95:py-ph*.95;
  g.beginPath();if(g.roundRect)g.roundRect(tx-tw/2,ty-ph/2,tw,ph,ph/2);else g.rect(tx-tw/2,ty-ph/2,tw,ph);
  g.fillStyle=accent;g.fill();g.fillStyle='#ffffff';g.fillText(label,tx,ty+.5);
 }
}
function drawMeterReplay(pos=meterPos){
 const cv=$('mrChart');if(!cv||!lastMeter)return;
 const w=cv.clientWidth||300,h=cv.clientHeight||158;
 const dpr=Math.min(devicePixelRatio||1,2.5);
 if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);}
 const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
 paintMeterPitch(g,w,h,lastMeter.frames,lastMeter.duration,pos,lastMeter.segs,lastMeter.bounds);
 const cur=meterFrameAt(pos),y=cur?.y||0,n=y?Math.round(y):0;
 ui('mrNote',note(n));
 ui('mrFreq',y?(440*2**((y-69)/12)).toFixed(1)+' Hz':'— Hz');
 ui('mrCents',y?((y>=n?'+':'')+Math.round((y-n)*100)+' ct'):'— ct');
 const bar=$('meterProg')?.firstChild;if(bar)bar.style.transform=`scaleX(${(clamp(pos,0,lastMeter.duration)/Math.max(.01,lastMeter.duration)).toFixed(3)})`;
 const tm=$('meterPlayTime');if(tm)tm.textContent=`${clamp(pos,0,lastMeter.duration).toFixed(1)} / ${lastMeter.duration.toFixed(1)} s`;
}
function stopMeterPlay(resetPos=true){
 cancelAnimationFrame(meterPlayRaf);meterPlayRaf=0;
 if(meterSrc){const s=meterSrc;meterSrc=null;try{s.onended=null;s.stop()}catch{}}
 if(resetPos)meterPos=0;
 const btn=$('meterPlayBtn');if(btn)btn.textContent='播放刚刚这段';
 if(lastMeter&&$('mrChart'))drawMeterReplay(meterPos);
}
function startMeterPlayAt(startAt=0){
 if(meterExport||!lastMeter||!lastMeter.samples)return;
 stopMeterPlay(false);
 send('pause');
 ctx??=new AudioContext();ctx.resume();
 const bufAudio=ctx.createBuffer(1,lastMeter.samples,16000);
 bufAudio.copyToChannel(meterFloatSamples(),0);
 const src=ctx.createBufferSource();
 src.buffer=bufAudio;src.connect(ctx.destination);
 meterPos=clamp(startAt,0,Math.max(0,lastMeter.duration-.02));
 meterSrc=src;meterPlayAt=ctx.currentTime-meterPos;
 const btn=$('meterPlayBtn');if(btn)btn.textContent='停止播放';
 const dur=lastMeter.duration;
 const tick=()=>{
  if(meterSrc!==src)return;
  meterPos=clamp(ctx.currentTime-meterPlayAt,0,dur);
  drawMeterReplay(meterPos);
  if(meterPos<dur)meterPlayRaf=requestAnimationFrame(tick);
 };
 src.onended=()=>{if(meterSrc===src)stopMeterPlay(true)};
 src.start(0,meterPos);
 meterPlayRaf=requestAnimationFrame(tick);
}
function toggleMeterPlay(){
 if(meterSrc)return stopMeterPlay(false);
 startMeterPlayAt(meterPos>=lastMeter.duration-.05?0:meterPos);
}
function meterStamp(){
 const d=new Date(),p=n=>String(n).padStart(2,'0');
 return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function meterSaveUI(){
 const task=meterExport, vid=$('mrSaveVid');
 if(!vid)return;
 for(const id of ['mrSaveWav','mrAgain','meterPlayBtn'])$(id).disabled=!!task;
 vid.disabled=!!task&&(!task.video||task.cancelled||task.percent===100);
 vid.innerHTML=task?.video?(task.cancelled?'正在取消…':task.percent===100?'正在保存…':`取消 · ${task.percent}%`):iconFor('play')+'存为视频 (MP4)';
 ui('mrStatus',!task?'仅在本机生成，完成后选择保存位置。':task.cancelled?'正在停止导出':task.percent===100?'请选择保存位置':task.video?'正在合成音高画面和录音，关闭回放会取消。':'正在准备录音…');
}
function meterSaveProgress(percent){
 if(!meterExport)return;
 meterExport.percent=percent;meterSaveUI();
}
function meterSaveDone(message){
 meterExport=null;meterSaveUI();
 if(message)toast(message);
}
function cancelMeterVideo(){
 const task=meterExport;
 if(!task?.video||task.cancelled||task.percent===100)return;
 task.cancelled=true;meterSaveUI();
 if(task.sent)Phone.saveCancel();
}
async function exportMeter(video){
 if(meterExport){if(video)cancelMeterVideo();return;}
 const take=lastMeter;
 if(!take?.samples)return toast('还没有测音记录');
 stopMeterPlay(false);
 const task=meterExport={video,percent:0,sent:false,cancelled:false};
 meterSaveUI();
 let started=false;
 try{
  // Transfer the original mono PCM once. Video rendering never plays or re-records it.
  const blob=video?new Blob(take.chunks):Music.wave(meterFloatSamples(),16000);
  const name=`Phonalyze-测音-${meterStamp()}.${video?'mp4':'wav'}`;
  started=Phone.saveBegin(name,video?'video/mp4':'audio/wav');
  if(!started)throw Error('无法准备导出文件');
  const step=122880;
  for(let i=0;i<blob.size;i+=step){
   const slice=new Uint8Array(await blob.slice(i,i+step).arrayBuffer());
   if(task.cancelled)throw Error('已取消');
   let bin='';
   for(let j=0;j<slice.length;j+=8192)bin+=String.fromCharCode(...slice.subarray(j,j+8192));
   if(!Phone.saveAppend(btoa(bin)))throw Error('请检查可用空间');
  }
  const trace=video?JSON.stringify({
   bounds:take.bounds,range:meterRangeText(take.frames),
   frames:take.frames.map(f=>[f.time,f.y||0]),
   segments:take.segs.map(s=>[(s.start+s.end)/2,s.y,note(s.n)])
  }):'';
  Phone.saveFinish(trace);
  task.sent=true;
 }catch(e){
  if(started)Phone.saveCancel();
  meterSaveDone(task.cancelled?'已取消导出':'导出失败 · '+e.message);
 }
}
function meterReplayPanel(){
 if(!lastMeter)return toast('还没有测音记录');
 if(!lastMeter.segs)lastMeter.segs=meterSegments(lastMeter.frames);
 if(!lastMeter.bounds)lastMeter.bounds=meterBounds(lastMeter.frames);
 meterPos=0;
 const dur=lastMeter.duration.toFixed(1);
 panel('测音回放',
  `<article class="mr-card">
   <div class="row mr-head">
    <strong id="mrNote">—</strong>
    <div class="grow"><div id="mrFreq">— Hz</div><small id="mrCents">— ct</small></div>
    <small class="mr-meta">${dur} s · ${meterRangeText(lastMeter.frames)}</small>
   </div>
   <canvas id="mrChart" aria-label="测音回放音高轨迹"></canvas>
   <div id="meterProg"><i></i></div>
   <div class="row"><small id="meterPlayTime" class="grow">0.0 / ${dur} s</small><small>点击轨迹可定位</small></div>
  </article>
  <div class="row actions mr-btns">
   <button id="meterPlayBtn" class="primary grow" onclick="toggleMeterPlay()">播放刚刚这段</button>
   <button id="mrAgain" class="grow" onclick="startMic('meter')">再测一次</button>
  </div>
  <div class="row actions mr-saves">
   <button id="mrSaveWav" class="grow" onclick="exportMeter(false)">${iconFor('down')}存为音频 (WAV)</button>
   <button id="mrSaveVid" class="grow" onclick="exportMeter(true)">${iconFor('play')}存为视频 (MP4)</button>
  </div>
  <p class="privacy" id="mrStatus" role="status"></p>`);
 meterSaveUI();
 const cv=$('mrChart');
 if(cv){
  const seekAt=e=>{
   if(meterExport)return;
   const r=cv.getBoundingClientRect(),edge=38;
   const frac=clamp((e.clientX-r.left-edge)/Math.max(1,r.width-edge-10),0,1);
   const target=frac*lastMeter.duration;
   if(meterSrc)startMeterPlayAt(target);else{meterPos=target;drawMeterReplay(target);}
  };
  let down=false;
  cv.onpointerdown=e=>{down=true;try{cv.setPointerCapture(e.pointerId)}catch{};seekAt(e)};
  cv.onpointermove=e=>{if(down)seekAt(e)};
  cv.onpointerup=cv.onpointercancel=()=>{down=false};
 }
 requestAnimationFrame(()=>drawMeterReplay(0));
}
$('sheet').addEventListener('close',()=>{cancelMeterVideo();stopMeterPlay(true)});
function startMic(kind){
 if(!$("busy").hidden)return toast("请先完成分析");
 if(mic){stopMic();return}
 cancelMeterVideo();stopMeterPlay(true);closeSheet();go(0);send('pause');mic=kind;live=[];buf.fill(0);
 if(kind==='meter'){meterChunks=[];meterSamples=0;}
 resetLiveFilter();detector=PitchEngine.createDetector(16000);requestMic();
}
function requestMic(){send('mic',mic==='take'?{song:song.id,start:Math.round(t*1000)}:{})}
function permission(ok){if(ok&&mic)requestMic();else{micEnd();toast('请在设置中允许麦克风权限')}}
function micReady(){
 resetLiveFilter();
 document.body.classList.add('is-live');
 toggleMicBar(true);
 updatePlay();ui('measure','结束');addons.forEach(x=>x.ready?.(mic));
 if(mic!=='take'&&!liveRaf)liveRaf=requestAnimationFrame(tickLive);
}
function sample(raw){
 if(!mic)return;
 const bytes=atob(raw),len=bytes.length/2;
 buf.copyWithin(0,len);
 let sumSq=0;
 const pcm=mic==='meter'?new Int16Array(len):null;
 for(let i=0;i<len;i++){
  const v=(bytes.charCodeAt(2*i)|bytes.charCodeAt(2*i+1)<<8)<<16>>16;
  const s=v/32768;
  buf[buf.length-len+i]=s;
  if(pcm)pcm[i]=v;
  sumSq+=s*s;
 }
 if(pcm){
  meterChunks.push(pcm);meterSamples+=len;
  // Retain the same window as the live pitch history, including after long sessions.
  if(meterChunks.length>liveHistoryLimit)meterSamples-=meterChunks.shift().length;
 }
 const rms=Math.sqrt(sumSq/Math.max(1,len));
 micDb=20*Math.log10(Math.max(rms,1e-5));
 const gateRms=10**(gateDbFor(micSens)/20);
 const open=micGateOpen?rms>=gateRms*0.68:rms>=gateRms;
 micGateOpen=open;
 // Update compact live input level indicator beside sensitivity slider
 const lvl=clamp((micDb+60)/48,0,1);
 micLevel+=(lvl-micLevel)*0.45;
 const vu=$('vu')?.firstChild;
 if(vu){vu.style.transform=`scaleX(${micLevel.toFixed(2)})`;vu.classList.toggle('hot',open)}
 let f;
 if(open){
  f=detector(buf);
  const minConf=0.40+(1-micSens/100)*0.12;
  const rawY=f.confidence>=minConf?Music.midi(f.hz):0;
  f.y=filterLivePitch(rawY,f.confidence);
 }else{
  f={hz:0,confidence:0,y:filterLivePitch(0,0)};
 }
 f.time=(live.at(-1)?.time??(mic==='take'?t:0))+len/16000;
 lastMicAt=performance.now();lastMicTime=f.time;
 live.push(f);if(live.length>liveHistoryLimit)live.shift();
 addons.forEach(x=>x.sample?.(f));
 if(!raf&&!liveRaf)draw();
}
function stopMic(){if(mic)send('stop')}
function micEnd(){
 const type=mic;mic='';resetLiveFilter();
 document.body.classList.remove('is-live');
 toggleMicBar(false);
 const saved=type==='meter'&&meterSamples>=6400;
 if(saved){
  const duration=meterSamples/16000,origin=live.at(-1).time-duration;
  lastMeter={chunks:meterChunks,samples:meterSamples,duration,frames:live.map(f=>({time:f.time-origin,y:f.y}))};
 }
 meterChunks=[];meterSamples=0;
 updatePlay();ui('measure','实时测音');addons.forEach(x=>x.end?.(type));draw();
 if(saved&&page===0&&!document.hidden)meterReplayPanel();
}
