import { createClient } from "@supabase/supabase-js";
import { recordPromoRedemption } from "@/lib/promoEngine";

export interface ReconcileResult {
  reconciled: boolean;
  paymentStatus: string;
  razorpayPaymentId?: string | null;
  reason?: string;
}

/**
 * Shared atomic helper to mark an order as paid via process_order_payment RPC,
 * with a resilient fallback if the RPC is unavailable.
 */
export async function markOrderPaid(
  supabase: any,
  order: {
    id: string;
    promo_code_snapshot?: string | null;
    discount_amount?: number | null;
    user_id?: string | null;
  },
  razorpayPaymentId: string | null,
  razorpayOrderId?: string | null
): Promise<{ ok: boolean; status: string; error?: string }> {
  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    "process_order_payment",
    {
      p_order_id: order.id,
      p_razorpay_payment_id: razorpayPaymentId,
      p_order_status: "new",
    }
  );

  if (rpcError) {
    console.warn("[markOrderPaid] process_order_payment RPC error, using fallback:", rpcError.message);
  } else if (rpcResult) {
    if (rpcResult.status === "already_processed") {
      return { ok: true, status: "already_processed" };
    }
    if (!rpcResult.success && rpcResult.error === "insufficient_stock") {
      return {
        ok: false,
        status: "insufficient_stock",
        error: `Insufficient stock for ${rpcResult.product_name}.`,
      };
    }

    if (order.promo_code_snapshot && Number(order.discount_amount) > 0) {
      await recordPromoRedemption(supabase, {
        orderId: order.id,
        promoCode: order.promo_code_snapshot,
        userId: order.user_id ?? null,
        discountAmount: Number(order.discount_amount),
      }).catch((err) => console.warn("[markOrderPaid] promo redemption failed:", err));
    }

    return { ok: true, status: "paid" };
  }

  // Fallback for environments without RPC or when RPC errored
  const updatePayload: Record<string, unknown> = {
    payment_status: "paid",
    razorpay_payment_id: razorpayPaymentId,
    order_status: "new",
  };
  if (razorpayOrderId) {
    updatePayload.razorpay_order_id = razorpayOrderId;
  }

  const { data: updatedRows, error: updateError } = await supabase
    .from("orders")
    .update(updatePayload)
    .eq("id", order.id)
    .in("payment_status", ["pending", "failed"])
    .select("id");

  if (updateError) {
    console.error("[markOrderPaid] DB fallback update error:", updateError.message);
    return { ok: false, status: "db_error", error: updateError.message };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { ok: true, status: "already_processed" };
  }

  if (order.promo_code_snapshot && Number(order.discount_amount) > 0) {
    await recordPromoRedemption(supabase, {
      orderId: order.id,
      promoCode: order.promo_code_snapshot,
      userId: order.user_id ?? null,
      discountAmount: Number(order.discount_amount),
    }).catch((err) => console.warn("[markOrderPaid] promo redemption failed:", err));
  }

  return { ok: true, status: "paid" };
}

/**
 * Queries Razorpay Orders API for captured payments on a given DB order.
 * If Razorpay shows a captured payment while DB is still pending/failed,
 * reconciles the DB order to "paid" idempotently.
 */
export async function reconcileOrderPayment(orderId: string): Promise<ReconcileResult> {
  const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!keyId || !keySecret || !supabaseUrl || !serviceRoleKey) {
    return { reconciled: false, paymentStatus: "pending", reason: "missing_env" };
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: order, error: fetchError } = await supabase
    .from("orders")
    .select("id, payment_status, razorpay_order_id, razorpay_payment_id, promo_code_snapshot, discount_amount, user_id")
    .eq("id", orderId)
    .maybeSingle();

  if (fetchError || !order) {
    return { reconciled: false, paymentStatus: "unknown", reason: "order_not_found" };
  }

  if (order.payment_status === "paid") {
    return {
      reconciled: false,
      paymentStatus: "paid",
      razorpayPaymentId: order.razorpay_payment_id,
      reason: "already_paid",
    };
  }

  if (!order.razorpay_order_id) {
    return {
      reconciled: false,
      paymentStatus: order.payment_status,
      reason: "no_razorpay_order_id",
    };
  }

  try {
    const res = await fetch(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(order.razorpay_order_id)}/payments`,
      {
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      return {
        reconciled: false,
        paymentStatus: order.payment_status,
        reason: `razorpay_http_${res.status}`,
      };
    }

    const data = await res.json();
    const payments: Array<{ id: string; status: string }> = Array.isArray(data?.items)
      ? data.items
      : [];

    const captured = payments.find((p) => p.status === "captured");
    if (!captured) {
      return {
        reconciled: false,
        paymentStatus: order.payment_status,
        reason: "no_captured_payment",
      };
    }

    const result = await markOrderPaid(supabase, order, captured.id, order.razorpay_order_id);
    if (!result.ok && result.status === "insufficient_stock") {
      return {
        reconciled: true,
        paymentStatus: "paid_stock_exhausted",
        razorpayPaymentId: captured.id,
        reason: result.error,
      };
    }

    if (!result.ok) {
      return {
        reconciled: false,
        paymentStatus: order.payment_status,
        reason: result.error,
      };
    }

    return {
      reconciled: true,
      paymentStatus: "paid",
      razorpayPaymentId: captured.id,
    };
  } catch (err) {
    console.error("[reconcileOrderPayment] Error querying Razorpay:", err);
    return {
      reconciled: false,
      paymentStatus: order.payment_status,
      reason: "network_error",
    };
  }
}
