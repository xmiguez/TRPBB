import { describe, expect, it } from "vitest";
import { buildNote, NOTE_LIMIT } from "../reports";

describe("buildNote", () => {
  it("puts the subject before the user's words", () => {
    expect(buildNote("Dirección: Las Heras 1750", " está en otra cuadra ")).toBe(
      "Dirección: Las Heras 1750\nestá en otra cuadra"
    );
  });

  it("works with only one of the two", () => {
    expect(buildNote(undefined, "hola")).toBe("hola");
    expect(buildNote("Paradero: X", "")).toBe("Paradero: X");
    expect(buildNote(undefined, "  ")).toBe("");
  });

  it("never exceeds the database limit", () => {
    expect(buildNote("a".repeat(300), "b".repeat(600))).toHaveLength(NOTE_LIMIT);
  });
});
