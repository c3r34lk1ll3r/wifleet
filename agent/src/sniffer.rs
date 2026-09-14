use crate::beacon;
use libwifi::frame::Frame;
use pnet::datalink::{self, Channel::Ethernet};
use radiotap::Radiotap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

pub fn run_sniffer(interface_name: String, stop_flag: Arc<AtomicBool>) {
    // Open interface
    let interfaces = datalink::interfaces();
    let interface = match interfaces
        .into_iter()
        .find(|iface| iface.name == interface_name)
    {
        Some(iface) => iface,
        None => {
            tracing::error!("Interface {} not found", interface_name);
            return;
        }
    };

    tracing::info!("Start listening on {}", interface_name);

    let (_, mut rx) = match datalink::channel(&interface, Default::default()) {
        Ok(Ethernet(tx, rx)) => (tx, rx),
        Ok(_) => {
            tracing::error!("Unhandled channel type for {}", interface_name);
            return;
        }
        Err(e) => {
            tracing::error!("Failed to open channel on {}: {}", interface_name, e);
            return;
        }
    };

    tracing::info!("Listening on {}", interface_name);

    // Notify rogue detection that sniffer started (activates grace period)
    crate::rogue::notify_sniffer_started();

    while !stop_flag.load(Ordering::Relaxed) {
        match rx.next() {
            Ok(packet) => {
                ingest_packet(packet);
            }
            Err(e) => {
                tracing::error!("Error receiving packet: {}", e);
                break;
            }
        }
    }

    tracing::info!("Sniffer stopped on {}", interface_name);
}

/// Parse a captured packet's radiotap header and 802.11 frame.
///
/// Returns the parsed radiotap metadata, the parsed 802.11 frame, and the
/// radiotap header length (so callers can reslice the raw 802.11 bytes from the
/// original `packet`). Returns `None` for anything too short or unparseable.
///
/// This is the boundary that ingests adversary-controlled bytes off the air, so
/// it must never panic. It is intentionally free of global-state side effects,
/// which is what makes it unit-testable and fuzzable (see `fuzz/`).
pub fn parse_capture_frame(packet: &[u8]) -> Option<(Radiotap, Frame, usize)> {
    if packet.len() < 36 {
        return None;
    }
    // The radiotap crate (1.3.0) can *panic* on a malformed header — e.g. an
    // out-of-bounds slice when the present bitmap's extension bit is set but no
    // further present word fits — instead of returning Err. Because this parser
    // runs on the live capture thread, a single crafted frame off the air would
    // otherwise unwind the sniffer and stop capture. libwifi is nom-based and
    // should only return Err, but we contain it here too for defence in depth.
    // Any panic is treated as an unparseable frame (dropped).
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let radiotap = Radiotap::from_bytes(packet).ok()?;
        let radiotap_len = u16::from_le_bytes([packet[2], packet[3]]) as usize;
        if radiotap_len >= packet.len() {
            return None;
        }
        let frame = libwifi::parse_frame(&packet[radiotap_len..], false).ok()?;
        Some((radiotap, frame, radiotap_len))
    }))
    .ok()
    .flatten()
}

