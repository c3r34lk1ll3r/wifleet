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
                if packet.len() < 36 {
                    continue;
                }

                // Parse radiotap header
                let radiotap = match Radiotap::from_bytes(packet) {
                    Ok(r) => r,
                    Err(_) => continue,
                };

                let radiotap_len = u16::from_le_bytes([packet[2], packet[3]]) as usize;
                if radiotap_len >= packet.len() {
                    continue;
                }

                let raw_frame = &packet[radiotap_len..];

                if let Ok(frame) = libwifi::parse_frame(raw_frame, false) {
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
                            beacon::increment_control_counters(
                                &block_ack.destination.to_long_string(),
                            );
                        }
                        _ => {}
                    }
                }
            }
            Err(e) => {
                tracing::error!("Error receiving packet: {}", e);
                break;
            }
        }
    }

    tracing::info!("Sniffer stopped on {}", interface_name);
}
