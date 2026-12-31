'use strict';
const $=id=>document.getElementById(id),send=(cmd,data={})=>Phone.send(JSON.stringify({cmd,...data}));
const clamp=Music.clamp,note=n=>Music.note(n,{}),time=t=>Music.time(t,false),esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ui=(id,val)=>{const el=$(id);if(el.textContent!==val)el.textContent=val}, toggle=(el,on)=>el.classList.toggle('active',on);
const item=(title,sub,action,active=false)=>`<button class="list ${active?'active':''}" onclick="${esc(action)}"><div class="grow">${esc(title)}<small>${esc(sub)}</small></div>${active?'✓':'›'}</button>`;
const demo={id:'demo',name:'暮色回声',mode:1,parent:''};
const allEntries=()=>JSON.parse(Phone.list()).sort((a,b)=>b.at-a.at);
// A measured clip has no parent song and never belongs in the song library.
const entries=()=>allEntries().filter(x=>x.kind!=='meter');
let song=demo,track,lines=[],stem='mix',page=0,t=0,a=-1,b=-1,speed=1,shift=0,run=false,showScores=false,span=6,drag=false,ready=false;
let ctx,mic='',live=[],detector,buf=new Float32Array(2048),session=0,asset,hideTimer,job;
const addons=[];
function toast(message){
 if($('sheet').open)$('sheet').append($('toast'));else document.body.append($('toast'));
 $('toast').hidden=false;ui('toast',message);clearTimeout(hideTimer);hideTimer=setTimeout(()=>$('toast').hidden=true,3000);
}
function panel(name,html){
 ui('heading',name);$('options').innerHTML=html;
 $('sheet').classList.toggle('meter-replay',!!$('mrChart'));
 if(!$('sheet').open)$('sheet').showModal();$('sheet').scrollTop=0;$('options').scrollTop=0;
}
function closeSheet(){$('sheet').close()}
function back(){if($('sheet').open)closeSheet();else if(mic)stopMic();else if(page)go(0);else Phone.hide()}
function background(){silenceTones();stopMeterPlay(true);if(live.length)stopMic();addons.forEach(x=>x.background?.())}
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
function resize(){document.body.classList.toggle('wide',!page&&innerWidth>innerHeight&&innerHeight<600);draw();drawMeterReplay()}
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

