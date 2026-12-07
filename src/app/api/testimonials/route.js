// src/app/api/testimonials/route.js
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ───────── Server-only Supabase client (secret key kabhi browser me nahi jaati) ─────────
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
const SUPABASE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  ""
).trim();

function db() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error("Supabase env missing");
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ───────── Public columns only (email / phone KABHI nahi) ─────────
const PUBLIC_COLUMNS =
  "id,name,avatar,rating,review,trip,location,travel_date,is_featured,is_approved,created_at";

// ───────── Helpers ─────────
const clean = (v, max) =>
  String(v ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ") // control chars hatao
    .replace(/[<>]/g, "") // basic HTML injection rokne ke liye
    .trim()
    .slice(0, max);

const clampInt = (v, min, max, fallback) => {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(Math.max(n, min), max);
};

// Best-effort in-memory rate limit (serverless me per-instance; Redis se aur strong ban sakta hai)
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000; // 10 min
const MAX_POSTS = 3;

function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= MAX_POSTS) {
    hits.set(ip, arr);
    return true;
  }
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear(); // memory bachao
  return false;
}

function getIp(request) {
  const xff = request.headers.get("x-forwarded-for") || "";
  return xff.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}

// ───────── GET /api/testimonials (public, sirf approved, sirf safe columns) ─────────
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const featured = searchParams.get("featured") === "true";
    const limit = clampInt(searchParams.get("limit"), 1, 50, 20);
    const offset = clampInt(searchParams.get("skip"), 0, 100000, 0);

    let query = db()
      .from("testimonials")
      .select(PUBLIC_COLUMNS, { count: "exact" })
      .eq("is_approved", true);

    if (featured) query = query.eq("is_featured", true);

    query = query
      .order("is_featured", { ascending: false })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    const { data, error, count } = await query;

    if (error) {
      console.error("[GET /api/testimonials]", error.message);
      return NextResponse.json(
        { success: false, message: "Failed to fetch testimonials" },
        { status: 500 }
      );
    }

    const testimonials = (data || []).map((t) => ({
      id: t.id,
      name: t.name,
      avatar: t.avatar,
      rating: t.rating,
      review: t.review,
      trip: t.trip,
      location: t.location,
      travelDate: t.travel_date,
      isFeatured: t.is_featured,
      isApproved: t.is_approved,
      createdAt: t.created_at,
    }));

    return NextResponse.json(
      {
        success: true,
        data: testimonials,
        total: count ?? testimonials.length,
        hasMore: offset + testimonials.length < (count ?? 0),
      },
      {
        headers: {
          // approved reviews public hain, thoda cache theek hai
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (err) {
    console.error("[GET /api/testimonials]", err.message);
    return NextResponse.json(
      { success: false, message: "Failed to fetch testimonials" },
      { status: 500 }
    );
  }
}

// ───────── POST /api/testimonials (public submission, hamesha pending) ─────────
export async function POST(request) {
  try {
    const ip = getIp(request);
    if (rateLimited(ip)) {
      return NextResponse.json(
        { success: false, message: "Too many submissions. Please try again later." },
        { status: 429 }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, message: "Invalid request" },
        { status: 400 }
      );
    }

    // Honeypot: frontend me hidden field "website" rakho; bots bhar dete hain
    if (body?.website) {
      return NextResponse.json({ success: true, message: "Thank you!" }, { status: 201 });
    }

    const name = clean(body?.name, 80);
    const review = clean(body?.review, 1500);
    const trip = clean(body?.trip, 120);
    const location = clean(body?.location, 100);
    const travelDate = clean(body?.travelDate, 40);
    const rating = parseInt(body?.rating, 10);

    const emailRaw = clean(body?.email, 120).toLowerCase();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailRaw) ? emailRaw : "";
    const phone = String(body?.phone ?? "").replace(/[^\d+]/g, "").slice(0, 15);

    if (!name || !review || !trip || !Number.isInteger(rating)) {
      return NextResponse.json(
        { success: false, message: "Missing required fields" },
        { status: 400 }
      );
    }
    if (rating < 1 || rating > 5) {
      return NextResponse.json(
        { success: false, message: "Rating must be between 1 and 5" },
        { status: 400 }
      );
    }
    if (review.length < 10) {
      return NextResponse.json(
        { success: false, message: "Review is too short" },
        { status: 400 }
      );
    }

    const { data, error } = await db()
      .from("testimonials")
      .insert({
        name,
        avatar: null, // public submission se avatar URL accept nahi
        rating,
        review,
        trip,
        location,
        travel_date: travelDate,
        email,
        phone,
        is_approved: false, // hamesha admin approval
        is_featured: false,
      })
      .select("id")
      .single();

    if (error) {
      console.error("[POST /api/testimonials]", error.message);
      return NextResponse.json(
        { success: false, message: "Failed to submit testimonial" },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Thank you for your review! It will be published after moderation.",
        data: { id: data.id },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[POST /api/testimonials]", err.message);
    return NextResponse.json(
      { success: false, message: "Failed to submit testimonial" },
      { status: 500 }
    );
  }
}