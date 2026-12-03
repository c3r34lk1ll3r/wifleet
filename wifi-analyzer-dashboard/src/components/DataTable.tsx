// [T1] Shared table for the capture lists (APs, clients, probes, handshakes).
//
// - Search + filter chips, kept in the URL (?q=…&band=2.4,5) so a view can be
//   shared and survives a reload.
// - Remembered per table (localStorage `wifleet.table.<id>`): page size,
//   hidden columns, density.
// - Sticky header; CSV / JSON export of the filtered rows (all pages).
// - Skeleton only on the first load; an empty state that says why (filters
//   vs. the caller's text, e.g. offline devices).
// - [R2] `mobileRow`: below 576 px rows render as compact cards (title,
//   tags, signal, ⋯) instead of a horizontally scrolling table.
// - [T2] `live`: rows that arrive later (live events) wait behind a
//   "+N new · Show" pill instead of jumping into the table under the cursor;
//   a Live switch freezes the view entirely. Existing rows still update in
//   place while live. `liveResetKey` (scope, Refresh) starts a fresh view.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Button,
  Checkbox,
  Dropdown,
  Grid,
  Input,
  Pagination,
  Popover,
  Segmented,
  Skeleton,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableProps,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { DownloadOutlined, SearchOutlined, SettingOutlined } from "@ant-design/icons";
import { downloadText, exportFileName, toCsv } from "../utils/exportRows";
import { SignalCell } from "./cells";

const { Text } = Typography;

export interface ChipFilter<T> {
  /** URL parameter name (e.g. "band"). */
  key: string;
  label: string;
  options: { value: string; label: string }[];
  /** Row matches one selected value (values of one filter are OR-ed). */
  match: (row: T, value: string) => boolean;
}

export type Density = "small" | "middle" | "large";

/** [R2] How one row reads as a card on a phone. */
export interface MobileRow {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  tags?: React.ReactNode;
  signal?: number;
  /** Usually the row's ⋯ menu. */
  actions?: React.ReactNode;
  onClick?: () => void;
}

interface Settings {
  pageSize: number;
  hidden: string[];
  density: Density;
}

const DEFAULTS: Settings = { pageSize: 20, hidden: [], density: "middle" };

const loadSettings = (id: string): Settings => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(`wifleet.table.${id}`) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
};

export interface DataTableProps<T> {
  /** Settings key and export file name base, e.g. "access-points". */
  id: string;
  rows: T[];
  rowKey: string | ((row: T) => string);
  /** Every column needs a `key`; a column keyed "actions" can't be hidden. */
  columns: ColumnsType<T>;
  /** First load of this scope: show a skeleton. */
  loading?: boolean;
  /** Plural noun for counts and messages ("access points"). */
  noun: string;
  search?: { placeholder: string; text: (row: T) => string };
  filters?: ChipFilter<T>[];
  /** Flatten a row for export (default: the row itself). */
  exportRow?: (row: T) => Record<string, unknown>;
  /** Shown left of the table controls (e.g. bulk actions). */
  toolbar?: React.ReactNode;
  /** Text when there are no rows at all (e.g. offline vs. nothing yet). */
  emptyText: React.ReactNode;
  rowSelection?: TableProps<T>["rowSelection"];
  onRow?: TableProps<T>["onRow"];
  scrollX?: number;
  /** [T2] Hold back rows that arrive later behind a "+N new" pill. */
  live?: boolean;
  /** [T2] Changing it (device scope, a Refresh click) shows all current rows. */
  liveResetKey?: string | number;
  /** [R2] Card layout for phones (below the sm breakpoint). */
  mobileRow?: (row: T) => MobileRow;
}

