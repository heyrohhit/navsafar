// src/lib/adminAuth.js
// Har /api/admin/* route me use karo:
//
//   import { requireAdmin } from "@/lib/adminAuth";
//   export async function GET(request) {
//     const denied = requireAdmin(request);
//     if (denied) return denied;
//     ...
//   }
//
// Agar "@/..." alias kaam na kare to relative path use karo.

import crypto from "crypto";

function safeEqual(a = "", b = "") {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function isAdminRequest(request) {
  const secret = (process.env.ADMIN_SECRET_TOKEN || "").trim();
  if (!secret) return false; // env missing ho to sab band

  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;

  return safeEqual(auth.slice(7).trim(), secret);
}

// Returns a 401 Response agar admin nahi hai, warna null
export function requireAdmin(request) {
  if (isAdminRequest(request)) return null;
  return Response.json(
    { success: false, message: "Unauthorized" },
    {
      status: 401,
      headers: { "Cache-Control": "private, no-store" },
    }
  );
}