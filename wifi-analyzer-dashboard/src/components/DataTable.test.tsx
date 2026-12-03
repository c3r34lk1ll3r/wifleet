import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { DataTable, type ChipFilter } from "./DataTable";

interface Row { id: string; name: string; band: string }
const ROWS: Row[] = [
  { id: "1", name: "HomeNet", band: "2.4" },
  { id: "2", name: "OfficeNet", band: "5" },
  { id: "3", name: "CafeNet", band: "5" },
];
const COLUMNS = [
  { title: "Name", dataIndex: "name", key: "name" },
  { title: "Band", dataIndex: "band", key: "band" },
];
const FILTERS: ChipFilter<Row>[] = [
  { key: "band", label: "Band", options: [{ value: "2.4", label: "2.4 GHz" }, { value: "5", label: "5 GHz" }], match: (r, v) => r.band === v },
];

let lastSearch = "";
const Probe = () => {
  lastSearch = useLocation().search;
  return null;
};

const renderTable = (rows: Row[], props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}, url = "/") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Probe />
      <DataTable<Row>
        id="test"
        noun="networks"
        rows={rows}
        rowKey="id"
        columns={COLUMNS}
        emptyText="Nothing captured yet"
        search={{ placeholder: "Search name", text: (r) => r.name }}
        filters={FILTERS}
        {...props}
      />
    </MemoryRouter>,
  );

describe("DataTable", () => {
  it("lists every row with a count", () => {
    renderTable(ROWS);
    expect(screen.getByText("HomeNet")).toBeInTheDocument();
    expect(screen.getByText("3 networks")).toBeInTheDocument();
  });

  it("filters by chip and keeps the filter in the URL", () => {
    renderTable(ROWS);
    fireEvent.click(screen.getByText("5 GHz"));
    expect(screen.queryByText("HomeNet")).not.toBeInTheDocument();
    expect(screen.getByText("OfficeNet")).toBeInTheDocument();
    expect(screen.getByText("2 of 3 networks")).toBeInTheDocument();
    expect(lastSearch).toBe("?band=5");
  });

  it("restores filters and search from the URL", () => {
    renderTable(ROWS, {}, "/?band=5&q=cafe");
    expect(screen.getByText("CafeNet")).toBeInTheDocument();
    expect(screen.queryByText("OfficeNet")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search name")).toHaveValue("cafe");
  });

  it("says when filters hide everything, and clears them", () => {
    renderTable(ROWS, {}, "/?q=nomatch");
    expect(screen.getByText("No networks match the filters.")).toBeInTheDocument();
    fireEvent.click(screen.getAllByText("Clear filters")[0]);
    expect(screen.getByText("HomeNet")).toBeInTheDocument();
    expect(lastSearch).toBe("");
  });

  it("shows the caller's empty text when there are no rows at all", () => {
    renderTable([]);
    expect(screen.getByText("Nothing captured yet")).toBeInTheDocument();
  });

  it("hides columns remembered for this table", () => {
    localStorage.setItem("wifleet.table.test", JSON.stringify({ hidden: ["band"] }));
    renderTable(ROWS);
    expect(screen.queryByRole("columnheader", { name: "Band" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
  });

  it("live: holds new rows behind a pill until Show", () => {
    const view = renderTable(ROWS.slice(0, 2), { live: true });
    // Same tree shape as renderTable, so the table keeps its state.
    view.rerender(
      <MemoryRouter>
        <Probe />
        <DataTable<Row>
          id="test" noun="networks" rows={ROWS} rowKey="id" columns={COLUMNS}
          emptyText="Nothing captured yet" filters={FILTERS} live
          search={{ placeholder: "Search name", text: (r) => r.name }}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByText("CafeNet")).not.toBeInTheDocument();
    const pill = screen.getByRole("button", { name: "+1 new · Show" });
    act(() => fireEvent.click(pill));
    expect(screen.getByText("CafeNet")).toBeInTheDocument();
  });
});
