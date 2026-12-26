//! Local inference for UVR MDX-Net Voc_FT. Only the explicit install action
//! downloads a model. Analysis uses the verified local file and bundled runtime.
use ort::{session::Session, value::Tensor};
use rustfft::{num_complex::Complex32, FftPlanner};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    f32::consts::TAU,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicI32, AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::Duration,
};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GpuAdapter {
    pub id: i32,
    pub name: String,
    pub vendor_id: u32,
    pub vram_mb: u64,
    pub discrete: bool,
}

/// -2 = automatic, -1 = CPU only. Windows uses nonnegative DXGI indices.
/// On macOS, 0 allows CPU + GPU and 1 allows CPU + Neural Engine.
static DEVICE_PREF: AtomicI32 = AtomicI32::new(-2);
static LAST_BACKEND: OnceLock<Mutex<String>> = OnceLock::new();
static ORT_INIT: OnceLock<Result<(), String>> = OnceLock::new();
static SESSION_CACHE: OnceLock<Mutex<Option<CachedSession>>> = OnceLock::new();
static CACHE_GEN: AtomicU64 = AtomicU64::new(0);

const SESSION_IDLE_SECS: u64 = 180;
const ACCELERATOR: &str = if cfg!(target_os = "macos") {
    "Core ML"
} else {
    "GPU"
};

struct CachedSession {
    path: PathBuf,
    len: u64,
    device_pref: i32,
    backend: String,
    accelerated: bool,
    session: Session,
}

fn session_cache() -> &'static Mutex<Option<CachedSession>> {
    SESSION_CACHE.get_or_init(|| Mutex::new(None))
}

/// Releases the cached ONNX Runtime session immediately to free RAM and GPU VRAM.
pub fn release_session() {
    CACHE_GEN.fetch_add(1, Ordering::AcqRel);
    let dropped = session_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    drop(dropped);
}

fn schedule_idle_release(gen: u64) {
    let _ = thread::Builder::new()
        .name("mdx-idle-release".into())
        .spawn(move || {
            thread::sleep(Duration::from_secs(SESSION_IDLE_SECS));
            if CACHE_GEN.load(Ordering::Acquire) == gen {
                let mut guard = session_cache().lock().unwrap_or_else(|e| e.into_inner());
                if CACHE_GEN.load(Ordering::Acquire) == gen {
                    drop(guard.take());
                }
            }
        });
}

pub fn set_device_pref(pref: i32) {
    #[cfg(target_os = "macos")]
    let clean = if (-2..=1).contains(&pref) { pref } else { -2 };
    #[cfg(not(target_os = "macos"))]
    let clean = if pref < -1 { -2 } else { pref };
    // WebView must never wait for inference. The next job validates the cache key.
    DEVICE_PREF.store(clean, Ordering::Release);
}

pub fn device_pref() -> i32 {
    DEVICE_PREF.load(Ordering::Acquire)
}

fn set_last_backend(label: String) {
    let cell = LAST_BACKEND.get_or_init(|| Mutex::new(String::new()));
    *cell.lock().unwrap_or_else(|e| e.into_inner()) = label;
}

