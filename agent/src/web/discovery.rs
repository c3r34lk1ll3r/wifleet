use crate::beacon;
use crate::beacon::store::lock_or_recover;
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::response::IntoResponse;
use axum::{Json, extract::Path, http::StatusCode};
use serde::Serialize;

#[derive(Serialize)]
pub struct SimplifiedAccessPoint {
    ssid: String,
    bssid: String,
    frequency: u16,
    channel: u8,
    signal_strength: i8,
    security: String,
    bandwidth: String,
    last_seen: String,
    ssid_hidden: bool,
    ssid_discovered_via: Option<String>,
}

#[derive(Serialize)]
pub struct AccessPointResponse {
    access_points: Vec<SimplifiedAccessPoint>,
}

// [D29] Per-channel aggregates built from the in-memory STATIONS map.
// Every AP that has been seen on a channel contributes to that channel's
// counters. All numbers come from data the sniffer already captures in
// `beacon::Station` — nothing new is parsed off the air here.
#[derive(Serialize, Default, Clone)]
pub struct BandwidthMix {
    pub bw20: u32,
    pub bw40: u32,
    pub bw80: u32,
    pub bw160: u32,
}

#[derive(Serialize, Default, Clone)]
pub struct SecurityMix {
    pub open: u32,
    pub wep: u32,
    pub wpa: u32,
    pub wpa2: u32,
    pub wpa3: u32,
    pub wpa_enterprise: u32,
    pub other: u32,
}

#[derive(Serialize, Clone)]
pub struct OverlapEntry {
    pub channel: u8,
    pub ap_count: u32,
}

#[derive(Serialize)]
pub struct ChannelStats {
    pub channel: u8,
    pub frequency: u16,
    pub band: String,
    pub ap_count: u32,
    pub hidden_ap_count: u32,
    pub ssids: Vec<String>,
    pub avg_signal: f32,
    pub max_signal: i8,
    pub min_signal: i8,
    pub avg_utilization: f32,
    pub max_utilization: f32,
    pub avg_retry_rate: f32,
    pub total_beacons: u32,
    pub total_data_packets: u32,
    pub total_management_packets: u32,
    pub bandwidth_mix: BandwidthMix,
    pub security_mix: SecurityMix,
    pub congestion_score: f32,
    pub overlapping_channels: Vec<OverlapEntry>,
}

#[derive(Serialize)]
pub struct ChannelAnalysisResponse {
    pub channels: Vec<ChannelStats>,
    pub generated_at: String,
    pub total_aps: usize,
}

#[derive(Serialize)]
pub struct SimplifiedProbe {
    client_mac: String,
    ssid: String,
    signal_strength: i8,
    timestamp: String,
    frequency: u16,
    sequence_number: u16,
    supported_rates: Vec<f32>,
    ht_capabilities: bool,
    vht_capabilities: bool,
}

#[derive(Serialize)]
pub struct ProbesResponse {
    probes: Vec<SimplifiedProbe>,
}

#[derive(Serialize)]
pub struct DetailedAccessPoint {
    ssid: String,
    bssid: String,
    frequency: u16,
    channel: u8,
    signal_strength: i8,
    security: String,
    bandwidth: String,
    vendor: Option<String>,
    first_seen: String,
    last_seen: String,
    beacon_interval: u16,
    wps_enabled: bool,
    wps_locked: bool,
    wps_device_name: Option<String>,
    wps_manufacturer: Option<String>,
    wps_model: Option<String>,
    wps_model_number: Option<String>,
    wps_serial_number: Option<String>,
    encryption_cipher: String,
    authentication_method: String,
    max_data_rate: String,
    supported_rates: Vec<String>,
    country_code: String,
    country_environment: Option<String>,
    signal_history: Vec<beacon::SignalHistoryEntry>,
    connected_clients: Vec<beacon::ConnectedClient>,
    beacon_count: u32,
    data_packets: u32,
    management_packets: u32,
    control_packets: u32,
    retry_rate: f32,
    channel_utilization: f32,
    capabilities: Vec<String>,
    extended_capabilities: Vec<String>,
    ht_capabilities: Vec<String>,
    vht_capabilities: Vec<String>,
    he_capabilities: Vec<String>,
    ssid_hidden: bool,
    ssid_discovered_via: Option<String>,
    mfp_required: bool,
    mfp_capable: bool,
}

