import type { DeviceCategory } from '../shared/types.js';

interface VendorEntry {
  vendor: string;
  category?: DeviceCategory;
}

// Common LAN / Smart Home / Homelab MAC OUI prefixes (XX:XX:XX uppercase)
const OUI_MAP: Record<string, VendorEntry> = {
  // Routers & Networking
  '00:04:0E': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '24:65:11': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '2C:3A:FD': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '34:31:C4': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '38:10:D5': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '44:4E:6D': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '7C:FF:4D': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  '9C:C7:A6': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  'B0:F2:08': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  'C8:0E:14': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  'DC:39:6F': { vendor: 'AVM (FRITZ!Box)', category: 'router' },
  'E0:28:6D': { vendor: 'AVM (FRITZ!Box)', category: 'router' },

  '04:18:D6': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '18:E8:29': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '24:5A:4C': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '44:D9:E7': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '68:D7:9A': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '74:83:C2': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '78:8A:20': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  '80:2A:A8': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  'B4:FB:E4': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  'D0:21:F9': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  'E0:63:DA': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  'F0:9F:C2': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },
  'FC:EC:DA': { vendor: 'Ubiquiti UniFi', category: 'switch_ap' },

  '50:C7:BF': { vendor: 'TP-Link', category: 'switch_ap' },
  '60:32:B1': { vendor: 'TP-Link', category: 'switch_ap' },
  '98:DA:C4': { vendor: 'TP-Link', category: 'smarthome' },
  'B0:BE:76': { vendor: 'TP-Link', category: 'switch_ap' },
  'C0:06:C3': { vendor: 'TP-Link', category: 'switch_ap' },
  'D8:07:B6': { vendor: 'TP-Link', category: 'smarthome' },

  '48:A9:8A': { vendor: 'MikroTik', category: 'switch_ap' },
  'B8:69:F4': { vendor: 'MikroTik', category: 'switch_ap' },
  'DC:2C:6E': { vendor: 'MikroTik', category: 'switch_ap' },

  // Smart Home / IoT / Microcontrollers
  '00:17:88': { vendor: 'Philips Hue (Signify)', category: 'smarthome' },
  'EC:B5:FA': { vendor: 'Philips Hue (Signify)', category: 'smarthome' },

  '3C:61:05': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '40:F5:20': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '48:3F:DA': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '7C:9E:BD': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '84:CC:A8': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '8C:AA:B5': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '98:CD:AC': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'A0:20:A6': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'A4:CF:12': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'B4:E6:2D': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'C4:4F:33': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'CC:50:E3': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'DC:4F:22': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'E8:DB:84': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  'EC:FA:BC': { vendor: 'Espressif (ESP/Shelly/Tasmota)', category: 'smarthome' },
  '34:94:54': { vendor: 'Shelly / Espressif', category: 'smarthome' },
  '08:3A:F2': { vendor: 'Shelly / Espressif', category: 'smarthome' },
  'C8:C9:A3': { vendor: 'Shelly / Espressif', category: 'smarthome' },

  '54:48:E6': { vendor: 'Tuya Smart', category: 'smarthome' },
  '7C:F6:66': { vendor: 'Tuya Smart', category: 'smarthome' },
  'D8:1F:12': { vendor: 'Tuya Smart', category: 'smarthome' },

  '00:1A:22': { vendor: 'eQ-3 / Homematic', category: 'smarthome' },
  '64:DA:A0': { vendor: 'Bosch Smart Home', category: 'smarthome' },
  '3C:83:75': { vendor: 'Bosch Smart Home', category: 'smarthome' },
  'B0:68:E6': { vendor: 'Bosch Smart Home', category: 'smarthome' },
  '04:CF:8C': { vendor: 'Xiaomi / Aqara', category: 'smarthome' },
  '50:EC:50': { vendor: 'Xiaomi / Roborock', category: 'smarthome' },
  '64:90:C1': { vendor: 'Xiaomi / Aqara', category: 'smarthome' },
  '78:11:DC': { vendor: 'Xiaomi / Aqara', category: 'smarthome' },

  // Homelab / NAS / SBC / Virtualization
  '00:11:32': { vendor: 'Synology NAS', category: 'server_nas' },
  '90:09:D0': { vendor: 'Synology NAS', category: 'server_nas' },
  '24:5E:BE': { vendor: 'QNAP NAS', category: 'server_nas' },
  'B8:27:EB': { vendor: 'Raspberry Pi', category: 'server_nas' },
  'DC:A6:32': { vendor: 'Raspberry Pi', category: 'server_nas' },
  'E4:5F:01': { vendor: 'Raspberry Pi', category: 'server_nas' },
  'D8:3A:DD': { vendor: 'Raspberry Pi', category: 'server_nas' },
  '2C:CF:67': { vendor: 'Raspberry Pi', category: 'server_nas' },
  '52:54:00': { vendor: 'QEMU / KVM / Proxmox VM', category: 'server_nas' },
  '00:0C:29': { vendor: 'VMware VM', category: 'server_nas' },
  '00:15:5D': { vendor: 'Microsoft Hyper-V', category: 'server_nas' },
  '02:42:AC': { vendor: 'Docker Container', category: 'server_nas' },

  // Media
  '00:0E:58': { vendor: 'Sonos', category: 'media' },
  '34:7E:5C': { vendor: 'Sonos', category: 'media' },
  '48:A6:B8': { vendor: 'Sonos', category: 'media' },
  '5C:AA:FD': { vendor: 'Sonos', category: 'media' },
  '78:28:CA': { vendor: 'Sonos', category: 'media' },
  '94:9F:3E': { vendor: 'Sonos', category: 'media' },
  'B8:E9:37': { vendor: 'Sonos', category: 'media' },
  '54:60:09': { vendor: 'Google Cast / Nest', category: 'media' },
  'F4:F5:D8': { vendor: 'Google Cast / Nest', category: 'media' },
  'D8:EB:46': { vendor: 'Google Nest', category: 'smarthome' },

  // Computers & Mobile
  '00:1B:63': { vendor: 'Apple', category: 'computer' },
  '3C:22:FB': { vendor: 'Apple', category: 'computer' },
  'A4:83:E7': { vendor: 'Apple', category: 'computer' },
  'F0:18:98': { vendor: 'Apple', category: 'computer' },
  '10:DD:B1': { vendor: 'Apple', category: 'computer' },
  '38:F9:D3': { vendor: 'Apple', category: 'computer' },
  'AC:DE:48': { vendor: 'Apple', category: 'computer' },
  '00:E0:4C': { vendor: 'Realtek', category: 'computer' },
  'D8:BB:C1': { vendor: 'Micro-Star / MSI', category: 'computer' },
  'B4:2E:99': { vendor: 'GIGABYTE', category: 'computer' },
  '04:D9:F5': { vendor: 'ASUSTeK', category: 'computer' },
  '18:C0:4D': { vendor: 'GIGABYTE', category: 'computer' },
  '70:85:C2': { vendor: 'ASRock', category: 'computer' },
  'F8:75:A4': { vendor: 'LCFC / Lenovo', category: 'computer' },
  'D4:5D:64': { vendor: 'ASUSTeK', category: 'computer' },
};

export function normalizeMac(mac?: string): string | undefined {
  if (!mac) return undefined;
  const cleaned = mac.trim().replaceAll('-', ':').toUpperCase();
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned)) return undefined;
  return cleaned;
}

export function lookupVendor(mac?: string): VendorEntry | undefined {
  const norm = normalizeMac(mac);
  if (!norm) return undefined;
  const prefix = norm.slice(0, 8);
  return OUI_MAP[prefix];
}
