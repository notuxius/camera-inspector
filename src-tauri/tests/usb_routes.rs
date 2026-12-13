
use camera_inspector::{
    camera::{CountKind, Reading, ShutterCount, Source},
    canon::{self, LEGACY_PROPERTY, RELEASE_PROPERTY},
    ptp::{Direction, Reply, Transport, GET_DEVICE_INFO, OK},
    usb,
};
use std::{collections::VecDeque, io};

struct Step {
    operation: u16,
    args: Vec<u32>,
    result: io::Result<Reply>,
    mode: u8,
}

struct Camera(VecDeque<Step>);

impl Camera {
    fn expect(steps: Vec<Step>) -> Self {
        Self(steps.into())
    }

    fn complete(self) {
        assert!(self.0.is_empty(), "camera session left commands pending");
    }
}

impl Transport for Camera {
    fn execute(&mut self, operation: u16, args: &[u32], direction: Direction<'_>) -> io::Result<Reply> {
        let next = self.0.pop_front().unwrap_or_else(|| panic!("unexpected PTP operation {operation:#06x}"));
        assert_eq!(operation, next.operation);
        assert_eq!(args, next.args);
        let mode = match direction {
            Direction::None => 0,
            Direction::In => 1,
            Direction::Out(bytes) => {
                let name = if bytes.starts_with(b"MonOpen\0") {
                    assert_eq!(bytes.len(), 36);
                    2
                } else if bytes.starts_with(b"MonReadAndGetData\0") {
                    assert_eq!(bytes.len(), 86);
                    match &bytes[46..50] {
                        [0x01, 0x10, 0, 0] => 3,
                        [0x0b, 0x10, 0, 0] => 5,
                        _ => panic!("unexpected monitor address"),
                    }
                } else {
                    assert!(bytes.starts_with(b"MonClose\0"));
                    assert_eq!(bytes.len(), 37);
                    4
                };
                name
            }
        };
        assert_eq!(mode, next.mode);
        next.result
    }
}

fn read(operation: u16, args: &[u32], data: Option<Vec<u8>>) -> Step {
    let code = if data.is_some() { OK } else { 0x2005 };
    Step { operation, args: args.to_vec(), result: Ok(Reply { code, data }), mode: 1 }
}

fn control(operation: u16, argument: u32, code: u16) -> Step {
    Step { operation, args: vec![argument], result: Ok(Reply { code, data: None }), mode: 0 }
}

fn monitor(argument: u32, mode: u8, code: u16) -> Step {
    Step { operation: 0x9052, args: vec![0, argument], result: Ok(Reply { code, data: None }), mode }
}

fn release(value: u32) -> Vec<u8> {
    [28, 0xC189, RELEASE_PROPERTY, 16, 1, value, value + 1000]
        .into_iter().flat_map(u32::to_le_bytes).collect()
}

fn camera(product: u16) -> Reading {
    Reading::new(canon::usb_model(Some((0x04a9, product))).unwrap(), "Canon".into(), Source::Usb)
}

#[test]
fn eos_6d_mark_ii_wifi_skips_the_legacy_request_and_finishes_the_scan() {
    for (code, percent, low) in [(5, Some(25), false), (0, None, true), (u32::MAX, None, false)] {
        let mut reading = Reading::new("Canon EOS 6D Mark II".into(), "Canon".into(), Source::Wifi);
        let battery = [16u32, 0xC189, 0xD111, code].into_iter().flat_map(u32::to_le_bytes).collect();
        let mut transport = Camera::expect(vec![
            control(0x9114, 1, OK), control(0x9115, 1, OK), read(0x9108, &[], Some(vec![])),
            read(0x9116, &[], Some(battery)), read(0x9116, &[], None),
            control(0x9127, RELEASE_PROPERTY, OK), read(0x9116, &[], None),
            control(0x9115, 0, OK), control(0x9114, 0, OK),
        ]);
        canon::read_eos(&mut transport, &mut reading, Some(&[0x9114, 0x9115, 0x9108, 0x9116, 0x9127]), false).unwrap();
        transport.complete();
        assert_eq!(reading.battery, percent);
        assert_eq!(reading.battery_low, low);
        assert_eq!(reading.count, None);
    }
}