async function imported(x){
 if(x.parent){addons.forEach(z=>z.imported?.(x));return}
 if(await choose(x.id)&&song.id===x.id&&track.embeddedLyrics){
  toast('已读取'+track.lyricSource+' · '+lines.length+' 行'+(track.approx?' · 纯文本估时':''));
 }
}
async function binary(id,file){const res=await fetch(id+'/'+file);return res.ok?res.arrayBuffer():null}
async function readTrack(meta){
 if(meta.id==='demo'){
  const data=await (await fetch('demo-pitch.json')).json();
  return {...data,bpm:75,keys:[{start:0,name:'A 小调'}],words:Ly.practice};
 }
 const d=await (await fetch(meta.id+'/pitch.json')).json();
 d.keys=Tonality.identify(d.chroma);delete d.chroma;
 const bytes=await binary(meta.id,'tempo.bin');d.bpm=bytes?detectTempo(new Float32Array(bytes),4410)?.bpm:null;
 if(!meta.parent)await readEmbeddedLyrics(meta.id,d);
 return d;
}
async function choose(id){
 if(mic)return toast('请先结束录音');
 const turn=++session,next=entries().find(x=>x.id===id&&!x.parent)||demo;
 send('pause');closeSheet();
 try{
  const data=await readTrack(next);if(turn!==session)return;
  Music.prepare(data,{smoothing:1,cutoff:55,tuning:440,minConfidence:+$('limit').value});
  song=next;track=data;t=0;run=false;stem='mix';speed=1;shift=0;setLoop(-1,-1);params();localStorage.last=song.id;
  $('home').removeAttribute('inert');addons.forEach(x=>x.changed?.());go(0);
  if(asset)URL.revokeObjectURL(asset);
  asset=track.cover?URL.createObjectURL(track.cover):null;
  setArt($('cover'));updatePlay();
  ui('song',titleOf(song));
  stems();openTrack(false);lines=[];await reloadLyrics();
  if(turn!==session)return false;
  draw();return true;
 }catch(e){
  if(turn!==session)return false;
  toast('加载失败 · '+e.message);
  if(!track&&next.id!=='demo')await choose('demo');
  return false;
 }
}
function parseLyrics(text,duration){
 if(!text?.trim()||/[\x00-\x08\x0b\x0e-\x1f]/.test(text))return {lines:[],approx:false};
 const parsed=Ly.parse(text);
 if(parsed.lines.length)return {lines:parsed.lines,approx:false};
 return {lines:Ly.parse(Ly.distribute(text,duration*1000)).lines,approx:true};
}
async function checkLyrics(path){
 let ok=false;
 try{
  const res=await fetch(path);
  if(res.ok)ok=parseLyrics(Ly.decode(await res.arrayBuffer()),track?.duration||60).lines.length>0;
 }catch{}
 finally{Phone.checkedLyrics(path,ok)}
}
// Prefer synchronized lyric tags over subtitles, and either over an
// estimate from plain text. A broken optional source cannot hide the others.
async function readEmbeddedLyrics(id,data){
 const [id3,tags,captions]=await Promise.all(['id3.bin','embedded.json','subtitles.lrc']
  .map(name=>binary(id,name).catch(()=>null)));
 let rank=0;
 const seen=new Set();
 function consider(text,source){
  if(typeof text!=='string'||text.length>2000000||seen.has(text))return;
  seen.add(text);
  try{
   const parsed=parseLyrics(text.replace(/(?:\\r)?\\n/g,'\n'),data.duration);
   if(!parsed.lines.some(row=>row.end>0&&row.start<data.duration*1000))return;
   const priority=parsed.approx?1:source==='内嵌字幕'?2:3;
   if(priority>rank){
    data.embeddedLyrics={...parsed,source};rank=priority;
   }
  }catch{}
 }
 if(id3){
  const info=readId3(id3);data.cover=info.cover;
  consider(info.embedded,'内嵌歌词');
 }
 if(tags)try{
  const list=JSON.parse(Ly.decode(tags));
  if(Array.isArray(list))for(const text of list)consider(text,'内嵌歌词');
 }catch{}
 if(captions)try{
  const text=Ly.decode(captions).replace(/\{\\[^}]{0,500}\}/g,'').replace(/<\/?(?:b|i|u|font|c|v|ruby|rt)\b[^>]{0,300}>/gi,'');
  consider(text,'内嵌字幕');
 }catch{}
}
function applyLyrics(){
 const imported=track.manualLyrics,embedded=track.embeddedLyrics;
 const current=imported&&(!embedded||!localStorage['embedded:'+song.id])?imported:embedded;
 lines=current?.lines||[];track.approx=!!current?.approx;track.lyricSource=current?.source||'';
 lesson=-1;draw();
}
function toggleLyricsSource(){
 const key='embedded:'+song.id;
 if(localStorage[key])delete localStorage[key];else localStorage[key]='1';
 applyLyrics();lyricsPanel();
}
let lyricRequest=0;
async function reloadLyrics(current=song.id,newFile=false){
 if(newFile)delete localStorage['embedded:'+current];
 if(current!==song.id||!track)return;
 const request=++lyricRequest,source=track;
 let parsed;
 try{
  const raw=await binary(current,'words.txt');
  if(raw)parsed=parseLyrics(Ly.decode(raw),source.duration);
 }catch{}
 if(request!==lyricRequest||source!==track)return;
 source.manualLyrics=parsed?.lines.length?{...parsed,source:'导入歌词'}:null;
 if(source.words&&!source.embeddedLyrics){
  try{source.embeddedLyrics={...parseLyrics(source.words,source.duration),source:'示例歌词'}}catch{}
 }
 applyLyrics();
}
function stems(){
 const data=song.mode?[['mix','原曲'],['voice',song.id==='demo'?'旋律':'人声'],['back','伴奏']]:[['mix','原曲']];
 for(const x of addons)x.stems?.(data);
 $('stems').innerHTML=data.map(([k,name])=>`<button class="${stem===k?'active':''}" onclick="switchStem('${k}')">${name}</button>`).join('');
}
// Keep both tracks on the reference clock, including an imported take's
// extra tail. Only scoring is limited to their intersection.
function playbackBounds(){
 if(stem!=='mine'||!take)return [0,track.duration];
 return [Math.max(0,offset()),offset()+take.duration];
}
function timelineDuration(){return track?Math.max(track.duration,playbackBounds()[1]):0}
function switchStem(k){
 if(mic||k==='mine'&&!take)return;
 stem=k;stems();openTrack(run);
}
function openTrack(playing){
 resetClock();
 setLoop(a,b);
 const [from,to]=playbackBounds();
 const duration=timelineDuration();
 $('seek').max=duration;ui('end',time(duration));
 if(a>=0&&b>a&&(t<a||t>=b))t=a;
 else if(t<from||t>=to)t=from;
 const spec={id:song.id,stem,title:song.name,ms:Math.round(t*1000),run:playing};
 addons.forEach(x=>x.open?.(spec));send('open',spec);pollPlayer();draw();
}
const playbackClock=new AudioClock();
let epoch=0,raf=0;
function resetClock(){epoch++;playbackClock.reset();cancelAnimationFrame(raf);raf=0}
function pollPlayer(){if(!mic)send('state',{sent:performance.now(),epoch})}
function play(){
 if(mic)return stopMic();
 if(!track)return;
 resetClock();
 if(run)send('pause');
 else{
  const [from,to]=playbackBounds();
  if(t<from||t>=to-.06)jump(a>=0&&b>a?a:from);
  send('play');
 }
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
  t=clamp(position,...playbackBounds());
  draw(true);
  if(now-playbackClock.at<450)animateChart();
 });
}
function state(ms,playing,sent=0,reply=epoch){
 if(mic||!track||drag||reply!==epoch)return;
 const now=performance.now();
 if(sent&&now-sent>350)return;
 let pos=ms/1000;
 for(const x of addons)pos=x.position?.(pos)??pos;
 pos=clamp(pos,...playbackBounds());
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
 if(!track||mic)return;
 t=clamp(v,...playbackBounds());
 if(a>=0&&b>a&&(t<a||t>=b))setLoop(-1,-1);
 let ms=t*1000;for(const x of addons)ms=x.seek?.(ms)??ms;
 resetClock();send('seek',{ms:Math.round(ms)});draw();
}
function setLoop(x,y){
 if(x>=0){
  const [from,to]=playbackBounds();
  x=Math.max(from,x);
  if(y>=0)y=Math.min(y,to);
  if(x>=to||y>=0&&y<=x)x=y=-1;
 }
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
 const info=lines.length?track.lyricSource+' · '+lines.length+' 行 · '+(track.approx?'纯文本估时':'同步时间轴'):'支持 LRC、SRT 和纯文本';
 const other=track.manualLyrics&&track.embeddedLyrics&&(track.lyricSource==='导入歌词'?track.embeddedLyrics:track.manualLyrics);
 panel('同步歌词',choice('up','导入歌词',info,"pick('lyrics',0)")+
 (other?choice('swap','使用'+other.source,'保留两份歌词，可随时切换','toggleLyricsSource()'):'')+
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
function erase(){const id=song.id;localStorage.removeItem('star:'+id);localStorage.removeItem('embedded:'+id);send('pause');for(const x of entries())if(x.id===id||x.parent===id){Phone.remove(x.id);delete localStorage['delay'+x.id];delete localStorage['key'+x.id]}choose('demo')}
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
$('seek').onpointerup=$('seek').onpointercancel=$('seek').onlostpointercapture=()=>{
 if(drag){drag=false;pollPlayer()}
};

// Preview notes can be scheduled several seconds ahead. Stop both the current
// and future notes before using the mic or leaving the exercise.
const previewTones=new Set();
function scheduleTone(osc,start,end){
 previewTones.add(osc);
 osc.onended=()=>previewTones.delete(osc);
 osc.start(start);osc.stop(end);
}
function silenceTones(){
 for(const osc of previewTones){osc.disconnect();osc.stop()}
 previewTones.clear();
}
function tone(n,d=.65,delay=0){
 ctx??=new AudioContext();ctx.resume();
 const o=ctx.createOscillator(),g=ctx.createGain(),at=ctx.currentTime+delay;
 o.type='triangle';o.frequency.value=440*2**((n-69)/12);
 g.gain.setValueAtTime(.001,at);g.gain.linearRampToValueAtTime(.27,at+.014);g.gain.exponentialRampToValueAtTime(.001,at+d);
 o.connect(g).connect(ctx.destination);scheduleTone(o,at,at+d+.01);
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
 const activeColor=(mic?mic==='take':stem==='mine')?second:accent;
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
 const lyric=t<track.duration&&lines[Ly.activeIndex(lines,t*1000)];
 const html=mic==='range'?'保持长音，再逐个换音':solo?'对着麦克风唱一个长音':lyric?lyric.words.length?lyric.words.map(x=>x.start<=t*1000?'<b>'+esc(x.text)+'</b>':esc(x.text)).join(''):'<b>'+esc(lyric.text)+'</b>':lines.length?'···':'＋ 导入歌词';
 if(mic!=='drill'&&(mic!=='range'||live.length<6)&&$('lyric').innerHTML!==html)$('lyric').innerHTML=html;
 ui('elapsed',time(t));$('seek').value=t;$('seek').style.setProperty('--level',100*t/timelineDuration()+'%');
 }
 const at=solo?span*.86:Math.min(span*.42,now);
 const left=now-at,edge=50,px=(w-edge)/span,X=s=>edge+(s-left)*px;
 let low=solo?45:track.low+shift,high=solo?80:track.high+shift;
 if(!isFinite(low)){low=48;high=72}
 if(take&&!mic&&isFinite(take.low)){low=Math.min(low,take.low);high=Math.max(high,take.high)}
 // Keep the whole sung range in view, including during pauses and when
 // the reference contains only a few notes. Do not scale to a previous take.
 if(mic){
  low=Math.min(low,liveLow);high=Math.max(high,liveHigh);
  if(high-low<8){
   const mid=(low+high)/2;
   low=Math.floor(mid-4);high=Math.ceil(mid+4);
  }
 }
 low-=2;high+=2;const step=(h-18)/(high-low+1),Y=n=>18+(high-n+.5)*step;
 grid={high,step,px};
 c.font='10px sans-serif';c.textAlign='center';c.textBaseline='middle';
 for(let n=low;n<=high;n++){
  const y=Y(n),black=[1,3,6,8,10].includes(n%12),active=pressed===n||!pressed&&Math.round(value)===n;
  c.fillStyle=active?activeColor:black?palette['key-black']:palette['key-white'];c.fillRect(0,y-step/2,black?17:27,Math.max(1,step-.65));
  c.fillStyle=active?activeColor:muted;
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
 if(value){c.beginPath();c.arc(X(now),Y(value),5.2,0,7);c.fillStyle=activeColor;c.fill();c.strokeStyle=palette['playhead-ring'];c.lineWidth=2;c.stroke()}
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
// Draw outside the observer pass. Updating the lyric and controls can resize the canvas.
new ResizeObserver(()=>requestAnimationFrame(()=>draw())).observe(canvas);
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
let liveLow=Infinity,liveHigh=-Infinity;
let liveRaf=0,lastMicAt=0,lastMicTime=0,shownNote=0,dotY=0;
let liveWin=[],liveEma=0,liveMiss=0,liveVoiced=false;
function resetLiveFilter(){
 cancelAnimationFrame(liveRaf);liveRaf=0;lastMicAt=0;lastMicTime=0;
 liveLow=Infinity;liveHigh=-Infinity;
 shownNote=0;dotY=0;liveWin=[];liveEma=0;liveMiss=0;liveVoiced=false;
 micGateOpen=false;micDb=-90;micLevel=0;
}
function toggleMicBar(on){
 $('threshold').hidden=on;
 $('micBar').hidden=!on;
 // Seeking and changing speed would invalidate a follow-along recording's
 // fixed reference offset. A drag would also suppress its end-of-phrase poll.
 for(const el of document.querySelectorAll('#seek,#speed,#loop,.controls .skip'))el.disabled=on;
 if(on){drag=false;origin=null}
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
 if(mic==='take'){
  const position=lastMicAt?lastMicTime+clamp((performance.now()-lastMicAt)/1000,0,.06):micOrigin;
  t=clamp(position,micOrigin,until||track.duration);
 }
 draw(true);
}
const liveHistoryLimit=15000;
let micOrigin=0,meterChunks=[],meterSamples=0,lastMeter=null,activeMeter=null,meterSrc=null,meterPlayAt=0,meterPlayRaf=0,meterPos=0,meterExport=null;
function meterRangeText(frames){
 const ys=frames.filter(f=>f.y>0).map(f=>Math.round(f.y));
 if(!ys.length)return '未检测到稳定音高';
 const lo=Math.min(...ys),hi=Math.max(...ys);
 return lo===hi?note(lo):note(lo)+' – '+note(hi);
}
function fillMeterAudio(out){
 let off=0;
 for(const chunk of activeMeter.chunks){
  for(let i=0;i<chunk.length&&off<out.length;i++,off++)out[off]=chunk[i]/32768;
 }
}
function meterFrameAt(pos){
 if(!activeMeter?.frames.length)return null;
 const fs=activeMeter.frames;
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
const meterLeft=40,meterRight=18;
function meterGrid(w,h,dpr,take){
 const [lo,hi]=take.bounds,top=18,bottom=h-12,step=(bottom-top)/(hi-lo+1);
 const width=w-meterLeft-meterRight,scale=width/take.duration;
 const X=t=>meterLeft+t*scale,Y=n=>top+(hi-n+.5)*step;
 const base=document.createElement('canvas');
 base.width=Math.round(w*dpr);base.height=Math.round(h*dpr);
 const g=base.getContext('2d');
 g.scale(dpr,dpr);g.font='600 10px sans-serif';g.textAlign='center';g.textBaseline='middle';
 for(let n=lo;n<=hi;n++){
  const y=Y(n),black=[1,3,6,8,10].includes(n%12);
  g.fillStyle=black?'#232730':'#e3e7ee';
  g.fillRect(0,y-step/2,black?13:20,Math.max(1,step-.6));
  if(black){g.fillStyle='#1113180d';g.fillRect(meterLeft,y-step/2,w-meterLeft,step)}
  if(n%12===0){g.fillStyle='#5c6370';g.fillText(note(n),30,y)}
 }
 const tick=[.2,.5,1,2,5,10,15,20,30,60,120,180,300,600].find(dt=>dt*scale>=38)||600;
 for(let i=0;i*tick<=take.duration+1e-9;i++){
  const sec=i*tick,x=X(sec);
  g.fillStyle='#5c6370';g.fillText(take.duration>=60?time(sec):+sec.toFixed(1)+'s',x,9);
  g.fillStyle='#11131814';g.fillRect(x,top,1,bottom-top);
 }
 // Cache the full path and label placement. Playback only updates the cursor
 // and visible labels, even on a ten-minute recording.
 g.strokeStyle='#ff2d55';g.lineWidth=2.4;g.lineCap=g.lineJoin='round';
 g.beginPath();let prev=null;
 for(const f of take.frames){
  if(f.y){
   if(prev?.y&&f.time-prev.time<.12&&Math.abs(f.y-prev.y)<2.6)g.lineTo(X(f.time),Y(f.y));
   else g.moveTo(X(f.time),Y(f.y));
  }
  prev=f;
 }
 g.stroke();
 const labels=[];
 for(const seg of take.segs){
  const x=clamp(X((seg.start+seg.end)/2),meterLeft+15,w-16);
  const y=Math.max(top+9,Y(seg.y)-Math.max(11,step*.7));
  if(!labels.some(p=>Math.abs(p.x-x)<33&&Math.abs(p.y-y)<17))labels.push({x,y,text:note(seg.n)});
 }
 return {base,X,Y,step,labels};
}
function paintMeterPitch(g,w,h,grid,pos,pitch){
 const {base,X,Y,step,labels}=grid;
 const x=X(pos),n=Math.round(pitch),accent='#ff2d55';
 g.clearRect(0,0,w,h);g.drawImage(base,0,0,w,h);
 g.font='600 10px sans-serif';g.textAlign='center';g.textBaseline='middle';
 const pill=(label,cx,cy,active)=>{
  g.beginPath();
  if(g.roundRect)g.roundRect(cx-15,cy-8,30,16,active?8:5);
  else g.rect(cx-15,cy-8,30,16);
  g.fillStyle=active?accent:'#ffffff';g.fill();
  g.fillStyle=active?'#fff':accent;g.fillText(label,cx,cy+.5);
 };
 const py=Y(pitch),tx=clamp(x,meterLeft+15,w-16),ty=py<43?py+17:py-17;
 if(pitch){
  g.fillStyle='#ff2d551c';g.fillRect(meterLeft,Y(n)-step/2,w-meterLeft,step);
  g.fillStyle='#fafbfd';g.fillRect(19,Y(n)-6,21,12);
  g.fillStyle=accent;g.fillRect(0,Y(n)-step/2,19,Math.max(1,step-.5));g.fillText(note(n),30,Y(n));
 }
 g.fillStyle='#111318';g.fillRect(x,16,1.5,h-28);
 for(const p of labels){
  if(pitch&&Math.abs(tx-p.x)<33&&(Math.abs(ty-p.y)<18||Math.abs(py-p.y)<15))continue;
  pill(p.text,p.x,p.y,false);
 }
 if(pitch){
  g.beginPath();g.arc(x,py,5,0,7);g.fillStyle=accent;g.fill();
  g.strokeStyle='#fff';g.lineWidth=2;g.stroke();pill(note(n),tx,ty,true);
 }
}
function drawMeterReplay(pos=meterPos){
 const cv=$('mrChart');
 if(!$('sheet').open||!cv||!activeMeter?.bounds)return;
 const w=cv.clientWidth,h=cv.clientHeight;
 if(w<=meterLeft+meterRight||h<48)return;
 const dpr=Math.min(devicePixelRatio||1,2.5);
 if(!cv.grid||cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){
  cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);
  cv.grid=meterGrid(w,h,dpr,activeMeter);
 }
 const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);
 const y=meterFrameAt(pos)?.y||0,n=Math.round(y);
 paintMeterPitch(g,w,h,cv.grid,pos,y);
 ui('mrNote',note(n));
 ui('mrFreq',y?(440*2**((y-69)/12)).toFixed(1)+' Hz':'— Hz');
 ui('mrCents',y?((y>=n?'+':'')+Math.round((y-n)*100)+' ct'):'— ct');
 const bar=$('meterProg')?.firstChild;if(bar)bar.style.transform=`scaleX(${(clamp(pos,0,activeMeter.duration)/Math.max(.01,activeMeter.duration)).toFixed(3)})`;
 const tm=$('meterPlayTime');if(tm)ui('meterPlayTime',`${clamp(pos,0,activeMeter.duration).toFixed(1)} / ${activeMeter.duration.toFixed(1)} s`);
}
function stopMeterPlay(resetPos=true){
 cancelAnimationFrame(meterPlayRaf);meterPlayRaf=0;
 if(meterSrc){const s=meterSrc;meterSrc=null;try{s.onended=null;s.stop();s.disconnect()}catch{}}
 if(resetPos)meterPos=0;
 const btn=$('meterPlayBtn');if(btn)btn.textContent=meterPos>0?'继续播放':'播放录音';
 if(activeMeter&&$('mrChart'))drawMeterReplay(meterPos);
}
function startMeterPlayAt(startAt=0){
 if(meterExport||!activeMeter||!activeMeter.samples)return;
 stopMeterPlay(false);
 send('pause');
 ctx??=new AudioContext();ctx.resume();
 if(!activeMeter.audio){
  const buffer=ctx.createBuffer(1,activeMeter.samples,16000);
  fillMeterAudio(buffer.getChannelData(0));
  activeMeter.audio=buffer;
 }
 const src=ctx.createBufferSource();
 src.buffer=activeMeter.audio;src.connect(ctx.destination);
 meterPos=clamp(startAt,0,Math.max(0,activeMeter.duration-.02));
 meterSrc=src;meterPlayAt=ctx.currentTime-meterPos;
 const btn=$('meterPlayBtn');if(btn)btn.textContent='暂停播放';
 const dur=activeMeter.duration;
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
 startMeterPlayAt(meterPos>=activeMeter.duration-.05?0:meterPos);
}
async function meterFile(take,raw){
 // These Android ABIs use little-endian PCM16. Keep the original bytes for
 // both exports instead of round-tripping them through a full Float32 copy.
 const pcm=new Blob(take.chunks);
 if(raw)return pcm;
 const header=new DataView(await Music.wave(new Float32Array(0),16000).arrayBuffer());
 header.setUint32(4,pcm.size+36,true);
 header.setUint32(40,pcm.size,true);
 return new Blob([header.buffer,pcm],{type:'audio/wav'});
}
function meterStamp(){
 const d=new Date(),p=n=>String(n).padStart(2,'0');
 return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function meterSaveUI(){
 const task=meterExport,vid=$('mrSaveVid');
 if(!vid||!activeMeter)return;
 for(const id of ['mrLocal','mrSaveWav','mrAgain','meterPlayBtn','mrManage'])$(id).disabled=!!task;
 const saved=!!activeMeter.id;
 $('mrManage').hidden=!saved;
 $('mrLocal').innerHTML=task?.local?'正在保存…':saved?iconFor('folder')+'查看我的录音':iconFor('mic')+'保存到我的录音';
 vid.disabled=!!task&&(!task.video||task.cancelled||task.percent===100);
 vid.innerHTML=task?.video?(task.cancelled?'正在取消…':task.percent===100?'正在保存…':'取消 · '+task.percent+'%'):iconFor('play')+'存为视频 (MP4)';
 let status=saved?'已保存 · '+new Date(activeMeter.at).toLocaleString():'保存后可在「我的 → 我的录音」中回放。';
 if(task)status=task.local?'正在保存录音和音高轨迹…':task.cancelled?'正在停止导出':task.percent===100?'请选择保存位置':task.video?'正在合成音高画面和录音，关闭回放会取消。':'正在准备录音…';
 ui('mrStatus',status);
}
function meterSaveProgress(percent){
 if(!meterExport)return;
 meterExport.percent=percent;meterSaveUI();
}
function meterSaveDone(message,record){
 const task=meterExport;
 meterExport=null;
 if(record?.id&&task?.local){
  Object.assign(task.take,{id:record.id,name:record.name});
  if(page===3)profilePage();
  if($('sheet').open&&$('heading').textContent==='我的录音')recordings();
 }
 meterSaveUI();
 if(message)toast(message);
}
function cancelMeterVideo(){
 const task=meterExport;
 if(!task?.video||task.cancelled||task.percent===100)return;
 task.cancelled=true;meterSaveUI();
 if(task.sent)Phone.saveCancel();
}
async function saveReplay(target){
 const video=target==='video',local=target==='local';
 if(meterExport){if(video)cancelMeterVideo();return;}
 const take=activeMeter;
 if(!take?.samples)return toast('还没有测音记录');
 if(local&&take.id)return recordings();
 stopMeterPlay(false);
 const task=meterExport={video,local,take,percent:0,sent:false,cancelled:false};
 meterSaveUI();
 let started=false;
 try{
  // Transfer the original mono PCM once. Video rendering never plays or re-records it.
  const blob=await meterFile(take,video||local);
  if(task.cancelled)throw Error('已取消');
  const name=local?'测音录音':`Phonalyze-测音-${meterStamp()}.${video?'mp4':'wav'}`;
  started=Phone.saveBegin(name,local?'application/x-phonalyze-meter':video?'video/mp4':'audio/wav');
  if(!started)throw Error('无法准备录音文件');
  const step=122880;
  for(let i=0;i<blob.size;i+=step){
   const slice=new Uint8Array(await blob.slice(i,i+step).arrayBuffer());
   if(task.cancelled)throw Error('已取消');
   let bin='';
   for(let j=0;j<slice.length;j+=8192)bin+=String.fromCharCode(...slice.subarray(j,j+8192));
   if(!Phone.saveAppend(btoa(bin)))throw Error('请检查可用空间');
  }
  const trace=local||video?JSON.stringify({
   at:take.at,range:meterRangeText(take.frames),
   frames:take.frames.map(f=>[f.time,f.y||0]),
   bounds:video?take.bounds:undefined,
   segments:video?take.segs.map(s=>[(s.start+s.end)/2,s.y,note(s.n)]):undefined
  }):'';
  task.sent=true;
  Phone.saveFinish(trace);
 }catch(e){
  if(started)Phone.saveCancel();
  meterSaveDone(task.cancelled?'已取消导出':(local?'保存失败 · ':'导出失败 · ')+e.message);
 }
}
function releaseMeter(){
 stopMeterPlay(true);
 if(activeMeter)activeMeter.audio=null;
 activeMeter=null;
}
function meterReplayPanel(recording=lastMeter){
 releaseMeter();
 activeMeter=recording;
 if(!activeMeter)return toast('还没有测音记录');
 if(!activeMeter.segs)activeMeter.segs=meterSegments(activeMeter.frames);
 if(!activeMeter.bounds)activeMeter.bounds=meterBounds(activeMeter.frames);
 meterPos=0;
 const dur=activeMeter.duration.toFixed(1);
 panel(activeMeter.name&&activeMeter.name!=='测音录音'?activeMeter.name:'测音回放',
  `<article class="mr-card">
   <div class="row mr-head">
    <strong id="mrNote">—</strong>
    <div class="grow"><div id="mrFreq">— Hz</div><small id="mrCents">— ct</small></div>
    <small class="mr-meta">${dur} s · ${meterRangeText(activeMeter.frames)}</small>
   </div>
   <canvas id="mrChart" aria-label="测音回放音高轨迹"></canvas>
   <div id="meterProg"><i></i></div>
   <div class="row"><small id="meterPlayTime" class="grow">0.0 / ${dur} s</small><small>点击轨迹可定位</small></div>
  </article>
  <div class="mr-controls">
  <div class="row actions mr-btns">
   <button id="meterPlayBtn" class="primary grow" onclick="toggleMeterPlay()">播放录音</button>
   <button id="mrAgain" class="grow" onclick="startMic('meter')">再测一次</button>
  </div>
  <div class="row actions mr-keep">
   <button id="mrLocal" class="grow" onclick="saveReplay('local')"></button>
   <button id="mrManage" hidden onclick="manageMeter()">管理</button>
  </div>
  <div class="row actions mr-saves">
   <button id="mrSaveWav" class="grow" onclick="saveReplay('wav')">${iconFor('down')}存为音频 (WAV)</button>
   <button id="mrSaveVid" class="grow" onclick="saveReplay('video')">${iconFor('play')}存为视频 (MP4)</button>
  </div>
  <p class="privacy" id="mrStatus" role="status"></p>
  </div>`);
 meterSaveUI();
 const cv=$('mrChart');
 if(cv){
  const seekAt=e=>{
   const r=cv.getBoundingClientRect();
   const frac=clamp((e.clientX-r.left-meterLeft)/Math.max(1,r.width-meterLeft-meterRight),0,1);
   meterPos=frac*activeMeter.duration;drawMeterReplay();
  };
  let pointer=null,resume=false;
  cv.onpointerdown=e=>{
   if(meterExport||pointer!==null)return;
   pointer=e.pointerId;resume=!!meterSrc;
   if(resume)stopMeterPlay(false);
   try{cv.setPointerCapture(pointer)}catch{}
   seekAt(e);
  };
  cv.onpointermove=e=>{if(e.pointerId===pointer)seekAt(e)};
  cv.onpointerup=cv.onpointercancel=cv.onlostpointercapture=e=>{
   if(pointer!==e.pointerId)return;
   pointer=null;
   if(e.type==='pointerup')seekAt(e);
   if(resume&&$('sheet').open&&!document.hidden)startMeterPlayAt(meterPos);
  };
 }
 requestAnimationFrame(()=>drawMeterReplay(0));
}
$('sheet').addEventListener('close',()=>{if(!$('sheet').open){silenceTones();cancelMeterVideo();releaseMeter()}});
function startMic(kind){
 if(mic){stopMic();return}
 if(!track||!$("busy").hidden)return toast("请先完成分析");
 session++;resetClock();run=false;
 silenceTones();cancelMeterVideo();stopMeterPlay(true);closeSheet();go(0);send('pause');mic=kind;micOrigin=kind==='take'?t:0;live=[];buf.fill(0);
 if(kind==='meter'){meterChunks=[];meterSamples=0;}
 resetLiveFilter();detector=PitchEngine.createDetector(16000);requestMic();
}
function requestMic(){
 send('mic',mic==='take'?{song:song.id,start:Math.round(micOrigin*1000),end:Math.round((until||track.duration)*1000)}:{});
}
function permission(ok){if(ok&&mic)requestMic();else{micEnd();toast('请在设置中允许麦克风权限')}}
function micReady(){
 resetLiveFilter();
 document.body.classList.add('is-live');
 toggleMicBar(true);
 updatePlay();ui('measure','结束');addons.forEach(x=>x.ready?.(mic));
 if(!liveRaf)liveRaf=requestAnimationFrame(tickLive);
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
 if(f.y){
  liveLow=Math.min(liveLow,Math.round(f.y));
  liveHigh=Math.max(liveHigh,Math.round(f.y));
 }
 f.duration=len/16000;
 f.time=(live.at(-1)?.time??micOrigin)+f.duration;
 lastMicAt=performance.now();lastMicTime=f.time;
 live.push(f);if(live.length>liveHistoryLimit)live.shift();
 addons.forEach(x=>x.sample?.(f));
 if(!liveRaf&&!document.hidden&&!page)liveRaf=requestAnimationFrame(tickLive);
}
function stopMic(){if(mic)send('stop')}
function micEnd(){
 const type=mic;mic='';resetLiveFilter();
 document.body.classList.remove('is-live');
 toggleMicBar(false);
 const saved=type==='meter'&&meterSamples>=6400;
 if(saved){
  const duration=meterSamples/16000,origin=live.at(-1).time-duration;
  lastMeter={at:Date.now(),chunks:meterChunks,samples:meterSamples,duration,frames:live.map(f=>({time:f.time-origin,y:f.y}))};
 }
 meterChunks=[];meterSamples=0;
 updatePlay();ui('measure','实时测音');addons.forEach(x=>x.end?.(type));draw();
 if(saved&&page===0&&!document.hidden)meterReplayPanel();
}
