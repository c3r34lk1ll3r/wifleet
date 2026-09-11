export interface AlertTypeInfo {
  label: string;
  category: string;
  categoryColor: string;
  description: string;
  mitigations: string[];
  extraFieldLabels: Record<string, string>;
}

export const ALERT_TYPE_INFO: Record<string, AlertTypeInfo> = {
  deauth_flood: {
    label: "Deauth Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "A deauthentication flood attack sends a large number of forged deauth frames to disconnect clients from an access point. This is often a precursor to an evil twin or handshake capture attack.",
    mitigations: [
      "Enable 802.11w (Management Frame Protection / PMF) on all access points",
      "Use WPA3-SAE which mandates PMF",
      "Monitor for the attacker's source MAC and block at the infrastructure level",
      "Consider using wireless intrusion prevention systems (WIPS) with automatic containment",
    ],
    extraFieldLabels: {
      source_mac: "Attacker MAC",
      target_mac: "Target MAC",
      reason_code: "Reason Code",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  client_targeted_deauth: {
    label: "Client-Targeted Deauth",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "A targeted deauthentication attack repeatedly disconnects a specific client, often to force it to reconnect to an attacker-controlled evil twin AP for credential capture.",
    mitigations: [
      "Enable 802.11w (PMF) to protect management frames",
      "Investigate the targeted client — it may be a high-value target",
      "Check for evil twin APs on the same or adjacent channels",
      "Alert the user of the targeted device about potential credential theft",
    ],
    extraFieldLabels: {
      source_mac: "Attacker MAC",
      target_client_mac: "Target Client MAC",
      reason_code: "Reason Code",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  auth_flood: {
    label: "Auth Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "An authentication flood sends many authentication frames from spoofed MAC addresses to exhaust an AP's authentication table, causing denial of service for legitimate clients.",
    mitigations: [
      "Enable rate limiting on authentication frames at the AP",
      "Deploy WIPS with automatic containment capabilities",
      "Consider MAC address filtering as an additional layer",
      "Monitor for the pattern of many unique source MACs targeting one AP",
    ],
    extraFieldLabels: {
      target_bssid: "Target AP",
      unique_source_count: "Unique Sources",
      total_frame_count: "Total Frames",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  evil_twin: {
    label: "Evil Twin",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "An evil twin attack creates a rogue access point with the same SSID as a legitimate network but with a different BSSID. Clients may connect to the rogue AP, exposing their traffic to the attacker.",
    mitigations: [
      "Maintain an up-to-date whitelist of legitimate BSSIDs for each SSID",
      "Enable 802.1X (RADIUS) authentication — clients will reject the rogue AP's certificate",
      "Use EAP-TLS with mutual authentication to prevent MITM",
      "Physically locate and remove the rogue device",
    ],
    extraFieldLabels: {
      observed_bssid: "Rogue BSSID",
      known_bssids: "Legitimate BSSIDs",
      security: "Security",
      channel: "Channel",
      vendor: "Vendor",
    },
  },
  downgrade_attack: {
    label: "Downgrade Attack",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "A downgrade attack advertises a known SSID with weaker security than expected (e.g., WPA instead of WPA2). This tricks clients into connecting with weaker encryption, making traffic easier to intercept.",
    mitigations: [
      "Configure clients to only connect with the expected security level",
      "Remove support for legacy protocols (WEP, WPA-TKIP) on all APs",
      "Use WPA3 transition mode to encourage upgrades while maintaining compatibility",
      "Investigate the source AP — it may be a rogue device",
    ],
    extraFieldLabels: {
      expected_security: "Expected Security",
      observed_security: "Observed Security",
    },
  },
  suspicious_channel: {
    label: "Suspicious Channel",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "A known SSID+BSSID is operating on an unexpected channel. This could indicate channel misconfiguration or a rogue AP replaying beacons on a different channel to lure clients.",
    mitigations: [
      "Verify the AP's channel configuration matches expectations",
      "If intentional, update the whitelist with the new channel",
      "If unintentional, investigate for possible rogue AP cloning",
      "Check for nearby APs that may be causing DFS channel changes",
    ],
    extraFieldLabels: {
      expected_channel: "Expected Channel",
      observed_channel: "Observed Channel",
      vendor: "Vendor",
    },
  },
  beacon_flood: {
    label: "Beacon Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "A beacon flood attack generates a massive number of fake access points with random BSSIDs. This overwhelms client devices' network lists and can cause denial of service by exhausting memory and CPU.",
    mitigations: [
      "Use preferred network lists (PNLs) to avoid auto-connecting to unknown SSIDs",
      "Deploy WIPS to detect and locate the source of the flood",
      "The agent automatically blocks fake AP insertion and purges single-beacon fakes during detection",
      "Physically locate the attacker — tools like mdk4 require proximity",
    ],
    extraFieldLabels: {
      new_ap_count: "New APs Detected",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  probe_flood: {
    label: "Probe Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "A probe request flood sends a high volume of probe requests from a single MAC address, indicating active wireless reconnaissance or network scanning.",
    mitigations: [
      "Identify and investigate the source device",
      "Consider deploying client isolation on the network",
      "Use probe request suppression if supported by your AP vendor",
      "Monitor for follow-up attacks (evil twin, deauth) that often accompany reconnaissance",
    ],
    extraFieldLabels: {
      source_mac: "Source MAC",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  signal_anomaly: {
    label: "Signal Anomaly",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "The signal strength of a whitelisted AP has deviated significantly from its established baseline. A rogue AP impersonating a legitimate one will be in a different physical location, producing a different RSSI signature.",
    mitigations: [
      "Physically verify the AP is in its expected location",
      "Check if the AP was recently moved or if there are new obstructions",
      "Compare the rogue AP's signal pattern with the legitimate AP's history",
      "If confirmed rogue, locate and remove the impersonating device",
    ],
    extraFieldLabels: {
      current_rssi: "Current RSSI (dBm)",
      median_rssi: "Baseline RSSI (dBm)",
      deviation_dbm: "Deviation (dBm)",
      consecutive_count: "Consecutive Anomalies",
    },
  },
  wps_bruteforce: {
    label: "WPS Brute-Force",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "Multiple WPS PIN attempts have been detected against an access point. An attacker is likely using tools like Reaver or Bully to brute-force the WPS PIN and recover the WPA passphrase.",
    mitigations: [
      "Disable WPS on all access points — it is inherently vulnerable",
      "If WPS must remain enabled, enable WPS lockout after failed attempts",
      "Monitor the source client MAC and block at infrastructure level",
      "Consider upgrading to WPA3 which does not use WPS",
    ],
    extraFieldLabels: {
      source_client_mac: "Attacker MAC",
      attempt_count: "Attempts",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  assoc_flood: {
    label: "Assoc Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "An association flood sends many association requests from spoofed MACs to exhaust the AP's client association table, preventing legitimate clients from connecting.",
    mitigations: [
      "Enable association rate limiting on the AP",
      "Deploy WIPS with automatic containment",
      "Use 802.11w (PMF) to make spoofing association frames harder",
      "Consider enabling MAC-based access control as an additional layer",
    ],
    extraFieldLabels: {
      target_bssid: "Target AP",
      unique_source_count: "Unique Sources",
      frame_count: "Total Frames",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  disassoc_flood: {
    label: "Disassoc Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "A disassociation flood sends forged disassociation frames to disconnect clients from an AP. Similar to deauth floods but uses disassociation instead of deauthentication frames.",
    mitigations: [
      "Enable 802.11w (PMF) to protect management frames",
      "Use WPA3-SAE which mandates PMF",
      "Monitor for the attacker's source MAC",
      "Deploy WIPS with automatic containment capabilities",
    ],
    extraFieldLabels: {
      source_mac: "Attacker MAC",
      target_mac: "Target MAC",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  rts_cts_abuse: {
    label: "RTS/CTS Abuse",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "RTS/CTS abuse exploits the 802.11 channel reservation mechanism. By flooding RTS or CTS frames, an attacker can monopolize the wireless channel via the NAV (Network Allocation Vector), causing denial of service.",
    mitigations: [
      "Some enterprise APs can detect and mitigate NAV attacks",
      "Use RTS/CTS threshold settings on APs to reduce impact",
      "Physically locate the source of the attack",
      "Consider using 5 GHz / 6 GHz bands which may be less affected",
    ],
    extraFieldLabels: {
      source_mac: "Source MAC",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  pmkid_attack: {
    label: "PMKID Attack",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "PMKID harvesting captures the PMKID from EAPOL M1 frames without completing the 4-way handshake. The attacker connects briefly, gets M1 with PMKID, then disconnects — this PMKID can be cracked offline to recover the passphrase.",
    mitigations: [
      "Use WPA3-SAE which is not vulnerable to PMKID attacks",
      "Use strong, random passphrases (20+ characters) to resist offline cracking",
      "Disable PMKID caching on the AP if supported",
      "Monitor for repeated auth/assoc cycles from the same client",
    ],
    extraFieldLabels: {
      client_mac: "Attacker Client MAC",
      unanswered_m1_count: "Unanswered M1 Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  karma_attack: {
    label: "Karma/MANA Attack",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "A Karma/MANA attack uses a rogue AP that responds to any probe request with a matching probe response, pretending to be every network a client is looking for. This lures clients into connecting to the attacker.",
    mitigations: [
      "Configure clients to not auto-connect to open networks",
      "Remove unused SSIDs from client preferred network lists",
      "Use 802.1X authentication — clients will reject the rogue AP",
      "Physically locate and remove the rogue device broadcasting multiple SSIDs",
    ],
    extraFieldLabels: {
      bssid: "Rogue BSSID",
      ssid_count: "SSIDs Responded To",
      ssids: "SSID List",
      threshold: "Threshold",
    },
  },
  ssid_spoofing: {
    label: "SSID Spoofing",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "An SSID has been detected that is visually similar to a whitelisted network name, using homoglyph characters (e.g., Cyrillic lookalikes) or character substitutions to trick users into connecting.",
    mitigations: [
      "Educate users to verify network names carefully before connecting",
      "Use 802.1X authentication to prevent connections to impersonating APs",
      "Physically locate and remove the rogue device",
      "Consider adding the spoofed SSID to a blocklist if your infrastructure supports it",
    ],
    extraFieldLabels: {
      legitimate_ssid: "Legitimate SSID",
      spoofed_ssid: "Spoofed SSID",
      bssid: "Rogue BSSID",
    },
  },
  rapid_bssid_change: {
    label: "Rapid BSSID Change",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "Multiple different BSSIDs are advertising the same SSID in a short time window. This indicates automated evil twin rotation or a beacon flood using real SSID names to evade simple detection.",
    mitigations: [
      "Maintain an up-to-date BSSID whitelist for each SSID",
      "Investigate the BSSIDs — check vendor OUIs to identify the hardware",
      "Deploy WIPS to automatically contain rogue APs",
      "Physically locate the device(s) generating the rapidly changing BSSIDs",
    ],
    extraFieldLabels: {
      ssid: "SSID",
      unique_bssid_count: "Unique BSSIDs",
      bssids: "BSSID List",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  null_probe_resp: {
    label: "Null Probe Response",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "An AP is sending probe responses with empty or null SSIDs. This is unusual — legitimate APs include the SSID in probe responses. This may indicate hidden network reconnaissance or a misconfigured AP.",
    mitigations: [
      "Investigate the AP sending null probe responses",
      "If it's a legitimate hidden AP, verify it's not leaking information",
      "Check for reconnaissance tools targeting hidden networks in the area",
      "Consider if the AP's firmware needs updating",
    ],
    extraFieldLabels: {
      bssid: "AP BSSID",
      dest_mac: "Destination MAC",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  probe_resp_flood: {
    label: "Probe Response Flood",
    category: "Flood / DoS",
    categoryColor: "volcano",
    description:
      "An abnormally high rate of probe responses from a single BSSID indicates automated rogue AP tooling. The attacker is aggressively responding to client probes to lure connections.",
    mitigations: [
      "Identify the source BSSID and vendor",
      "Physically locate and remove the rogue device",
      "Deploy WIPS with rogue AP containment",
      "Configure clients to use preferred network lists and avoid auto-connecting",
    ],
    extraFieldLabels: {
      bssid: "Source BSSID",
      frame_count: "Frame Count",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  hidden_ssid_enum: {
    label: "Hidden SSID Enum",
    category: "Reconnaissance",
    categoryColor: "purple",
    description:
      "Many unique SSIDs are being probed against a hidden AP's BSSID. An attacker is brute-forcing SSID names to discover the hidden network's SSID — normal clients probe for only a few known SSIDs.",
    mitigations: [
      "Hidden SSIDs provide no real security — consider making the SSID visible",
      "Use strong authentication (802.1X / WPA3) rather than relying on SSID hiding",
      "Monitor and block the source of the enumeration attempts",
      "Consider deploying honeypot SSIDs to detect and track attackers",
    ],
    extraFieldLabels: {
      target_bssid: "Target AP",
      unique_ssid_count: "Unique SSIDs Probed",
      probed_ssids: "Probed SSID List",
      window_secs: "Detection Window",
      threshold: "Threshold",
    },
  },
  unknown_ssid: {
    label: "Unknown SSID",
    category: "Impersonation",
    categoryColor: "red",
    description:
      "An SSID not present in the whitelist has been detected. This may be a new legitimate network or a potential rogue AP.",
    mitigations: [
      "Verify if this is a new legitimate network and add it to the whitelist",
      "Investigate the AP's BSSID and vendor to determine legitimacy",
      "If unauthorized, physically locate and remove the device",
    ],
    extraFieldLabels: {},
  },
};