export function DataTable<T extends object>({
  id,
  rows,
  rowKey,
  columns,
  loading,
  noun,
  search,
  filters = [],
  exportRow,
  toolbar,
  emptyText,
  rowSelection,
  onRow,
  scrollX = 900,
  live = false,
  liveResetKey,
  mobileRow,
}: DataTableProps<T>) {
  const screens = Grid.useBreakpoint();
  // Before the first measurement `sm` is undefined: assume a wide screen.
  const asCards = !!mobileRow && screens.sm === false;
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings(id));
  const setSettings = useCallback(
    (patch: Partial<Settings>) =>
      setSettingsState((prev) => {
        const next = { ...prev, ...patch };
        localStorage.setItem(`wifleet.table.${id}`, JSON.stringify(next));
        return next;
      }),
    [id],
  );

  // ── URL state ──────────────────────────────────────────────────────────────
  const query = params.get("q") ?? "";
  const selected = (key: string) => (params.get(key)?.split(",").filter(Boolean) ?? []);
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const toggleChip = (key: string, value: string) => {
    const cur = new Set(selected(key));
    if (cur.has(value)) cur.delete(value);
    else cur.add(value);
    setParam(key, [...cur].join(","));
  };
  const activeFilterCount = filters.reduce((n, f) => n + selected(f.key).length, 0) + (query ? 1 : 0);
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    next.delete("q");
    for (const f of filters) next.delete(f.key);
    setParams(next, { replace: true });
  };

  // ── Rows ───────────────────────────────────────────────────────────────────
  const filterState = filters.map((f) => [f, selected(f.key)] as const);
  const filterSig = filterState.map(([f, v]) => `${f.key}=${v.join(",")}`).join("&");
  const passes = useCallback(
    (r: T) => {
      const q = query.trim().toLowerCase();
      if (q && search && !search.text(r).toLowerCase().includes(q)) return false;
      return filterState.every(([f, values]) => values.length === 0 || values.some((v) => f.match(r, v)));
    },
    // filterState is derived from filterSig.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, filterSig, search],
  );

  // [T2] Live view: `known` = keys the user has been shown; `frozen` = the
  // rows on screen when live updates were paused.
  const keyOf = useCallback(
    (r: T) => (typeof rowKey === "function" ? rowKey(r) : String((r as Record<string, unknown>)[rowKey])),
    [rowKey],
  );
  const [known, setKnown] = useState<Set<string> | null>(null);
  const [frozen, setFrozen] = useState<T[] | null>(null);
  useEffect(() => {
    setKnown(null);
    setFrozen(null);
  }, [liveResetKey]);
  useEffect(() => {
    if (live && known === null && !loading) setKnown(new Set(rows.map(keyOf)));
  }, [live, known, loading, rows, keyOf]);

  const source = live && frozen ? frozen : rows;
  const shown = useMemo(
    () => source.filter((r) => passes(r) && (!live || known === null || known.has(keyOf(r)))),
    [source, passes, live, known, keyOf],
  );
  // New rows the filters would show; ones they'd hide join silently.
  const pending = live && known ? rows.filter((r) => !known.has(keyOf(r)) && passes(r)) : [];
  const showPending = () => {
    setKnown(new Set(rows.map(keyOf)));
    if (frozen) setFrozen(rows);
  };
  const setPaused = (paused: boolean) => {
    if (paused) setFrozen(rows.filter((r) => known?.has(keyOf(r)) ?? true));
    else {
      setFrozen(null);
      setKnown(new Set(rows.map(keyOf)));
    }
  };

  // ── Columns ────────────────────────────────────────────────────────────────
  const hideable = columns.filter((c) => c.key !== "actions" && typeof c.title === "string");
  const visibleColumns = columns.filter((c) => !settings.hidden.includes(String(c.key)));

  const exportAs = (kind: "csv" | "json") => {
    const data = shown.map((r) => (exportRow ? exportRow(r) : (r as Record<string, unknown>)));
    const name = exportFileName(id);
    if (kind === "csv") downloadText(`${name}.csv`, toCsv(data), "text/csv");
    else downloadText(`${name}.json`, JSON.stringify(data, null, 2), "application/json");
  };

  const columnPicker = (
    <Checkbox.Group
      style={{ display: "flex", flexDirection: "column", gap: 6 }}
      value={hideable.map((c) => String(c.key)).filter((k) => !settings.hidden.includes(k))}
      onChange={(visible) =>
        setSettings({ hidden: hideable.map((c) => String(c.key)).filter((k) => !visible.includes(k)) })
      }
      options={hideable.map((c) => ({ value: String(c.key), label: String(c.title) }))}
    />
  );

  return (
    <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      {/* Toolbar: search · bulk actions … columns · density · export */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {search && (
          <Input
            placeholder={search.placeholder}
            prefix={<SearchOutlined />}
            allowClear
            value={query}
            onChange={(e) => setParam("q", e.target.value)}
            style={{ maxWidth: 320, flex: "1 1 220px" }}
            aria-label={search.placeholder}
          />
        )}
        {toolbar}
        {pending.length > 0 && (
          <Button size="small" type="primary" shape="round" onClick={showPending} aria-live="polite">
            +{pending.length} new · Show
          </Button>
        )}
        <div style={{ flex: 1 }} />
        {live && (
          <Tooltip title={frozen ? "Paused: the table doesn't change until you resume" : "New rows wait behind a pill; existing rows update in place"}>
            <Space size={6}>
              <Switch size="small" checked={!frozen} onChange={(on) => setPaused(!on)} aria-label="Live updates" />
              <Text type="secondary" style={{ fontSize: 12 }}>{frozen ? "Paused" : "Live"}</Text>
            </Space>
          </Tooltip>
        )}
        <Popover trigger="click" placement="bottomRight" title="Columns" content={columnPicker}>
          <Tooltip title="Columns">
            <Button icon={<SettingOutlined />} aria-label="Choose columns" />
          </Tooltip>
        </Popover>
        <Segmented
          size="small"
          value={settings.density}
          onChange={(v) => setSettings({ density: v as Density })}
          options={[
            { value: "small", label: "Compact" },
            { value: "middle", label: "Default" },
          ]}
          aria-label="Row density"
        />
        <Dropdown
          menu={{
            items: [
              { key: "csv", label: `CSV (${shown.length} rows)` },
              { key: "json", label: `JSON (${shown.length} rows)` },
            ],
            onClick: ({ key }) => exportAs(key as "csv" | "json"),
          }}
        >
          <Button icon={<DownloadOutlined />} disabled={shown.length === 0}>
            Export
          </Button>
        </Dropdown>
      </div>

      {/* Filter chips: OR within a group, AND across groups. */}
      {filters.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", alignItems: "center" }}>
          {filters.map((f) => (
            <Space key={f.key} size={4} wrap role="group" aria-label={`Filter by ${f.label}`}>
              <Text type="secondary" style={{ fontSize: 12 }}>{f.label}:</Text>
              {f.options.map((o) => (
                <Tag.CheckableTag
                  key={o.value}
                  checked={selected(f.key).includes(o.value)}
                  onChange={() => toggleChip(f.key, o.value)}
                >
                  {o.label}
                </Tag.CheckableTag>
              ))}
            </Space>
          ))}
          {activeFilterCount > 0 && (
            <Button size="small" type="link" onClick={clearFilters} style={{ padding: 0 }}>
              Clear filters
            </Button>
          )}
        </div>
      )}

      {loading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : asCards ? (
        <MobileCards
          rows={shown}
          keyOf={keyOf}
          render={mobileRow!}
          page={Math.min(page, Math.max(1, Math.ceil(shown.length / settings.pageSize)))}
          pageSize={settings.pageSize}
          onPage={(p, size) => {
            setPage(p);
            if (size !== settings.pageSize) setSettings({ pageSize: size });
          }}
          total={shown.length}
          noun={noun}
          empty={
            rows.length > 0 && activeFilterCount > 0 ? (
              <Space orientation="vertical">
                <Text type="secondary">No {noun} match the filters.</Text>
                <Button size="small" onClick={clearFilters}>Clear filters</Button>
              </Space>
            ) : (
              emptyText
            )
          }
        />
      ) : (
        <Table<T>
          size={settings.density}
          sticky
          rowKey={rowKey}
          dataSource={shown}
          columns={visibleColumns}
          rowSelection={rowSelection}
          onRow={onRow}
          scroll={{ x: scrollX }}
          locale={{
            emptyText:
              rows.length > 0 && activeFilterCount > 0 ? (
                <Space orientation="vertical">
                  <Text type="secondary">No {noun} match the filters.</Text>
                  <Button size="small" onClick={clearFilters}>Clear filters</Button>
                </Space>
              ) : (
                emptyText
              ),
          }}
          pagination={{
            pageSize: settings.pageSize,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            onShowSizeChange: (_, size) => setSettings({ pageSize: size }),
            // "of" only when filters hide rows; held-back live rows have the pill.
            showTotal: (total) =>
              activeFilterCount > 0 ? `${total} of ${rows.filter((r) => !live || !known || known.has(keyOf(r))).length} ${noun}` : `${total} ${noun}`,
          }}
        />
      )}
    </Space>
  );
}

