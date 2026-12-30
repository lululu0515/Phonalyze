package app.phonalyze;

import android.graphics.*;
import java.util.ArrayList;
import java.util.Locale;
import org.json.*;
import static app.phonalyze.MeterVideo.*;

/** Cached chart with a sample-clock playhead and a live readout. */
final class MeterScene implements AutoCloseable {
    private static final int PINK=0xfff52952, INK=0xff151b2b, MUTED=0xff616b7d;
    private static final int LEFT=148, RIGHT=642, TOP=392, BOTTOM=846;
    private static final String[] NOTES="C C♯ D D♯ E F F♯ G G♯ A A♯ B".split(" ");
    private final Bitmap base=Bitmap.createBitmap(WIDTH,HEIGHT,Bitmap.Config.ARGB_8888);
    private final Bitmap frame=Bitmap.createBitmap(WIDTH,HEIGHT,Bitmap.Config.ARGB_8888);
    private final Canvas canvas=new Canvas(frame);
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final double duration;
    private final double[] times, pitches;
    private final int high;
    private final float row;
    private int cursor;
    private final ArrayList<Label> labels=new ArrayList<>();
    private static final class Label {
        final float x,y;
        final String text;
        Label(float x,float y,String text){this.x=x;this.y=y;this.text=text;}
    }

    MeterScene(JSONObject trace,double seconds)throws JSONException{
        duration=seconds;
        JSONArray bounds=trace.getJSONArray("bounds"),frames=trace.getJSONArray("frames");
        int low=bounds.getInt(0);
        high=bounds.getInt(1);
        row=(BOTTOM-TOP)/(float)(high-low+1);
        times=new double[frames.length()];
        pitches=new double[times.length];
        boolean voiced=false;
        for(int i=0;i<times.length;i++){
            JSONArray pair=frames.getJSONArray(i);
            times[i]=pair.getDouble(0);
            pitches[i]=pair.getDouble(1);
            voiced|=pitches[i]>0;
        }
        Canvas c=new Canvas(base);
        paint.setShader(new LinearGradient(0,0,WIDTH,HEIGHT,
            new int[]{0xffdfeaff,0xfff9f4f9,0xffe2f2fc},null,Shader.TileMode.CLAMP));
        c.drawPaint(paint);
        paint.setShader(null);
        paint.setColor(0x484b96ff);c.drawCircle(655,12,228,paint);
        paint.setColor(0x55ffbdb2);c.drawCircle(40,1060,260,paint);
        for(int i=0;i<5;i++){
            float v=12+8*(2-Math.abs(i-2));
            rect(c,46+i*10,84-v,53+i*10,84+v,4,PINK);
        }
        text(c,"Phonalyze",110,85,38,INK,true);
        text(c,"测音回放",525,85,32,INK,true);
        rect(c,32,158,688,958,40,0x0a344764);
        rect(c,32,150,688,950,40,0xfaffffff);
        text(c,"当前音高",68,204,24,MUTED,false);
        text(c,"音域",442,204,24,MUTED,false);
        String range=trace.getString("range");
        text(c,range,442,271,range.length()>9||!voiced?22:29,INK,true);
        rect(c,68,330,652,332,1,0xffe5e9f1);

        rect(c,64,TOP,656,BOTTOM,12,0xfff7f9fc);
        int tick=1;
        for(int step:new int[]{1,2,5,10,15,20,30,60,120,180}){
            tick=step;
            if(seconds/step<=6)break;
        }
        for(int s=0;s<=seconds;s+=tick){
            float x=x(s);
            text(c,s+"s",x-10,364,19,MUTED,false);
            rect(c,x,TOP,x+1.2f,BOTTOM,0,0x140e1b37);
        }
        for(int n=low;n<=high;n++){
            float y=y(n);
            boolean sharp=NOTES[n%12].length()==2;
            if(sharp)rect(c,LEFT,y-row/2,656,y+row/2,0,0x0d162444);
            rect(c,64,y-row/2,sharp?86:98,y+row/2-1,2,sharp?0xff253249:0xffdfe5ef);
            if(n%12==0)text(c,note(n),105,y,20,MUTED,true);
        }
        if(!voiced){
            text(c,"未检测到稳定音高",264,610,26,MUTED,false);
        }
        Path path=new Path();
        for(int i=0;i<times.length;i++){
            if(pitches[i]==0)continue;
            float x=x(times[i]),y=y(pitches[i]);
            if(i>0&&pitches[i-1]>0&&times[i]-times[i-1]<.12&&Math.abs(pitches[i]-pitches[i-1])<2.6)
                path.lineTo(x,y);
            else path.moveTo(x,y);
        }
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(5);
        paint.setColor(PINK);c.drawPath(path,paint);
        paint.setStyle(Paint.Style.FILL);
        JSONArray segments=trace.getJSONArray("segments");
        for(int i=0;i<segments.length();i++){
            JSONArray segment=segments.getJSONArray(i);
            float x=Math.max(LEFT+31,Math.min(RIGHT-20,x(segment.getDouble(0))));
            float y=Math.max(TOP+19,y(segment.getDouble(1))-30);
            boolean crowded=false;
            for(int j=labels.size()-1;j>=0&&x-labels.get(j).x<70;j--){
                if(Math.abs(labels.get(j).y-y)<40){crowded=true;break;}
            }
            if(!crowded)labels.add(new Label(x,y,segment.getString(2)));
        }
        rect(c,68,891,652,901,5,0xffe6eaf1);
        text(c,"录音时长",46,1010,23,MUTED,false);
        text(c,String.format(Locale.US,"/  %.1f s",duration),518,1010,26,MUTED,false);
    }

