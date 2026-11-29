import { NextResponse } from "next/server";
import { reconcileOrderPayment } from "@/lib/razorpayReconcile";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const ip = getClientIp(request);
  const { allowed } = checkRateLimit(ip, 20, 60_000);
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait before trying again." },
      { status: 429 }
    );
  }

  const { id } = await context.params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
  }

  const result = await reconcileOrderPayment(id);
  return NextResponse.json(result);
}
