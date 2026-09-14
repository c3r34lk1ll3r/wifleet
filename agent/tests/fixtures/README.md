# Real-capture pcap fixtures

Drop real `.pcap` captures here to have them replayed through the agent's full
ingest pipeline (`sniffer::ingest_packet`) by the test
`pcap_replay::replays_real_capture_fixtures_without_panicking`.

- **Link type must be IEEE 802.11 with radiotap (LINKTYPE 127)** — e.g. captures
  from `airodump-ng`, `hcxdumptool`, or `tcpdump -y IEEE802_11_RADIO`. The parser
  reads the radiotap header off the front of every packet.
- The test only asserts the capture parses **without panicking**. To assert on
  specific extracted values, add a dedicated test that looks up the expected
  BSSID/SSID in the store (see `replays_generated_pcap_and_recovers_every_ap`).

## Do not commit real captures

`*.pcap` is git-ignored repo-wide because captures may contain real traffic and
credentials. These fixtures stay on your machine; CI simply skips this test when
none are present. Keep it that way — never force-add a capture.

## Getting an independent reference (tshark)

To cross-check the parser against Wireshark's dissector on the same file:

```bash
tshark -r capture.pcap -Y 'wlan.fc.type_subtype==0x08' \
       -T fields -e wlan.bssid -e wlan_radio.channel -e wlan_radio.signal_dbm \
       -e wlan.ssid | sort -u
```

Compare that against the agent's `GET /api/ap` output (or the store contents in a
test) for the same capture.
