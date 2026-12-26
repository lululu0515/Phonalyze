// Injected exclusively by cargo run --release --features smoke.
// Exercise the same WebView, UI handlers, database and native API as the app.
(() => {
  const report = text => window.ipc.postMessage(text);
  const $ = id=>document.getElementById(id);
  const expect = (v,msg)=>{if(!v)throw new Error(msg)};
  const wait = async fn=>{
    for(let n=0;n<(window.videoTestSong?72000:600);n++){
      if(fn())return;
      await new Promise(ok=>setTimeout(ok,100));
    }
    throw new Error('Timed out: '+fn+' '+$('toast')?.textContent+' '+$('jobStage')?.textContent);
  };
  const selectFiles = files=>{
    const list=new DataTransfer();
    for(const file of files)list.items.add(file);
    $('file').files=list.files;
    $('file').dispatchEvent(new Event('change'));
  };
  async function videoFinished(){
    await wait(()=>$('renderJob').dataset.state!=='rendering');
    expect($('renderJob').dataset.state==='done','MP4 export '+$('filmDetail').textContent);
    expect(!$('filmShow').hidden && !$('filmCopy').hidden && $('filmDetail').textContent.endsWith('.mp4'),'video location');
    const shown=await fetch('/engine/movie/reveal',{method:'POST',headers:{'X-Phonalyze':'1'}});
    expect(shown.ok,'locate export folder');
    report('MP4 '+$('filmDetail').textContent);
    $('filmCancel').click();
  }
  async function clipVideo(from,to,source){
    if(source==='original'){
      // A custom clip can be made entirely in the video workspace.
      for(const [id,sec] of [['filmIn',from],['filmOut',to]]){
        $(id).value=Music.time(sec);
        $(id).dispatchEvent(new Event('change'));
      }
      expect($('filmRange').value==='clip' && $('ab').ariaPressed!=='true','independent video selection');
      $('filmToStart').click();
    }else{
      $('lySeek').oninput({target:{value:String(from)}});$('ab').click();
      $('lySeek').oninput({target:{value:String(to)}});$('ab').click();
      $('videoView').click();
      expect(!$('filmRange').options[2].disabled,'practice A–B available');
      $('filmRange').value='ab';
      $('filmRange').dispatchEvent(new Event('change'));
    }
    expect(!$('videoSetup').hidden,'movie workspace');
    expect($('videoView').ariaPressed==='true' && !document.querySelector('.summary').offsetHeight,'distinct video page');
    expect($('filmStart').getBoundingClientRect().bottom<=innerHeight,'full export button in viewport');
    $('filmTheme').value='glacier';
    $('filmTheme').dispatchEvent(new Event('input',{bubbles:true}));
    expect(document.documentElement.dataset.theme==='midnight','video theme independent');
    document.querySelector('[data-layout=tall]').click();
    $('filmAudio').value=source;
    if(source==='backing'){
      $('filmSize').value='720';
      $('filmFps').value='60';
    }else if(source==='voice'){
      $('filmConfidence').checked=true;
      $('filmCover').checked=$('filmSpec').checked=$('filmLyrics').checked=false;
    }
    $('filmAudio').dispatchEvent(new Event('input',{bubbles:true}));
    expect($('filmPreview').height>$('filmPreview').width && $('filmPreview').offsetWidth>0,'portrait preview');
    for(const id of ['filmName','filmStart']){
      const el=$(id),r=el.getBoundingClientRect();
      expect(el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'unobstructed '+id);
    }
    expect(Math.abs(+$('filmSeek').value-from)<.01,'clip starts at A');
    if($('filmMute').ariaPressed!=='true')$('filmMute').click();
    $('filmPlay').click();
    await wait(()=>+$('filmSeek').value>from+.08);
    $('filmPlay').click();
    expect($('media').paused && Math.abs(+$('filmSeek').value-from)>.075,'independent preview clock');
    $('filmStart').click();
    expect($('filmJobSlot').contains($('renderJob')),'progress on video page');
    await videoFinished();$('videoClose').click();
    expect($('videoSetup').hidden && $('pitchView').ariaPressed==='true','return to pitch view');
    if(source!=='original')$('ab').click();
  }
  async function importTake(wav,mode){
    const takeList=new DataTransfer();
    takeList.items.add(new File([wav],'my-take.wav',{type:'audio/wav'}));
    $('addTake').click();
    $('takeMode').value=mode;
    $('takeFile').files=takeList.files;
    await $('takeFile').onchange({target:$('takeFile')});
    expect(!$('takePanel').hidden && $('soloTake').ariaPressed==='true','default take solo '+mode+' '+$('dialog').textContent);
    const row=$('takeTools').getBoundingClientRect();
    expect(row.width>0 && row.right<=innerWidth && row.bottom<=$('plot').getBoundingClientRect().top,'listening toolbar layout');
  }
  async function monitorPlayback(){
    // Monitor real playback into a silent sink, including reference stems.
    const sink=new AudioContext(),silentOut=sink.createGain();
    silentOut.gain.value=0;silentOut.connect(sink.destination);
    const outputs=[$('media'),$('stemAudio'),$('takeAudio')];
    const meters=outputs.map(el=>{
      const meter=sink.createAnalyser();
      sink.createMediaElementSource(el).connect(meter).connect(silentOut);
      return meter;
    });
    await sink.resume();
    const peak=meter=>{
      const pcm=new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(pcm);
      return pcm.reduce((a,v)=>Math.max(a,Math.abs(v)),0);
    };
    function levels(...expected){
      expect(outputs.every((el,i)=>el.muted===(expected[i]===0)),'mute routing '+expected);
      expect(outputs.every((el,i)=>Math.abs(el.volume-expected[i])<.001),'levels '+outputs.map(el=>el.volume)+' expected '+expected);
    }
    return {meters,peak,levels};
  }
  window.addEventListener('error',e=>report('FAIL '+e.message+' '+e.lineno));
  window.addEventListener('unhandledrejection',e=>report('FAIL '+e.reason));
  window.addEventListener('load',async()=>{
    report('WebView ready '+location.origin+' '+JSON.stringify(window.phonalyzeDesktop));
    expect($('version').textContent==='v'+window.phonalyzeDesktop.version && $('version').offsetWidth,'version badge');
    $('appearance').click();
    for(const mode of ['studio','sakura','glacier','album','midnight']){
      document.querySelector('[data-palette='+mode+']').click();
      expect(document.documentElement.dataset.theme===mode,'appearance '+mode);
    }
    $('appearanceClose').click();
    if(window.videoTestSong){
      // Optional long end-to-end test. The MP3 is supplied locally at runtime.
      const song=await fetch('/engine/video-test',{headers:{'X-Phonalyze':'1'}});
      expect(song.ok,'sample unavailable');
      $('settings').click();$('remember').checked=false;$('cutoff').value='100';$('apply').click();
      $('videoView').click();
      const timer=setInterval(()=>report($('jobs').hidden?$('filmDetail').textContent:$('jobStage').textContent),10000);
      selectFiles([new File([await song.blob()],window.videoTestSong,{type:'audio/mpeg'})]);
      await wait(()=>$('jobs').hidden);
      expect($('song').textContent===window.videoTestSong.replace(/\.[^.]+$/,''),'song import '+$('toast').textContent);
      await wait(()=>$('keyName').textContent!=='分析中…' && $('tempoLabel').textContent!=='BPM');
      report('Song ready '+$('meta').textContent+' '+$('keyName').textContent+' '+$('compass').textContent+' lyrics='+!$('lyricStrip').hidden);
      expect(!$('videoSetup').hidden && $('filmSong').textContent===$('song').textContent,'import on video page');
      expect($('filmRange').value==='all' && $('filmAudio').value==='original','full song defaults');
      $('filmStart').click();
      await videoFinished();
      if(window.videoTestClip)await clipVideo(...window.videoTestClip,'original');
      clearInterval(timer);report('OK');return;
    }
    if(window.phonalyzeDesktop.localDemo){
      await wait(()=>$('meta').title.includes('Rust'));
      await wait(()=>document.querySelector('#art img')?.naturalWidth>0);
      expect(!$('stems').hidden && !$('lyricStrip').hidden,'demo voice and lyrics');
      if($('song').textContent!=='爱我还是他 - 陶喆'){
        await wait(()=>$('keyName').textContent!=='分析中…' && $('tempoLabel').textContent!=='BPM');
        $('export').click();$('videoOptions').click();
        expect($('filmName').value+' - '+$('filmArtist').value===$('song').textContent,'ID3 to title card');
        expect($('filmCover').checked && $('filmLyrics').checked && !$('filmAudio').options[1].disabled,'video layers');
        expect($('filmRange').options[2].disabled && $('filmPreview').width>$('filmPreview').height,'whole song default');
        $('videoClose').click();
        report('Demo '+$('song').textContent+' '+$('end').textContent+' '+$('keyName').textContent+' '+$('tempoLabel').textContent+' '+$('compass').textContent);
        await clipVideo(68,72,'voice');
        report('OK');return;
      }
      expect($('end').textContent.startsWith('04:52'),'full duration');
      expect(+$('hz').textContent>0,'demo vocal pitch');
      $('mute').click();$('play').click();
      await wait(()=>$('media').currentTime>68.2);
      $('play').click();
      $('lySeek').oninput({target:{value:'156.66'}});
      expect($('note').textContent==='D♯4' && Math.abs(Number($('hz').textContent)-312)<1,'octave regression');
      report('02:36.66 '+$('note').textContent+' '+$('hz').textContent+' Hz');
      expect($('confidence').textContent==='99%','confidence readout');
      expect($('minConfidence').offsetWidth>0,'visible confidence control');
      const ctx=$('plot').getContext('2d'),fill=ctx.fillText,labels=[];
      ctx.fillText=function(str,...args){
        labels.push({str,x:args[0],y:args[1]});
        fill.call(this,str,...args);
      };
      $('showConfidence').click();
      ctx.fillText=fill;
      const percentages=labels.filter(l=>/^\d+%$/.test(l.str));
      expect(percentages.length && percentages.every(p=>labels.some(l=>
        l.x===p.x && l.y>p.y && l.y-p.y<=16 && /^[A-G]/.test(l.str))),'confidence above note');
      const score=$('confidence').getBoundingClientRect(),pitch=$('note').getBoundingClientRect();
      expect(score.bottom<=pitch.top && Math.abs(score.left+score.width/2-pitch.left-pitch.width/2)<1,'centered readout');
      $('statsView').click();
      const bars=document.querySelectorAll('.is-column .is-label');
      const bounds=bars[0].textContent+'–'+bars[bars.length-1].textContent;
      expect(bounds==='B2–B4' && bounds===$('compass').textContent,'distribution limits');
      report('Range '+bounds+', stacked labels '+percentages.length);
      $('pitchView').click();
      expect($('showConfidence').ariaPressed==='true','confidence labels');
      $('minConfidence').value=100;
      $('minConfidence').oninput();
      expect($('threshold').textContent==='100%' && $('hz').textContent==='—','live filter');
      $('minConfidence').onchange();
      $('settings').click();
      expect(!$('range') && !$('dialog').contains($('minConfidence')),'toolbar only');
      $('apply').click();
      expect($('minConfidence').value==='100','preserve threshold');
      $('minConfidence').value=0;
      $('minConfidence').oninput();
      $('minConfidence').onchange();
      expect($('note').textContent==='D♯4','restore filtered pitch');
      for(const t of [199.08,199.22,199.39,248.08,250.98]){
        $('lySeek').oninput({target:{value:String(t)}});
        expect($('note').textContent==='F♯4' && Math.abs(Number($('hz').textContent)-370)<8,'fifth regression at '+t);
        report(t+'s '+$('note').textContent+' '+$('hz').textContent+' Hz');
      }
      $('library').click();await wait(()=>document.querySelector('#tracks .lib-open b')?.textContent===$('song').textContent);
      document.querySelector('#tracks .lib-open').click();
      await wait(()=>$('now').textContent==='01:08.00');
      report('Local demo verified '+$('hz').textContent+' Hz, '+$('end').textContent);
      await wait(()=>$('keyName').textContent!=='分析中…');
      report('Local key '+$('keyName').textContent);
      if(window.phonalyzeDesktop.mdx){
        // A short excerpt of the local demo exercises AI separation of a real mix.
        const decoder=new OfflineAudioContext(1,1,44100);
        const data=await decoder.decodeAudioData(await (await fetch('/engine/demo/song',{headers:{'X-Phonalyze':'1'}})).arrayBuffer());
        const excerpt=ch=>data.getChannelData(ch).slice(68*44100,76*44100);
        await importTake(Music.wave(excerpt(0),44100,excerpt(1)),'mdx');
        const take=$('takeAudio');
        expect(!$('takeSource').hidden && $('takeSource').value==='voice','AI isolated take');
        const {meters,peak,levels}=await monitorPlayback();
        $('mute').click();
        levels(0,0,.75);
        $('duetOffset').value=68;$('duetOffset').onchange({target:$('duetOffset')});
        $('lySeek').oninput({target:{value:'69'}});
        $('soloTake').click();
        await wait(()=>!take.paused && !take.seeking && take.currentTime>1.1 && peak(meters[2])>.01 && $('takePitch').textContent!=='—');
        expect(!peak(meters[0]) && !peak(meters[1]) && Math.abs(take.currentTime+68-$('media').currentTime)<.2,'AI playback sync and pitch');
        report('Local AI vocal playback '+$('takePitch').textContent+' peak '+peak(meters[2]).toFixed(3)+' '+$('duetStats').textContent);
        $('play').click();$('closeTake').click();
      }
      report('OK');return;
    }
    await wait(()=>$('tempoLabel').textContent==='75 BPM');
    for(const accent of [false,true]){
      const offline=new OfflineAudioContext(1,4800,48000);
      scheduleMetroClick(offline,0,accent,1);
      const pcm=(await offline.startRendering()).getChannelData(0);
      const peak=pcm.reduce((m,x)=>Math.max(m,Math.abs(x)),0);
      const rms=Math.sqrt(pcm.reduce((sum,x)=>sum+x*x,0)/pcm.length);
      expect(peak<1 && rms>.2,'click headroom and level');
      report('Click peak '+peak.toFixed(3)+' RMS '+rms.toFixed(3));
    }
    $('metro').click();
    expect(!$('metroPanel').hidden,'tempo panel');
    const startTone=OscillatorNode.prototype.start,clicks=[];
    OscillatorNode.prototype.start=function(t){clicks.push(t);return startTone.call(this,t)};
    try{
      $('bpm').value=120;$('bpm').dispatchEvent(new Event('change'));
      $('clickVolume').value=1;
      $('metroFree').click();
      await wait(()=>clicks.length>=3);
      expect(Math.abs(clicks[2]-clicks[0]-1)<.04,'120 bpm timing');
      $('metroFree').click();
      $('tempoAuto').click();
      expect($('bpm').value==='75','restore auto');
      $('metroOn').click();
      $('play').click();
      await wait(()=>clicks.length>=4);
      $('play').click();
      const count=clicks.length;
      await new Promise(ok=>setTimeout(ok,900));
      expect(clicks.length===count,'pause click');
      $('metroOn').click();
      $('lySeek').oninput({target:{value:'12.2'}});
      report('Tempo 75, free 120, playback and pause OK');
    }finally{OscillatorNode.prototype.start=startTone}
    expect($('hz').textContent==='443.0','initial dataset');
    $('mute').click();
    await wait(()=>$('keyName').textContent==='A 小调');
    $('keys').click();
    expect(document.querySelector('.key-row strong').textContent==='A 小调','key list');
    $('close').click();
    // Enter through the main nav and mark a separate range after toggling
    // confidence. Returning to the analysis page must not reset either clock.
    const original=$('now').textContent;
    $('videoView').click();
    $('filmConfidence').focus();$('filmConfidence').click();
    for(const [key,t] of [['i',9.3],['o',31.25]]){
      $('filmSeek').value=t;$('filmSeek').dispatchEvent(new Event('input'));
      $('filmConfidence').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
    }
    expect($('filmRange').value==='clip' && $('filmSummary').textContent.includes('00:21.95'),'keyboard clip after layer change');
    $('filmExpand').click();
    expect(document.body.classList.contains('film-expanded'),'expand video preview');
    $('filmExpand').click();
    $('pitchView').click();
    expect($('now').textContent===original && $('ab').ariaPressed!=='true','independent selection and clock');
    $('videoView').click();
    expect($('filmConfidence').checked && $('filmIn').value==='00:09.30' && $('filmOut').value==='00:31.25','restore movie draft');
    $('filmReset').click();$('filmStart').click();
    await wait(()=>$('filmProgress').value>0||$('renderJob').dataset.state==='error');
    expect($('renderJob').dataset.state==='rendering','cancel test '+$('filmDetail').textContent);
    $('pitchView').click();
    expect($('renderJob').parentNode===document.body && !$('renderJob').hidden,'background export survives navigation');
    $('filmCancel').click();
    await wait(()=>$('renderJob').dataset.state!=='rendering');
    expect($('renderJob').dataset.state==='cancelled','cancel video');
    $('filmCancel').click();
    await clipVideo(11.1,14.2,'backing');
    $('lySeek').oninput({target:{value:'12.2'}});
    const sample=createDemo();
    await importTake(Music.wave(sample.samples,sample.sampleRate),'dry');
    expect(!$('takePanel').hidden && Math.abs(+$('duetOffset').value)<.1,'import alignment '+$('duetOffset').value+' '+$('toast').textContent+' '+$('dialog').textContent);
    report('Dual track '+$('duetStats').textContent);
    $('later').click();$('realign').click();$('audition').click();
    await wait(()=>!$('media').paused && $('media').currentTime>12.55);
    $('play').click();$('closeTake').click();

    const {meters,peak,levels}=await monitorPlayback();
    function setSlider(id,n){
      $(id).value=n;
      $(id).dispatchEvent(new Event('input'));
    }
    // Quieter centred melody in a loud stereo accompaniment.
    const channel=sign=>sample.voice.map((v,i)=>.22*v+sign*.45*Math.sin(2*Math.PI*164*i/sample.sampleRate));
    await importTake(Music.wave(channel(1),sample.sampleRate,channel(-1)),'dsp');
    expect(!$('takeSource').hidden && $('takeSource').value==='voice','separated take default');
    levels(0,0,0);
    setSlider('volume',60);
    levels(0,0,.6);
    $('play').click();
    const lead=$('takeAudio');
    await wait(()=>!lead.paused && peak(meters[2])>.002);
    const pos=$('media').currentTime;
    const soloPeaks=meters.map(peak);
    report('Separated take solo peaks '+soloPeaks);
    expect(soloPeaks[0]===0 && soloPeaks[1]===0,'no reference leakage');
    document.querySelector('[data-stem=backing]').click();
    levels(0,0,.6);
    $('audition').click();
    levels(0,.15,.6);
    setSlider('refVolume',50);
    levels(0,.3,.6);
    $('mute').click();levels(0,0,0);
    $('mute').click();levels(0,.3,.6);
    setSlider('refVolume',25);
    $('soloRef').click();
    levels(.6,0,0);
    expect(document.querySelector('[data-stem=mix]').ariaPressed==='true','restore original');
    await wait(()=>peak(meters[0])>.005 && peak(meters[2])===0);
    document.querySelector('[data-stem=backing]').click();
    expect($('soloRef').textContent==='只听伴奏','reference stem label');
    levels(0,.6,0);
    $('soloTake').click();
    levels(0,0,.6);
    expect($('stemAudio').paused,'stop reference stem decoder');
    $('mute').click();$('mute').click();levels(0,0,.6);
    await wait(()=>peak(meters[0])===0 && peak(meters[1])===0 && peak(meters[2])>.002);
    expect($('soloRef').textContent==='只听原曲','reference label reset');
    expect(!$('media').paused && $('media').currentTime>=pos-.05,'A/B without restart');
    const vocalUrl=lead.src;
    $('takeSource').value='original';$('takeSource').onchange();
    await wait(()=>lead.src!==vocalUrl && !lead.paused && lead.readyState>=2 && !lead.seeking);
    expect(Math.abs(lead.currentTime+Number($('duetOffset').value)-$('media').currentTime)<.2,'take source sync');
    levels(0,0,.6);
    $('takeSource').value='voice';$('takeSource').onchange();
    await wait(()=>!lead.paused && lead.readyState>=2 && peak(meters[2])>.002);
    $('soloRef').click();
    $('play').click();$('closeTake').click();
    levels(.6,0,0);
    report('A/B, mix, mute, stem and take source switches OK');

    // Feed an isolated oscillator through the real capture graph, never a physical mic.
    const ctx=new AudioContext(), destination=ctx.createMediaStreamDestination();
    const osc=ctx.createOscillator();
    osc.frequency.value=440;osc.connect(destination);osc.start();
    await ctx.resume();
    const devices=navigator.mediaDevices;
    Object.defineProperty(devices,'getUserMedia',{configurable:true,value:async opts=>{expect(opts.audio.echoCancellation,'echo cancellation');return destination.stream}});
    try {
      $('sing').click();$('startSing').click();
      await wait(()=>document.body.classList.contains('singing') && $('takePitch').textContent==='A4');
      await new Promise(ok=>setTimeout(ok,600));
      $('endSing').click();
      expect(!document.body.classList.contains('singing') && !$('saveTake').hidden,'finish singing');
      expect(destination.stream.getAudioTracks()[0].readyState==='ended','release input');
      report('Follow along '+$('duetStats').textContent);
      levels(0,0,.6);
      expect($('takeSource').hidden,'recording has no separated source');
      $('play').click();
      await wait(()=>!lead.paused && peak(meters[2])>.02);
      $('soloRef').click();levels(.6,0,0);
      $('audition').click();levels(.15,0,.6);
      $('soloTake').click();levels(0,0,.6);
      await wait(()=>$('media').paused);
      $('soloTake').click();
      await wait(()=>!lead.paused && lead.currentTime<.5);
      $('play').click();
      $('saveTake').click();
      await wait(()=>$('toast').textContent.endsWith('.wav'));
      $('closeTake').click();
      levels(.6,0,0);
      $('mute').click();
      report('Recording solo, A/B and replay OK');
    } finally {
      delete devices.getUserMedia;
      await ctx.close();
    }
    $('help').click(); $('loadDemo').click();
    const timer=$('now'),start=$('stems').getBoundingClientRect().left;
    for(const value of ['11:11.11','00:08.88','10:59.99']){
      timer.textContent=value;
      expect($('stems').getBoundingClientRect().left===start,'stem position');
    }
    $('export').click();
    document.querySelector('[data-save=csv]').click();
    await wait(()=>$('toast').textContent.endsWith('.csv'));
    $('overview').click();
    expect($('zoom').disabled && $('overview').ariaPressed==='true','overview');
    $('overview').click();
    expect(!$('zoom').disabled,'local view');
    $('statsView').click();
    expect(!$('insights').hidden && $('insights').querySelector('.is-range').textContent.includes('D4'),'insights');
    $('insights').querySelector('.is-held').click();
    expect($('insights').hidden && $('now').textContent.startsWith('00:49'),'stats to pitch');
    $('help').click(); $('loadDemo').click();
    $('lyrics').click(); expect($('lyricStrip').hidden,'lyrics off');
    $('lyrics').click(); expect(!$('lyricStrip').hidden,'lyrics on');
    $('lyOpen').click(); expect($('lyricsPanel').open,'panel');
    $('lyClose').click();
    const wav=Music.wave(Float32Array.from({length:44100*6},(_,i)=>.3*Math.sin(i*2*Math.PI*440/44100)),44100);
    const lrc=new File(['[00:00.00]测试歌词一\n[00:04.00]测试歌词二'], 'tone.lrc');
    $('engine').click();document.querySelectorAll('.engine-option')[2].click();
    if(window.phonalyzeDesktop.platform==='macos'){
      const devicePref=async()=>{
        const response=await fetch('/engine/mdx/devices',{headers:{'X-Phonalyze':'1'}});
        return (await response.json()).pref;
      };
      $('settings').click();
      expect(!$('mdxDeviceRow').hidden && $('mdxDevice').options.length===4,'Core ML device options');
      $('mdxDevice').value='1';$('apply').click();
      expect(await devicePref()===1,'Core ML neural engine preference');
      $('settings').click();
      expect($('mdxDevice').value==='1','Core ML preference retained');
      $('reset').click();$('apply').click();
      expect(await devicePref()===-2,'Core ML auto reset');
    }
    $('settings').click();$('remember').checked=false;$('apply').click();
    // Lose the run request after uploading. The next import must still be able to start.
    const originalFetch=window.fetch;
    window.fetch=(url,opts)=>String(url).startsWith('/engine/analyze-run/')
      ? Promise.reject(new Error('simulated transport failure')) : originalFetch(url,opts);
    try{
      selectFiles([new File([wav],'interrupted.wav',{type:'audio/wav'})]);
      await wait(()=>$('jobs').hidden);
      expect($('toast').textContent.includes('simulated transport failure'),'interrupted upload');
    }finally{window.fetch=originalFetch}
    const progression=new Float32Array(16000*64);
    for(let i=0;i<64;i++){
      const triad=[[0,4,7],[5,9,12],[7,11,14],[0,4,7]][i%4];
      for(const n of triad){
        const w=2*Math.PI*261.625565*2**((n+(i<32?0:2))/12)/16000;
        for(let j=0;j<16000;j++)progression[i*16000+j]+=.25*Math.sin(w*j);
      }
    }
    selectFiles([new File([Music.wave(progression,16000)],'modulation.wav',{type:'audio/wav'})]);
    await wait(()=>$('jobs').hidden && $('song').textContent==='modulation');
    expect($('keyName').textContent==='C 大调','opening key '+$('keyName').textContent);
    $('keys').click();
    const changes=document.querySelectorAll('.key-row');
    expect(changes.length===2,'number of key segments '+changes.length);
    changes[1].click();
    expect($('keyName').textContent==='D 大调' && Math.abs($('media').currentTime-32)<=1,'modulation jump');
    report('Native key change '+$('now').textContent+' '+$('keyName').textContent);
    selectFiles([new File([wav],'tone.wav',{type:'audio/wav'}),lrc]);
    await wait(()=>$('jobs').hidden);
    expect($('lyCurrent').textContent.includes('一'),'temporary lyric');
    $('export').click();$('videoOptions').click();
    expect($('filmAudio').options[1].disabled && $('filmAudio').options[2].disabled && $('filmCover').disabled,'no unavailable sources');
    $('videoClose').click();
    $('export').click();$('videoQuick').click();
    await videoFinished();
    expect(!Object.keys(localStorage).some(k=>k.startsWith('phonalyze-lyrics:') && k!=='phonalyze-lyrics:demo'),'temporary privacy');
    $('settings').click();$('remember').checked=true;$('apply').click();
    $('help').click();$('loadDemo').click();
    let n=0;
    for(const id of ['dry','dsp','mdx']){
      if(id==='mdx'&&!window.phonalyzeDesktop.mdx)continue;
      $('engine').click();
      const choices=document.querySelectorAll('.engine-option');
      choices[['mdx','dsp','dry'].indexOf(id)].click();
      const file=new File([wav],'tone.wav',{type:'audio/wav'});
      selectFiles([file,lrc]);
      await wait(()=>$('jobs').hidden);
      expect($('song').textContent==='tone','import '+id+' '+$('toast').textContent);
      expect($('meta').title.includes('Rust'),'native engine');
      if(id==='mdx' && window.phonalyzeDesktop.platform==='macos'){
        expect($('meta').textContent.includes('Core ML'),'Core ML separation '+$('meta').title);
        report($('meta').title);
      }
      if(id==='dry')expect($('note').textContent==='A4','pitch '+$('note').textContent);
      expect($('stems').hidden===(id==='dry'),'stems '+id+' '+$('toast').textContent);
      expect($('lyCurrent').textContent.includes('一'),'external lyrics');
      if(id!=='dry'){
        for(const kind of ['vocal','backing','stems']){
          $('export').click();
          document.querySelector('[data-save='+kind+']').click();
          await wait(()=>$('toast').textContent.startsWith('已保存') && $('toast').textContent.endsWith(kind==='stems'?'.zip':'.wav'));
          report($('toast').textContent);
        }
        document.querySelector('[data-stem=vocal]').click();
        expect(document.querySelector('[data-stem=vocal]').ariaPressed==='true','vocal monitor');
        document.querySelector('[data-stem=backing]').click();
        document.querySelector('[data-stem=mix]').click();
      }
      $('forward').click();
      expect($('lyCurrent').textContent.includes('二'),'lyric seek');
      $('play').click();
      await wait(()=>$('media').currentTime>5.1);
      if(id!=='dry') {
        document.querySelector('[data-stem=vocal]').click();
        await wait(()=>$('media').currentTime>5.3);
        expect(document.querySelector('[data-stem=vocal]').ariaPressed==='true','playing vocal');
        document.querySelector('[data-stem=backing]').click();
        await wait(()=>$('media').currentTime>5.5);
        expect(document.querySelector('[data-stem=backing]').ariaPressed==='true','playing backing');
      }
      $('play').click();
      report(id+' '+$('meta').title+' '+$('meta').textContent);
      $('help').click();$('loadDemo').click();
      $('library').click();await wait(()=>document.querySelectorAll('#tracks .lib-item').length===2);
      document.querySelector('#tracks .lib-open').click();
      await wait(()=>$('song').textContent==='tone');
      expect($('stems').hidden===(id==='dry'),'cache');
      $('help').click();$('loadDemo').click();
      n++;
    }
    // MPEG-1 Layer III, 128 kbps, silent frames with an ID3v2.4 tag.
    $('engine').click();document.querySelectorAll('.engine-option')[2].click();
    const silent=new Uint8Array(417*96);
    for(let i=0;i<96;i++)silent.set([255,251,144,0],417*i);
    const enc=new TextEncoder();
    const size=n=>[n>>21,n>>14&127,n>>7&127,n&127];
    const id3Frame=(id,body)=>[...enc.encode(id),...size(body.length),0,0,...body];
    const cover=document.createElement('canvas');
    cover.width=cover.height=32;
    cover.getContext('2d').fillRect(0,0,32,32);
    const png=Uint8Array.from(atob(cover.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
    const tags=[...id3Frame('USLT',[3,...enc.encode('zho\0[00:00.00]内嵌测试\n[00:01.00]下一句')]),
                ...id3Frame('APIC',[3,...enc.encode('image/png\0'),3,0,...png])];
    const header=new Uint8Array([73,68,51,4,0,0,...size(tags.length),...tags]);
    selectFiles([new File([header,silent],'embedded.mp3',{type:'audio/mpeg'})]);
    await wait(()=>$('jobs').hidden);
    expect($('song').textContent==='embedded','MP3 decode '+$('toast').textContent);
    expect($('lyCurrent').textContent==='内嵌测试','embedded lyrics');
    await wait(()=>document.querySelector('#art img')?.naturalWidth>0);
    $('library').click();
    await wait(()=>document.querySelector('.lib-open img')?.naturalWidth>0);
    $('shelfClose').click();
    report('MP3 lyrics and artwork OK');
    report('Checked '+n+' import modes');report('OK');
  });
})();
