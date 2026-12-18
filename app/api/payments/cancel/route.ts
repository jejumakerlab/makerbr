import { NextResponse } from "next/server";
import { requireCompleteMember } from "@/lib/auth/member";
import { rejectCrossSite } from "@/lib/auth/request-guard";
import { cancelUnpaidCardOrder, isCardPaymentId } from "@/lib/portone/payment";

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) return crossSite;

  const body = (await request.json().catch(() => null)) as { paymentId?: unknown } | null;
  const paymentId = typeof body?.paymentId === "string" ? body.paymentId : "";
  if (!isCardPaymentId(paymentId)) {
    return NextResponse.json({ error: "결제 정보를 확인해 주세요." }, { status: 400 });
  }

  const member = await requireCompleteMember();
  if (member.error) return member.error;
  if (!member.auth.user) {
    return NextResponse.json({ error: "로그인한 회원만 이용할 수 있습니다." }, { status: 401 });
  }

  const result = await cancelUnpaidCardOrder(paymentId, member.auth.user.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  if ("order" in result) return NextResponse.json({ order: result.order });
  return NextResponse.json({ cancelled: true });
}
