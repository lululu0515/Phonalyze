(() => {
  const $=id=>document.getElementById(id);
  const native=window.phonalyzeDesktop;
  const pitchRevision=4;
  const example={name:'暮色回声',demo:true,duration:54.4};
  async function loadExample(){
    const fetchPart=async part=>{
      const response=await fetch('/engine/demo/'+part,{headers:{'X-Phonalyze':'1'}});
      if(!response.ok)throw Error('示例资源加载失败');
      return response;
    };
    const [data,body]=await Promise.all([
      fetchPart('song').then(r=>r.blob()).then(blob=>decode(new File([blob],'示例音频.mp3',{type:'audio/mpeg'}))),
      fetchPart('analysis').then(r=>r.arrayBuffer())
    ]);
    const name=[data.title,data.artist].filter(Boolean).join(' - ')||data.name;
    const info=unpack(body);
    if(!info.voice || Math.abs(info.voice.length-data.samples.length)>2304)throw Error('示例音轨长度不符');
    if(info.voice.length!==data.samples.length){
      const aligned=new Float32Array(data.samples.length);
      aligned.set(info.voice.subarray(0,aligned.length));info.voice=aligned;
    }
    Object.assign(example,{name,duration:data.duration,thumb:data.thumb});
    return {...data,...info,name,builtin:true,mode:'mdx'};
  }
  function unpack(body){
    const size=new DataView(body).getUint32(0,true);
    const info=JSON.parse(new TextDecoder().decode(new Uint8Array(body,4,size)));
    const voice=info.has_voice?new Float32Array(body,4+size):null;
    return {chroma:info.chroma,frames:info.frames,hop:info.hop,voice,elapsed:info.elapsed_ms,mdxBackend:info.mdx_backend||''};
  }
  let modelReady=!!native?.mdx,installing=false;
  const modes={mdx:'AI 人声分离',dsp:'快速分离',dry:'原音分析',web:'原音分析'};
  const isLyric=f=>/\.(lrc|srt|txt)$/i.test(f.name);
  const baseName=f=>f.name.replace(/\.[^.]+$/,'');
  const storeKey='phonalyze-engine';
  let mode=native?.mdx?'mdx':native?'dsp':'web';
  try {
    const saved=localStorage.getItem(storeKey);
    if(native && (['dsp','dry'].includes(saved)||saved==='mdx'&&native.mdx)) mode=saved;
  } catch { /* storage optional */ }

  // IndexedDB keeps large blobs out of localStorage. Listing only reads
  // metadata, and saves of playback position never rewrite audio.
  let database;
  function db() {
    if (!database) database=new Promise((resolve,reject)=>{
      const open=indexedDB.open('phonalyze-studio',1);
      open.onupgradeneeded=()=>{
        open.result.createObjectStore('catalog',{keyPath:'key'});
        open.result.createObjectStore('recordings');
      };
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(open.error);
    });
    return database;
  }
  async function read(table,key) {
    const conn=await db();
    return new Promise((ok,fail)=>{
      const store=conn.transaction(table).objectStore(table);
      const req=key?store.get(key):store.getAll();
      req.onsuccess=()=>ok(req.result);
      req.onerror=()=>fail(req.error);
    });
  }
  async function write(key,item,signal,onCommit) {
    const conn=await db();
    signal?.throwIfAborted();
    return new Promise((ok,fail)=>{
      const tx=conn.transaction(['catalog','recordings'],'readwrite');
      const abort=()=>{try{tx.abort()}catch{ /* transaction already ended */ }};
      const detach=()=>signal?.removeEventListener('abort',abort);
      signal?.addEventListener('abort',abort,{once:true});
      tx.oncomplete=()=>{detach();ok()};
      tx.onabort=()=>{detach();fail(signal?.reason||tx.error)};
      try{
        if(item){
          const {name,duration,original,mode,sampleRate,chroma,frames,hop,voice,elapsed,mdxBackend}=item;
          tx.objectStore('catalog').put({key,name,duration,mode,thumb:item.thumb,stamp:Date.now(),size:original.size+(voice?.byteLength||0)});
          const last=tx.objectStore('recordings').put({original,mode,sampleRate,chroma,frames,hop,voice,elapsed,mdxBackend,pitchRevision},key);
          // IndexedDB starts committing as soon as this last success handler returns.
          last.onsuccess=()=>{if(!signal?.aborted){detach();onCommit?.()}};
        }else{
          tx.objectStore('catalog').delete(key);
          tx.objectStore('recordings').delete(key);
        }
      }catch(error){
        // A synchronous structured-clone failure must not leave a catalog entry.
        abort();
        fail(error);
      }
    });
  }
  async function identity(file) {
    if(crypto.subtle){
      const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    }
    return file.name+'-'+file.size+'-'+file.lastModified;
  }
  async function artwork(blob) {
    if(!blob)return {};
    let bitmap;
    try {
      bitmap=await createImageBitmap(blob);
      const side=Math.min(bitmap.width,bitmap.height);
      function square(size) {
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=Math.min(side,size);
        const ctx=canvas.getContext('2d');
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,canvas.width,canvas.height);
        const webp=canvas.toDataURL('image/webp',.91);
        return webp.startsWith('data:image/webp')?webp:canvas.toDataURL('image/jpeg',.9);
      }
      return {cover:square(480),thumb:square(80)};
    } catch {return {}} finally {bitmap?.close()}
  }
  async function decode(file) {
    const decoder=new OfflineAudioContext(1,1,44100);
    const bytes=await file.arrayBuffer();
    const {embedded,cover,title,artist}=readId3(bytes);
    const [buffer,images]=await Promise.all([decoder.decodeAudioData(bytes),artwork(cover)]);
    const channels=buffer.numberOfChannels;
    const samples=new Float32Array(buffer.length);
    for(let ch=0; ch<channels; ch++) {
      const channel=buffer.getChannelData(ch);
      for(let i=0; i<samples.length; i++) samples[i]+=channel[i]/channels;
    }
    const ext=file.name.match(/\.([\da-z]{1,6})$/i);
    return {name:baseName(file)||file.name,original:file,embedded,title,artist,...images,format:ext?ext[1].toUpperCase():'音频',
            channels,samples,buffer,sampleRate:buffer.sampleRate,duration:buffer.duration};
  }

  async function nativeRun(data,method,signal,progress) {
    const token=crypto.getRandomValues(new Uint32Array(1))[0]||1;
    const channels=method!=='dry' && data.buffer?.numberOfChannels===2?2:1;
    const parts=channels===2?[data.buffer.getChannelData(0),data.buffer.getChannelData(1)]:[data.samples];
    if(method==='stem')parts.push(data.voice);
    const totalBytes=parts.reduce((sum,arr)=>sum+arr.byteLength,0);
    if(totalBytes>512*1024*1024) throw new Error('解码后音频超过 512 MB，请分段导入');
    const request=(cmd,params={})=>fetch('/engine/'+cmd,{headers:{'X-Phonalyze':'1'},...params});
    const cancel=()=>request('cancel/'+token,{method:'POST'}).catch(()=>{});
    signal.addEventListener('abort',cancel,{once:true});
    let pending=false,finished=false;
    const timer=setInterval(async()=>{
      if(pending||finished) return;
      pending=true;
      try {
        const p=Number(await (await request('status/'+token)).text())/1000;
        if(!finished && Number.isFinite(p)) progress(p);
        if(signal.aborted) cancel();
      } catch { /* the result request carries errors */ }
      finally { pending=false; }
    },220);
    try {
      // Stream Uint8Array chunks instead of a single Blob POST to stay safe on
      // macOS WKURLSchemeHandler and avoid large single-message IPC spikes.
      const begin=await request(['analyze-begin',token,method,data.sampleRate,channels,totalBytes].join('/'),{method:'POST'});
      signal.throwIfAborted();
      if(!begin.ok) throw new Error(await begin.text());
      const chunkBytes=4*1024*1024;
      let seq=0;
      for(const plane of parts){
        for(let off=0;off<plane.byteLength;off+=chunkBytes){
          signal.throwIfAborted();
          const len=Math.min(chunkBytes,plane.byteLength-off);
          const slice=new Uint8Array(plane.buffer,plane.byteOffset+off,len).slice();
          const up=await request(['analyze-append',token,seq++].join('/'),{method:'POST',body:slice});
          signal.throwIfAborted();
          if(!up.ok) throw new Error(await up.text());
        }
      }
      const response=await request(['analyze-run',token].join('/'),{method:'POST'});
      signal.throwIfAborted();
      if(!response.ok) throw new Error(await response.text());
      const body=await response.arrayBuffer();
      const result=unpack(body);
      if(result.voice && result.voice.length!==data.samples.length) throw new Error('分轨长度与原音不一致');
      return result;
    } catch(error) {
      // A failed request can leave the native side waiting for the next chunk.
      await cancel();
      throw error;
    } finally {
      finished=true; clearInterval(timer); signal.removeEventListener('abort',cancel);
    }
  }

  // Previewing a stem preserves the original media as the master clock, so
  // video, lyrics and seeking continue to use the same timeline.
  function createMonitor(audio,volume) {
    const player=$('stemAudio'), take=$('takeAudio');
    let url=null,track,stem='mix';
    let referenceLevel=1,takeLevel=0;
    const group=$('stems');
    function level() {
      // Apply the same reference gain to the original and either selected stem.
      // Master volume/mute and stem changes must never undo a solo selection.
      const master=volume();
      // Keep the timeline running silently, and stop unused reference decoders.
      audio.muted=stem!=='mix'||!master||!referenceLevel;
      player.muted=stem==='mix'||!master||!referenceLevel;
      take.muted=!master||!takeLevel;
      audio.volume=stem==='mix'?master*referenceLevel:0;
      player.volume=stem==='mix'?0:master*referenceLevel;
      take.volume=master*takeLevel;
      if(player.muted)player.pause();
      else if(player.paused && !audio.seeking)play();
    }
    function mix(reference,own) {
      referenceLevel=reference;
      takeLevel=own;
      level();
    }
    function sync(force=false) {
      if(player.muted || stem==='mix') return;
      if(force||Math.abs(player.currentTime-audio.currentTime)>.085) player.currentTime=audio.currentTime;
    }
    function play(){
      if(player.muted||stem==='mix'||audio.paused)return;
      sync(true);
      player.playbackRate=audio.playbackRate;
      player.play().catch(e=>{if(e.name!=='AbortError') switchTo('mix')});
    }
    function wav(which) {
      if(which==='vocal')return Music.wave(track.voice,track.sampleRate);
      // Subtract the same centered vocal from each channel of the original.
      const l=track.buffer?.getChannelData(0)||track.samples;
      const r=track.buffer?.numberOfChannels===2?track.buffer.getChannelData(1):null;
      return Music.wave(l,track.sampleRate,r,track.voice);
    }
    function switchTo(which) {
      if(which===stem) return;
      player.pause();
      if(url){URL.revokeObjectURL(url);url=null;}
      stem=which;
      if(which!=='mix') {
        url=URL.createObjectURL(wav(which));
        player.src=url;
      }else {player.removeAttribute('src');player.load()}
      level();
      for(const b of group.children) b.setAttribute('aria-pressed',b.dataset.stem===which);
    }
    audio.addEventListener('playing',play);
    for(const type of ['pause','waiting','seeking','ended']) audio.addEventListener(type,()=>player.pause());
    audio.addEventListener('seeked',()=>{sync(true);if(!audio.paused)play()});
    audio.addEventListener('ratechange',()=>{player.playbackRate=audio.playbackRate});
    audio.addEventListener('timeupdate',()=>sync());
    group.onclick=e=>{if(e.target.dataset.stem)switchTo(e.target.dataset.stem)};
    return {level,mix,switchTo,wav,load(song){
      switchTo('mix');track=song;
      group.hidden=!song.voice;
      const name=song.demo?'主旋律':'人声';
      group.querySelector('[data-stem=vocal]').textContent=name;
      document.querySelector('[data-save=vocal] span').textContent=name;
      for(const btn of document.querySelectorAll('[data-save=vocal],[data-save=backing],[data-save=stems]')) btn.hidden=!song.voice;
    }};
  }
  globalThis.createStudio=function({s,toast,showDialog,useTrack,demo,analyze,lyrics,audio,volume}){
    const queue=[];
    const monitor=createMonitor(audio,volume);
    const shelf=$('shelf');
    let busy=false,rev=0;
    $('engine').hidden=!native;
    function labelMode(){ $('engine').querySelector('b').textContent=modes[mode]; }
    function choose(id){
      mode=id;labelMode();
      try{localStorage.setItem(storeKey,id)}catch{}
    }
    function offerDownload(){
      const modelDest=native?.platform==='macos'?'应用数据目录（~/Library/Application Support/Phonalyze/models）':'程序的 models 文件夹';
      const proxyHint=native?.platform==='windows'?'（自动读取系统代理）':'';
      showDialog('安装 AI 人声分离模型','<p>从 GitHub 官方源下载约 63.6 MB 的 UVR-MDX-NET-Voc_FT 模型'+proxyHint+'。应用会校验文件完整性，保存在'+modelDest+'中。下载后可离线使用，音频不会上传。</p><p>请遵守模型发布者的使用条款。也可关闭此窗口，继续使用快速分离。</p><div id="modelProgWrap" hidden><p id="modelProgText">准备下载…</p><progress id="modelProg" max="1" value="0" style="width:100%"></progress></div><div class="dialog-buttons"><button class="btn primary" id="getModel">下载并启用</button></div>');
      $('getModel').onclick=async()=>{
        if(installing)return;
        installing=true;
        const btn=$('getModel'),wrap=$('modelProgWrap'),prog=$('modelProg'),text=$('modelProgText');
        btn.disabled=true;
        btn.textContent='正在下载…';
        if(wrap)wrap.hidden=false;
        const poll=setInterval(async()=>{
          if(!$('modelProg'))return;
          try{
            const r=await fetch('/engine/install/status',{headers:{'X-Phonalyze':'1'}});
            if(!r.ok)return;
            const st=await r.json();
            if(st.stage===1){
              const total=Math.max(1,st.total||66731884);
              const pct=Math.min(1,st.downloaded/total);
              prog.value=pct;
              text.textContent='正在下载模型… '+(st.downloaded/1048576).toFixed(1)+' MB / '+(total/1048576).toFixed(1)+' MB（'+Math.round(pct*100)+'%）';
            }else if(st.stage===2){
              prog.value=1;
              text.textContent='正在校验文件完整性（SHA-256）…';
            }
          }catch{/* ignore poll error */}
        },250);
        try{
          const response=await fetch('/engine/install',{method:'POST',headers:{'X-Phonalyze':'1'}});
          if(!response.ok)throw new Error(await response.text());
          modelReady=true;choose('mdx');
          if($('getModel')||$('modes'))$('dialog').close();
          toast('模型已校验，下次导入将启用 AI 人声分离');
        }catch(e){
          if($('getModel'))$('dialog').close();
          toast(e.message,6000);
        }finally{clearInterval(poll);installing=false;if($('modes'))$('engine').click()}
      };
    }
    labelMode();
    $('engine').onclick=()=>{
      showDialog('导入分析模式','<p>新任务按以下方式处理，已有曲目不受影响。</p><div id="modes"></div>');
      for(const [id,mark,explain] of [
        ['mdx','mic',modelReady?'本地 MDX-Net 模型提取人声，再检测音高。适合有伴奏的歌曲。':installing?'正在下载人声分离模型…':'点击安装本地 MDX-Net 模型，约 67 MB。适合有伴奏的歌曲。'],
        ['dsp','stack','使用立体声位置和重复频谱分离，速度快。居中的乐器可能被保留。'],
        ['dry','pulse','直接分析原始音频，不生成分轨。适合清唱、乐器与已分离的人声。']
      ]){
        const btn=document.createElement('button');
        btn.className='engine-option';btn.setAttribute('aria-pressed',id===mode);
        btn.disabled=id==='mdx'&&installing;
        btn.innerHTML=icon(mark)+'<span>'+modes[id]+'<small>'+explain+'</small></span>'+icon('tick');
        btn.onclick=()=>{if(id==='mdx'&&!modelReady)return offerDownload(); choose(id);$('dialog').close()};
        $('modes').append(btn);
      }
    };
    async function run(data,method,signal,progress) {
      if(native) return nativeRun(data,method,signal,progress);
      return analyze(data.samples,data.sampleRate,signal,progress);
    }
    function storePosition(){
      if(!s.track?.key||!s.track.saved||s.live)return;
      try{localStorage.setItem('position:'+s.track.key,String(s.t>=s.track.duration-.1?0:s.t))}catch{}
    }
    audio.addEventListener('pause',storePosition);
    window.addEventListener('pagehide',storePosition);

    function row(name,sub,open,remove,selected=false,mark='music'){
      const box=document.createElement('div');
      box.className='lib-item'+(selected?' selected':'');
      const action=document.createElement('button');
      action.className='lib-open';
      action.innerHTML=icon(mark)+'<span><b></b><small></small></span>';
      action.querySelector('b').textContent=name;
      action.querySelector('small').textContent=sub;
      action.disabled=!open;
      action.onclick=open;
      box.append(action);
      if(remove){
        const btn=document.createElement('button');
        btn.className='icon-btn remove';
        btn.title=open?'移出曲库':'取消任务';
        btn.innerHTML=icon(open?'trash':'close');
        btn.onclick=remove;box.append(btn);
      }
      return box;
    }
    function refreshQueue(){
      $('jobs').hidden=!queue.length;
      $('jobCancel').disabled=!!queue[0]?.committing;
      if(queue.length) $('jobName').textContent=(queue.length>1?'队列 '+queue.length+'  ·  ':'')+queue[0].file.name;
      $('queueList').replaceChildren(...queue.map((q,i)=>row(q.file.name,(i?'排队中':q.committing?'即将完成':'分析中')+' · '+modes[q.mode],null,q.committing?null:()=>{
        if(i===0) q.controller.abort(); else queue.splice(i,1);
        refreshQueue();
      },false,'wave')));
    }
    function open(item) {
      if (s.live) return;
      shelf.close();
      if(item.demo) {demo();return}
      const captured=++rev;
      read('recordings',item.key).then(async data=>{
        if(!data)throw new Error();
        if((native || data.mode==='web') && data.pitchRevision!==pitchRevision && s.prefs.remember && !busy && captured===rev && !s.live){
          queue.push({file:data.original,mode:data.mode,voice:data.voice,mdxBackend:data.mdxBackend,remember:true,controller:new AbortController(),select:true,resume:item.key});
          refreshQueue();processQueue();
          return;
        }
        const decoded=await decode(data.original);
        if(captured!==rev || s.live)return;
        const track={...decoded,...data,key:item.key,saved:true};
        let pos=0;
        try {pos=Number(localStorage.getItem('position:'+item.key))||0}catch{}
        useTrack(track,Music.clamp(pos,0,track.duration));
      }).catch(()=>toast('读取失败，请重新导入原文件'));
    }
    async function refresh(){
      const list=$('tracks'),query=$('search').value.trim().toLowerCase();
      let items=[];
      try{
        items=(await read('catalog')).sort((a,b)=>b.stamp-a.stamp);
        const mb=items.reduce((acc,v)=>acc+v.size,0)/1048576;
        $('capacity').textContent=items.length+' 首本地歌曲 · 约 '+mb.toFixed(1)+' MB';
      }catch{$('capacity').textContent='本地曲库不可用，仍可临时分析'}
      items.push(example);
      list.replaceChildren();
      for(const item of items){
        if(!item.name.toLowerCase().includes(query))continue;
        const selected=item.demo?s.track?.demo||s.track?.builtin:item.key===s.track?.key;
        const sub=(item.demo?'示例音频':modes[item.mode])+' · '+Music.time(item.duration,false);
        const remove=async e=>{
          const b=e.currentTarget;
          if(!b.dataset.confirm){
            b.dataset.confirm='1';b.textContent='确认移除';b.style.width='72px';
            setTimeout(()=>{b.innerHTML=icon('trash');b.style.width='';delete b.dataset.confirm},3000);
            return;
          }
          try{
            await write(item.key,null);
            if(s.track?.key===item.key)s.track.saved=false;
            localStorage.removeItem('position:'+item.key);
            localStorage.removeItem('phonalyze-lyrics:'+item.key);
            refresh();
          }catch{toast('移除失败')}
        };
        const entry=row(item.name,sub,()=>open(item),item.demo?null:remove,selected);
        const thumb=item.thumb || (selected && s.track?.thumb);
        if(thumb){
          const img=new Image(40,40);
          img.alt='';img.src=thumb;img.style.cssText='border-radius:9px;flex:none';
          entry.querySelector('.lib-open svg').replaceWith(img);
        }
        list.append(entry);
      }
      if(!list.children.length)list.textContent='没有匹配的歌曲';
    }
    $('library').onclick=()=>{if(!s.live){$('search').value='';refreshQueue();refresh();shelf.showModal()}};
    $('search').oninput=refresh;
    $('shelfClose').onclick=()=>shelf.close();
    $('more').onclick=()=>{shelf.close();$('file').click()};
    $('jobName').onclick=()=>$('library').click();
    $('jobCancel').onclick=()=>queue[0]?.controller.abort();
    function report(label,p){
      $('jobStage').textContent=label+'  '+Math.round(p*100)+'%';
      $('jobProgress').value=p;
    }
    async function processQueue(){
      if(busy)return;
      busy=true;
      while(queue.length){
        const q=queue[0],signal=q.controller.signal;
        const {file}=q;
        const commit=()=>{
          if(q.committing)return;
          q.committing=true;
          refreshQueue();
        };
        try{
          report('解码',0);
          const key=q.remember && s.prefs.remember ? await identity(file) : null;
          signal.throwIfAborted();
          const decoded=await decode(file);
          signal.throwIfAborted();
          const split=['dsp','mdx'].includes(q.mode);
          const cached=q.voice && q.voice.length===decoded.samples.length && q.voice.byteLength*(decoded.channels===2?3:2)<=512*1024*1024;
          const info=await run(cached?{...decoded,voice:q.voice}:decoded,cached?'stem':q.mode,signal,p=>report(!cached&&split&&p<.8?modes[q.mode]:'音高分析',p));
          signal.throwIfAborted();
          const song={...decoded,...info,key,mode:q.mode,saved:false};
          if(cached) song.mdxBackend=q.mdxBackend;
          // Write immutable analysis data before rendering adds transient fields.
          if(key && s.prefs.remember){
            report('保存曲库',1);
            try {await write(key,song,signal,commit);song.saved=true}
            catch {
              signal.throwIfAborted();
              toast('本地空间不足或不可用，本次结果仅临时保留');
            }
          }
          signal.throwIfAborted();
          commit();
          if(q.select||!song.saved){
            ++rev;
            let pos=0;
            try{if(q.resume)pos=Number(localStorage.getItem('position:'+q.resume))||0}catch{}
            useTrack(song,Music.clamp(pos,0,song.duration));
            if(q.lyric)await lyrics.importFile(q.lyric);
          }else if(q.lyric) {
            await lyrics.attachFile?.(key,q.lyric);
          }
          if(!song.saved && !q.select) toast('未保存到曲库，请在切换曲目前导出');
        }catch(e){
          if(!signal.aborted) {
            console.error(e);
            toast(file.name+' · '+(e.name==='EncodingError'?'无法解码音轨，请尝试 WAV 或 MP3':e.message||'分析失败'),5500);
          } else toast('已取消分析');
          if(q.select&&queue[1])queue[1].select=true;
        }finally{
          queue.shift(); refreshQueue(); if(shelf.open)refresh();
        }
      }
      busy=false;
    }
    function enqueue(files){
      if(s.live||!files.length)return;
      const all=Array.from(files),sidecars=all.filter(isLyric),media=all.filter(f=>!isLyric(f));
      if(!media.length){lyrics.importFile(sidecars[0]);return}
      if(!s.prefs.remember && (media.length>1||busy)){toast('批量导入需要在设置中开启本地曲库');return}
      for(const file of media){
        const lyric=sidecars.find(f=>baseName(f).toLowerCase()===baseName(file).toLowerCase())||
          (media.length===1&&sidecars.length===1?sidecars[0]:null);
        queue.push({file,lyric,mode,remember:s.prefs.remember,controller:new AbortController(),select:queue.length===0});
      }
      refreshQueue();processQueue();
    }
    return {monitor,run,decode,enqueue,storePosition,loadExample,isBusy:()=>busy,modelReady:()=>modelReady};
  };
})();
