package app.phonalyze;

import android.media.*;
import android.os.SystemClock;
import android.view.Surface;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import org.json.JSONObject;

/** Offline replay. Both tracks use the sample clock, never the display refresh rate. */
final class MeterVideo {
    static final int WIDTH=720, HEIGHT=1080, FPS=30, RATE=16000;
    private final long durationUs;
    private final BooleanSupplier cancelled;
    private final MediaMuxer mux;
    private final MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
    private final ArrayDeque<Packet> audio=new ArrayDeque<>();
    private int audioTrack=-1,videoTrack=-1,written;
    private long lastOutput;
    private int audioIndex,priming;
    private static final int AAC_SAMPLES=1024;

    private static final class Packet {
        final ByteBuffer data;
        final MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
        Packet(ByteBuffer buffer,MediaCodec.BufferInfo src){
            data=ByteBuffer.allocate(src.size);
            data.put(buffer).flip();
            info.set(0,src.size,src.presentationTimeUs,0);
        }
    }

    private MeterVideo(File source,File target,BooleanSupplier cancelled)throws IOException{
        this.cancelled=cancelled;
        durationUs=source.length()/2*1_000_000L/RATE;
        if(durationUs<=0||source.length()%2!=0)throw new IOException("Invalid PCM");
        mux=new MediaMuxer(target.getPath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
    }

    static void encode(File source,File target,JSONObject trace,BooleanSupplier cancelled,IntConsumer progress)throws Exception{
        MeterVideo job=new MeterVideo(source,target,cancelled);
        try{
            job.encodeAudio(source);
            if(job.audioTrack<0||job.audio.size()*AAC_SAMPLES*1_000_000L<job.durationUs*RATE)
                throw new IOException("Incomplete AAC output");
            job.encodeVideo(trace,progress);
            if(job.written*1_000_000L<job.durationUs*FPS)throw new IOException("Incomplete AVC output");
            job.audioUntil(job.durationUs);
            // Explicit end timestamps keep short takes and incomplete AAC blocks aligned.
            job.info.set(0,0,job.durationUs,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            ByteBuffer end=ByteBuffer.allocateDirect(1);
            job.mux.writeSampleData(job.audioTrack,end,job.info);
            job.mux.writeSampleData(job.videoTrack,end,job.info);
            job.mux.stop();
        }finally{job.mux.release();}
    }

    private void check()throws IOException{
        if(cancelled.getAsBoolean())throw new InterruptedIOException();
        if(SystemClock.elapsedRealtime()-lastOutput>15000)throw new IOException("Encoder stalled");
    }

    // Keep only compressed AAC while the AVC encoder starts. Write packets in
    // chronological order as video arrives, rather than buffering video frames.
    private void audioUntil(long us){
        while(!audio.isEmpty()&&audio.peek().info.presentationTimeUs<=us){
            Packet packet=audio.remove();
            mux.writeSampleData(audioTrack,packet.data,packet.info);
        }
    }

    private boolean drain(MediaCodec codec,boolean sound,long waitUs)throws IOException{
        while(true){
            check();
            int slot=codec.dequeueOutputBuffer(info,waitUs);
            waitUs=0;
            if(slot==MediaCodec.INFO_TRY_AGAIN_LATER)return false;
            if(slot==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                MediaFormat format=codec.getOutputFormat();
                if(sound){
                    // Android's software AAC-LC codec can emit two priming blocks
                    // stamped as ordinary samples. Exclude them from the replay.
                    int delay=format.getInteger(MediaFormat.KEY_ENCODER_DELAY,0);
                    String name=codec.getName();
                    if(delay<=0&&(name.equals("c2.android.aac.encoder")||name.equals("OMX.google.aac.encoder")))
                        delay=2*AAC_SAMPLES;
                    priming=Math.round(delay/(float)AAC_SAMPLES);
                    format.removeKey(MediaFormat.KEY_ENCODER_DELAY);
                    format.removeKey(MediaFormat.KEY_ENCODER_PADDING);
                    audioTrack=mux.addTrack(format);
                }else{videoTrack=mux.addTrack(format);mux.start();}
            }
            if(slot<0)continue;
            lastOutput=SystemClock.elapsedRealtime();
            try{
                if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                    if(sound){
                        if(audioIndex==0&&info.presentationTimeUs<0)
                            priming=Math.max(priming,Math.round(-info.presentationTimeUs*RATE/(1e6f*AAC_SAMPLES)));
                        info.presentationTimeUs=(audioIndex++-priming)*AAC_SAMPLES*1_000_000L/RATE;
                    }
                    long pts=info.presentationTimeUs;
                    if(pts>=0&&pts<durationUs){
                        ByteBuffer bytes=codec.getOutputBuffer(slot);
                        if(sound)audio.add(new Packet(bytes,info));
                        else{
                            audioUntil(pts);
                            mux.writeSampleData(videoTrack,bytes,info);
                            written++;
                        }
                    }
                }
                if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)return true;
            }finally{codec.releaseOutputBuffer(slot,false);}
        }
    }

