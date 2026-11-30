# External Dependencies

This tool requires the following external command-line tools to be installed on the system.

## Required Tools

| Tool | Package | Used For | Install Command |
|------|---------|----------|-----------------|
| `iw` | iw | Channel control, interface info, station dump | `apt install iw` |
| `iwconfig` | wireless-tools | Interface mode detection, TX power | `apt install wireless-tools` |
| `ip` | iproute2 | Interface up/down, MAC address setting | `apt install iproute2` |
| `hostapd` | patched build (separate repo) | Karma / evil-twin rogue AP — see the "Karma rogue-AP" section below | stock `apt install hostapd` is **not** sufficient |
| `mdk4` | mdk4 | Deauth, disassoc, beacon flood, auth flood, channel jamming | `apt install mdk4` |
| `iptables` | iptables | Rogue-AP NAT tunnel (MASQUERADE + FORWARD rules) | `apt install iptables` |
| `tcpdump` | tcpdump | Rogue-AP live packet capture (pcap) | `apt install tcpdump` |

## Attack Tools (Optional but Recommended)

| Tool | Package | Used For | Install Command |
|------|---------|----------|-----------------|
| `aircrack-ng` | aircrack-ng | Handshake cracking (CPU) | `apt install aircrack-ng` |
| `reaver` | reaver | WPS PIN brute force, Pixie Dust | `apt install reaver` |
| `bully` | bully | WPS PIN brute force (alternative) | `apt install bully` |
| `hcxdumptool` | hcxdumptool | PMKID capture | `apt install hcxdumptool` |
| `hcxpcapngtool` | hcxtools | PMKID extraction from captures | `apt install hcxtools` |
| `hashcat` | hashcat | GPU-accelerated cracking | `apt install hashcat` |

## System Tools (Usually Pre-installed)

| Tool | Package | Used For | Install Command |
|------|---------|----------|-----------------|
| `hostname` | hostname | System info API | `apt install hostname` |
| `lsusb` | usbutils | USB WiFi adapter detection | `apt install usbutils` |
| `lspci` | pciutils | PCI WiFi adapter detection | `apt install pciutils` |
| `kill` | procps | Stopping attack processes | `apt install procps` |
| `pkill` | procps | Stopping attack processes by name | `apt install procps` |
| `pgrep` | procps | Finding attack processes | `apt install procps` |

## Quick Install (Debian/Ubuntu/Kali)

```bash
# Core requirements
sudo apt update
sudo apt install -y iw wireless-tools iproute2
# NOTE: the Karma rogue-AP feature needs a PATCHED hostapd, not the distro one —
# see the "Karma rogue-AP" section below. Do not rely on `apt install hostapd`.

# Attack tools
sudo apt install -y aircrack-ng mdk4 reaver bully hcxdumptool hcxtools hashcat

# System tools (usually already installed)
sudo apt install -y hostname usbutils pciutils procps
```

## Karma rogue-AP: patched hostapd (separate project)

The Karma / evil-twin rogue-AP feature does **not** use stock `hostapd` or the
public `sensepost/hostapd-mana` build. It requires a **patched `hostapd`** with
custom directives (`karma`, `karma_loud`, `karma_loud_interval`,
`karma_ssid_list_file`, `karma_eap_cred_file`, `karma_wpaout`,
`karma_mac_acl_policy`, `karma_mac_file`) and custom control-socket commands
(`KARMA_STATUS`, `KARMA_RELOAD_SSIDS`) plus `KARMA-*` events.

That patched `hostapd` is maintained as its **own repository** and included in
this one as a **pinned git submodule** at `third_party/hostapd-karma`:

> **➡️ Rogue-AP / Karma hostapd fork: https://github.com/c3r34lk1ll3r/hostapd-karma**

Fetch and build it (needs a C toolchain + `libnl`, `openssl` dev headers):

```bash
git submodule update --init third_party/hostapd-karma
./scripts/build-hostapd.sh          # configures CONFIG_KARMA and runs make
sudo cp third_party/hostapd-karma/hostapd/hostapd /usr/local/bin/hostapd
```

The agent invokes it as plain `hostapd` on `PATH` (e.g. `/usr/local/bin/hostapd`).
When you start a rogue AP, the agent first probes `hostapd` for Karma support and
refuses with a clear message (pointing here) if the binary is missing or is a
stock build — so a wrong `hostapd` fails fast instead of crashing mid-launch.
Everything else in this repo works with the stock packages listed above; build
the patched `hostapd` only if you need the Karma rogue-AP capability.

## Feature Availability by Tools

| Feature | Required Tools | Fallback |
|---------|----------------|----------|
| Scanning | iw | - |
| Channel control | iw | - |
| System info | iw, iwconfig, lsusb, lspci | Partial without lsusb/lspci |
| Evil Twin AP | hostapd, ip | - |
| Deauth attack | mdk4 | - |
| Disassociation attack | mdk4 | - |
| Beacon flood | mdk4 | - |
| Auth flood | mdk4 | - |
| Channel jamming | mdk4 | - |
| Karma / MANA rogue AP | patched `hostapd` (separate repo — see above) | none (stock hostapd lacks the `karma_*` directives) |
| WPS brute force | reaver | bully |
| PMKID capture | hcxdumptool | - |
| PMKID extraction | hcxpcapngtool | - |
| Handshake cracking | hashcat | aircrack-ng (CPU only) |
| Rogue-AP NAT tunnel | iptables | - |
| Rogue-AP packet capture | tcpdump | - |

## Monitor Mode

Most attacks require a wireless interface in monitor mode. Enable with:

```bash
# Method 1: Using iw
sudo ip link set wlan0 down
sudo iw wlan0 set monitor none
sudo ip link set wlan0 up

# Method 2: Using airmon-ng (from aircrack-ng)
sudo airmon-ng start wlan0
```

## Recommended Hardware

For best compatibility, use WiFi adapters with chipsets known to support:
- Monitor mode
- Packet injection
- AP mode (for Evil Twin/MANA)

Recommended chipsets:
- Atheros AR9271 (e.g., Alfa AWUS036NHA)
- Ralink RT3070 (e.g., Alfa AWUS036NH)
- Realtek RTL8812AU (e.g., Alfa AWUS036ACH) - requires dkms driver
- MediaTek MT7612U (e.g., Alfa AWUS036ACM)
