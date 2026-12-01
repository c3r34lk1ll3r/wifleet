use super::RadiotapHeader;
use chrono::Utc;
use libwifi::frame::{Beacon, Data, ProbeRequest, ProbeResponse, QosData, components};
use std::collections::VecDeque;
use std::fs::{File, create_dir_all};
use uuid::Uuid;

use super::model::*;
use super::store::*;

fn format_ap_security(station: &components::StationInfo) -> String {
    let mut security_parts = Vec::new();

    // Check for WPA1
    if let Some(wpa) = &station.wpa_info {
        let akm = if !wpa.akm_suites.is_empty() {
            format!("{:?}", wpa.akm_suites[0])
        } else {
            "PSK".to_string()
        };
        let cipher = if !wpa.unicast_cipher_suites.is_empty() {
            format!("{:?}", wpa.unicast_cipher_suites[0])
        } else {
            "TKIP".to_string()
        };
        security_parts.push(format!("WPA-{}/{}", akm, cipher));
    }

    // Check for WPA2/WPA3 (RSN)
    if let Some(rsn) = &station.rsn_information {
        let akm = if !rsn.akm_suites.is_empty() {
            format!("{:?}", rsn.akm_suites[0])
        } else {
            "PSK".to_string()
        };
        let cipher = if !rsn.pairwise_cipher_suites.is_empty() {
            format!("{:?}", rsn.pairwise_cipher_suites[0])
        } else {
            "CCMP".to_string()
        };
        // Determine WPA2 or WPA3 based on AKM suite
        let version = if akm.contains("SAE") { "WPA3" } else { "WPA2" };
        security_parts.push(format!("{}-{}/{}", version, akm, cipher));
    }

    if security_parts.is_empty() {
        return "OPEN".to_string();
    }

    security_parts.join("+")
}

fn wps_information(station: &components::StationInfo) -> bool {
    station.wps_info.is_some()
}

type WpsDetails = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

fn extract_wps_details(station: &components::StationInfo) -> WpsDetails {
    // Many APs advertise the WPS IE without populating the optional sub-TLVs
    // (device name / manufacturer / model / serial). Treat empty strings as
    // absent so the API emits `null` instead of `""` — empty strings leak
    // through `Option<String>` short-circuits on the frontend and render as
    // ghost rows in AntD Descriptions.
    fn non_empty(s: String) -> Option<String> {
        if s.is_empty() { None } else { Some(s) }
    }
    if let Some(wps) = &station.wps_info {
        return (
            non_empty(wps.device_name.clone()),
            non_empty(wps.manufacturer.clone()),
            non_empty(wps.model.clone()),
            non_empty(wps.model_number.clone()),
            non_empty(wps.serial_number.clone()),
        );
    }
    (None, None, None, None, None)
}

fn extract_capabilities_from_beacon(beacon: &Beacon) -> Vec<String> {
    let mut caps = Vec::new();

    // Add basic frame capabilities we can determine
    caps.push("ESS".to_string());

    // Check station info for additional capabilities
    if beacon.station_info.wpa_info.is_some() || beacon.station_info.rsn_information.is_some() {
        caps.push("Privacy".to_string());
    }
    if beacon.station_info.wpa_info.is_some() {
        caps.push("WPA".to_string());
    }
    if beacon.station_info.rsn_information.is_some() {
        caps.push("RSN".to_string());
    }
    if beacon.station_info.wps_info.is_some() {
        caps.push("WPS".to_string());
    }
    if beacon.station_info.ht_capabilities.is_some() {
        caps.push("HT".to_string());
    }
    if beacon.station_info.vht_capabilities.is_some() {
        caps.push("VHT".to_string());
    }
    if beacon.station_info.extended_capabilities.is_some() {
        caps.push("Extended-Caps".to_string());
    }

    // Add some common capability flags
    caps.push("Short Preamble".to_string());
    caps.push("Short Slot Time".to_string());

    caps
}

fn extract_extended_capabilities(_station: &components::StationInfo) -> Vec<String> {
    // libwifi exposes the extended capabilities IE as raw bytes; bit-level
    // parsing is not implemented yet. Return empty rather than fabricating data.
    Vec::new()
}

fn extract_ht_capabilities(station: &components::StationInfo) -> Vec<String> {
    let Some(raw) = &station.ht_capabilities else {
        return Vec::new();
    };
    if raw.len() < 2 {
        return Vec::new();
    }

    let mut caps = Vec::new();
    let info = u16::from_le_bytes([raw[0], raw[1]]);

    if info & (1 << 0) != 0 {
        caps.push("LDPC".to_string());
    }
    if info & (1 << 1) != 0 {
        caps.push("40 MHz".to_string());
    }
    match (info >> 2) & 0x03 {
        0 => {} // static SM power save
        1 => caps.push("SM Power Save: Dynamic".to_string()),
        3 => caps.push("SM Power Save: Disabled".to_string()),
        _ => {}
    }
    if info & (1 << 4) != 0 {
        caps.push("HT-Greenfield".to_string());
    }
    if info & (1 << 5) != 0 {
        caps.push("Short GI 20 MHz".to_string());
    }
    if info & (1 << 6) != 0 {
        caps.push("Short GI 40 MHz".to_string());
    }
    if info & (1 << 7) != 0 {
        caps.push("TX-STBC".to_string());
    }
    let rx_stbc = (info >> 8) & 0x03;
    if rx_stbc > 0 {
        caps.push(format!("RX-STBC: {} stream(s)", rx_stbc));
    }

    // Spatial streams from MCS Set (bytes 3-6 of HT capabilities IE = supported MCS bitmask)
    if raw.len() >= 7 {
        let mut streams = 0u8;
        for i in 0..4 {
            if raw.len() > 3 + i && raw[3 + i] != 0 {
                streams = (i + 1) as u8;
            }
        }
        if streams > 0 {
            caps.push(format!("{} Spatial Stream(s)", streams));
        }
    }

    caps
}

fn extract_vht_capabilities(station: &components::StationInfo) -> Vec<String> {
    let Some(raw) = &station.vht_capabilities else {
        return Vec::new();
    };
    if raw.len() < 4 {
        return Vec::new();
    }

    let mut caps = Vec::new();
    let info = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);

    // Max MPDU length
    match info & 0x03 {
        0 => caps.push("Max MPDU: 3895".to_string()),
        1 => caps.push("Max MPDU: 7991".to_string()),
        2 => caps.push("Max MPDU: 11454".to_string()),
        _ => {}
    }

    // Supported channel width
    match (info >> 2) & 0x03 {
        0 => {} // 80 MHz only (implicit in VHT)
        1 => caps.push("160 MHz".to_string()),
        2 => caps.push("80+80 MHz".to_string()),
        _ => {}
    }

    if info & (1 << 5) != 0 {
        caps.push("Short GI 80 MHz".to_string());
    }
    if info & (1 << 6) != 0 {
        caps.push("Short GI 160 MHz".to_string());
    }
    if info & (1 << 7) != 0 {
        caps.push("TX-STBC".to_string());
    }
    if info & (1 << 8) != 0 {
        caps.push("RX-STBC".to_string());
    }
    if info & (1 << 11) != 0 {
        caps.push("SU Beamformer".to_string());
    }
    if info & (1 << 12) != 0 {
        caps.push("SU Beamformee".to_string());
    }
    if info & (1 << 19) != 0 {
        caps.push("MU Beamformer".to_string());
    }
    if info & (1 << 20) != 0 {
        caps.push("MU Beamformee".to_string());
    }

    // Spatial streams from RX MCS Map (bytes 4-5)
    if raw.len() >= 6 {
        let rx_mcs_map = u16::from_le_bytes([raw[4], raw[5]]);
        let mut streams = 0u8;
        for i in 0..8 {
            if ((rx_mcs_map >> (i * 2)) & 0x03) != 0x03 {
                streams = i + 1;
            }
        }
        if streams > 0 {
            caps.push(format!("{} Spatial Stream(s)", streams));
        }
    }

    caps
}

fn extract_encryption_cipher(station: &components::StationInfo) -> String {
    if let Some(rsn) = &station.rsn_information
        && let Some(first_cipher) = rsn.pairwise_cipher_suites.first()
    {
        return format!("{:?}", first_cipher);
    }
    if let Some(wpa) = &station.wpa_info
        && let Some(first_cipher) = wpa.unicast_cipher_suites.first()
    {
        return format!("{:?}", first_cipher);
    }
    "None".to_string()
}

fn extract_authentication_method(station: &components::StationInfo) -> String {
    if let Some(rsn) = &station.rsn_information
        && let Some(first_akm) = rsn.akm_suites.first()
    {
        return format!("{:?}", first_akm);
    }
    if let Some(wpa) = &station.wpa_info
        && let Some(first_akm) = wpa.akm_suites.first()
    {
        return format!("{:?}", first_akm);
    }
    "Open".to_string()
}

fn extract_wps_locked(station: &components::StationInfo) -> bool {
    // libwifi parses WPS vendor IEs into wps_info but does not expose the
    // "AP Setup Locked" attribute (TLV type 0x1057). We use setup_state as
    // a heuristic: NotConfigured with WPS present suggests the AP may be
    // in a locked/unconfigured state. True lock detection would require
    // raw TLV parsing which libwifi 0.4.6 does not support.
    if let Some(wps) = &station.wps_info {
        return matches!(
            wps.setup_state,
            libwifi::frame::components::WpsSetupState::NotConfigured
        );
    }
    false
}

fn extract_country_info(station: &components::StationInfo) -> Option<CountryInfo> {
    if let Some(country) = &station.country_info {
        // country_info is a Vec<u8>, parse it according to 802.11 spec
        if country.len() >= 3 {
            let country_code = String::from_utf8_lossy(&country[0..2]).to_string();
            let environment = match country[2] as char {
                'I' => "Indoor".to_string(),
                'O' => "Outdoor".to_string(),
                ' ' => "Indoor/Outdoor".to_string(),
                _ => format!("Unknown({})", country[2]),
            };
            return Some(CountryInfo {
                country_code,
                environment,
            });
        }
    }
    None
}

