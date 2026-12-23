//! 高性能会话扫描：流式多帧并行解码 + 精确预筛 + 头部/尾部窗口提取 + 会话目录批量扫描。
//! 语义逐条对齐 `src/host/session.ts` 的 JS 实现与 `coordination.ts` 的 `messageOf`。

use memchr::memchr;
use napi_derive::napi;
use rayon::prelude::*;
use serde::de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::Deserialize;
use serde::Deserializer;
use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const MAGIC_LE: u32 = 0xFD2F_B528;
const MAGIC_BYTES: [u8; 4] = [0x28, 0xB5, 0x2F, 0xFD];

#[inline]
fn is_js_ws(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{A}' | '\u{B}' | '\u{C}' | '\u{D}' | ' ' | '\u{A0}' | '\u{1680}'
            | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}'
            | '\u{3000}' | '\u{FEFF}'
    )
}

#[inline]
fn trim_js_start(s: &str) -> &str {
    s.trim_start_matches(is_js_ws)
}

#[inline]
fn is_blank_js(line: &[u8]) -> bool {
    if line.iter().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)) {
        return true;
    }
    match std::str::from_utf8(line) {
        Ok(s) => s.trim_matches(is_js_ws).is_empty(),
        Err(_) => String::from_utf8_lossy(line).trim_matches(is_js_ws).is_empty(),
    }
}

/// 与 JS `zstdFrameRanges` 同构：完整帧区间 + torn 偏移（`None` 表示干净收尾）。
pub fn frame_ranges_exact(buf: &[u8]) -> (Vec<(usize, usize)>, Option<usize>) {
    let mut ranges = Vec::new();
    let n = buf.len();
    let mut offset = 0usize;
    while n - offset >= 4 {
        let start = offset;
        if u32::from_le_bytes([buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]]) != MAGIC_LE {
            return (ranges, Some(start));
        }
        offset += 4;
        if offset >= n {
            return (ranges, Some(start));
        }
        let desc = buf[offset];
        offset += 1;
        if desc & 24 != 0 {
            return (ranges, Some(start));
        }
        let cs_flag = desc >> 6;
        let ss = desc & 32 != 0;
        let checksum = desc & 4 != 0;
        let dict_flag = desc & 3;
        let cs_bytes = if cs_flag == 0 {
            if ss { 1 } else { 0 }
        } else {
            1usize << cs_flag
        };
        let header_bytes = (if ss { 0 } else { 1 }) + (if dict_flag == 3 { 4 } else { dict_flag as usize }) + cs_bytes;
        if n - offset < header_bytes {
            return (ranges, Some(start));
        }
        offset += header_bytes;
        loop {
            if n - offset < 3 {
                return (ranges, Some(start));
            }
            let bh = (buf[offset] as u32) | ((buf[offset + 1] as u32) << 8) | ((buf[offset + 2] as u32) << 16);
            offset += 3;
            let last_block = bh & 1 != 0;
            let block_type = (bh >> 1) & 3;
            if block_type == 3 {
                return (ranges, Some(start));
            }
            let payload = if block_type == 1 { 1 } else { (bh >> 3) as usize };
            if n - offset < payload {
                return (ranges, Some(start));
            }
            offset += payload;
            if last_block {
                break;
            }
        }
        if checksum {
            if n - offset < 4 {
                return (ranges, Some(start));
            }
            offset += 4;
        }
        ranges.push((start, offset));
    }
    if offset < n {
        return (ranges, Some(offset));
    }
    (ranges, None)
}