#[derive(Serialize)]
pub struct DetailedAccessPointResponse {
    access_point: DetailedAccessPoint,
}

#[derive(Serialize)]
pub struct HandshakeInfo {
    id: String,
    client_mac: String,
    ap_mac: String,
    ssid: String,
    timestamp: String,
    capture_type: String,
    message_pair: String,
    channel: u8,
    encryption: String,
    anonce: Option<String>,
    snonce: Option<String>,
    pmkid: Option<String>,
    mic: String,
    file_path: String,
}

#[derive(Serialize)]
pub struct HandshakesResponse {
    handshakes: Vec<HandshakeInfo>,
}

pub async fn get_beacon() -> Json<AccessPointResponse> {
    let dict = lock_or_recover(&beacon::STATIONS);
    let mut vector: Vec<SimplifiedAccessPoint> = Vec::new();

    for (_, station) in dict.iter() {
        // Determine bandwidth based on capabilities
        let bandwidth = if station.vht_supported {
            "80 MHz".to_string()
        } else if station.ht_supported {
            "40 MHz".to_string()
        } else {
            "20 MHz".to_string()
        };

        vector.push(SimplifiedAccessPoint {
            ssid: station.ssid.clone(),
            bssid: station.bssid.clone(),
            frequency: station.frequency,
            channel: station.channel,
            signal_strength: station.signal_strength,
            security: station.security.clone(),
            bandwidth,
            last_seen: station.last_seen.clone(),
            ssid_hidden: station.ssid_hidden,
            ssid_discovered_via: station.ssid_discovered_via.clone(),
        });
    }

    Json(AccessPointResponse {
        access_points: vector,
    })
}

pub async fn get_proberes() -> Json<Vec<beacon::Packet>> {
    let dict = lock_or_recover(&beacon::PROBE_RESS);
    let mut vector: Vec<beacon::Packet> = Vec::new();
    for (_, beacons) in dict.iter() {
        vector.push(beacons.clone());
    }
    Json(vector)
}

pub async fn get_probes() -> Json<ProbesResponse> {
    let dict = lock_or_recover(&beacon::PROBE_REQUESTS);
    let mut vector: Vec<SimplifiedProbe> = Vec::new();

    for (_, probe) in dict.iter() {
        vector.push(SimplifiedProbe {
            client_mac: probe.client_mac.clone(),
            ssid: probe.ssid.clone(),
            signal_strength: probe.signal_strength,
            timestamp: probe.last_seen.clone(),
            frequency: probe.frequency,
            sequence_number: probe.sequence_number,
            supported_rates: probe
                .supported_rates
                .iter()
                .chain(probe.extended_supported_rates.iter())
                .copied()
                .collect(),
            ht_capabilities: probe.ht_capabilities,
            vht_capabilities: probe.vht_capabilities,
        });
    }

    // Sort by timestamp (most recent first)
    vector.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));

    Json(ProbesResponse { probes: vector })
}

