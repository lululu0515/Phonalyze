// Exercise the Android tag reader independently of the JNI audio runtime.
#[path = "../src/embedded.rs"]
mod embedded;
use std::{fs, process::Command};

#[test]
fn tagged_containers() {
    if Command::new("ffmpeg").arg("-version").output().is_err() {
        eprintln!("FFmpeg unavailable; skipping container round trips");
        return;
    }
    let dir = std::env::temp_dir().join(format!("phonalyze-tagtest-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let line = "[00:00.15]第一句\n[00:00.40]第二句";
    for (ext, key) in [
        ("m4a", "lyrics"),
        ("mp4", "lyrics"),
        ("flac", "lyrics"),
        ("flac", "UNSYNCEDLYRICS"),
        ("flac", "LRC"),
        ("ogg", "lyrics"),
        ("opus", "SYNCEDLYRICS"),
    ] {
        let file = dir.join(format!("tone.{ext}"));
        let status = Command::new("ffmpeg")
            .args([
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=310:duration=0.6",
                "-metadata",
                &format!("{key}={line}"),
            ])
            .arg(&file)
            .status()
            .unwrap();
        assert!(status.success(), "test file {ext} could not be created");
        fs::rename(&file, dir.join("source")).unwrap();
        embedded::collect(&dir, || false);
        {
            let actual = fs::read(dir.join("embedded.json"))
                .unwrap_or_else(|_| panic!("{ext}: {key} missing"));
            let rows: Vec<String> = serde_json::from_slice(&actual).unwrap();
            assert_eq!(rows, [line], "{ext} {key}");
        }
        let _ = fs::remove_file(dir.join("embedded.json"));
        fs::remove_file(dir.join("source")).unwrap();
    }
    fs::remove_dir(dir).unwrap();
}

#[test]
fn text_video_tracks_and_metadata() {
    if Command::new("ffmpeg").arg("-version").output().is_err() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("phonalyze-caption-test-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let srt = dir.join("test.srt");
    fs::write(
        &srt,
        "1\n00:00:00,125 --> 00:00:00,435\n字幕甲\n\n2\n00:00:00,600 --> 00:00:00,920\n字幕乙\n",
    )
    .unwrap();
    let source = dir.join("source");
    let words = dir.join("embedded.json");
    let subs = dir.join("subtitles.lrc");
    for ext in ["mp4", "mkv"] {
        let file = dir.join(format!("video.{ext}"));
        let mut command = Command::new("ffmpeg");
        command.args([
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=s=64x48:d=1:r=10",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=300:duration=1",
        ]);
        if ext == "mp4" {
            command.args([
                "-movflags",
                "use_metadata_tags",
                "-metadata",
                "lyrics=[00:00.10]键名歌词",
                "-metadata",
                "comment=非歌词",
                "-c:v",
                "mpeg4",
            ]);
        } else {
            command.arg("-i").arg(&srt).args([
                "-c:s",
                "srt",
                "-metadata:s:s:0",
                "language=zho",
                "-metadata",
                "lyrics=文件歌词",
                "-c:v",
                "mpeg4",
                "-c:a",
                "pcm_s16le",
            ]);
        }
        assert!(command.arg(&file).status().unwrap().success());
        fs::rename(file, &source).unwrap();
        embedded::collect(&dir, || false);
        let rows: Vec<String> = serde_json::from_slice(
            &fs::read(&words).unwrap_or_else(|_| panic!("missing {ext} lyrics")),
        )
        .unwrap();
        if ext == "mp4" {
            assert_eq!(rows, ["[00:00.10]键名歌词"]);
        } else {
            assert_eq!(rows, ["文件歌词"]);
            assert_eq!(
                fs::read_to_string(&subs).unwrap(),
                "[00:00.125]字幕甲\n[00:00.435]\n[00:00.600]字幕乙\n[00:00.920]\n"
            );
            fs::remove_file(&subs).unwrap();
        }
        fs::remove_file(&source).unwrap();
        fs::remove_file(&words).unwrap();
    }
    fs::write(&source, b"\0\0\0\x0cftypisom\xff\xff\xff\xffmoov").unwrap();
    embedded::collect(&dir, || false);
    assert!(!subs.exists() && !words.exists());
    fs::remove_file(source).unwrap();
    fs::remove_file(srt).unwrap();
    fs::remove_dir(dir).unwrap();
}