fn decompress_frame(frame: &[u8]) -> Result<Vec<u8>, String> {
    let mut dec = zstd::stream::read::Decoder::with_buffer(frame).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity((frame.len() * 4).min(4 << 20).max(1024));
    dec.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// 逐帧解压拼接：遇解不开的第一帧返回 Err(已解出的部分)。对齐 `decodeSessionFrames` 的 text/torn。
fn decode_frames_partial(view: &[u8]) -> (Vec<u8>, bool) {
    let (ranges, _) = frame_ranges_exact(view);
    let mut parts: Vec<Vec<u8>> = Vec::with_capacity(ranges.len());
    for &(s, e) in &ranges {
        match decompress_frame(&view[s..e]) {
            Ok(v) => parts.push(v),
            Err(_) => {
                let total: usize = parts.iter().map(|p| p.len()).sum();
                let mut out = Vec::with_capacity(total);
                for p in parts { out.extend_from_slice(&p); }
                return (out, false);
            }
        }
    }
    let total: usize = parts.iter().map(|p| p.len()).sum();
    let mut out = Vec::with_capacity(total);
    for p in parts { out.extend_from_slice(&p); }
    (out, true)
}

fn first_nonblank_line(text: &[u8]) -> Option<&[u8]> {
    text.split(|&b| b == b'\n').find(|l| !is_blank_js(l))
}

fn read_prefix(f: &mut File, want: usize) -> Vec<u8> {
    let mut out = vec![0u8; want];
    let mut got = 0usize;
    while got < want {
        match f.read(&mut out[got..]) {
            Ok(0) | Err(_) => break,
            Ok(n) => got += n,
        }
    }
    out.truncate(got);
    out
}

fn head_line_of_window(view: &[u8]) -> String {
    let (ranges, _) = frame_ranges_exact(view);
    let text = match ranges.first() {
        Some(&(s, e)) => {
            let (t, _) = decode_frames_partial(&view[s..e]);
            if trim_js_start(&String::from_utf8_lossy(&t)).contains('\n') {
                t
            } else {
                decode_frames_partial(view).0
            }
        }
        None => decode_frames_partial(view).0,
    };
    first_nonblank_line(&text)
        .map(|l| String::from_utf8_lossy(l).into_owned())
        .unwrap_or_default()
}

fn head_line_of_file(path: &Path, head_bytes: usize) -> String {
    let Ok(mut f) = File::open(path) else {
        return String::new();
    };
    let first_want = 8192.min(head_bytes);
    let mut small = read_prefix(&mut f, first_want);
    let need_full = if small.len() < first_want {
        true
    } else {
        let (ranges, _) = frame_ranges_exact(&small);
        match ranges.first() {
            Some(&(_, e)) if e <= small.len() => match decompress_frame(&small[..e]) {
                Ok(t) if trim_js_start(&String::from_utf8_lossy(&t)).contains('\n') => {
                    return first_nonblank_line(&t)
                        .map(|l| String::from_utf8_lossy(l).into_owned())
                        .unwrap_or_default();
                }
                _ => true,
            },
            _ => true,
        }
    };
    if need_full && head_bytes > small.len() {
        small.extend_from_slice(&read_prefix(&mut f, head_bytes - small.len()));
    }
    head_line_of_window(&small)
}

// ---------- messageOf 零拷贝判定（coordination.ts textOf / messageOf 同语义） ----------

macro_rules! scalar_defaults_no_unit {
    ($val:expr) => {
        fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok($val) }
        fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_str<E: de::Error>(self, _: &str) -> Result<Self::Value, E> { Ok($val) }
        fn visit_borrowed_str<E: de::Error>(self, _: &'de str) -> Result<Self::Value, E> { Ok($val) }
        fn visit_string<E: de::Error>(self, _: String) -> Result<Self::Value, E> { Ok($val) }
    };
}

macro_rules! scalar_defaults {
    ($val:expr) => {
        fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok($val) }
        fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok($val) }
        fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok($val) }
        fn visit_str<E: de::Error>(self, _: &str) -> Result<Self::Value, E> { Ok($val) }
        fn visit_borrowed_str<E: de::Error>(self, _: &'de str) -> Result<Self::Value, E> { Ok($val) }
        fn visit_string<E: de::Error>(self, _: String) -> Result<Self::Value, E> { Ok($val) }
    };
}

fn skip_seq<'de, A: SeqAccess<'de>>(seq: &mut A) -> Result<(), A::Error> {
    while seq.next_element::<IgnoredAny>()?.is_some() {}
    Ok(())
}

fn text_has_non_ws(s: &str) -> bool {
    s.chars().any(|c| !is_js_ws(c))
}

struct TextCheck(bool);
impl<'de> Deserialize<'de> for TextCheck {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = TextCheck;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("string") }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> { Ok(TextCheck(text_has_non_ws(v))) }
            fn visit_borrowed_str<E: de::Error>(self, v: &'de str) -> Result<Self::Value, E> { Ok(TextCheck(text_has_non_ws(v))) }
            fn visit_string<E: de::Error>(self, v: String) -> Result<Self::Value, E> { Ok(TextCheck(text_has_non_ws(&v))) }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok(TextCheck(false)) }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok(TextCheck(false)) }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok(TextCheck(false)) }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok(TextCheck(false)) }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(TextCheck(false)) }
        }
        d.deserialize_any(V)
    }
}

