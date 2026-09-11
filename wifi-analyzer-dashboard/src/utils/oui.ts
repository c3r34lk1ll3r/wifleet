// Minimal OUI → vendor lookup for client-side vendor inference.
// Extend as needed. Keyed by uppercase 6-hex-digit prefix (no separators).

const OUI_MAP: Record<string, string> = {
  // Apple
  "002332": "Apple", "001451": "Apple", "0017F2": "Apple", "001B63": "Apple",
  "001C42": "Apple", "001CB3": "Apple", "001D4F": "Apple", "001E52": "Apple",
  "001EC2": "Apple", "001F5B": "Apple", "001FF3": "Apple", "00214F": "Apple",
  "002241": "Apple", "0023DF": "Apple", "002436": "Apple", "0024A9": "Apple",
  "002500": "Apple", "002608": "Apple", "002635": "Apple", "002641": "Apple",
  "0026B0": "Apple", "0026BB": "Apple", "003065": "Apple", "003EE1": "Apple",
  "040CCE": "Apple", "041552": "Apple", "041E64": "Apple", "04489A": "Apple",
  "0469F8": "Apple", "04DB56": "Apple", "04E536": "Apple", "04F13E": "Apple",
  "04F7E4": "Apple", "080007": "Apple", "080027": "Apple",
  "14BD61": "Apple", "18AF61": "Apple", "1C1B0D": "Apple", "1CABA7": "Apple",
  "24A074": "Apple", "28CFE9": "Apple", "30636B": "Apple", "34159E": "Apple",
  "3C0754": "Apple", "40331A": "Apple", "48437C": "Apple", "4C3275": "Apple",
  "503237": "Apple", "5855CA": "Apple", "5C969D": "Apple", "60C547": "Apple",
  "683E34": "Apple", "6C4008": "Apple", "6C709F": "Apple", "701124": "Apple",
  "70480F": "Apple", "70CD60": "Apple", "78A3E4": "Apple", "84788B": "Apple",
  "8863DF": "Apple", "8866A5": "Apple", "8C2937": "Apple", "90B931": "Apple",
  "9801A7": "Apple", "9C4FDA": "Apple", "9C8BA0": "Apple", "A45E60": "Apple",
  "A4B197": "Apple", "A886DD": "Apple", "AC3C0B": "Apple", "B065BD": "Apple",
  "B418D1": "Apple", "BC52B7": "Apple", "C0B658": "Apple", "CC2DB7": "Apple",
  "D02598": "Apple", "D49A20": "Apple", "D89E3F": "Apple", "DC2B2A": "Apple",
  "E0ACCB": "Apple", "E48B7F": "Apple", "E80688": "Apple", "EC3586": "Apple",
  "F0CBA1": "Apple", "F0DBF8": "Apple", "F4F15A": "Apple", "F8E94E": "Apple",
  // Samsung
  "00166B": "Samsung", "0023D7": "Samsung", "0024E9": "Samsung", "002566": "Samsung",
  "0026E2": "Samsung", "047598": "Samsung", "0808C2": "Samsung", "08FC88": "Samsung",
  "1CAF05": "Samsung", "2489E5": "Samsung", "28987B": "Samsung", "34AA8B": "Samsung",
  "381DD9": "Samsung", "38AA3C": "Samsung", "40B837": "Samsung", "5492BE": "Samsung",
  "583F54": "Samsung", "5C0A5B": "Samsung", "60A10A": "Samsung", "64B853": "Samsung",
  "80656D": "Samsung", "889F6F": "Samsung", "8CC8CD": "Samsung", "902155": "Samsung",
  "9440A2": "Samsung", "A02195": "Samsung", "A8F274": "Samsung", "BC79AD": "Samsung",
  "BCE63F": "Samsung", "C4576E": "Samsung", "C81479": "Samsung", "CC07AB": "Samsung",
  "D022BE": "Samsung", "D487D8": "Samsung", "E8039A": "Samsung", "F0728C": "Samsung",
  // Intel
  "001111": "Intel", "001302": "Intel", "00155D": "Intel", "0016D3": "Intel",
  "001A4B": "Intel", "001B21": "Intel", "001DE0": "Intel", "001E64": "Intel",
  "001E67": "Intel", "001F3B": "Intel", "0021CC": "Intel", "0022FA": "Intel",
  "0024D7": "Intel", "002722": "Intel", "006057": "Intel", "0AE420": "Intel",
  "1C1B68": "Intel", "1C4D70": "Intel", "2477B6": "Intel", "28D244": "Intel",
  "347DF6": "Intel", "3C970E": "Intel", "3CA9F4": "Intel", "448500": "Intel",
  "44E517": "Intel", "4C347E": "Intel", "5C514F": "Intel", "60F677": "Intel",
  "6809B0": "Intel", "680A0A": "Intel", "6C29DA": "Intel",
  "7446A0": "Intel", "7469A2": "Intel", "8086F2": "Intel", "809B20": "Intel",
  "8C98A4": "Intel", "947CD2": "Intel", "9C4E36": "Intel", "9CB6D0": "Intel",
  "A0A8CD": "Intel", "A4B1E9": "Intel", "AC7BA1": "Intel", "B08809": "Intel",
  "B4B676": "Intel", "B8C758": "Intel", "C08454": "Intel", "C48E8F": "Intel",
  "CC2F71": "Intel", "D0577B": "Intel", "E09467": "Intel", "E89327": "Intel",
  "ECDFBB": "Intel", "F8631F": "Intel",
  // TP-Link
  "001D0F": "TP-Link", "14CC20": "TP-Link", "1C61B4": "TP-Link", "3480B3": "TP-Link",
  "3C46D8": "TP-Link", "50C7BF": "TP-Link", "5091E3": "TP-Link", "60E327": "TP-Link",
  "A842A1": "TP-Link", "B0487A": "TP-Link", "C46E1F": "TP-Link", "CC32E5": "TP-Link",
  "E894F6": "TP-Link", "EC086B": "TP-Link", "F0F249": "TP-Link",
  // Cisco
  "001007": "Cisco", "00142A": "Cisco", "001818": "Cisco", "001A2F": "Cisco",
  "001B54": "Cisco", "001D45": "Cisco", "001E14": "Cisco", "001F9E": "Cisco",
  "002155": "Cisco", "0024F7": "Cisco", "0026CB": "Cisco", "0062EC": "Cisco",
  "1852F9": "Cisco", "2C3124": "Cisco", "30E4DB": "Cisco", "3CCE73": "Cisco",
  "40F4EC": "Cisco", "507B9D": "Cisco", "50F722": "Cisco", "649EF3": "Cisco",
  "68BC0C": "Cisco", "7C69F6": "Cisco", "885A92": "Cisco", "A0F8CB": "Cisco",
  "CC5A53": "Cisco", "F0B2E5": "Cisco",
  // Google
  "001A11": "Google", "180373": "Google", "3C5A37": "Google", "44070B": "Google",
  "4820B8": "Google", "54605F": "Google", "6466B3": "Google", "748BEF": "Google",
  "94EB2C": "Google", "A4DA22": "Google", "B077AC": "Google", "F4F5D8": "Google",
  "F4F5E8": "Google",
  // Raspberry Pi Foundation
  "B827EB": "Raspberry Pi", "DCA632": "Raspberry Pi", "E45F01": "Raspberry Pi",
  "D83ADD": "Raspberry Pi", "2CCF67": "Raspberry Pi",
  // Amazon
  "00BB3A": "Amazon", "0C47C9": "Amazon", "1875B2": "Amazon", "34D270": "Amazon",
  "38F73D": "Amazon", "44650D": "Amazon", "50DC40": "Amazon", "68374B": "Amazon",
  "6854FD": "Amazon", "747548": "Amazon", "7C61AE": "Amazon", "84D6D0": "Amazon",
  "A002DC": "Amazon", "A4083E": "Amazon", "AC63BE": "Amazon", "B047BF": "Amazon",
  "B885DF": "Amazon", "C4F081": "Amazon", "CC9EA2": "Amazon", "D0DB32": "Amazon",
  "D87C7C": "Amazon", "E04F43": "Amazon", "F03F4B": "Amazon", "F0D2F1": "Amazon",
  "F8F005": "Amazon", "FCA183": "Amazon",
  // Microsoft
  "000D3A": "Microsoft", "001DD8": "Microsoft", "0017FA": "Microsoft", "0050F2": "Microsoft",
  "28183E": "Microsoft", "2816A8": "Microsoft", "30595B": "Microsoft", "48D6D5": "Microsoft",
  "7C1E52": "Microsoft", "7CED8D": "Microsoft", "9003B7": "Microsoft", "C83F26": "Microsoft",
  "D850E6": "Microsoft", "DC41A9": "Microsoft", "F01DBC": "Microsoft", "F40E22": "Microsoft",
  // Huawei
  "001E10": "Huawei", "00259E": "Huawei", "044F4C": "Huawei", "086619": "Huawei",
  "0CD6BD": "Huawei", "28A6DB": "Huawei", "388345": "Huawei", "3C4CBE": "Huawei",
  "404E36": "Huawei", "4C8BEF": "Huawei", "5CA39D": "Huawei", "7C7D3D": "Huawei",
  "80FB06": "Huawei", "8CEA48": "Huawei", "9CE374": "Huawei", "A47174": "Huawei",
  "B4CD27": "Huawei", "C46AB7": "Huawei", "D4A148": "Huawei", "F4559C": "Huawei",
  "F898B9": "Huawei",
  // Xiaomi
  "0C1DAF": "Xiaomi", "102AB3": "Xiaomi", "2082C0": "Xiaomi", "286C07": "Xiaomi",
  "34CE00": "Xiaomi", "3C1E04": "Xiaomi", "5C03A1": "Xiaomi", "640980": "Xiaomi",
  "742344": "Xiaomi", "8CBEBE": "Xiaomi", "9C99A0": "Xiaomi", "A086C6": "Xiaomi",
  "B0E235": "Xiaomi", "C85A9F": "Xiaomi", "F0B429": "Xiaomi",
  "F48B32": "Xiaomi",
  // Ubiquiti
  "0418D6": "Ubiquiti", "246C5F": "Ubiquiti", "24A43C": "Ubiquiti", "44D9E7": "Ubiquiti",
  "68D79A": "Ubiquiti", "74ACB9": "Ubiquiti", "7483C2": "Ubiquiti", "788A20": "Ubiquiti",
  "80235D": "Ubiquiti", "802AA8": "Ubiquiti", "B4FBE4": "Ubiquiti", "DC9FDB": "Ubiquiti",
  "E063DA": "Ubiquiti", "F09FC2": "Ubiquiti", "FCECDA": "Ubiquiti",
  // Netgear
  "0084ED": "Netgear", "008EF2": "Netgear", "08028E": "Netgear", "08BD43": "Netgear",
  "100C6B": "Netgear", "10DA43": "Netgear", "204E7F": "Netgear", "28C68E": "Netgear",
  "289401": "Netgear", "2C3033": "Netgear", "2CB05D": "Netgear", "3498B5": "Netgear",
  "4C60DE": "Netgear", "6CB0CE": "Netgear", "841B5E": "Netgear", "9C3DCF": "Netgear",
  "A040A0": "Netgear", "A00460": "Netgear", "B0B98A": "Netgear", "B07FB9": "Netgear",
  "C03F0E": "Netgear", "C40415": "Netgear", "C43DC7": "Netgear", "CC40D0": "Netgear",
  "DCEF09": "Netgear", "E0469A": "Netgear", "E091F5": "Netgear", "E4F4C6": "Netgear",
  // ASUS
  "00088A": "ASUS", "000C6E": "ASUS", "00112F": "ASUS", "0015F2": "ASUS",
  "001731": "ASUS", "001BFC": "ASUS", "001D60": "ASUS", "0022B0": "ASUS",
  "00249B": "ASUS", "002618": "ASUS", "049226": "ASUS", "0C9D92": "ASUS",
  "107B44": "ASUS", "1C872C": "ASUS", "1CB72C": "ASUS", "2C4D54": "ASUS",
  "305A3A": "ASUS", "3085A9": "ASUS", "38D547": "ASUS", "408D5C": "ASUS",
  "50465D": "ASUS", "54A050": "ASUS", "60A44C": "ASUS", "704D7B": "ASUS",
  "74D02B": "ASUS", "7824AF": "ASUS", "88D7F6": "ASUS", "9C5C8E": "ASUS",
  "AC9E17": "ASUS", "B06EBF": "ASUS", "BCAEC5": "ASUS",
  "D017C2": "ASUS", "D45D64": "ASUS", "E03F49": "ASUS",
  "F46D04": "ASUS", "F832E4": "ASUS",
  // D-Link
  "000F3D": "D-Link", "001346": "D-Link", "001E58": "D-Link", "002191": "D-Link",
  "14D64D": "D-Link", "1CAFF7": "D-Link", "1CBDB9": "D-Link",
  "28107B": "D-Link", "340804": "D-Link", "5CD998": "D-Link",
  "84C9B2": "D-Link", "9094E4": "D-Link", "C8BE19": "D-Link", "CC5D4E": "D-Link",
  "F0B4D2": "D-Link",
  // MediaTek / Ralink
  "001501": "MediaTek", "001555": "MediaTek", "00186E": "MediaTek", "001F1F": "MediaTek",
  "0C0414": "MediaTek", "10FEED": "MediaTek", "1837D1": "MediaTek", "700894": "MediaTek",
  // Espressif (ESP32/ESP8266 IoT)
  "240AC4": "Espressif", "2462AB": "Espressif", "3C71BF": "Espressif", "4C11AE": "Espressif",
  "500291": "Espressif", "5CCF7F": "Espressif", "7CDFA1": "Espressif", "840D8E": "Espressif",
  "8CAAB5": "Espressif", "A020A6": "Espressif", "AC0BFB": "Espressif", "BCDDC2": "Espressif",
  "C4DD57": "Espressif", "CC50E3": "Espressif", "D8BFC0": "Espressif", "DC4F22": "Espressif",
  "E09806": "Espressif", "E8DB84": "Espressif", "EC64C9": "Espressif", "EC94CB": "Espressif",
  "F008D1": "Espressif", "FCF5C4": "Espressif",
  // Sonos, Roku, Nest
  "000E58": "Sonos", "78286F": "Sonos", "B8E937": "Sonos",
  "B0A737": "Roku", "CC6DA0": "Roku", "D8311C": "Roku", "DC3A5E": "Roku",
  "188B45": "Nest", "641666": "Nest",
};

export const lookupVendor = (mac: string | undefined | null): string | null => {
  if (!mac) return null;
  const prefix = mac.replace(/[^0-9A-Fa-f]/g, "").toUpperCase().slice(0, 6);
  if (prefix.length !== 6) return null;
  return OUI_MAP[prefix] ?? null;
};