fn extract_supported_rates(station: &components::StationInfo) -> (Vec<f32>, Vec<f32>) {
    let mut basic_rates = Vec::new();
    let mut extended_rates = Vec::new();

    // supported_rates is a Vec<SupportedRate>
    for rate in &station.supported_rates {
        basic_rates.push(rate.rate);
    }

    if let Some(ext_rates) = &station.extended_supported_rates {
        for rate in ext_rates {
            extended_rates.push(rate.rate);
        }
    }

    (basic_rates, extended_rates)
}

fn calculate_max_rate(basic: &[f32], extended: &[f32]) -> Option<f32> {
    let all_rates: Vec<f32> = basic.iter().chain(extended.iter()).copied().collect();
    all_rates.iter().copied().fold(None, |max, rate| {
        Some(max.map_or(rate, |m| if rate > m { rate } else { m }))
    })
}

fn calculate_retry_rate(retry_count: u32, total_packets: u32) -> f32 {
    if total_packets == 0 {
        return 0.0;
    }
    (retry_count as f32 / total_packets as f32) * 100.0
}

/// Extract channel utilization from the BSS Load IE (element ID 11).
/// The AP measures this itself and advertises it in every beacon.
/// Returns a percentage (0.0–100.0), or None if the IE is absent.
fn extract_bss_load_utilization(station_info: &components::StationInfo) -> Option<f32> {
    // BSS Load IE layout (5 bytes):
    //   [0..1] station_count         u16 LE
    //   [2]    channel_utilization   u8  (0 = 0%, 255 = 100%)
    //   [3..4] available_capacity    u16 LE
    for (id, data) in &station_info.data {
        if *id == 11 && data.len() >= 3 {
            return Some(data[2] as f32 / 255.0 * 100.0);
        }
    }
    None
}

/// Extract HE (802.11ax / WiFi 6) capabilities from the HE Capabilities IE.
/// This IE uses Element ID 255 (Extension) with Extension ID 35.
/// libwifi stores unrecognised IEs in `station_info.data`.
fn extract_he_capabilities(station_info: &components::StationInfo) -> Vec<String> {
    for (id, data) in &station_info.data {
        // Element ID Extension = 255, and first data byte is Extension Element ID = 35
        if *id != 255 || data.is_empty() || data[0] != 35 {
            continue;
        }

        let payload = &data[1..]; // Skip extension element ID byte
        let mut caps = Vec::new();
        caps.push("WiFi 6 (802.11ax)".to_string());

        // HE MAC Capabilities (6 bytes)
        if payload.len() >= 6 {
            let mac_cap_0 = payload[0];
            if mac_cap_0 & (1 << 1) != 0 {
                caps.push("TWT Requester".to_string());
            }
            if mac_cap_0 & (1 << 2) != 0 {
                caps.push("TWT Responder".to_string());
            }
            if mac_cap_0 & (1 << 0) != 0 {
                caps.push("HTC-HE".to_string());
            }
        }

        // HE PHY Capabilities (11 bytes, starting at offset 6)
        if payload.len() >= 17 {
            let phy_cap_0 = payload[6];
            // Channel Width Set (bits 1-6 of first PHY byte)
            if phy_cap_0 & (1 << 1) != 0 {
                caps.push("40 MHz in 2.4 GHz".to_string());
            }
            if phy_cap_0 & (1 << 2) != 0 {
                caps.push("40/80 MHz in 5 GHz".to_string());
            }
            if phy_cap_0 & (1 << 3) != 0 {
                caps.push("160 MHz in 5 GHz".to_string());
            }
            if phy_cap_0 & (1 << 4) != 0 {
                caps.push("160/80+80 MHz in 5 GHz".to_string());
            }

            // OFDMA is implicit in HE
            caps.push("OFDMA".to_string());

            // BSS Coloring (byte offset 9, bit 0 in some implementations)
            let phy_cap_3 = payload[9];
            if phy_cap_3 & (1 << 1) != 0 {
                caps.push("BSS Coloring".to_string());
            }
        }

        return caps;
    }

    Vec::new()
}

pub fn frequency_to_channel(freq: u16) -> u8 {
    match freq {
        2412 => 1,
        2417 => 2,
        2422 => 3,
        2427 => 4,
        2432 => 5,
        2437 => 6,
        2442 => 7,
        2447 => 8,
        2452 => 9,
        2457 => 10,
        2462 => 11,
        2467 => 12,
        2472 => 13,
        2484 => 14,
        // 5 GHz channels (simplified)
        5180 => 36,
        5200 => 40,
        5220 => 44,
        5240 => 48,
        5260 => 52,
        5280 => 56,
        5300 => 60,
        5320 => 64,
        5500 => 100,
        5520 => 104,
        5540 => 108,
        5560 => 112,
        5580 => 116,
        5600 => 120,
        5620 => 124,
        5640 => 128,
        5660 => 132,
        5680 => 136,
        5700 => 140,
        5720 => 144,
        5745 => 149,
        5765 => 153,
        5785 => 157,
        5805 => 161,
        5825 => 165,
        _ => 0,
    }
}

fn channel_to_frequency(channel: u8) -> u16 {
    match channel {
        // 2.4 GHz band
        1 => 2412,
        2 => 2417,
        3 => 2422,
        4 => 2427,
        5 => 2432,
        6 => 2437,
        7 => 2442,
        8 => 2447,
        9 => 2452,
        10 => 2457,
        11 => 2462,
        12 => 2467,
        13 => 2472,
        14 => 2484,
        // 5 GHz band
        36 => 5180,
        40 => 5200,
        44 => 5220,
        48 => 5240,
        52 => 5260,
        56 => 5280,
        60 => 5300,
        64 => 5320,
        100 => 5500,
        104 => 5520,
        108 => 5540,
        112 => 5560,
        116 => 5580,
        120 => 5600,
        124 => 5620,
        128 => 5640,
        132 => 5660,
        136 => 5680,
        140 => 5700,
        144 => 5720,
        149 => 5745,
        153 => 5765,
        157 => 5785,
        161 => 5805,
        165 => 5825,
        _ => 0,
    }
}

