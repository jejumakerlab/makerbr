import { NextResponse } from "next/server";
import { isAdminResource, requireStaff, writableAdminFields } from "@/lib/api/admin";
import { rejectCrossSite } from "@/lib/auth/request-guard";
import { refundCardPayment } from "@/lib/portone/payment";

type Ctx = { params: Promise<{ resource: string; id: string }> };

export async function PATCH(request: Request, context: Ctx) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) return crossSite;

  const { resource, id } = await context.params;
  if (!isAdminResource(resource)) {
    return NextResponse.json({ error: "지원하지 않는 리소스입니다." }, { status: 404 });
  }

  const body = writableAdminFields(resource, await request.json().catch(() => null));
  if (Object.keys(body).length === 0) {
    return NextResponse.json({ error: "수정할 항목이 없습니다." }, { status: 400 });
  }
  const auth = await requireStaff();
  if (auth.error) return auth.error;
  if (auth.demo || !auth.supabase) {
    return NextResponse.json({ data: { id, ...body }, demo: true });
  }

  if (resource === "orders" && body?.status === "취소") {
    const { data: current, error: readError } = await auth.supabase
      .from("orders")
      .select("status, payment_method, payment_id")
      .eq("id", id)
      .single();
    if (readError || !current) {
      return NextResponse.json({ error: "주문을 찾지 못했습니다." }, { status: 404 });
    }
    if (
      current.payment_method === "신용카드" &&
      current.payment_id &&
      current.status !== "취소"
    ) {
      const refunded = await refundCardPayment(current.payment_id, current.status !== "결제대기");
      if (!refunded.ok) {
        return NextResponse.json({ error: refunded.error }, { status: refunded.status });
      }
    }
  }

  const { data, error } = await auth.supabase
    .from(resource)
    .update(body)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ data });
}

export async function DELETE(request: Request, context: Ctx) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) return crossSite;

  const { resource, id } = await context.params;
  if (!isAdminResource(resource)) {
    return NextResponse.json({ error: "지원하지 않는 리소스입니다." }, { status: 404 });
  }

  const auth = await requireStaff();
  if (auth.error) return auth.error;
  if (auth.demo || !auth.supabase) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const { error } = await auth.supabase.from(resource).delete().eq("id", id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
