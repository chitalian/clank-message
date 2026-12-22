import { beforeEach, expect, it, vi } from "vitest";
import { random } from "../src/core/crypto";
import { formatFragment } from "../src/core/link";
import { findBoard, forgetBoard, nameBoard, saveBoard, savedBoards } from "../src/web/saved";

const codes = (): string[] => savedBoards().map((b) => b.code);

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
});

it("finds a board by code, and gives each a different one", () => {
  const [a, b] = [random(32), random(32)];
  expect(saveBoard({ secret: a, name: "build" }, "admin").isNew).toBe(true);
  expect(saveBoard({ secret: b, name: "build" }).board.code).toBe("build-2");
  expect(findBoard("build")).toEqual({ code: "build", name: "", secret: a, admin: "admin" });
  expect(findBoard("build-2")?.secret).toEqual(b);
  forgetBoard("build");
  expect(codes()).toEqual(["build-2"]);
});

it("keeps your name for a board, and its admin token, when its link is opened again", () => {
  const secret = random(32);
  saveBoard({ secret, name: "build" }, "admin");
  expect(nameBoard("build", "  API   Réfactor! ")).toBe("API Réfactor!");
  const { board, isNew } = saveBoard({ secret, name: "build" });
  expect({ ...board, isNew }).toEqual({ code: "build", name: "API Réfactor!", secret, admin: "admin", isNew: false });
  expect(codes()).toEqual(["build"]);
});

it("takes a name off when it's blank, and forgets it with the board", () => {
  const secret = random(32);
  saveBoard({ secret, name: "build" });
  nameBoard("build", "One");
  expect(nameBoard("build", "  ")).toBe("");
  nameBoard("build", "Two");
  forgetBoard("build");
  expect(saveBoard({ secret, name: "build" }).board.name).toBe("");
});

it("reads boards saved by the older page", () => {
  const [a, b] = [random(32), random(32)];
  localStorage.setItem("boards", JSON.stringify({ [formatFragment({ secret: a, name: "one" })]: "", [formatFragment({ secret: a })]: "admin", [formatFragment({ secret: b, name: "one" })]: "", junk: "" }));
  expect(savedBoards()).toEqual([{ code: "one", name: "", secret: a, admin: "admin" }, { code: "one-2", name: "", secret: b, admin: "" }]);
});
