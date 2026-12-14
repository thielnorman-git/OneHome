/**
 * Bosch names its virtual room climate device "-RoomClimateControl-". Such a technical placeholder says
 * nothing to a person; the room it controls does.
 */
export function readableDeviceName(name: string, room: string): string {
  return /^-\w+-$/.test(name.trim()) ? room : name;
}
