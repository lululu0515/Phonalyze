//! Text tracks and keyed movie metadata not exposed by all Android extractors.
use super::{is_lyrics, Candidates};
use matroska_demuxer::{Frame, MatroskaFile};
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::{fmt::Write, fs::File, ops::Range, path::Path};

struct Atom {
    kind: [u8; 4],
    data: Range<u64>,
}

// Only walk the metadata path. Skip mdat (potentially hundreds of megabytes)
// and artwork without allocating buffers for their contents.
fn atoms(f: &mut BufReader<File>, range: Range<u64>) -> Vec<Atom> {
    let mut out = Vec::new();
    let mut pos = range.start;
    while pos + 8 <= range.end && out.len() < 4096 {
        let mut head = [0; 8];
        if f.seek(SeekFrom::Start(pos)).is_err() || f.read_exact(&mut head).is_err() {
            break;
        }
        let len = u32::from_be_bytes(head[..4].try_into().unwrap());
        let kind = head[4..].try_into().unwrap();
        let (size, header) = match len {
            0 => (range.end - pos, 8),
            1 => {
                if f.read_exact(&mut head).is_err() {
                    break;
                }
                (u64::from_be_bytes(head), 16)
            }
            n => (n as u64, 8),
        };
        if size < header || size > range.end - pos {
            break;
        }
        out.push(Atom {
            kind,
            data: pos + header..pos + size,
        });
        pos += size;
    }
    out
}
fn bytes(f: &mut BufReader<File>, atom: &Atom) -> Option<Vec<u8>> {
    let size = atom.data.end - atom.data.start;
    if size > 2_000_008 {
        return None;
    }
    f.seek(SeekFrom::Start(atom.data.start)).ok()?;
    let mut data = vec![0; size as usize];
    f.read_exact(&mut data).ok()?;
    Some(data)
}

fn keyed_mp4(f: &mut BufReader<File>, out: &mut Candidates) -> Option<()> {
    let len = f.get_ref().metadata().ok()?.len();
    let moov = atoms(f, 0..len).into_iter().find(|a| &a.kind == b"moov")?;
    let mut boxes = atoms(f, moov.data);
    if let Some(user) = boxes.iter().find(|a| &a.kind == b"udta") {
        boxes.extend(atoms(f, user.data.clone()));
    }
    for meta in boxes.iter().filter(|a| &a.kind == b"meta").take(4) {
        let children = atoms(f, meta.data.start + 4..meta.data.end);
        let Some(keys) = children.iter().find(|a| &a.kind == b"keys") else {
            continue;
        };
        let Some(ilst) = children.iter().find(|a| &a.kind == b"ilst") else {
            continue;
        };
        // Each mdta entry is referenced by its one-based index in ilst.
        let names = atoms(f, keys.data.start + 8..keys.data.end);
        for item in atoms(f, ilst.data.clone()) {
            let index = u32::from_be_bytes(item.kind) as usize;
            let Some(key) = index.checked_sub(1).and_then(|i| names.get(i)) else {
                continue;
            };
            if &key.kind != b"mdta" || key.data.end - key.data.start > 128 {
                continue;
            }
            let name = bytes(f, key)?;
            let key = std::str::from_utf8(&name).unwrap_or("");
            if !is_lyrics(key.strip_prefix("com.apple.quicktime.").unwrap_or(key)) {
                continue;
            }
            for value in atoms(f, item.data)
                .iter()
                .filter(|a| &a.kind == b"data")
                .take(8)
            {
                let Some(data) = bytes(f, value) else {
                    continue;
                };
                if data.len() < 8 {
                    continue;
                }
                match data[3] {
                    1 => out.add(std::str::from_utf8(&data[8..]).unwrap_or("")),
                    2 => out.add(&String::from_utf16_lossy(
                        &data[8..]
                            .chunks_exact(2)
                            .map(|p| u16::from_be_bytes([p[0], p[1]]))
                            .collect::<Vec<_>>(),
                    )),
                    _ => {}
                }
            }
        }
    }
    Some(())
}

