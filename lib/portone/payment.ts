import { createAdminClient } from "@/lib/supabase/admin";
import type { PlacedOrder } from "@/lib/store/orders";
import type { DeliveryMethod, PaymentMethod } from "@/types/database";

const PAYMENT_ID = /^mb[0-9a-f]{32}$/;

const ORDER_COLUMNS =
  "id, user_id, order_number, buyer_name, payment_method, payment_id, delivery_method, items_total, shipping_fee, total_amount, status";

export function isCardPaymentId(value: string) {
  return PAYMENT_ID.test(value);
}

type PortOnePayment = {
  status?: string;
  currency?: string;
  amount?: { total?: number } | number;
  customData?: unknown;
};

type OrderRow = {
  id: string;
  user_id: string | null;
  order_number: string;
  buyer_name: string;
  payment_method: PaymentMethod;
  payment_id: string | null;
  delivery_method: DeliveryMethod;
  items_total: number;
  shipping_fee: number;
  total_amount: number;
  status: string;
};

export class PortOneTemporaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortOneTemporaryError";
  }
}

type Fail = { ok: false; error: string; status: number; retry?: boolean };
type ConfirmOk = { ok: true; order: PlacedOrder };
type CancelOk = { ok: true; cancelled: true } | ConfirmOk;

function placedOrder(order: OrderRow): PlacedOrder {
  return {
    id: order.id,
    order_number: order.order_number,
    items_total: order.items_total,
    shipping_fee: order.shipping_fee,
    total_amount: order.total_amount,
    payment_method: order.payment_method,
    delivery_method: order.delivery_method,
    buyer_name: order.buyer_name,
    depositor_name: null,
  };
}

function paymentTotal(payment: PortOnePayment) {
  if (typeof payment.amount === "number") return payment.amount;
  if (typeof payment.amount?.total === "number") return payment.amount.total;
  return null;
}

function schemaHint(error: { code?: string; message?: string }) {
  return (
    error.code === "42703" ||
    error.code === "23514" ||
    Boolean(error.message?.includes("payment_id") || error.message?.includes("paid_at"))
  );
}

async function fetchPortOnePayment(paymentId: string) {
  const secret = process.env.PORTONE_API_SECRET?.trim();
  if (!secret) throw new Error("포트원 API Secret이 없습니다.");

  let response: Response;
  try {
    response = await fetch(
      `https://api.portone.io/payments/${encodeURIComponent(paymentId)}`,
      {
        headers: { Authorization: `PortOne ${secret}` },
        cache: "no-store",
      },
    );
  } catch {
    throw new PortOneTemporaryError("포트원 결제 조회에 연결하지 못했습니다.");
  }

  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) {
    throw new Error("포트원 API Secret을 확인해 주세요.");
  }
  if (response.status >= 500) {
    throw new PortOneTemporaryError("포트원 결제 조회가 일시적으로 실패했습니다.");
  }
  if (!response.ok) throw new Error("결제 정보를 확인하지 못했습니다.");
  return (await response.json()) as PortOnePayment;
}

async function loadOrder(paymentId: string) {
  const admin = createAdminClient();
  if (!admin) {
    return {
      ok: false as const,
      error: "결제 확인용 서버 키가 없습니다. .env.local 의 SUPABASE_SERVICE_ROLE_KEY 를 저장해 주세요.",
      status: 500,
    };
  }

  const { data, error } = await admin
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq("payment_id", paymentId)
    .maybeSingle();

  if (error) {
    return {
      ok: false as const,
      error: schemaHint(error)
        ? "Supabase SQL Editor에서 supabase/card-payments.sql 을 실행한 뒤 다시 시도해 주세요."
        : "주문을 찾지 못했습니다.",
      status: schemaHint(error) ? 503 : 400,
    };
  }
  if (!data) {
    return { ok: false as const, error: "해당하는 주문이 없습니다.", status: 404 };
  }
  return { ok: true as const, admin, order: data as OrderRow };
}

function isPaid(payment: PortOnePayment | null) {
  return String(payment?.status ?? "").toUpperCase() === "PAID";
}

