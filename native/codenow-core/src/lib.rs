//! dsh-codenow 原生核心（Node-API / napi-rs）。
//!
//! 只做经实测占大头的冷路径：一次原生调用完成 zstd 多帧解压（并行）、行扫描、白名单事件提取，
//! 只把命中的事件以紧凑 JSON 返回给 JS。热路径（面板轮询）由 TS 层的缓存/预过滤负责。
//!
//! 约定：
//! - `NATIVE_ABI` 与 TS 加载器里的 `NATIVE_ABI` 必须一致，不一致时加载器回退 JS 实现；
//! - 语义与 `src/host/session.ts` 的 `zstdFrameRanges` / `decodeSession` / `readSessionEvents` 逐条对齐，
//!   由 `test/native.test.mjs` 做差分验证；
//! - 失败一律返回 JS Error（不 panic 跨 FFI，不 abort 宿主）。

use napi_derive::napi;
use rayon::prelude::*;
use std::collections::HashSet;
use std::fs;
use std::io::Read;

const ZSTD_MAGIC: u32 = 0xFD2F_B528;
const NATIVE_ABI: u32 = 1;

fn frame_ranges(buf: &[u8]) -> Vec<(usize, usize)> {
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let n = buf.len();
    let mut offset = 0usize;
    while n - offset >= 4 {
        let start = offset;
        if u32::from_le_bytes([buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]]) != ZSTD_MAGIC {
            break;
        }
        offset += 4;
        if offset >= n {
            break;
        }
        let descriptor = buf[offset];
        offset += 1;
        if (descriptor & 24) != 0 {
            break; // 保留位必须为 0
        }
        let content_size_flag = descriptor >> 6;
        let single_segment = (descriptor & 32) != 0;
        let checksum = (descriptor & 4) != 0;
        let dict_flag = descriptor & 3;
        let content_size_bytes: usize = if content_size_flag == 0 {
            if single_segment { 1 } else { 0 }
        } else {
            1usize << content_size_flag
        };
        let header_bytes = (if single_segment { 0 } else { 1 })
            + (if dict_flag == 3 { 4 } else { dict_flag as usize })
            + content_size_bytes;
        if n - offset < header_bytes {
            break;
        }
        offset += header_bytes;
        let mut complete = false;
        loop {
            if n - offset < 3 {
                break;
            }
            let bh = (buf[offset] as u32)
                | ((buf[offset + 1] as u32) << 8)
                | ((buf[offset + 2] as u32) << 16);
            offset += 3;
            let last_block = (bh & 1) != 0;
            let block_type = (bh >> 1) & 3;
            if block_type == 3 {
                break; // 保留块类型
            }
            let payload: usize = if block_type == 1 { 1 } else { (bh >> 3) as usize };
            if n - offset < payload {
                break;
            }
            offset += payload;
            if last_block {
                complete = true;
                break;
            }
        }
        if !complete {
            break;
        }
        if checksum {
            if n - offset < 4 {
                break;
            }
            offset += 4;
        }
        ranges.push((start, offset));
    }
    ranges
}

fn decompress_frame(frame: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut dec = zstd::stream::read::Decoder::with_buffer(frame).map_err(|e| format!("zstd: {e}"))?;
    dec.read_to_end(&mut out).map_err(|e| format!("zstd: {e}"))?;
    Ok(out)
}

/// 严格整条解码：有任何未覆盖的尾部字节（torn）都报错，与 JS `decodeSession` 一致。
fn decode_all_strict(buf: &[u8]) -> Result<Vec<u8>, String> {
    let ranges = frame_ranges(buf);
    let covered = ranges.last().map(|r| r.1).unwrap_or(0);
    if covered != buf.len() {
        return Err(format!("session 日志在字节 {covered} 处断裂"));
    }
    let frames: Result<Vec<Vec<u8>>, String> = ranges
        .par_iter()
        .map(|&(s, e)| decompress_frame(&buf[s..e]))
        .collect();
    let frames = frames?;
    let total: usize = frames.iter().map(|f| f.len()).sum();
    let mut out = Vec::with_capacity(total);
    for f in &frames {
        out.extend_from_slice(f);
    }
    Ok(out)
}

fn is_blank(line: &[u8]) -> bool {
    line.iter().all(|c| c.is_ascii_whitespace())
}

