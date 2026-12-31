package app.phonalyze;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.util.Log;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.json.JSONArray;
import org.json.JSONObject;

/** One replay upload, saved privately or exported through the document picker. */
final class MeterSave {
    static final String LOCAL="application/x-phonalyze-meter";
    private final Main host;
    private final String name,mime;
    private final File source;
    private File movie;
    private OutputStream upload;
    private volatile boolean cancelled;
    private boolean ready,choosing;

    MeterSave(Main host,String name,String mime)throws IOException{
        if(!LOCAL.equals(mime)&&!"video/mp4".equals(mime)&&!"audio/wav".equals(mime))throw new IOException();
        this.host=host;
        this.name=name;
        this.mime=mime;
        source=File.createTempFile("meter-", ".tmp",host.getCacheDir());
        try{upload=new BufferedOutputStream(new FileOutputStream(source));}
        catch(IOException e){source.delete();throw e;}
    }

    synchronized boolean append(String chunk){
        if(upload==null||cancelled)return false;
        try{upload.write(Base64.decode(chunk,Base64.DEFAULT));return true;}
        catch(IOException|IllegalArgumentException e){return false;}
    }

    synchronized void cancel(){
        cancelled=true;
        if(upload!=null){
            try{upload.close();}catch(IOException ignored){}
            upload=null;
            source.delete();
            host.meterSave=null; // The caller handles interrupted uploads.
        }else if(ready||choosing){
            ready=choosing=false;
            complete("已取消导出");
        }
    }

    synchronized void finish(String trace){
        if(upload==null)return;
        OutputStream out=upload;
        upload=null;
        try{out.close();}
        catch(IOException e){complete("写入失败，请检查可用空间");return;}
        host.jobs.execute(()->{
            try{
                if(cancelled){complete("已取消保存");return;}
                if(LOCAL.equals(mime)){
                    JSONObject record=storeRecording(trace);
                    complete("已保存到我的录音",record);
                    return;
                }
                if(mime.equals("video/mp4")){
                    movie=File.createTempFile("meter-", ".mp4",host.getCacheDir());
                    try{
                        MeterVideo.encode(source,movie,new JSONObject(trace),
                            ()->cancelled,p->host.js("meterSaveProgress("+p+")"));
                    }finally{source.delete();}
                }
                host.runOnUiThread(()->{
                    synchronized(this){
                        if(cancelled){complete("已取消导出");return;}
                        ready=true;
                        offer();
                    }
                });
            }catch(Exception e){
                if(!cancelled)Log.e("MeterSave","Replay save failed",e);
                complete(cancelled?"已取消保存":LOCAL.equals(mime)?"保存失败，请检查可用空间后重试":"视频生成失败，请检查可用空间或另存 WAV");
            }
        });
    }

    // Store the actual live trace alongside lossless 16 kHz mono PCM. Replaying
    // a recording must not re-run pitch detection with today's mic settings.
    private JSONObject storeRecording(String trace)throws Exception{
        long bytes=source.length();
        if(bytes<12800||bytes>16000L*2*600||(bytes&1)!=0)throw new IOException("Invalid recording size");
        JSONObject data=new JSONObject(trace);
        JSONArray frames=data.getJSONArray("frames");
        if(frames.length()==0||frames.length()>15000)throw new IOException("Invalid frame count");
        double end=frames.getJSONArray(frames.length()-1).getDouble(0);
        if(Math.abs(end-bytes/32000.0)>.001)throw new IOException("Inconsistent recording duration");
        String id=Engine.id();
        JSONObject meta=new JSONObject().put("id",id).put("kind","meter").put("name","测音录音")
            .put("samples",bytes/2).put("range",data.getString("range"))
            .put("at",data.optLong("at",System.currentTimeMillis()));
        // Only UUID directories are listed. Publish all three files at once.
        File staging=new File(host.getFilesDir(),".meter-"+id);
        if(!staging.mkdir())throw new IOException("Unable to create recording");
        try{
            Files.move(source.toPath(),new File(staging,"meter.pcm").toPath());
            Files.write(new File(staging,"trace.json").toPath(),trace.getBytes(StandardCharsets.UTF_8));
            Engine.writeMeta(staging,meta);
            Files.move(staging.toPath(),Engine.dir(host,id).toPath(),StandardCopyOption.ATOMIC_MOVE);
            return meta;
        }finally{Engine.remove(staging);}
    }

    // A paused activity cannot open a picker. Resume once, without treating the
    // picker's own onPause as a cancellation or creating an empty target on abort.
    synchronized void offer(){
        if(!ready||!host.visible)return;
        ready=false;
        choosing=true;
        host.js("meterSaveProgress(100)");
        try{
            host.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .setType(mime).addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name),6);
        }catch(RuntimeException e){complete("无法打开文件选择器");}
    }

    synchronized void save(Uri uri){
        if(!choosing)return;
        choosing=false;
        if(uri==null){complete("已取消保存");return;}
        host.jobs.execute(()->{
            File file=movie==null?source:movie;
            try{
                Engine.export(host,file,uri);
            }catch(Exception e){
                Log.e("MeterSave","Copy failed",e);
                complete("保存失败，请检查空间或换一个位置");
                return;
            }
            complete(movie==null?"已保存 WAV 音频":"已保存 MP4 视频");
        });
    }

    private void complete(String message){complete(message,null);}
    private void complete(String message,JSONObject record){
        source.delete();
        if(movie!=null)movie.delete();
        host.runOnUiThread(()->{
            if(host.meterSave!=this)return;
            host.meterSave=null;
            host.js("meterSaveDone("+JSONObject.quote(message)+","+record+")");
        });
    }
}
