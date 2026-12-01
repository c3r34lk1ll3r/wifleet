//! Minimal, bounds-safe radiotap header extractor. [RF-3]
//!
//! This replaces the `radiotap` crate on the live-capture hot path. That crate
//! (1.3.0) can *panic* (out-of-bounds slice) on a malformed present-bitmap
//! extension / vendor-namespace header, and because the parser runs on the live
//! capture thread a single crafted frame off the air could unwind it and stop
//! capture. A panicking dependency also blocks deep fuzzing: libFuzzer's panic
//! hook aborts *before* the production `catch_unwind` runs, so the fuzzer can't
//! explore past the first panic.
//!
//! The agent needs only two radiotap fields — the dBm antenna signal and the
//! channel frequency — which are present bits 5 and 3 respectively. Those are
//! low-numbered, fixed-size fields defined unambiguously by the radiotap spec,
//! and every field in the data region is emitted in ascending present-bit
//! order, so reading bits 3 and 5 only requires the sizes of bits 0..=5. We
//! never parse the fragile high-bit / namespace region at all.
//!
//! Every byte access here is checked (`.get()` / explicit bounds), so this
//! function cannot panic on any input — which is exactly what makes the capture
//! thread crash-proof and the fuzz target able to explore the whole input space.

/// The radiotap fields the agent consumes, extracted safely from a raw capture.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RadiotapHeader {
    /// Total radiotap header length (`it_len`), in bytes.
    pub length: usize,
    /// dBm antenna signal (present bit 5), if the header carried it.
    pub antenna_signal: Option<i8>,
    /// Channel frequency in MHz (present bit 3), if the header carried it.
    pub channel_freq: Option<u16>,
}

/// `(alignment, size)` in bytes for radiotap present bits 0..=5 — the only
/// fields we ever need to walk. These low-numbered fields are fixed by the
/// radiotap spec; we deliberately do not model the higher, more fluid bits.
const FIELD_LAYOUT: [(usize, usize); 6] = [
    (8, 8), // 0  TSFT
    (1, 1), // 1  Flags
    (1, 1), // 2  Rate
    (2, 4), // 3  Channel: u16 freq + u16 flags
    (2, 2), // 4  FHSS
    (1, 1), // 5  dBm Antenna Signal (i8)
];

/// Present-flags extension bit: another 32-bit present word follows.
const EXT_BIT: u32 = 1 << 31;

/// Round `offset` up to a multiple of `align` (a power of two).
const fn align_up(offset: usize, align: usize) -> usize {
    (offset + align - 1) & !(align - 1)
}

