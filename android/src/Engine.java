package app.phonalyze;
import android.content.*;
import android.media.*;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.*;
import java.nio.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.UUID;
import org.json.*;

final class Engine {
    static { System.loadLibrary("phonalyze"); }
    static native String analyze(String dir,int rate,int channels,int mode);
    static native int progress();
    static native void cancel(boolean stop);
    static volatile boolean stopped;

    static String name(Context ctx,Uri uri) {
        try (var c=ctx.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
            if(c!=null && c.moveToFirst() && c.getString(0)!=null)return c.getString(0);
        }catch(Exception ignored){}
        return "本地音频";
    }
    static void copy(InputStream source,File file,long max)throws IOException{
        if(source==null)throw new IOException("无法读取文件，请重新选择");
        try(InputStream in=source;OutputStream out=new BufferedOutputStream(new FileOutputStream(file))){
            byte[] data=new byte[65536];int n;
            while((n=in.read(data))!=-1){
                if((max-=n)<0)throw new IOException("文件超出大小限制");
                if(stopped)throw new IOException("已取消");
                out.write(data,0,n);
            }
        }
    }
    static void export(Context ctx,File source,Uri uri)throws IOException{
        if(source==null||!source.isFile()||source.length()==0)throw new IOException("导出文件不存在或为空");
        long expected=source.length();
        // Document providers can fail when the output stream is closed.
        try(OutputStream out=ctx.getContentResolver().openOutputStream(uri,"wt")){
            if(out==null||Files.copy(source.toPath(),out)!=expected)throw new IOException("文件写入不完整");
        }
    }
    static void remove(File dir){
        File[] files=dir.listFiles();
        if(files!=null)for(File f:files)f.delete();
        dir.delete();
    }
    static String id(){return UUID.randomUUID().toString();}
    static File dir(Context ctx,String id){
        if(!id.matches("demo|[0-9a-f-]{36}"))throw new IllegalArgumentException("未知音轨");
        return new File(ctx.getFilesDir(),id);
    }
    static void demo(Context ctx)throws Exception{
        File d=dir(ctx,"demo");d.mkdirs();
        for(String stem:new String[]{"mix","voice","back"}){
            File file=new File(d,stem+".wav");
            try(InputStream in=ctx.getAssets().open(file.getName())){
                // Repair empty/truncated demo copies left by an interrupted first start.
                if(file.isFile()&&file.length()==in.available())continue;
                File tmp=File.createTempFile("demo-",".tmp",d);
                try{
                    Files.copy(in,tmp.toPath(),StandardCopyOption.REPLACE_EXISTING);
                    Files.move(tmp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                }finally{tmp.delete();}
            }
        }
    }
    static void decode(File source,File dir,int mode)throws Exception {
        MediaExtractor ex=new MediaExtractor();
        MediaCodec codec=null;
        int rate=0,channels=0;
        File pcm=new File(dir,"data.pcm");
        try(OutputStream out=new BufferedOutputStream(new FileOutputStream(pcm))){
            ex.setDataSource(source.getPath());
            TimedLyrics.collect(ex,source,dir);
            for(int j=0;j<ex.getTrackCount();j++){
                MediaFormat f=ex.getTrackFormat(j);
                String mime=f.getString(MediaFormat.KEY_MIME);
                if(mime==null||!mime.startsWith("audio/"))continue;
                ex.selectTrack(j);
                if(f.containsKey(MediaFormat.KEY_DURATION)&&f.getLong(MediaFormat.KEY_DURATION)>480100000L)
                    throw new IOException("最长支持 8 分钟，请先截取片段");
                rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                codec=MediaCodec.createDecoderByType(mime);
                codec.configure(f,null,null,0);codec.start();break;
            }
            if(codec==null)throw new IOException("未找到可解码音轨");
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            boolean end=false;
            byte[] buf=new byte[65536];
            long bytes=0;int idle=0;
            while(!stopped){
                int i=end?-1:codec.dequeueInputBuffer(5000);
                if(i>=0){
                    ByteBuffer b=codec.getInputBuffer(i);b.clear();
                    int count=ex.readSampleData(b,0);
                    end=count<0;
                    codec.queueInputBuffer(i,0,Math.max(count,0),end?0:ex.getSampleTime(),end?MediaCodec.BUFFER_FLAG_END_OF_STREAM:0);
                    if(!end)ex.advance();
                }
                int o=codec.dequeueOutputBuffer(info,5000);
                if(o==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    MediaFormat f=codec.getOutputFormat();
                    rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    if(channels>2||f.getInteger(MediaFormat.KEY_PCM_ENCODING,2)!=2)throw new IOException("请使用单声道或立体声 16 位音频");
                }else if(o>=0){
                    idle=0;
                    if((bytes+=info.size)>480L*rate*channels*2)throw new IOException("音频不能超过 8 分钟");
                    if(info.size>0){
                        ByteBuffer b=codec.getOutputBuffer(o);
                        b.position(info.offset);b.limit(info.offset+info.size);
                        while(b.hasRemaining()){int n=Math.min(b.remaining(),buf.length);b.get(buf,0,n);out.write(buf,0,n);}
                    }
                    codec.releaseOutputBuffer(o,false);
                    if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)break;
                }else if(i<0&&++idle>1600)throw new IOException("解码超时");
            }
        }finally{ex.release();if(codec!=null)codec.release();}
        if(stopped)throw new IOException("已取消");
        String error=analyze(dir.getPath(),rate,channels,mode);
        if(!error.isEmpty())throw new IOException(error);
        pcm.delete();
    }
    static JSONObject load(Context ctx,Uri uri,int mode,String parent)throws Exception {
        String id=id();
        File d=dir(ctx,id);d.mkdir();
        File src=new File(d,"source");
        boolean done=false;
        try{
            String title=name(ctx,uri);
            copy(ctx.getContentResolver().openInputStream(uri),src,512L*1024*1024);
            try(RandomAccessFile in=new RandomAccessFile(src,"r")){
                if(in.readByte()==73&&in.readByte()==68&&in.readByte()==51){
                    in.seek(6);int len=0;
                    for(int i=0;i<4;i++)len=len*128+(in.readUnsignedByte()&127);
                    if(len>0&&len<12000000&&len+10<=in.length()){
                        byte[] tag=new byte[Math.min((int)in.length(),len+4110)];
                        in.seek(0);in.readFully(tag);Files.write(new File(d,"id3.bin").toPath(),tag);
                    }
                }
            }
            decode(src,d,mode);
            src.delete();
            JSONObject saved=save(d,title,parent,0,mode);
            done=true;
            return saved;
        }finally{if(!done)remove(d);}
    }
    static JSONObject save(File dir,String name,String parent,long start,int mode)throws Exception{
        JSONObject meta=new JSONObject().put("id",dir.getName()).put("name",name).put("parent",parent)
            .put("at",System.currentTimeMillis()).put("start",start).put("mode",mode);
        writeMeta(dir,meta);
        return meta;
    }
    static void writeMeta(File dir,JSONObject meta)throws IOException{
        File tmp=File.createTempFile("meta-",".tmp",dir);
        try{
            Files.write(tmp.toPath(),meta.toString().getBytes("UTF-8"));
            Files.move(tmp.toPath(),new File(dir,"meta.json").toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }finally{tmp.delete();}
    }
}