pub fn parsing_beacon(beacon: Beacon, header_radio: RadiotapHeader, full_packet: &[u8]) -> bool {
    if !lock_or_recover(&super::store::CAPTURE_CONFIG).access_points {
        return false;
    }
    let station_info = beacon.station_info.clone();
    let msrc = beacon.header.address_2;
    let ssid = station_info.ssid.clone().unwrap_or_default();

    // Use DS Parameter Set from beacon frame for actual AP channel.
    // Fall back to radiotap frequency if DS parameter not available.
    let (frequency, channel) = if let Some(ds_channel) = station_info.ds_parameter_set {
        let freq = channel_to_frequency(ds_channel);
        (freq, ds_channel)
    } else {
        let freq = header_radio.channel_freq.unwrap_or(0);
        (freq, frequency_to_channel(freq))
    };

    // Check if this is a retry frame (bit 3 in frame control flags)
    let flags_byte: u8 = beacon.header.frame_control.flags;
    let is_retry = (flags_byte & 0x08) != 0;

    let (wps_device_name, wps_manufacturer, wps_model, wps_model_number, wps_serial_number) =
        extract_wps_details(&station_info);

    let capabilities = extract_capabilities_from_beacon(&beacon);
    let (supported_rates, extended_rates) = extract_supported_rates(&station_info);
    let max_rate = calculate_max_rate(&supported_rates, &extended_rates);
    let country_info = extract_country_info(&station_info);
    let vendor = crate::oui::lookup_manufacturer(&msrc.to_long_string());

    let ht_supported = station_info.ht_capabilities.is_some();
    let vht_supported = station_info.vht_capabilities.is_some();

    let extended_capabilities = extract_extended_capabilities(&station_info);
    let ht_capabilities_list = extract_ht_capabilities(&station_info);
    let vht_capabilities_list = extract_vht_capabilities(&station_info);
    let he_capabilities_list = extract_he_capabilities(&station_info);

    let encryption_cipher = extract_encryption_cipher(&station_info);
    let authentication_method = extract_authentication_method(&station_info);
    let wps_locked = extract_wps_locked(&station_info);

    let (mfp_required, mfp_capable) = station_info
        .rsn_information
        .as_ref()
        .map(|rsn| (rsn.mfp_required, rsn.mfp_capable))
        .unwrap_or((false, false));

    // Missing antenna-signal must not read as 0 dBm (max strength); use the same
    // "unknown/weak" sentinel (-100) the rest of the parser uses via radiotap_signal.
    let signal_strength = radiotap_signal(&header_radio);
    let now = Utc::now().to_rfc3339();

    let mut dict = lock_or_recover(&STATIONS);
    let key = format!("{}:{}", ssid, msrc);

    // Collect signal history RSSI for anomaly detection (populated in existing-AP branch)
    let mut signal_history_rssi: Option<Vec<i8>> = None;

    if let Some(existing) = dict.get_mut(&key) {
        existing.packets += 1;
        existing.beacon_count += 1;
        existing.management_packets += 1;

        // Update 1-minute sliding window for retry rate
        existing.retry_window_total += 1;
        if is_retry {
            existing.retry_window_retries += 1;
        }
        if let Ok(window_start) = chrono::DateTime::parse_from_rfc3339(&existing.retry_window_start)
            && Utc::now()
                .signed_duration_since(window_start.with_timezone(&Utc))
                .num_seconds()
                >= 60
        {
            existing.retry_rate =
                calculate_retry_rate(existing.retry_window_retries, existing.retry_window_total);
            existing.retry_window_retries = 0;
            existing.retry_window_total = 0;
            existing.retry_window_start = now.clone();
        }

        // Update channel utilization from BSS Load IE (AP-measured, present in beacons)
        if let Some(util) = extract_bss_load_utilization(&station_info) {
            existing.channel_utilization = util;
        }

        existing.signal_strength = signal_strength;
        existing.last_seen = now.clone();
        existing.timestamp = now.clone();

        // Add to signal history only if 5 seconds have passed since last entry
        let should_add_history = if let Some(last_entry) = existing.signal_history.back() {
            // Parse the last timestamp and compare
            if let Ok(last_time) = chrono::DateTime::parse_from_rfc3339(&last_entry.timestamp) {
                let current_time = Utc::now();
                let duration = current_time.signed_duration_since(last_time.with_timezone(&Utc));
                duration.num_seconds() >= 5
            } else {
                true // If we can't parse, add entry
            }
        } else {
            true // If no history yet, add first entry
        };

        if should_add_history {
            existing.signal_history.push_back(SignalHistoryEntry {
                timestamp: now,
                signal_strength,
                latitude: None,
                longitude: None,
            });
            // Keep last 100 entries (at 5-second intervals ≈ 8 minutes of history)
            if existing.signal_history.len() > 100 {
                existing.signal_history.pop_front();
            }
        }

        // Capture signal history for anomaly detection (checked after lock is released)
        signal_history_rssi = Some(
            existing
                .signal_history
                .iter()
                .map(|e| e.signal_strength)
                .collect(),
        );
    } else {
        // Check beacon flood BEFORE inserting — if flood is active or just triggered, skip.
        // We drop the STATIONS lock first since track_new_ap_for_flood may lock STATIONS
        // internally (for purging).
        let ap_bssid = beacon.header.address_2.to_long_string();
        drop(dict);

        if crate::rogue::track_new_ap_for_flood(&ap_bssid) {
            // Flood active — do not insert this station, but still run
            // rogue AP detection so that evil twin / SSID spoofing / etc.
            // are not silenced during a beacon flood (side-attack prevention).
            crate::rogue::check_for_rogue_ap(
                &ssid,
                &ap_bssid,
                &format_ap_security(&station_info),
                channel,
                vendor.as_deref(),
            );
            crate::rogue::track_bssid_for_ssid(&ssid, &ap_bssid);
            return true;
        }

        // Re-acquire STATIONS lock for insertion
        let mut dict = lock_or_recover(&STATIONS);

        // Double-check: another thread may have inserted this AP while we released the lock.
        // Can't use Entry API here because we drop+reacquire the lock across the gap.
        #[allow(clippy::map_entry)]
        if dict.contains_key(&key) {
            drop(dict);
        } else {
            // Check if this is a hidden SSID
            let is_hidden = station_info.ssid.is_none()
                || station_info
                    .ssid
                    .as_ref()
                    .is_some_and(|s| s.is_empty() || s == "\0" || s.chars().all(|c| c == '\0'));

            let ssid_value = if is_hidden {
                String::new()
            } else {
                station_info.ssid.clone().unwrap_or_default()
            };

            let new_data = Station {
                timestamp: now.clone(),
                first_seen: now.clone(),
                last_seen: now.clone(),
                signal_strength,
                frequency,
                channel,
                src_addr: beacon.header.address_2.to_long_string(),
                bssid: beacon.header.address_3.to_long_string(),
                mut_bssid: "".to_string(),
                ssid: ssid_value,
                ssid_hidden: is_hidden,
                ssid_discovered_via: None,
                wps: wps_information(&station_info),
                wps_device_name,
                wps_manufacturer,
                wps_model,
                wps_model_number,
                wps_serial_number,
                wps_locked,
                security: format_ap_security(&station_info),
                packets: 1,
                data: 0,
                connected_clients: Vec::new(),
                beacon_interval: beacon.beacon_interval,
                capabilities,
                supported_rates,
                extended_supported_rates: extended_rates,
                ds_parameter: station_info.ds_parameter_set,
                country_info,
                vendor: vendor.clone(),
                max_data_rate: max_rate,
                ht_supported,
                vht_supported,
                beacon_count: 1,
                data_packets: 0,
                management_packets: 1,
                control_packets: 0,
                retry_window_start: now.clone(),
                retry_window_retries: 0,
                retry_window_total: 1,
                retry_rate: 0.0,
                channel_utilization: extract_bss_load_utilization(&station_info).unwrap_or(0.0),
                extended_capabilities,
                ht_capabilities_list,
                vht_capabilities_list,
                he_capabilities_list,
                encryption_cipher,
                authentication_method,
                mfp_required,
                mfp_capable,
                signal_history: VecDeque::from([SignalHistoryEntry {
                    timestamp: now.clone(),
                    signal_strength,
                    latitude: None,
                    longitude: None,
                }]),
            };

            // Send notification only for new SSIDs (not for each new BSSID of same SSID)
            let mut notified_ssids = lock_or_recover(&NOTIFIED_SSIDS);
            let is_already_notified = notified_ssids.contains(&new_data.ssid);
            tracing::debug!(
                "New AP detected - SSID: '{}', BSSID: {}, Already notified: {}",
                new_data.ssid,
                new_data.bssid,
                is_already_notified
            );

            if !is_already_notified && !new_data.ssid.is_empty() {
                tracing::info!("Sending new AP notification for SSID: '{}'", new_data.ssid);
                crate::notifications::notify_new_access_point(
                    new_data.ssid.clone(),
                    new_data.bssid.clone(),
                    new_data.channel,
                    new_data.security.clone(),
                    new_data.signal_strength,
                    now.clone(),
                );
                notified_ssids.insert(new_data.ssid.clone());
            }
            drop(notified_ssids);

            crate::db::upsert_station(&key, &new_data);
            super::store::evict_oldest_if_full(&mut dict, super::store::MAX_STATIONS, &key);
            dict.insert(key, new_data);
            drop(dict);
        }
    }

    // Store beacon in buffer for any potential handshake
    let ap_mac = msrc.to_long_string();
    let now = Utc::now().to_rfc3339();

    // Add to existing handshakes
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    for handshake in handshakes.values_mut() {
        if handshake.ap_mac == ap_mac && handshake.beacon_packets.len() < 3 {
            handshake.beacon_packets.push(CapturedPacket {
                timestamp: now.clone(),
                packet_data: full_packet.to_vec(),
                packet_type: "beacon".to_string(),
            });
        }
    }
    drop(handshakes);

    // Also store in buffer for future handshakes
    // Use wildcard key with just AP MAC to match any client
    let buffer_key = format!("{}:*", ap_mac);
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(buffer_key).or_default();

    packets.push(CapturedPacket {
        timestamp: now.clone(),
        packet_data: full_packet.to_vec(),
        packet_type: "beacon".to_string(),
    });

    // Keep only recent packets
    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }
    drop(packet_buffer);

    // Rogue AP detection — runs after all locks are released
    crate::rogue::check_for_rogue_ap(
        &ssid,
        &ap_mac,
        &format_ap_security(&station_info),
        channel,
        vendor.as_deref(),
    );

    // Beacon flood detection — track new AP rate (only for newly inserted APs,
    // existing updates don't count). The tracking is done inside the else branch
    // after insertion and also here for the post-insert check.
    // For existing APs (the if-branch), we don't track since they aren't new.

    // Rapid BSSID change detection
    crate::rogue::track_bssid_for_ssid(&ssid, &ap_mac);

    // Signal strength anomaly detection (only for existing APs with history)
    if let Some(history) = signal_history_rssi {
        crate::rogue::check_signal_anomaly(&ap_mac, &ssid, signal_strength, &history);
    }

    true
}

pub fn parsing_probe_response(probe: ProbeResponse, header_radio: RadiotapHeader) -> bool {
    if !lock_or_recover(&super::store::CAPTURE_CONFIG).access_points {
        return false;
    }
    // Extract key for dictionary
    let station_info = probe.station_info;
    let msrc = probe.header.address_2;
    let bssid = probe.header.address_2.to_long_string(); // In probe response, address_2 is BSSID
    let ssid = station_info.ssid.clone().unwrap_or_default();
    let flags_byte: u8 = probe.header.frame_control.flags;

    // Increment management packet counter for the AP
    increment_management_counters(&bssid);

    // Store in probe response dictionary
    let mut dict = lock_or_recover(&PROBE_RESS);
    let key = format!("{}:{}", ssid, msrc);
    let signal_strength = header_radio.antenna_signal.unwrap_or(0);
    let frequency = header_radio.channel_freq.unwrap_or(0);

    if let Some(existing) = dict.get_mut(&key) {
        existing.packets += 1;
        existing.signal_strength = signal_strength;
        existing.timestamp = Utc::now().to_rfc3339();
    } else {
        let new_data = Packet {
            timestamp: Utc::now().to_rfc3339(),
            signal_strength,
            channel: frequency,
            address_1: probe.header.address_1.to_long_string(),
            address_2: probe.header.address_2.to_long_string(),
            address_3: probe.header.address_3.to_long_string(),
            mut_bssid: "".to_string(),
            ssid: station_info.ssid.clone().unwrap_or_default(),
            wps: wps_information(&station_info),
            encryption: format_ap_security(&station_info),
            packets: 1,
            tods: (flags_byte & 0x01) != 0,
            fromds: (flags_byte & 0x02) != 0,
        };
        super::store::evict_oldest_if_full(&mut dict, super::store::MAX_PROBE_RESPONSES, &key);
        dict.insert(key, new_data);
    }
    drop(dict); // Release lock before acquiring STATIONS lock

    // === Probe Response Flood Detection ===
    crate::rogue::track_probe_response_flood(&bssid);

    // === Null Probe Response Detection ===
    // A probe response should always contain a real SSID. An empty/null SSID
    // in a probe response is abnormal and indicates hidden network reconnaissance.
    // Check the raw SSID for all evasion variants:
    //   - None (missing SSID IE)
    //   - Empty string
    //   - Null bytes only (\0\0\0)
    //   - Whitespace only
    //   - Non-printable characters only
    let raw_ssid = &station_info.ssid;
    let is_null_ssid = match raw_ssid {
        None => true,
        Some(s) => {
            s.is_empty()
                || s.chars().all(|c| c == '\0')
                || s.chars().all(|c| c.is_whitespace())
                || s.chars().all(|c| c.is_control())
        }
    };

    if is_null_ssid {
        let dest_mac = probe.header.address_1.to_long_string();
        crate::rogue::track_null_probe_response(&bssid, &dest_mac);
    }

    // === Hidden SSID Correlation ===
    // If we have a valid SSID from this probe response, check if there's a hidden AP with same BSSID
    if !ssid.is_empty() {
        correlate_hidden_ssid(&bssid, &ssid, "probe_response");
        // Track this BSSID→SSID pair for Karma/MANA detection
        crate::rogue::track_probe_response(&bssid, &ssid);
    }

    true
}