/// 单遍流式解码多帧（zstd 流本身支持串联帧），用于对比逐帧并行解码的开销。
fn decode_all_stream(buf: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(buf.len() * 4);
    let mut dec = zstd::stream::read::Decoder::with_buffer(buf).map_err(|e| format!("zstd: {e}"))?;
    dec.read_to_end(&mut out).map_err(|e| format!("zstd: {e}"))?;
    Ok(out)
}

/// 自检/基准：返回单遍流式解码后的字节数。
#[napi(js_name = "decodeLength")]
pub fn decode_length(file: String) -> napi::Result<u32> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    let text = decode_all_stream(&buf).map_err(napi::Error::from_reason)?;
    Ok(text.len() as u32)
}

/// 与 JS `readSessionEvents(file, types)` 同语义：返回 JSON 数组字符串（事件对象原样）。
#[napi(js_name = "readSessionEvents")]
pub fn read_session_events(file: String, types: Option<Vec<String>>) -> napi::Result<String> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    // 严格性先于解码：帧结构必须完整覆盖整份文件，否则与 JS decodeSession 一样报 torn。
    let covered = frame_ranges(&buf).last().map(|r| r.1).unwrap_or(0);
    if covered != buf.len() {
        return Err(napi::Error::from_reason(format!("session 日志在字节 {covered} 处断裂")));
    }
    let text = decode_all_parallel(&buf).map_err(napi::Error::from_reason)?;
    let set: Option<HashSet<String>> = types.map(|v| v.into_iter().collect());
    let mut events: Vec<serde_json::Value> = Vec::new();
    for line in text.split(|&b| b == b'\n') {
        if is_blank(line) {
            continue;
        }
        let mut found: Option<String> = None;
        if set.is_some() && line.starts_with(b"{\"type\":\"") {
            if let Some(pos) = line[9..].iter().position(|&c| c == b'"') {
                if let Ok(t) = std::str::from_utf8(&line[9..9 + pos]) {
                    found = Some(t.to_string());
                }
            }
        }
        if let (Some(set), Some(t)) = (&set, &found) {
            if !set.contains(t) {
                continue;
            }
        }
        let value: serde_json::Value = match serde_json::from_slice(line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(set) = &set {
            if found.is_none() {
                let t = value.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if !set.contains(t) {
                    continue;
                }
            }
        }
        events.push(value);
    }
    serde_json::to_string(&events).map_err(|e| napi::Error::from_reason(format!("serialize: {e}")))
}

/// 按帧边界切块、块内流式解码、块间并行：绕开逐帧解码的分配开销，同时用满多核。
fn decode_all_parallel(buf: &[u8]) -> Result<Vec<u8>, String> {
    // 空文件是合法输入（新建/刚截断的会话）：JS 侧 decodeSession('') 返回 ''，原生必须同语义。
    if buf.is_empty() {
        return Ok(Vec::new());
    }
    let ranges = frame_ranges(buf);
    if ranges.is_empty() {
        return Err("session 日志在字节 0 处断裂".to_string());
    }
    let threads = rayon::current_num_threads().max(1);
    let chunk = (ranges.len() + threads - 1) / threads;
    let chunks: Vec<(usize, usize)> = ranges
        .chunks(chunk)
        .map(|c| (c[0].0, c[c.len() - 1].1))
        .collect();
    let parts: Result<Vec<Vec<u8>>, String> = chunks
        .par_iter()
        .map(|&(s, e)| decode_all_stream(&buf[s..e]))
        .collect();
    let parts = parts?;
    let total: usize = parts.iter().map(|p| p.len()).sum();
    let mut out = Vec::with_capacity(total);
    for p in &parts {
        out.extend_from_slice(p);
    }
    Ok(out)
}

/// 自检/基准：返回逐帧并行解码后的字节数。
#[napi(js_name = "decodeLengthParallel")]
pub fn decode_length_parallel(file: String) -> napi::Result<u32> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    let covered = frame_ranges(&buf).last().map(|r| r.1).unwrap_or(0);
    if covered != buf.len() {
        return Err(napi::Error::from_reason(format!("session 日志在字节 {covered} 处断裂")));
    }
    let text = decode_all_parallel(&buf).map_err(napi::Error::from_reason)?;
    Ok(text.len() as u32)
}

