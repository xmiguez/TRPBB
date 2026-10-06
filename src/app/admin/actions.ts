"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_SECONDS,
  isAdmin,
  passwordMatches,
  sessionToken,
} from "@/lib/admin-auth";
import { RateLimiter } from "@/lib/server-guards";
import { serverClient } from "@/lib/supabase/server";

const loginLimiter = new RateLimiter(5, 10 * 60_000);
const STATUSES = ["open", "reviewed", "closed"] as const;

export async function login(formData: FormData) {
  const requestHeaders = await headers();
  const caller =
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    requestHeaders.get("x-real-ip") ||
    "anonymous";
  if (!loginLimiter.allow(caller)) redirect("/admin?error=limit");

  const password = String(formData.get("password") ?? "");
  if (!passwordMatches(password)) redirect("/admin?error=password");

  (await cookies()).set(ADMIN_COOKIE, sessionToken(), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/admin",
    maxAge: ADMIN_SESSION_SECONDS,
  });
  redirect("/admin");
}

export async function logout() {
  (await cookies()).delete({ name: ADMIN_COOKIE, path: "/admin" });
  redirect("/admin");
}

export async function setReportStatus(formData: FormData) {
  if (!(await isAdmin())) redirect("/admin");

  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !STATUSES.includes(status as (typeof STATUSES)[number])) return;

  const supabase = serverClient();
  if (!supabase) return;
  await supabase.from("reports").update({ status }).eq("id", id);
  revalidatePath("/admin");
}