fn cue(text: &mut String, ms: u64, line: &str) {
    let _ = writeln!(
        text,
        "[{:02}:{:02}.{:03}]{}",
        ms / 60000,
        (ms / 1000) % 60,
        ms % 1000,
        line
    );
}

fn matroska(
    f: BufReader<File>,
    out: &mut Candidates,
    dir: &Path,
    cancelled: fn() -> bool,
) -> Option<()> {
    let mut movie = MatroskaFile::open(f).ok()?;
    for tag in movie
        .tags()
        .unwrap_or_default()
        .iter()
        .flat_map(|t| t.simple_tags())
    {
        if is_lyrics(tag.name()) {
            if let Some(s) = tag.string() {
                out.add(s);
            }
        }
    }
    let path = dir.join("subtitles.lrc");
    if path.exists() {
        return None;
    }
    let track = movie
        .tracks()
        .iter()
        .filter(|t| {
            t.flag_enabled()
                && matches!(
                    t.codec_id(),
                    "S_TEXT/UTF8"
                        | "S_TEXT/ASS"
                        | "S_TEXT/SSA"
                        | "S_TEXT/WEBVTT"
                        | "D_WEBVTT/SUBTITLES"
                        | "D_WEBVTT/CAPTIONS"
                )
        })
        .max_by_key(|t| {
            let lang = t
                .language_bcp47()
                .or(t.language())
                .unwrap_or("")
                .split('-')
                .next()
                .unwrap_or("");
            (
                matches!(lang, "zh" | "zho" | "chi" | "cmn"),
                t.flag_default(),
                !t.flag_forced(),
                !t.flag_commentary(),
            )
        })?;
    let number = track.track_number().get();
    let ass = matches!(track.codec_id(), "S_TEXT/ASS" | "S_TEXT/SSA");
    let webm = track.codec_id().starts_with("D_WEBVTT/");
    let scale = movie.info().timestamp_scale().get();
    let to_ms = |t: u64| t.saturating_mul(scale).saturating_add(500_000) / 1_000_000;
    let mut frame = Frame::default();
    let mut content = String::new();
    let mut end = None;
    let mut count = 0;
    for _ in 0..250_000 {
        if cancelled() || !movie.next_frame(&mut frame).ok()? {
            break;
        }
        if frame.track != number || frame.data.len() > 65536 {
            continue;
        }
        let start = to_ms(frame.timestamp);
        if start > 480100 {
            break;
        }
        let Ok(text) = std::str::from_utf8(&frame.data) else {
            continue;
        };
        let raw = if ass {
            text.splitn(9, ',').nth(8).unwrap_or(text)
        } else if webm {
            text.splitn(3, '\n').nth(2).unwrap_or(text)
        } else {
            text
        };
        let line = raw
            .trim()
            .replace("\\N", "\n")
            .replace("\r\n", "\n")
            .replace(['\r', '\n'], " / ");
        if line.is_empty() {
            continue;
        }
        if let Some(previous) = end.filter(|&e| e < start) {
            cue(&mut content, previous, "");
        }
        cue(&mut content, start, &line);
        end = frame
            .duration
            .map(|d| to_ms(frame.timestamp.saturating_add(d)))
            .filter(|&t| t > start && t <= 480100);
        count += 1;
        if content.len() > 2_000_000 || count > 10000 {
            return None;
        }
    }
    if let Some(last) = end {
        cue(&mut content, last, "");
    }
    if !content.is_empty() && !cancelled() {
        std::fs::write(path, content).ok()?;
    }
    Some(())
}

pub(super) fn supplement(
    dir: &Path,
    source: &Path,
    out: &mut Candidates,
    cancelled: fn() -> bool,
) -> Option<()> {
    let mut file = File::open(source).ok()?;
    let mut head = [0; 8];
    file.read_exact(&mut head).ok()?;
    file.rewind().ok()?;
    if head[..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        matroska(
            BufReader::with_capacity(128 * 1024, file),
            out,
            dir,
            cancelled,
        )
    } else if &head[4..] == b"ftyp" && out.text.is_empty() {
        keyed_mp4(&mut BufReader::new(file), out)
    } else {
        None
    }
}
