import crypto from "crypto";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// ───────── CONFIG ─────────
// Login ke baad browser me jo cookie banti hai uska naam yahan likho
// (DevTools → Application → Cookies me dikhega). Sab try honge.
const ADMIN_COOKIE_NAMES = [
  "admin_token",
  "admin_session",
  "adminToken",
  "admin-auth",
  "navsafar_admin",
];

const SHEET_ID = (process.env.SHEET_ID || process.env.SPREADSHEET_ID || "").trim();
const SHEET_TAB = (process.env.SHEET_TAB || "Visitors").trim();

const NO_STORE = {
  "Cache-Control": "private, no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
};

// ───────── AUTH ─────────
function safeEqual(a = "", b = "") {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readCookies(request) {
  const header = request.headers.get("cookie") || "";
  const out = {};
  header.split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function isAdmin(request) {
  const secret = process.env.ADMIN_SECRET_TOKEN;
  if (!secret) return false; // env missing ho to bhi sab band

  const cookies = readCookies(request);
  for (const name of ADMIN_COOKIE_NAMES) {
    if (cookies[name] && safeEqual(cookies[name], secret)) return true;
  }

  const auth = request.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ") && safeEqual(auth.slice(7), secret)) return true;

  return false;
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

// ───────── GOOGLE SHEETS (service account, private) ─────────
const b64url = (input) => Buffer.from(input).toString("base64url");

async function getAccessToken() {
  const email = process.env.GOOGLE_CLIENT_EMAIL;
  const key = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  if (!email || !key) throw new Error("Google credentials missing");

  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) +
    "." +
    b64url(
      JSON.stringify({
        iss: email,
        scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      })
    );

  const signature = crypto.createSign("RSA-SHA256").update(unsigned).sign(key);
  const assertion = unsigned + "." + b64url(signature);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    cache: "no-store",
  });

  if (!res.ok) throw new Error("Google auth failed");
  const data = await res.json();
  return data.access_token;
}

function toCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? "");
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(",")
    )
    .join("\n");
}

async function fetchVisitorsCsv() {
  if (!SHEET_ID) throw new Error("SHEET_ID missing");

  const token = await getAccessToken();
  const range = encodeURIComponent(SHEET_TAB);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${range}?majorDimension=ROWS`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });

  if (!res.ok) throw new Error("Sheet fetch failed");
  const data = await res.json();
  return toCsv(data.values || []);
}

// ───────── HANDLER ─────────
export async function GET(request) {
  if (!isAdmin(request)) return json({ error: "Unauthorized" }, 401);

  try {
    const csv = await fetchVisitorsCsv();
    return new Response(csv, {
      headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8" },
    });
  } catch (error) {
    console.error("[GET /api/visitors]", error.message);
    return json({ error: "Failed to fetch sheet data" }, 500); // internal details bahar nahi
  }
}