// [D29] Shared constants for the spectrum analysis page.

// Poll interval matches other live pages (access-points, rogue-ap status).
export const SPECTRUM_POLL_INTERVAL_MS = 5000;

// Congestion score thresholds for colour coding. Scores come from the agent
// already clamped to [0, 100], so these are absolute bands.
export const CONGESTION_LOW = 25;
export const CONGESTION_MEDIUM = 50;
export const CONGESTION_HIGH = 75;

// Channel lists used by the band filter when the agent hasn't reported data
// for a channel yet — lets us render empty bars rather than skipping channels.
export const CHANNELS_2_4GHZ: number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const CHANNELS_5GHZ: number[] = [
  36, 40, 44, 48,
  52, 56, 60, 64,
  100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144,
  149, 153, 157, 161, 165,
];

// Colour ramp — green → yellow → orange → red, matches Ant Design semantic palette.
export const CONGESTION_COLORS = {
  low: '#52c41a',
  medium: '#faad14',
  high: '#fa8c16',
  critical: '#f5222d',
} as const;

export function congestionColor(score: number): string {
  if (score < CONGESTION_LOW) return CONGESTION_COLORS.low;
  if (score < CONGESTION_MEDIUM) return CONGESTION_COLORS.medium;
  if (score < CONGESTION_HIGH) return CONGESTION_COLORS.high;
  return CONGESTION_COLORS.critical;
}

export function congestionLabel(score: number): string {
  if (score < CONGESTION_LOW) return 'Low';
  if (score < CONGESTION_MEDIUM) return 'Moderate';
  if (score < CONGESTION_HIGH) return 'High';
  return 'Critical';
}
