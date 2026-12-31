mod embedded;
#[path = "../../../src/chroma.rs"]
mod chroma;
#[path = "../../../src/mdx.rs"]
pub mod mdx;
#[path = "../../../src/pitch.rs"]
pub mod pitch;
#[path = "../../../src/separate.rs"]
pub mod separate;

use std::{
    ffi::{c_char, CStr, CString},
    fs::File,
    io::{BufReader, BufWriter, Read, Write},
    path::Path,
    sync::atomic::{AtomicBool, AtomicU32, Ordering},
};
static STOP: AtomicBool = AtomicBool::new(false);
static PERCENT: AtomicU32 = AtomicU32::new(0);
#[no_mangle]
pub extern "C" fn halt(v: i32) {
    STOP.store(v != 0, Ordering::Relaxed);
    PERCENT.store(0, Ordering::Relaxed);
}
#[no_mangle]
pub extern "C" fn percent() -> u32 {
    PERCENT.load(Ordering::Relaxed)
}
fn report(v: f32) -> bool {
    PERCENT.store((100. * v) as u32, Ordering::Relaxed);
    !STOP.load(Ordering::Relaxed)
}
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn write_wav(path: &Path, rate: u32, len: usize, samples: impl Iterator<Item = f32>) -> Result<()> {
    let mut out = BufWriter::new(File::create(path)?);
    let size = (len * 2) as u32;
    out.write_all(b"RIFF")?;
    out.write_all(&(size + 36).to_le_bytes())?;
    out.write_all(b"WAVEfmt \x10\0\0\0\x01\0\x01\0")?;
    out.write_all(&rate.to_le_bytes())?;
    out.write_all(&(rate * 2).to_le_bytes())?;
    out.write_all(b"\x02\0\x10\0data")?;
    out.write_all(&size.to_le_bytes())?;
    for s in samples {
        out.write_all(&((s * 32767.).round() as i16).to_le_bytes())?;
    }
    out.flush()?;
    Ok(())
}
// Read interleaved decoder output in one-second chunks. Windowed sinc resampling
// avoids holding another full-resolution copy and rejects out-of-band energy.
fn read_pcm(path: &Path, src: usize, ch: usize, rate: usize) -> Result<(Vec<f32>, Vec<f32>)> {
    if !(8000..=96000).contains(&src) || !(1..=2).contains(&ch) {
        return Err("需要单声道或立体声音频，8–96 kHz".into());
    }
    let file = File::open(path)?;
    let n = file.metadata()?.len() as usize / (ch * 2);
    if n < src / 4 || n > src * 480 {
        return Err("请使用 0.25 秒至 8 分钟的音频".into());
    }
    let mut input = BufReader::new(file);
    let mut left = Vec::with_capacity(n * rate / src);
    let mut right = Vec::with_capacity(left.capacity());
    let mut data = vec![0u8; src * 2 * ch];
    let mut pending = Vec::new();
    let mut base = 0;
    let fc = (rate as f32 / src as f32).min(1.) * 0.94;
    let kernels: Vec<_> = (0..256)
        .map(|i| {
            let mut h = [0f32; 32];
            for (j, t) in h.iter_mut().enumerate() {
                let x = j as f32 - 15. - i as f32 / 256.;
                let p = std::f32::consts::PI * x;
                *t = if p.abs() < 1e-6 {
                    fc
                } else {
                    (p * fc).sin() / p
                } * (0.5 + 0.5 * (p / 16.).cos());
            }
            let sum = h.iter().sum::<f32>();
            for t in &mut h {
                *t /= sum
            }
            h
        })
        .collect();
    for offset in (0..n).step_by(src) {
        let size = (n - offset).min(src);
        input.read_exact(&mut data[..size * ch * 2])?;
        for f in data[..size * ch * 2].chunks_exact(ch * 2) {
            let s = |i| i16::from_le_bytes([f[i], f[i + 1]]) as f32 / 32768.;
            pending.push((s(0), s((ch - 1) * 2)));
        }
        while left.len() < n * rate / src {
            let pos = left.len() * src;
            let k = pos / rate;
            if k + 16 >= offset + size && offset + size < n {
                break;
            }
            let (mut l, mut r) = (0., 0.);
            for (j, h) in kernels[pos % rate * 256 / rate].iter().enumerate() {
                let (a, b) = pending[(k + j).saturating_sub(15).min(n - 1) - base];
                l += a * h;
                r += b * h;
            }
            left.push(l);
            right.push(r);
        }
        let keep = (left.len() * src / rate).saturating_sub(16);
        pending.drain(..keep - base);
        base = keep;
        if !report(0.08 * offset as f32 / n as f32) {
            return Err("已取消".into());
        }
    }
    Ok((left, right))
}
fn process(dir: &Path, src: usize, ch: usize, mode: i32) -> Result<()> {
    embedded::collect(dir, || STOP.load(Ordering::Relaxed));
    let rate = if mode == 2 { 44100 } else { 22050 };
    let (l, r) = read_pcm(&dir.join("data.pcm"), src, ch, rate as usize)?;
    let n = l.len();
    let mix = || l.iter().zip(&r).map(|(a, b)| (a + b) * 0.5);
    write_wav(&dir.join("mix.wav"), rate, n, mix())?;
    let mut progress = |p| report(0.08 + 0.63 * p);
    let voice = match mode {
        0 => mix().collect(),
        1 => separate::separate(&l, &r, rate, &mut progress)?,
        2 => {
            let result = mdx::separate(dir.parent().unwrap(), &l, &r, &mut progress);
            mdx::release_session();
            result?
        }
        _ => return Err("分析模式无效".into()),
    };
    let mut update = |p| report(0.71 + 0.24 * p);
    let frames = if mode == 0 {
        pitch::analyze(&voice, rate, &mut update)?
    } else {
        write_wav(&dir.join("voice.wav"), rate, n, voice.iter().copied())?;
        write_wav(
            &dir.join("back.wav"),
            rate,
            n,
            mix().zip(&voice).map(|(x, y)| x - y),
        )?;
        pitch::vocals(&voice, &l, &r, rate, &mut update)?
    };
    let chroma = chroma::extract(&l, &r, rate, &mut |p| report(0.95 + p * 0.05))?;
    let mut data = BufWriter::new(File::create(dir.join("pitch.json"))?);
    serde_json::to_writer(
        &mut data,
        &serde_json::json!({"frames":frames,"duration":n as f64/rate as f64,"hop":pitch::HOP,"chroma":chroma,"mode":mode}),
    )?;
    data.flush()?;
    // Preserve transient energy for the shared tempo detector at a lower rate.
    let mut env = BufWriter::new(File::create(dir.join("tempo.bin"))?);
    for x in mix().step_by((rate / 4410) as usize) {
        env.write_all(&x.to_le_bytes())?;
    }
    env.flush()?;
    Ok(())
}
/// # Safety
/// path points to a NUL-terminated private directory owned by the caller.
#[no_mangle]
pub unsafe extern "C" fn analyze_file(
    path: *const c_char,
    src: i32,
    ch: i32,
    mode: i32,
) -> *mut c_char {
    let res = std::panic::catch_unwind(|| {
        let path = CStr::from_ptr(path).to_string_lossy();
        process(Path::new(path.as_ref()), src as usize, ch as usize, mode)
            .err()
            .map(|e| e.to_string())
            .unwrap_or_default()
    })
    .unwrap_or_else(|_| "分析异常，请尝试快速分离".into());
    CString::new(res.replace('\0', " ")).unwrap().into_raw()
}
/// # Safety
/// ptr is the result of analyze_file and freed exactly once.
#[no_mangle]
pub unsafe extern "C" fn free_result(ptr: *mut c_char) {
    drop(CString::from_raw(ptr));
}