#[test]
fn emulates_all_thirty_canon_routes_at_the_ptp_boundary() {
    for product in [0x3199, 0x319a, 0x323a, 0x3250, 0x3253, 0x326f] {
        let mut reading = camera(product);
        let mut transport = Camera::expect(vec![read(0x1015, &[LEGACY_PROPERTY], Some(301_123u32.to_le_bytes().to_vec()))]);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        assert_eq!(reading.count, Some(ShutterCount::live(301_123, CountKind::Mechanical, LEGACY_PROPERTY, false)));
    }
    for product in [0x3281, 0x3294, 0x32af, 0x32ca] {
        let mut reading = camera(product);
        let mut transport = Camera::expect(vec![
            monitor(0, 2, OK), monitor(1, 3, OK),
            read(0x9053, &[0, 0, 1], Some(vec![2, 226, 0, 0, 124, 0, 0, 0, 0, 0])),
            monitor(0, 4, OK),
        ]);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        assert_eq!(reading.count, Some(ShutterCount::live(189_052, CountKind::Mechanical, 0x1001, false)));
    }
    for (product, alias, expected_model) in [
        (0x3215, "Canon EOS 60D", "Canon EOS 60D"),
        (0x3218, "Rebel T3i", "Canon EOS 600D"),
        (0x3270, "Canon EOS Kiss X7", "Canon EOS 100D"),
        (0x3272, "Canon EOS Rebel T5i", "Canon EOS 700D"),
    ] {
        let mut reading = camera(product);
        assert_eq!(reading.model, expected_model);
        assert_eq!(canon::model_key(alias), canon::model_key(expected_model));
        let event = [16u32, 0xC189, LEGACY_PROPERTY, 75_555]
            .into_iter().flat_map(u32::to_le_bytes).collect();
        let mut transport = Camera::expect(vec![
            read(0x1015, &[LEGACY_PROPERTY], None),
            control(0x9114, 1, OK), control(0x9115, 1, OK),
            read(0x9108, &[], Some(vec![])), read(0x9116, &[], Some(event)),
            control(0x9115, 0, OK), control(0x9114, 0, OK),
        ]);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        assert_eq!(reading.count, Some(ShutterCount::live(75_555, CountKind::Mechanical, LEGACY_PROPERTY, false)));
    }
    assert_eq!(canon::model_key("Canon EOS Kiss M"), "EOSM50");
    for product in [0x32d2, 0x32da, 0x32e2, 0x32ea, 0x32f1, 0x32f4, 0x32f5, 0x32f7, 0x32f8, 0x32f9,
        0x330b, 0x330c, 0x330d, 0x3312, 0x3314, 0x3323]
    {
        let mut reading = camera(product);
        let mut steps = vec![];
        if !matches!(product, 0x32da | 0x32e2) {
            steps.push(read(0x1015, &[LEGACY_PROPERTY], Some(500_000u32.to_le_bytes().to_vec())));
        }
        steps.extend([
            control(0x9114, 1, OK), control(0x9115, 1, OK),
            read(0x9108, &[], Some(vec![])), read(0x9116, &[], Some(release(250_000))),
            control(0x9115, 0, OK), control(0x9114, 0, OK),
        ]);
        let mut transport = Camera::expect(steps);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        assert_eq!(reading.count, Some(ShutterCount::live(250_000, CountKind::Mechanical, RELEASE_PROPERTY, true)));
        assert_eq!(reading.total_shutter_bound, Some(251_000));
    }
}

