"""Android SDK + JDK 17 + Rust + Node. No Gradle daemon or external UI dependencies."""
import hashlib, os, platform, shutil, subprocess, urllib.request, zipfile
from pathlib import Path
os.chdir(Path(__file__).resolve().parent)
sdk=Path(os.environ['ANDROID_HOME'])
ndk=Path(os.environ.get('NDK',sdk/'ndk/27.1.12297006'))
host={'Windows':'windows','Linux':'linux','Darwin':'darwin'}[platform.system()]
tool=ndk/f'toolchains/llvm/prebuilt/{host}-x86_64/bin'
bt=sdk/'build-tools/36.0.0'
jar=sdk/'platforms/android-36/android.jar'
b=Path('build')
def run(*args):
    exe=shutil.which(str(args[0]))
    if not exe and host=='windows':
        exe=next((str(args[0])+ext for ext in ('.exe','.bat') if Path(str(args[0])+ext).exists()),None)
    if not exe: raise FileNotFoundError(args[0])
    subprocess.run([exe,*map(str,args[1:])],check=True)
for d in ['assets','classes','dex','lib']:
    if (b/d).exists(): shutil.rmtree(b/d)
    (b/d).mkdir(parents=True)
ort=b/'ort.aar'
if not ort.exists():
    urllib.request.urlretrieve('https://repo.maven.apache.org/maven2/com/microsoft/onnxruntime/onnxruntime-android/1.22.0/onnxruntime-android-1.22.0.aar',ort)
if hashlib.sha256(ort.read_bytes()).hexdigest()!='04a4617a9c797cf49225595e45b5546081cb34c86ac817581141577d3b7dbfe2':
    raise ValueError('Invalid ONNX Runtime archive')
for abi,arch in [('arm64-v8a','aarch64'),('x86_64','x86_64')]:
    target=arch+'-linux-android'
    run('cargo','build','--manifest-path','native/Cargo.toml','--release','--locked','--target',target)
    dest=b/'lib'/abi
    dest.mkdir()
    with zipfile.ZipFile(ort) as aar:
        (dest/'libonnxruntime.so').write_bytes(aar.read(f'jni/{abi}/libonnxruntime.so'))
    run(tool/'clang','--target='+target+'29','-shared','-Wl,-z,max-page-size=16384','-Wl,--gc-sections,--exclude-libs,ALL,--no-undefined','-s','native/bridge.c',f'native/target/{target}/release/libphonalyze_mobile.a','-ldl','-lm','-llog','-o',dest/'libphonalyze.so')
shutil.copytree('ui',b/'assets',dirs_exist_ok=True)
for f in ['music','tempo','pitch','tonality','id3','lyrics']:
    shutil.copyfile('../'+f+'.js',b/f'assets/{f}.js')
run('node','demo.cjs')
run(bt/'aapt2','compile','--dir','res','-o',b/'res.zip')
run(bt/'aapt2','link','-I',jar,'-A',b/'assets','--manifest','AndroidManifest.xml','-o',b/'app.apk',b/'res.zip')
run('javac','-encoding','UTF-8','--release','11','-cp',jar,'-d',b/'classes',*Path('src').glob('*.java'))
run('jar','cf',b/'java.jar','-C',b/'classes','.')
run(bt/'d8','--min-api','29','--lib',jar,'--output',b/'dex',b/'java.jar')
with zipfile.ZipFile(b/'app.apk','a',zipfile.ZIP_DEFLATED) as out:
    for path in [*b.glob('dex/*.dex'),*b.glob('lib/*/*.so')]:
        out.write(path,path.name if path.suffix=='.dex' else path.relative_to(b).as_posix())
run(bt/'zipalign','-f','4',b/'app.apk',b/'aligned.apk')
key=b/'local.jks'
if not key.exists():
    run('keytool','-genkeypair','-keystore',key,'-alias','local','-storepass','android','-keypass','android','-keyalg','RSA','-validity','10000','-dname','CN=Phonalyze Local')
apk=b/'Phonalyze.apk'
run(bt/'apksigner','sign','--ks',key,'--ks-pass','pass:android','--out',apk,b/'aligned.apk')
run(bt/'apksigner','verify','--verbose',apk)
print(apk.resolve())
