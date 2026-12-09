import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration, projectHue, tildify, timeAgo } from "../src/format.ts";

describe("formatBytes", () => {
  it("uses decimal units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1500)).toBe("1.5 KB");
    expect(formatBytes(1_000_000)).toBe("1.0 MB");
    expect(formatBytes(123_456_789)).toBe("123 MB");
    expect(formatBytes(4_200_000_000)).toBe("4.2 GB");
    expect(formatBytes(4_250_000_000, 2)).toBe("4.25 GB");
    expect(formatBytes(5e15)).toBe("5000 TB");
  });
});

describe("formatDuration", () => {
  it("scales from seconds to days", () => {
    expect(formatDuration(-1)).toBe("");
    expect(formatDuration(Number.NaN)).toBe("");
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(42)).toBe("42s");
    expect(formatDuration(60)).toBe("1 min");
    expect(formatDuration(59 * 60)).toBe("59 min");
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(3600 + 5 * 60)).toBe("1h 5m");
    expect(formatDuration(12 * 3600 + 5 * 60)).toBe("12h");
    expect(formatDuration(47 * 3600)).toBe("47h");
    expect(formatDuration(72 * 3600)).toBe("3 days");
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-06-15T12:00:00Z");
  const ago = (sec: number) => timeAgo(new Date(now - sec * 1000).toISOString(), now);
  it("reads naturally", () => {
    expect(timeAgo("not a date", now)).toBe("");
    expect(ago(10)).toBe("just now");
    expect(ago(-100)).toBe("just now"); // clock skew
    expect(ago(60)).toBe("1 min ago");
    expect(ago(30 * 60)).toBe("30 min ago");
    expect(ago(2 * 3600)).toBe("2h ago");
    expect(ago(86400)).toBe("yesterday");
    expect(ago(5 * 86400)).toBe("5 days ago");
    expect(ago(90 * 86400)).toBe("3 months ago");
    expect(ago(365 * 86400)).toBe("1 years ago");
    expect(ago(548 * 86400)).toBe("1.5 years ago");
  });
});

describe("tildify", () => {
  it("shortens the home directory", () => {
    expect(tildify("")).toBe("");
    expect(tildify("/Users/me/code/app")).toBe("~/code/app");
    expect(tildify("/home/me/code/app")).toBe("~/code/app");
    expect(tildify("/opt/data/app", "/opt/data")).toBe("~/app");
    expect(tildify("/opt/data", "/opt/data")).toBe("~");
    expect(tildify("/opt/database", "/opt/data")).toBe("/opt/database");
    expect(tildify("/var/log/x")).toBe("/var/log/x");
  });
});

describe("projectHue", () => {
  it("is stable and in range", () => {
    expect(projectHue("my-app")).toBe(projectHue("my-app"));
    for (const n of ["", "a", "my-app", "another"]) {
      expect(projectHue(n)).toBeGreaterThanOrEqual(0);
      expect(projectHue(n)).toBeLessThan(360);
    }
  });
});