#[test]
fn canon_usb_reissues_the_release_request_when_no_count_arrives() {
    let empty_events = [8u32, 0].into_iter().flat_map(u32::to_le_bytes).collect::<Vec<_>>();
    for (product, recovered) in [(0x32e2, true), (0x32e2, false), (0x32d2, true), (0x32f5, true), (0x32f7, true)] {
        let mut reading = camera(product);
        reading.battery = Some(100);
        let mut steps = vec![];
        if product != 0x32e2 {
            steps.push(read(0x1015, &[LEGACY_PROPERTY], None));
        }
        steps.extend([
            control(0x9114, 1, OK), control(0x9115, 1, OK), read(0x9108, &[], Some(vec![])),
            read(0x9116, &[], None), control(0x9127, RELEASE_PROPERTY, OK),
        ]);
        steps.extend((0..4).map(|_| read(0x9116, &[], Some(empty_events.clone()))));
        steps.extend([
            control(0x9127, RELEASE_PROPERTY, OK),
            read(0x9116, &[], recovered.then(|| release(32_000))),
            control(0x9115, 0, OK), control(0x9114, 0, OK),
        ]);
        let mut transport = Camera::expect(steps);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        assert_eq!(reading.count, recovered.then(|| ShutterCount::live(32_000, CountKind::Mechanical, RELEASE_PROPERTY, true)));
        assert_eq!(reading.total_shutter_bound, recovered.then_some(33_000));
        assert_eq!(reading.battery, Some(100));
    }
}

#[test]
fn canon_wifi_reads_the_legacy_property_when_release_events_are_unavailable() {
    let mut reading = Reading::new("Canon EOS R6 Mark II".into(), "Canon".into(), Source::Wifi);
    let mut transport = Camera::expect(vec![
        read(0x1015, &[LEGACY_PROPERTY], Some(32_000u32.to_le_bytes().to_vec())),
    ]);
    canon::read_eos(&mut transport, &mut reading, Some(&[0x1015]), false).unwrap();
    transport.complete();
    assert_eq!(reading.count, Some(ShutterCount::live(32_000, CountKind::Unspecified, LEGACY_PROPERTY, false)));
    assert_eq!(reading.total_shutter_bound, None);
}

#[test]
fn canon_usb_drains_and_retries_a_busy_shutter_property_once() {
    for (first_event, retry, expected) in [
        (true, None, 250_000),
        (false, Some(OK), 250_000),
        (false, Some(0x2019), 500_000),
    ] {
        let mut reading = camera(0x32f7);
        let mut steps = vec![
            read(0x1015, &[LEGACY_PROPERTY], Some(500_000u32.to_le_bytes().to_vec())),
            control(0x9114, 1, OK), control(0x9115, 1, OK), read(0x9108, &[], Some(vec![])),
            read(0x9116, &[], None), control(0x9127, RELEASE_PROPERTY, 0x2019),
            read(0x9116, &[], first_event.then(|| release(250_000))),
        ];
        if let Some(code) = retry {
            steps.extend([
                control(0x9127, RELEASE_PROPERTY, code),
                read(0x9116, &[], (code == OK).then(|| release(250_000))),
            ]);
        }
        steps.extend([control(0x9115, 0, OK), control(0x9114, 0, OK)]);
        let mut transport = Camera::expect(steps);
        canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
        transport.complete();
        let reading = reading.count.unwrap();
        assert_eq!(reading.value, expected);
        assert_eq!(reading.is_upper_bound, expected == 250_000);
    }
}

#[test]
fn reads_the_mirror_counter_in_the_confirmed_canon_monitor_session() {
    let mut reading = camera(0x3281);
    reading.firmware = Some("1.2.1".into());
    let mut transport = Camera::expect(vec![
        monitor(0, 2, OK), monitor(1, 3, OK),
        read(0x9053, &[0, 0, 1], Some(vec![0, 102, 0, 0, 0, 0, 0, 0, 242, 0])),
        monitor(1, 5, OK),
        read(0x9053, &[0, 0, 1], Some(vec![0, 102, 0, 0, 0, 0, 0, 16, 0, 0])),
        monitor(0, 4, OK),
    ]);
    canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
    transport.complete();
    assert_eq!(reading.count.unwrap().value, 26_354);
    assert_eq!(reading.mirror_actuations, Some(26_128));
}

fn lumix_device_info(model: &str, firmware: &str, operations: &[u16]) -> Vec<u8> {
    let mut data = vec![0; 11];
    data.extend((operations.len() as u32).to_le_bytes());
    data.extend(operations.iter().flat_map(|&op| op.to_le_bytes()));
    data.extend([0; 16]);
    for field in ["Panasonic", model, firmware, "TEST123"] {
        data.push((field.len() + 1) as u8);
        data.extend(field.encode_utf16().chain([0]).flat_map(u16::to_le_bytes));
    }
    data
}

