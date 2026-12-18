import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectCrossSite } from "@/lib/auth/request-guard";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const text = (max: number) => z.string().trim().max(max);

const schema = z.object({
  name: text(50).min(1),
  email: z.string().trim().email().max(120),
  phone: text(30).optional().nullable(),
  title: text(120).min(1),
  content: text(4000).min(1),
  is_private: z.boolean().default(true),
});

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) return crossSite;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "입력값을 확인해 주세요." }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ demo: true, id: crypto.randomUUID() });
  }

  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json({ error: "서버 설정이 필요합니다." }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("inquiries")
    .insert(parsed.data)
    .select("id")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ id: data.id });
}
