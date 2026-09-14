# Fuzzing the agent's packet parser

This directory holds [`cargo-fuzz`](https://rust-fuzz.github.io/book/cargo-fuzz.html)
targets for the code path that ingests untrusted bytes captured off the air.

## Target: `parse_capture_frame`

Drives `agent::sniffer::parse_capture_frame` — radiotap header parsing, the
radiotap length/slice arithmetic, and `libwifi` 802.11 frame parsing — over
arbitrary input. The invariant under test is simply: **it must never panic**
(no out-of-bounds slice, no unwrap on an attacker-controlled length, no overflow).

This is the highest-value fuzz target because it is the boundary between
adversary-controlled radio input and the rest of the agent, and it is free of
global-state side effects (it does not touch the in-memory stores or write pcaps).

## Prerequisites

```bash
rustup toolchain install nightly     # cargo-fuzz requires nightly
cargo install cargo-fuzz
```

## Run

```bash
cd agent
cargo +nightly fuzz run parse_capture_frame        # fuzz until a crash / Ctrl-C
cargo +nightly fuzz run parse_capture_frame -- -max_total_time=60   # time-boxed
```

Crashing inputs are written to `fuzz/artifacts/parse_capture_frame/`; reproduce
with:

```bash
cargo +nightly fuzz run parse_capture_frame fuzz/artifacts/parse_capture_frame/crash-<hash>
```

## Seeding the corpus (optional but recommended)

Real `.pcap`/radiotap captures make the fuzzer far more effective. Drop raw
`radiotap + 802.11` packet payloads (one packet per file) into
`fuzz/corpus/parse_capture_frame/`. The byte-level builders in
`src/test_frames.rs` (`radiotap_header`, `beacon_frame`, `captured_packet`)
produce exactly this layout and can be used to generate seeds.

## Note on regression coverage

An always-on, no-nightly smoke variant of this fuzzing runs as an ordinary unit
test (`sniffer::tests::never_panics_on_*`) so CI catches obvious panics without
the fuzzing toolchain. The `cargo-fuzz` target above is for deep, sustained runs.

## Next targets (planned)

- The EAPOL extractors (`is_eapol_packet`, `get_eapol_message_type`,
  `extract_anonce`/`extract_snonce`/`extract_pmkid`) — pure, bounds-sensitive
  functions that parse attacker-influenced handshake bytes. They are currently
  private to `beacon::parser`; expose a thin `pub` wrapper before targeting them.