#[test]
fn lumix_usage_requires_confirmed_device_info_and_a_complete_unique_reply() {
    let mut reply = vec![0; 154];
    reply[..4].copy_from_slice(&0x15C00011u32.to_le_bytes());
    reply[4..8].copy_from_slice(&146u32.to_le_bytes());
    reply[136..140].copy_from_slice(&0u32.to_le_bytes());
    reply[140..144].copy_from_slice(&11_502u32.to_le_bytes());
    for (model, firmware, operations, body, valid) in [
        ("DC-S5M2", "Ver. 3.70", &[0x9414][..], Some(reply.clone()), true),
        ("DC-L10", "1.2", &[0x9414][..], Some(reply.clone()), true),
        ("DC-S5M2", "3.7", &[0x9414][..], Some(reply[..153].to_vec()), false),
        ("DC-S5M2", "3.7", &[0x9414][..], Some([&reply[..], &reply[..]].concat()), false),
        ("DC-S5M2", "3.8", &[0x9414][..], None, false),
        ("DC-S5M2", "3.7", &[][..], None, false),
        ("DC-GH7", "3.7", &[0x9414][..], None, false),
    ] {
        let mut steps = vec![read(GET_DEVICE_INFO, &[], Some(lumix_device_info(model, firmware, operations)))];
        if let Some(body) = body {
            steps.push(read(0x9414, &[0x15C00010], Some(body)));
        }
        let mut transport = Camera::expect(steps);
        let mut reading = Reading::new("Lumix camera".into(), "Panasonic".into(), Source::Usb);
        usb::read_lumix_usage(&mut transport, &mut reading, 0x04da).unwrap();
        transport.complete();
        assert_eq!(reading.power_wake_count, valid.then_some(0));
        assert_eq!(reading.count.map(|count| count.value), valid.then_some(11_502));
    }
    let mut transport = Camera::expect(vec![]);
    let mut reading = Reading::new("DC-S5M2".into(), "Panasonic".into(), Source::Usb);
    usb::read_lumix_usage(&mut transport, &mut reading, 0x04a9).unwrap();
    transport.complete();
    assert!(reading.power_wake_count.is_none());
}

#[test]
fn rejected_diagnostics_fall_back_and_missing_readings_stay_unavailable() {
    let mut reading = camera(0x3294);
    let mut transport = Camera::expect(vec![
        monitor(0, 2, OK), monitor(1, 3, 0x2002), monitor(0, 4, OK),
        read(0x1015, &[LEGACY_PROPERTY], Some(88_000u32.to_le_bytes().to_vec())),
    ]);
    canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
    transport.complete();
    assert_eq!(reading.count, Some(ShutterCount::live(88_000, CountKind::Unspecified, LEGACY_PROPERTY, false)));

    let mut reading = camera(0x323a);
    let mut transport = Camera::expect(vec![
        read(0x1015, &[LEGACY_PROPERTY], Some(u32::MAX.to_le_bytes().to_vec())),
        control(0x9114, 1, OK), control(0x9115, 1, 0x2002), control(0x9114, 0, OK),
    ]);
    canon::read_eos(&mut transport, &mut reading, None, true).unwrap();
    transport.complete();
    assert!(reading.count.is_none());
}

#[test]
fn queries_only_read_only_ptp_storage_operations() {
    let mut ids = Vec::from(2u32.to_le_bytes());
    ids.extend(0x00010000u32.to_le_bytes());
    ids.extend(0x00010001u32.to_le_bytes());
    let mut info = vec![0u8; 28];
    info[0] = 4;
    info[4] = 1;
    info[6..14].copy_from_slice(&1024u64.to_le_bytes());
    let mut transport = Camera::expect(vec![
        read(0x1004, &[], Some(ids)), read(0x1005, &[0x00010001], Some(info)),
    ]);
    assert_eq!(usb::read_storage(&mut transport, 0x04b0).unwrap(), Some(usb::FULL | usb::READ_ONLY));
    transport.complete();
    assert_eq!(usb::classify_storage(Some(2), Some(1), Some(32), Some(0)), None);
}
