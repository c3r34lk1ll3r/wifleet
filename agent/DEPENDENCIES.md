# External Dependencies

This tool requires the following external command-line tools to be installed on the system.

## Required Tools

| Tool | Package | Used For | Install Command |
|------|---------|----------|-----------------|
| `iw` | iw | Channel control, interface info, station dump | `apt install iw` |
| `iwconfig` | wireless-tools | Interface mode detection, TX power | `apt install wireless-tools` |
| `ip` | iproute2 | Interface up/down, MAC address setting | `apt install iproute2` |
| `hostapd` | hostapd | Creating fake access points (Evil Twin) | `apt install hostapd` |
| `mdk4` | mdk4 | Deauth, disassoc, beacon flood, auth flood, channel jamming | `apt install mdk4` |
| `iptables` | iptables | Rogue-AP NAT tunnel (MASQUERADE + FORWARD rules) | `apt install iptables` |
| `tcpdump` | tcpdump | Rogue-AP live packet capture (pcap) | `apt install tcpdump` |

## Attack Tools (Optional but Recommended)

| Tool | Package | Used For | Install Command |
|------|---------|----------|-----------------|
| `aircrack-ng` | aircrack-ng | Handshake cracking (CPU) | `apt install aircrack-ng` |
| `hostapd-mana` | hostapd-mana | MANA/Karma attacks | See build instructions below |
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
sudo apt install -y iw wireless-tools iproute2 hostapd

# Attack tools
sudo apt install -y aircrack-ng mdk4 reaver bully hcxdumptool hcxtools hashcat

# System tools (usually already installed)
sudo apt install -y hostname usbutils pciutils procps
```

## Building hostapd-mana

hostapd-mana is not available in standard repositories. Install from source:

```bash
# Install dependencies
sudo apt install -y build-essential libssl-dev libnl-3-dev libnl-genl-3-dev

# Clone and build
git clone https://github.com/sensepost/hostapd-mana.git
cd hostapd-mana/hostapd
make -j$(nproc)

# Install
sudo cp hostapd /usr/local/bin/hostapd-mana
sudo cp hostapd_cli /usr/local/bin/hostapd-mana_cli
```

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
| MANA attack | hostapd-mana | hostapd (limited), mdk4 (limited) |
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