struct ContentCheck(bool);
impl<'de> Deserialize<'de> for ContentCheck {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = ContentCheck;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("content array") }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut found = false;
                while let Some(BlockCheck { is_text, text_ok }) = seq.next_element::<BlockCheck>()? {
                    if is_text && text_ok { found = true; }
                }
                Ok(ContentCheck(found))
            }
            scalar_defaults!(ContentCheck(false));
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(ContentCheck(false))
            }
        }
        d.deserialize_any(V)
    }
}

struct BlockCheck { is_text: bool, text_ok: bool }
impl<'de> Deserialize<'de> for BlockCheck {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = BlockCheck;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("block") }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut is_text = false;
                let mut text_ok = false;
                while let Some(k) = map.next_key::<String>()? {
                    match k.as_str() {
                        "type" => is_text = map.next_value::<Value>()?.as_str() == Some("text"),
                        "text" => text_ok = map.next_value::<TextCheck>()?.0,
                        _ => { map.next_value::<IgnoredAny>()?; }
                    }
                }
                Ok(BlockCheck { is_text, text_ok })
            }
            scalar_defaults!(BlockCheck { is_text: false, text_ok: false });
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                skip_seq(&mut seq)?;
                Ok(BlockCheck { is_text: false, text_ok: false })
            }
        }
        d.deserialize_any(V)
    }
}

/// `None` 对应 JSON `null`（触发 JS `??` 右支），`Some(v)` 对应非 null 的 `textOf(...) !== ''`。
struct ContentField(Option<bool>);
impl<'de> Deserialize<'de> for ContentField {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = ContentField;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("content or null") }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(ContentField(None)) }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut found = false;
                while let Some(b) = seq.next_element::<BlockCheck>()? {
                    if b.is_text && b.text_ok { found = true; }
                }
                Ok(ContentField(Some(found)))
            }
            scalar_defaults_no_unit!(ContentField(Some(false)));
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(ContentField(Some(false)))
            }
        }
        d.deserialize_any(V)
    }
}

#[derive(Default, Clone, Copy)]
struct DataInfo {
    source_user: bool,
    content: Option<bool>,
    message_content: bool,
}

struct MsgContent(bool);
impl<'de> Deserialize<'de> for MsgContent {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = MsgContent;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("message object") }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut found = false;
                while let Some(k) = map.next_key::<String>()? {
                    if k == "content" { found = map.next_value::<ContentCheck>()?.0; } else { map.next_value::<IgnoredAny>()?; }
                }
                Ok(MsgContent(found))
            }
            scalar_defaults!(MsgContent(false));
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                skip_seq(&mut seq)?;
                Ok(MsgContent(false))
            }
        }
        d.deserialize_any(V)
    }
}

struct DataWrap(DataInfo);
impl<'de> Deserialize<'de> for DataWrap {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = DataWrap;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("event data") }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut info = DataInfo::default();
                while let Some(k) = map.next_key::<String>()? {
                    match k.as_str() {
                        "source" => {
                            let sv = map.next_value::<Value>()?;
                            info.source_user = sv.get("kind").and_then(Value::as_str) == Some("user");
                        }
                        "content" => info.content = map.next_value::<ContentField>()?.0,
                        "message" => info.message_content = map.next_value::<MsgContent>()?.0,
                        _ => { map.next_value::<IgnoredAny>()?; }
                    }
                }
                Ok(DataWrap(info))
            }
            scalar_defaults!(DataWrap(DataInfo { source_user: false, content: None, message_content: false }));
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                skip_seq(&mut seq)?;
                Ok(DataWrap(DataInfo::default()))
            }
        }
        d.deserialize_any(V)
    }
}

struct MsgProbe { text_ok: bool, seq_num: f64 }

fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::Bool(b)) => if *b { 1.0 } else { 0.0 },
        Some(Value::String(s)) => {
            let t = s.trim_matches(is_js_ws);
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        _ => f64::NAN,
    }
}

