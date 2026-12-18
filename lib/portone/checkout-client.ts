import type { PlacedOrder } from "@/lib/store/orders";

async function postPayment(path: string, paymentId: string) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paymentId }),
  });
  const payload = (await response.json().catch(() => null)) as {
    error?: string;
    order?: PlacedOrder;
    cancelled?: boolean;
  } | null;
  if (!response.ok) {
    throw new Error(payload?.error ?? "결제 처리에 실패했습니다.");
  }
  return payload;
}

export async function confirmCheckoutPayment(paymentId: string) {
  const payload = await postPayment("/api/payments/complete", paymentId);
  if (!payload?.order) throw new Error("결제 결과를 받지 못했습니다.");
  return payload.order;
}

/** 결제창을 닫은 경우 주문을 취소합니다. 이미 결제된 경우에는 완료된 주문을 돌려줍니다. */
export async function cancelCheckoutPayment(paymentId: string) {
  const payload = await postPayment("/api/payments/cancel", paymentId);
  return payload?.order ?? null;
}
