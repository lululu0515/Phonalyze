package app.phonalyze;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.util.Log;
import java.io.*;
import java.nio.file.Files;
import org.json.JSONObject;

/** One replay export owns its temporary files through the system document picker. */
final class MeterSave {
    private final Main host;
    private final String name,mime;
    private final File source;
    private File movie;
    private OutputStream upload;
    private volatile boolean cancelled;
    private boolean ready,choosing;

    MeterSave(Main host,String name,String mime)throws IOException{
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
                if(!cancelled)Log.e("MeterSave","Render failed",e);
                complete(cancelled?"已取消导出":"视频生成失败，请检查可用空间或另存 WAV");
            }
        });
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
            try(OutputStream out=host.getContentResolver().openOutputStream(uri,"wt")){
                if(out==null||file.length()==0||Files.copy(file.toPath(),out)!=file.length())
                    throw new IOException("Incomplete document");
            }catch(Exception e){
                Log.e("MeterSave","Copy failed",e);
                complete("保存失败，请检查空间或换一个位置");
                return;
            }
            complete(movie==null?"已保存 WAV 音频":"已保存 MP4 视频");
        });
    }

    private void complete(String message){
        source.delete();
        if(movie!=null)movie.delete();
        host.runOnUiThread(()->{
            if(host.meterSave!=this)return;
            host.meterSave=null;
            host.js("meterSaveDone("+JSONObject.quote(message)+")");
        });
    }
}