pub fn parsing_probe_request(probe: ProbeRequest, header_radio: RadiotapHeader) -> bool {
    if !lock_or_recover(&super::store::CAPTURE_CONFIG).clients {
        return false;
    }
    let station_info = probe.station_info.clone();
    let client_mac = probe.header.address_2.to_long_string();
    let ssid = station_info.ssid.clone().unwrap_or("".to_string());
    let sequence_number = probe.header.sequence_control.sequence_number;
    let frequency = header_radio.channel_freq.unwrap_or(0);
    let signal_strength = header_radio.antenna_signal.unwrap_or(0);

    // Extract detailed information
    let (supported_rates, extended_rates) = extract_supported_rates(&station_info);
    let ht_capabilities = station_info.ht_capabilities.is_some();
    let vht_capabilities = station_info.vht_capabilities.is_some();
    let vendor_specific = crate::oui::lookup_manufacturer(&client_mac);

    // Track for probe flood detection
    crate::rogue::track_probe_request_flood(&client_mac);

    // Track directed probe requests for hidden SSID enumeration detection
    // address_1 is the destination: broadcast (FF:FF:FF:FF:FF:FF) or a specific BSSID
    let dest_bssid = probe.header.address_1.to_long_string();
    if !ssid.is_empty() && dest_bssid.to_uppercase() != "FF:FF:FF:FF:FF:FF" {
        crate::rogue::track_hidden_ssid_enumeration(&dest_bssid, &ssid);
    }

    // Store in new PROBE_REQUESTS storage with comprehensive data
    let mut probe_list = lock_or_recover(&PROBE_REQUESTS);
    let key = format!("{}:{}", client_mac, ssid);

    if let Some(existing) = probe_list.get_mut(&key) {
        // Update existing probe request
        existing.packet_count += 1;
        existing.signal_strength = signal_strength;
        existing.last_seen = Utc::now().to_rfc3339();
        existing.sequence_number = sequence_number;
        existing.frequency = frequency;
    } else {
        // Create new probe request entry
        let now = Utc::now().to_rfc3339();
        let new_probe = ProbeRequestData {
            client_mac: client_mac.clone(),
            ssid: ssid.clone(),
            signal_strength,
            first_seen: now.clone(),
            last_seen: now,
            frequency,
            sequence_number,
            packet_count: 1,
            supported_rates,
            extended_supported_rates: extended_rates,
            ht_capabilities,
            vht_capabilities,
            vendor_specific,
        };
        super::store::evict_oldest_if_full(&mut probe_list, super::store::MAX_PROBE_REQUESTS, &key);
        probe_list.insert(key, new_probe);
    }

    true
}

pub fn parsing_data(
    data: Data,
    header_radio: RadiotapHeader,
    raw_frame: &[u8],
    full_packet: &[u8],
) -> bool {
    let flags_byte: u8 = data.header.frame_control.flags;
    let tods = (flags_byte & 0x01) != 0;
    let fromds = (flags_byte & 0x02) != 0;
    let is_retry = (flags_byte & 0x08) != 0;
    let power_mgmt = (flags_byte & 0x10) != 0;

    // 802.11 Data Frame Address Usage:
    // ToDS=0, FromDS=0: IBSS  — Addr1=DA, Addr2=SA,   Addr3=BSSID
    // ToDS=0, FromDS=1: AP→STA — Addr1=DA, Addr2=BSSID, Addr3=SA
    // ToDS=1, FromDS=0: STA→AP — Addr1=BSSID, Addr2=SA, Addr3=DA
    // ToDS=1, FromDS=1: WDS   — Addr1=RA, Addr2=TA,   Addr3=DA, Addr4=SA
    let (client_addr, bssid) = if tods && !fromds {
        (
            data.header.address_2.to_long_string(),
            data.header.address_1.to_long_string(),
        )
    } else if fromds && !tods {
        (
            data.header.address_1.to_long_string(),
            data.header.address_2.to_long_string(),
        )
    } else if !tods && !fromds {
        (
            data.header.address_2.to_long_string(),
            data.header.address_3.to_long_string(),
        )
    } else {
        // WDS — skip
        return true;
    };

    if !client_addr.is_empty() && !bssid.is_empty() {
        let client_upper = client_addr.to_uppercase();
        // Skip broadcast, IPv4/IPv6 multicast, and 802 protocol-reserved addresses
        if client_upper.starts_with("FF:FF:FF")
            || client_upper.starts_with("01:00:5E")
            || client_upper.starts_with("33:33")
            || client_upper.starts_with("01:80:C2")
        {
            return true;
        }

        let signal_strength = header_radio.antenna_signal.unwrap_or(0);
        let frequency = header_radio.channel_freq.unwrap_or(0);
        let packet_bytes = full_packet.len() as u64;
        let now = Utc::now().to_rfc3339();

        // Try to correlate a hidden SSID from this client's data frames
        correlate_from_client_connection(&client_addr, &bssid, signal_strength, frequency);

        let clients_enabled = lock_or_recover(&super::store::CAPTURE_CONFIG).clients;
        let mut dict = lock_or_recover(&STATIONS);
        for station in dict.values_mut() {
            if station.bssid == bssid {
                station.data_packets = station.data_packets.saturating_add(1);
                station.packets = station.packets.saturating_add(1);

                // Update 1-minute sliding window for retry rate
                station.retry_window_total += 1;
                if is_retry {
                    station.retry_window_retries += 1;
                }
                if let Ok(window_start) =
                    chrono::DateTime::parse_from_rfc3339(&station.retry_window_start)
                    && Utc::now()
                        .signed_duration_since(window_start.with_timezone(&Utc))
                        .num_seconds()
                        >= 60
                {
                    station.retry_rate = calculate_retry_rate(
                        station.retry_window_retries,
                        station.retry_window_total,
                    );
                    station.retry_window_retries = 0;
                    station.retry_window_total = 0;
                    station.retry_window_start = now.clone();
                }
                // channel_utilization is updated from BSS Load IE in beacon frames only

                if clients_enabled {
                    // Remove stale clients (not seen for 5 minutes)
                    let cutoff = Utc::now() - chrono::Duration::minutes(5);
                    station.connected_clients.retain(|c| {
                        chrono::DateTime::parse_from_rfc3339(&c.last_seen)
                            .map(|t| t.with_timezone(&Utc) > cutoff)
                            .unwrap_or(true)
                    });

                    if let Some(client) = station
                        .connected_clients
                        .iter_mut()
                        .find(|c| c.mac_address == client_addr)
                    {
                        client.signal_strength = signal_strength;
                        client.last_seen = now.clone();
                        client.power_save_mode = power_mgmt;
                        if let Ok(first) = chrono::DateTime::parse_from_rfc3339(&client.first_seen)
                        {
                            client.connected_duration = Utc::now()
                                .signed_duration_since(first.with_timezone(&Utc))
                                .num_seconds()
                                as u64;
                        }
                        if tods && !fromds {
                            client.data_transmitted += packet_bytes;
                        } else {
                            client.data_received += packet_bytes;
                        }
                    } else {
                        station.connected_clients.push(ConnectedClient {
                            mac_address: client_addr.clone(),
                            signal_strength,
                            connected_duration: 0,
                            data_transmitted: if tods && !fromds { packet_bytes } else { 0 },
                            data_received: if fromds && !tods { packet_bytes } else { 0 },
                            last_seen: now.clone(),
                            first_seen: now.clone(),
                            power_save_mode: power_mgmt,
                        });
                    }
                }
                break;
            }
        }
    }

    // Check for EAPOL handshake frames (only if capture is enabled)
    if lock_or_recover(&super::store::CAPTURE_CONFIG).handshakes
        && !client_addr.is_empty()
        && !bssid.is_empty()
        && raw_frame.len() > 32
    {
        parsing_eapol(
            &raw_frame[24..],
            &header_radio,
            &client_addr,
            &bssid,
            full_packet,
        );
    }

    true
}

