// Regression scenarios executed by ui.py inside the real mobile page.
async () => {
 const errors=[];
 const check=(ok,msg)=>{if(!ok)errors.push(msg)};
 const last=kind=>commands.filter(c=>c.cmd===kind).at(-1);
 const wait=()=>new Promise(resolve=>setTimeout(resolve,35));
 closeSheet();go(0);await wait();

 const chartHeight=$('chart').clientHeight;
 toast('message');
 check($('chart').clientHeight===chartHeight,'toast shifted playback controls');
 $('toast').hidden=true;

 // No exercise can continue playing preview notes into the microphone.
 prepareDrill(2,57);example();example();
 check(previewTones.size===9,'overlapping scale previews');
 startMic('drill');micReady();
 check(!previewTones.size,'example still playing during recording');
 const before=logbook().length;
 live=Array.from({length:253},(_,i)=>({time:(i+1)/25,y:i===45?57:0}));
 micEnd();
 check(logbook().length===before&&$('heading').textContent==='有效声音不足','a single voiced frame produced a training score');
 closeSheet();await wait();

 const originalFetch=window.fetch;
 Phone.checkedLyrics=(path,ok)=>{window.checked=ok};
 for(const [data,ok] of [['',false],['   ',false],['[ar:test]',false],['[00:02.00]',false],
     ['[00:00.00]测试',true],['第一行\n第二行',true],['1\n00:00:00,500 --> 00:00:02,000\n测试',true],
     [new Uint8Array([0,9,20,0,2]),false]]){
  window.fetch=async()=>new Response(data);
  await checkLyrics('demo/test.tmp');
  check(window.checked===ok,'lyric validation failed for '+data);
 }
 window.fetch=originalFetch;

 // Plain text uses seconds in the Android UI and milliseconds in Ly.
 const estimated=parseLyrics('一\n二\n三',7);
 check(estimated.approx&&estimated.lines.map(x=>x.start).join()==='0,2333,4667','estimated lines collapsed at 0 s');
 const originalBinary=binary,encode=s=>new TextEncoder().encode(s).buffer;
 const captions='[00:00.350]字幕甲\n[00:01.600]\n[00:02.250]字幕乙\n[00:04.750]';
 const files={'subtitles.lrc':encode(captions),'embedded.json':encode(JSON.stringify(['无时间戳']))};
 binary=async(_,name)=>files[name]||null;
 const withSubs={duration:7};await readEmbeddedLyrics('x',withSubs);
 check(withSubs.embeddedLyrics?.source==='内嵌字幕'&&withSubs.embeddedLyrics.lines[0].end===1600,'subtitle timing or priority lost');
 check(Ly.activeIndex(withSubs.embeddedLyrics.lines,1800)===-1,'subtitles remained during a gap');
 files['embedded.json']=encode(JSON.stringify(['[ar:作者]','[00:01.50]嵌入甲\\n[00:04.00]嵌入乙']));
 const tagged={duration:7};await readEmbeddedLyrics('x',tagged);
 check(tagged.embeddedLyrics?.source==='内嵌歌词'&&tagged.embeddedLyrics.lines[1]?.start===4000,'timed tag did not win');
 files['embedded.json']=encode('invalid');
 const bad={duration:7};await readEmbeddedLyrics('x',bad);
 check(bad.embeddedLyrics?.source==='内嵌字幕','damaged tag blocked subtitle fallback');
 delete files['subtitles.lrc'];
 const empty={duration:7};await readEmbeddedLyrics('x',empty);
 check(!empty.embeddedLyrics,'unrelated metadata became lyrics');
 const beforeLyrics=track.embeddedLyrics;
 track.embeddedLyrics=tagged.embeddedLyrics;
 files['words.txt']=encode('[00:00.01]手动歌词');
 await reloadLyrics(song.id,true);
 check(lines[0].text==='手动歌词','manual override was replaced');
 toggleLyricsSource();await reloadLyrics();
 check(lines[0].text==='嵌入甲'&&$('options').innerText.includes('使用导入歌词'),'embedded selection not retained');
 await reloadLyrics(song.id,true);
 check(lines[0].text==='手动歌词','a new manual import did not win');
 files['words.txt']=encode('[ar:test]');
 await reloadLyrics();
 check(lines[0].text==='嵌入甲','empty manual file hid embedded lyrics');
 binary=originalBinary;track.embeddedLyrics=beforeLyrics;
 closeSheet();await reloadLyrics();

 const meta=(id,parent='')=>({id,name:id,mode:0,start:0,at:0,parent});
 const originalRead=readTrack;
 const fresh=()=>({duration:12,hop:.04,keys:[],frames:Array.from({length:300},(_,i)=>({time:i*.04,hz:220,confidence:1}))});
 Phone.list=()=>JSON.stringify([meta('slow'),meta('current'),meta('v1','current'),meta('v2','current')]);
 let release;
 readTrack=x=>x.id==='slow'?new Promise((_,reject)=>{release=reject}):Promise.resolve(fresh());
 const outdated=choose('slow');await choose('current');release(new Error('old request'));await outdated;await wait();
 check(song.id==='current','an old loading failure replaced the current song');
 await choose('current');
 readTrack=x=>x.id==='v1'?new Promise(resolve=>{release=resolve}):Promise.resolve(fresh());
 const delayed=attach('v1');await attach('v2');release(fresh());await delayed;
 check(take?.id==='v2','an older voice track won a selection race');
 readTrack=async()=>{throw new Error('missing recording')};
 try{await attach('v1')}catch{check(false,'unhandled recording read error')}
 readTrack=originalRead;
 closeSheet();await wait();

 // The mic can be well outside the recorded reference range. A native
 // position reply arriving before the first audio read cannot change its origin.
 sing(2,4);
 check(last('mic').start===2000&&last('mic').end===4000,'native capture is missing the phrase endpoints');
 micReady();state(2220,true);
 detector=()=>({hz:110,confidence:1});
 const voiced=btoa(String.fromCharCode(...new Uint8Array(new Int16Array(640).fill(18000).buffer)));
 for(let i=0;i<6;i++)sample(voiced);
 await wait();draw();
 check(t>=2.24-1e-9&&t<2.31,'the mic playhead stalled without a player reply');
 const playedY=18+(grid.high-45+.5)*grid.step;
 check(playedY>18&&playedY<canvas.clientHeight,'live note clipped outside the reference');
 check(Math.abs(live[0].time-2.04)<.0001,'live and saved takes had different origins');
 check($('speed').disabled&&$('seek').disabled,'controls could desynchronize a recording');
 micEnd();state(2200,false);
 check(!$('speed').disabled&&!$('seek').disabled,'controls remained disabled after recording');

 // Equal alignment scores should retain existing calibration.
 take.duration=3;take.frames=take.frames.slice(0,75);
 referenceStart=4;manual=0;alignTake();
 check(manual===0,'alignment drifted on a repeated pitch: '+manual);
 manual=0;referenceStart=5;
 setLoop(1,3);t=1.5;switchStem('mine');
 check(a<0&&b<0&&last('range').a===-1,'non-overlapping loop froze the playhead');
 setLoop(5.5,7.1);delayBy(100);
 check(stem==='mine'&&last('open').id===take.id,'adjustment unexpectedly switched to the original');
 check(last('range').a===400&&last('range').b===2000,'loop did not track the calibrated voice');
 listen('mine');state(3000,false);play();
 check(last('seek')?.ms===0,'replaying a short take did not restart it');
 setLoop(-1,-1);manual=-5500;
 state(0,false);
 check(t>=0,'negative reference playhead');
 listen('mine');jump(9);
 check(t<=offset()+take.duration+1e-6,'seek outside the selected recording');
 // An imported recording can outlast its reference. It must still be seekable.
 take.duration=18;referenceStart=0;manual=100;
 listen('mine');state(14700,false);
 check(Math.abs(t-14.8)<.001&&+$('seek').max===18.1&&$('end').textContent==='00:18','long take stopped at the reference end');
 jump(17);check(last('seek').ms===16900,'long take lost its tail');
 switchStem('mix');check(+$('seek').max===track.duration&&t===0,'original kept the longer timeline');
 // Repeated seeks reuse a single buffer. Exporting WAV preserves the
 // signed 16-bit microphone samples and the RIFF sizes, including negatives.
 const chunks=Array.from({length:2000},()=>new Int16Array(640));
 chunks[0].set([-32768,-1,0,1,32767]);
 lastMeter={chunks,samples:chunks.length*640,duration:80,
  frames:chunks.map((_,i)=>({time:(i+1)*.04,y:60+Math.floor(i/10)%2}))};
 const wav=new DataView(await (await meterFile(lastMeter,false)).arrayBuffer());
 check(wav.getUint32(4,true)===wav.byteLength-8&&wav.getUint32(40,true)===lastMeter.samples*2,'wrong WAV size');
 check(chunks[0].slice(0,5).every((value,i)=>wav.getInt16(44+i*2,true)===value),'PCM changed during WAV export');
 meterReplayPanel();await wait();
 startMeterPlayAt(1);
 const source=meterSrc.buffer;
 for(let i=2;i<10;i++)startMeterPlayAt(i);
 check(meterSrc.buffer===source,'recreated audio on each seek');
 const gridLabels=$('mrChart').grid.labels;
 check(gridLabels.length>0&&gridLabels.length<30,'long recording labels collided');
 stopMeterPlay();closeSheet();await wait();
 lastMeter={...lastMeter,bounds:null,segs:null};
 go(3);check(page===3,'hidden replay blocked navigation after background recording');
 return errors;
}
