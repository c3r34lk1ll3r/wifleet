export const getSignalColor = (signal: number): string => {
  if (signal >= -60) return "green";
  if (signal >= -70) return "lime";
  if (signal >= -80) return "gold";
  if (signal >= -90) return "orange";
  return "red";
};

// Colour (not preset name) for a signal value: theme/semantic.ts#signalColor
// via useSemanticColors().signal — keep its buckets in sync with getSignalColor.

export const formatBytes = (bytes: number): string => {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
};

export const formatDuration = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return `${hours}h ${minutes}m ${secs}s`;
};

/** [T1] Wi-Fi band from a centre frequency in MHz. */
export type Band = "2.4" | "5" | "6";
export const bandOf = (mhz: number | undefined | null): Band | undefined =>
  !mhz ? undefined : mhz < 3000 ? "2.4" : mhz < 5925 ? "5" : "6";
export const BAND_LABEL: Record<Band, string> = { "2.4": "2.4 GHz", "5": "5 GHz", "6": "6 GHz" };
