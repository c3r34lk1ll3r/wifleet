//! Byte-level radiotap + 802.11 frame builders for tests and fuzz seeds.
//!
//! These emit real on-the-wire bytes so tests drive the exact parse path the
//! sniffer uses (the `radiotap` crate + `libwifi`), rather than constructing
//! already-parsed structs and thereby skipping the code under test.
//!
//! The `self_validation` tests below parse each builder's output back through
//! the production crates and assert the round-trip, so a bug in a builder shows
//! up as a builder-test failure rather than as a confusing failure in the code
//! that consumes the frames.

/// Radiotap field bit positions (see the radiotap spec / `radiotap::field::Kind`).
const PRESENT_CHANNEL: u32 = 1 << 3; // freq (u16 LE) + flags (u16 LE), 2-byte aligned
const PRESENT_ANTENNA_SIGNAL: u32 = 1 << 5; // dBm antenna signal (i8), 1-byte aligned

/// Build a radiotap header carrying an optional channel frequency (MHz) and an
/// optional antenna signal (dBm).
///
/// Fields are laid out in ascending present-bit order (Channel before
/// AntennaSignal), which is what the spec requires and what the parser expects.
/// With Channel first (4 bytes at the already-2-byte-aligned offset 8) the
/// following 1-byte signal needs no padding, so the layout is alignment-correct
/// for every combination.
pub fn radiotap_header(freq: Option<u16>, signal: Option<i8>) -> Vec<u8> {
    let mut present: u32 = 0;
    let mut fields: Vec<u8> = Vec::new();

    if let Some(f) = freq {
        present |= PRESENT_CHANNEL;
        fields.extend_from_slice(&f.to_le_bytes());
        fields.extend_from_slice(&0u16.to_le_bytes()); // channel flags (unused by parser)
    }
    if let Some(s) = signal {
        present |= PRESENT_ANTENNA_SIGNAL;
        fields.push(s as u8);
    }

    let it_len = (8 + fields.len()) as u16;
    let mut hdr = Vec::with_capacity(it_len as usize);
    hdr.push(0); // version
    hdr.push(0); // pad
    hdr.extend_from_slice(&it_len.to_le_bytes()); // it_len
    hdr.extend_from_slice(&present.to_le_bytes()); // it_present
    hdr.extend_from_slice(&fields);
    hdr
}

/// Build a minimal but valid 802.11 beacon management frame.
///
/// `ds_channel` sets the DS Parameter Set IE (tag 3); pass `None` to omit it,
/// which exercises the parser's radiotap-frequency fallback path.
pub fn beacon_frame(bssid: [u8; 6], ssid: &str, ds_channel: Option<u8>) -> Vec<u8> {
    let mut f = Vec::new();
    f.extend_from_slice(&[0x80, 0x00]); // frame control: type=mgmt, subtype=beacon
    f.extend_from_slice(&[0x00, 0x00]); // duration
    f.extend_from_slice(&[0xff; 6]); // addr1: broadcast (DA)
    f.extend_from_slice(&bssid); // addr2: source (SA)
    f.extend_from_slice(&bssid); // addr3: BSSID
    f.extend_from_slice(&[0x00, 0x00]); // sequence control

    // Fixed parameters
    f.extend_from_slice(&[0u8; 8]); // timestamp
    f.extend_from_slice(&100u16.to_le_bytes()); // beacon interval
    f.extend_from_slice(&0x0001u16.to_le_bytes()); // capability info (ESS)

    // Tagged parameters (information elements)
    f.push(0); // SSID element id
    f.push(ssid.len() as u8);
    f.extend_from_slice(ssid.as_bytes());

    f.push(1); // Supported Rates element id
    f.push(4);
    f.extend_from_slice(&[0x82, 0x84, 0x8b, 0x96]); // 1, 2, 5.5, 11 Mbps

    if let Some(ch) = ds_channel {
        f.push(3); // DS Parameter Set element id
        f.push(1);
        f.push(ch);
    }

    // Trailing TIM element (tag 5). Beyond making the frame more realistic, this
    // works around a libwifi 0.4.6 quirk: its IE loop stops once <=4 bytes of the
    // body remain (`parsers/components/station_info.rs`), which silently drops a
    // short trailing IE such as the DS Parameter Set. Keeping a later element
    // ensures earlier ones (DS in particular) are actually parsed.
    f.push(5); // TIM element id
    f.push(4);
    f.extend_from_slice(&[0x00, 0x01, 0x00, 0x00]);

    f
}

/// Concatenate a radiotap header and an 802.11 frame into a captured packet,
/// exactly as `pnet` hands it to the sniffer.
pub fn captured_packet(radiotap: &[u8], frame_802_11: &[u8]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(radiotap.len() + frame_802_11.len());
    packet.extend_from_slice(radiotap);
    packet.extend_from_slice(frame_802_11);
    packet
}

#[cfg(test)]
mod self_validation {
    //! Prove the builders emit bytes the production crates parse as intended.
    use super::*;
    use libwifi::frame::Frame;
    use radiotap::Radiotap;

    #[test]
    fn radiotap_header_round_trips_signal_and_channel() {
        let hdr = radiotap_header(Some(2437), Some(-42));
        let rt = Radiotap::from_bytes(&hdr).expect("builder emits a parseable radiotap header");
        assert_eq!(rt.antenna_signal.map(|s| s.value), Some(-42));
        assert_eq!(rt.channel.map(|c| c.freq), Some(2437));
    }

    #[test]
    fn radiotap_header_omits_signal_when_none() {
        let hdr = radiotap_header(Some(5180), None);
        let rt = Radiotap::from_bytes(&hdr).expect("channel-only header parses");
        assert_eq!(rt.antenna_signal, None);
        assert_eq!(rt.channel.map(|c| c.freq), Some(5180));
    }

    #[test]
    fn beacon_frame_parses_as_beacon_with_ssid_and_channel() {
        let bytes = beacon_frame([0x02, 0x11, 0x22, 0x33, 0x44, 0x55], "test-ap", Some(6));
        match libwifi::parse_frame(&bytes, false).expect("builder emits a parseable beacon") {
            Frame::Beacon(b) => {
                assert_eq!(b.station_info.ssid.as_deref(), Some("test-ap"));
                assert_eq!(b.station_info.ds_parameter_set, Some(6));
            }
            other => panic!("expected a beacon frame, got {other:?}"),
        }
    }
}
