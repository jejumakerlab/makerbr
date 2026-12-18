"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useCart } from "@/components/store/cart-provider";
import { cancelCheckoutPayment, confirmCheckoutPayment } from "@/lib/portone/checkout-client";
import { LAST_ORDER_STORAGE_KEY } from "@/lib/store/orders";
import { cn } from "@/lib/utils";

export function PaymentReturn({
  paymentId,
  code,
  message,
}: {
  paymentId: string | null;
  code: string | null;
  message: string | null;
}) {
  const router = useRouter();
  const { clear } = useCart();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;

    async function finish() {
      if (!paymentId) {
        setError("결제 정보가 없습니다. 주문서에서 다시 시도해 주세요.");
        return;
      }

      try {
        const order = code
          ? await cancelCheckoutPayment(paymentId)
          : await confirmCheckoutPayment(paymentId);
        if (ignore) return;
        if (!order) {
          setError(message || "결제가 취소되었습니다. 장바구니에서 다시 주문해 주세요.");
          return;
        }
        sessionStorage.setItem(LAST_ORDER_STORAGE_KEY, JSON.stringify(order));
        clear();
        router.replace(`/checkout/success?no=${encodeURIComponent(order.order_number)}`);
      } catch (caught) {
        if (ignore) return;
        setError(caught instanceof Error ? caught.message : "결제 확인에 실패했습니다.");
      }
    }

    void finish();
    return () => {
      ignore = true;
    };
  }, [clear, code, message, paymentId, router]);

  return (
    <div className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      {error ? (
        <>
          <p className="text-lg font-semibold">결제를 마치지 못했습니다</p>
          <p className="text-muted-foreground mt-2 text-sm">{error}</p>
          <Link href="/checkout" className={cn(buttonVariants({ size: "xl" }), "mt-6")}>
            주문서로 돌아가기
          </Link>
        </>
      ) : (
        <>
          <LoaderCircle className="size-8 animate-spin text-[#0f4c3a]" aria-hidden="true" />
          <p className="mt-4 font-semibold">결제 결과를 확인하고 있습니다</p>
        </>
      )}
    </div>
  );
}
