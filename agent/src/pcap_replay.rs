//! End-to-end replay of pcap captures through the real ingest pipeline.
//!
//! Each test writes a radiotap-linktype pcap (via the `pcap-file` crate) whose
//! packets are built with known ground truth, reads it back, and feeds every
//! packet through [`crate::sniffer::ingest_packet`] — the exact path the live
//! sniffer runs. This covers the pcap read layer, multi-packet sequences, and
//! the parse→store pipeline in one place, and provides a drop-in point for real
//! captures (see `agent/tests/fixtures/`).

use std::io::Cursor;
use std::time::Duration;

use pcap_file::DataLink;
use pcap_file::pcap::{PcapHeader, PcapPacket, PcapReader, PcapWriter};

use crate::beacon::model::Station;
use crate::beacon::store::{STATIONS, lock_or_recover};
use crate::sniffer::ingest_packet;
use crate::test_frames::{beacon_frame, captured_packet, radiotap_header};

/// Serialize captured packets (each = radiotap header + 802.11 frame) into an
/// in-memory pcap with the IEEE 802.11 radiotap link type (127) — the same link
/// type the agent writes for handshake captures and that tools like airodump-ng
/// produce.
fn build_pcap(packets: &[Vec<u8>]) -> Vec<u8> {
    let header = PcapHeader {
        datalink: DataLink::IEEE802_11_RADIOTAP,
        ..Default::default()
    };
    let mut out = Vec::new();
    {
        let mut writer = PcapWriter::with_header(&mut out, header).expect("write pcap header");
        for (i, pkt) in packets.iter().enumerate() {
            let record = PcapPacket::new(Duration::from_secs(i as u64), pkt.len() as u32, pkt);
            writer.write_packet(&record).expect("write pcap packet");
        }
    }
    out
}

/// Read a pcap from bytes and ingest every packet through the real pipeline.
/// Returns the number of packets read.
fn replay(pcap_bytes: &[u8]) -> usize {
    let mut reader = PcapReader::new(Cursor::new(pcap_bytes)).expect("valid pcap");
    let mut count = 0;
    while let Some(pkt) = reader.next_packet() {
        let pkt = pkt.expect("read pcap packet");
        ingest_packet(&pkt.data);
        count += 1;
    }
    count
}

/// The beacon store key: `"{ssid}:{bssid}"` where the BSSID uses the MacAddress
/// `Display` form (lowercase hex, no separators).
fn station_for(ssid: &str, bssid: [u8; 6]) -> Option<Station> {
    let bssid_hex: String = bssid.iter().map(|b| format!("{b:02x}")).collect();
    let key = format!("{ssid}:{bssid_hex}");
    lock_or_recover(&STATIONS).get(&key).cloned()
}

#[test]
fn replays_generated_pcap_and_recovers_every_ap() {
    // (bssid, ssid, channel, signal dBm, freq MHz) — the ground truth.
    let aps: [([u8; 6], &str, u8, i8, u16); 3] = [
        (
            [0x02, 0x00, 0x00, 0x00, 0x0a, 0x01],
            "replay-ap-2g",
            6,
            -40,
            2437,
        ),
        (
            [0x02, 0x00, 0x00, 0x00, 0x0a, 0x02],
            "replay-ap-5g",
            36,
            -70,
            5180,
        ),
        (
            [0x02, 0x00, 0x00, 0x00, 0x0a, 0x03],
            "replay-ap-ch11",
            11,
            -55,
            2462,
        ),
    ];

    let packets: Vec<Vec<u8>> = aps
        .iter()
        .map(|(bssid, ssid, ch, sig, freq)| {
            captured_packet(
                &radiotap_header(Some(*freq), Some(*sig)),
                &beacon_frame(*bssid, ssid, Some(*ch)),
            )
        })
        .collect();

    let pcap = build_pcap(&packets);
    assert_eq!(replay(&pcap), aps.len(), "all packets read back");

    for (bssid, ssid, ch, sig, _freq) in aps {
        let station = station_for(ssid, bssid)
            .unwrap_or_else(|| panic!("{ssid} was not recovered from the replayed pcap"));
        assert_eq!(station.ssid, ssid, "{ssid} ssid");
        assert_eq!(station.channel, ch, "{ssid} channel");
        assert_eq!(station.signal_strength, sig, "{ssid} signal");
    }
}

#[test]
fn replay_drops_unparseable_packets_but_keeps_valid_ones() {
    // A pcap interleaving garbage/truncated records with one valid beacon. The
    // junk must be dropped without panicking and the real AP still recovered.
    let bssid = [0x02, 0x00, 0x00, 0x00, 0x0b, 0x01];
    let ssid = "replay-mixed";
    let valid = captured_packet(
        &radiotap_header(Some(2412), Some(-48)),
        &beacon_frame(bssid, ssid, Some(1)),
    );
    let packets = vec![
        vec![],                             // empty
        vec![0xff; 10],                     // too short for the length guard
        vec![0x00, 0x00, 0x40, 0x00, 0x01], // radiotap it_len past the end
        valid.clone(),                      // the one real frame
        (0u8..90).collect(),                // arbitrary bytes >= 36 long
    ];

    let pcap = build_pcap(&packets);
    assert_eq!(replay(&pcap), packets.len());

    let station = station_for(ssid, bssid).expect("valid beacon survives the junk");
    assert_eq!(station.channel, 1);
}

#[test]
fn replays_real_capture_fixtures_without_panicking() {
    // Opt-in: replay any real `.pcap` dropped into agent/tests/fixtures/. These
    // are git-ignored (they may contain real traffic/credentials — see the
    // repo .gitignore), so this is a no-op skip in CI until a capture is added.
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => {
            eprintln!("no fixtures dir at {dir}; skipping real-capture replay");
            return;
        }
    };

    let mut fixtures = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("pcap") {
            continue;
        }
        fixtures += 1;
        let bytes = std::fs::read(&path).expect("read fixture");
        // The only contract for arbitrary real input is: it must not panic.
        let packets = replay(&bytes);
        eprintln!("replayed {packets} packets from {}", path.display());
    }

    if fixtures == 0 {
        eprintln!("no .pcap fixtures present; skipping real-capture replay");
    }
}