/** [R2] Rows as compact cards (phones). Plain markup: antd 6 deprecates List. */
function MobileCards<T>({
  rows,
  keyOf,
  render,
  page,
  pageSize,
  onPage,
  total,
  noun,
  empty,
}: {
  rows: T[];
  keyOf: (r: T) => string;
  render: (r: T) => MobileRow;
  page: number;
  pageSize: number;
  onPage: (page: number, size: number) => void;
  total: number;
  noun: string;
  empty: React.ReactNode;
}) {
  if (rows.length === 0) {
    return <div style={{ textAlign: "center", padding: "24px 0" }}>{empty}</div>;
  }
  const slice = rows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <div>
      <div role="list" aria-label={noun} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {slice.map((r) => {
          const m = render(r);
          return (
            <div
              key={keyOf(r)}
              role="listitem"
              className="data-card"
              onClick={m.onClick}
              onKeyDown={(e) => {
                if (m.onClick && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
                  e.preventDefault();
                  m.onClick();
                }
              }}
              tabIndex={m.onClick ? 0 : undefined}
              style={{ cursor: m.onClick ? "pointer" : undefined }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{m.title}</div>
                  {m.subtitle && <div style={{ marginTop: 2 }}>{m.subtitle}</div>}
                </div>
                {m.signal !== undefined && <SignalCell dbm={m.signal} />}
                {m.actions && <div onClick={(e) => e.stopPropagation()}>{m.actions}</div>}
              </div>
              {m.tags && <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 4 }}>{m.tags}</div>}
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}>
        <Pagination
          size="small"
          current={page}
          pageSize={pageSize}
          total={total}
          onChange={onPage}
          showSizeChanger={false}
          showTotal={(t) => `${t} ${noun}`}
        />
      </div>
    </div>
  );
}
