import { describe, expect, it } from "vitest";
import { checkValue } from "../src/check.js";

describe("checkValue", () => {
  it("accepts values that fit their type", () => {
    expect(checkValue("date", "2025-10-14")).toBeNull();
    expect(checkValue("date", "October 14, 2025")).toBeNull();
    expect(checkValue("money", "$5,320.29")).toBeNull();
    expect(checkValue("money", "2350")).toBeNull();
    expect(checkValue("percent", "4.2%")).toBeNull();
    expect(checkValue("number", "24")).toBeNull();
    expect(checkValue("string", "Meridian Office Supplies LLC")).toBeNull();
  });

  it("refuses a date that is not a real date", () => {
    expect(checkValue("date", "next Tuesday")).toMatch(/valid date/);
    expect(checkValue("date", "2025-02-30")).toMatch(/valid date/);
  });

  it("refuses money that is not a number or has more than 2 decimals", () => {
    expect(checkValue("money", "abc")).toMatch(/valid amount/);
    expect(checkValue("money", "5320.299")).toMatch(/valid amount/);
  });

  it("refuses a percentage that is not a number", () => {
    expect(checkValue("percent", "about four")).toMatch(/valid percentage/);
  });

  it("refuses a number that is not whole", () => {
    expect(checkValue("number", "24.5")).toMatch(/whole number/);
    expect(checkValue("number", "twenty-four")).toMatch(/whole number/);
  });

  it("refuses an empty string", () => {
    expect(checkValue("string", "   ")).toMatch(/empty/);
  });
});