fn parse_msg_probe(line: &[u8]) -> Option<MsgProbe> {
    struct Root { text_ok: bool, seq_num: f64 }
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = Root;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("event") }
        fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
            let mut typ: Option<String> = None;
            let mut seq_v: Option<Value> = None;
            let mut data = DataInfo::default();
            while let Some(k) = map.next_key::<String>()? {
                match k.as_str() {
                    "type" => typ = map.next_value::<Value>()?.as_str().map(str::to_string),
                    "seq" => seq_v = Some(map.next_value::<Value>()?),
                    "data" => data = map.next_value::<DataWrap>()?.0,
                    _ => { map.next_value::<IgnoredAny>()?; }
                }
            }
            let text_ok = match typ.as_deref() {
                Some("user/message") => data.source_user && match data.content {
                    Some(b) => b,
                    None => data.message_content,
                },
                Some("assistant/message") => data.message_content,
                _ => false,
            };
            Ok(Root { text_ok, seq_num: js_number(seq_v.as_ref()) })
        }
        scalar_defaults!(Root { text_ok: false, seq_num: f64::NAN });
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            skip_seq(&mut seq)?;
            Ok(Root { text_ok: false, seq_num: f64::NAN })
        }
    }
    let text = String::from_utf8_lossy(line);
    let mut de = serde_json::Deserializer::from_str(&text);
    let parsed = (&mut de).deserialize_any(V);
    match (parsed, de.end()) {
        (Ok(r), Ok(())) => Some(MsgProbe { text_ok: r.text_ok, seq_num: r.seq_num }),
        _ => None,
    }
}

/// 紧凑前缀 `{"type":"..."}` 的原始 token（处理转义找闭合引号；供快速预筛）。
fn compact_type_token<'a>(line: &'a [u8]) -> Option<&'a [u8]> {
    if !line.starts_with(b"{\"type\":\"") { return None; }
    let rest = &line[9..];
    let mut i = 0usize;
    while i < rest.len() {
        match rest[i] {
            b'\\' => i += 2,
            b'"' => return Some(&rest[..i]),
            _ => i += 1,
        }
    }
    None
}

// ---------- 全文件并行扫描（readSessionLines / Strict） ----------

struct ChunkPart {
    first_raw: Vec<u8>,
    body_kept: Vec<String>,
    tail: Vec<u8>,
    had_nl: bool,
}

fn keep_prefix(line: &[u8], set: Option<&HashSet<Vec<u8>>>) -> bool {
    let Some(set) = set else { return true };
    if line.starts_with(b"{\"type\":\"") {
        if let Some(p) = memchr(b'"', &line[9..]) {
            return set.contains(&line[9..9 + p]);
        }
    }
    true
}

fn push_kept_line(line: &[u8], set: Option<&HashSet<Vec<u8>>>, strict: bool, out: &mut Vec<String>) -> Result<(), String> {
    if is_blank_js(line) { return Ok(()); }
    if strict {
        let valid = match std::str::from_utf8(line) {
            Ok(s) => serde_json::from_str::<IgnoredAny>(s).is_ok(),
            Err(_) => serde_json::from_str::<IgnoredAny>(&String::from_utf8_lossy(line)).is_ok(),
        };
        if !valid { return Err("session 日志存在非 JSON 行".to_string()); }
    }
    if keep_prefix(line, set) {
        out.push(String::from_utf8_lossy(line).into_owned());
    }
    Ok(())
}

fn scan_chunk_stream(bytes: &[u8], set: Option<&HashSet<Vec<u8>>>, strict: bool) -> Result<ChunkPart, String> {
    let mut dec = zstd::stream::read::Decoder::with_buffer(bytes).map_err(|e| e.to_string())?;
    let mut block = vec![0u8; 512 * 1024];
    let mut pending: Vec<u8> = Vec::with_capacity(16 * 1024);
    let mut first_raw: Vec<u8> = Vec::new();
    let mut body_kept: Vec<String> = Vec::new();
    let mut had_nl = false;
    loop {
        let n = dec.read(&mut block).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        let slice = &block[..n];
        let mut pos = 0usize;
        while let Some(rel) = memchr(b'\n', &slice[pos..]) {
            let end = pos + rel;
            if pending.is_empty() {
                let line = &slice[pos..end];
                if !had_nl {
                    had_nl = true;
                    first_raw.extend_from_slice(line);
                } else {
                    push_kept_line(line, set, strict, &mut body_kept)?;
                }
            } else {
                pending.extend_from_slice(&slice[pos..end]);
                if !had_nl {
                    had_nl = true;
                    first_raw.clear();
                    first_raw.extend_from_slice(&pending);
                } else {
                    push_kept_line(&pending, set, strict, &mut body_kept)?;
                }
                pending.clear();
            }
            pos = end + 1;
        }
        if pos < slice.len() {
            pending.extend_from_slice(&slice[pos..]);
        }
    }
    Ok(ChunkPart { first_raw, body_kept, tail: pending, had_nl })
}

