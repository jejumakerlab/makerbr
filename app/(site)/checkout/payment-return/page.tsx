import type { Metadata } from "next";
import { PaymentReturn } from "@/components/store/payment-return";

export const metadata: Metadata = {
  title: "결제 확인",
};

export default async function PaymentReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ paymentId?: string; code?: string; message?: string }>;
}) {
  const query = await searchParams;
  return (
    <PaymentReturn
      paymentId={query.paymentId ?? null}
      code={query.code ?? null}
      message={query.message ?? null}
    />
  );
}