pub fn parsing_qos_data(
    data: QosData,
    header_radio: RadiotapHeader,
    raw_frame: &[u8],
    full_packet: &[u8],
) -> bool {
    let flags_byte: u8 = data.header.frame_control.flags;
    let tods = (flags_byte & 0x01) != 0;
    let fromds = (flags_byte & 0x02) != 0;
    let is_retry = (flags_byte & 0x08) != 0;
    let power_mgmt = (flags_byte & 0x10) != 0;

    // Address layout is identical to regular Data frames; QoS adds 2 bytes after the header.
    let (client_addr, bssid) = if tods && !fromds {
        (
            data.header.address_2.to_long_string(),
            data.header.address_1.to_long_string(),
        )
    } else if fromds && !tods {
        (
            data.header.address_1.to_long_string(),
            data.header.address_2.to_long_string(),
        )
    } else if !tods && !fromds {
        (
            data.header.address_2.to_long_string(),
            data.header.address_3.to_long_string(),
        )
    } else {
        return true; // WDS — skip
    };

    if !client_addr.is_empty() && !bssid.is_empty() {
        let client_upper = client_addr.to_uppercase();
        // Skip broadcast, IPv4/IPv6 multicast, and 802 protocol-reserved addresses
        if client_upper.starts_with("FF:FF:FF")
            || client_upper.starts_with("01:00:5E")
            || client_upper.starts_with("33:33")
            || client_upper.starts_with("01:80:C2")
        {
            return true;
        }

        let signal_strength = header_radio.antenna_signal.unwrap_or(0);
        let frequency = header_radio.channel_freq.unwrap_or(0);
        let packet_bytes = full_packet.len() as u64;
        let now = Utc::now().to_rfc3339();

        correlate_from_client_connection(&client_addr, &bssid, signal_strength, frequency);

        let clients_enabled = lock_or_recover(&super::store::CAPTURE_CONFIG).clients;
        let mut dict = lock_or_recover(&STATIONS);
        for station in dict.values_mut() {
            if station.bssid == bssid {
                station.data_packets = station.data_packets.saturating_add(1);
                station.packets = station.packets.saturating_add(1);

                // Update 1-minute sliding window for retry rate
                station.retry_window_total += 1;
                if is_retry {
                    station.retry_window_retries += 1;
                }
                if let Ok(window_start) =
                    chrono::DateTime::parse_from_rfc3339(&station.retry_window_start)
                    && Utc::now()
                        .signed_duration_since(window_start.with_timezone(&Utc))
                        .num_seconds()
                        >= 60
                {
                    station.retry_rate = calculate_retry_rate(
                        station.retry_window_retries,
                        station.retry_window_total,
                    );
                    station.retry_window_retries = 0;
                    station.retry_window_total = 0;
                    station.retry_window_start = now.clone();
                }
                // channel_utilization is updated from BSS Load IE in beacon frames only

                if clients_enabled {
                    // Remove stale clients (not seen for 5 minutes)
                    let cutoff = Utc::now() - chrono::Duration::minutes(5);
                    station.connected_clients.retain(|c| {
                        chrono::DateTime::parse_from_rfc3339(&c.last_seen)
                            .map(|t| t.with_timezone(&Utc) > cutoff)
                            .unwrap_or(true)
                    });

                    if let Some(client) = station
                        .connected_clients
                        .iter_mut()
                        .find(|c| c.mac_address == client_addr)
                    {
                        client.signal_strength = signal_strength;
                        client.last_seen = now.clone();
                        client.power_save_mode = power_mgmt;
                        if let Ok(first) = chrono::DateTime::parse_from_rfc3339(&client.first_seen)
                        {
                            client.connected_duration = Utc::now()
                                .signed_duration_since(first.with_timezone(&Utc))
                                .num_seconds()
                                as u64;
                        }
                        if tods && !fromds {
                            client.data_transmitted += packet_bytes;
                        } else {
                            client.data_received += packet_bytes;
                        }
                    } else {
                        station.connected_clients.push(ConnectedClient {
                            mac_address: client_addr.clone(),
                            signal_strength,
                            connected_duration: 0,
                            data_transmitted: if tods && !fromds { packet_bytes } else { 0 },
                            data_received: if fromds && !tods { packet_bytes } else { 0 },
                            last_seen: now.clone(),
                            first_seen: now.clone(),
                            power_save_mode: power_mgmt,
                        });
                    }
                }
                break;
            }
        }
    }

    // QoS data header is 2 bytes longer than a regular data header (26 vs 24).
    if lock_or_recover(&super::store::CAPTURE_CONFIG).handshakes
        && !client_addr.is_empty()
        && !bssid.is_empty()
        && raw_frame.len() > 34
    {
        parsing_eapol(
            &raw_frame[26..],
            &header_radio,
            &client_addr,
            &bssid,
            full_packet,
        );
    }

    true
}

// Check if data frame contains EAPOL (handshake) payload
// After 802.11 header, we have LLC/SNAP header (8 bytes):
// [0-2]: LLC (AA AA 03)
// [3-5]: OUI (00 00 00)
// [6-7]: EtherType (88 8E for EAPOL)
fn is_eapol_packet(payload: &[u8]) -> bool {
    // Need at least 8 bytes for LLC/SNAP header
    if payload.len() < 8 {
        return false;
    }
    // Check LLC/SNAP header and EAPOL EtherType at bytes 6-7
    payload[0] == 0xAA
        && payload[1] == 0xAA
        && payload[2] == 0x03
        && payload[6] == 0x88
        && payload[7] == 0x8E
}

// Extract EAPOL message type (1, 2, 3, or 4)
// Input is raw payload after 802.11 header, starting with LLC/SNAP (8 bytes)
// EAPOL data starts at offset 8
fn get_eapol_message_type(payload: &[u8]) -> Option<u8> {
    // Skip LLC/SNAP header (8 bytes) to get to EAPOL
    if payload.len() < 8 + 9 {
        return None;
    }
    let eapol_data = &payload[8..];

    // EAPOL Key frame structure:
    // [0]: Protocol Version
    // [1]: Packet Type (should be 3 for EAPOL-Key)
    // [2-3]: Packet Body Length
    // [4]: Descriptor Type (2 for EAPOL WPA/RSN Key)
    // [5-6]: Key Information (contains message type in bits)

    // Check if it's an EAPOL-Key frame (packet type == 3)
    if eapol_data[1] != 3 {
        return None;
    }

    // Key Information field (2 bytes at offset 5-6)
    let key_info = u16::from_be_bytes([eapol_data[5], eapol_data[6]]);

    // Bits in Key Information:
    // Bit 3: Install flag
    // Bit 6: ACK flag
    // Bit 7: MIC flag
    // Bit 8: Secure flag

    let install = (key_info & 0x0040) != 0;
    let ack = (key_info & 0x0080) != 0;
    let mic = (key_info & 0x0100) != 0;
    let secure = (key_info & 0x0200) != 0;

    // Determine message number based on flags:
    // M1: ACK=1, MIC=0
    // M2: ACK=0, MIC=1
    // M3: ACK=1, MIC=1, Install=1, Secure=1
    // M4: ACK=0, MIC=1, Secure=1

    if ack && !mic {
        Some(1) // Message 1
    } else if !ack && mic && !secure {
        Some(2) // Message 2
    } else if ack && mic && install && secure {
        Some(3) // Message 3
    } else if !ack && mic && secure {
        Some(4) // Message 4
    } else {
        None
    }
}

// Extract ANonce from EAPOL message 1
// Extract ANonce from EAPOL message 1
// Input includes LLC/SNAP header (8 bytes), then EAPOL data
fn extract_anonce(payload: &[u8]) -> Option<String> {
    // Need 8 (LLC/SNAP) + 17 + 32 = 57 bytes minimum
    if payload.len() < 8 + 49 {
        return None;
    }
    // ANonce is at offset 17 in EAPOL data (32 bytes)
    let anonce = &payload[8 + 17..8 + 49];
    Some(hex::encode(anonce))
}

// Extract SNonce from EAPOL message 2
// Input includes LLC/SNAP header (8 bytes), then EAPOL data
fn extract_snonce(payload: &[u8]) -> Option<String> {
    // Need 8 (LLC/SNAP) + 17 + 32 = 57 bytes minimum
    if payload.len() < 8 + 49 {
        return None;
    }
    // SNonce is at offset 17 in EAPOL data (32 bytes)
    let snonce = &payload[8 + 17..8 + 49];
    Some(hex::encode(snonce))
}

/// Extract PMKID from EAPOL Message 1 Key Data.
/// The PMKID is carried inside a vendor-specific IE (tag 0xDD) with
/// OUI 00:0F:AC and type 04, followed by 16 bytes of PMKID.
/// Input includes LLC/SNAP header (8 bytes), then EAPOL data.
fn extract_pmkid(payload: &[u8]) -> Option<String> {
    // EAPOL data starts after 8-byte LLC/SNAP header
    let eapol = payload.get(8..)?;
    // Need at least 78 bytes for Key Data Length field
    if eapol.len() < 78 {
        return None;
    }
    // Key Data Length at EAPOL offset 76-77 (2 bytes, big-endian)
    let key_data_len = u16::from_be_bytes([eapol[76], eapol[77]]) as usize;
    if key_data_len == 0 {
        return None;
    }
    let key_data = eapol.get(78..78 + key_data_len)?;

    // Walk TLVs inside Key Data looking for vendor-specific (0xDD) with OUI 00:0F:AC type 04
    let mut pos = 0;
    while pos + 2 <= key_data.len() {
        let tag = key_data[pos];
        let len = key_data[pos + 1] as usize;
        let value = key_data.get(pos + 2..pos + 2 + len)?;

        // Vendor-specific IE: OUI(3) + Type(1) + PMKID(16) = 20 bytes minimum
        if tag == 0xDD
            && len >= 20
            && value[0] == 0x00
            && value[1] == 0x0F
            && value[2] == 0xAC
            && value[3] == 0x04
        {
            let pmkid = &value[4..20];
            // Skip all-zero PMKIDs (indicates AP doesn't support PMKID)
            if pmkid.iter().all(|&b| b == 0) {
                return None;
            }
            return Some(hex::encode(pmkid));
        }

        pos += 2 + len;
    }
    None
}

