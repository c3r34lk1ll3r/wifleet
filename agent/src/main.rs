use axum::{
    Router, middleware,
    routing::{get, post},
};
use tokio::net::TcpListener;
use tower_http::catch_panic::CatchPanicLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;
extern crate libc;
use agent::{auth, beacon, config, db, rogue, web};

/// Wait for SIGTERM or SIGINT (Ctrl+C), then clean up child processes.
async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }

    tracing::info!("Shutdown signal received, cleaning up child processes...");
    web::kill_all_attack_processes();
    tracing::info!("Cleanup complete, shutting down.");
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    // Resolve bind address and API-key policy (see config.rs for the rules).
    let config = config::AgentConfig::load();
    let bind_addr = config.bind_addr;
    let auth_state = auth::AuthState::new(config.api_key);

    // Start background thread to reap zombie processes
    std::thread::spawn(|| {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(5));
            // Try to reap any zombie children
            unsafe {
                loop {
                    let result = libc::waitpid(-1, std::ptr::null_mut(), libc::WNOHANG);
                    if result <= 0 {
                        break;
                    }
                }
            }
        }
    });

    // [P3.1] Use lock_or_recover so a panic mid-mutation doesn't brick startup or
    // the periodic flusher (poisoned mutex → all subsequent lock() calls fail).
    use beacon::store::lock_or_recover;

    // Initialize SQLite database and load persisted data
    db::init_db();
    {
        let stations = db::load_all_stations();
        if !stations.is_empty() {
            let mut map = lock_or_recover(&beacon::STATIONS);
            for (key, station) in stations {
                map.insert(key, station);
            }
            tracing::info!("Loaded {} access points from database", map.len());
        }
    }
    {
        let handshakes = db::load_all_handshakes();
        if !handshakes.is_empty() {
            let mut map = lock_or_recover(&beacon::HANDSHAKES);
            for (key, hs) in handshakes {
                map.insert(key, hs);
            }
            tracing::info!("Loaded {} handshakes from database", map.len());
        }
    }
    {
        let whitelist = db::load_all_whitelist();
        if !whitelist.is_empty() {
            let mut wl = lock_or_recover(&rogue::WHITELIST);
            *wl = whitelist;
            tracing::info!("Loaded {} whitelist entries from database", wl.len());
        }
    }
    {
        let alerts = db::load_all_alerts();
        if !alerts.is_empty() {
            let mut al = lock_or_recover(&rogue::ROGUE_ALERTS);
            *al = alerts;
            tracing::info!("Loaded {} rogue alerts from database", al.len());
        }
    }
    {
        if let Some(cfg) = db::load_detection_config() {
            *lock_or_recover(&rogue::DETECTION_CONFIG) = cfg;
            tracing::info!("Loaded detection config from database");
        }
    }
    {
        if let Some(cfg) = db::load_capture_config() {
            *lock_or_recover(&beacon::store::CAPTURE_CONFIG) = cfg;
            tracing::info!("Loaded capture config from database");
        }
    }

    // Periodic flush thread (every 30s)
    std::thread::spawn(|| {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(30));
            let stations = beacon::store::lock_or_recover(&beacon::STATIONS).clone();
            db::flush_stations(&stations);
        }
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);
    // Define routes
    let app = Router::new()
        .route("/api", get(web::health_check))
        .route(
            "/api/ap",
            get(web::get_beacon).delete(web::delete_all_access_points),
        )
        .route("/api/ap/bulk-delete", post(web::bulk_delete_access_points))
        .route("/api/probes", get(web::get_probes))
        .route("/api/probe_res", get(web::get_proberes))
        .route(
            "/api/ap/{mac}",
            get(web::get_access_point_by_mac).delete(web::delete_access_point),
        )
        // [D29] Per-channel spectrum analysis aggregated from STATIONS map
        .route("/api/channels/analysis", get(web::get_channel_analysis))
        .route(
            "/api/client",
            get(web::get_all_clients).delete(web::delete_all_clients),
        )
        .route("/api/client/bulk-delete", post(web::bulk_delete_clients))
        .route(
            "/api/client/{mac}",
            get(web::get_client_by_mac).delete(web::delete_client),
        )
        .route("/api/handshakes", get(web::get_handshakes))
        .route(
            "/api/handshake/{id}",
            axum::routing::delete(web::delete_handshake),
        )
        .route(
            "/api/handshake/{id}/download",
            get(web::download_handshake_pcap),
        )
        .route(
            "/api/capture/config",
            get(web::get_capture_config).post(web::update_capture_config),
        )
        .route("/api/info", get(web::get_system_info))
        // [F5] Counts without the lists (?keys=true adds de-duplication keys).
        .route("/api/stats", get(web::get_stats))
        .route("/api/interface/mode", post(web::set_interface_mode))
        .route("/api/scan/start", post(web::start_scan))
        .route("/api/scan/stop", post(web::stop_scan))
        .route("/api/scan/status", get(web::scan_status))
        .route("/api/hopping/start", post(web::start_hopping))
        .route("/api/hopping/stop", post(web::stop_hopping))
        .route("/api/hopping/status", get(web::hopping_status))
        .route("/api/channel", post(web::set_channel))
        .route("/api/channel/{interface}", get(web::get_channel_status))
        .route("/api/attack/active", get(web::get_active_attacks))
        .route("/api/attack/stop", post(web::stop_attack_by_id))
        .route("/api/attack/deauth", post(web::deauth_attack))
        .route("/api/attack/wps", post(web::wps_bruteforce_attack))
        .route("/api/attack/wps/{bssid}/status", get(web::get_wps_status))
        .route("/api/attack/beacon_flood", post(web::beacon_flood_attack))
        .route("/api/attack/auth_flood", post(web::auth_flood_attack))
        .route("/api/attack/jam", post(web::channel_jam_attack))
        .route("/api/attack/mana", post(web::mana_attack))
        .route("/api/attack/mana/stop", post(web::stop_mana_attack))
        .route(
            "/api/attack/mana/{interface}/status",
            get(web::get_mana_status),
        )
        .route("/api/attack/mana/{interface}/logs", get(web::get_mana_logs))
        .route(
            "/api/attack/mana/{interface}/handshakes/download",
            get(web::download_handshake_file),
        )
        .route("/api/attack/mana/{interface}/ping", get(web::ping_hostapd))
        .route(
            "/api/attack/mana/{interface}/events",
            get(web::get_event_log),
        )
        // Clear data (mana)
        .route(
            "/api/attack/mana/clear/eap",
            post(web::clear_eap_credentials),
        )
        .route(
            "/api/attack/mana/clear/clients",
            post(web::clear_historical_clients),
        )
        .route("/api/attack/mana/clear/events", post(web::clear_event_log))
        // Hostapd control (mana)
        .route("/api/attack/mana/deauth", post(web::deauth_client))
        .route(
            "/api/attack/mana/disassociate",
            post(web::disassociate_client),
        )
        .route("/api/attack/mana/poll", post(web::poll_client))
        .route("/api/attack/mana/acl", post(web::manage_acl))
        .route("/api/attack/mana/enable", post(web::enable_ap))
        .route("/api/attack/mana/disable", post(web::disable_ap))
        .route("/api/attack/mana/stop-ap", post(web::stop_ap))
        .route("/api/attack/mana/wps/pin", post(web::wps_pin))
        .route("/api/attack/mana/wps/check", post(web::wps_check_pin))
        .route("/api/attack/mana/wps/pbc", post(web::wps_pbc))
        .route("/api/attack/mana/wps/cancel", post(web::wps_cancel))
        .route(
            "/api/attack/mana/{interface}/wps/status",
            get(web::wps_get_status),
        )
        // Certificates
        .route("/api/certs", get(web::list_certs_hostapd))
        .route("/api/certs/generate", post(web::generate_certs))
        .route("/api/certs/upload", post(web::upload_certs))
        .route(
            "/api/certs/{name}",
            axum::routing::delete(web::delete_certs),
        )
        .route("/api/network/forward/start", post(web::start_forwarding))
        .route("/api/network/forward/stop", post(web::stop_forwarding))
        .route(
            "/api/network/forward/status",
            get(web::get_forwarding_status),
        )
        .route("/api/dhcp/start", post(web::start_dhcp_server))
        .route("/api/dhcp/stop", post(web::stop_dhcp_server))
        .route("/api/dhcp/{interface}/info", get(web::get_dhcp_info))
        // Network interface listing + tcpdump capture (rogue-AP tunnel).
        // NAT/forwarding uses the existing /api/network/forward/* routes (D13).
        .route("/api/interfaces", get(web::list_interfaces))
        .route("/api/capture/tcpdump/start", post(web::start_tcpdump))
        .route("/api/capture/tcpdump/stop", post(web::stop_tcpdump))
        .route(
            "/api/capture/tcpdump/{interface}/status",
            get(web::get_tcpdump_status),
        )
        .route(
            "/api/capture/tcpdump/{interface}/download",
            get(web::download_tcpdump),
        )
        .route("/api/ws/notifications", get(web::websocket_handler))
        // Rogue AP detection
        .route("/api/rogue/whitelist", get(web::get_whitelist))
        .route("/api/rogue/whitelist", post(web::add_whitelist_entry))
        .route(
            "/api/rogue/whitelist/{id}",
            axum::routing::delete(web::remove_whitelist_entry).put(web::update_whitelist_entry),
        )
        .route("/api/rogue/alerts", get(web::get_rogue_alerts))
        .route(
            "/api/rogue/alerts",
            axum::routing::delete(web::clear_rogue_alerts),
        )
        .route(
            "/api/rogue/alerts/{id}",
            axum::routing::delete(web::delete_rogue_alert),
        )
        .route(
            "/api/rogue/alerts/{id}/dismiss",
            post(web::dismiss_rogue_alert),
        )
        .route("/api/rogue/config", get(web::get_detection_config))
        .route("/api/rogue/config", post(web::update_detection_config))
        .route("/api/rogue/karma", get(web::get_karma_tracker))
        .route("/api/auth/ws-ticket", get(auth::ws_ticket_handler))
        // Layer order (outermost first): trace → catch-panic → CORS → auth.
        // CORS preflight is answered before auth; panics become 500s.
        .layer(middleware::from_fn_with_state(
            auth_state,
            auth::require_api_key,
        ))
        .layer(cors)
        .layer(CatchPanicLayer::new())
        .layer(TraceLayer::new_for_http());

    // Run the server with graceful shutdown
    tracing::info!("Server running at http://{}", bind_addr);

    let listener = match TcpListener::bind(bind_addr).await {
        Ok(listener) => listener,
        Err(e) => {
            tracing::error!("Failed to bind {bind_addr}: {e}");
            return;
        }
    };
    if let Err(e) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        tracing::error!("Server error: {e}");
    }
}
