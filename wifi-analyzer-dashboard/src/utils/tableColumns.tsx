// [P4.2] Shared Ant Design table-column templates.
//
// Columns that are byte-for-byte identical across multiple list pages live here
// so the render/sorter logic stays in one place. Page-specific columns continue
// to be defined inline on each page.
import type { ColumnType } from "antd/es/table";
import { SignalCell } from "../components/cells";

// Signal-strength column shared by the access-points and clients tables.
// [T3] Renders signal bars + dBm (SignalCell) and sorts strongest-first. `title` differs per
// page ("Signal" vs "Signal Strength"), so it is parameterised.
export function signalColumn<T extends { signal_strength: number }>(
  title = "Signal",
): ColumnType<T> {
  return {
    title,
    dataIndex: "signal_strength",
    key: "signal_strength",
    render: (signal: number) => <SignalCell dbm={signal} />,
    sorter: (a: T, b: T) => b.signal_strength - a.signal_strength,
  };
}
