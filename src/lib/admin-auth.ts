import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE = "trpbb_admin";
export const ADMIN_SESSION_SECONDS = 60 * 60 * 24 * 7;

function adminPassword() {
  return process.env.ADMIN_PASSWORD ?? "";
}

export function adminConfigured() {
  return adminPassword().length >= 8;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function passwordMatches(given: string) {
  if (!adminConfigured()) return false;
  return timingSafeEqual(digest(given), digest(adminPassword()));
}

/** Derived from the password, so changing ADMIN_PASSWORD signs every session out. */
export function sessionToken() {
  return createHmac("sha256", adminPassword()).update("trpbb-admin-session").digest("hex");
}

export async function isAdmin() {
  if (!adminConfigured()) return false;
  const given = (await cookies()).get(ADMIN_COOKIE)?.value ?? "";
  const expected = sessionToken();
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
