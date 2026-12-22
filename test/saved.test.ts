import { beforeEach, expect, it, vi } from "vitest";
import { random } from "../src/core/crypto";
import { formatFragment } from "../src/core/link";
import { findBoard, forgetBoard, renameBoard, saveBoard, savedBoards } from "../src/web/saved";

const names = (): string[] => savedBoards().map((b) => b.name);

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
});

it("finds a board by name, and gives each a different one", () => {
  const [a, b] = [random(32), random(32)];
  expect(saveBoard({ secret: a, name: "build" }, "admin").isNew).toBe(true);
  expect(saveBoard({ secret: b, name: "build" }).board.name).toBe("build-2");
  expect(findBoard("build")).toEqual({ name: "build", secret: a, admin: "admin" });
  expect(findBoard("build-2")?.secret).toEqual(b);
  forgetBoard("build");
  expect(names()).toEqual(["build-2"]);
});

it("keeps your name for a board, and its admin token, when its link is opened again", () => {
  const secret = random(32);
  saveBoard({ secret, name: "build" }, "admin");
  expect(renameBoard("build", "  API Réfactor! ")).toBe("api-refactor");
  const { board, isNew } = saveBoard({ secret, name: "build" });
  expect({ ...board, isNew }).toEqual({ name: "api-refactor", secret, admin: "admin", isNew: false });
  expect(names()).toEqual(["api-refactor"]);
});

it("won't rename to nothing, or to another board's name", () => {
  saveBoard({ secret: random(32), name: "a" });
  saveBoard({ secret: random(32), name: "x".repeat(32) });
  expect(renameBoard("a", "!!!")).toBe("a");
  expect(renameBoard("a", "a")).toBe("a");
  expect(renameBoard("a", "x".repeat(40))).toBe(`${"x".repeat(30)}-2`);
});

it("reads boards saved by the older page", () => {
  const [a, b] = [random(32), random(32)];
  localStorage.setItem("boards", JSON.stringify({ [formatFragment({ secret: a, name: "one" })]: "", [formatFragment({ secret: a })]: "admin", [formatFragment({ secret: b, name: "one" })]: "", junk: "" }));
  expect(savedBoards()).toEqual([{ name: "one", secret: a, admin: "admin" }, { name: "one-2", secret: b, admin: "" }]);
});