/// Parse one captured packet and update the in-memory stores exactly as the live
/// sniffer does. This is the full capture→parse→store pipeline for a single
/// packet, factored out of `run_sniffer` so it can be driven by pcap replay and
/// integration tests over the real code path. Unparseable packets are dropped.
pub fn ingest_packet(packet: &[u8]) {
    let Some((radiotap, frame, radiotap_len)) = parse_capture_frame(packet) else {
        return;
    };
    let raw_frame = &packet[radiotap_len..];

    match frame {
        Frame::Beacon(beacon) => {
            _ = beacon::parsing_beacon(beacon, radiotap, packet);
        }
        Frame::ProbeResponse(probe_resp) => {
            _ = beacon::parsing_probe_response(probe_resp, radiotap);
        }
        Frame::ProbeRequest(probe_req) => {
            _ = beacon::parsing_probe_request(probe_req, radiotap);
        }
        Frame::Data(data) => {
            _ = beacon::parsing_data(data, radiotap, raw_frame, packet);
        }
        Frame::QosData(qos_data) => {
            _ = beacon::parsing_qos_data(qos_data, radiotap, raw_frame, packet);
        }
        Frame::Authentication(auth) => {
            _ = beacon::parsing_authentication(auth, radiotap, packet);
        }
        Frame::AssociationRequest(assoc_req) => {
            _ = beacon::parsing_assoc_request(assoc_req, radiotap, packet);
        }
        Frame::AssociationResponse(assoc_resp) => {
            _ = beacon::parsing_assoc_response(assoc_resp, radiotap, packet);
        }
        Frame::ReassociationRequest(reassoc_req) => {
            _ = beacon::parsing_reassoc_request(reassoc_req, radiotap, packet);
        }
        Frame::ReassociationResponse(reassoc_resp) => {
            _ = beacon::parsing_reassoc_response(reassoc_resp, radiotap, packet);
        }
        Frame::Deauthentication(deauth) => {
            _ = beacon::parsing_deauthentication(deauth, radiotap);
        }
        // Note: libwifi 0.4.6 does not expose Frame::Disassociation variant.
        // Disassociation frames fall through to the wildcard arm.
        Frame::NullData(null) => {
            _ = beacon::parsing_null_data(null, radiotap);
        }
        Frame::QosNull(qos_null) => {
            _ = beacon::parsing_qos_null(qos_null, radiotap);
        }
        Frame::Rts(rts) => {
            let src = rts.source.to_long_string();
            let dst = rts.destination.to_long_string();
            beacon::increment_control_counters(&dst);
            crate::rogue::track_rts_frame(&src, &dst);
        }
        Frame::Cts(cts) => {
            let dst = cts.destination.to_long_string();
            beacon::increment_control_counters(&dst);
            crate::rogue::track_cts_frame(&dst);
        }
        Frame::Ack(ack) => {
            // ACK has only destination
            beacon::increment_control_counters(&ack.destination.to_long_string());
        }
        Frame::BlockAck(block_ack) => {
            // BlockAck has source + destination
            beacon::increment_control_counters(&block_ack.destination.to_long_string());
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_frames::{beacon_frame, captured_packet, radiotap_header};

    #[test]
    fn rejects_packets_shorter_than_minimum() {
        assert!(parse_capture_frame(&[]).is_none());
        assert!(parse_capture_frame(&[0u8; 35]).is_none());
    }

    #[test]
    fn rejects_radiotap_length_past_end_of_packet() {
        // it_len claims 200 bytes but the packet is far shorter.
        let mut pkt = vec![0u8; 40];
        pkt[2..4].copy_from_slice(&200u16.to_le_bytes());
        assert!(parse_capture_frame(&pkt).is_none());
    }

    #[test]
    fn parses_a_valid_beacon_capture() {
        let rt = radiotap_header(Some(2437), Some(-55));
        let beacon = beacon_frame([0x02, 0xaa, 0xbb, 0xcc, 0xdd, 0xee], "seam-test", Some(6));
        let pkt = captured_packet(&rt, &beacon);

        let (radiotap, frame, rt_len) =
            parse_capture_frame(&pkt).expect("valid beacon capture parses");
        assert_eq!(rt_len, rt.len());
        assert_eq!(radiotap.antenna_signal.map(|s| s.value), Some(-55));
        assert!(matches!(frame, Frame::Beacon(_)));
    }

    #[test]
    fn never_panics_on_arbitrary_prefixes_of_a_valid_capture() {
        // Truncating a valid capture at every offset must yield None or Some,
        // never a panic — the narrow, deterministic cousin of the fuzz target.
        let rt = radiotap_header(Some(2437), Some(-55));
        let beacon = beacon_frame([0x02, 0xaa, 0xbb, 0xcc, 0xdd, 0xee], "trunc", Some(1));
        let pkt = captured_packet(&rt, &beacon);
        for n in 0..=pkt.len() {
            let _ = parse_capture_frame(&pkt[..n]);
        }
    }

    #[test]
    fn malformed_radiotap_header_does_not_panic() {
        // Regression for a crash the fuzz smoke test found: this 88-byte buffer
        // has a radiotap present bitmap (0xD2B1A4F7) whose extension bit drives
        // the radiotap 1.3.0 iterator to slice out of bounds and panic. The
        // parser must contain it and simply drop the frame (return None).
        let crash = [
            0, 0, 83, 0, 247, 164, 177, 210, 233, 222, 229, 52, 236, 133, 66, 164, 89, 175, 174,
            175, 158, 163, 106, 218, 93, 251, 76, 76, 162, 29, 103, 185, 20, 116, 24, 52, 42, 244,
            221, 132, 229, 42, 92, 210, 141, 102, 12, 160, 33, 91, 223, 40, 252, 29, 205, 218, 107,
            171, 52, 106, 134, 29, 165, 182, 203, 16, 8, 86, 14, 96, 122, 126, 102, 190, 7, 95,
            237, 114, 252, 147, 174, 107, 221, 208, 225, 156, 175, 80,
        ];
        assert!(parse_capture_frame(&crash).is_none());
    }

    #[test]
    fn never_panics_on_pseudo_random_inputs() {
        // Always-on, no-nightly smoke variant of the cargo-fuzz target: feed many
        // deterministic pseudo-random buffers (via a tiny xorshift PRNG, no deps)
        // through the parse boundary. The only assertion is the absence of a panic.
        let mut state: u64 = 0x9E3779B97F4A7C15; // fixed seed → reproducible
        let mut next = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        for _ in 0..20_000 {
            let len = (next() % 96) as usize;
            let mut buf = vec![0u8; len];
            for b in &mut buf {
                *b = (next() & 0xff) as u8;
            }
            // Bias a fraction toward "looks like radiotap": version 0, plausible
            // it_len, so parsing reaches deeper into the length/slice arithmetic.
            if len >= 4 && next() & 1 == 0 {
                buf[0] = 0;
                buf[1] = 0;
                let it_len = (next() % (len as u64 + 8)) as u16;
                buf[2..4].copy_from_slice(&it_len.to_le_bytes());
            }
            let _ = parse_capture_frame(&buf);
        }
    }
}
