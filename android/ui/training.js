'use strict';
const logbook=()=>JSON.parse(localStorage.historyData||'[]');
function record(kind,seconds,data={}){
 const rows=logbook();
 rows.unshift({kind,seconds,at:Date.now(),...data});
 localStorage.historyData=JSON.stringify(rows.slice(0,1500));
}
const day=at=>new Date(at).toLocaleDateString();
const sumTime=rows=>rows.reduce((s,x)=>s+x.seconds,0);
function historyView(){
 const data=logbook(),scores=data.filter(x=>x.score!=null&&x.coverage!==0).slice(0,10);
 const ranges=data.filter(x=>x.kind==='音域测试').slice(0,5);
 const frequent={};
 for(const r of data)for(const n of r.missed||[])frequent[n]=(frequent[n]||0)+1;
 const errors=Object.entries(frequent).sort((x,y)=>y[1]-x[1]).slice(0,6);
 const songs=new Set(data.filter(x=>x.song).map(x=>x.song)).size;
 panel('成长记录',`<article class="score-board">
 <div><small>练习次数</small><strong>${data.length}</strong></div>
 <div><small>累计分钟</small><strong>${Math.round(sumTime(data)/6)/10}</strong></div>
 <div><small>歌曲数</small><strong>${songs}</strong></div></article>`+
 '<h3>最近 10 次音准命中率</h3><p>按时间从早到晚，仅比较有有效音高的跟唱、模唱和长音练习。</p>'+
 (scores.length?`<div class="trend">${scores.reverse().map(s=>`<div style="height:${Math.max(1,s.score)}%"><small>${s.score}</small></div>`).join('')}</div>`:'<p>完成跟唱或音准训练后查看</p>')+
 '<h3>稳定音域变化</h3>'+ (ranges.map(x=>`<p>${day(x.at)}　<b>${rangeLabel(x)}</b></p>`).join('')||'<p>尚未完成音域测试</p>')+
 '<h3>容易偏离的目标音</h3>'+ (errors.map(([n,count])=>`<p>${note(+n)}　${count} 次练习</p>`).join('')||'<p>暂无记录</p>')+
 '<h3>最近练习</h3>'+data.slice(0,80).map(x=>{
  const title=x.kind+(x.title?' · '+x.title:'');
  const detail=new Date(x.at).toLocaleString()+' · '+time(x.seconds)+(x.score!=null?' · '+x.score+'%':'')+(x.result?' · '+x.result:'');
  return x.take?choice('mic',title,detail,`revisit('${x.take}')`):`<p class="log-entry">${esc(title)}<small>${esc(detail)}</small></p>`;
 }).join('')+
 (data.length?'<button class="danger remove" onclick="clearStats()">清空练习统计</button>':choice('signal','开始练习','从测音或长音训练开始','closeSheet();go(2)')));
}
function clearStats(){panel('确认清空练习统计？',item('确认清空','此操作无法撤销','delete localStorage.historyData;closeSheet();go(3)'))}
async function revisit(id){
 const row=entries().find(x=>x.id===id);
 if(!row)return toast('对应录音已移除');
 closeSheet();if(await choose(row.parent))await attach(id);
}
let quiz=null,drill=null,training=false,timerId=null;
const random=list=>list[Math.floor(Math.random()*list.length)];
const intervals=['同度','小二度','大二度','小三度','大三度','纯四度','三全音','纯五度','小六度','大六度','小七度','大七度','八度'];
function quizStart(kind){
 send('pause');
 const choices=kind?[2,4,5,7,12]:[60,62,64,65,67,69,71];
 const answer=random(choices),root=random([53,55,57,60]);
 quiz={kind,answer,choices,root,at:Date.now()};question();replay();
}
function replay(){
 silenceTones();
 if(quiz.kind)tone(quiz.root,.53);
 tone(quiz.kind?quiz.root+quiz.answer:quiz.answer,.72,quiz.kind?.63:0);
}
function question(selected){
 const q=quiz,name=x=>q.kind?intervals[x]:note(x);
 let feedback='听完后选择答案';
 if(selected!=null){
  const ok=selected===q.answer;
  feedback=(ok?'答对了！':'正确答案是 ')+name(q.answer);
  record(q.kind?'音程辨听':'听音辨音名',Math.min(90,(Date.now()-q.at)/1000),{result:ok?'正确':'未命中',missed:ok||q.kind?[]:[q.answer]});
 }
 panel(q.kind?'听两个音，判断音程':'听音辨音名',`<article><h2>${feedback}</h2></article><div class="chips">${q.choices.map(x=>`<button ${selected==null?`onclick="question(${x})"`:'disabled'} class="${selected!=null&&x===q.answer?'active':''}">${name(x)}</button>`).join('')}</div>`+
 item('再听一次','播放题目','replay()')+item('下一题','随机出题',`quizStart(${q.kind})`));
}
const drillNames=['模唱','长音稳定性','音阶跟唱','滑音练习'];
function prepareDrill(kind,n){
 silenceTones();
 send('pause');
 const r=savedRange(),root=n??(r?Math.round((r.high+r.low)/2)-(kind>=2?3:0):kind===0?random([55,57,59,60,62]):57);
 const targets=(kind===2?[0,2,4,5,7,5,4,2,0]:kind===3?[0,5]:[0]).map(x=>x+root);
 const seconds=[2.5,6,9,4][kind];
 drill={kind,targets,seconds};
 panel(drillNames[kind],`<article><small>目标音　·　${seconds} 秒</small><h2>${targets.map(note).join(' → ')}</h2></article>
 <div class="row"><button class="grow" onclick="prepareDrill(${kind},${Math.max(36,root-1)})">降半音</button><button class="grow" onclick="prepareDrill(${kind},${Math.min(77,root+1)})">升半音</button></div>`+
 item('试听目标音',kind===2?'每秒换一个音':kind===3?'从起点平滑过渡到终点':'聆听后模唱','example()')+
 item('开始训练','看底部倒计时，结束后自动复盘',"startMic('drill')"));
}
function example(){
 silenceTones();
 if(drill.kind===3){
  ctx??=new AudioContext();ctx.resume();
  const osc=ctx.createOscillator(),g=ctx.createGain(),s=ctx.currentTime;
  osc.frequency.setValueAtTime(440*2**((drill.targets[0]-69)/12),s);
  osc.frequency.exponentialRampToValueAtTime(440*2**((drill.targets[1]-69)/12),s+4);
  g.gain.setValueAtTime(.14,s);g.gain.exponentialRampToValueAtTime(.001,s+4.2);
  osc.connect(g).connect(ctx.destination);scheduleTone(osc,s,s+4.2);
 }else drill.targets.forEach((n,i)=>tone(n,.96,i));
}
function drillFrame(f){
 const {seconds,targets,kind}=drill;
 const u=f.time-1;
 const target=kind===3?targets[0]+Math.max(0,u)/seconds*5:targets[Math.max(0,Math.floor(u))%targets.length];
 if(u+1e-9>=seconds){training=false;stopMic();return}
 ui('lyric',u<0?'准备 · '+note(targets[0]):'目标 '+note(target)+'    '+(seconds-u).toFixed(1)+' s');
}
function finishDrill(){
 const {targets,kind,seconds}=drill;
 training=false;
 if(!live.length||live.at(-1).time<seconds+.96)return toast('训练已中止');
 const result=vocalDrill(live.map(f=>({...f,time:f.time-1})),targets,seconds,kind===3);
 if(!result||result.coverage<25)return panel('有效声音不足',item('再试一次','请在安静环境中持续演唱',"startMic('drill')"));
 const {score,bias,coverage,deviation,perNote}=result;
 const missed=[...new Set(targets.filter((_,i)=>perNote[i].count>0&&perNote[i].hits*2<perNote[i].count))];
 record(drillNames[kind],seconds,{score,coverage,missed,result:'波动 '+deviation+' ct'});
 panel('本次训练',`<article><strong>${score}%</strong><p>音准命中率 · 有效覆盖 ${coverage}%</p><h2>平均偏差 ${bias>0?'+':''}${bias} ct</h2><p>相对目标的音高波动（标准差） ${deviation} ct</p></article>`+
 item('再练一次',targets.map(note).join(' → '),"startMic('drill')")+item('调整目标音','选择舒适的音区',`prepareDrill(${kind},${targets[0]})`)+item('成长记录','查看历史练习','historyView()'));
}
function metronome(){
 const bpm=Number(localStorage.bpm||Math.round(track.bpm||90));
 panel('节拍器',`<article><strong id="tempo">${bpm} BPM</strong><p id="beat">4 / 4</p>
 <input style="width:100%" type="range" min="35" max="240" value="${bpm}" oninput="localStorage.bpm=this.value;ui('tempo',this.value+' BPM')"></article>`+
 item('开始 / 暂停','每小节第一拍重音','metroToggle()')+item('使用歌曲速度',track.bpm?track.bpm+' BPM':'未识别到稳定速度',track.bpm?'localStorage.bpm=Math.round(track.bpm);metronome()':''));
}
function metroStop(){clearInterval(timerId);timerId=null}
function metroToggle(){
 if(timerId){metroStop();return ui('beat','已暂停')}
 ctx??=new AudioContext();ctx.resume();let next=ctx.currentTime+.03,count=0;
 timerId=setInterval(()=>{
  if(!$('beat')||!$('sheet').open)return metroStop();
  if(next<ctx.currentTime)next=ctx.currentTime;
  if(next<ctx.currentTime+.08){
   scheduleMetroClick(ctx,next,count%4===0,.7);ui('beat','● '.repeat(count%4+1));count++;
   next+=60/clamp(Number(localStorage.bpm||track.bpm||90),35,240);
  }
 },20);
}
$('sheet').addEventListener('close',metroStop);
addons.push({
 background:metroStop,
 ready:kind=>training=kind==='drill',
 sample:f=>{if(mic==='drill'&&training)drillFrame(f)},
 end:kind=>{if(kind==='drill')finishDrill();if(kind==='meter'&&live.length>25)record('实时测音',live.at(-1).time)},
 range:r=>record('音域测试',live.at(-1)?.time||0,{...r,result:rangeLabel(r)}),
 scored:x=>{
  const s=getScore(Math.max(0,offset()),Math.min(track.duration,offset()+x.duration));
  record('演唱对比',x.name==='跟唱录音'?x.duration:0,{score:s.score,coverage:s.coverage,take:x.id,song:song.id,title:song.name.slice(0,64)});
 }
});