function customOrderId(customData: unknown) {
  if (!customData) return null;
  if (typeof customData === "string") {
    try {
      const parsed = JSON.parse(customData) as { orderId?: unknown };
      return typeof parsed.orderId === "string" ? parsed.orderId : customData;
    } catch {
      return customData;
    }
  }
  if (typeof customData === "object" && "orderId" in customData) {
    const orderId = customData.orderId;
    return typeof orderId === "string" ? orderId : null;
  }
  return null;
}

export async function confirmCardPayment(
  paymentId: string,
  ownerId: string | null,
): Promise<ConfirmOk | Fail> {
  const loaded = await loadOrder(paymentId);
  if (!loaded.ok) return loaded;
  const { admin, order } = loaded;

  if (ownerId && order.user_id !== ownerId) {
    return { ok: false, error: "본인 주문만 확인할 수 있습니다.", status: 403 };
  }
  if (order.payment_method !== "신용카드") {
    return { ok: false, error: "카드 주문이 아닙니다.", status: 400 };
  }
  if (order.status === "결제완료") return { ok: true, order: placedOrder(order) };
  if (order.status !== "결제대기") {
    return { ok: false, error: "이미 처리된 주문입니다.", status: 409 };
  }

  let payment: PortOnePayment | null;
  try {
    payment = await fetchPortOnePayment(paymentId);
  } catch (error) {
    if (error instanceof PortOneTemporaryError) {
      return { ok: false, error: error.message, status: 503, retry: true };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "결제 확인에 실패했습니다.",
      status: 502,
    };
  }

  if (!payment || !isPaid(payment)) {
    return { ok: false, error: "아직 결제가 완료되지 않았습니다.", status: 409 };
  }

  const total = paymentTotal(payment);
  if (payment.currency !== "KRW" || total !== order.total_amount) {
    console.error("[payments] 금액 불일치", {
      paymentId,
      expected: order.total_amount,
      received: total,
      currency: payment.currency,
    });
    return {
      ok: false,
      error: "결제 금액이 주문 금액과 다릅니다. 주문을 완료 처리하지 않았습니다.",
      status: 409,
    };
  }
  const linkedOrderId = customOrderId(payment.customData);
  if (linkedOrderId && linkedOrderId !== order.id) {
    console.error("[payments] 주문 식별자 불일치", { paymentId });
    return { ok: false, error: "결제 정보가 주문과 일치하지 않습니다.", status: 409 };
  }

  const { data: updated, error } = await admin
    .from("orders")
    .update({ status: "결제완료", paid_at: new Date().toISOString() })
    .eq("id", order.id)
    .eq("status", "결제대기")
    .select(ORDER_COLUMNS)
    .maybeSingle();

  if (error) {
    return { ok: false, error: "결제 완료 처리에 실패했습니다.", status: 500, retry: true };
  }
  if (updated) return { ok: true, order: placedOrder(updated as OrderRow) };

  const again = await loadOrder(paymentId);
  if (again.ok && again.order.status === "결제완료") {
    return { ok: true, order: placedOrder(again.order) };
  }
  return { ok: false, error: "결제 상태를 바꾸지 못했습니다.", status: 409 };
}

async function markCancelled(order: OrderRow) {
  const loaded = await loadOrder(order.payment_id ?? "");
  if (!loaded.ok) return loaded;
  const { error } = await loaded.admin
    .from("orders")
    .update({ status: "취소" })
    .eq("id", order.id)
    .eq("status", "결제대기");
  if (error) return { ok: false as const, error: "주문을 취소하지 못했습니다.", status: 500 };
  return { ok: true as const, cancelled: true as const };
}

