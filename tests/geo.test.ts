import { describe, expect, it } from "vitest";
import { checkLocation, distanceM, fmtDistance, parseCoordinates } from "../src/lib/domain/geo";

const warehouse = { name: "Warehouse", latitude: 19.2183, longitude: 72.9781, radiusM: 150 };

describe("distanceM", () => {
  it("is zero at the same point", () => expect(distanceM(warehouse, warehouse)).toBe(0));
  it("measures about 111 m per 0.001 degree of latitude", () => {
    expect(Math.round(distanceM(warehouse, { latitude: 19.2193, longitude: 72.9781 }))).toBe(111);
  });
});

describe("checkLocation", () => {
  it("accepts a punch inside the radius", () => {
    const r = checkLocation({ latitude: 19.2190, longitude: 72.9781, accuracyM: 20 }, [warehouse]);
    expect(r).toMatchObject({ ok: true, distanceM: 78 });
  });
  it("refuses a punch from 2 km away", () => {
    const r = checkLocation({ latitude: 19.2363, longitude: 72.9781, accuracyM: 20 }, [warehouse]);
    expect(r).toMatchObject({ ok: false, reason: "too-far" });
  });
  it("asks to try again when the reading is fuzzy near the site", () => {
    const r = checkLocation({ latitude: 19.2190, longitude: 72.9781, accuracyM: 400 }, [warehouse]);
    expect(r).toMatchObject({ ok: false, reason: "inaccurate" });
  });
  it("says too far when even a fuzzy reading cannot be near", () => {
    const r = checkLocation({ latitude: 19.3183, longitude: 72.9781, accuracyM: 400 }, [warehouse]);
    expect(r).toMatchObject({ ok: false, reason: "too-far" });
  });
  it("picks the nearest of several sites", () => {
    const office = { name: "Office", latitude: 19.0, longitude: 72.8, radiusM: 100 };
    const r = checkLocation({ latitude: 19.0003, longitude: 72.8, accuracyM: 10 }, [warehouse, office]);
    expect(r).toMatchObject({ ok: true, site: { name: "Office" } });
  });
  it("refuses when no site is set up or the position is nonsense", () => {
    expect(checkLocation({ latitude: 19, longitude: 72, accuracyM: 5 }, [])).toMatchObject({ reason: "no-sites" });
    expect(checkLocation({ latitude: 0, longitude: 0, accuracyM: 5 }, [warehouse])).toMatchObject({ reason: "bad-position" });
  });
});

describe("parseCoordinates", () => {
  it("reads typed pairs and Google Maps links", () => {
    expect(parseCoordinates("19.2183, 72.9781")).toEqual({ latitude: 19.2183, longitude: 72.9781 });
    expect(parseCoordinates("19.2183 72.9781")).toEqual({ latitude: 19.2183, longitude: 72.9781 });
    expect(parseCoordinates("https://www.google.com/maps/place/X/@19.2183,72.9781,17z")).toEqual({ latitude: 19.2183, longitude: 72.9781 });
    expect(parseCoordinates("https://maps.google.com/?q=19.2183,72.9781")).toEqual({ latitude: 19.2183, longitude: 72.9781 });
  });
  it("rejects anything else", () => {
    expect(parseCoordinates("Bhiwandi warehouse")).toBeNull();
    expect(parseCoordinates("190, 72")).toBeNull();
  });
});

it("formats distances in plain words", () => {
  expect(fmtDistance(80.4)).toBe("80 m");
  expect(fmtDistance(2345)).toBe("2.3 km");
});
