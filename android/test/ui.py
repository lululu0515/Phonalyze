"""Browser-level regression checks with a fake native bridge. Requires Playwright."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
assets=Path(__file__).resolve().parents[1]/'build/assets'
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel=os.getenv('BROWSER_CHANNEL') or None,args=['--mute-audio'])
    page=browser.new_page(viewport={'width':390,'height':810},has_touch=True)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def serve(route):
        file=assets/route.request.url.split('/')[-1]
        if file.is_file():route.fulfill(path=file)
        else:route.fulfill(status=404,body='')
    page.route('https://phonalyze.invalid/**',serve)
    page.add_init_script("""window.commands=[];window.Phone={send:s=>commands.push(JSON.parse(s)), model:()=>false, list:()=>'[]', repository:()=>'https://github.com/lululu0515/Phonalyze'}""")
    page.goto('https://phonalyze.invalid/index.html')
    js=page.evaluate
    js('boot()')
    page.wait_for_function("()=>track&&lines.length>0",timeout=5500)
    assert js('track.notes.length>20')
    # Tap the real button. Its native .labels property used to shadow the
    # plotted flag while the active class still changed.
    js("""()=>{
        const fill=c.fillText.bind(c);
        window.textPaint=[];
        c.fillText=(s,x,y)=>{textPaint.push([s,x,y]);fill(s,x,y)};
        draw()
    }""")
    assert not js("textPaint.some(([s])=>s.endsWith('%'))")
    page.locator('#label').tap()
    assert page.locator('#label').get_attribute('aria-pressed')=='true'
    assert js("textPaint.some(([s])=>s.endsWith('%'))")
    js("""()=>{
        window.oldNotes=track.notes;track.notes=[{start:1,end:1.08,n:64,confidence:.87}];
        span=12;textPaint=[];jump(1.03)
    }""")
    assert js("""()=>{
        const tag=textPaint.find(([s])=>s==='87%');
        return tag && textPaint.some(([s,x,y])=>s==='E4'&&x===tag[1]&&y>tag[2]);
    }""")
    js("track.notes=oldNotes;span=6;textPaint=[]")
    page.locator('#label').tap()
    assert page.locator('#label').get_attribute('aria-pressed')=='false'
    assert not js("textPaint.some(([s])=>s.endsWith('%'))")
    js('delete c.fillText')
    js("jump(1.65)")
    assert '风过长堤' in page.locator('#lyric').inner_text()
    js('jump(3);ab();jump(6);ab()')
    assert js('a===3&&b===6')
    js("setLoop(-1,-1);switchStem('back')")
    assert js("commands.some(c=>c.cmd==='open'&&c.stem==='back')")
    js("stats();closeSheet();lyricsPanel();closeSheet();go(2);rangeIntro();useRange(48,64);transpose(-3)")
    assert js("commands.filter(x=>x.cmd==='speed').at(-1).pitch<1")
    js("lessons();lessonAt(1)")
    assert '歌词音高谱' in page.locator('#options').inner_text()
    js("closeSheet();go(0);shift=0;take={...track,id:'sample',name:'测试',mode:0};review()")
    assert js("getScore(0,54).score===100")
    js("delayBy(-100);listen('mine')")
    assert js("commands.filter(c=>c.cmd==='open').at(-1).id==='sample'&&commands.filter(c=>c.cmd==='open').at(-1).stem==='mix'")
    js("take=null;stem='mix';go(2);quizStart(1);question(quiz.answer);closeSheet();prepareDrill(1,57);startMic('drill');micReady()")
    js("""()=>{for(let i=0;i<178;i++){
        const data=new Int16Array(640);
        for(let j=0;j<data.length;j++)data[j]=18000*Math.sin((i*640+j)*Math.PI*440/16000)
        sample(btoa(String.fromCharCode(...new Uint8Array(data.buffer))))
    }micEnd()}""")
    assert js("logbook()[0].score===100"),js('logbook()')
    js("closeSheet();go(3);historyView()")
    assert js("document.querySelectorAll('.trend div').length===1")
    js("closeSheet();go(0)")
    js("go(3)")
    assert '主题' not in page.locator('#profile').inner_text()
    js("""()=>{
        window.originalList=Phone.list;
        Phone.list=()=>JSON.stringify([
            {id:"song1",name:"试唱 A.mp3",mode:1,parent:"",at:3},
            {id:"song2",name:"很长的文件名".repeat(15)+".wav",mode:0,parent:"",at:2},
            {id:"voice1",name:"跟唱录音",mode:0,parent:"song1",at:5}
        ]);
        go(1)
    }""")
    page.fill("#query","试唱")
    assert page.locator('.lib-row').count()==1
    page.locator('.favorite').click()
    page.fill("#query","")
    page.locator('#libTabs button').nth(1).click()
    assert page.locator('.lib-row').count()==1
    page.locator('.favorite').click()
    assert page.locator('.empty').count()==1
    page.locator('.empty button').click()
    assert page.locator('.lib-row').count()==3
    page.locator('#libTabs button').nth(2).click()
    assert page.locator('.lib-row').count()==1
    page.locator('[aria-label="查看录音"]').click()
    assert '试唱' in page.locator('#options').inner_text()
    js("closeSheet();filterLibrary(0);go(3)")
    assert js("document.querySelectorAll('.week>span').length===7")
    page.locator('.personal button').first.click()
    assert '我的录音' in page.locator('#heading').inner_text()
    js("closeSheet();go(0);jump(11.5);lyricsPanel()")
    assert '唱给月亮听' in page.locator('.lyric-row.active').inner_text()
    page.locator('.lyric-row.active').click()
    js('tools()')
    page.locator('.tools-grid button').nth(1).click()
    page.locator('.rate-row button').first.click()
    assert js("speed===.5")
    js("speed=1;params()")
    for w,h in [(320,650),(360,780),(390,810),(430,900),(820,390),(1280,800)]:
        page.set_viewport_size({'width':w,'height':h})
        js("resize()")
        for tab in [0,1,2,3]:
            js(f"go({tab})")
            assert js("document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth"),(w,h,tab)
            assert page.locator('nav').is_visible(),(w,h,tab)
        js("go(2)")
        assert js('document.querySelectorAll(".skill-grid button").length===6 && document.querySelectorAll(".shortcuts button").length===4')
        assert js('Array.from($("practice").querySelectorAll("button")).every(b=>b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth+1)'),(w,h)
        if h>=720:
            assert js('document.querySelector("main").scrollHeight<=document.querySelector("main").clientHeight'),(w,h)
        js("go(0)")
        assert js('document.body.scrollWidth<=innerWidth && canvas.clientHeight>=100 && $("meter").scrollWidth<=$("meter").clientWidth'),(w,h)
    page.locator('#label').tap()
    js("""()=>{
        Phone.list=originalList;go(0);jump(5);
        window.painted=[];
        const render=draw;
        draw=(animated)=>{if(animated===true)painted.push(t);render(animated)};
        window.originTest=performance.now();
        window.source=setInterval(()=>state(5000+performance.now()-originTest,true),110)
    }""")
    page.wait_for_timeout(2300)
    samples=js("clearInterval(source);state(7300,false);painted")
    print('Animated frames over 2.3s:',len(samples))
    assert len(samples)>45 and all(b>=a for a,b in zip(samples,samples[1:])),samples[:10]
    assert abs(js('t')-7.3)<.001
    # Validate the real controls with a fake native encoder; no browser recorder.
    js("go(3);aboutApp()")
    assert page.locator('.repo-address').inner_text() == 'https://github.com/lululu0515/Phonalyze'
    page.locator('.repo-card button').first.click()
    page.locator('.repo-card button').last.click()
    assert js("commands.filter(c=>c.cmd==='repository').map(c=>!!c.copy).join()==='false,true'")
    js("closeSheet();go(0)")
    page.wait_for_timeout(100)
    js("""()=>{
        window.MediaRecorder=undefined;
        Object.assign(Phone,{
            saveBegin:(name,mime)=>{window.saved={name,mime,bytes:0};return true},
            saveAppend:data=>{saved.bytes+=atob(data).length;return true},
            saveFinish:data=>{saved.trace=data?JSON.parse(data):null},
            saveCancel:()=>{saved.cancelled=true}
        });
        startMic('meter');micReady();
        detector=()=>({hz:220,confidence:.99});
        const chunk=btoa(String.fromCharCode(...new Uint8Array(new Int16Array(640).fill(12000).buffer)));
        for(let i=0;i<1802;i++)sample(chunk);
        micEnd();
    }""")
    assert js("lastMeter.samples===1802*640&&lastMeter.frames.length===1802")
    for w,h in [(320,600),(360,760),(420,844),(568,320),(640,360),(820,390)]:
        page.set_viewport_size({'width':w,'height':h})
        js("resize()")
        assert js("""()=>{
            const box=$('options');
            return box.scrollWidth<=box.clientWidth+1 && ['mrLocal','mrSaveVid','mrSaveWav','meterPlayBtn'].every(id=>{
                const button=$(id),rect=button.getBoundingClientRect();
                return rect.height>=44 && rect.bottom<=innerHeight+1 && button.scrollWidth<=button.clientWidth+1;
            });
        }"""),(w,h)
    page.set_viewport_size({'width':390,'height':810})
    page.locator('#mrSaveVid').click()
    page.wait_for_function("()=>meterExport?.sent")
    assert js("saved.mime==='video/mp4'&&saved.name.endsWith('.mp4')&&saved.bytes===1802*1280")
    assert js("saved.trace.frames.length===1802&&saved.trace.range==='A3'&&Math.abs(saved.trace.frames.at(-1)[0]-72.08)<.001")
    # One sustained note across many video pages should be visible on all of them.
    assert js("saved.trace.pages.length>10&&saved.trace.pages.every(row=>row[4].length===1&&row[4][0][2]==='A3')")
    js("meterSaveProgress(45);background()")
    assert '45%' in page.locator('#mrSaveVid').inner_text()
    assert page.locator('#mrSaveWav').is_disabled() and not js('saved.cancelled')
    page.locator('#mrSaveVid').click()
    assert js('saved.cancelled')
    js("meterSaveDone('已取消导出')")
    assert page.locator('#mrSaveWav').is_enabled()
    js("saveReplay('video')")
    js("meterSaveProgress(100);background()")
    assert page.locator('#mrSaveVid').is_disabled() and not js('saved.cancelled')
    js("meterSaveDone('已取消保存');saveReplay('wav')")
    assert js("saved.mime==='audio/wav'&&saved.bytes===1802*1280+44&&!saved.trace")
    js("meterSaveDone('已保存 WAV 音频');Phone.saveAppend=()=>false;saveReplay('video')")
    assert js("saved.cancelled&&!meterExport&&lastMeter.samples===1802*640")
    js(Path(__file__).with_name("meter-library.js").read_text(encoding="utf-8"))
    page.reload()
    js("boot()")
    page.wait_for_function("()=>track&&lines.length>0",timeout=5500)
    failures=js(Path(__file__).with_name("flows.js").read_text(encoding="utf-8"))
    assert not failures,failures
    page.set_viewport_size({'width':360,'height':760})
    js(Path(__file__).with_name("meter-chart.js").read_text(encoding="utf-8"))
    page.locator('#mrIn').tap()
    assert js("$('mrChart').grid.span===1&&$('mrIn').disabled")
    page.locator('#mrOut').tap()
    page.locator('#mrOut').tap()
    assert js("$('mrChart').grid.span===4")
    page.locator('#mrSpan').tap()
    assert js("$('mrChart').grid.span===2")
    # The global bar travels on a full-length time scale even when zoomed.
    bar=page.locator('#meterProg > div').bounding_box()
    page.mouse.move(bar['x']+bar['width']*.15,bar['y']+3)
    page.mouse.down()
    page.mouse.move(bar['x']+bar['width']*.8,bar['y']+3,steps=10)
    page.mouse.up()
    assert js("Math.abs(meterPos-76)<.25&&!meterSrc"),js('meterPos')
    page.locator('#mrSeek').press('ArrowRight')
    assert js('meterPos>76&&!meterSrc')
    # Local scrubbing holds the visual time scale until release and then resumes.
    page.locator('#meterPlayBtn').tap()
    page.wait_for_function("()=>meterSrc&&meterPos>77")
    rect=js("""()=>{const cv=$('mrChart'),b=cv.getBoundingClientRect();
        return [b.left+cv.clientLeft+MeterChart.left,b.top+60,cv.grid.width]}""")
    x,y,width=rect
    page.mouse.move(x+.45*width,y)
    page.mouse.down()
    start=js("$('mrChart').grid.start")
    page.mouse.move(x+.8*width,y,steps=12)
    assert js("!meterSrc&&$('mrChart').hold===$('mrChart').grid.start")
    assert abs(js('meterPos')-start-1.6)<.03
    page.mouse.up()
    assert js("!!meterSrc&&$('mrChart').hold==null")
    page.touchscreen.tap(bar['x']+bar['width']*.25,bar['y']+3)
    assert js("!!meterSrc&&Math.abs(meterPos-23.75)<.6"),js('meterPos')
    js("closeSheet()")
    page.wait_for_function('()=>!meterSrc&&!activeMeter')
    assert not errors,errors
    browser.close()
print('Mobile UI, practice scoring, 6 layouts, meter library, dense pitch layout, zoom, scrubbing, video pages, export and repository actions passed')
