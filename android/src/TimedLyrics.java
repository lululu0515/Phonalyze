package app.phonalyze;

import android.media.MediaExtractor;
import android.media.MediaFormat;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.nio.file.Files;
import java.util.*;

/** Optional text subtitle tracks. Never select subtitle packets on the audio decoder. */
final class TimedLyrics {
    private static final int SAMPLE_LIMIT=65536, TOTAL_LIMIT=2000000;
    private static final class Track {
        final int index,priority;
        final String mime;
        Track(int i,String m,MediaFormat f) {
            index=i;mime=m;
            String lang=f.getString(MediaFormat.KEY_LANGUAGE);
            priority=(lang!=null&&lang.matches("(?i)(zh|zho|chi|cmn)([-_].*)?")?4:0)
                +f.getInteger(MediaFormat.KEY_IS_DEFAULT,0)*2-f.getInteger(MediaFormat.KEY_IS_FORCED_SUBTITLE,0);
        }
    }
    static void collect(MediaExtractor audio,File source,File dir) {
        try{
            List<Track> tracks=new ArrayList<>();
            for(int i=0;i<audio.getTrackCount();i++){
                MediaFormat f=audio.getTrackFormat(i);
                String mime=f.getString(MediaFormat.KEY_MIME);
                if(mime!=null&&mime.matches("text/(3gpp(?:-tt)?|vtt|plain|x-ssa|x-ass|srt|x-subrip)|application/(x-subrip|x-quicktime-tx3g|x-mp4-vtt|x-ass|x-ssa)"))
                    tracks.add(new Track(i,mime,f));
            }
            tracks.sort((a,b)->Integer.compare(b.priority,a.priority));
            for(int i=0;i<Math.min(tracks.size(),4)&&!Engine.stopped;i++){
                try{
                    String text=read(source,tracks.get(i));
                    if(text!=null){
                        Files.write(new File(dir,"subtitles.lrc").toPath(),text.getBytes(StandardCharsets.UTF_8));
                        break;
                    }
                }catch(IOException|RuntimeException ignored){} // Try the next usable language.
            }
        }catch(RuntimeException ignored){} // Optional metadata never blocks audio import.
    }

    private static String read(File file,Track track)throws IOException{
        MediaExtractor ex=new MediaExtractor();
        try{
            ex.setDataSource(file.getPath());
            ex.selectTrack(track.index);
            ByteBuffer sample=ByteBuffer.allocate(SAMPLE_LIMIT);
            StringBuilder text=new StringBuilder();
            int bytes=0;boolean found=false;
            for(int count=0;count<20000&&!Engine.stopped;count++){
                long time=ex.getSampleTime(),size=ex.getSampleSize();
                if(time<0||time>480100000L||size<0)break;
                if(size>SAMPLE_LIMIT||(bytes+=size)>TOTAL_LIMIT)return null;
                sample.clear();
                int n=ex.readSampleData(sample,0);
                if(n<0)break;
                String line=decode(track.mime,sample.array(),n);
                if(line!=null){
                    if(!line.isEmpty())found=true;
                    int ms=(int)((time+500)/1000);
                    text.append('[').append(ms/60000).append(':').append(ms/10000%6).append(ms/1000%10)
                        .append('.').append(ms/100%10).append(ms/10%10).append(ms%10).append(']').append(line).append('\n');
                    if(text.length()>TOTAL_LIMIT)return null;
                }
                if(!ex.advance())break;
            }
            return found?text.toString():null;
        }finally{ex.release();}
    }

    // Empty timed-text samples end the preceding cue. A malformed one is skipped.
    static String decode(String mime,byte[] b,int n){
        int start=0;
        if(n==0)return "";
        if(mime.startsWith("text/3gpp")||mime.endsWith("tx3g")){
            if(n<2)return null;
            int len=(b[0]&255)*256+(b[1]&255);
            if(len>n-2)return null;
            start=2;n=len; // trailing tx3g styling is not lyric text
        }else if(mime.endsWith("mp4-vtt")){
            ByteBuffer box=ByteBuffer.wrap(b,0,n);
            if(n<8)return null;
            if(box.getInt(4)==0x76747465)return ""; // vtte
            if(box.getInt(4)!=0x76747463)return null; // vttc
            int end=box.getInt(0);
            if(end<8||end>n)return null;
            for(int pos=8;pos+8<=end;){
                int length=box.getInt(pos);
                if(length<8||length>end-pos)return null;
                if(box.getInt(pos+4)==0x7061796c){start=pos+8;n=length-8;break;} // payl
                pos+=length;
            }
            if(start==0)return null;
        }
        boolean wide=n>=2&&((b[start]==-1&&b[start+1]==-2)||(b[start]==-2&&b[start+1]==-1));
        String line=new String(b,start,n,wide?StandardCharsets.UTF_16:StandardCharsets.UTF_8);
        if(mime.endsWith("ssa")||mime.endsWith("ass")){
            String[] parts=line.split(",",line.startsWith("Dialogue:")?10:9);
            line=parts[parts.length-1].replaceAll("\\{\\\\[^}]*+}","").replace("\\N","\n").replace("\\n","\n");
        }
        return line.replace("\ufeff","").replace("\0","")
            .replaceAll("(?i)</?(?:i|b|u|font|c|v|ruby|rt)\\b[^>]{0,300}>","")
            .replaceAll("[\\r\\n]+"," / ").trim();
    }
}