pub async fn get_access_point_by_mac(
    Path(mac): Path<String>,
) -> Result<Json<DetailedAccessPointResponse>, StatusCode> {
    let dict = lock_or_recover(&beacon::STATIONS);
    // Find the station by BSSID
    for (_, station) in dict.iter() {
        if station.bssid.to_uppercase() == mac.to_uppercase()
            || station.bssid.replace(":", "").to_uppercase() == mac.to_uppercase()
        {
            // Determine bandwidth
            let bandwidth = if station.vht_supported {
                "80 MHz".to_string()
            } else if station.ht_supported {
                "40 MHz".to_string()
            } else {
                "20 MHz".to_string()
            };

            // Format max data rate
            let max_data_rate = station
                .max_data_rate
                .map(|rate| format!("{} Mbps", rate))
                .unwrap_or_else(|| "Unknown".to_string());

            // Convert supported rates to strings
            let supported_rates: Vec<String> = station
                .supported_rates
                .iter()
                .chain(station.extended_supported_rates.iter())
                .map(|rate| format!("{} Mbps", rate))
                .collect();

            // Extract country info
            let country_code = station
                .country_info
                .as_ref()
                .map(|info| info.country_code.clone())
                .unwrap_or_else(|| "US".to_string());
            let country_environment = station
                .country_info
                .as_ref()
                .map(|info| info.environment.clone())
                .filter(|env| !env.is_empty());

            let detailed_ap = DetailedAccessPoint {
                ssid: station.ssid.clone(),
                bssid: station.bssid.clone(),
                frequency: station.frequency,
                channel: station.channel,
                signal_strength: station.signal_strength,
                security: station.security.clone(),
                bandwidth,
                vendor: station.vendor.clone(),
                first_seen: station.first_seen.clone(),
                last_seen: station.last_seen.clone(),
                beacon_interval: station.beacon_interval,
                wps_enabled: station.wps,
                wps_locked: station.wps_locked,
                wps_device_name: station.wps_device_name.clone(),
                wps_manufacturer: station.wps_manufacturer.clone(),
                wps_model: station.wps_model.clone(),
                wps_model_number: station.wps_model_number.clone(),
                wps_serial_number: station.wps_serial_number.clone(),
                encryption_cipher: station.encryption_cipher.clone(),
                authentication_method: station.authentication_method.clone(),
                max_data_rate,
                supported_rates,
                country_code,
                country_environment,
                signal_history: station.signal_history.iter().cloned().collect(),
                connected_clients: station.connected_clients.clone(),
                beacon_count: station.beacon_count,
                data_packets: station.data_packets,
                management_packets: station.management_packets,
                control_packets: station.control_packets,
                retry_rate: station.retry_rate,
                channel_utilization: station.channel_utilization,
                capabilities: station.capabilities.clone(),
                extended_capabilities: station.extended_capabilities.clone(),
                ht_capabilities: station.ht_capabilities_list.clone(),
                vht_capabilities: station.vht_capabilities_list.clone(),
                he_capabilities: station.he_capabilities_list.clone(),
                ssid_hidden: station.ssid_hidden,
                ssid_discovered_via: station.ssid_discovered_via.clone(),
                mfp_required: station.mfp_required,
                mfp_capable: station.mfp_capable,
            };

            return Ok(Json(DetailedAccessPointResponse {
                access_point: detailed_ap,
            }));
        }
    }

    Err(StatusCode::NOT_FOUND)
}

pub async fn get_handshakes() -> Json<HandshakesResponse> {
    let dict = lock_or_recover(&beacon::HANDSHAKES);
    let mut handshakes = Vec::new();

    for (_, hs) in dict.iter() {
        handshakes.push(HandshakeInfo {
            id: hs.id.clone(),
            client_mac: hs.client_mac.clone(),
            ap_mac: hs.ap_mac.clone(),
            ssid: hs.ssid.clone(),
            timestamp: hs.timestamp.clone(),
            capture_type: hs.capture_type.clone(),
            message_pair: hs.message_pair.clone(),
            channel: hs.channel,
            encryption: hs.encryption.clone(),
            anonce: hs.anonce.clone(),
            snonce: hs.snonce.clone(),
            pmkid: hs.pmkid.clone(),
            mic: hs.mic.clone(),
            file_path: hs.file_path.clone(),
        });
    }

    // Sort by timestamp (most recent first)
    handshakes.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));

    Json(HandshakesResponse { handshakes })
}

