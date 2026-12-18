import { NextResponse } from "next/server";
import {
  confirmCardPayment,
  isCardPaymentId,
  releaseAbandonedCardOrder,
} from "@/lib/portone/payment";

function readPaymentId(body: unknown) {
  if (!body || typeof body !== "object") return "";
  const record = body as {
    paymentId?: unknown;
    payment_id?: unknown;
    data?: { paymentId?: unknown; payment_id?: unknown };
  };
  const candidates = [
    record.data?.paymentId,
    record.data?.payment_id,
    record.paymentId,
    record.payment_id,
  ];
  const found = candidates.find((value) => typeof value === "string");
  return typeof found === "string" ? found : "";
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { type?: unknown } | null;
  const paymentId = readPaymentId(body);
  if (!isCardPaymentId(paymentId)) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const type = typeof body?.type === "string" ? body.type : "";
  const failed = /fail|cancel/i.test(type);
  const paid = !type || /paid/i.test(type);
  if (!paid && !failed) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const result = failed
    ? await releaseAbandonedCardOrder(paymentId)
    : await confirmCardPayment(paymentId, null);

  if (!result.ok && result.retry) {
    return NextResponse.json({ error: result.error }, { status: 503 });
  }
  return NextResponse.json({ ok: result.ok });
}