// Create PCAP file for handshake
fn create_handshake_pcap(handshake: &Handshake) -> Result<(), std::io::Error> {
    create_dir_all("captures")?;

    let mut file = File::create(&handshake.file_path)?;
    use std::io::Write;

    // Write PCAP global header
    // Magic number (little endian): 0xa1b2c3d4
    file.write_all(&[0xd4, 0xc3, 0xb2, 0xa1])?;
    // Version 2.4
    file.write_all(&[0x02, 0x00, 0x04, 0x00])?;
    // Timezone offset (GMT)
    file.write_all(&[0x00, 0x00, 0x00, 0x00])?;
    // Timestamp accuracy
    file.write_all(&[0x00, 0x00, 0x00, 0x00])?;
    // Snapshot length (65535)
    file.write_all(&[0xff, 0xff, 0x00, 0x00])?;
    // Data link type (IEEE 802.11 with radiotap = 127)
    file.write_all(&[0x7f, 0x00, 0x00, 0x00])?;

    // Helper function to write a packet to PCAP
    let write_packet =
        |file: &mut File, timestamp: &str, packet_data: &[u8]| -> Result<(), std::io::Error> {
            let packet_len = packet_data.len() as u32;

            // Parse timestamp (RFC3339 format to unix timestamp)
            let (ts_sec, ts_usec) = if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(timestamp)
            {
                let timestamp = dt.timestamp();
                let nanos = dt.timestamp_subsec_nanos();
                (timestamp as u32, nanos / 1000)
            } else {
                (0u32, 0u32)
            };

            // Packet header (pcap packet header format)
            file.write_all(&ts_sec.to_le_bytes())?; // Timestamp seconds
            file.write_all(&ts_usec.to_le_bytes())?; // Timestamp microseconds
            file.write_all(&packet_len.to_le_bytes())?; // Captured length
            file.write_all(&packet_len.to_le_bytes())?; // Original length

            // Packet data (full packet with radiotap header)
            file.write_all(packet_data)?;

            Ok(())
        };

    // Write packets in proper order for aircrack-ng:
    // 1. Beacon frames (for SSID and encryption info)
    for beacon in &handshake.beacon_packets {
        write_packet(&mut file, &beacon.timestamp, &beacon.packet_data)?;
    }

    // 2. Authentication frames
    for auth in &handshake.auth_packets {
        write_packet(&mut file, &auth.timestamp, &auth.packet_data)?;
    }

    // 3. Association frames
    for assoc in &handshake.assoc_packets {
        write_packet(&mut file, &assoc.timestamp, &assoc.packet_data)?;
    }

    // 4. EAPOL messages (4-way handshake)
    for msg in &handshake.messages {
        write_packet(&mut file, &msg.timestamp, &msg.packet_data)?;
    }

    Ok(())
}

// Process EAPOL/handshake data frames
pub fn parsing_eapol(
    data: &[u8],
    radiotap: &RadiotapHeader,
    client_mac: &str,
    ap_mac: &str,
    full_packet: &[u8],
) -> bool {
    // Check if this is an EAPOL packet
    if !is_eapol_packet(data) {
        return false;
    }

    // Check for WPS/EAP packets (EAPOL packet type 0 = EAP-Packet)
    // WPS brute-force sends many EAP-Start or EAP identity/WSC frames
    if data.len() >= 8 + 4 {
        let eapol_type = data[8 + 1]; // Packet Type byte after LLC/SNAP
        // Type 0 = EAP-Packet, Type 1 = EAP-Start
        if eapol_type == 0 || eapol_type == 1 {
            // Check if the target AP has WPS enabled
            let has_wps = lock_or_recover(&crate::beacon::store::STATIONS)
                .values()
                .any(|s| s.bssid.eq_ignore_ascii_case(ap_mac) && s.wps);
            if has_wps {
                crate::rogue::track_wps_attempt(ap_mac, client_mac);
            }
        }
    }

    // Get EAPOL message type
    let msg_type = match get_eapol_message_type(data) {
        Some(t) => t,
        None => return false,
    };

    tracing::info!(
        "🔑 EAPOL Message {} detected: {} → {}",
        msg_type,
        client_mac,
        ap_mac
    );

    let now = Utc::now().to_rfc3339();
    let key = format!("{}:{}", ap_mac, client_mac);

    // LOCK ORDERING: Pre-fetch STATIONS data before locking HANDSHAKES so that
    // we always acquire STATIONS→HANDSHAKES (same order as parsing_beacon).
    // This prevents deadlocks if multi-interface sniffing is ever added.
    let (prefetched_ssid, prefetched_channel) = {
        let stations = lock_or_recover(&STATIONS);
        let station = stations.values().find(|s| s.bssid == ap_mac);
        (
            station
                .map(|s| s.ssid.clone())
                .unwrap_or_else(|| "Unknown".to_string()),
            radiotap
                .channel_freq
                .map(crate::beacon::frequency_to_channel)
                .unwrap_or(0),
        )
    };

    let mut handshakes = lock_or_recover(&HANDSHAKES);

    // Get or create handshake entry
    let _is_new = !handshakes.contains_key(&key);
    let handshake = handshakes.entry(key.clone()).or_insert_with(|| {
        let id = format!("hs_{}", &Uuid::new_v4().to_string()[..8]);
        let ssid = prefetched_ssid.clone();

        let channel = prefetched_channel;

        // Load buffered packets for this handshake
        let mut beacon_packets = Vec::new();
        let mut auth_packets = Vec::new();
        let mut assoc_packets = Vec::new();

        let packet_buffer = lock_or_recover(&PACKET_BUFFER);

        // Get AP-specific beacons (stored with wildcard key)
        let beacon_key = format!("{}:*", ap_mac);
        if let Some(packets) = packet_buffer.get(&beacon_key) {
            beacon_packets = packets
                .iter()
                .filter(|p| p.packet_type == "beacon")
                .take(3)
                .cloned()
                .collect();
        }

        // Get client-specific packets (auth, assoc)
        if let Some(packets) = packet_buffer.get(&key) {
            for packet in packets {
                match packet.packet_type.as_str() {
                    "auth" => auth_packets.push(packet.clone()),
                    "assoc_req" | "assoc_resp" | "reassoc_req" | "reassoc_resp" => {
                        assoc_packets.push(packet.clone())
                    }
                    _ => {}
                }
            }
        }

        Handshake {
            id: id.clone(),
            client_mac: client_mac.to_string(),
            ap_mac: ap_mac.to_string(),
            ssid,
            timestamp: now.clone(),
            capture_type: "partial".to_string(),
            message_pair: String::new(),
            channel,
            encryption: "WPA2-PSK".to_string(),
            anonce: None,
            snonce: None,
            pmkid: None,
            mic: "pending".to_string(),
            file_path: format!("captures/handshake_{}_{}.pcap", id, ap_mac.replace(":", "")),
            messages: Vec::new(),
            beacon_packets,
            auth_packets,
            assoc_packets,
        }
    });

    // Add message to handshake (store full packet with radiotap for PCAP)
    handshake.messages.push(EapolMessage {
        message_number: msg_type,
        timestamp: now,
        packet_data: full_packet.to_vec(),
    });

    // Extract nonces and PMKID
    if msg_type == 1 {
        handshake.anonce = extract_anonce(data);
        if let Some(pmkid) = extract_pmkid(data) {
            handshake.pmkid = Some(pmkid);
            tracing::info!("🔑 PMKID extracted from M1: {} → {}", client_mac, ap_mac);
            // Track for PMKID harvesting detection — M1 with PMKID present
            crate::rogue::track_pmkid_m1(ap_mac, client_mac);
        }
    } else if msg_type == 2 {
        handshake.snonce = extract_snonce(data);
        // Client responded with M2 — clear the corresponding M1 tracker entry
        // since this is a legitimate handshake progressing normally
        crate::rogue::clear_pmkid_m2(ap_mac, client_mac);
    }

    // Update message pair
    let mut msg_numbers: Vec<u8> = handshake
        .messages
        .iter()
        .map(|m| m.message_number)
        .collect();
    msg_numbers.sort();
    msg_numbers.dedup();
    handshake.message_pair = msg_numbers
        .iter()
        .map(|n| format!("M{}", n))
        .collect::<Vec<_>>()
        .join("");

    // Update capture type and write PCAP file
    if msg_numbers.len() == 4 {
        handshake.capture_type = "full".to_string();
        handshake.mic = "valid".to_string();
        tracing::info!(
            "✅ Complete handshake captured (M1M2M3M4): {}",
            handshake.file_path
        );
    } else {
        // Partial handshake - still useful for analysis
        handshake.capture_type = "partial".to_string();
        tracing::warn!(
            "⚠️  Partial handshake captured ({}): {}",
            handshake.message_pair,
            handshake.file_path
        );
    }

    // Write PCAP file for both full and partial handshakes
    // Partial captures still contain useful packets (beacons, auth, assoc, some EAPOL)
    if let Err(e) = create_handshake_pcap(handshake) {
        tracing::error!("Error creating PCAP: {}", e);
    } else {
        crate::db::upsert_handshake(&key, handshake);
        // Send notification only once per handshake (using handshake ID)
        let mut notified_handshakes = lock_or_recover(&NOTIFIED_HANDSHAKES);
        if !notified_handshakes.contains(&handshake.id) {
            tracing::info!(
                "Sending handshake notification for ID: {}, SSID: '{}'",
                handshake.id,
                handshake.ssid
            );
            crate::notifications::notify_new_handshake(
                handshake.id.clone(),
                handshake.ssid.clone(),
                handshake.ap_mac.clone(),
                handshake.client_mac.clone(),
                handshake.message_pair.clone(),
                handshake.capture_type.clone(),
                Utc::now().to_rfc3339(),
            );
            notified_handshakes.insert(handshake.id.clone());
        }
        drop(notified_handshakes);
    }

    true
}

// Parse Authentication frames and add to active handshakes
pub fn parsing_authentication(
    auth: libwifi::frame::Authentication,
    _radiotap: RadiotapHeader,
    full_packet: &[u8],
) -> bool {
    let client_mac = auth.header.address_2.to_long_string();
    let ap_mac = auth.header.address_1.to_long_string();
    let key = format!("{}:{}", ap_mac, client_mac);
    let now = Utc::now().to_rfc3339();

    tracing::debug!("🔐 Authentication frame: {} ↔ {}", client_mac, ap_mac);

    // Increment management packet counter for the AP
    increment_management_counters(&ap_mac);

    let packet = CapturedPacket {
        timestamp: now,
        packet_data: full_packet.to_vec(),
        packet_type: "auth".to_string(),
    };

    // Add to existing handshake if it exists
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    if let Some(handshake) = handshakes.get_mut(&key) {
        handshake.auth_packets.push(packet.clone());
    }
    drop(handshakes);

    // Also store in buffer for future handshakes
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(key).or_default();
    packets.push(packet);

    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }

    // Auth flood detection
    crate::rogue::track_auth_frame(&client_mac, &ap_mac);

    true
}

