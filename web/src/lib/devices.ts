/**
 * How a device's platform reads on screen.
 *
 * The database stores the enum (MACOS, WINDOWS, LINUX); lower-casing it put
 * "macos" in front of people, which is nobody's name for it.
 */
const PLATFORM_NAMES: Record<string, string> = {
  MACOS: 'macOS',
  WINDOWS: 'Windows',
  LINUX: 'Linux'
}

export const platformName = (platform: string | null | undefined): string =>
  PLATFORM_NAMES[platform ?? ''] ?? 'Unknown platform'
