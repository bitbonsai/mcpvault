import { describe, expect, test } from "vitest";
import { parseCliArgs } from "./cli.js";

describe("parseCliArgs", () => {
  test("defaults to writable mode and preserves a vault path", () => {
    expect(parseCliArgs(["/path/to/vault"])).toEqual({
      vaultPathArg: "/path/to/vault",
      readOnly: false,
      followSymlinks: false,
      disabledTools: [],
      excludePaths: [],
    });
  });

  test("supports a bare read-only flag in any position", () => {
    expect(parseCliArgs(["/path/to/vault", "--read-only"])).toEqual({
      vaultPathArg: "/path/to/vault",
      readOnly: true,
      followSymlinks: false,
      disabledTools: [],
      excludePaths: [],
    });
    expect(parseCliArgs(["--read-only", "/path/to/vault"])).toEqual({
      vaultPathArg: "/path/to/vault",
      readOnly: true,
      followSymlinks: false,
      disabledTools: [],
      excludePaths: [],
    });
  });

  test("accepts explicit boolean values used by JSON MCP configs", () => {
    expect(parseCliArgs(["/vault", "--read-only", "true"]).readOnly).toBe(true);
    expect(parseCliArgs(["/vault", "--read-only", "false"]).readOnly).toBe(false);
    expect(parseCliArgs(["/vault", "--read-only=true"]).readOnly).toBe(true);
    expect(parseCliArgs(["/vault", "--read-only=false"]).readOnly).toBe(false);
  });

  test("preserves unquoted vault paths with spaces after removing options", () => {
    expect(parseCliArgs(["/Users/me/My", "Vault", "--read-only", "true"])).toEqual({
      vaultPathArg: "/Users/me/My Vault",
      readOnly: true,
      followSymlinks: false,
      disabledTools: [],
      excludePaths: [],
    });
  });

  test("parses repeatable discovery exclusions without changing the vault path", () => {
    expect(parseCliArgs([
      "/Users/me/My",
      "Vault",
      "--exclude",
      "Archive",
      "--exclude=Snapshots/Old",
    ])).toEqual({
      vaultPathArg: "/Users/me/My Vault",
      readOnly: false,
      followSymlinks: false,
      disabledTools: [],
      excludePaths: ["Archive", "Snapshots/Old"],
    });
  });

  test("combines disabled tool lists without changing a vault path with spaces", () => {
    expect(parseCliArgs([
      "--disable-tools", " delete_note, move_note ,delete_note ",
      "/My", "Vault", "--disable-tools=move_note,move_file", "--read-only",
    ])).toEqual({
      vaultPathArg: "/My Vault",
      readOnly: true,
      followSymlinks: false,
      disabledTools: ["delete_note", "move_note", "move_file"],
      excludePaths: [],
    });
  });

  test("rejects missing and empty disabled tool names", () => {
    for (const args of [
      ["--disable-tools"],
      ["--disable-tools", "--read-only"],
      ["--disable-tools="],
      ["--disable-tools", "   "],
      ["--disable-tools=,move_note"],
      ["--disable-tools", "move_note, ,delete_note"],
      ["--disable-tools=delete_note,"],
    ]) {
      expect(() => parseCliArgs(args)).toThrow("--disable-tools");
    }
  });

  test("rejects exclusions without a subtree path", () => {
    expect(() => parseCliArgs(["/vault", "--exclude"])).toThrow(
      "--exclude requires a subtree path",
    );
    expect(() => parseCliArgs(["/vault", "--exclude="])).toThrow(
      "--exclude requires a subtree path",
    );
  });

  test("rejects invalid equals-form boolean values", () => {
    expect(() => parseCliArgs(["/vault", "--read-only=yes"])).toThrow(
      "--read-only must be true or false",
    );
  });
});

test("follow-symlinks accepts boolean forms alongside other options", () => {
  expect(parseCliArgs(["My", "--follow-symlinks", "Vault", "--read-only", "--disable-tools", "read_note", "--exclude", "Old"]))
    .toEqual({ vaultPathArg: "My Vault", followSymlinks: true, readOnly: true, disabledTools: ["read_note"], excludePaths: ["Old"] });
  for (const value of [true, false]) {
    expect(parseCliArgs(["--follow-symlinks", String(value)]).followSymlinks).toBe(value);
    expect(parseCliArgs([`--follow-symlinks=${value}`]).followSymlinks).toBe(value);
  }
  expect(() => parseCliArgs(["--follow-symlinks=yes"])).toThrow("--follow-symlinks must be true or false");
});
