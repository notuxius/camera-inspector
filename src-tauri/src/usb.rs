
use crate::camera::{CountKind, ErrorSource, Reading, ShutterCount, Source};
use crate::ptp::{le16, le32, le64, DeviceInfo, Direction, Transport, GET_DEVICE_INFO, GET_PROPERTY};
use std::io;

pub const FULL: u8 = 1;
pub const READ_ONLY: u8 = 2;
pub const UNAVAILABLE: u8 = 4;
pub const BUSY: u8 = 8;
pub const UNFORMATTED: u8 = 16;
pub const ACCESS_ERROR: u8 = 32;

const LUMIX_GET_SETUP_INFO: u16 = 0x9414;
const LUMIX_USAGE_REQUEST: u32 = 0x15C00010;
const LUMIX_USAGE_REPLY: u32 = 0x15C00011;

pub fn read_lumix_usage(transport: &mut impl Transport, reading: &mut Reading, vendor: u16) -> io::Result<()> {
    if vendor != 0x04da {
        return Ok(());
    }
    let optional_read = |transport: &mut _, operation, args: &[u32]| {
        match Transport::read(transport, operation, args) {
            Err(error) if error.kind() != io::ErrorKind::NotConnected => Ok(None),
            reply => reply,
        }
    };
    let Some(info) = optional_read(transport, GET_DEVICE_INFO, &[])?
        .and_then(|data| DeviceInfo::parse(&data, Source::Usb).ok()) else { return Ok(()) };
    let model = info.reading.model.to_ascii_uppercase();
    let firmware = info.reading.firmware.as_deref().unwrap_or_default().to_ascii_lowercase();
    let firmware = firmware.strip_prefix("ver.").or_else(|| firmware.strip_prefix('v'))
        .unwrap_or(&firmware).trim();
    let expected = match model.as_str() {
        "DC-S1RM2" => ["1.5", "1.50"],
        "DC-S5M2" => ["3.7", "3.70"],
        "DC-S5" => ["2.9", "2.90"],
        "DC-L10" => ["1.2", "1.20"],
        "DC-S1M2" => ["1.4", "1.40"],
        _ => return Ok(()),
    };
    // LUMERIAN hardware results establish the meanings for these model and firmware pairs.
    if !expected.contains(&firmware) || !info.operations.contains(&LUMIX_GET_SETUP_INFO) {
        return Ok(());
    }
    let Some(data) = optional_read(transport, LUMIX_GET_SETUP_INFO, &[LUMIX_USAGE_REQUEST])? else {
        return Ok(());
    };
    if let Some((power_wake, shutter)) = lumix_counters(&data, model == "DC-L10") {
        reading.power_wake_count = (power_wake != u32::MAX).then_some(power_wake);
        reading.count = (shutter != u32::MAX)
            .then(|| ShutterCount::live(shutter, CountKind::Mechanical, LUMIX_USAGE_REPLY, false));
        reading.model = info.reading.model;
        reading.firmware = info.reading.firmware;
        reading.serial = info.reading.serial.or_else(|| reading.serial.take());
        if reading.maker == "—" && info.reading.maker != "—" {
            reading.maker = info.reading.maker;
        }
    }
    Ok(())
}

fn lumix_counters(mut data: &[u8], exact_size: bool) -> Option<(u32, u32)> {
    let mut counters = None;
    while !data.is_empty() {
        let (header, remainder) = data.split_at_checked(8)?;
        let (payload, remainder) = remainder.split_at_checked(le32(&header[4..]) as usize)?;
        if le32(header) == LUMIX_USAGE_REPLY {
            if counters.is_some() || payload.len() < 146 || (exact_size && payload.len() != 146) {
                return None;
            }
            counters = Some((le32(&payload[128..]), le32(&payload[132..])));
        }
        data = remainder;
    }
    counters
}

pub fn read_status(
    transport: &mut impl Transport, reading: &mut Reading, vendor: u16,
) -> io::Result<()> {
    let property = match vendor {
        0x04b0 => Some((GET_PROPERTY, 0xD1B2, ErrorSource::NikonDisplay)),
        0x04cb => Some((GET_PROPERTY, 0xD21B, ErrorSource::FujifilmDevice)),
        0x054c if reading.maker.to_ascii_uppercase().starts_with("SONY") =>
            Some((0x9204, 0xD251, ErrorSource::SonyTemperature)),
        _ => None,
    };
    if let Some((operation, property, source)) = property {
        if let Some(data) = transport.read(operation, &[property])? {
            let code = match (source, data.as_slice()) {
                (ErrorSource::FujifilmDevice, [_, _]) => Some(u32::from(le16(&data))),
                (ErrorSource::NikonDisplay | ErrorSource::SonyTemperature, [value]) => Some(u32::from(*value)),
                _ => None,
            };
            if let Some(code) = code {
                reading.device_error_code = Some(code);
                reading.error_source = source;
            }
        }
    }
    Ok(())
}

pub fn read_storage(transport: &mut impl Transport, vendor: u16) -> io::Result<Option<u8>> {
    let reply = transport.execute(0x1004, &[], Direction::In)?;
    let Some(data) = reply.data.filter(|data| data.len() >= 4) else {
        return Ok(storage_response(reply.code, vendor));
    };
    let count = le32(&data) as usize;
    if count > 16 || data.len() != 4 + count * 4 {
        return Ok(None);
    }
    let mut issues = None;
    for id in data[4..].chunks_exact(4).map(le32).filter(|id| id & 0xffff != 0 && *id != u32::MAX) {
        let reply = transport.execute(0x1005, &[id], Direction::In)?;
        let item = if let Some(data) = reply.data.filter(|data| data.len() >= 28) {
            classify_storage(
                Some(u32::from(le16(&data))),
                Some(u32::from(le16(&data[4..]))),
                Some(le64(&data[6..])),
                Some(le64(&data[14..])),
            )
        } else {
            storage_response(reply.code, vendor)
        };
        if let Some(item) = item {
            issues = Some(issues.unwrap_or_default() | item);
        }
    }
    Ok(issues)
}

pub fn classify_storage(kind: Option<u32>, access: Option<u32>, capacity: Option<u64>, free: Option<u64>) -> Option<u8> {
    if matches!(kind, Some(1 | 2 | 5..)) {
        return None;
    }
    let space = capacity.zip(free).is_some_and(|(capacity, free)| 0 < capacity && capacity < u64::MAX && free <= capacity);
    let readonly = matches!(access, Some(1 | 2));
    let result = if readonly { READ_ONLY } else { 0 } | if space && free == Some(0) { FULL } else { 0 };
    (space || access.is_some_and(|value| value <= 2)).then_some(result)
}

fn storage_response(response: u16, vendor: u16) -> Option<u8> {
    match (response, vendor) {
        (0x200C, _) => Some(FULL),
        (0x200E, _) => Some(READ_ONLY),
        (0x2013, _) => Some(UNAVAILABLE),
        (0x2019, _) => Some(BUSY),
        (0x200F, _) | (0xA021, 0x04b0) => Some(ACCESS_ERROR),
        (0xA022, 0x04b0) => Some(UNFORMATTED),
        _ => None,
    }
}