/// 与 JS `readSessionEvents` 同语义，但不做 JSON 解析/序列化：返回命中白名单的原始行（`\n` 连接），
/// 由 JS 侧 `JSON.parse` 逐行解析（V8 的解析器比 serde_json::Value 快得多）。
#[napi(js_name = "readSessionLines")]
pub fn read_session_lines(file: String, types: Option<Vec<String>>) -> napi::Result<String> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    let covered = frame_ranges(&buf).last().map(|r| r.1).unwrap_or(0);
    if covered != buf.len() {
        return Err(napi::Error::from_reason(format!("session 日志在字节 {covered} 处断裂")));
    }
    let text = decode_all_parallel(&buf).map_err(napi::Error::from_reason)?;
    let set: Option<HashSet<String>> = types.map(|v| v.into_iter().collect());
    let mut out = String::with_capacity(text.len() / 4);
    let mut first = true;
    for line in text.split(|&b| b == b'\n') {
        if is_blank(line) {
            continue;
        }
        if let Some(set) = &set {
            if line.starts_with(b"{\"type\":\"") {
                let pos = line[9..].iter().position(|&c| c == b'"');
                match pos {
                    Some(p) => {
                        let t = std::str::from_utf8(&line[9..9 + p]).unwrap_or("");
                        if !set.contains(t) {
                            continue;
                        }
                    }
                    None => {} // 没找到收尾引号：交给 JS 整行解析后再判定
                }
            }
        }
        if !first {
            out.push('\n');
        }
        first = false;
        match std::str::from_utf8(line) {
            Ok(s) => out.push_str(s),
            Err(_) => continue, // 非法 UTF-8 行 JS 侧 JSON.parse 也会失败，跳过
        }
    }
    Ok(out)
}

/// 与 `readSessionLines` 相同，但**每一行非空行都必须是合法 JSON**，否则报错。
/// 给 `readLeadReceipts` 用：只有完整、稳定的日志才能证明消息未入箱（与旧 JS 的 `JSON.parse` 抛错→null 一致）。
#[napi(js_name = "readSessionLinesStrict")]
pub fn read_session_lines_strict(file: String, types: Option<Vec<String>>) -> napi::Result<String> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    let covered = frame_ranges(&buf).last().map(|r| r.1).unwrap_or(0);
    if covered != buf.len() {
        return Err(napi::Error::from_reason(format!("session 日志在字节 {covered} 处断裂")));
    }
    let text = decode_all_parallel(&buf).map_err(napi::Error::from_reason)?;
    let set: Option<HashSet<String>> = types.map(|v| v.into_iter().collect());
    let mut out = String::with_capacity(text.len() / 4);
    let mut first = true;
    for line in text.split(|&b| b == b'\n') {
        if is_blank(line) {
            continue;
        }
        // 严格校验：任何一行不是合法 JSON 都视为日志不可信。
        serde_json::from_slice::<serde::de::IgnoredAny>(line)
            .map_err(|e| napi::Error::from_reason(format!("invalid json line: {e}")))?;
        if let Some(set) = &set {
            if line.starts_with(b"{\"type\":\"") {
                if let Some(p) = line[9..].iter().position(|&c| c == b'"') {
                    let t = std::str::from_utf8(&line[9..9 + p]).unwrap_or("");
                    if !set.contains(t) {
                        continue;
                    }
                }
            }
        }
        if !first {
            out.push('\n');
        }
        first = false;
        match std::str::from_utf8(line) {
            Ok(s) => out.push_str(s),
            Err(_) => return Err(napi::Error::from_reason("invalid utf8 line".to_string())),
        }
    }
    Ok(out)
}

/// ABI 版本号；加载器用它确认 JS 与原生模块匹配。
#[napi(js_name = "nativeAbi")]
pub fn native_abi() -> u32 {
    NATIVE_ABI
}

/// 仅返回完整帧覆盖的字节数（调试/自检用）。
#[napi(js_name = "frameCoverage")]
pub fn frame_coverage(file: String) -> napi::Result<u32> {
    let buf = fs::read(&file).map_err(|e| napi::Error::from_reason(format!("read {file}: {e}")))?;
    let ranges = frame_ranges(&buf);
    Ok(ranges.last().map(|r| r.1 as u32).unwrap_or(0))
}