pub fn last_backend() -> String {
    LAST_BACKEND
        .get_or_init(|| Mutex::new(String::new()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

pub fn pick_gpu_order(gpus: &[GpuAdapter]) -> Vec<GpuAdapter> {
    let vendor_rank = |vid: u32| match vid {
        0x10DE | 0x1002 => 2u8, // NVIDIA / AMD
        0x8086 => 1u8,          // Intel
        _ => 0u8,
    };
    let mut list = gpus.to_vec();
    list.sort_by(|a, b| {
        b.vram_mb
            .cmp(&a.vram_mb)
            .then_with(|| vendor_rank(b.vendor_id).cmp(&vendor_rank(a.vendor_id)))
            .then_with(|| a.id.cmp(&b.id))
    });
    list
}

#[cfg(any(windows, test))]
type GpuKey = (u32, u32, u32, u32, u64, String);

/// Collapses duplicate DXGI entries that share the same hardware signature
/// (Windows indirect/virtual display drivers allocate distinct LUIDs while
/// mirroring the underlying render GPU).
#[cfg(any(windows, test))]
fn dedup_gpus(entries: Vec<(GpuKey, GpuAdapter)>) -> Vec<GpuAdapter> {
    let mut seen = Vec::<GpuKey>::new();
    let mut out = Vec::new();
    for (key, gpu) in entries {
        if !seen.contains(&key) {
            seen.push(key);
            out.push(gpu);
        }
    }
    out
}

#[cfg(windows)]
pub fn list_gpus() -> Vec<GpuAdapter> {
    use std::ffi::c_void;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }
    #[repr(C)]
    struct DxgiAdapterDesc1 {
        description: [u16; 128],
        vendor_id: u32,
        device_id: u32,
        sub_sys_id: u32,
        revision: u32,
        dedicated_video_memory: usize,
        dedicated_system_memory: usize,
        shared_system_memory: usize,
        adapter_luid: [u32; 2],
        flags: u32,
    }
    #[link(name = "dxgi")]
    extern "system" {
        fn CreateDXGIFactory1(riid: *const Guid, factory: *mut *mut c_void) -> i32;
    }
    type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
    type EnumAdapters1Fn = unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32;
    type GetDesc1Fn = unsafe extern "system" fn(*mut c_void, *mut DxgiAdapterDesc1) -> i32;

    const IID_IDXGIFACTORY1: Guid = Guid {
        data1: 0x770a_ae78,
        data2: 0xf26f,
        data3: 0x4dba,
        data4: [0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1, 0xb3, 0x87],
    };
    const DXGI_ADAPTER_FLAG_SOFTWARE: u32 = 2;

    let mut entries = Vec::new();
    // SAFETY: Standard Windows DXGI COM enumeration; every acquired interface is released.
    unsafe {
        let mut factory: *mut c_void = std::ptr::null_mut();
        if CreateDXGIFactory1(&IID_IDXGIFACTORY1, &mut factory) != 0 || factory.is_null() {
            return Vec::new();
        }
        let fvtable = *(factory as *const *const usize);
        let enum_adapters1: EnumAdapters1Fn = std::mem::transmute(*fvtable.add(12));
        let release_factory: ReleaseFn = std::mem::transmute(*fvtable.add(2));

        for idx in 0..32u32 {
            let mut adapter: *mut c_void = std::ptr::null_mut();
            if enum_adapters1(factory, idx, &mut adapter) != 0 || adapter.is_null() {
                break;
            }
            let avtable = *(adapter as *const *const usize);
            let get_desc1: GetDesc1Fn = std::mem::transmute(*avtable.add(10));
            let release_adapter: ReleaseFn = std::mem::transmute(*avtable.add(2));
            let mut desc = std::mem::zeroed::<DxgiAdapterDesc1>();
            if get_desc1(adapter, &mut desc) == 0 {
                let len = desc
                    .description
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(desc.description.len());
                let name = String::from_utf16_lossy(&desc.description[..len])
                    .trim()
                    .to_owned();
                let vram_mb = (desc.dedicated_video_memory as u64) / (1024 * 1024);
                let is_sw =
                    (desc.flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0 || desc.vendor_id == 0x1414;
                let lower = name.to_ascii_lowercase();
                let is_virtual = vram_mb == 0
                    && (lower.contains("virtual")
                        || lower.contains("parsec")
                        || lower.contains("oray")
                        || lower.contains("mumu")
                        || lower.contains("remote")
                        || lower.contains("basic render"));
                if !is_sw && !is_virtual && !name.is_empty() {
                    let key = (
                        desc.vendor_id,
                        desc.device_id,
                        desc.sub_sys_id,
                        desc.revision,
                        vram_mb,
                        name.clone(),
                    );
                    entries.push((
                        key,
                        GpuAdapter {
                            id: idx as i32,
                            name,
                            vendor_id: desc.vendor_id,
                            vram_mb,
                            discrete: vram_mb >= 1024,
                        },
                    ));
                }
            }
            release_adapter(adapter);
        }
        release_factory(factory);
    }
    dedup_gpus(entries)
}

#[cfg(not(windows))]
pub fn list_gpus() -> Vec<GpuAdapter> {
    Vec::new()
}

fn ensure_ort_init(dll: &Path) -> Result<(), String> {
    let key = dll.to_string_lossy().into_owned();
    ORT_INIT
        .get_or_init(|| ort::init_from(key).commit().map(|_| ()).map_err(ort_error))
        .clone()
}

fn short_err(msg: &str) -> String {
    let trimmed = msg.lines().next().unwrap_or(msg).trim();
    trimmed.chars().take(60).collect()
}

fn build_session(path: &Path, pref: i32) -> Result<(Session, String, bool), String> {
    #[allow(unused_mut)]
    let mut fallback_reason = String::new();
    #[cfg(windows)]
    if pref != -1 {
        let gpus = list_gpus();
        let candidates: Vec<(i32, String)> = if pref >= 0 {
            let label = gpus
                .iter()
                .find(|g| g.id == pref)
                .map(|g| g.name.clone())
                .unwrap_or_else(|| format!("GPU #{pref}"));
            vec![(pref, label)]
        } else {
            let ordered = pick_gpu_order(&gpus);
            if ordered.is_empty() {
                vec![(0, "GPU 0".into())]
            } else {
                ordered.into_iter().map(|g| (g.id, g.name)).collect()
            }
        };
        for (id, name) in candidates {
            let ep = ort::execution_providers::DirectMLExecutionProvider::default()
                .with_device_id(id)
                .build()
                .error_on_failure();
            match Session::builder()
                .and_then(|b| b.with_execution_providers([ep]))
                .and_then(|b| b.with_memory_pattern(false))
                .and_then(|b| b.with_parallel_execution(false))
                .and_then(|b| b.with_intra_threads(1))
                .and_then(|b| b.commit_from_file(path))
            {
                Ok(session) => {
                    return Ok((session, format!("DirectML · {name}"), true));
                }
                Err(e) => {
                    fallback_reason = short_err(&e.to_string());
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if pref != -1 {
        use ort::execution_providers::coreml::{
            CoreMLComputeUnits, CoreMLExecutionProvider, CoreMLModelFormat,
        };
        let (units, label) = match pref {
            0 => (CoreMLComputeUnits::CPUAndGPU, "CPU + GPU"),
            1 => (CoreMLComputeUnits::CPUAndNeuralEngine, "CPU + 神经网络引擎"),
            _ => (CoreMLComputeUnits::All, "自动"),
        };
        let mut provider = CoreMLExecutionProvider::default()
            .with_compute_units(units)
            .with_model_format(CoreMLModelFormat::MLProgram)
            .with_static_input_shapes(true);
        // ORT keys its compiled models by file path, even if the weights change.
        if let Some(home) = std::env::var_os("HOME") {
            let cache = PathBuf::from(home)
                .join("Library/Caches/Phonalyze/CoreML")
                .join(MODEL_HASH);
            provider = provider.with_model_cache_dir(cache.display());
        }
        match Session::builder()
            // The MDX loop sends a single spectrogram per inference.
            .and_then(|b| b.with_dimension_override("batch_size", 1))
            // Only report Core ML if it accepts the whole graph. Core ML itself
            // can still schedule operations on any of the selected compute units.
            .and_then(|b| b.with_config_entry("session.disable_cpu_ep_fallback", "1"))
            .and_then(|b| b.with_execution_providers([provider.build().error_on_failure()]))
            .and_then(|b| b.commit_from_file(path))
        {
            Ok(session) => return Ok((session, format!("Core ML · {label}"), true)),
            Err(e) => fallback_reason = short_err(&e.to_string()),
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = pref;
    let threads = thread::available_parallelism()
        .map_or(2, usize::from)
        .saturating_sub(1)
        .clamp(1, 6);
    let session = Session::builder()
        .map_err(ort_error)?
        .with_intra_threads(threads)
        .map_err(ort_error)?
        .commit_from_file(path)
        .map_err(ort_error)?;
    let label = if fallback_reason.is_empty() {
        "CPU".to_owned()
    } else {
        format!("CPU（{ACCELERATOR} 回退：{fallback_reason}）")
    };
    Ok((session, label, false))
}

const FFT: usize = 7680;
const HOP: usize = 1024;
const BINS: usize = 3072;
const STEPS: usize = 256;
const PLANE: usize = BINS * STEPS;
const SEGMENT: usize = HOP * (STEPS - 1);
const GUARD: usize = 8 * HOP;
const FADE: usize = 15 * HOP;
const STRIDE: usize = SEGMENT - 2 * GUARD - FADE;
const MODEL: &str = "UVR-MDX-NET-Voc_FT.onnx";
const MODEL_HASH: &str = "534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111";
#[cfg(any(windows, target_os = "macos"))]
const MODEL_EXPECTED_BYTES: u64 = 66_731_884;
#[cfg(any(windows, target_os = "macos"))]
const MODEL_URLS: &[&str] = &[
    "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx",
    "https://github.com/lululu0515/Phonalyze/releases/download/v1.0.0/UVR-MDX-NET-Voc_FT.onnx",
];

fn model_write_dir(home: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = home;
        let user_home = std::env::var_os("HOME").ok_or("无法获取 macOS 用户目录")?;
        Ok(PathBuf::from(user_home).join("Library/Application Support/Phonalyze/models"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(home.join("models"))
    }
}

fn model_read_path(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Ok(dir) = model_write_dir(home) {
            let primary = dir.join(MODEL);
            if primary.is_file() {
                return primary;
            }
            let local = home.join("models").join(MODEL);
            if local.is_file() {
                return local;
            }
            return primary;
        }
    }
    home.join("models").join(MODEL)
}

#[cfg(any(windows, test))]
fn parse_windows_proxy(reg_output: &str) -> Option<String> {
    let mut enabled = false;
    let mut server: Option<String> = None;
    for line in reg_output.lines() {
        let trimmed = line.trim();
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 3 && parts[0].eq_ignore_ascii_case("ProxyEnable") {
            let val = parts[2];
            enabled = val == "0x1" || val == "1";
        } else if parts.len() >= 3 && parts[0].eq_ignore_ascii_case("ProxyServer") {
            server = Some(parts[2..].join(" "));
        }
    }
    if !enabled {
        return None;
    }
    let raw = server?.trim().to_owned();
    if raw.is_empty() {
        return None;
    }
    let picked = if raw.contains('=') {
        raw.split(';')
            .filter_map(|pair| pair.split_once('='))
            .find(|(k, _)| k.trim().eq_ignore_ascii_case("https"))
            .or_else(|| {
                raw.split(';')
                    .filter_map(|pair| pair.split_once('='))
                    .find(|(k, _)| k.trim().eq_ignore_ascii_case("http"))
            })
            .map(|(_, v)| v.trim().to_owned())?
    } else {
        raw
    };
    if picked.is_empty() {
        return None;
    }
    if picked.contains("://") {
        Some(picked)
    } else {
        Some(format!("http://{picked}"))
    }
}

#[cfg(windows)]
fn detect_windows_proxy() -> Option<String> {
    use std::{env, os::windows::process::CommandExt, process::Command};
    if ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .iter()
        .any(|k| env::var_os(k).is_some_and(|v| !v.is_empty()))
    {
        return None;
    }
    let output = Command::new("reg.exe")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .creation_flags(0x0800_0000)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    parse_windows_proxy(&text)
}

#[cfg(any(windows, target_os = "macos"))]
pub fn install(home: &Path) -> Result<(), String> {
    install_with_progress(home, |_, _, _| {})
}

#[cfg(any(windows, target_os = "macos"))]
pub fn install_with_progress(
    home: &Path,
    mut on_progress: impl FnMut(u64, u64, u8),
) -> Result<(), String> {
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    runtime_path(home)?;
    let dir = model_write_dir(home)?;
    fs::create_dir_all(&dir).map_err(|_| "无法写入模型目录")?;
    let dest = dir.join(MODEL);
    if dest.exists() {
        on_progress(MODEL_EXPECTED_BYTES, MODEL_EXPECTED_BYTES, 2);
        return checked_model(home).map(|_| ());
    }
    let tmp = dir.join(format!("voc-{}.part", std::process::id()));
    #[cfg(windows)]
    let curl = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows 系统目录不可用")?)
        .join("System32/curl.exe");
    #[cfg(target_os = "macos")]
    let curl = PathBuf::from("/usr/bin/curl");
    #[cfg(windows)]
    let proxy = detect_windows_proxy();
    #[cfg(not(windows))]
    let proxy: Option<String> = None;

    let result = (|| {
        let mut last_err = String::new();
        for url in MODEL_URLS {
            let _ = fs::remove_file(&tmp);
            on_progress(0, MODEL_EXPECTED_BYTES, 1);
            let mut cmd = Command::new(&curl);
            #[cfg(windows)]
            cmd.creation_flags(0x0800_0000);
            cmd.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .args([
                    "-q",
                    "--fail",
                    "--silent",
                    "--location",
                    "--proto",
                    "=https",
                    "--proto-redir",
                    "=https",
                    "--connect-timeout",
                    "20",
                    "--max-time",
                    "360",
                    "--max-filesize",
                    "70000000",
                ]);
            if let Some(ref p) = proxy {
                cmd.args(["--proxy", p]);
            }
            cmd.arg("-o").arg(&tmp).arg(url);
            let mut child = cmd.spawn().map_err(|_| {
                if cfg!(target_os = "macos") {
                    "未找到系统 curl，请手动安装模型"
                } else {
                    "未找到 Windows curl，请手动安装模型"
                }
                .to_string()
            })?;
            let status = loop {
                let done = fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
                on_progress(done, MODEL_EXPECTED_BYTES, 1);
                match child.try_wait() {
                    Ok(Some(s)) => break s,
                    Ok(None) => thread::sleep(Duration::from_millis(200)),
                    Err(_) => {
                        let _ = child.kill();
                        break child.wait().map_err(|_| "下载进程异常终止".to_string())?;
                    }
                }
            };
            if status.success() {
                let done = fs::metadata(&tmp)
                    .map(|m| m.len())
                    .unwrap_or(MODEL_EXPECTED_BYTES);
                on_progress(
                    done.max(MODEL_EXPECTED_BYTES),
                    done.max(MODEL_EXPECTED_BYTES),
                    2,
                );
                let bytes = fs::read(&tmp).map_err(|_| "无法读取下载文件")?;
                if format!("{:x}", Sha256::digest(&bytes)) != MODEL_HASH {
                    last_err = "下载文件校验失败，请检查网络后重新下载模型".into();
                    continue;
                }
                return fs::rename(&tmp, &dest).map_err(|_| "无法保存模型文件".to_string());
            }
            last_err = if proxy.is_some() {
                "下载未完成（已尝试系统代理），请检查代理或 GitHub 连接".to_string()
            } else {
                "下载未完成，请检查 GitHub 连接或手动安装模型".to_string()
            };
        }
        Err(last_err)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

pub fn available(home: &Path) -> bool {
    runtime_path(home).is_ok() && model_read_path(home).is_file()
}

fn runtime_path(home: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let candidates = [
            home.join("../Frameworks/libonnxruntime.dylib"),
            home.join("../Frameworks/libonnxruntime.1.23.2.dylib"),
            home.join("libonnxruntime.dylib"),
            home.join("libonnxruntime.1.23.2.dylib"),
        ];
        if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
            return Ok(found);
        }
        Err("应用包缺少 libonnxruntime.dylib。请重新下载完整安装包，或先使用快速分离。".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let dll = home.join("onnxruntime.dll");
        if !dll.is_file() {
            return Err("程序目录缺少 onnxruntime.dll。请重新解压完整便携包或重新安装 Phonalyze。仍可使用快速分离。".into());
        }
        Ok(dll)
    }
}

fn checked_model(home: &Path) -> Result<PathBuf, String> {
    let path = model_read_path(home);
    let bytes = fs::read(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            "找不到人声模型。请重启后选择「AI 人声分离」下载模型，或使用快速分离。".to_owned()
        }
        _ => format!("无法读取 {}，请检查文件权限。", path.display()),
    })?;
    if format!("{:x}", Sha256::digest(&bytes)) != MODEL_HASH {
        return Err(format!(
            "模型校验失败。请手动移除 {}，重启后选择「AI 人声分离」重新下载。",
            path.display()
        ));
    }
    Ok(path)
}
fn ort_error(e: ort::Error) -> String {
    format!("ONNX Runtime 错误：{e}")
}

fn run_separation(
    session: &mut Session,
    left: &[f32],
    right: &[f32],
    progress: &mut dyn FnMut(f32) -> bool,
) -> Result<Vec<f32>, String> {
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT);
    let inv = planner.plan_fft_inverse(FFT);
    let mut scratch = vec![
        Complex32::default();
        fft.get_inplace_scratch_len()
            .max(inv.get_inplace_scratch_len())
    ];
    let mut frame = vec![Complex32::default(); FFT];
    let win: Vec<f32> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (TAU * i as f32 / FFT as f32).cos())
        .collect();
    let mut norm = vec![0.0; SEGMENT + FFT];
    for t in 0..STEPS {
        for (j, w) in win.iter().enumerate() {
            norm[t * HOP + j] += w * w;
        }
    }
    let mut voice = vec![0.0; left.len()];
    let mut output = vec![0.0; SEGMENT + FFT];
    for base in (0..left.len()).step_by(STRIDE) {
        if !progress(base as f32 / left.len() as f32) {
            return Err("已取消".into());
        }
        let mut input = vec![0.0f32; 4 * PLANE];
        for (channel, signal) in [left, right].into_iter().enumerate() {
            for t in 0..STEPS {
                let idx = base as isize + (t * HOP) as isize - (GUARD + FFT / 2) as isize;
                for (j, z) in frame.iter_mut().enumerate() {
                    let v = signal
                        .get((idx + j as isize) as usize)
                        .copied()
                        .unwrap_or(0.0);
                    *z = Complex32::new(v * win[j], 0.0);
                }
                fft.process_with_scratch(&mut frame, &mut scratch);
                for (bin, z) in frame.iter().enumerate().take(BINS).skip(3) {
                    let k = 2 * channel * PLANE + bin * STEPS + t;
                    input[k] = z.re;
                    input[k + PLANE] = z.im;
                }
            }
        }
        let tensor = Tensor::from_array(([1, 4, BINS, STEPS], input)).map_err(ort_error)?;
        let outputs = session.run(ort::inputs![tensor]).map_err(ort_error)?;
        let (_, pred) = outputs[0].try_extract_tensor::<f32>().map_err(ort_error)?;
        if pred.len() != 4 * PLANE {
            return Err("模型输出与预期尺寸不符".into());
        }
        output.fill(0.0);
        for t in 0..STEPS {
            frame.fill(Complex32::default());
            for bin in 1..BINS {
                let k = bin * STEPS + t;
                let z = Complex32::new(
                    pred[k] + pred[k + 2 * PLANE],
                    pred[k + PLANE] + pred[k + 3 * PLANE],
                ) * 0.5;
                frame[bin] = z;
                frame[FFT - bin] = z.conj();
            }
            inv.process_with_scratch(&mut frame, &mut scratch);
            for (j, z) in frame.iter().enumerate() {
                output[t * HOP + j] += z.re * win[j];
            }
        }
        let len = (left.len() - base).min(STRIDE + FADE);
        for i in 0..len {
            let pos = i + GUARD + FFT / 2;
            let value = output[pos] * (1.021 / FFT as f32) / norm[pos];
            let mix = if base == 0 {
                1.0
            } else {
                (i as f32 / FADE as f32).min(1.0)
            };
            voice[base + i] += mix * (value - voice[base + i]);
        }
    }
    if !progress(1.0) {
        return Err("已取消".into());
    }
    if voice.iter().any(|v| !v.is_finite()) {
        return Err("人声模型返回异常数值".into());
    }
    Ok(voice)
}

/// Fixed guard bands avoid using the most context-starved network predictions.
/// Within each overlapping zone, complementary linear weights sum to one.
/// Uses DirectML on Windows or Core ML on macOS, with a CPU retry on failure.
pub fn separate(
    home: &Path,
    left: &[f32],
    right: &[f32],
    progress: &mut dyn FnMut(f32) -> bool,
) -> Result<Vec<f32>, String> {
    let dll = runtime_path(home)?;
    let path = model_read_path(home);
    let len = fs::metadata(&path)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => {
                "找不到人声模型。请重启后选择「AI 人声分离」下载模型，或使用快速分离。".to_owned()
            }
            _ => format!("无法读取 {}，请检查文件权限。", path.display()),
        })?
        .len();
    ensure_ort_init(&dll)?;
    // Prevent an idle-release timer from dropping the session while we use it.
    CACHE_GEN.fetch_add(1, Ordering::AcqRel);
    let mut guard = session_cache().lock().unwrap_or_else(|e| e.into_inner());
    let pref = device_pref();
    let reuse = guard
        .as_ref()
        .is_some_and(|c| c.path == path && c.len == len && c.device_pref == pref);
    if !reuse {
        let verified = checked_model(home)?;
        let (session, backend, accelerated) = build_session(&verified, pref)?;
        *guard = Some(CachedSession {
            path: verified,
            len,
            device_pref: pref,
            backend,
            accelerated,
            session,
        });
    }
    let cached = guard.as_mut().unwrap();
    let active_backend = cached.backend.clone();
    let active_accelerated = cached.accelerated;
    let first = run_separation(&mut cached.session, left, right, progress);
    let result = match first {
        Ok(voice) => {
            set_last_backend(active_backend);
            Ok(voice)
        }
        Err(err) if active_accelerated && err != "已取消" => {
            // Release the accelerated session before retrying on CPU.
            let verified = guard.take().map(|c| c.path).unwrap_or(path);
            let (session, _, _) = build_session(&verified, -1)?;
            let label = format!("CPU（{ACCELERATOR} 运行回退：{}）", short_err(&err));
            *guard = Some(CachedSession {
                path: verified,
                len,
                device_pref: -1,
                backend: label.clone(),
                accelerated: false,
                session,
            });
            let cached = guard.as_mut().unwrap();
            run_separation(&mut cached.session, left, right, progress).inspect(|_| {
                set_last_backend(label);
            })
        }
        Err(err) => Err(err),
    };
    drop(guard);
    let gen = CACHE_GEN.fetch_add(1, Ordering::AcqRel) + 1;
    schedule_idle_release(gen);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_windows_system_proxy() {
        let simple = "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\n    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:7897\n";
        assert_eq!(
            parse_windows_proxy(simple).as_deref(),
            Some("http://127.0.0.1:7897")
        );

        let disabled =
            "    ProxyEnable    REG_DWORD    0x0\n    ProxyServer    REG_SZ    127.0.0.1:7897\n";
        assert_eq!(parse_windows_proxy(disabled), None);

        let split = "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443\n";
        assert_eq!(
            parse_windows_proxy(split).as_deref(),
            Some("http://127.0.0.1:8443")
        );
    }

    #[test]
    fn picks_discrete_gpu_over_integrated() {
        let igpu = GpuAdapter {
            id: 0,
            name: "Intel Iris Xe Graphics".into(),
            vendor_id: 0x8086,
            vram_mb: 128,
            discrete: false,
        };
        let dgpu = GpuAdapter {
            id: 1,
            name: "NVIDIA GeForce RTX 4060 Laptop GPU".into(),
            vendor_id: 0x10DE,
            vram_mb: 8192,
            discrete: true,
        };
        let ordered = pick_gpu_order(&[igpu, dgpu]);
        assert_eq!(ordered[0].id, 1);
        assert_eq!(ordered[1].id, 0);
    }

    #[test]
    fn device_pref_change_and_release_session() {
        let prev = device_pref();
        set_device_pref(-99);
        assert_eq!(device_pref(), -2);
        // Simulate an active separation.
        let guard = session_cache().lock().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let worker = thread::spawn(move || {
            set_device_pref(-1);
            tx.send(()).unwrap();
        });
        let changed = rx.recv_timeout(Duration::from_secs(2));
        drop(guard);
        worker.join().unwrap();
        changed.expect("device preference blocked on inference");
        assert_eq!(device_pref(), -1);
        let gen_before = CACHE_GEN.load(Ordering::Acquire);
        release_session();
        assert!(CACHE_GEN.load(Ordering::Acquire) > gen_before);
        assert!(session_cache().lock().unwrap().is_none());
        set_device_pref(prev);
    }

    #[test]
    fn deduplicates_virtual_display_clones() {
        let mk = |id: i32, name: &str, vid: u32, vram: u64| GpuAdapter {
            id,
            name: name.into(),
            vendor_id: vid,
            vram_mb: vram,
            discrete: vram >= 1024,
        };
        let dgpu_key = (
            0x10DE,
            0x2803,
            0x2803_6688,
            161,
            7949,
            "NVIDIA GeForce RTX 4060 Ti".to_owned(),
        );
        let igpu_key = (
            0x8086,
            0xA7A0,
            0x0000_0000,
            4,
            128,
            "Intel Iris Xe Graphics".to_owned(),
        );
        let deduped = dedup_gpus(vec![
            (
                dgpu_key.clone(),
                mk(0, "NVIDIA GeForce RTX 4060 Ti", 0x10DE, 7949),
            ),
            (
                dgpu_key.clone(),
                mk(1, "NVIDIA GeForce RTX 4060 Ti", 0x10DE, 7949),
            ),
            (dgpu_key, mk(2, "NVIDIA GeForce RTX 4060 Ti", 0x10DE, 7949)),
            (igpu_key, mk(3, "Intel Iris Xe Graphics", 0x8086, 128)),
        ]);
        assert_eq!(deduped.len(), 2);
        assert_eq!(deduped[0].id, 0);
        assert_eq!(deduped[1].id, 3);
    }

    #[cfg(windows)]
    #[test]
    fn enumerates_local_dxgi_gpus() {
        let gpus = list_gpus();
        println!("DXGI_GPUS: {gpus:?}");
        assert!(
            !gpus.is_empty(),
            "expected at least one hardware GPU via DXGI"
        );
        let unique_ids: std::collections::HashSet<i32> = gpus.iter().map(|g| g.id).collect();
        assert_eq!(unique_ids.len(), gpus.len());
        let ordered = pick_gpu_order(&gpus);
        assert!(ordered[0].vram_mb >= ordered.last().unwrap().vram_mb);
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires the packaged macOS runtime and installed MDX model"]
    fn bench_mdx_coreml_vs_cpu() {
        let home = Path::new(env!("CARGO_MANIFEST_DIR")).join("dist/Phonalyze.app/Contents/MacOS");
        let signal: Vec<_> = (0..44100 * 30)
            .map(|i| {
                let t = i as f32 / 44100.0;
                0.2 * (TAU * 220.0 * t + 3.0 * (TAU * 5.0 * t).sin()).sin()
                    + 0.1 * (TAU * 440.0 * t).sin()
            })
            .collect();
        let run = |pref| {
            set_device_pref(pref);
            let start = std::time::Instant::now();
            let voice = separate(&home, &signal, &signal, &mut |_| true).unwrap();
            println!("{}: {:.3}s", last_backend(), start.elapsed().as_secs_f64());
            assert_eq!(voice.len(), signal.len());
            voice
        };
        let cpu = run(-1);
        run(-1);
        assert_eq!(last_backend(), "CPU");
        let energy = cpu.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>();
        for pref in [-2, 0, 1] {
            let voice = run(pref);
            assert!(last_backend().starts_with("Core ML"), "{}", last_backend());
            let error = voice
                .iter()
                .zip(&cpu)
                .map(|(a, b)| f64::from(a - b).powi(2))
                .sum::<f64>();
            let relative = (error / energy).sqrt();
            println!("relative RMS error {relative:.6}");
            assert!(relative < 0.01);
            run(pref);
        }
        release_session();
        set_device_pref(-2);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires local UVR-MDX-NET-Voc_FT.onnx and DirectML onnxruntime.dll"]
    fn bench_mdx_gpu_vs_cpu() {
        let home = std::env::var_os("PHONALYZE_BENCH_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/release"));
        if !available(&home) {
            panic!("model or dll missing at {}", home.display());
        }
        let n = 44100 * 30;
        let left: Vec<f32> = (0..n)
            .map(|i| (i as f32 * 440.0 * TAU / 44100.0).sin() * 0.2)
            .collect();
        let right = left.clone();

        set_device_pref(-2);
        let t0 = std::time::Instant::now();
        let out_gpu = separate(&home, &left, &right, &mut |_| true).expect("gpu first run");
        let gpu_cold = t0.elapsed();
        let backend_gpu = last_backend();
        let t1 = std::time::Instant::now();
        let _ = separate(&home, &left, &right, &mut |_| true).expect("gpu cached run");
        let gpu_warm = t1.elapsed();

        set_device_pref(-1);
        let t2 = std::time::Instant::now();
        let out_cpu = separate(&home, &left, &right, &mut |_| true).expect("cpu run");
        let cpu_time = t2.elapsed();
        let backend_cpu = last_backend();
        release_session();

        assert_eq!(out_gpu.len(), n);
        assert_eq!(out_cpu.len(), n);
        assert!(out_gpu.iter().all(|v| v.is_finite()));
        println!(
            "BENCH_30S: gpu_backend={backend_gpu} cold={:.2}s warm={:.2}s | cpu_backend={backend_cpu} time={:.2}s",
            gpu_cold.as_secs_f64(),
            gpu_warm.as_secs_f64(),
            cpu_time.as_secs_f64()
        );
    }
}
