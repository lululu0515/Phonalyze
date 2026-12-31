'use strict';
Object.assign(practiceIcons,{
 search:'M18 10a8 8 0 1 1-16 0a8 8 0 1 1 16 0M16 16l6 6',
 close:'M6 6l12 12M18 6L6 18',
 heart:'M12 21 3 12C-2 4 7 0 12 6c5-6 14-2 9 6Z',
 down:'M12 3v12M7 10l5 5 5-5M4 16v4h16v-4',
 up:'M12 16V3M7 8l5-5 5 5M4 16v4h16v-4',
 data:'M4 19V10M10 19V5M16 19v-7M22 19V7',
 more:'M5 12a1 1 0 1 0 .01 0M12 12a1 1 0 1 0 .01 0M19 12a1 1 0 1 0 .01 0',
 info:'M12 2a10 10 0 1 0 .01 0M12 11v6M12 7v.3',
 play:'M7 4l13 8-13 8Z',pause:'M8 5v14m8-14v14',stop:'M6 6h12v12H6Z',
 ai:'M10 3C9 10 8 11 2 12c6 1 7 2 8 9 1-7 2-8 8-9-6-1-7-2-8-9ZM19 2v6m-3-3h6m-2 11v5m-2.5-2.5h5',
 folder:'M3 6V4h7l2 3h9v13H3V6Z',
 back5:'M4 4v6h6M4 10a9 9 0 1 1 1 8',
 next5:'M20 4v6h-6M20 10a9 9 0 1 0-1 8',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1'
});
const titleOf=x=>x.name.replace(/\.(mp3|wav|flac|m4a|aac|ogg|mp4|webm)$/i,'');
function initViews(){
 for(const el of document.querySelectorAll('[data-symbol]'))el.insertAdjacentHTML('afterbegin',iconFor(el.dataset.symbol));
 $('sheet').addEventListener('click',e=>{
  if(e.target===$('sheet')&&e.clientY<$('sheet').getBoundingClientRect().top)closeSheet();
 });
 updatePlay();
}
function updatePlay(){
 const action=mic?'stop':run?'pause':'play';
 const label=mic?'结束录音':run?'暂停':'播放';
 for(const el of [$('play'),page===1?$('miniPlay'):null]){
  if(!el||el.dataset.action===action)continue;
  el.dataset.action=action;el.innerHTML=iconFor(action);el.setAttribute('aria-label',label);
 }
}
function setArt(el){
 el.classList.toggle('demo-art',song.id==='demo');
 el.style.backgroundImage=asset?'url('+asset+')':'';
}
function choice(icon,title,sub,action,aside=''){
 return `<button class="choice" onclick="${esc(action)}"><span class="symbol">${iconFor(icon)}</span>
 <span class="grow">${esc(title)}${sub?`<small>${esc(sub)}</small>`:''}</span>${aside?`<small class="badge">${esc(aside)}</small>`:''}${iconFor('arrow')}</button>`;
}
let libraryRows=[],libraryTab=0;
function libraryPage(){
 const rows=entries(),counts=new Map();
 for(const x of rows)if(x.parent)counts.set(x.parent,(counts.get(x.parent)||0)+1);
 libraryRows=[...rows.filter(x=>!x.parent),demo].map(x=>({...x,count:counts.get(x.id)||0}));
 $('library').innerHTML=`<div class="row page-title"><h2 class="grow">曲库</h2><small>本地 · ${libraryRows.length} 首</small></div>
 <div class="mini row">
  <button class="mini-main grow row" onclick="go(0)" aria-label="回到音高分析">
   <span class="artwork" id="miniCover"></span><span class="grow"><small id="miniStatus"></small>
   <strong class="cut">${esc(titleOf(song))}</strong></span>
  </button>
  <button id="miniPlay" class="primary" onclick="play()"></button>
 </div>
 <div class="search row">${iconFor('search')}<input id="query" class="grow" type="search" placeholder="搜索歌名或歌手" aria-label="搜索曲库" oninput="filterLibrary()"></div>
 <div id="libTabs" class="row">${['全部','已收藏','有录音'].map((name,i)=>`<button onclick="filterLibrary(${i})">${name}</button>`).join('')}</div>
 <div id="songRows"></div>`;
 setArt($('miniCover'));updatePlay();miniStatus();filterLibrary();
}
function miniStatus(position=t){
 if(page!==1)return;
 ui('miniStatus',(run?'播放中':'当前歌曲')+' · '+time(position)+' / '+time(timelineDuration()));
}
function favorite(id){
 const key='star:'+id;
 if(localStorage[key])localStorage.removeItem(key);else localStorage[key]='1';
 filterLibrary();
}
function filterLibrary(tab=libraryTab){
 libraryTab=tab;
 [...$('libTabs').children].forEach((el,i)=>{toggle(el,i===tab);el.setAttribute('aria-pressed',i===tab)});
 const query=$('query').value.trim().toLowerCase();
 const visible=libraryRows.filter(x=>x.name.toLowerCase().includes(query)&&(!tab||(tab===1?localStorage['star:'+x.id]:x.count)));
 $('songRows').innerHTML=visible.map(x=>{
  const current=x.id===song.id,star=!!localStorage['star:'+x.id];
  const subtitle=[x.id==='demo'?'内置练习曲':modes[x.mode],x.count?x.count+' 条录音':''].filter(Boolean).join(' · ');
  return `<div class="lib-row row ${current?'current':''}">
   <button class="row grow" onclick="${current?'go(0)':`choose('${x.id}')`}">
   <span class="symbol">${iconFor(current?'signal':x.mode===2?'ai':'note')}</span>
   <span class="grow"><span class="cut">${esc(titleOf(x))}</span><small>${subtitle}</small></span></button>
   ${x.count?`<button aria-label="查看录音" onclick="recordings('${x.id}')">${iconFor('mic')}</button>`:''}
   <button class="favorite" aria-label="${star?'取消收藏':'收藏'}" aria-pressed="${star}" onclick="favorite('${x.id}')">${iconFor('heart')}</button></div>`;
 }).join('')||`<div class="empty">${iconFor(query?'search':tab===1?'heart':'mic')}<h3>${query?'没有找到相关歌曲':tab===1?'还没有收藏':'还没有跟唱录音'}</h3><p>${query?'换个关键词试试':tab===1?'点歌曲右侧的爱心，就能在这里找到它。':'在练习室录制或导入演唱后，歌曲会出现在这里。'}</p>
 <button onclick="${!query&&tab===2?'go(2)':`$('query').value='';filterLibrary(0)`}">${!query&&tab===2?'去练习':'查看全部'}</button></div>`;
}
const isRecording=x=>x.kind==='meter'||!!x.parent;
function recordings(id){
 releaseMeter();
 const rows=allEntries(),tracks=new Map([demo,...rows].map(x=>[x.id,x]));
 const data=rows.filter(x=>isRecording(x)&&(!id||x.parent===id));
 panel('我的录音',data.length?data.map(x=>{
  const date=new Date(x.at).toLocaleString();
  if(x.kind==='meter'){
   const length=(x.samples/16000).toFixed(1)+' 秒';
   return choice('signal',x.name+' · '+length,date,`reopenMeter('${x.id}')`,x.range==='未检测到稳定音高'?'':x.range);
  }
  return choice('mic',tracks.get(x.parent)?.name||x.name,date+' · '+x.name,`revisit('${x.id}')`);
 }).join(''):
  choice('signal','实时测音','在回放时保存音频和音高轨迹',"startMic('meter')")+
  choice('mic','开始跟唱','录制或导入演唱，保存后可反复回听','closeSheet();go(2);duets()'));
}
async function reopenMeter(id){
 if(meterExport)return toast('请等待保存完成');
 const row=allEntries().find(x=>x.kind==='meter'&&x.id===id);
 if(!row){recordings();return toast('对应测音已移除')}
 panel('测音回放','<p id="loadingMeter" role="status">正在读取录音和音高轨迹…</p>');
 // Do not replace a new sheet after a slow read or lose the last unsaved take.
 const marker=$('loadingMeter'),current=()=>$('sheet').open&&$('loadingMeter')===marker;
 try{
  const [audio,details]=await Promise.all([binary(id,'meter.pcm'),binary(id,'trace.json')]);
  if(!current())return;
  if(!details||!audio||audio.byteLength!==row.samples*2||row.samples<6400||row.samples>16000*600)throw Error();
  const list=JSON.parse(new TextDecoder().decode(details)).frames;
  if(!Array.isArray(list)||!list.length||list.length>liveHistoryLimit)throw Error();
  const duration=row.samples/16000;
  let previous=0;
  const frames=list.map(([time,y])=>{
   if(!Number.isFinite(time)||time<=previous||!Number.isFinite(y)||y<0||y>150)throw Error();
   previous=time;return {time,y};
  });
  if(Math.abs(previous-duration)>.001)throw Error();
  meterReplayPanel({...row,duration,frames,chunks:[new Int16Array(audio)]});
 }catch{
  if(current())panel('无法读取测音','<p>录音或音高轨迹不完整。其他录音仍可正常打开。</p>'+
   item('返回我的录音','查看其他记录','recordings()')+
   item('删除这条记录','仅删除这次测音',`confirmMeterRemoval('${id}')`));
 }
}
function manageMeter(){
 if(!activeMeter?.id||meterExport)return;
 stopMeterPlay(false);
 panel('管理测音录音',
  '<label class="mr-label" for="mrName">录音名称</label>'+
  '<input id="mrName" type="text" maxlength="40" enterkeyhint="done" autocomplete="off">'+
  '<div class="row actions"><button class="primary grow" onclick="renameMeter()">保存名称</button><button class="grow" onclick="meterReplayPanel(activeMeter)">取消</button></div>'+
  item('删除这条录音','仅删除本机的录音和音高轨迹','confirmMeterRemoval(activeMeter.id)'));
 const field=$('mrName');
 field.value=activeMeter.name||'测音录音';
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)renameMeter()};
}
function renameMeter(){
 const name=$('mrName').value.trim(),id=activeMeter.id;
 if(!name)return toast('请输入录音名称');
 if(!Phone.renameMeter(id,name))return toast('未能修改名称，请重试');
 if(lastMeter?.id===id)lastMeter.name=name;
 activeMeter.name=name;meterReplayPanel(activeMeter);toast('已更新录音名称');
}
function confirmMeterRemoval(id){
 const row=allEntries().find(x=>x.kind==='meter'&&x.id===id);
 if(!row)return recordings();
 stopMeterPlay(true);
 panel('删除这条测音？','<p>'+esc(new Date(row.at).toLocaleString())+' · '+(row.samples/16000).toFixed(1)+' 秒</p>'+
  '<p>将删除本机的录音和音高轨迹，已导出的文件不受影响。</p>'+
  `<div class="row actions"><button class="grow" onclick="recordings()">取消</button><button class="primary grow" id="mrConfirmDelete" onclick="removeMeter('${id}')">确认删除</button></div>`);
}
function removeMeter(id){
 if(!allEntries().some(x=>x.kind==='meter'&&x.id===id))return recordings();
 if(!Phone.remove(id))return toast('删除失败，请稍后重试');
 if(lastMeter?.id===id)lastMeter=null;
 if(page===3)profilePage();
 recordings();toast('已删除测音录音');
}
function activityChart(rows){
 const days=Array.from({length:7},(_,i)=>{
  const d=new Date();d.setDate(d.getDate()-6+i);
  return {label:i===6?'今':'日一二三四五六'[d.getDay()],seconds:sumTime(rows.filter(x=>day(x.at)===day(d)))};
 });
 const max=Math.max(1,...days.map(d=>d.seconds));
 return days.map(d=>`<span aria-label="${d.label} ${time(d.seconds)}"><span style="height:${d.seconds?Math.max(9,Math.round(46*d.seconds/max)):3}px"></span>${d.label}</span>`).join('');
}
function profilePage(){
 const rows=logbook(),today=rows.filter(x=>day(x.at)===day(Date.now())),clips=allEntries().filter(isRecording);
 const range=savedRange();
 $('profile').innerHTML=`<div class="page-title row"><h2 class="grow">我的</h2><small>本地练习档案</small></div>
 <div class="dashboard">
  <button class="activity" onclick="historyView()">
   <div class="row"><span class="grow">今日练习</span><span>成长记录 ${iconFor('arrow')}</span></div>
   <div class="row"><div class="grow"><strong>${time(sumTime(today))}</strong><small>${today.length} 次 · 累计 ${Math.round(sumTime(rows)/6)/10} 分钟</small></div>
   <div class="week" aria-label="最近七天练习时长">${activityChart(rows)}</div></div>
  </button>
  <div class="personal">
   <button onclick="recordings()">${iconFor('mic')}我的录音<strong>${clips.length} 条</strong></button>
   <button onclick="rangeIntro()">${iconFor('range')}稳定音域<strong>${range?rangeLabel(range):'去测量'}</strong></button>
  </div>
 </div>
 <h3>应用与数据</h3>
 <div class="group">${choice('ai','AI 人声分离','在线下载或从本地导入','modelPanel()',modelJob?'安装中':Phone.model()?'已安装':'未安装')}
 ${choice('info','关于 Phonalyze','GitHub 仓库、数据与使用说明','aboutApp()','v'+$('edition').textContent)}</div>
 <p class="privacy">音频与练习记录保存在本机，仅在线下载模型时联网。</p>`;
}
function aboutApp(){
 panel('关于 Phonalyze',`<article><strong>Phonalyze</strong><p>Android · v${esc($('edition').textContent)}</p></article>
 <h3>开源项目 · GitHub</h3>
 <article class="repo-card">
  <strong>lululu0515 / Phonalyze</strong>
  <p>安卓版源码在 <b>app</b> 分支，桌面版在 <b>main</b> 分支。欢迎查看源码、反馈问题或参与开发。</p>
  <p class="repo-address">${esc(Phone.repository())}</p>
  <div class="row actions"><button class="primary grow" onclick="send('repository')">打开仓库 ↗</button><button class="grow" onclick="send('repository',{copy:true})">复制链接</button></div>
 </article>
 <h3>数据保存在本机</h3><p>卸载或清除数据会移除曲库、模型与录音。测音回放可保存到「我的录音」。重要录音请提前导出到其他位置。</p>
 <h3>识别结果</h3><p>音高、音域和调性为估计值。分离后可能保留和声或乐器，请结合试听判断。</p>
 <h3>使用技巧</h3><p>左右拖动音高图定位，双指缩放时间轴。点击左侧钢琴键试听，点击歌词定位到乐句。</p>`);
}