// Parse Association Request frames
pub fn parsing_assoc_request(
    assoc: libwifi::frame::AssociationRequest,
    _radiotap: RadiotapHeader,
    full_packet: &[u8],
) -> bool {
    if !lock_or_recover(&super::store::CAPTURE_CONFIG).clients {
        return false;
    }
    let client_mac = assoc.header.address_2.to_long_string();
    let ap_mac = assoc.header.address_1.to_long_string();
    let key = format!("{}:{}", ap_mac, client_mac);
    let now = Utc::now().to_rfc3339();

    tracing::debug!("🤝 Association Request: {} → {}", client_mac, ap_mac);

    // Increment management packet counter for the AP
    increment_management_counters(&ap_mac);

    // Association flood detection
    crate::rogue::track_assoc_request(&client_mac, &ap_mac);

    let packet = CapturedPacket {
        timestamp: now,
        packet_data: full_packet.to_vec(),
        packet_type: "assoc_req".to_string(),
    };

    // Add to existing handshake if it exists
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    if let Some(handshake) = handshakes.get_mut(&key) {
        handshake.assoc_packets.push(packet.clone());
    }
    drop(handshakes);

    // Store in buffer
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(key).or_default();
    packets.push(packet);

    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }

    true
}

// Parse Association Response frames
pub fn parsing_assoc_response(
    assoc: libwifi::frame::AssociationResponse,
    _radiotap: RadiotapHeader,
    full_packet: &[u8],
) -> bool {
    if !lock_or_recover(&super::store::CAPTURE_CONFIG).access_points {
        return false;
    }
    let ap_mac = assoc.header.address_2.to_long_string();
    let client_mac = assoc.header.address_1.to_long_string();
    let key = format!("{}:{}", ap_mac, client_mac);
    // Increment management packet counter for the AP
    increment_management_counters(&ap_mac);
    let now = Utc::now().to_rfc3339();

    tracing::debug!("🤝 Association Response: {} → {}", ap_mac, client_mac);

    let packet = CapturedPacket {
        timestamp: now.clone(),
        packet_data: full_packet.to_vec(),
        packet_type: "assoc_resp".to_string(),
    };

    // Add to existing handshake if it exists
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    if let Some(handshake) = handshakes.get_mut(&key) {
        handshake.assoc_packets.push(packet.clone());
    }
    drop(handshakes);

    // Store in buffer
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(key).or_default();
    packets.push(packet);

    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }

    // Create connected client entry on successful association
    let signal_strength = radiotap_signal(&_radiotap);
    {
        let mut dict = lock_or_recover(&STATIONS);
        for station in dict.values_mut() {
            if station.bssid.to_uppercase() == ap_mac.to_uppercase()
                && !station
                    .connected_clients
                    .iter()
                    .any(|c| c.mac_address.to_uppercase() == client_mac.to_uppercase())
            {
                station.connected_clients.push(ConnectedClient {
                    mac_address: client_mac.clone(),
                    signal_strength,
                    connected_duration: 0,
                    data_transmitted: 0,
                    data_received: 0,
                    last_seen: now.clone(),
                    first_seen: now.clone(),
                    power_save_mode: false,
                });
            }
        }
    }

    true
}

// Parse Deauthentication frames (moved from inline sniffer.rs for consistency)
pub fn parsing_deauthentication(
    deauth: libwifi::frame::Deauthentication,
    _radiotap: RadiotapHeader,
) -> bool {
    let source = deauth.header.address_2.to_long_string();
    let target = deauth.header.address_1.to_long_string();
    let reason = format!("{:?}", deauth.reason_code);
    crate::rogue::track_deauth_frame(&source, &target, &reason);
    crate::rogue::track_client_targeted_deauth(&source, &target, &reason);
    increment_management_counters(&target);
    remove_connected_client(&target, &source);
    remove_connected_client(&source, &target);
    true
}

// Parse Reassociation Request frames (roaming tracking)
pub fn parsing_reassoc_request(
    assoc: libwifi::frame::ReassociationRequest,
    _radiotap: RadiotapHeader,
    full_packet: &[u8],
) -> bool {
    let client_mac = assoc.header.address_2.to_long_string();
    let ap_mac = assoc.header.address_1.to_long_string();
    let current_ap = assoc.current_ap_address.to_long_string();
    let key = format!("{}:{}", ap_mac, client_mac);
    let now = Utc::now().to_rfc3339();

    tracing::debug!(
        "🔄 Reassociation Request: {} → {} (roaming from {})",
        client_mac,
        ap_mac,
        current_ap
    );

    increment_management_counters(&ap_mac);

    let packet = CapturedPacket {
        timestamp: now,
        packet_data: full_packet.to_vec(),
        packet_type: "reassoc_req".to_string(),
    };

    // Add to existing handshake if it exists
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    if let Some(handshake) = handshakes.get_mut(&key) {
        handshake.assoc_packets.push(packet.clone());
    }
    drop(handshakes);

    // Store in buffer
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(key).or_default();
    packets.push(packet);

    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }

    true
}

// Parse Reassociation Response frames (roaming tracking)
pub fn parsing_reassoc_response(
    assoc: libwifi::frame::ReassociationResponse,
    _radiotap: RadiotapHeader,
    full_packet: &[u8],
) -> bool {
    let ap_mac = assoc.header.address_2.to_long_string();
    let client_mac = assoc.header.address_1.to_long_string();
    let key = format!("{}:{}", ap_mac, client_mac);
    increment_management_counters(&ap_mac);
    let now = Utc::now().to_rfc3339();

    tracing::debug!("🔄 Reassociation Response: {} → {}", ap_mac, client_mac);

    let packet = CapturedPacket {
        timestamp: now.clone(),
        packet_data: full_packet.to_vec(),
        packet_type: "reassoc_resp".to_string(),
    };

    // Add to existing handshake if it exists
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    if let Some(handshake) = handshakes.get_mut(&key) {
        handshake.assoc_packets.push(packet.clone());
    }
    drop(handshakes);

    // Store in buffer
    let mut packet_buffer = lock_or_recover(&PACKET_BUFFER);
    let packets = packet_buffer.entry(key).or_default();
    packets.push(packet);

    if packets.len() > MAX_BUFFERED_PACKETS {
        packets.remove(0);
    }

    // Create connected client entry on successful reassociation
    let signal_strength = radiotap_signal(&_radiotap);
    {
        let mut dict = lock_or_recover(&STATIONS);
        for station in dict.values_mut() {
            if station.bssid.to_uppercase() == ap_mac.to_uppercase()
                && !station
                    .connected_clients
                    .iter()
                    .any(|c| c.mac_address.to_uppercase() == client_mac.to_uppercase())
            {
                station.connected_clients.push(ConnectedClient {
                    mac_address: client_mac.clone(),
                    signal_strength,
                    connected_duration: 0,
                    data_transmitted: 0,
                    data_received: 0,
                    last_seen: now.clone(),
                    first_seen: now.clone(),
                    power_save_mode: false,
                });
            }
        }
    }

    true
}

// ---------------------------------------------------------------------------
// Frame counter helpers for control & null-data frames
// ---------------------------------------------------------------------------

/// Increment control_packets + packets for all stations matching the given BSSID.
pub fn increment_control_counters(bssid: &str) {
    if bssid.is_empty() {
        return;
    }
    let bssid_upper = bssid.to_uppercase();
    let mut dict = lock_or_recover(&STATIONS);
    for station in dict.values_mut() {
        if station.bssid.to_uppercase() == bssid_upper {
            station.control_packets = station.control_packets.saturating_add(1);
            station.packets = station.packets.saturating_add(1);
        }
    }
}

/// Increment management_packets + packets for all stations matching the given BSSID.
/// Used for management frames (auth, assoc, probe response, deauth, etc.).
pub fn increment_management_counters(bssid: &str) {
    if bssid.is_empty() {
        return;
    }
    let bssid_upper = bssid.to_uppercase();
    let mut dict = lock_or_recover(&STATIONS);
    for station in dict.values_mut() {
        if station.bssid.to_uppercase() == bssid_upper {
            station.management_packets = station.management_packets.saturating_add(1);
            station.packets = station.packets.saturating_add(1);
        }
    }
}