/// Parse the radiotap header at the start of a captured packet. Returns the
/// header length plus the two fields the agent uses, or `None` if the buffer is
/// too short or the header is malformed. Never panics.
pub fn parse(packet: &[u8]) -> Option<RadiotapHeader> {
    // Fixed preamble: version(1) + pad(1) + it_len(2) + at least one present word(4).
    if packet.len() < 8 || packet[0] != 0 {
        return None; // not radiotap version 0
    }
    let it_len = u16::from_le_bytes([packet[2], packet[3]]) as usize;
    if it_len < 8 || it_len > packet.len() {
        return None;
    }
    // Confine all field reads to the declared header; never read into the 802.11 body.
    let hdr = &packet[..it_len];

    let first_present = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]);

    // Walk the present-flags words (ext bit chains another word) to find where
    // the field data region begins. Bounded by it_len, so it always terminates.
    let mut word_off = 4;
    loop {
        let word = u32::from_le_bytes([
            *hdr.get(word_off)?,
            *hdr.get(word_off + 1)?,
            *hdr.get(word_off + 2)?,
            *hdr.get(word_off + 3)?,
        ]);
        word_off += 4;
        if word & EXT_BIT == 0 {
            break; // last present word
        }
    }
    let data_start = word_off;

    // Emit fields for set bits 0..=5 of the first present word, in order,
    // capturing Channel (bit 3) and dBm Antenna Signal (bit 5). Fields for any
    // higher bits come later in the data region and never affect these offsets.
    let mut out = RadiotapHeader {
        length: it_len,
        ..Default::default()
    };
    let mut cursor = data_start;
    for (bit, &(align, size)) in FIELD_LAYOUT.iter().enumerate() {
        if first_present & (1 << bit) == 0 {
            continue;
        }
        cursor = align_up(cursor, align);
        let Some(field) = hdr.get(cursor..cursor + size) else {
            // Ran past the header (truncated/malformed) — stop and keep what we have.
            break;
        };
        match bit {
            3 => out.channel_freq = Some(u16::from_le_bytes([field[0], field[1]])),
            5 => out.antenna_signal = Some(field[0] as i8),
            _ => {}
        }
        cursor += size;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_frames::radiotap_header;

    #[test]
    fn extracts_signal_and_channel() {
        let got = parse(&radiotap_header(Some(2437), Some(-55))).expect("valid header");
        assert_eq!(got.channel_freq, Some(2437));
        assert_eq!(got.antenna_signal, Some(-55));
    }

    #[test]
    fn channel_only_header_has_no_signal() {
        let got = parse(&radiotap_header(Some(5180), None)).expect("valid header");
        assert_eq!(got.channel_freq, Some(5180));
        assert_eq!(got.antenna_signal, None);
    }

    #[test]
    fn signal_only_header_has_no_channel() {
        let got = parse(&radiotap_header(None, Some(-30))).expect("valid header");
        assert_eq!(got.channel_freq, None);
        assert_eq!(got.antenna_signal, Some(-30));
    }

    #[test]
    fn rejects_too_short_or_wrong_version() {
        assert_eq!(parse(&[]), None);
        assert_eq!(parse(&[0u8; 7]), None); // shorter than the preamble
        let mut h = radiotap_header(Some(2412), Some(-40));
        h[0] = 1; // bad version
        assert_eq!(parse(&h), None);
    }

    #[test]
    fn rejects_it_len_past_end() {
        let mut h = radiotap_header(Some(2412), Some(-40));
        h[2..4].copy_from_slice(&9000u16.to_le_bytes());
        assert_eq!(parse(&h), None);
    }

    #[test]
    fn never_panics_on_arbitrary_prefixes() {
        let full = radiotap_header(Some(2437), Some(-55));
        for n in 0..=full.len() {
            let _ = parse(&full[..n]);
        }
    }

    #[test]
    fn never_panics_on_pseudo_random_inputs() {
        // xorshift PRNG, no deps; the only assertion is the absence of a panic.
        let mut state: u64 = 0xDEAD_BEEF_CAFE_F00D;
        let mut next = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        for _ in 0..50_000 {
            let len = (next() % 64) as usize;
            let mut buf = vec![0u8; len];
            for b in &mut buf {
                *b = (next() & 0xff) as u8;
            }
            if len >= 4 && next() & 1 == 0 {
                buf[0] = 0; // version 0
                let it_len = (next() % (len as u64 + 8)) as u16;
                buf[2..4].copy_from_slice(&it_len.to_le_bytes());
            }
            let _ = parse(&buf);
        }
    }

    // Differential oracle: our extractor must agree with the `radiotap` crate
    // (kept as a dev-dependency) on every header the crate parses successfully.
    // The crate can panic on malformed input, so we contain it and only compare
    // when it returns Ok — correctness on valid headers, no claim on the rest.
    #[test]
    fn matches_radiotap_crate_on_valid_headers() {
        let cases = [
            (Some(2412u16), Some(-20i8)),
            (Some(2437), Some(-55)),
            (Some(5180), Some(-72)),
            (Some(5955), Some(-10)),
            (Some(2462), None),
            (None, Some(-88)),
            (None, None),
        ];
        for (freq, sig) in cases {
            let bytes = radiotap_header(freq, sig);
            let crate_parsed =
                std::panic::catch_unwind(|| ::radiotap::Radiotap::from_bytes(&bytes));
            let Ok(Ok(rt)) = crate_parsed else {
                continue; // crate errored or panicked — nothing to compare against
            };
            let ours = parse(&bytes).expect("our parser accepts a crate-valid header");
            assert_eq!(
                ours.channel_freq,
                rt.channel.map(|c| c.freq),
                "channel mismatch for {freq:?}/{sig:?}"
            );
            assert_eq!(
                ours.antenna_signal,
                rt.antenna_signal.map(|s| s.value),
                "signal mismatch for {freq:?}/{sig:?}"
            );
        }
    }
}
