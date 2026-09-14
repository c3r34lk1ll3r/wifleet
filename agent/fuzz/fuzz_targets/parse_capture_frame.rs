#![no_main]

//! Fuzz the untrusted-bytes -> parse boundary.
//!
//! `parse_capture_frame` is what ingests arbitrary bytes captured off the air:
//! it parses the radiotap header, does the radiotap length/slice arithmetic, and
//! parses the 802.11 frame via `libwifi`. Its only contract is **never panic**
//! (no out-of-bounds slicing, no unwrap on attacker-controlled lengths, no
//! integer-overflow arithmetic). It has no global-state side effects, which
//! keeps the fuzzer fast and deterministic.
//!
//! libFuzzer treats a panic/abort/OOB as a crash, so the body just needs to run
//! the parser over the input and discard the result.

use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    let _ = agent::sniffer::parse_capture_frame(data);
});
