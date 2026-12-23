//! `parseUsageLedger`：流式读取 cost-meter ledger.json，只物化单日 `Value`（不建整本 DOM）。
//! 任何边界情况一律返回 `Ok(None)` 交给 JS 原路径处理，保证与 JS 版字节级等价。

use napi::bindgen_prelude::Uint8Array;
use napi_derive::napi;
use serde::de::{self, DeserializeSeed, Deserializer, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

const FIELDS: [&str; 7] = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "calls", "cost"];

#[derive(Default, Clone)]
struct Acc {
    vals: [f64; 7],
    last_at: f64,
    days: u64,
    cny_days: u64,
    cost_cny: Option<f64>,
    cny_seen: bool,
}

#[derive(Default)]
struct LedgerData {
    totals: [f64; 7],
    totals_cny: Option<f64>,
    trend: Vec<(String, [f64; 6])>,
    sessions: Vec<(String, Acc)>,
    session_idx: HashMap<String, usize>,
    models: Vec<(String, String, String, Acc)>,
    model_idx: HashMap<String, usize>,
}

fn is_canonical_index_key(k: &str) -> bool {
    if k.is_empty() || (k.len() > 1 && k.starts_with('0')) || !k.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    matches!(k.parse::<u64>(), Ok(v) if v < 4_294_967_295)
}

fn field_num(obj: &Value, key: &str) -> Result<f64, ()> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(0.0),
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()).ok_or(()),
        _ => Err(()),
    }
}

fn finite_cny(obj: &Value) -> Option<f64> {
    match obj.get("costCny") {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()),
        _ => None,
    }
}

fn js_num_str(n: &serde_json::Number) -> String {
    match n.to_string().strip_suffix(".0") {
        Some(rest) => rest.to_string(),
        None => n.to_string(),
    }
}

fn provider_model_of(key: &str) -> (String, String) {
    match key.split_once(':') {
        Some((p, m)) => (p.to_string(), m.to_string()),
        None => (key.to_string(), String::new()),
    }
}

fn accumulate_day(d: &mut LedgerData, date: &str, day: &Value, models: &[(String, Value)], keep: &HashSet<String>) -> Result<(), ()> {
    let mut dvals = [0.0_f64; 7];
    for i in 0..7 {
        dvals[i] = field_num(day, FIELDS[i])?;
        d.totals[i] += dvals[i];
        if !d.totals[i].is_finite() {
            return Err(());
        }
    }
    if let Some(c) = finite_cny(day) {
        d.totals_cny = Some(d.totals_cny.unwrap_or(0.0) + c);
    }
    if keep.contains(date) {
        d.trend.push((
            date.to_string(),
            [dvals[0], dvals[1], dvals[2], dvals[3], dvals[5], dvals[6]],
        ));
    }
    if let Some(Value::Array(sessions)) = day.get("sessions") {
        for s in sessions {
            if !s.is_object() {
                continue;
            }
            let id = match s.get("id") {
                None | Some(Value::Null) => continue,
                Some(Value::String(sv)) => sv.clone(),
                Some(Value::Number(n)) => js_num_str(n),
                _ => return Err(()),
            };
            if id.is_empty() {
                continue;
            }
            let at = field_num(s, "at")?;
            let mut svals = [0.0_f64; 7];
            for i in 0..7 {
                svals[i] = field_num(s, FIELDS[i])?;
            }
            let idx = *d.session_idx.entry(id.clone()).or_insert_with(|| {
                let pos = d.sessions.len();
                d.sessions.push((id.clone(), Acc::default()));
                pos
            });
            let acc = &mut d.sessions[idx].1;
            for i in 0..7 {
                acc.vals[i] += svals[i];
                if !acc.vals[i].is_finite() {
                    return Err(());
                }
            }
            acc.last_at = acc.last_at.max(at);
            acc.days += 1;
            if let Some(c) = finite_cny(s) {
                acc.cost_cny = Some(acc.cost_cny.unwrap_or(0.0) + c);
                acc.cny_days += 1;
            }
        }
    }
    for (key, m) in models {
        let mut mvals = [0.0_f64; 7];
        for i in 0..7 {
            mvals[i] = field_num(m, FIELDS[i])?;
        }
        let idx = *d.model_idx.entry(key.clone()).or_insert_with(|| {
            let (p, md) = provider_model_of(key);
            let pos = d.models.len();
            d.models.push((key.clone(), p, md, Acc::default()));
            pos
        });
        let acc = &mut d.models[idx].3;
        for i in 0..7 {
            acc.vals[i] += mvals[i];
            if !acc.vals[i].is_finite() {
                return Err(());
            }
        }
        if let Some(c) = finite_cny(m) {
            acc.cost_cny = Some(acc.cost_cny.unwrap_or(0.0) + c);
            acc.cny_seen = true;
        }
    }
    Ok(())
}

