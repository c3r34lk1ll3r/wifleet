#!/usr/bin/env bash
# iptables.sh
# Enables IP forwarding + NAT between an uplink (WAN) and the rogue-AP interface (LAN).
# Usage: sudo WAN=eth0 LAN=wlan0 ./iptables.sh [start|stop|status]

WAN="${WAN:-eth0}"
LAN="${LAN:-wlan0}"

enable_forwarding() {
    echo "[*] Enabling IP forwarding between $LAN (LAN) <-> $WAN (WAN)"

    # Enable kernel IP forwarding
    sysctl -w net.ipv4.ip_forward=1

    # Allow new connections from LAN -> WAN
    iptables -A FORWARD -i "$LAN" -o "$WAN" -j ACCEPT

    # Allow established/related connections returning from WAN -> LAN
    iptables -A FORWARD -i "$WAN" -o "$LAN" -m state --state ESTABLISHED,RELATED -j ACCEPT

    # NAT: masquerade outbound traffic going out through WAN
    iptables -t nat -A POSTROUTING -o "$WAN" -j MASQUERADE

    echo "[+] Forwarding enabled. $LAN -> $WAN (with NAT)"
}

disable_forwarding() {
    echo "[*] Disabling IP forwarding between $LAN (LAN) <-> $WAN (WAN)"

    iptables -D FORWARD -i "$LAN" -o "$WAN" -j ACCEPT 2>/dev/null
    iptables -D FORWARD -i "$WAN" -o "$LAN" -m state --state ESTABLISHED,RELATED -j ACCEPT 2>/dev/null
    iptables -t nat -D POSTROUTING -o "$WAN" -j MASQUERADE 2>/dev/null

    sysctl -w net.ipv4.ip_forward=0

    echo "[-] Forwarding disabled."
}

show_status() {
    echo "=== Kernel IP forwarding ==="
    sysctl net.ipv4.ip_forward

    echo ""
    echo "=== FORWARD chain ==="
    iptables -L FORWARD -n -v --line-numbers

    echo ""
    echo "=== NAT POSTROUTING ==="
    iptables -t nat -L POSTROUTING -n -v --line-numbers
}

case "${1:-start}" in
    start)   enable_forwarding ;;
    stop)    disable_forwarding ;;
    status)  show_status ;;
    *)
        echo "Usage: $0 [start|stop|status]"
        exit 1
        ;;
esac
