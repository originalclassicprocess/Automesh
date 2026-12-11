// Eight hybrid prekeys plus signed route/inbox grants can exceed legacy 12 KiB.
export const KEY_BUNDLE_JSON_BYTES = 64 * 1024;
export const KEY_BUNDLE_PACKET_BYTES = KEY_BUNDLE_JSON_BYTES + 128;