    private void encodeAudio(File source)throws IOException{
        MediaFormat format=MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC,RATE,1);
        format.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        format.setInteger(MediaFormat.KEY_BIT_RATE,64000);
        MediaCodec codec=MediaCodec.createEncoderByType(format.getString(MediaFormat.KEY_MIME));
        try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(source)))){
            codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            lastOutput=SystemClock.elapsedRealtime();
            byte[] pcm=new byte[2*AAC_SAMPLES];
            // Push complete blocks through the encoder's lookahead so the last
            // partial block still contains every sample of the original take.
            long pos=0,length=source.length();
            long padded=((length+pcm.length-1)/pcm.length+3)*pcm.length;
            boolean ended=false;
            while(true){
                check();
                if(!ended){
                    int slot=codec.dequeueInputBuffer(5000);
                    if(slot>=0){
                        ByteBuffer buffer=codec.getInputBuffer(slot);
                        int count=(int)Math.min(Math.min(buffer.remaining(),pcm.length),padded-pos);
                        ended=pos==padded;
                        int real=(int)Math.max(0,Math.min(count,length-pos));
                        in.readFully(pcm,0,real);
                        java.util.Arrays.fill(pcm,real,count,(byte)0);
                        buffer.put(pcm,0,count);
                        codec.queueInputBuffer(slot,0,count,pos/2*1_000_000L/RATE,ended?MediaCodec.BUFFER_FLAG_END_OF_STREAM:0);
                        pos+=count;
                    }
                }
                if(drain(codec,true,ended?10000:0))break;
            }
        }finally{codec.release();}
    }

    private void encodeVideo(JSONObject trace,IntConsumer progress)throws Exception{
        MediaFormat format=MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC,WIDTH,HEIGHT);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        format.setInteger(MediaFormat.KEY_FRAME_RATE,FPS);
        format.setInteger(MediaFormat.KEY_BIT_RATE,2800000);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,2);
        MediaCodec codec=MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        Surface surface=null;
        try(MeterScene scene=new MeterScene(trace,durationUs/1e6); MovieSurface output=new MovieSurface()){
            codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            surface=codec.createInputSurface();
            output.open(surface,WIDTH,HEIGHT);
            codec.start();
            lastOutput=SystemClock.elapsedRealtime();
            int previous=-1;
            for(long frame=0;frame*1_000_000L<durationUs*FPS;frame++){
                drain(codec,false,0);
                long ns=frame*1_000_000_000L/FPS;
                output.present(scene.draw(ns/1e9),ns);
                int percent=(int)(ns/(10*durationUs));
                if(percent!=previous){progress.accept(percent);previous=percent;}
            }
            codec.signalEndOfInputStream();
            while(!drain(codec,false,10000))check();
        }finally{
            if(surface!=null)surface.release();
            codec.release();
        }
    }
}
