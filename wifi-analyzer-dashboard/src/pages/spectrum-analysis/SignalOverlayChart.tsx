// [D29] 2.4 GHz channel-overlap visualization.
// For each channel that has any AP, draws a bell-shaped curve centred on the
// channel, width equal to the 22 MHz mask (±2 channels), height proportional
// to the strongest signal seen on that channel. Curves are overlayed so
// adjacent-channel overlap is visible at a glance — this is the classic
// "WiFi Analyzer" graph people expect.
//
// Pure SVG so we don't drag in another chart library. Takes only 2.4GHz
// channels as input; parent gates on band === '2.4GHz'.
import React, { useMemo } from "react";
import { Typography, Empty } from "antd";
import type { ChannelStats } from "../../types/spectrum";
import { congestionTone } from "./constants";
import { useSemanticColors } from "../../theme/semantic";

const { Text } = Typography;

interface Props {
  channels: ChannelStats[];
}

// SVG viewport — channels 1-14 plus padding for labels.
const WIDTH = 820;
const HEIGHT = 260;
const PADDING_LEFT = 40;
const PADDING_RIGHT = 20;
const PADDING_TOP = 20;
const PADDING_BOTTOM = 30;
const CHART_W = WIDTH - PADDING_LEFT - PADDING_RIGHT;
const CHART_H = HEIGHT - PADDING_TOP - PADDING_BOTTOM;

// Signal range — -100 dBm (floor) to -20 dBm (ceiling). This matches the
// typical range for client-visible beacons.
const MIN_DBM = -100;
const MAX_DBM = -20;

// 2.4GHz channels go 1-14. We always render 1-13 (skip 14 for NA default).
const MIN_CH = 1;
const MAX_CH = 13;

function channelToX(channel: number): number {
  return PADDING_LEFT + ((channel - MIN_CH) / (MAX_CH - MIN_CH)) * CHART_W;
}

function dbmToY(dbm: number): number {
  const clamped = Math.min(MAX_DBM, Math.max(MIN_DBM, dbm));
  return PADDING_TOP + (1 - (clamped - MIN_DBM) / (MAX_DBM - MIN_DBM)) * CHART_H;
}

// Build an SVG path for an AP's 22 MHz mask: parabola centred on `channel`,
// half-width 2 channels, peak at `maxSignal` dBm, tapering to floor at ±2.
function buildCurvePath(channel: number, peakDbm: number): string {
  const steps = 40;
  const halfWidth = 2;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ch = channel - halfWidth + t * halfWidth * 2;
    // Bell shape: y = peak * (1 - (dx/halfWidth)^2) clamped to floor
    const dx = (ch - channel) / halfWidth;
    const bellFactor = Math.max(0, 1 - dx * dx);
    const dbm = MIN_DBM + (peakDbm - MIN_DBM) * bellFactor;
    pts.push(`${channelToX(ch).toFixed(1)},${dbmToY(dbm).toFixed(1)}`);
  }
  // Close back to baseline at start
  const startX = channelToX(channel - halfWidth).toFixed(1);
  const baselineY = dbmToY(MIN_DBM).toFixed(1);
  return `M ${startX},${baselineY} L ${pts.join(' L ')} L ${channelToX(channel + halfWidth).toFixed(1)},${baselineY} Z`;
}

export const SignalOverlayChart: React.FC<Props> = ({ channels }) => {
  const sc = useSemanticColors();
  const curves = useMemo(() => {
    return channels
      .filter(c => c.band === '2.4GHz' && c.channel >= MIN_CH && c.channel <= MAX_CH && c.ap_count > 0)
      .map(c => ({
        channel: c.channel,
        peak: c.max_signal,
        colour: sc.tone(congestionTone(c.congestion_score)),
        apCount: c.ap_count,
        ssids: c.ssids,
      }));
  }, [channels, sc]);

  if (curves.length === 0) {
    return <Empty description="No 2.4 GHz APs detected" />;
  }

  // Y-axis gridlines every 20 dBm.
  const yTicks = [-20, -40, -60, -80, -100];

  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width={WIDTH} height={HEIGHT} role="img" aria-label="2.4 GHz channel overlap chart">
        {/* Grid */}
        {yTicks.map(dbm => (
          <g key={dbm}>
            <line
              x1={PADDING_LEFT}
              x2={WIDTH - PADDING_RIGHT}
              y1={dbmToY(dbm)}
              y2={dbmToY(dbm)}
              stroke={sc.token.colorBorderSecondary}
              strokeWidth={1}
            />
            <text
              x={PADDING_LEFT - 6}
              y={dbmToY(dbm) + 4}
              fontSize={10}
              fill={sc.token.colorTextTertiary}
              textAnchor="end"
            >
              {dbm}
            </text>
          </g>
        ))}

        {/* X-axis: channels 1-13 */}
        {Array.from({ length: MAX_CH - MIN_CH + 1 }, (_, i) => MIN_CH + i).map(ch => (
          <g key={ch}>
            <line
              x1={channelToX(ch)}
              x2={channelToX(ch)}
              y1={PADDING_TOP}
              y2={HEIGHT - PADDING_BOTTOM}
              stroke={sc.token.colorFillQuaternary}
              strokeWidth={1}
            />
            <text
              x={channelToX(ch)}
              y={HEIGHT - PADDING_BOTTOM + 14}
              fontSize={11}
              fill={sc.token.colorTextSecondary}
              textAnchor="middle"
            >
              {ch}
            </text>
          </g>
        ))}

        {/* Axis labels */}
        <text
          x={PADDING_LEFT - 30}
          y={PADDING_TOP + CHART_H / 2}
          fontSize={10}
          fill={sc.token.colorTextTertiary}
          textAnchor="middle"
          transform={`rotate(-90 ${PADDING_LEFT - 30} ${PADDING_TOP + CHART_H / 2})`}
        >
          dBm
        </text>
        <text
          x={PADDING_LEFT + CHART_W / 2}
          y={HEIGHT - 4}
          fontSize={10}
          fill={sc.token.colorTextTertiary}
          textAnchor="middle"
        >
          2.4 GHz channel
        </text>

        {/* Overlapping curves — one per channel, coloured by congestion */}
        {curves.map(({ channel, peak, colour, apCount, ssids }) => (
          <g key={channel}>
            <title>{`Channel ${channel} — ${apCount} APs, peak ${peak} dBm${ssids.length > 0 ? `\n${ssids.slice(0, 4).join(', ')}` : ''}`}</title>
            <path
              d={buildCurvePath(channel, peak)}
              fill={colour}
              fillOpacity={0.25}
              stroke={colour}
              strokeWidth={1.5}
            />
            <text
              x={channelToX(channel)}
              y={dbmToY(peak) - 4}
              fontSize={10}
              fill={colour}
              textAnchor="middle"
              fontWeight={600}
            >
              {apCount}
            </text>
          </g>
        ))}
      </svg>
      <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
        Each curve is one channel's 22 MHz mask centred on its channel number.
        Overlapping curves share spectrum with each other. Peak height = strongest signal seen.
      </Text>
    </div>
  );
};