struct DaySeed;
impl<'de> DeserializeSeed<'de> for DaySeed {
    type Value = (Value, Vec<(String, Value)>);
    fn deserialize<D: Deserializer<'de>>(self, des: D) -> Result<Self::Value, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = (Value, Vec<(String, Value)>);
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("day") }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_str<E: de::Error>(self, _: &str) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_string<E: de::Error>(self, _: String) -> Result<Self::Value, E> { Ok((Value::Null, Vec::new())) }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok((Value::Array(Vec::new()), Vec::new()))
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut obj = serde_json::Map::new();
                let mut models = Vec::new();
                while let Some(k) = map.next_key::<String>()? {
                    if k == "byProviderModel" {
                        models = map.next_value_seed(ModelsSeed)?;
                    } else {
                        obj.insert(k, map.next_value::<Value>()?);
                    }
                }
                Ok((Value::Object(obj), models))
            }
        }
        des.deserialize_any(V)
    }
}

struct ModelsSeed;
impl<'de> DeserializeSeed<'de> for ModelsSeed {
    type Value = Vec<(String, Value)>;
    fn deserialize<D: Deserializer<'de>>(self, des: D) -> Result<Self::Value, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Vec<(String, Value)>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("byProviderModel object or null") }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(Vec::new()) }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut out = Vec::new();
                let mut seen = HashSet::new();
                while let Some(key) = map.next_key::<String>()? {
                    if !seen.insert(key.clone()) { return Err(de::Error::custom("dup model key")); }
                    let m: Value = map.next_value()?;
                    if !m.is_object() && !m.is_null() { return Err(de::Error::custom("model not object")); }
                    out.push((key, m));
                }
                Ok(out)
            }
        }
        des.deserialize_any(V)
    }
}

struct DaysSeed<'a> {
    keep: &'a HashSet<String>,
}

impl<'a, 'de> DeserializeSeed<'de> for DaysSeed<'a> {
    type Value = LedgerData;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        struct V<'a> {
            keep: &'a HashSet<String>,
        }
        impl<'a, 'de> Visitor<'de> for V<'a> {
            type Value = LedgerData;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("days object or null")
            }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
                Ok(LedgerData::default())
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut out = LedgerData::default();
                let mut seen: HashSet<String> = HashSet::new();
                while let Some(k) = map.next_key::<String>()? {
                    if is_canonical_index_key(&k) || !seen.insert(k.clone()) {
                        return Err(de::Error::custom("unsupported days key"));
                    }
                    let (day, models): (Value, Vec<(String, Value)>) = map.next_value_seed(DaySeed)?;
                    accumulate_day(&mut out, &k, &day, &models, self.keep)
                        .map_err(|_| de::Error::custom("unsupported numeric field"))?;
                }
                Ok(out)
            }
        }
        d.deserialize_any(V { keep: self.keep })
    }
}

struct RootOut {
    currency: String,
    data: LedgerData,
}

struct RootSeed<'a> {
    keep: &'a HashSet<String>,
}

impl<'a, 'de> DeserializeSeed<'de> for RootSeed<'a> {
    type Value = RootOut;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        struct V<'a> {
            keep: &'a HashSet<String>,
        }
        impl<'a, 'de> Visitor<'de> for V<'a> {
            type Value = RootOut;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("ledger root object or null")
            }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
                Ok(RootOut { currency: "USD".to_string(), data: LedgerData::default() })
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut config: Option<Value> = None;
                let mut data: Option<LedgerData> = None;
                while let Some(k) = map.next_key::<String>()? {
                    match k.as_str() {
                        "config" => config = Some(map.next_value::<Value>()?),
                        "days" => {
                            if data.is_some() {
                                return Err(de::Error::custom("duplicate days"));
                            }
                            data = Some(map.next_value_seed(DaysSeed { keep: self.keep })?);
                        }
                        _ => {
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                let mut currency = "USD".to_string();
                if let Some(cv) = &config {
                    if !cv.is_null() {
                        if !cv.is_object() {
                            return Err(de::Error::custom("config not object"));
                        }
                        if let Some(c) = cv.get("currency") {
                            if !c.is_null() && !c.is_string() {
                                return Err(de::Error::custom("currency not string"));
                            }
                        }
                        if let Some(s) = cv.get("currency").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                            currency = s.to_string();
                        }
                    }
                }
                Ok(RootOut {
                    currency,
                    data: data.unwrap_or_default(),
                })
            }
        }
        d.deserialize_any(V { keep: self.keep })
    }
}

