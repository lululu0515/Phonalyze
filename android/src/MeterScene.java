package app.phonalyze;

import android.graphics.*;
import java.util.Arrays;
import java.util.Locale;
import org.json.*;
import static app.phonalyze.MeterVideo.*;

/** Cached chart with a sample-clock playhead and a live readout. */
final class MeterScene implements AutoCloseable {
    private static final int PINK=0xfff52952, INK=0xff151b2b, MUTED=0xff616b7d;
    private static final int LEFT=154, RIGHT=648, TOP=392, BOTTOM=846;
    private static final String[] NOTES="C C♯ D D♯ E F F♯ G G♯ A A♯ B".split(" ");
    private final Bitmap base=Bitmap.createBitmap(WIDTH,HEIGHT,Bitmap.Config.ARGB_8888);
    private final Bitmap frame=Bitmap.createBitmap(WIDTH,HEIGHT,Bitmap.Config.ARGB_8888);
    private final Canvas canvas=new Canvas(frame);
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final double duration;
    private final double[] times, pitches;
    private final Page[] pages;
    private final boolean voiced;
    private float row;
    private int cursor, pageIndex;
    private Page page;
    // Page geometry and collision-free note positions come from meter-chart.js.
    private static final class Page {
        final double start,span;
        final int low,high;
        final Label[] labels;
        Page(JSONArray data)throws JSONException{
            start=data.getDouble(0);
            span=data.getDouble(1);
            low=data.getInt(2);
            high=data.getInt(3);
            if(start<0||span<=0||high<low||high-low>160)throw new JSONException("Invalid replay page");
            JSONArray list=data.getJSONArray(4);
            labels=new Label[list.length()];
            for(int i=0;i<labels.length;i++){
                JSONArray item=list.getJSONArray(i);
                labels[i]=new Label(LEFT+(float)item.getDouble(0),TOP+(float)item.getDouble(1),item.getString(2));
            }
        }
    }
    private static final class Label {
        final float x,y;
        final String text;
        Label(float x,float y,String text){this.x=x;this.y=y;this.text=text;}
    }

    MeterScene(JSONObject trace,double seconds)throws JSONException{
        duration=seconds;
        JSONArray list=trace.getJSONArray("pages"),frames=trace.getJSONArray("frames");
        if(list.length()==0)throw new JSONException("Missing replay pages");
        pages=new Page[list.length()];
        for(int i=0;i<pages.length;i++)pages[i]=new Page(list.getJSONArray(i));
        times=new double[frames.length()];
        pitches=new double[times.length];
        boolean hasPitch=false;
        for(int i=0;i<times.length;i++){
            JSONArray pair=frames.getJSONArray(i);
            times[i]=pair.getDouble(0);
            pitches[i]=pair.getDouble(1);
            hasPitch|=pitches[i]>0;
        }
        voiced=hasPitch;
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

        rect(c,68,891,652,901,5,0xffe6eaf1);
        text(c,"录音时长",46,1010,23,MUTED,false);
        text(c,String.format(Locale.US,"/  %.1f s",duration),518,1010,26,MUTED,false);
        paintPage();
    }

