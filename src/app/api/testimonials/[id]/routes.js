// src/app/api/admin/testimonials/[id]/route.js
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "../../../../../lib/adminAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function db() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "").trim();
  if (!url || !key) throw new Error("Supabase env missing");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const clean = (v, max) =>
  String(v ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);

const toClient = (t) => ({
  _id: t.id,
  id: t.id,
  name: t.name,
  avatar: t.avatar,
  email: t.email || "",
  phone: t.phone || "",
  rating: t.rating,
  review: t.review,
  trip: t.trip,
  location: t.location || "",
  travelDate: t.travel_date || "",
  isFeatured: Boolean(t.is_featured),
  isApproved: Boolean(t.is_approved),
  createdAt: t.created_at,
});

async function getId(ctx) {
  const params = await ctx.params; // Next 15+: params Promise hai (await safe hai)
  const id = params?.id;
  return typeof id === "string" && UUID_RE.test(id) ? id : null;
}

const bad = (message, status = 400) =>
  NextResponse.json({ success: false, message }, { status, headers: NO_STORE });

// PUT /api/admin/testimonials/:id  (partial update — sirf bheje gaye fields badalte hain)
export async function PUT(request, ctx) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const id = await getId(ctx);
    if (!id) return bad("Invalid id");

    const body = await request.json().catch(() => ({}));
    const update = {};

    if ("name" in body) update.name = clean(body.name, 80);
    if ("review" in body) update.review = clean(body.review, 1500);
    if ("trip" in body) update.trip = clean(body.trip, 120);
    if ("location" in body) update.location = clean(body.location, 100);
    if ("travelDate" in body) update.travel_date = clean(body.travelDate, 40);
    if ("email" in body) update.email = clean(body.email, 120).toLowerCase();
    if ("phone" in body) update.phone = String(body.phone ?? "").replace(/[^\d+]/g, "").slice(0, 15);
    if ("isApproved" in body) update.is_approved = Boolean(body.isApproved);
    if ("isFeatured" in body) update.is_featured = Boolean(body.isFeatured);
    if ("rating" in body) {
      const r = parseInt(body.rating, 10);
      if (!Number.isInteger(r) || r < 1 || r > 5) return bad("Rating must be 1-5");
      update.rating = r;
    }

    if ("name" in update && !update.name) return bad("Name required");
    if ("review" in update && !update.review) return bad("Review required");
    if ("trip" in update && !update.trip) return bad("Trip required");
    if (Object.keys(update).length === 0) return bad("Nothing to update");

    const { data, error } = await db()
      .from("testimonials")
      .update(update)
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      console.error("[PUT /api/admin/testimonials/:id]", error.message);
      return bad("Failed to update testimonial", 500);
    }

    return NextResponse.json(
      { success: true, message: "Testimonial updated!", data: toClient(data) },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("[PUT /api/admin/testimonials/:id]", err.message);
    return bad("Failed to update testimonial", 500);
  }
}

// DELETE /api/admin/testimonials/:id
export async function DELETE(request, ctx) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const id = await getId(ctx);
    if (!id) return bad("Invalid id");

    const { error } = await db().from("testimonials").delete().eq("id", id);

    if (error) {
      console.error("[DELETE /api/admin/testimonials/:id]", error.message);
      return bad("Failed to delete testimonial", 500);
    }

    return NextResponse.json(
      { success: true, message: "Testimonial deleted" },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("[DELETE /api/admin/testimonials/:id]", err.message);
    return bad("Failed to delete testimonial", 500);
  }
}