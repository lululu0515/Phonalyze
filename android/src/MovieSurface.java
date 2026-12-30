package app.phonalyze;

import android.graphics.Bitmap;
import android.opengl.*;
import android.view.Surface;
import java.io.IOException;
import java.nio.*;
import static android.opengl.EGL14.*;
import static android.opengl.GLES20.*;

/** Transfer a Canvas bitmap to an encoder surface with an explicit media timestamp. */
final class MovieSurface implements AutoCloseable {
    private EGLDisplay display=EGL_NO_DISPLAY;
    private EGLContext context=EGL_NO_CONTEXT;
    private EGLSurface window=EGL_NO_SURFACE;
    private final FloatBuffer quad=ByteBuffer.allocateDirect(8*4).order(ByteOrder.nativeOrder()).asFloatBuffer();
    private static final int EGL_RECORDABLE_ANDROID=0x3142;

    private static int shader(int type,String source)throws IOException{
        int id=glCreateShader(type);
        glShaderSource(id,source);
        glCompileShader(id);
        int[] ok=new int[1];
        glGetShaderiv(id,GL_COMPILE_STATUS,ok,0);
        if(ok[0]==0)throw new IOException(glGetShaderInfoLog(id));
        return id;
    }

    void open(Surface surface,int width,int height)throws IOException{
        display=eglGetDisplay(EGL_DEFAULT_DISPLAY);
        int[] result=new int[1];
        EGLConfig[] configs=new EGLConfig[1];
        int[] attrs={EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_SURFACE_TYPE,EGL_WINDOW_BIT,
                     EGL_RENDERABLE_TYPE,EGL_OPENGL_ES2_BIT,EGL_RECORDABLE_ANDROID,1,EGL_NONE};
        if(!eglInitialize(display,null,0,null,0)||!eglChooseConfig(display,attrs,0,configs,0,1,result,0)||result[0]==0)
            throw new IOException("No recordable EGL configuration");
        context=eglCreateContext(display,configs[0],EGL_NO_CONTEXT,new int[]{EGL_CONTEXT_CLIENT_VERSION,2,EGL_NONE},0);
        window=eglCreateWindowSurface(display,configs[0],surface,new int[]{EGL_NONE},0);
        if(context==EGL_NO_CONTEXT||window==EGL_NO_SURFACE||!eglMakeCurrent(display,window,window,context))
            throw new IOException("Cannot bind video surface: "+eglGetError());

        int program=glCreateProgram();
        glAttachShader(program,shader(GL_VERTEX_SHADER,"attribute vec2 p; varying vec2 uv; void main(){"
            +"gl_Position=vec4(p,0.,1.);uv=vec2(p.x,-p.y)*0.5+0.5;}"));
        glAttachShader(program,shader(GL_FRAGMENT_SHADER,"precision mediump float; varying vec2 uv;"
            +"uniform sampler2D image; void main(){gl_FragColor=texture2D(image,uv);}"));
        glLinkProgram(program);
        glGetProgramiv(program,GL_LINK_STATUS,result,0);
        if(result[0]==0)throw new IOException(glGetProgramInfoLog(program));
        glUseProgram(program);
        glViewport(0,0,width,height);
        int position=glGetAttribLocation(program,"p");
        quad.put(new float[]{-1,-1,1,-1,-1,1,1,1}).rewind();
        glEnableVertexAttribArray(position);
        glVertexAttribPointer(position,2,GL_FLOAT,false,0,quad);
        glGenTextures(1,result,0);
        glBindTexture(GL_TEXTURE_2D,result[0]);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE);
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,width,height,0,GL_RGBA,GL_UNSIGNED_BYTE,null);
    }

    void present(Bitmap image,long ns)throws IOException{
        GLUtils.texSubImage2D(GL_TEXTURE_2D,0,0,0,image);
        if(glGetError()!=GL_NO_ERROR)throw new IOException("Video texture upload failed");
        glDrawArrays(GL_TRIANGLE_STRIP,0,4);
        if(!EGLExt.eglPresentationTimeANDROID(display,window,ns)||!eglSwapBuffers(display,window))
            throw new IOException("Video frame submission failed: "+eglGetError());
    }

    @Override public void close(){
        if(display==EGL_NO_DISPLAY)return;
        eglMakeCurrent(display,EGL_NO_SURFACE,EGL_NO_SURFACE,EGL_NO_CONTEXT);
        if(window!=EGL_NO_SURFACE)eglDestroySurface(display,window);
        if(context!=EGL_NO_CONTEXT)eglDestroyContext(display,context);
        eglTerminate(display);
        eglReleaseThread();
    }
}
