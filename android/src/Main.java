package app.phonalyze;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.hardware.*;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.util.Base64;
import java.io.*;
import java.nio.file.Files;
import java.util.concurrent.*;
import org.json.*;

public class Main extends Activity {
    WebView web;
    Player player;
    Uri shared;
    boolean ready,visible;
    final ExecutorService jobs=Executors.newSingleThreadExecutor();
    volatile boolean busy,recording;
    volatile ModelStore download;
    SensorManager sensors;
    Sensor tiltSensor;
    long lastTiltAt;
    float tiltX,tiltY;
    final SensorEventListener tiltListener=new SensorEventListener(){
        public void onSensorChanged(SensorEvent e){
            if(!visible||!ready||web==null)return;
            long now=SystemClock.uptimeMillis();
            if(recording||now-lastTiltAt<48)return;
            float nx=Math.max(-1f,Math.min(1f,e.values[0]/9.8f));
            float ny=Math.max(-1f,Math.min(1f,(e.values[1]-5.2f)/9.8f));
            if(Math.abs(nx-tiltX)<0.025f&&Math.abs(ny-tiltY)<0.025f)return;
            tiltX=nx;tiltY=ny;lastTiltAt=now;
            js(String.format(java.util.Locale.US,"if(window.liquidTilt)liquidTilt(%.3f,%.3f)",nx,ny));
        }
        public void onAccuracyChanged(Sensor s,int a){}
    };
    File exporting;
    volatile MeterSave meterSave;
    private volatile PendingLyrics pendingLyrics;
    String task="",parent="";
    int mode;
    static final String REPOSITORY="https://github.com/lululu0515/Phonalyze";
    static final String HOST="https://phonalyze.invalid/";
    final ServiceConnection link=new ServiceConnection(){
        public void onServiceConnected(ComponentName name,IBinder binder){
            player=((Player.Link)binder).instance();boot();
        }
        public void onServiceDisconnected(ComponentName name){player=null;}
    };
    void js(String code){runOnUiThread(()->{if(web!=null)web.evaluateJavascript(code,null);});}
    void msg(String message){js("toast("+JSONObject.quote(message)+")");}
    void boot(){
        if(ready&&player!=null){
            js("boot()");
            if(shared!=null){js("shared()");}
        }
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        web=new WebView(this);
        int surface=Color.rgb(238,241,246);
        web.setBackgroundColor(surface);
        android.widget.FrameLayout root=new android.widget.FrameLayout(this);
        root.setBackgroundColor(surface);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(surface));
        root.addView(web);root.setOnApplyWindowInsetsListener((view,insets)->{
            view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            |View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().setStatusBarColor(Color.TRANSPARENT);getWindow().setNavigationBarColor(Color.TRANSPARENT);
        setContentView(root);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(),"Phone");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                String url=r.getUrl().toString();
                if(url.startsWith(HOST)){
                    String path=url.substring(HOST.length());
                    try{
                        InputStream data;
                        PendingLyrics lyrics=pendingLyrics;
                        if(lyrics!=null&&path.equals(lyrics.path))data=new FileInputStream(lyrics.file);
                        else if(path.matches("(demo|[a-f0-9-]{36})/(pitch[.]json|tempo[.]bin|id3[.]bin|embedded[.]json|subtitles[.]lrc|words[.]txt)")||
                                path.matches("[a-f0-9-]{36}/(meter[.]pcm|trace[.]json)"))
                            data=new FileInputStream(new File(getFilesDir(),path));
                        else if(path.matches("[a-zA-Z0-9.-]+"))data=getAssets().open(path);
                        else throw new IOException();
                        String mime=path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":path.endsWith(".html")?"text/html":"application/octet-stream";
                        return new WebResourceResponse(mime,"UTF-8",200,"OK",java.util.Collections.singletonMap("Cache-Control","no-store"),data);
                    }catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Absent",null,new ByteArrayInputStream(new byte[0]));
            }
            public void onPageFinished(WebView v,String url){ready=true;boot();}
        });
        accept(getIntent());
        sensors=(SensorManager)getSystemService(SENSOR_SERVICE);
        if(sensors!=null){
            tiltSensor=sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
            if(tiltSensor==null)tiltSensor=sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        }
        bindService(new Intent(this,Player.class),link,BIND_AUTO_CREATE);
        jobs.execute(()->{try{Engine.demo(this);}catch(Exception e){msg("示例加载失败");}runOnUiThread(()->{if(web!=null)web.loadUrl(HOST+"index.html");});});
    }
    void accept(Intent intent){
        if(Intent.ACTION_SEND.equals(intent.getAction())){
            Uri uri=intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if(uri!=null&&"content".equals(uri.getScheme()))shared=uri;
        }
    }
    @Override public void onNewIntent(Intent intent){super.onNewIntent(intent);accept(intent);if(shared!=null&&ready)js("shared()");}
    @Override public void onBackPressed(){js("back()");}
    @Override public void onResume(){
        super.onResume();visible=true;
        MeterSave pending=meterSave;if(pending!=null)pending.offer();
        if(sensors!=null&&tiltSensor!=null)sensors.registerListener(tiltListener,tiltSensor,SensorManager.SENSOR_DELAY_UI);
    }
    @Override public void onPause(){
        visible=false;recording=false;
        if(sensors!=null)sensors.unregisterListener(tiltListener);
        if(ready)js("background()");super.onPause();
    }
    @Override public void onDestroy(){
        MeterSave pending=meterSave;if(pending!=null)pending.cancel();
        PendingLyrics lyrics=pendingLyrics;if(lyrics!=null)lyrics.valid.cancel(false);
        recording=false;if(download!=null)download.cancel();Engine.stopped=true;Engine.cancel(true);jobs.shutdown();
        unbindService(link);web.removeJavascriptInterface("Phone");web.destroy();web=null;super.onDestroy();
    }
    private class Bridge {
        @JavascriptInterface public String repository(){return REPOSITORY;}
        @JavascriptInterface public String list(){
            JSONArray array=new JSONArray();
            File[] files=getFilesDir().listFiles();
            if(files!=null)for(File d:files)if(d.getName().matches("[a-f0-9-]{36}")){
                try{array.put(new JSONObject(new String(Files.readAllBytes(new File(d,"meta.json").toPath()),"UTF-8")));}catch(Exception ignored){}
            }
            return array.toString();
        }
        @JavascriptInterface public boolean model(){return new ModelStore(getFilesDir(),null).installed();}
        @JavascriptInterface public int progress(){return Engine.progress();}
        @JavascriptInterface public void cancel(){
            ModelStore current=download;
            if(current!=null)current.cancel();
            else {
                Engine.stopped=true;Engine.cancel(true);
                PendingLyrics lyrics=pendingLyrics;if(lyrics!=null)lyrics.valid.cancel(false);
            }
        }
        @JavascriptInterface public void checkedLyrics(String path,boolean ok){
            PendingLyrics lyrics=pendingLyrics;
            if(lyrics!=null&&lyrics.path.equals(path))lyrics.valid.complete(ok);
        }
        @JavascriptInterface public boolean renameMeter(String id,String name){
            if(name==null||name.trim().isEmpty()||name.length()>40)return false;
            try{
                File dir=Engine.dir(Main.this,id);
                JSONObject row=new JSONObject(new String(Files.readAllBytes(new File(dir,"meta.json").toPath()),"UTF-8"));
                if(!"meter".equals(row.optString("kind"))||!id.equals(row.optString("id")))return false;
                Engine.writeMeta(dir,row.put("name",name.trim()));
                return true;
            }catch(Exception e){return false;}
        }
        @JavascriptInterface public boolean remove(String id){
            if(!id.matches("[a-f0-9-]{36}"))return false;
            File dir=Engine.dir(Main.this,id);
            Engine.remove(dir);
            return !dir.exists();
        }
        @JavascriptInterface public void pick(String kind,int how,String target){
            runOnUiThread(()->{
                if(busy||recording){msg("请先完成当前任务");return;}
                task=kind;mode=how;parent=target;
                if(kind.equals("shared")&&shared!=null){Uri uri=shared;shared=null;load(uri);return;}
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                if(kind.equals("song")||kind.equals("take"))i.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"audio/*","video/*"});
                startActivityForResult(i,1);
            });
        }
        @JavascriptInterface public void send(String raw){
            runOnUiThread(()->{try{command(new JSONObject(raw));}catch(Exception e){msg("操作失败 · "+e.getMessage());}});
        }
        @JavascriptInterface public boolean saveBegin(String name,String mime){
            if(meterSave!=null||jobs.isShutdown())return false;
            try{meterSave=new MeterSave(Main.this,name,mime);return true;}
            catch(IOException e){return false;}
        }
        @JavascriptInterface public boolean saveAppend(String b64){
            MeterSave pending=meterSave;
            return pending!=null&&pending.append(b64);
        }
        @JavascriptInterface public void saveFinish(String trace){
            MeterSave pending=meterSave;
            if(pending!=null)pending.finish(trace);
        }
        @JavascriptInterface public void saveCancel(){
            MeterSave pending=meterSave;
            if(pending!=null)pending.cancel();
        }
        @JavascriptInterface public void hide(){runOnUiThread(()->moveTaskToBack(true));}
    }
    void command(JSONObject o)throws Exception{
        if("repository".equals(o.optString("cmd"))){
            if(o.optBoolean("copy")){
                getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Phonalyze",REPOSITORY));
                if(Build.VERSION.SDK_INT<33)msg("已复制仓库地址");
            }else{
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(REPOSITORY)));}
                catch(ActivityNotFoundException e){msg("没有可用的浏览器，请复制链接打开");}
            }
            return;
        }
        if(player==null)return;
        switch(o.getString("cmd")){
        case "model":installModel(null,o.getInt("source"));break;
        case "state":js("state("+player.pos()+","+player.playing()+","+o.optDouble("sent",0)+","+o.optInt("epoch",0)+")");break;
        case "open":player.open(o.getString("id"),o.getString("stem"),o.getString("title"),o.getInt("ms"),o.getBoolean("run"));break;
        case "play":player.play();break;
        case "pause":player.pause();break;
        case "seek":player.seek(o.getInt("ms"));break;
        case "range":player.range(o.getInt("a"),o.getInt("b"));break;
        case "speed":player.params((float)o.getDouble("speed"),(float)o.getDouble("pitch"));break;
        case "mic":
            if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},9);return;
            }
            microphone(o.optString("song",""),o.optInt("start",0),o.optInt("end",0));break;
        case "export":
            String stem=o.getString("stem");
            if(!stem.matches("mix|voice|back"))return;
            File source=new File(Engine.dir(this,o.getString("id")),stem+".wav");
            if(!source.isFile()||source.length()<=44){msg("音轨不存在或为空，请重新导入");return;}
            exporting=source;
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("audio/wav")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,o.getString("name")+".wav"),5);
            break;
        case "stop":recording=false;break;
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] result){
        super.onRequestPermissionsResult(code,permissions,result);
        if(code==9)web.postDelayed(()->js("permission("+(result.length>0&&result[0]==PackageManager.PERMISSION_GRANTED)+")"),250);
    }
    void microphone(String song,int start,int end){
        if(busy||recording||!visible){js("micEnd()");msg("请在前台完成分析后再录音");return;}
        recording=true;
        new Thread(()->{
            int rate=16000;
            AudioRecord mic=null;
            Takes take=null;
            boolean completed=false;
            try{
                mic=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,
                        Math.max(8192,AudioRecord.getMinBufferSize(rate,16,2)));
                if(!song.isEmpty())take=new Takes(this,song,start);
                mic.startRecording();
                if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
                byte[] buffer=new byte[1280];
                // The native sample limit and player completion independently
                // stop follow-along capture, even when WebView frames are late.
                int cap=(int)(rate*2L*Math.min(480000,Math.max(0,end-start))/1000);
                if(take!=null){
                    FutureTask<Boolean> begin=new FutureTask<>(()->recording&&visible&&player!=null&&
                        player.startTake(song,start,()->recording=false));
                    runOnUiThread(begin);
                    if(!begin.get(3,TimeUnit.SECONDS)){
                        if(recording)msg("参考音轨无法播放，已停止录音");
                        return;
                    }
                }
                js("micReady()");
                while(recording){
                    int size=take==null?buffer.length:Math.min(buffer.length,cap-take.bytes);
                    if(size<=0)break;
                    int n=mic.read(buffer,0,size);
                    if(n<=0)throw new IOException();
                    if(take!=null)take.append(buffer,n);
                    js("sample('"+Base64.encodeToString(buffer,0,n,Base64.NO_WRAP)+"')");
                }
                completed=true;
            }catch(Exception e){msg("麦克风不可用，请检查权限或其他录音应用");}
            finally{
                recording=false;if(mic!=null)mic.release();
                if(take!=null)try{take.close();}catch(IOException e){completed=false;}
                Takes clip=take;
                boolean saved=completed;
                runOnUiThread(()->{
                    if(clip!=null&&player!=null)player.finishTake();
                    js("micEnd()");
                    if(clip!=null){
                        if(saved&&!jobs.isShutdown())saveTake(clip);else Engine.remove(clip.dir);
                    }
                });
            }
        },"PitchInput").start();
    }
    void saveTake(Takes take){
        busy=true;Engine.stopped=false;Engine.cancel(false);js("working(true)");
        jobs.execute(()->{
            try{JSONObject meta=take.finish();js("imported("+meta.toString()+")");}
            catch(Exception e){msg("录音未保存 · "+e.getMessage());}
            finally{busy=false;js("working(false)");}
        });
    }
    @Override public void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==6){
            MeterSave pending=meterSave;
            if(pending!=null)pending.save(result==RESULT_OK&&data!=null?data.getData():null);
            return;
        }
        Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
        if(request==5){
            File src=exporting;exporting=null;
            if(uri==null)return;
            jobs.execute(()->{
                try{
                    Engine.export(this,src,uri);
                    msg("已导出 WAV");
                }catch(Exception e){msg("保存失败，请检查空间或换一个位置");}
            });
        }else if(request==1&&uri!=null)load(uri);
    }
    void installModel(Uri uri,int first){
        if(busy||recording){msg("请先完成当前任务");return;}
        busy=true;
        ModelStore store=new ModelStore(getFilesDir(),(source,n)->js("modelProgress("+source+","+n+")"));
        download=store;
        js("modelStart("+first+")");
        jobs.execute(()->{
            String result;
            try{
                if(uri==null)store.download(first);
                else store.install(getContentResolver().openInputStream(uri),-1);
                result="";
            }catch(Exception e){
                result=e.getMessage()==null?"请检查文件或网络后重试":e.getMessage();
            }
            download=null;busy=false;
            js("modelDone("+JSONObject.quote(result)+")");
        });
    }
    private static final class PendingLyrics {
        final File file;
        final String path;
        final CompletableFuture<Boolean> valid=new CompletableFuture<>();
        PendingLyrics(File dir)throws IOException{
            file=File.createTempFile("words-",".tmp",dir);
            path=dir.getName()+"/"+file.getName();
        }
    }
    // Keep the previous lyrics until the same parser used for playback has
    // accepted the candidate. Only the import worker waits for the WebView.
    void importLyrics(Uri uri,String id)throws Exception{
        File dir=Engine.dir(this,id);
        PendingLyrics lyrics=new PendingLyrics(dir);
        pendingLyrics=lyrics;
        try{
            Engine.copy(getContentResolver().openInputStream(uri),lyrics.file,2000000);
            if(lyrics.file.length()==0)throw new IOException("歌词文件为空");
            js("checkLyrics("+JSONObject.quote(lyrics.path)+")");
            if(!lyrics.valid.get(15,TimeUnit.SECONDS))throw new IOException("没有可用歌词，请选择 LRC、SRT 或文本文件");
            if(Engine.stopped)throw new IOException("已取消");
            Files.move(lyrics.file.toPath(),new File(dir,"words.txt").toPath(),
                java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            js("reloadLyrics("+JSONObject.quote(id)+",true)");
        }catch(CancellationException e){throw new IOException("已取消");}
        catch(TimeoutException e){throw new IOException("歌词校验超时，请重试");}
        finally{pendingLyrics=null;lyrics.file.delete();}
    }
    void load(Uri uri){
        if(task.equals("model")){installModel(uri,-1);return;}
        final String kind=task,id=parent;final int m=mode;
        busy=true;Engine.stopped=false;Engine.cancel(false);js("working(true)");
        jobs.execute(()->{
            try{
                if(kind.equals("lyrics")){
                    importLyrics(uri,id);
                }else{
                    JSONObject song=Engine.load(this,uri,m,kind.equals("take")?id:"");
                    js("imported("+song.toString()+")");
                }
            }catch(Exception e){msg("导入失败 · "+e.getMessage());}
            finally{busy=false;js("working(false)");}
        });
    }
}
