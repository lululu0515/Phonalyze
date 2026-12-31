//! Optional metadata on the import worker. The decoder has a private, extensionless
//! copy of the media here; only bounded lyric candidates outlive that copy.
#[path = "video_lyrics.rs"]
mod video_lyrics;
use lofty::{
    config::{ParseOptions, ParsingMode},
    file::{AudioFile, FileType, TaggedFileExt},
    flac::FlacFile,
    mp4::{AtomData, AtomIdent, Mp4File},
    ogg::{tag::VorbisComments, OpusFile, SpeexFile, VorbisFile},
    probe::Probe,
    tag::ItemKey,
};
use std::path::Path;

#[derive(Default)]
struct Candidates {
    text: Vec<String>,
    bytes: usize,
}
impl Candidates {
    fn add(&mut self, value: &str) {
        let text = value.trim_matches(|c: char| c == '\0' || c == '\u{feff}' || c.is_whitespace());
        if text.is_empty()
            || self.text.len() >= 16
            || text.len() + self.bytes > 2_000_000
            || self.text.iter().any(|s| s == text)
        {
            return;
        }
        self.bytes += text.len();
        self.text.push(text.replace('\0', "\n"));
    }
    fn comments(&mut self, tag: &VorbisComments) {
        for (key, value) in tag.items() {
            if is_lyrics(key) {
                self.add(value);
            }
        }
    }
}

fn is_lyrics(key: &str) -> bool {
    if key.len() > 96 {
        return false;
    }
    let simple = key.trim().to_ascii_uppercase().replace([' ', '_', '-'], "");
    matches!(
        simple.as_str(),
        "LYRIC"
            | "LYRICS"
            | "LRC"
            | "USLT"
            | "SYLT"
            | "歌词"
            | "歌詞"
            | "SYNCEDLYRICS"
            | "SYNCHRONIZEDLYRICS"
            | "UNSYNCEDLYRICS"
            | "UNSYNCHRONIZEDLYRICS"
    )
}

fn extract(source: &Path, out: &mut Candidates) -> Option<()> {
    let opts = ParseOptions::new()
        .read_properties(false)
        .read_cover_art(false)
        .parsing_mode(ParsingMode::Relaxed);
    let probe = Probe::open(source)
        .ok()?
        .options(opts)
        .guess_file_type()
        .ok()?;
    // Inspect the original keys. Generic tags can drop LRC, synced aliases
    // and freeform iTunes atoms during conversion.
    match probe.file_type()? {
        FileType::Flac => {
            let file = FlacFile::read_from(&mut probe.into_inner(), opts).ok()?;
            if let Some(tag) = file.vorbis_comments() {
                out.comments(tag);
            }
        }
        FileType::Vorbis => out.comments(
            VorbisFile::read_from(&mut probe.into_inner(), opts)
                .ok()?
                .vorbis_comments(),
        ),
        FileType::Opus => out.comments(
            OpusFile::read_from(&mut probe.into_inner(), opts)
                .ok()?
                .vorbis_comments(),
        ),
        FileType::Speex => out.comments(
            SpeexFile::read_from(&mut probe.into_inner(), opts)
                .ok()?
                .vorbis_comments(),
        ),
        FileType::Mp4 => {
            let file = Mp4File::read_from(&mut probe.into_inner(), opts).ok()?;
            for atom in file.ilst()? {
                let matched = match atom.ident() {
                    AtomIdent::Fourcc(id) => id == b"\xa9lyr",
                    AtomIdent::Freeform { name, .. } => is_lyrics(name),
                };
                if matched {
                    for data in atom.data() {
                        if let AtomData::UTF8(text) | AtomData::UTF16(text) = data {
                            out.add(text);
                        }
                    }
                }
            }
        }
        _ => {
            let file = probe.read().ok()?;
            for tag in file.tags() {
                for key in [ItemKey::Lyrics, ItemKey::UnsyncLyrics] {
                    for text in tag.get_strings(key) {
                        out.add(text);
                    }
                }
            }
        }
    }
    Some(())
}

pub(super) fn collect(dir: &Path, cancelled: fn() -> bool) {
    // A missing tag, malformed container, or unsupported codec must never
    // invalidate a successful audio decode. Microphone takes have no source.
    let source = dir.join("source");
    if !source.is_file() {
        return;
    }
    let Ok(values) = std::panic::catch_unwind(|| {
        let mut result = Candidates::default();
        extract(&source, &mut result);
        video_lyrics::supplement(dir, &source, &mut result, cancelled);
        result.text
    }) else {
        return;
    };
    if !values.is_empty() && !cancelled() {
        if let Ok(data) = serde_json::to_vec(&values) {
            let _ = std::fs::write(dir.join("embedded.json"), data);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lyric_tags_only() {
        for field in [
            "LYRICS",
            "unsynced_lyrics",
            "syncED Lyrics",
            "lrc",
            "歌詞",
            "歌词",
        ] {
            assert!(is_lyrics(field));
        }
        for other in [
            "ARTIST", "LYRICIST", "COMMENT", "album", "language", "COVERART",
        ] {
            assert!(!is_lyrics(other));
        }
    }
    #[test]
    fn candidates_are_bounded() {
        let mut rows = Candidates::default();
        for x in ["", "  ", "a", "a", "\u{feff}a \0", "b\0c"] {
            rows.add(x);
        }
        rows.add(&"x".repeat(2_000_000));
        assert_eq!(rows.text, ["a", "b\nc"]);
    }
}