pub fn read_lines(path: &str, types: Option<Vec<String>>, strict: bool) -> napi::Result<String> {
    let buf = fs::read(path).map_err(|e| napi::Error::from_reason(format!("read {path}: {e}")))?;
    let (ranges, torn) = frame_ranges_exact(&buf);
    if let Some(t) = torn {
        return Err(napi::Error::from_reason(format!("session 日志在字节 {t} 处断裂")));
    }
    if ranges.is_empty() {
        return Ok(String::new());
    }
    let set: Option<HashSet<Vec<u8>>> = types.map(|v| v.into_iter().map(String::into_bytes).collect());
    let threads = rayon::current_num_threads().max(1);
    let chunk_frames = ((ranges.len() + threads - 1) / threads).max(1);
    let spans: Vec<(usize, usize)> = ranges
        .chunks(chunk_frames)
        .map(|c| (c[0].0, c[c.len() - 1].1))
        .collect();
    let parts: Result<Vec<ChunkPart>, String> = spans
        .par_iter()
        .map(|&(s, e)| scan_chunk_stream(&buf[s..e], set.as_ref(), strict))
        .collect();
    let parts = parts.map_err(napi::Error::from_reason)?;

    let mut out: Vec<String> = Vec::new();
    let mut acc: Vec<u8> = Vec::with_capacity(64 * 1024);
    for mut c in parts {
        if !c.had_nl {
            acc.extend_from_slice(&c.tail);
            continue;
        }
        acc.extend_from_slice(&c.first_raw);
        push_kept_line(&acc, set.as_ref(), strict, &mut out).map_err(napi::Error::from_reason)?;
        acc.clear();
        out.append(&mut c.body_kept);
        acc = c.tail;
    }
    push_kept_line(&acc, set.as_ref(), strict, &mut out).map_err(napi::Error::from_reason)?;
    Ok(out.join("\n"))
}

// ---------- 头部首行 / subagent mode / 尾部事件 ----------

#[napi(js_name = "sessionHeadLine")]
pub fn session_head_line(file: String, head_bytes: Option<u32>) -> String {
    head_line_of_file(Path::new(&file), head_bytes.unwrap_or(65536) as usize)
}

#[napi(js_name = "subagentModeLine")]
pub fn subagent_mode_line(file: String, head_bytes: Option<u32>) -> String {
    let Ok(mut f) = File::open(&file) else { return String::new() };
    let view = read_prefix(&mut f, head_bytes.unwrap_or(65536) as usize);
    let (bytes, _) = decode_frames_partial(&view);
    let text = String::from_utf8_lossy(&bytes);
    for line in text.split('\n') {
        let b = line.as_bytes();
        if is_blank_js(b) { continue; }
        if !line.contains("subagent") && !line.contains('\\') { continue; }
        if let Ok(v) = serde_json::from_str::<Value>(line) {
            let t = v.get("type").and_then(Value::as_str).unwrap_or("");
            if t == "subagent/descriptor" || t == "subagent/catalog" {
                return line.to_string();
            }
        }
    }
    String::new()
}