fn fmt_num(out: &mut String, v: f64) -> Result<(), ()> {
    if !v.is_finite() {
        return Err(());
    }
    if v == 0.0 {
        out.push('0');
    } else if v.fract() == 0.0 && v.abs() < 1e21 {
        let _ = write!(out, "{:.0}", v);
    } else {
        out.push_str(&serde_json::to_string(&v).map_err(|_| ())?);
    }
    Ok(())
}

fn fmt_fields(out: &mut String, vals: &[f64], trend: bool) -> Result<(), ()> {
    if trend {
        for (i, name) in ["input", "output", "cacheRead", "cacheWrite", "calls", "cost"].iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push('"');
            out.push_str(name);
            out.push_str("\":");
            fmt_num(out, vals[i])?;
        }
    } else {
        for (i, name) in FIELDS.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push('"');
            out.push_str(name);
            out.push_str("\":");
            fmt_num(out, vals[i])?;
        }
    }
    Ok(())
}

fn serialize_ledger(cur: &str, d: &LedgerData) -> Result<String, ()> {
    let mut out = String::with_capacity(16 * 1024);
    out.push_str("{\"currency\":");
    out.push_str(&serde_json::to_string(cur).map_err(|_| ())?);
    out.push_str(",\"trend\":[");
    for (i, (date, vals)) in d.trend.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"date\":");
        out.push_str(&serde_json::to_string(date).map_err(|_| ())?);
        out.push(',');
        fmt_fields(&mut out, vals, true)?;
        out.push('}');
    }
    out.push_str("],\"totals\":{");
    fmt_fields(&mut out, &d.totals, false)?;
    if let Some(c) = d.totals_cny {
        out.push_str(",\"costCny\":");
        fmt_num(&mut out, c)?;
    }
    out.push_str("},\"perSession\":[");
    for (i, (id, a)) in d.sessions.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push('[');
        out.push_str(&serde_json::to_string(id).map_err(|_| ())?);
        out.push_str(",{");
        fmt_fields(&mut out, &a.vals, false)?;
        out.push_str(",\"lastAt\":");
        fmt_num(&mut out, a.last_at)?;
        if a.days > 0 && a.cny_days == a.days {
            if let Some(c) = a.cost_cny {
                out.push_str(",\"costCny\":");
                fmt_num(&mut out, c)?;
            }
        }
        out.push_str("}]");
    }
    out.push_str("],\"byProviderModel\":[");
    for (i, (key, p, m, a)) in d.models.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push('[');
        out.push_str(&serde_json::to_string(key).map_err(|_| ())?);
        out.push_str(",{\"key\":");
        out.push_str(&serde_json::to_string(key).map_err(|_| ())?);
        out.push_str(",\"provider\":");
        out.push_str(&serde_json::to_string(p).map_err(|_| ())?);
        out.push_str(",\"model\":");
        out.push_str(&serde_json::to_string(m).map_err(|_| ())?);
        out.push(',');
        fmt_fields(&mut out, &a.vals, false)?;
        if a.cny_seen {
            if let Some(c) = a.cost_cny {
                out.push_str(",\"costCny\":");
                fmt_num(&mut out, c)?;
            }
        }
        out.push_str("}]");
    }
    out.push_str("]}");
    Ok(out)
}

#[napi(js_name = "parseUsageLedger")]
pub fn parse_usage_ledger(buf: Uint8Array, keep_dates: Vec<String>) -> napi::Result<Option<String>> {
    let keep: HashSet<String> = keep_dates.into_iter().collect();
    let mut de = serde_json::Deserializer::from_slice(&buf);
    let parsed = RootSeed { keep: &keep }.deserialize(&mut de);
    match parsed {
        Ok(root) => {
            if de.end().is_err() {
                return Ok(None);
            }
            match serialize_ledger(&root.currency, &root.data) {
                Ok(s) => Ok(Some(s)),
                Err(_) => Ok(None),
            }
        }
        Err(_) => Ok(None),
    }
}
