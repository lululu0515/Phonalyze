package app.phonalyze;
import android.app.*;
import android.content.*;
import android.os.*;
import android.media.*;
import android.media.session.*;
import java.io.File;

public class Player extends Service {
    final class Link extends Binder { Player instance(){return Player.this;} }
    private MediaPlayer audio;
    private MediaSession session;
    private AudioFocusRequest focus;
    private String title="",key="";
    private boolean foreground;
    private float speed=1,pitch=1;
    private int a=-1,b=-1;
    private int seeking=-1;
    private long seekAt;
    private Runnable stopCapture;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private final Runnable loop=new Runnable(){
        public void run(){
            if(audio!=null&&audio.isPlaying()&&a>=0&&b>a){
                if(pos()>=b)seek(a);
                timer.postDelayed(this,35);
            }
        }
    };
    @Override public IBinder onBind(Intent i){return new Link();}
    @Override public void onCreate(){
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("audio","歌曲播放",NotificationManager.IMPORTANCE_LOW));
        session=new MediaSession(this,"Phonalyze");
        session.setCallback(new MediaSession.Callback(){
            public void onPlay(){play();}
            public void onPause(){pause();}
            public void onSeekTo(long t){seek((int)t);}
            public void onStop(){pause();}
        });
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setOnAudioFocusChangeListener(state->{if(state<0)pause();}).build();
    }
    public int onStartCommand(Intent i,int flags,int id){
        if(i!=null && "toggle".equals(i.getAction())){if(playing())pause();else play();}
        else if(playing())notifyState();
        else stopSelf(id);
        return START_NOT_STICKY;
    }
    boolean playing(){return audio!=null&&audio.isPlaying();}
    int pos(){
        if(audio==null)return 0;
        // A freshly queued seek is not yet reflected by getCurrentPosition().
        // Do not jump back to the previous point between two bridge polls.
        if(seeking>=0&&SystemClock.elapsedRealtime()-seekAt<500)return seeking;
        return audio.getCurrentPosition();
    }
    private void releaseTrack(){
        stopCaptureIfActive();
        timer.removeCallbacks(loop);
        if(audio!=null){audio.release();audio=null;}
        key="";seeking=-1;
        getSystemService(AudioManager.class).abandonAudioFocusRequest(focus);
        if(foreground){stopForeground(STOP_FOREGROUND_REMOVE);foreground=false;stopSelf();}
        session.setActive(false);
        getSystemService(NotificationManager.class).cancel(31);
    }
    void open(String id,String stem,String label,int ms,boolean run)throws Exception{
        if(!stem.matches("mix|voice|back"))throw new IllegalArgumentException();
        if(!run&&playing())pause();
        String next=id+"/"+stem;
        if(!next.equals(key)){
            MediaPlayer m=new MediaPlayer();
            try{
                m.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);
                m.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build());
                m.setDataSource(new File(Engine.dir(this,id),stem+".wav").getPath());
                m.prepare();
            }catch(Exception e){
                // A failed switch to an unavailable stem must not leave the
                // previous source playing under the newly selected label.
                m.release();releaseTrack();throw e;
            }
            if(audio!=null)audio.release();
            audio=m;key=next;title=label;seeking=-1;
            m.setOnErrorListener((x,what,extra)->{if(x==audio)releaseTrack();return true;});
            m.setOnSeekCompleteListener(x->{
                if(x!=audio)return;
                if(seeking>=0&&Math.abs(x.getCurrentPosition()-seeking)<200)seeking=-1;
                if(session.isActive())publishPosition();
            });
            m.setOnCompletionListener(x->{
                if(x!=audio)return;
                if(stopCapture==null&&a>=0&&b>a){seek(a);play();}else pause();
            });
            session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,title)
                .putLong(MediaMetadata.METADATA_KEY_DURATION,m.getDuration()).build());
        }
        seek(ms);
        if(run)play();
        else if(session.isActive())notifyState();
    }
    void seek(int ms){
        if(audio==null)return;
        seeking=Math.max(0,Math.min(ms,audio.getDuration()));
        seekAt=SystemClock.elapsedRealtime();
        audio.seekTo(seeking,MediaPlayer.SEEK_CLOSEST);
    }
    void range(int x,int y){a=x;b=y;timer.removeCallbacks(loop);timer.post(loop);}
    void params(float s,float p){
        speed=Math.max(.5f,Math.min(1.5f,s));pitch=Math.max(.5f,Math.min(2f,p));
        if(playing())apply();
        if(session.isActive())publishPosition();
    }
    void apply(){
        audio.setPlaybackParams(new PlaybackParams().setSpeed(speed).setPitch(pitch).setAudioFallbackMode(PlaybackParams.AUDIO_FALLBACK_MODE_DEFAULT));
    }
    void play(){
        if(audio==null)return;
        try{
            if(getSystemService(AudioManager.class).requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED)return;
            if(pos()>=audio.getDuration()-25)seek(a>=0&&b>a?a:0);
            audio.start();apply();
            if(!foreground)startForegroundService(new Intent(this,Player.class));
            session.setActive(true);notifyState();range(a,b);
        }catch(Exception e){pause();}
    }
    boolean startTake(String song,int start,Runnable onStop){
        if(audio==null||!key.startsWith(song+"/"))return false;
        range(-1,-1);
        if(Math.abs(pos()-start)>10)seek(start);
        play();
        if(!playing())return false;
        stopCapture=onStop;
        return true;
    }
    private void stopCaptureIfActive(){
        Runnable stop=stopCapture;
        stopCapture=null;
        if(stop!=null)stop.run();
    }
    void finishTake(){
        if(stopCapture!=null)pause();
    }
    void pause(){
        stopCaptureIfActive();
        if(playing())audio.pause();
        timer.removeCallbacks(loop);
        getSystemService(AudioManager.class).abandonAudioFocusRequest(focus);
        if(foreground){notifyState();stopForeground(STOP_FOREGROUND_DETACH);foreground=false;stopSelf();}
    }
    private void publishPosition(){
        boolean run=playing();
        session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY_PAUSE|PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_PLAY|PlaybackState.ACTION_SEEK_TO)
            .setState(run?PlaybackState.STATE_PLAYING:PlaybackState.STATE_PAUSED,pos(),speed).build());
    }
    private void notifyState(){
        boolean run=playing();
        publishPosition();
        PendingIntent toggle=PendingIntent.getService(this,0,new Intent(this,Player.class).setAction("toggle"),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(this,"audio").setContentTitle(title).setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(run).setContentIntent(open).setOnlyAlertOnce(true)
            .addAction(run?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play,run?"暂停":"播放",toggle)
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0)).build();
        if(run){startForeground(31,n);foreground=true;}
        else getSystemService(NotificationManager.class).notify(31,n);
    }
    @Override public void onDestroy(){
        releaseTrack();session.release();super.onDestroy();
    }
}