export async function cancelUnpaidCardOrder(
  paymentId: string,
  ownerId: string,
): Promise<CancelOk | Fail> {
  const loaded = await loadOrder(paymentId);
  if (!loaded.ok) return loaded;
  const { order } = loaded;

  if (order.user_id !== ownerId) {
    return { ok: false, error: "본인 주문만 취소할 수 있습니다.", status: 403 };
  }
  if (order.status === "취소") return { ok: true, cancelled: true };
  if (order.status === "결제완료") return { ok: true, order: placedOrder(order) };
  if (order.status !== "결제대기" || order.payment_method !== "신용카드") {
    return { ok: false, error: "취소할 수 없는 주문입니다.", status: 409 };
  }

  try {
    const payment = await fetchPortOnePayment(paymentId);
    if (isPaid(payment)) return confirmCardPayment(paymentId, ownerId);
  } catch (error) {
    if (error instanceof PortOneTemporaryError) {
      return { ok: false, error: error.message, status: 503, retry: true };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "결제 상태를 확인하지 못했습니다.",
      status: 502,
    };
  }

  return markCancelled(order);
}

function portoneSecret() {
  const secret = process.env.PORTONE_API_SECRET?.trim();
  if (!secret) throw new Error("포트원 API Secret이 없습니다.");
  return secret;
}

/**
 * 카드 결제를 전액 취소합니다.
 * mustRefund가 참이면 포트원에서 취소가 확인되기 전에는 성공으로 보지 않습니다.
 */
export async function refundCardPayment(
  paymentId: string,
  mustRefund: boolean,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  let payment: PortOnePayment | null;
  try {
    payment = await fetchPortOnePayment(paymentId);
  } catch (error) {
    if (error instanceof PortOneTemporaryError) {
      return { ok: false, error: error.message, status: 503 };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "결제 상태를 확인하지 못했습니다.",
      status: 502,
    };
  }

  const current = String(payment?.status ?? "").toUpperCase();
  if (current === "CANCELLED") return { ok: true };
  if (current !== "PAID" && current !== "PARTIAL_CANCELLED") {
    if (!mustRefund) return { ok: true };
    return {
      ok: false,
      error: "카드 결제가 완료 상태가 아니라 취소하지 않았습니다. 주문 상태는 바꾸지 않았습니다.",
      status: 409,
    };
  }

  let response: Response;
  try {
    response = await fetch(
      `https://api.portone.io/payments/${encodeURIComponent(paymentId)}/cancel`,
      {
        method: "POST",
        headers: {
          Authorization: `PortOne ${portoneSecret()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "관리자 주문 취소" }),
        cache: "no-store",
      },
    );
  } catch {
    return { ok: false, error: "카드 결제 취소에 연결하지 못했습니다.", status: 503 };
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    console.error("[payments] 카드 취소 실패", { paymentId, status: response.status });
    return {
      ok: false,
      error: body?.message || "카드 결제를 취소하지 못했습니다. 주문 상태는 바꾸지 않았습니다.",
      status: response.status >= 500 ? 503 : 502,
    };
  }

  try {
    const confirmed = await fetchPortOnePayment(paymentId);
    const next = String(confirmed?.status ?? "").toUpperCase();
    if (next === "CANCELLED") return { ok: true };
  } catch (error) {
    if (error instanceof PortOneTemporaryError) {
      return { ok: false, error: error.message, status: 503 };
    }
  }

  return {
    ok: false,
    error: "카드 취소가 아직 확인되지 않았습니다. 잠시 후 다시 시도해 주세요.",
    status: 503,
  };
}

/** 브라우저가 닫혀도 포트원이 실패·취소를 알려 주면 재고를 되돌립니다. */
export async function releaseAbandonedCardOrder(paymentId: string): Promise<CancelOk | Fail> {
  const loaded = await loadOrder(paymentId);
  if (!loaded.ok) return loaded;
  const { order } = loaded;
  if (order.status === "취소") return { ok: true, cancelled: true };
  if (order.status === "결제완료") return { ok: true, order: placedOrder(order) };
  if (order.status !== "결제대기") {
    return { ok: false, error: "처리할 주문이 없습니다.", status: 409 };
  }

  try {
    const payment = await fetchPortOnePayment(paymentId);
    if (isPaid(payment)) return confirmCardPayment(paymentId, null);
  } catch (error) {
    if (error instanceof PortOneTemporaryError) {
      return { ok: false, error: error.message, status: 503, retry: true };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "결제 상태를 확인하지 못했습니다.",
      status: 502,
    };
  }

  return markCancelled(order);
}
