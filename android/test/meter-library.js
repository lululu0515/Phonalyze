// Exercise public replay actions while keeping native storage in memory.
async () => {
 const check=(result,msg)=>{if(!result)throw Error(msg)};
 const complete=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const source=lastMeter;
 const savedFrames=source.frames.map(f=>[f.time,f.y]);
 const originalWav=new Uint8Array(await (await meterFile(source,false)).arrayBuffer());
 const records=[{id:'song',name:'Test',parent:'',at:10},{id:'take',name:'Vocal',parent:'song',at:15}];
 const id='01234567-89ab-4def-8123-456789abcdef';
 let chunks=[],ref,pcm,trace,writes=0,failed=false;
 Object.assign(Phone,{
  list:()=>JSON.stringify(records),
  saveBegin:(_,mime)=>{check(mime==='application/x-phonalyze-meter','wrong storage kind');writes++;chunks=[];return true},
  saveAppend:chunk=>{chunks.push(Uint8Array.from(atob(chunk),c=>c.charCodeAt(0)));return !failed},
  saveFinish:json=>{trace=JSON.parse(json)},
  saveCancel:()=>{chunks=[]},
  renameMeter:(key,text)=>{if(key!==id)return false;ref.name=text;return true},
  remove:key=>{const i=records.findIndex(x=>x.id===key);if(i<0)return false;records.splice(i,1);return true}
 });
 failed=true;await saveReplay('local');
 check(!meterExport&&!source.id&&!$('mrLocal').disabled,'retry blocked after write failure');
 failed=false;
 await Promise.all([saveReplay('local'),saveReplay('local')]);
 check(writes===2&&meterExport.sent&&$('mrLocal').disabled,'double tap created duplicate');
 check(JSON.stringify(trace.frames)===JSON.stringify(savedFrames),'saved pitches changed');
 pcm=await new Blob(chunks).arrayBuffer();
 check(pcm.byteLength===source.samples*2,'lost audio samples during save');
 ref={kind:'meter',id,name:'测音录音',range:trace.range,samples:source.samples,at:source.at};
 records.unshift(ref);meterSaveDone('ok',ref);
 check(source.id===id&&$('mrLocal').textContent.includes('查看我的录音'),'saved state missing');
 $('mrLocal').click();
 check(writes===2&&$('heading').textContent==='我的录音'&&$('options').querySelectorAll('.choice').length===2,'recordings list or duplicates');
 check(!entries().some(x=>x.id===id),'standalone recording became a song');
 recordings('song');
 check($('options').querySelectorAll('.choice').length===1&&!$('options').innerText.includes('测音录音'),'meter leaked into song takes');
 closeSheet();await complete();go(3);
 check(document.querySelector('.personal strong').textContent==='2 条','wrong count after save');
 const oldBinary=binary;
 const data=new TextEncoder().encode(JSON.stringify(trace)).buffer;
 binary=async(key,file)=>key!==id?null:file==='meter.pcm'?pcm:data;
 // Opening a saved clip must never discard an unsaved one.
 lastMeter={...source,id:null,at:Date.now()};
 const unsaved=lastMeter;
 recordings();await reopenMeter(id);await complete();
 check(activeMeter?.id===id&&lastMeter===unsaved,'lost latest unsaved recording');
 check(JSON.stringify(activeMeter.frames.map(f=>[f.time,f.y]))===JSON.stringify(savedFrames),'pitch round trip failed');
 const restored=new Uint8Array(await (await meterFile(activeMeter,false)).arrayBuffer());
 check(originalWav.length===restored.length&&restored.every((v,i)=>v===originalWav[i]),'audio round trip failed');
 toggleMeterPlay();check(meterSrc?.buffer.length===source.samples,'restored replay unavailable');
 $('mrManage').click();
 check(!meterSrc&&$('mrName').value==='测音录音','manage did not pause or show the name');
 $('mrName').value='  ';renameMeter();
 check(ref.name==='测音录音'&&$('mrName'),'empty name accepted');
 const label='练习 <b>音准</b>';
 $('mrName').value=' '+label+' ';renameMeter();
 check(ref.name===label&&$('heading').textContent===label&&!$('heading').querySelector('b'),'recording name lost or unsafe');
 recordings();
 check($('options').textContent.includes(label)&&!$('options').querySelector('b'),'unsafe name in the list');
 check(!meterSrc&&!activeMeter,'audio kept playing behind the list');
 // A stale response must not reopen the sheet, nor may incomplete audio play.
 const pending=reopenMeter(id);recordings();await pending;
 check($('heading').textContent==='我的录音','stale load changed panel');
 binary=async(key,file)=>file==='meter.pcm'?pcm.slice(0,160):data;
 await reopenMeter(id);
 check(!activeMeter&&$('heading').textContent==='无法读取测音','partial audio accepted');
 binary=async(key,file)=>file==='meter.pcm'?pcm:new TextEncoder().encode('{"frames":[[0,57]]}').buffer;
 await reopenMeter(id);
 check(!activeMeter&&$('heading').textContent==='无法读取测音','invalid pitch trace accepted');
 confirmMeterRemoval(id);recordings();
 check(records.length===3,'dismissed deletion lost data');
 confirmMeterRemoval(id);$('mrConfirmDelete').click();
 check(lastMeter===unsaved&&records.length===2&&document.querySelector('.personal strong').textContent==='1 条','wrong recording deleted');
 binary=oldBinary;
}
