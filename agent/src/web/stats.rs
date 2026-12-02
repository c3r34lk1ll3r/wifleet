//! `GET /api/stats` — counts of what the agent holds, without the lists.
//!
//! The dashboard shows totals (APs, clients, probes, handshakes, alerts) and
//! used to download every list just to count it. This returns the counts in
//! one small response.
//!
//! Several agents can see the same AP / client, and the dashboard proxy merges
//! duplicates when it combines lists. To count the same way across devices it
//! asks for `?keys=true`: the identifiers it de-duplicates on, much smaller
//! than the lists themselves.

use std::collections::{BTreeSet, HashMap};

use axum::Json;
use axum::extract::Query;
use serde::{Deserialize, Serialize};

use crate::beacon::store::lock_or_recover;
use crate::beacon::{self, Station};
use crate::rogue;

#[derive(Deserialize, Default)]
pub struct StatsQuery {
    /// Include the de-duplication keys (`keys` field).
    #[serde(default)]
    pub keys: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StatsKeys {
    /// `[bssid, channel]` per AP (the proxy merges APs on both).
    pub access_points: Vec<(String, u8)>,
    /// Upper-case MAC per client.
    pub clients: Vec<String>,
    /// `[client_mac, ssid]` per probe entry.
    pub probes: Vec<(String, String)>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StatsResponse {
    pub access_points: usize,
    /// Distinct MACs that sent a probe or are connected to an AP — the same
    /// set `GET /api/client` lists.
    pub clients: usize,
    /// Probe entries (one per client MAC + SSID), as `GET /api/probes` lists.
    pub probes: usize,
    pub handshakes: usize,
    pub alerts_total: usize,
    pub alerts_active: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keys: Option<StatsKeys>,
}

/// Alert counts, taken under the alert lock.
#[derive(Default, Clone, Copy)]
pub struct AlertCounts {
    pub total: usize,
    pub active: usize,
}

/// Pure counting over the stores' contents (unit-tested below).
/// `probes` holds `(client_mac, ssid)` per probe entry.
pub fn compute_stats(
    stations: &HashMap<String, Station>,
    probes: &[(String, String)],
    handshakes: usize,
    alerts: AlertCounts,
    with_keys: bool,
) -> StatsResponse {
    // Same client set as get_all_clients: probe senders + connected clients.
    let mut client_macs: BTreeSet<String> =
        probes.iter().map(|(mac, _)| mac.to_uppercase()).collect();
    for station in stations.values() {
        for c in &station.connected_clients {
            client_macs.insert(c.mac_address.to_uppercase());
        }
    }

    let keys = with_keys.then(|| StatsKeys {
        access_points: stations
            .values()
            .map(|s| (s.bssid.clone(), s.channel))
            .collect(),
        clients: client_macs.iter().cloned().collect(),
        probes: probes.to_vec(),
    });

    StatsResponse {
        access_points: stations.len(),
        clients: client_macs.len(),
        probes: probes.len(),
        handshakes,
        alerts_total: alerts.total,
        alerts_active: alerts.active,
        keys,
    }
}

pub async fn get_stats(Query(q): Query<StatsQuery>) -> Json<StatsResponse> {
    // One store lock at a time (as the list handlers do), never two at once.
    let handshakes = lock_or_recover(&beacon::HANDSHAKES).len();
    let alerts = {
        let a = lock_or_recover(&rogue::ROGUE_ALERTS);
        AlertCounts {
            total: a.len(),
            active: a.iter().filter(|x| !x.dismissed).count(),
        }
    };
    let probes: Vec<(String, String)> = lock_or_recover(&beacon::PROBE_REQUESTS)
        .values()
        .map(|p| (p.client_mac.clone(), p.ssid.clone()))
        .collect();
    let stations = lock_or_recover(&beacon::STATIONS);
    Json(compute_stats(
        &stations, &probes, handshakes, alerts, q.keys,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::beacon::{ConnectedClient, STATIONS, parsing_beacon};
    use crate::sniffer::parse_capture_frame;
    use crate::test_frames::{beacon_frame, captured_packet, radiotap_header};
    use libwifi::frame::Frame;

    /// A real `Station`, produced by the parser from a synthetic beacon.
    fn station(ssid: &str, last_octet: u8, channel: u8) -> Station {
        let pkt = captured_packet(
            &radiotap_header(Some(2437), Some(-50)),
            &beacon_frame(
                [0x02, 0x00, 0x00, 0x00, 0x5a, last_octet],
                ssid,
                Some(channel),
            ),
        );
        let (rt, beacon) = match parse_capture_frame(&pkt).expect("capture parses") {
            (rt, Frame::Beacon(b), _) => (rt, b),
            (_, other, _) => panic!("expected a beacon, got {other:?}"),
        };
        let key = format!("{ssid}:{}", beacon.header.address_2);
        assert!(parsing_beacon(beacon, rt, &pkt));
        lock_or_recover(&STATIONS)
            .get(&key)
            .cloned()
            .expect("station stored")
    }

    fn client(mac: &str) -> ConnectedClient {
        ConnectedClient {
            mac_address: mac.to_string(),
            signal_strength: -60,
            connected_duration: 0,
            data_transmitted: 0,
            data_received: 0,
            last_seen: String::new(),
            first_seen: String::new(),
            power_save_mode: false,
        }
    }

    fn pair(mac: &str, ssid: &str) -> (String, String) {
        (mac.to_string(), ssid.to_string())
    }

    #[test]
    fn counts_clients_as_the_union_of_probe_senders_and_connected_clients() {
        let mut a = station("stats-a", 1, 6);
        a.connected_clients = vec![client("aa:aa:aa:aa:aa:01"), client("AA:AA:AA:AA:AA:02")];
        let b = station("stats-b", 2, 11);
        let stations = HashMap::from([("a".to_string(), a), ("b".to_string(), b)]);
        // Two probe entries from one MAC (two SSIDs), one from a connected client
        // written in lower case, one from a new MAC.
        let probes = vec![
            pair("AA:AA:AA:AA:AA:02", "home"),
            pair("AA:AA:AA:AA:AA:02", "office"),
            pair("aa:aa:aa:aa:aa:01", "cafe"),
            pair("BB:BB:BB:BB:BB:01", ""),
        ];
        let alerts = AlertCounts {
            total: 3,
            active: 2,
        };

        let s = compute_stats(&stations, &probes, 4, alerts, false);

        assert_eq!(s.access_points, 2);
        assert_eq!(s.clients, 3, "case-insensitive union: ..01, ..02, BB..01");
        assert_eq!(
            s.probes, 4,
            "one entry per MAC + SSID, as /api/probes lists"
        );
        assert_eq!(s.handshakes, 4);
        assert_eq!((s.alerts_total, s.alerts_active), (3, 2));
        assert_eq!(s.keys, None, "keys only on request");
    }

    #[test]
    fn keys_identify_what_the_proxy_deduplicates_on() {
        let mut a = station("stats-keys", 3, 36);
        a.connected_clients = vec![client("cc:cc:cc:cc:cc:01")];
        let bssid = a.bssid.clone();
        let stations = HashMap::from([("a".to_string(), a)]);
        let probes = vec![pair("DD:DD:DD:DD:DD:01", "net")];

        let s = compute_stats(&stations, &probes, 0, AlertCounts::default(), true);
        let keys = s.keys.expect("keys requested");

        assert_eq!(keys.access_points, vec![(bssid, 36)]);
        assert_eq!(
            keys.clients,
            vec![
                "CC:CC:CC:CC:CC:01".to_string(),
                "DD:DD:DD:DD:DD:01".to_string()
            ]
        );
        assert_eq!(keys.probes, probes);
    }

    #[test]
    fn empty_stores_count_zero() {
        let s = compute_stats(&HashMap::new(), &[], 0, AlertCounts::default(), true);
        assert_eq!((s.access_points, s.clients, s.probes), (0, 0, 0));
        let keys = s.keys.unwrap();
        assert!(keys.access_points.is_empty() && keys.clients.is_empty() && keys.probes.is_empty());
    }
}
