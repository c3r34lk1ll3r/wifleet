import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DeviceScopeProvider, useDeviceScope } from "./DeviceScopeContext";
import { qk } from "../hooks/queries";
import type { DevicePublic } from "../services/deviceApi";

const device = (id: number, enabled = true): DevicePublic => ({
  id, name: `Sensor ${id}`, api_url: `http://10.0.0.${id}:8080/api`, has_api_key: false, enabled, created_at: "",
});

const Show = () => {
  const s = useDeviceScope();
  return (
    <>
      <span data-testid="scope">{String(s.scope)}</span>
      <span data-testid="multi">{String(s.isMulti)}</span>
      <button onClick={() => s.setScope(2)}>pick 2</button>
    </>
  );
};

const renderWith = (devices: DevicePublic[]) => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(qk.devices, devices);
  return render(
    <QueryClientProvider client={client}>
      <DeviceScopeProvider>
        <Show />
      </DeviceScopeProvider>
    </QueryClientProvider>,
  );
};

describe("DeviceScopeProvider", () => {
  it("defaults to all devices when there are several", () => {
    renderWith([device(1), device(2)]);
    expect(screen.getByTestId("scope")).toHaveTextContent("all");
    expect(screen.getByTestId("multi")).toHaveTextContent("true");
  });

  it("is always the device when only one is enabled", () => {
    localStorage.setItem("wifi_analyzer_selected_device_id", "all");
    renderWith([device(1), device(2, false)]);
    expect(screen.getByTestId("scope")).toHaveTextContent("1");
    expect(screen.getByTestId("multi")).toHaveTextContent("false");
  });

  it("falls back to all when the stored device is gone or disabled", () => {
    localStorage.setItem("wifi_analyzer_selected_device_id", "7");
    renderWith([device(1), device(2)]);
    expect(screen.getByTestId("scope")).toHaveTextContent("all");
  });

  it("remembers a choice", () => {
    renderWith([device(1), device(2)]);
    act(() => screen.getByText("pick 2").click());
    expect(screen.getByTestId("scope")).toHaveTextContent("2");
    expect(localStorage.getItem("wifi_analyzer_selected_device_id")).toBe("2");
  });
});