#[napi(js_name = "tailEventLine")]
pub fn tail_event_line(file: String, bytes: Option<u32>) -> Option<String> {
    let size = fs::metadata(&file).ok()?.len();
    let want = bytes.unwrap_or(65536) as u64;
    let from = size.saturating_sub(want);
    let mut f = File::open(&file).ok()?;
    f.seek(SeekFrom::Start(from)).ok()?;
    let view = read_prefix(&mut f, (size - from) as usize);
    if view.is_empty() { return None; }
    let mut pos = 0usize;
    while pos + 4 <= view.len() {
        let at = memchr(MAGIC_BYTES[0], &view[pos..])? + pos;
        if at + 4 > view.len() { break; }
        pos = at + 1;
        let (_, torn) = frame_ranges_exact(&view[at..]);
        if torn.is_some() { continue; }
        let (text, all_ok) = decode_frames_partial(&view[at..]);
        if !all_ok { continue; }
        for l in text.split(|&b| b == b'\n').rev() {
            if is_blank_js(l) { continue; }
            return Some(String::from_utf8_lossy(l).into_owned());
        }
        return None;
    }
    None
}

// ---------- decodeSessionTail 原生尾部扫描 ----------

#[napi(object)]
pub struct TailScanResult {
    pub lines: Vec<String>,
    pub complete: bool,
}

fn best_frame_chain(view: &[u8]) -> Option<(usize, Vec<(usize, usize)>, Option<usize>)> {
    let mut best: Option<(usize, Vec<(usize, usize)>, usize, Option<usize>)> = None;
    let mut pos = 0usize;
    let mut attempts = 0usize;
    while attempts < 64 && pos + 4 <= view.len() {
        let Some(at) = memchr(MAGIC_BYTES[0], &view[pos..]).map(|r| pos + r) else { break };
        pos = at + 1;
        attempts += 1;
        let (ranges, torn) = frame_ranges_exact(&view[at..]);
        if ranges.is_empty() { continue; }
        let covered = ranges[ranges.len() - 1].1;
        if best.as_ref().map_or(true, |b| covered > b.2) {
            best = Some((at, ranges, covered, torn));
        }
        if torn.is_none() { break; }
    }
    best.map(|(at, ranges, _, torn)| (at, ranges, torn))
}

fn finish_tail(mut events_rev: Vec<Vec<u8>>, complete: bool) -> TailScanResult {
    events_rev.reverse();
    let lines = events_rev.iter().map(|l| String::from_utf8_lossy(l).into_owned()).collect();
    TailScanResult { lines, complete }
}

fn tail_scan_inner(file: &str, need: u32, size: u64, max_bytes: u32, before_seq: Option<f64>) -> Option<TailScanResult> {
    let mut f = File::open(file).ok()?;
    let mut events_rev: Vec<Vec<u8>> = Vec::new();
    let mut end = size;
    let mut first = true;
    loop {
        let from = end.saturating_sub(max_bytes as u64);
        f.seek(SeekFrom::Start(from)).ok()?;
        let view = read_prefix(&mut f, (end - from) as usize);
        if view.is_empty() { return None; }
        let (at, ranges, torn) = best_frame_chain(&view)?;
        if first && torn.is_some() { return None; }
        first = false;
        let mut idx: Vec<usize> = (0..ranges.len()).collect();
        for batch in idx.rchunks_mut(512) {
            let decoded: Vec<Result<Vec<u8>, String>> = batch
                .par_iter()
                .map(|&i| {
                    let (s, e) = ranges[i];
                    decompress_frame(&view[at + s..at + e])
                })
                .collect();
            for i in (0..decoded.len()).rev() {
                let Ok(text) = &decoded[i] else { return None };
                for line in text.split(|&b| b == b'\n').rev() {
                    if is_blank_js(line) { continue; }
                    if let Some(tok) = compact_type_token(line) {
                        if !tok.contains(&b'\\') && tok != b"user/message" && tok != b"assistant/message" {
                            continue;
                        }
                    }
                    let Some(probe) = parse_msg_probe(line) else { continue };
                    if !probe.text_ok { continue; }
                    if let Some(b) = before_seq {
                        if !(probe.seq_num < b) { continue; }
                    }
                    events_rev.push(line.to_vec());
                }
                if events_rev.len() >= need as usize + 1 {
                    return Some(finish_tail(events_rev, false));
                }
            }
        }
        let next_end = from + at as u64;
        if next_end >= end { return None; }
        if next_end == 0 {
            return Some(finish_tail(events_rev, true));
        }
        end = next_end;
    }
}

#[napi(js_name = "tailSessionEvents")]
pub fn tail_session_events(
    file: String,
    need: u32,
    size: f64,
    max_bytes: Option<u32>,
    before_seq: Option<f64>,
) -> Option<TailScanResult> {
    if !size.is_finite() || size < 0.0 { return None; }
    tail_scan_inner(&file, need, size as u64, max_bytes.unwrap_or(8 * 1024 * 1024), before_seq)
}

