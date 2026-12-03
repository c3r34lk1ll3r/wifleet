import React, { useState, useEffect } from "react";
import {
  Card,
  Typography,
  Space,
  Tag,
  Divider,
  Radio,
  Alert,
} from "antd";
import {
  EnvironmentOutlined,
} from "@ant-design/icons";
import {
  LineChart,
  Line,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ZAxis,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "../../utils/leaflet";
import dayjs from "dayjs";
import { AccessPointDetail } from "../../types/accessPoint";
import { getSignalColor } from "../../utils/formatters";
import { SIGNAL_THRESHOLDS, useSemanticColors } from "../../theme/semantic";


// [M1] AP detail → Signal Analysis tab (split out of detail.tsx): RSSI over
// time per device, and the measurements on a map or scatter plot.

const { Text } = Typography;

// Component to handle map center changes
const MapCenterControl: React.FC<{ center: [number, number] }> = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
};

export const ApSignalTab: React.FC<{
  apDetail: AccessPointDetail;
  /** Name of a capture device, "Device #n" when unknown. */
  deviceName: (id: number) => string;
}> = ({ apDetail, deviceName: getDeviceName }) => {
  const sc = useSemanticColors();
  const [mapViewMode, setMapViewMode] = useState<"scatter" | "geo">("geo");
  const getCircleRadius = (signal: number): number => {
    const normalized = Math.max(0, Math.min(100, signal + 100));
    return 10 + (normalized / 100) * 40;
  };

  // Group signal history by device
  const signalByDevice = new Map<number, typeof apDetail.signal_history>();
  for (const m of apDetail.signal_history) {
    const id = m._device_id ?? 0;
    if (!signalByDevice.has(id)) signalByDevice.set(id, []);
    signalByDevice.get(id)!.push(m);
  }
  const signalDeviceIds = [...signalByDevice.keys()];

  // Build unified time series keyed by timestamp so the X-axis shows real time.
  // connectNulls on each Line bridges gaps where a device has no reading at a given moment.
  const chartDataMap = new Map<string, Record<string, any>>();
  for (const [deviceId, measurements] of signalByDevice) {
    for (const m of measurements) {
      const time = dayjs(m.timestamp).format("HH:mm:ss");
      if (!chartDataMap.has(time)) chartDataMap.set(time, { time });
      chartDataMap.get(time)![`signal_${deviceId}`] = m.signal_strength;
    }
  }
  const signalChartData = [...chartDataMap.values()].sort((a, b) => a.time.localeCompare(b.time));

  const heatmapData = apDetail.signal_history
    .filter(m => m.latitude && m.longitude)
    .map(m => ({
      lat: m.latitude!,
      lng: m.longitude!,
      signal: m.signal_strength,
      size: Math.max(0, m.signal_strength + 100),
      deviceId: m._device_id ?? 0,
    }));

  return (<>
    <Card title="Signal Strength Over Time">
      <ResponsiveContainer width="100%" height={300}>
        {/* Right margin leaves room for the threshold labels, which are
            the only carrier of the quality bands' meaning. */}
        <LineChart data={signalChartData} margin={{ top: 8, right: 72, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" />
          {/* [F2] Quality bands in neutral ink — the lines below are
              coloured per device, so status hues here would collide.
              The text labels carry the meaning. */}
          <ReferenceArea y1={-80} y2={-100} fill={sc.token.colorFillSecondary} fillOpacity={1} />
          {SIGNAL_THRESHOLDS.map(th => (
            <ReferenceLine
              key={th.dbm}
              y={th.dbm}
              stroke={sc.token.colorTextQuaternary}
              strokeDasharray="4 4"
              label={{ value: th.label, position: "right", fill: sc.token.colorTextSecondary, fontSize: 11 }}
            />
          ))}
          <XAxis dataKey="time" />
          <YAxis domain={[-100, -30]} unit=" dBm" width={72} />
          <Tooltip formatter={(value: any, name: string | undefined) => [`${value} dBm`, name ?? ""]} />
          <Legend />
          {signalDeviceIds.map((deviceId, i) => (
            <Line
              key={deviceId}
              type="monotone"
              dataKey={`signal_${deviceId}`}
              stroke={sc.series(i)}
              name={getDeviceName(deviceId)}
              strokeWidth={2}
              dot={{ r: 3 }}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </Card>

    <Card
      title={
        <Space style={{ width: "100%", justifyContent: "space-between" }}>
          <span>
            <EnvironmentOutlined /> Signal Strength Heatmap
          </span>
          {heatmapData.length > 0 && (
            <Radio.Group
              value={mapViewMode}
              onChange={(e) => setMapViewMode(e.target.value)}
              size="small"
            >
              <Radio.Button value="geo">Geographic Map</Radio.Button>
              <Radio.Button value="scatter">Scatter Plot</Radio.Button>
            </Radio.Group>
          )}
        </Space>
      }
      style={{ marginTop: 16 }}
    >
      {heatmapData.length > 0 ? (
        <>
          <Alert
            title={mapViewMode === "geo" ? "Geographic Signal Map" : "Signal Scatter Plot"}
            description={
              mapViewMode === "geo"
                ? "Interactive map showing signal measurements at GPS coordinates. Circles are colored by capture device. Click markers for details."
                : "Each point represents a signal measurement at a specific location. Points are colored by capture device."
            }
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
          />

          {mapViewMode === "geo" ? (
            <div style={{ height: 500, width: "100%", position: "relative", zIndex: 1 }}>
              <MapContainer
                center={[heatmapData[0].lat, heatmapData[0].lng]}
                zoom={16}
                style={{ height: "100%", width: "100%", borderRadius: "8px" }}
                scrollWheelZoom={true}
              >
                <MapCenterControl center={[heatmapData[0].lat, heatmapData[0].lng]} />
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />

                {heatmapData.map((point, index) => {
                  const colorIndex = signalDeviceIds.indexOf(point.deviceId);
                  const color = sc.series(colorIndex >= 0 ? colorIndex : 0);
                  return (
                    <Circle
                      key={`circle-${index}`}
                      center={[point.lat, point.lng]}
                      radius={getCircleRadius(point.signal)}
                      pathOptions={{
                        color,
                        fillColor: color,
                        fillOpacity: 0.3,
                        weight: 2,
                      }}
                    />
                  );
                })}

                {heatmapData.map((point, index) => (
                  <Marker
                    key={`marker-${index}`}
                    position={[point.lat, point.lng]}
                  >
                    <Popup>
                      <div style={{ minWidth: 200 }}>
                        <strong style={{ fontSize: 16 }}>{apDetail.ssid || "Hidden Network"}</strong>
                        <Divider style={{ margin: "8px 0" }} />
                        <p style={{ margin: "4px 0" }}>
                          <strong>Signal:</strong>{" "}
                          <Tag color={getSignalColor(point.signal)}>
                            {point.signal} dBm
                          </Tag>
                        </p>
                        <p style={{ margin: "4px 0" }}>
                          <strong>Device:</strong> {getDeviceName(point.deviceId)}
                        </p>
                        <p style={{ margin: "4px 0" }}>
                          <strong>Latitude:</strong> {point.lat.toFixed(6)}
                        </p>
                        <p style={{ margin: "4px 0" }}>
                          <strong>Longitude:</strong> {point.lng.toFixed(6)}
                        </p>
                        <p style={{ margin: "4px 0", fontSize: 11, opacity: 0.65 }}>
                          Measurement {index + 1} of {heatmapData.length}
                        </p>
                      </div>
                    </Popup>
                  </Marker>
                ))}
              </MapContainer>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={400}>
              <ScatterChart>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" dataKey="lng" name="Longitude" />
                <YAxis type="number" dataKey="lat" name="Latitude" />
                <ZAxis type="number" dataKey="size" range={[50, 400]} name="Signal" />
                <Tooltip
                  cursor={{ strokeDasharray: "3 3" }}
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div style={{ backgroundColor: sc.token.colorBgElevated, color: sc.token.colorText, padding: 10, border: `1px solid ${sc.token.colorBorder}`, borderRadius: sc.token.borderRadiusSM }}>
                          <p><strong>Signal:</strong> {data.signal} dBm</p>
                          <p><strong>Device:</strong> {getDeviceName(data.deviceId)}</p>
                          <p><strong>Lat:</strong> {data.lat}</p>
                          <p><strong>Lng:</strong> {data.lng}</p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend />
                {signalDeviceIds.map((deviceId, i) => {
                  const deviceData = heatmapData.filter(p => p.deviceId === deviceId);
                  if (deviceData.length === 0) return null;
                  return (
                    <Scatter
                      key={deviceId}
                      name={getDeviceName(deviceId)}
                      data={deviceData}
                      fill={sc.series(i)}
                      fillOpacity={0.6}
                    />
                  );
                })}
              </ScatterChart>
            </ResponsiveContainer>
          )}
        </>
      ) : (
        <div style={{ height: 300, width: "100%", position: "relative", zIndex: 1 }}>
          <MapContainer
            center={[45.4642, 9.1900]}
            zoom={3}
            style={{ height: "100%", width: "100%", borderRadius: "8px" }}
            scrollWheelZoom={false}
            dragging={false}
            zoomControl={false}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
          </MapContainer>
          <div style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            pointerEvents: "none",
          }}>
            <div style={{
              background: sc.token.colorBgElevated,
              borderRadius: 8,
              padding: "16px 32px",
              textAlign: "center",
              boxShadow: sc.token.boxShadowSecondary,
            }}>
              <EnvironmentOutlined style={{ fontSize: 32, color: sc.token.colorTextQuaternary, display: "block", marginBottom: 8 }} />
              <Text type="secondary" style={{ fontSize: 14 }}>
                No GPS data available for this access point.
              </Text>
              <br />
              <Text type="secondary" style={{ fontSize: 12 }}>
                GPS coordinates are recorded when a capture device with location services is used.
              </Text>
            </div>
          </div>
        </div>
      )}
    </Card>
  </>);
};
