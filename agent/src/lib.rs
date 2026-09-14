//! Library surface for the agent.
//!
//! The agent ships as a binary (`main.rs`), but the capture/parse code is
//! exposed here as a library so it can be exercised by unit tests, integration
//! tests, and fuzz targets (see `fuzz/`). `main.rs` is a thin binary that wires
//! these modules into an Axum server.

pub mod auth;
pub mod beacon;
pub mod config;
pub mod db;
pub mod notifications;
pub mod oui;
pub mod rogue;
pub mod sniffer;
pub mod web;

/// Byte-level 802.11 + radiotap frame builders, used by tests and fuzz corpus
/// generation. Compiled only for tests to keep them out of the shipped binary.
#[cfg(test)]
pub mod test_frames;

/// End-to-end pcap-replay tests driving the real ingest pipeline.
#[cfg(test)]
mod pcap_replay;