    private float x(double t){return LEFT+(float)(t/duration)*(RIGHT-LEFT);}
    private float y(double pitch){return TOP+(high-(float)pitch+.5f)*row;}
    private static String note(int n){return NOTES[n%12]+(n/12-1);}

    private void rect(Canvas c,float left,float top,float right,float bottom,float r,int color){
        paint.setColor(color);c.drawRoundRect(left,top,right,bottom,r,r,paint);
    }

    private void text(Canvas c,String value,float x,float y,float size,int color,boolean bold){
        paint.setColor(color);
        paint.setTypeface(bold?Typeface.DEFAULT_BOLD:Typeface.DEFAULT);
        paint.setTextSize(size);
        c.drawText(value,x,y-(paint.ascent()+paint.descent())/2,paint);
    }

    Bitmap draw(double t){
        canvas.drawBitmap(base,0,0,null);
        while(cursor+1<times.length&&t>=(times[cursor]+times[cursor+1])/2)cursor++;
        double pitch=pitches.length==0?0:pitches[cursor];
        int n=(int)Math.round(pitch);
        String hz=pitch==0?"— Hz":String.format(Locale.US,"%.1f Hz",440*Math.pow(2,(pitch-69)/12));
        long cents=Math.round((pitch-n)*100);
        text(canvas,n==0?"—":note(n),66,268,74,PINK,true);
        text(canvas,hz,244,248,29,INK,true);
        text(canvas,n==0?"— ct":(cents>=0?"+":"")+cents+" ct",244,291,24,MUTED,false);
        float x=x(t);
        rect(canvas,x-1.5f,TOP,x+1.5f,BOTTOM,1,INK);
        if(pitch>0){
            float y=y(pitch);
            rect(canvas,LEFT,y(n)-row/2,656,y(n)+row/2,0,0x18ff2d55);
            rect(canvas,64,y(n)-row/2,NOTES[n%12].length()==2?86:98,y(n)+row/2-1,2,PINK);
            rect(canvas,100,y(n)-13,LEFT,y(n)+13,2,0xfff7f9fc);
            text(canvas,note(n),104,y(n),20,PINK,true);
            paint.setColor(Color.WHITE);canvas.drawCircle(x,y,14,paint);
            paint.setColor(PINK);canvas.drawCircle(x,y,10,paint);
        }
        // Keep the playhead behind text, and keep nearby labels clear of the dot.
        for(Label label:labels){
            if(pitch>0&&Math.abs(x-label.x)<46&&Math.abs(y(pitch)-label.y)<29)continue;
            rect(canvas,label.x-31,label.y-17,label.x+31,label.y+17,12,0xffffffff);
            text(canvas,label.text,label.x-(label.text.length()==2?13:19),label.y,21,PINK,true);
        }
        float end=68+(float)(t/duration)*584;
        rect(canvas,68,891,end,901,5,PINK);
        paint.setColor(PINK);canvas.drawCircle(end,896,10,paint);
        text(canvas,String.format(Locale.US,"%.1f",t),412,1010,29,INK,true);
        return frame;
    }

    @Override public void close(){frame.recycle();base.recycle();}
}
