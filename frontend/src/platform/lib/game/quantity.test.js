import { describe, expect, it } from "vitest";
import { parseCpu, parseMemory } from "./quantity.js";

describe("parseCpu", () => {
  it("reads millicores and cores", () => {
    expect(parseCpu("100m")).toBe(100);
    expect(parseCpu("0.5")).toBe(500);
    expect(parseCpu("2")).toBe(2000);
  });

  it("refuses anything else", () => {
    for (const bad of ["", "100 m", "1core", "m", "-1"]) expect(parseCpu(bad)).toBeNull();
  });
});

describe("parseMemory", () => {
  it("reads Kubernetes units", () => {
    expect(parseMemory("128Mi")).toBe(128 * 1024 ** 2);
    expect(parseMemory("1Gi")).toBe(1024 ** 3);
    expect(parseMemory("500M")).toBe(500e6);
    expect(parseMemory("1024")).toBe(1024);
  });

  it("refuses MB, GB and empty values (not Kubernetes units)", () => {
    for (const bad of ["128MB", "1GB", "", "Mi"]) expect(parseMemory(bad)).toBeNull();
  });
});