// ---------- 批量会话元数据扫描（listSessions） ----------

#[napi(object)]
pub struct SessionScanItem {
    pub workspace: String,
    pub dir: String,
    pub file: String,
    pub generation: f64,
    pub size: f64,
    pub mtime: f64,
    pub line: String,
}

fn match_log_name(name: &str) -> Option<f64> {
    let stem = if let Some(s) = name.strip_suffix(".jsonl.zstd") {
        s
    } else if let Some(s) = name.strip_suffix(".jsonl") {
        s
    } else {
        return None;
    };
    let rest = stem.strip_prefix("session")?;
    if rest.is_empty() {
        return Some(1.0);
    }
    let digits = rest.strip_prefix(".v")?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<f64>().ok()
}

fn mtime_ms_of(md: &fs::Metadata) -> f64 {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        let ticks = md.last_write_time();
        let unix_100ns = ticks.saturating_sub(116_444_736_000_000_000);
        let sec = unix_100ns / 10_000_000;
        let ns = (unix_100ns % 10_000_000) * 100;
        return sec as f64 * 1000.0 + ns as f64 / 1e6;
    }
    #[cfg(not(windows))]
    {
        md.modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }
}

struct FoundLog {
    workspace: String,
    dir: String,
    path: PathBuf,
    generation: f64,
    size: u64,
    mtime: f64,
}

fn scan_workspace_dirs(root: &Path, ws: &str) -> Vec<FoundLog> {
    let ws_path = root.join(ws);
    let Ok(rd) = fs::read_dir(&ws_path) else { return Vec::new() };
    let mut dirs: Vec<(String, PathBuf)> = Vec::new();
    for entry in rd.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) { continue; }
        dirs.push((entry.file_name().to_string_lossy().into_owned(), entry.path()));
    }
    dirs.sort_by(|a, b| a.0.cmp(&b.0));
    let mut out = Vec::new();
    for (dir_name, dir_path) in dirs {
        let Ok(rd) = fs::read_dir(&dir_path) else { continue };
        let mut entries: Vec<(String, PathBuf, fs::Metadata)> = Vec::new();
        for e in rd.flatten() {
            if let (Ok(n), Ok(md)) = (e.file_name().into_string(), e.metadata()) {
                if md.is_file() {
                    entries.push((n, e.path(), md));
                }
            }
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        let mut best: Option<(PathBuf, f64, u64, f64)> = None;
        for (name, path, md) in entries {
            let Some(gen) = match_log_name(&name) else { continue };
            if best.as_ref().map_or(true, |b| gen > b.1) {
                best = Some((path, gen, md.len(), mtime_ms_of(&md)));
            }
        }
        if let Some((path, generation, size, mtime)) = best {
            out.push(FoundLog {
                workspace: ws.to_string(),
                dir: dir_name,
                path,
                generation,
                size,
                mtime,
            });
        }
    }
    out
}

#[napi(js_name = "scanSessionFiles")]
pub fn scan_session_files(root: String) -> Vec<SessionScanItem> {
    let root_p = PathBuf::from(&root);
    let Ok(rd) = fs::read_dir(&root_p) else { return Vec::new() };
    let mut workspaces: Vec<String> = Vec::new();
    for e in rd.flatten() {
        if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            workspaces.push(e.file_name().to_string_lossy().into_owned());
        }
    }
    workspaces.sort();
    // collect Vec<Vec<_>> 再按工作区排序后的顺序拼接：V8 稳定排序在 updatedAt 平局时保持与 JS 相同的插入序
    let nested: Vec<Vec<FoundLog>> = workspaces.par_iter().map(|ws| scan_workspace_dirs(&root_p, ws)).collect();
    let ordered: Vec<FoundLog> = nested.into_iter().flatten().collect();
    ordered
        .into_par_iter()
        .map(|f| SessionScanItem {
            line: head_line_of_file(&f.path, 65536),
            workspace: f.workspace,
            dir: f.dir,
            file: f.path.to_string_lossy().into_owned(),
            generation: f.generation,
            size: f.size as f64,
            mtime: f.mtime,
        })
        .collect()
}