// [D29] GET /api/channels/analysis
// Aggregates per-channel metrics from the in-memory STATIONS map. One pass
// over all APs populates raw accumulators, a second pass computes the 2.4GHz
// adjacent-channel overlap penalty (±4 channels share spectrum via the 22MHz
// mask), then we derive a 0-100 congestion score blending AP density, BSS
// load IE utilisation, retry rate, and the overlap penalty.
pub async fn get_channel_analysis() -> Json<ChannelAnalysisResponse> {
    use std::collections::BTreeMap;

    struct Acc {
        frequency: u16,
        ap_count: u32,
        hidden: u32,
        ssids: Vec<String>,
        signal_sum: f64,
        signal_max: i8,
        signal_min: i8,
        util_sum: f64,
        util_max: f32,
        retry_sum: f64,
        beacons: u32,
        data_pkts: u32,
        mgmt_pkts: u32,
        bw_mix: BandwidthMix,
        sec_mix: SecurityMix,
    }

    let dict = lock_or_recover(&beacon::STATIONS);
    let total_aps = dict.len();

    // Pass 1: accumulate per-channel.
    let mut acc: BTreeMap<u8, Acc> = BTreeMap::new();
    for station in dict.values() {
        if station.channel == 0 {
            continue;
        }
        let entry = acc.entry(station.channel).or_insert_with(|| Acc {
            frequency: station.frequency,
            ap_count: 0,
            hidden: 0,
            ssids: Vec::new(),
            signal_sum: 0.0,
            signal_max: i8::MIN,
            signal_min: i8::MAX,
            util_sum: 0.0,
            util_max: 0.0,
            retry_sum: 0.0,
            beacons: 0,
            data_pkts: 0,
            mgmt_pkts: 0,
            bw_mix: BandwidthMix::default(),
            sec_mix: SecurityMix::default(),
        });

        entry.ap_count += 1;
        if station.ssid_hidden {
            entry.hidden += 1;
        }
        if !station.ssid.is_empty() && entry.ssids.len() < 8 {
            entry.ssids.push(station.ssid.clone());
        }
        entry.signal_sum += station.signal_strength as f64;
        if station.signal_strength > entry.signal_max {
            entry.signal_max = station.signal_strength;
        }
        if station.signal_strength < entry.signal_min {
            entry.signal_min = station.signal_strength;
        }
        entry.util_sum += station.channel_utilization as f64;
        if station.channel_utilization > entry.util_max {
            entry.util_max = station.channel_utilization;
        }
        entry.retry_sum += station.retry_rate as f64;
        entry.beacons += station.beacon_count;
        entry.data_pkts += station.data_packets;
        entry.mgmt_pkts += station.management_packets;

        // Bandwidth bucket (rough, matches existing bandwidth string logic).
        if station.vht_supported {
            entry.bw_mix.bw80 += 1;
        } else if station.ht_supported {
            entry.bw_mix.bw40 += 1;
        } else {
            entry.bw_mix.bw20 += 1;
        }

        // Security bucket — normalize the agent's security string.
        let sec = station.security.to_lowercase();
        if sec.contains("enterprise") || sec.contains("eap") || sec.contains("802.1x") {
            entry.sec_mix.wpa_enterprise += 1;
        } else if sec.contains("wpa3") || sec.contains("sae") {
            entry.sec_mix.wpa3 += 1;
        } else if sec.contains("wpa2") {
            entry.sec_mix.wpa2 += 1;
        } else if sec.contains("wpa") {
            entry.sec_mix.wpa += 1;
        } else if sec.contains("wep") {
            entry.sec_mix.wep += 1;
        } else if sec.contains("open") || sec.is_empty() {
            entry.sec_mix.open += 1;
        } else {
            entry.sec_mix.other += 1;
        }
    }

    // Snapshot just the (channel, ap_count) pairs so the overlap pass can see
    // neighbours without borrowing the map mutably.
    let channel_counts: Vec<(u8, u32)> = acc.iter().map(|(c, a)| (*c, a.ap_count)).collect();

    // Pass 2: build the response with congestion score + overlap table.
    let mut channels: Vec<ChannelStats> = Vec::with_capacity(acc.len());
    for (ch, a) in acc.iter() {
        let ch = *ch;
        let band = if a.frequency >= 5000 {
            "5GHz".to_string()
        } else if a.frequency >= 2400 {
            "2.4GHz".to_string()
        } else {
            "Unknown".to_string()
        };

        let avg_signal = (a.signal_sum / a.ap_count as f64) as f32;
        let avg_utilization = (a.util_sum / a.ap_count as f64) as f32;
        let avg_retry_rate = (a.retry_sum / a.ap_count as f64) as f32;

        // Overlap: only meaningful on 2.4GHz (1-14). ±4 channels share the
        // 22MHz mask. 5GHz uses non-overlapping 20MHz channels, so the list
        // stays empty there.
        let mut overlap_ap_count: u32 = 0;
        let mut overlapping_channels: Vec<OverlapEntry> = Vec::new();
        if band == "2.4GHz" {
            for (other_ch, other_count) in &channel_counts {
                if *other_ch == ch {
                    continue;
                }
                let diff = (*other_ch as i16 - ch as i16).unsigned_abs();
                if diff > 0 && diff <= 4 {
                    overlap_ap_count += *other_count;
                    overlapping_channels.push(OverlapEntry {
                        channel: *other_ch,
                        ap_count: *other_count,
                    });
                }
            }
        }

        // Congestion score 0-100:
        //   - AP density: 0 APs -> 0, 8+ APs -> 40 (soft cap so one busy
        //     channel doesn't dominate).
        //   - BSS-load utilisation (0-100) weighted 0.4.
        //   - Retry-rate penalty: retry_rate is 0-1, weighted up to 15.
        //   - 2.4GHz overlap: each overlapping AP adds 1.5, capped at 25.
        let density_score = (a.ap_count as f32 * 5.0).min(40.0);
        let util_score = avg_utilization * 0.4;
        let retry_score = (avg_retry_rate.clamp(0.0, 1.0) * 15.0).min(15.0);
        let overlap_score = (overlap_ap_count as f32 * 1.5).min(25.0);
        let congestion_score =
            (density_score + util_score + retry_score + overlap_score).clamp(0.0, 100.0);

        channels.push(ChannelStats {
            channel: ch,
            frequency: a.frequency,
            band,
            ap_count: a.ap_count,
            hidden_ap_count: a.hidden,
            ssids: a.ssids.clone(),
            avg_signal,
            max_signal: a.signal_max,
            min_signal: a.signal_min,
            avg_utilization,
            max_utilization: a.util_max,
            avg_retry_rate,
            total_beacons: a.beacons,
            total_data_packets: a.data_pkts,
            total_management_packets: a.mgmt_pkts,
            bandwidth_mix: a.bw_mix.clone(),
            security_mix: a.sec_mix.clone(),
            congestion_score,
            overlapping_channels,
        });
    }

    Json(ChannelAnalysisResponse {
        channels,
        generated_at: chrono::Utc::now().to_rfc3339(),
        total_aps,
    })
}

// Download handshake PCAP file
pub async fn download_handshake_pcap(
    Path(handshake_id): Path<String>,
) -> Result<impl IntoResponse, StatusCode> {
    use std::fs;

    // Find handshake by ID and extract needed data
    let (file_path, ssid, ap_mac) = {
        let handshakes = lock_or_recover(&beacon::HANDSHAKES);
        let handshake = handshakes
            .values()
            .find(|hs| hs.id == handshake_id)
            .ok_or(StatusCode::NOT_FOUND)?;

        (
            handshake.file_path.clone(),
            handshake.ssid.clone(),
            handshake.ap_mac.clone(),
        )
    };

    // Read PCAP file
    let pcap_data = fs::read(&file_path).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    // Generate filename for download
    let filename = format!(
        "handshake_{}_{}.pcap",
        ssid.replace(" ", "_"),
        ap_mac.replace(":", "")
    );

    let content_disposition = format!("attachment; filename=\"{}\"", filename);

    Ok((
        [
            (CONTENT_TYPE, "application/vnd.tcpdump.pcap".to_string()),
            (CONTENT_DISPOSITION, content_disposition),
        ],
        pcap_data,
    ))
}
