use serde::Serialize;
use std::collections::VecDeque;

#[derive(Debug, Serialize, Clone)]
pub struct CountryInfo {
    pub country_code: String,
    pub environment: String,
}

#[derive(Serialize, Debug, Clone)]
pub struct Packet {
    pub timestamp: String,
    pub signal_strength: i8,
    pub channel: u16,
    pub address_1: String,
    pub address_2: String,
    pub address_3: String,
    pub ssid: String,
    pub mut_bssid: String,
    pub encryption: String,
    pub wps: bool,
    pub packets: u16,
    pub tods: bool,
    pub fromds: bool,
}

#[derive(Serialize, Debug, Clone)]
pub struct ProbeRequestData {
    pub client_mac: String,
    pub ssid: String,
    pub signal_strength: i8,
    pub first_seen: String,
    pub last_seen: String,
    pub frequency: u16,
    pub sequence_number: u16,
    pub packet_count: u32,
    pub supported_rates: Vec<f32>,
    pub extended_supported_rates: Vec<f32>,
    pub ht_capabilities: bool,
    pub vht_capabilities: bool,
    pub vendor_specific: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct Station {
    pub timestamp: String,
    pub first_seen: String,
    pub last_seen: String,
    pub signal_strength: i8,
    pub frequency: u16,
    pub channel: u8,
    pub src_addr: String,
    pub bssid: String,
    pub ssid: String,
    pub ssid_hidden: bool,
    pub ssid_discovered_via: Option<String>,
    pub mut_bssid: String,
    pub security: String,
    pub wps: bool,
    pub wps_device_name: Option<String>,
    pub wps_manufacturer: Option<String>,
    pub wps_model: Option<String>,
    pub wps_model_number: Option<String>,
    pub wps_serial_number: Option<String>,
    pub wps_locked: bool,
    pub packets: u32,
    pub connected_clients: Vec<ConnectedClient>,
    pub data: u32,
    pub beacon_interval: u16,
    pub capabilities: Vec<String>,
    pub supported_rates: Vec<f32>,
    pub extended_supported_rates: Vec<f32>,
    pub ds_parameter: Option<u8>,
    pub country_info: Option<CountryInfo>,
    pub vendor: Option<String>,
    pub max_data_rate: Option<f32>,
    pub ht_supported: bool,
    pub vht_supported: bool,
    pub beacon_count: u32,
    pub data_packets: u32,
    pub management_packets: u32,
    pub control_packets: u32,
    pub retry_window_start: String,
    pub retry_window_retries: u32,
    pub retry_window_total: u32,
    pub retry_rate: f32,
    pub channel_utilization: f32,
    pub extended_capabilities: Vec<String>,
    pub ht_capabilities_list: Vec<String>,
    pub vht_capabilities_list: Vec<String>,
    pub he_capabilities_list: Vec<String>,
    pub encryption_cipher: String,
    pub authentication_method: String,
    pub mfp_required: bool,
    pub mfp_capable: bool,
    pub signal_history: VecDeque<SignalHistoryEntry>,
}

#[derive(Debug, Serialize, Clone)]
pub struct SignalHistoryEntry {
    pub timestamp: String,
    pub signal_strength: i8,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

#[derive(Debug, Serialize, Clone)]
pub struct ConnectedClient {
    pub mac_address: String,
    pub signal_strength: i8,
    pub connected_duration: u64,
    pub data_transmitted: u64,
    pub data_received: u64,
    pub last_seen: String,
    pub first_seen: String,
    pub power_save_mode: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct EapolMessage {
    pub message_number: u8,
    pub packet_data: Vec<u8>,
    pub timestamp: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct CapturedPacket {
    pub packet_type: String,
    pub packet_data: Vec<u8>,
    pub timestamp: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct Handshake {
    pub id: String,
    pub ap_mac: String,
    pub client_mac: String,
    pub ssid: String,
    pub channel: u8,
    pub timestamp: String,
    pub capture_type: String,
    pub message_pair: String,
    pub encryption: String,
    pub anonce: Option<String>,
    pub snonce: Option<String>,
    pub pmkid: Option<String>,
    pub mic: String,
    pub file_path: String,
    pub messages: Vec<EapolMessage>,
    pub beacon_packets: Vec<CapturedPacket>,
    pub auth_packets: Vec<CapturedPacket>,
    pub assoc_packets: Vec<CapturedPacket>,
}