/// Increment data_packets + packets for all stations matching the given BSSID.
/// Used for NullData/QosNull and other data-type frames counted outside inline parsing.
pub fn increment_data_counters(bssid: &str) {
    if bssid.is_empty() {
        return;
    }
    let bssid_upper = bssid.to_uppercase();
    let mut dict = lock_or_recover(&STATIONS);
    for station in dict.values_mut() {
        if station.bssid.to_uppercase() == bssid_upper {
            station.data_packets = station.data_packets.saturating_add(1);
            station.packets = station.packets.saturating_add(1);
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers for NullData/QosNull/Deauth client tracking
// ---------------------------------------------------------------------------

fn radiotap_signal(radiotap: &RadiotapHeader) -> i8 {
    radiotap.antenna_signal.unwrap_or(-100)
}

/// Update last_seen + signal for an existing connected client. Does NOT create new entries.
fn update_client_last_seen(bssid: &str, client_mac: &str, signal: i8, power_mgmt: bool) {
    if bssid.is_empty() || client_mac.is_empty() {
        return;
    }
    let bssid_upper = bssid.to_uppercase();
    let client_upper = client_mac.to_uppercase();
    let now = Utc::now().to_rfc3339();
    let mut dict = lock_or_recover(&STATIONS);
    for station in dict.values_mut() {
        if station.bssid.to_uppercase() == bssid_upper
            && let Some(client) = station
                .connected_clients
                .iter_mut()
                .find(|c| c.mac_address.to_uppercase() == client_upper)
        {
            client.last_seen = now.clone();
            if signal > -100 {
                client.signal_strength = signal;
            }
            client.power_save_mode = power_mgmt;
        }
    }
}

/// Remove a client from a station's connected_clients list (called on deauth).
pub fn remove_connected_client(bssid: &str, client_mac: &str) {
    if bssid.is_empty() || client_mac.is_empty() {
        return;
    }
    let bssid_upper = bssid.to_uppercase();
    let client_upper = client_mac.to_uppercase();
    let mut dict = lock_or_recover(&STATIONS);
    for station in dict.values_mut() {
        if station.bssid.to_uppercase() == bssid_upper {
            station
                .connected_clients
                .retain(|c| c.mac_address.to_uppercase() != client_upper);
        }
    }
}

pub fn parsing_null_data(null: libwifi::frame::NullData, radiotap: RadiotapHeader) -> bool {
    let flags_byte: u8 = null.header.frame_control.flags;
    let tods = (flags_byte & 0x01) != 0;
    let fromds = (flags_byte & 0x02) != 0;
    let power_mgmt = (flags_byte & 0x10) != 0;

    let (client_addr, bssid) = if tods && !fromds {
        (
            null.header.address_2.to_long_string(),
            null.header.address_1.to_long_string(),
        )
    } else if fromds && !tods {
        (
            null.header.address_1.to_long_string(),
            null.header.address_2.to_long_string(),
        )
    } else if !tods && !fromds {
        (
            null.header.address_2.to_long_string(),
            null.header.address_3.to_long_string(),
        )
    } else {
        return true; // WDS
    };

    update_client_last_seen(&bssid, &client_addr, radiotap_signal(&radiotap), power_mgmt);
    // NullData is a data frame subtype (type 2, subtype 4), not management
    increment_data_counters(&bssid);
    true
}

pub fn parsing_qos_null(qos_null: libwifi::frame::QosNull, radiotap: RadiotapHeader) -> bool {
    let flags_byte: u8 = qos_null.header.frame_control.flags;
    let tods = (flags_byte & 0x01) != 0;
    let fromds = (flags_byte & 0x02) != 0;
    let power_mgmt = (flags_byte & 0x10) != 0;

    let (client_addr, bssid) = if tods && !fromds {
        (
            qos_null.header.address_2.to_long_string(),
            qos_null.header.address_1.to_long_string(),
        )
    } else if fromds && !tods {
        (
            qos_null.header.address_1.to_long_string(),
            qos_null.header.address_2.to_long_string(),
        )
    } else if !tods && !fromds {
        (
            qos_null.header.address_2.to_long_string(),
            qos_null.header.address_3.to_long_string(),
        )
    } else {
        return true;
    };

    update_client_last_seen(&bssid, &client_addr, radiotap_signal(&radiotap), power_mgmt);
    // QosNull is a data frame subtype (type 2, subtype 12), not management
    increment_data_counters(&bssid);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    // LLC/SNAP (8 bytes) with the EAPOL EtherType (0x888E) at bytes 6-7.
    fn llc_snap_eapol() -> Vec<u8> {
        vec![0xAA, 0xAA, 0x03, 0x00, 0x00, 0x00, 0x88, 0x8E]
    }

    #[test]
    fn is_eapol_packet_is_bounds_safe_and_correct() {
        // Short/empty inputs must not panic and must be rejected.
        assert!(!is_eapol_packet(&[]));
        assert!(!is_eapol_packet(&[0xAA; 3]));
        assert!(!is_eapol_packet(&[0x00; 8])); // right length, wrong bytes
        assert!(is_eapol_packet(&llc_snap_eapol()));
    }

    #[test]
    fn get_eapol_message_type_is_bounds_safe() {
        // Too short to hold the EAPOL key-info bytes → None, no panic.
        assert_eq!(get_eapol_message_type(&[]), None);
        assert_eq!(get_eapol_message_type(&[0u8; 10]), None);
    }

    #[test]
    fn get_eapol_message_type_detects_m1() {
        // payload = 8-byte LLC/SNAP + EAPOL where packet type (idx 1) == 3 and
        // key-info (idx 5..6, big-endian) has ACK set (0x0080), MIC clear → M1.
        let mut payload = llc_snap_eapol();
        payload.extend_from_slice(&[0x01, 0x03, 0x00, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00]);
        assert_eq!(get_eapol_message_type(&payload), Some(1));
    }

    #[test]
    fn extract_anonce_is_bounds_safe_and_extracts_32_bytes() {
        assert_eq!(extract_anonce(&[0u8; 20]), None); // too short → no panic
        let mut payload = vec![0u8; 8 + 49];
        for (i, b) in payload[8 + 17..8 + 49].iter_mut().enumerate() {
            *b = i as u8;
        }
        let anonce = extract_anonce(&payload).expect("57-byte frame yields an ANonce");
        assert_eq!(anonce.len(), 64); // 32 bytes hex-encoded
    }

    #[test]
    fn extract_pmkid_is_bounds_safe_on_short_input() {
        // The PMKID parser must never panic on a truncated frame.
        assert_eq!(extract_pmkid(&[]), None);
        assert_eq!(extract_pmkid(&[0u8; 40]), None);
    }

    #[test]
    fn extract_pmkid_reads_vendor_ie() {
        // EAPOL data (after 8-byte LLC/SNAP) with a 22-byte key-data block:
        // key-data length at EAPOL bytes 76-77, then a 0xDD IE carrying
        // OUI 00:0F:AC type 04 + a 16-byte PMKID.
        let mut eapol = vec![0u8; 78];
        let pmkid = [0x11u8; 16];
        let mut key_data = vec![0xDD, 0x14, 0x00, 0x0F, 0xAC, 0x04];
        key_data.extend_from_slice(&pmkid);
        eapol[76] = 0x00;
        eapol[77] = key_data.len() as u8;
        eapol.extend_from_slice(&key_data);

        let mut payload = vec![0u8; 8]; // LLC/SNAP placeholder
        payload.extend_from_slice(&eapol);

        assert_eq!(
            extract_pmkid(&payload).as_deref(),
            Some(&*hex::encode(pmkid))
        );
    }

    // ---- Frequency <-> channel mapping ----

    /// The 2.4/5 GHz channels the agent claims to support. Kept in sync with the
    /// match arms in `frequency_to_channel` / `channel_to_frequency`.
    const SUPPORTED_CHANNELS: &[u8] = &[
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, // 2.4 GHz
        36, 40, 44, 48, 52, 56, 60, 64, // 5 GHz UNII-1/2A
        100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, // UNII-2C (DFS)
        149, 153, 157, 161, 165, // UNII-3
    ];

    #[test]
    fn channel_frequency_round_trips_for_every_supported_channel() {
        for &ch in SUPPORTED_CHANNELS {
            let freq = channel_to_frequency(ch);
            assert_ne!(freq, 0, "channel {ch} should map to a frequency");
            assert_eq!(
                frequency_to_channel(freq),
                ch,
                "channel {ch} -> {freq} MHz did not round-trip"
            );
        }
    }

    #[test]
    fn unknown_frequency_and_channel_map_to_zero_sentinel() {
        assert_eq!(frequency_to_channel(0), 0);
        assert_eq!(frequency_to_channel(1234), 0);
        assert_eq!(channel_to_frequency(0), 0);
        assert_eq!(channel_to_frequency(200), 0);
    }

    #[test]
    fn six_ghz_frequencies_are_not_yet_supported() {
        // Documents a known gap (WiFi 6E). If 6 GHz support is added, update the
        // supported-channel table above and change this expectation.
        assert_eq!(frequency_to_channel(5955), 0, "6 GHz channel 1");
        assert_eq!(frequency_to_channel(6175), 0, "6 GHz channel 45");
    }

    // ---- End-to-end beacon parsing via the real capture path ----

    use crate::sniffer::parse_capture_frame;
    use crate::test_frames::{beacon_frame, captured_packet, radiotap_header};
    use libwifi::frame::Frame;

    /// Drive a built capture through the exact parse path the sniffer uses and
    /// return the parsed beacon + radiotap so tests can call `parsing_beacon`.
    fn parse_beacon_capture(packet: &[u8]) -> (Beacon, RadiotapHeader) {
        match parse_capture_frame(packet).expect("capture parses") {
            (rt, Frame::Beacon(b), _) => (b, rt),
            (_, other, _) => panic!("expected a beacon, got {other:?}"),
        }
    }

    /// Look up the `Station` a beacon produced, using the same store key
    /// `parsing_beacon` builds: `"{ssid}:{address_2}"` (MacAddress `Display`).
    fn stored_station(store_key: &str) -> Station {
        lock_or_recover(&STATIONS)
            .get(store_key)
            .cloned()
            .unwrap_or_else(|| panic!("station {store_key} not found in store"))
    }

    #[test]
    fn beacon_with_signal_stores_reported_rssi() {
        let ssid = "harness-rssi-present";
        let bssid = [0x02, 0x00, 0x00, 0x00, 0x00, 0x01];
        let pkt = captured_packet(
            &radiotap_header(Some(2437), Some(-63)),
            &beacon_frame(bssid, ssid, Some(6)),
        );
        let (beacon, rt) = parse_beacon_capture(&pkt);
        let store_key = format!("{ssid}:{}", beacon.header.address_2);

        assert!(parsing_beacon(beacon, rt, &pkt));

        let station = stored_station(&store_key);
        assert_eq!(station.signal_strength, -63);
        assert_eq!(station.channel, 6);
    }

    #[test]
    fn beacon_without_signal_is_not_recorded_as_max_strength() {
        // A beacon whose radiotap header carries no antenna-signal field must not
        // be stored as 0 dBm — that reads as an extremely strong signal and
        // corrupts signal-strength analytics. Missing signal should use the same
        // "unknown/weak" sentinel the rest of the parser uses (`radiotap_signal`).
        let ssid = "harness-rssi-missing";
        let bssid = [0x02, 0x00, 0x00, 0x00, 0x00, 0x02];
        let pkt = captured_packet(
            &radiotap_header(Some(2437), None),
            &beacon_frame(bssid, ssid, Some(6)),
        );
        let (beacon, rt) = parse_beacon_capture(&pkt);
        let store_key = format!("{ssid}:{}", beacon.header.address_2);

        assert!(parsing_beacon(beacon, rt, &pkt));

        let station = stored_station(&store_key);
        assert_ne!(
            station.signal_strength, 0,
            "missing RSSI must not be stored as 0 dBm (max strength)"
        );
    }
}