    // Rebuild the static backing only at a page boundary, not at video frame rate.
    private void paintPage(){
        page=pages[pageIndex];
        row=(BOTTOM-TOP)/(float)(page.high-page.low+1);
        Canvas c=new Canvas(base);
        rect(c,54,337,676,870,0,Color.WHITE);
        rect(c,64,TOP,656,BOTTOM,12,0xfff7f9fc);
        double tick=5;
        for(double step:new double[]{.05,.1,.2,.5,1,2,5}){
            if(step*(RIGHT-LEFT)/page.span>=86){tick=step;break;}
        }
        for(int i=(int)Math.ceil((page.start-1e-7)/tick);i*tick<=page.start+page.span+1e-7;i++){
            double seconds=i*tick;
            float x=x(seconds);
            String stamp=String.format(Locale.US,tick<.1?"%.2fs":tick<1?"%.1fs":"%.0fs",seconds);
            paint.setTextAlign(Paint.Align.CENTER);
            text(c,stamp,x,364,19,MUTED,false);
            paint.setTextAlign(Paint.Align.LEFT);
            rect(c,x,TOP,x+1.2f,BOTTOM,0,0x140e1b37);
        }
        for(int n=page.low;n<=page.high;n++){
            float y=y(n);
            boolean sharp=NOTES[Math.floorMod(n,12)].length()==2;
            if(sharp)rect(c,LEFT,y-row/2,656,y+row/2,0,0x0d162444);
            rect(c,64,y-row/2,sharp?86:98,y+row/2-1,2,sharp?0xff253249:0xffdfe5ef);
        }
        if(!voiced)text(c,"未检测到稳定音高",264,610,26,MUTED,false);
        Path path=new Path();
        int at=Arrays.binarySearch(times,page.start);
        int first=Math.max(0,(at>=0?at:-at-1)-1);
        for(int i=first;i<times.length;i++){
            if(pitches[i]>0){
                float x=x(times[i]),y=y(pitches[i]);
                if(i>first&&pitches[i-1]>0&&times[i]-times[i-1]<.12&&Math.abs(pitches[i]-pitches[i-1])<2.6)
                    path.lineTo(x,y);
                else path.moveTo(x,y);
            }
            if(times[i]>=page.start+page.span)break;
        }
        c.save();
        c.clipRect(LEFT,TOP,RIGHT,BOTTOM);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(5);
        paint.setColor(PINK);c.drawPath(path,paint);
        paint.setStyle(Paint.Style.FILL);
        c.restore();
    }

    private float x(double t){return LEFT+(float)((t-page.start)/page.span)*(RIGHT-LEFT);}
    private float y(double pitch){return TOP+(page.high-(float)pitch+.5f)*row;}
    private static String note(int n){return NOTES[Math.floorMod(n,12)]+(Math.floorDiv(n,12)-1);}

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
        // The encoder requests frames in time order. Turn at the overlap midpoint.
        while(pageIndex+1<pages.length&&t>=(page.start+page.span+pages[pageIndex+1].start)/2){
            pageIndex++;
            paintPage();
        }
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
        float dotY=Math.max(TOP,Math.min(BOTTOM,y(pitch)));
        float keyY=Math.max(TOP+11,Math.min(BOTTOM-11,y(n)));
        float lastKey=-Float.MAX_VALUE;
        for(int m=page.low;m<=page.high;m++){
            float y=y(m);
            if(m%12==0&&(n==0||Math.abs(y-keyY)>=27)&&Math.abs(y-lastKey)>=27){
                text(canvas,note(m),103,y,20,MUTED,true);
                lastKey=y;
            }
        }
        if(pitch>0){
            float top=Math.max(TOP,Math.min(BOTTOM-row,y(n)-row/2));
            rect(canvas,LEFT,top,656,top+row,0,0x18ff2d55);
            rect(canvas,64,top,NOTES[n%12].length()==2?86:98,top+row-1,2,PINK);
            text(canvas,note(n),103,keyY,20,PINK,true);
            paint.setColor(Color.WHITE);canvas.drawCircle(x,dotY,14,paint);
            paint.setColor(PINK);canvas.drawCircle(x,dotY,10,paint);
        }
        // Keep the playhead behind text, and keep nearby labels clear of the dot.
        for(Label label:page.labels){
            if(pitch>0&&Math.abs(x-label.x)<47&&Math.abs(dotY-label.y)<32)continue;
            rect(canvas,label.x-31,label.y-17,label.x+31,label.y+17,12,0xffffffff);
            paint.setTextAlign(Paint.Align.CENTER);
            text(canvas,label.text,label.x,label.y,21,PINK,true);
            paint.setTextAlign(Paint.Align.LEFT);
        }
        float end=68+(float)(t/duration)*584;
        rect(canvas,68,891,end,901,5,PINK);
        paint.setColor(PINK);canvas.drawCircle(end,896,10,paint);
        text(canvas,String.format(Locale.US,"%.1f",t),412,1010,29,INK,true);
        return frame;
    }

    @Override public void close(){frame.recycle();base.recycle();}
}
