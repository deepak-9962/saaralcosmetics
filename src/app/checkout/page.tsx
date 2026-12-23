"use client";

import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import TopNavBar from "@/components/layout/TopNavBar";
import Footer from "@/components/layout/Footer";
import GradientBackground from "@/components/layout/GradientBackground";
import { useCart } from "@/lib/cart";
import { useAuth } from "@/lib/auth";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { createOrder, getActiveProductIds } from "@/lib/supabase/data";
import { INDIAN_STATES, StoreSettings } from "@/lib/types";
import { formatPrice } from "@/lib/utils";
import {
  calculateShippingCharge,
  getFreeShippingThreshold,
  isTamilNadu,
  getStateFromPincode,
} from "@/lib/shipping";
import ProductImage from "@/components/product/ProductImage";

export default function CheckoutPage() {
  const { items, total, clearCart, removeItem, appliedPromo, removePromo, applyPromo, isValidatingPromo, discountedTotal } = useCart();
  const { user, profile } = useAuth();
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const validatedRef = useRef(false);

  const checkoutMode = process.env.NEXT_PUBLIC_CHECKOUT_MODE || "live";
  const betaPasskey = process.env.NEXT_PUBLIC_CHECKOUT_BETA_PASSKEY || "";

  const [isBetaAuthorized, setIsBetaAuthorized] = useState<boolean>(false);
  const [passkeyInput, setPasskeyInput] = useState<string>("");
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);

  useEffect(() => {
    fetch("/api/store-settings", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data && typeof data.payments_enabled === "boolean") {
          setStoreSettings(data);
        }
      })
      .catch(() => {});
  }, []);

  // Pre-flight validate purchase limits for current cart & customer
  useEffect(() => {
    if (items.length === 0) {
      setLimitError(null);
      return;
    }
    let cancelled = false;

    fetch("/api/purchase-limits/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
        userId: user?.id ?? null,
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) {
          if (!data.valid) {
            setLimitError(data.errors?.[0] || "Purchase limit exceeded for items in your cart.");
          } else {
            setLimitError(null);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [items, user?.id]);

  const isPaymentsPaused = storeSettings !== null && !storeSettings.payments_enabled;

  const getWhatsAppOrderUrl = () => {
    const lines = items.map(
      (item) =>
        `• ${item.name}${item.variant_name ? ` (${item.variant_name})` : ""} x ${item.quantity} = ${formatPrice(item.price * item.quantity)}`
    );
    const addressStr = formData.name
      ? `\n*Deliver to:*\n${formData.name}\n${formData.phone}\n${formData.address1}${formData.address2 ? `, ${formData.address2}` : ""}\n${formData.city}, ${formData.state} - ${formData.pincode}`
      : "";
    const text = `Hi Saaral Cosmetics! I would like to order:\n\n${lines.join("\n")}\n\n*Total Amount:* ${formatPrice(grandTotal)}${addressStr}\n\nPlease help me complete this order!`;
    return `https://wa.me/918428251423?text=${encodeURIComponent(text)}`;
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const auth = localStorage.getItem("checkout_beta_authorized");
      if (auth === "true") {
        setIsBetaAuthorized(true);
      }
      setIsCheckingAuth(false);
    }
  }, []);

  const handleBetaUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyError(null);

    if (passkeyInput.trim() === betaPasskey) {
      localStorage.setItem("checkout_beta_authorized", "true");
      setIsBetaAuthorized(true);
      toast.success("Beta access unlocked! You can now proceed to checkout.", { icon: "🔑" });
    } else {
      setPasskeyError("Invalid passkey. Access restricted.");
      toast.error("Invalid passkey", { icon: "🔒" });
    }
  };

  // Validate cart on mount — remove any items that have since been deactivated
  useEffect(() => {
    if (validatedRef.current || items.length === 0) return;
    validatedRef.current = true;
    const productIds = items.map((i) => i.product_id);
    getActiveProductIds(productIds)
      .then((activeIds) => {
        items.forEach((item) => {
          if (!activeIds.has(item.product_id)) {
            removeItem(item.product_id);
            toast.error(`"${item.name}" is no longer available and was removed.`, { duration: 5000, icon: "🚫" });
          }
        });
      })
      .catch(() => { /* silently ignore network errors */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);
  const [formData, setFormData] = useState({
    name: "",
    phone: "",
    email: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    pincode: "",
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [autoDetectedState, setAutoDetectedState] = useState<string | null>(null);

  // Prefill authenticated customer details if available
  useEffect(() => {
    if (user || profile) {
      setFormData((prev) => ({
        ...prev,
        name: prev.name || profile?.full_name || "",
        phone: prev.phone || profile?.phone || "",
        email: prev.email || user?.email || "",
      }));
    }
  }, [user, profile]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    if (name === "pincode") {
      const cleanPin = value.replace(/\D/g, "").slice(0, 6);
      const detected = cleanPin.length === 6 ? getStateFromPincode(cleanPin) : null;
      setFormData((prev) => ({
        ...prev,
        pincode: cleanPin,
        state: detected ? detected : prev.state,
      }));
      if (detected) {
        setAutoDetectedState(detected);
        setTouched((prev) => ({ ...prev, state: true, pincode: true }));
      } else {
        setAutoDetectedState(null);
      }
      return;
    }
    if (name === "state") {
      setAutoDetectedState(null);
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleBlur = (
    e: React.FocusEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    setTouched((prev) => ({ ...prev, [e.target.name]: true }));
  };

  const isFieldValid = (name: keyof typeof formData) => {
    const value = formData[name].trim();
    if (!value) return false;
    if (name === "phone") return /^[0-9]{10}$/.test(value);
    if (name === "pincode") return /^[0-9]{6}$/.test(value);
    return true;
  };

  const renderInput = ({
    name,
    label,
    type = "text",
    required = false,
    pattern,
  }: {
    name: keyof typeof formData;
    label: string;
    type?: string;
    required?: boolean;
    pattern?: string;
  }) => {
    const valid = required && touched[name] && isFieldValid(name);
    return (
      <div className="floating-label-group">
        <input
          type={type}
          name={name}
          required={required}
          value={formData[name]}
          onChange={handleChange}
          onBlur={handleBlur}
          placeholder=" "
          pattern={pattern}
          className="floating-label-field"
        />
        <label>{label}</label>
        {valid && (
          <span className="material-symbols-outlined text-green-500 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none">
            check_circle
          </span>
        )}
      </div>
    );
  };

  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if ((window as any).Razorpay) {
        resolve(true);
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (isPaymentsPaused) {
      setSubmitError(storeSettings?.payments_disabled_message || "Online payments are currently paused. Please order via WhatsApp.");
      return;
    }

    if (checkoutMode === "disabled") {
      setSubmitError("Online checkout is temporarily paused.");
      return;
    }

    if (checkoutMode === "beta" && !isBetaAuthorized && localStorage.getItem("checkout_beta_authorized") !== "true") {
      setSubmitError("Unauthorized to place beta orders. Please unlock checkout first.");
      return;
    }

    try {
      setIsSubmitting(true);

      // Re-validate all cart items right before placing the order
      const productIds = items.map((i) => i.product_id);
      const activeIds = await getActiveProductIds(productIds);
      const unavailableItems = items.filter((i) => !activeIds.has(i.product_id));

      if (unavailableItems.length > 0) {
        unavailableItems.forEach((item) => {
          removeItem(item.product_id);
          toast.error(`"${item.name}" is no longer available and was removed.`, { duration: 5000, icon: "🚫" });
        });
        setSubmitError("Some items in your cart are no longer available and have been removed. Please review your cart before proceeding.");
        setIsSubmitting(false);
        return;
      }

      // 0.5 Re-validate promo code server-side before creating the order
      if (appliedPromo) {
        const promoRes = await fetch("/api/promo/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code: appliedPromo.code,
            cartItems: items,
            subtotal: total,
            userId: user?.id ?? null,
            customerPhone: formData.phone,
          }),
        });
        const promoResult = await promoRes.json();
        if (!promoResult.valid) {
          removePromo();
          toast.error(
            `Promo code ${appliedPromo.code} is no longer valid: ${promoResult.reason ?? "Code removed."}`,
            { duration: 5000 }
          );
          setSubmitError(
            `Your promo code (${appliedPromo.code}) is no longer valid: ${promoResult.reason ?? ""} Please review your order and try again.`
          );
          setIsSubmitting(false);
          return;
        }
      }

      // 0.6 Re-validate purchase limits server-side before creating the order
      const limitsRes = await fetch("/api/purchase-limits/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
          userId: user?.id ?? null,
        }),
      });
      const limitsData = await limitsRes.json();
      if (!limitsData.valid) {
        const errorMsg = limitsData.errors?.[0] || "Purchase limit exceeded for one or more items in your cart.";
        toast.error(errorMsg, { duration: 6000 });
        setSubmitError(errorMsg);
        setLimitError(errorMsg);
        setIsSubmitting(false);
        return;
      }

      // 1. Create order server-side (server verifies stock, fetches real DB prices, computes totals)
      const session = (await (getSupabaseBrowserClient().auth.getSession())).data.session;
      const orderCreateRes = await fetch("/api/orders/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          items: items.map((i) => ({
            productId: i.product_id,
            quantity: i.quantity,
            variant_name: i.variant_name,
          })),
          customer: {
            name: formData.name.trim(),
            phone: formData.phone.trim(),
            email: formData.email.trim() || null,
            address1: formData.address1.trim(),
            address2: formData.address2.trim() || null,
            city: formData.city.trim(),
            state: formData.state.trim(),
            pincode: formData.pincode.trim(),
          },
          promoCode: appliedPromo?.code ?? null,
          passkey: betaPasskey.trim() || null,
        }),
      });

      const orderCreateData = await orderCreateRes.json();
      if (!orderCreateRes.ok || !orderCreateData.success) {
        throw new Error(orderCreateData.error || "Failed to create order.");
      }

      const order = { id: orderCreateData.orderId, total: orderCreateData.total };

      // 2. Dynamically load the Razorpay checkout script
      const isScriptLoaded = await loadRazorpayScript();
      if (!isScriptLoaded) {
        setSubmitError("Failed to load Razorpay SDK. Please check your internet connection.");
        setIsSubmitting(false);
        return;
      }

      // 3. Request Razorpay order generation from API route
      const razorpayOrderResponse = await fetch("/api/create-razorpay-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
        }),
      });

      if (!razorpayOrderResponse.ok) {
        const errorData = await razorpayOrderResponse.json();
        throw new Error(errorData.error || "Failed to initiate Razorpay order.");
      }

      const { razorpayOrderId, amount: razorpayAmount, keyId: serverKeyId } = await razorpayOrderResponse.json();

      // 4. Trigger the custom-styled Razorpay modal
      // IMPORTANT: Use the server-verified amount from the DB (includes promo discount + shipping),
      // NOT the client-side grandTotal, to prevent showing the wrong price in the payment modal.
      const options = {
        key: serverKeyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "",
        amount: razorpayAmount ?? Math.round(order.total * 100),
        currency: "INR",
        name: "Saaral Cosmetics",
        description: "Pure. Natural. Luxury Skincare.",
        image: "/images/logo.png",
        order_id: razorpayOrderId,
        handler: async function (response: any) {
          try {
            setIsSubmitting(true);
            setSubmitError("Verifying payment...");

            // 5. Send transaction details for cryptographic verification (with retry for mobile/UPI network blips)
            let verified = false;
            let lastErrorMsg = "Payment signature verification failed.";

            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                const verificationResponse = await fetch("/api/verify-payment", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    orderId: order.id,
                    razorpay_payment_id: response.razorpay_payment_id,
                    razorpay_order_id: response.razorpay_order_id,
                    razorpay_signature: response.razorpay_signature,
                  }),
                });

                if (verificationResponse.ok) {
                  verified = true;
                  break;
                }

                const errorData = await verificationResponse.json().catch(() => ({}));
                lastErrorMsg = errorData.error || lastErrorMsg;

                // Only retry on 5xx server/gateway errors
                if (verificationResponse.status < 500) {
                  break;
                }
              } catch (netErr) {
                lastErrorMsg = netErr instanceof Error ? netErr.message : lastErrorMsg;
              }

              if (attempt < 2) {
                await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
              }
            }

            // Fallback: query Razorpay directly via reconcile endpoint if verify-payment failed
            if (!verified) {
              const reconcileRes = await fetch(`/api/orders/${order.id}/reconcile-payment`, {
                method: "POST",
              }).catch(() => null);
              const reconcileData = reconcileRes ? await reconcileRes.json().catch(() => null) : null;
              if (reconcileData?.paymentStatus === "paid") {
                verified = true;
              }
            }

            if (!verified) {
              throw new Error(lastErrorMsg);
            }

            clearCart();

            // Fire-and-forget promo redemption — don't block navigation
            if (appliedPromo) {
              fetch("/api/promo/redeem", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  orderId: order.id,
                  code: appliedPromo.code,
                  cartItems: items,
                  subtotal: total,
                }),
              }).catch((err) => console.warn("[checkout] promo/redeem failed:", err));
            }

            toast.success("Payment completed successfully!");
            router.push(`/order-confirmation/${order.id}`);
          } catch (verifyError) {
            setSubmitError(verifyError instanceof Error ? verifyError.message : "Payment verification failed.");
            setIsSubmitting(false);
          }
        },
        prefill: {
          name: formData.name.trim(),
          email: formData.email.trim() || undefined,
          contact: formData.phone.trim(),
        },
        theme: {
          color: "#9D4D6E", // Premium brand primary color
        },
        modal: {
          ondismiss: function () {
            toast.error("Payment checkout cancelled.");
            setIsSubmitting(false);
          },
        },
      };

      const razorpayInstance = new (window as any).Razorpay(options);
      razorpayInstance.open();

    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to place order.");
      setIsSubmitting(false);
    }
  };

  const isFreeShippingPromo = appliedPromo?.discount_type === "free_shipping";
  const shippingCharge = calculateShippingCharge(discountedTotal, formData.state, isFreeShippingPromo, formData.pincode);
  const grandTotal = discountedTotal + shippingCharge;
  const shippingThreshold = getFreeShippingThreshold(formData.state, formData.pincode);
  const isTN = isTamilNadu(formData.state, formData.pincode);

  // Tri-state checkout gating UI
  if (checkoutMode === "disabled") {
    return (
      <div className="min-h-[100dvh] flex flex-col justify-between">
        <GradientBackground />
        <TopNavBar />
        <main className="flex-grow flex items-center justify-center py-20 px-[var(--spacing-margin-mobile)] md:px-[var(--spacing-margin-desktop)] relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-[580px] bg-surface/80 backdrop-blur-md border border-outline-variant/60 rounded-3xl p-8 md:p-12 custom-shadow flex flex-col items-center text-center gap-6"
          >
            {/* Elegant Luxury-styled Badge/Icon */}
            <div className="w-20 h-20 rounded-full bg-primary/5 flex items-center justify-center border border-primary/20 shadow-[0_0_20px_rgba(157,77,110,0.1)]">
              <span className="material-symbols-outlined text-[36px] text-primary">
                payments
              </span>
            </div>
            <h1 className="font-display text-[28px] md:text-[36px] leading-[1.3] text-on-surface font-semibold tracking-wide">
              Perfecting Your Experience
            </h1>
            <div className="w-12 h-0.5 bg-primary/40 rounded-full" />
            <p className="font-body text-[15px] md:text-[16px] leading-[1.7] text-on-surface-variant max-w-[440px]">
              We are currently integrating our secure, high-end online payment gateway to ensure you receive a flawless checkout experience.
            </p>
            <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant/80 italic">
              Saaral Cosmetics will begin accepting online orders very soon. Thank you for your patience!
            </p>
            <div className="flex flex-col sm:flex-row gap-4 w-full mt-4">
              <Link
                href="/cart"
                className="flex-1 py-3.5 px-6 border border-outline-variant rounded-xl font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant hover:text-on-surface hover:border-on-surface transition-all duration-200 text-center"
              >
                Back to Cart
              </Link>
              <Link
                href="/products"
                className="flex-1 py-3.5 px-6 bg-primary text-on-primary rounded-xl font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium hover:bg-[#9d4d6e] active:scale-95 transition-all duration-200 text-center"
              >
                Browse Products
              </Link>
            </div>
          </motion.div>
        </main>
        <Footer />
      </div>
    );
  }

  if (checkoutMode === "beta" && !isBetaAuthorized) {
    if (isCheckingAuth) {
      return (
        <div className="min-h-[100dvh] flex flex-col justify-between">
          <GradientBackground />
          <TopNavBar />
          <main className="flex-grow flex items-center justify-center">
            <span className="material-symbols-outlined text-[48px] animate-spin text-primary">
              progress_activity
            </span>
          </main>
          <Footer />
        </div>
      );
    }

    return (
      <div className="min-h-[100dvh] flex flex-col justify-between">
        <GradientBackground />
        <TopNavBar />
        <main className="flex-grow flex items-center justify-center py-20 px-[var(--spacing-margin-mobile)] md:px-[var(--spacing-margin-desktop)] relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-[480px] bg-surface/85 backdrop-blur-md border border-outline-variant/60 rounded-3xl p-8 md:p-10 custom-shadow flex flex-col items-center text-center gap-6"
          >
            <div className="w-16 h-16 rounded-full bg-primary/5 flex items-center justify-center border border-primary/20">
              <span className="material-symbols-outlined text-[28px] text-primary">
                lock
              </span>
            </div>
            <div>
              <h1 className="font-display text-[26px] md:text-[30px] leading-[1.3] text-on-surface font-semibold tracking-wide">
                Private Beta Checkout
              </h1>
              <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant mt-2">
                Checkout is currently in private testing. Please enter your secure passkey to unlock checkout.
              </p>
            </div>

            <form onSubmit={handleBetaUnlock} className="w-full space-y-4">
              <div className="floating-label-group">
                <input
                  type="password"
                  name="passkey"
                  required
                  value={passkeyInput}
                  onChange={(e) => setPasskeyInput(e.target.value)}
                  placeholder=" "
                  className="floating-label-field"
                  autoFocus
                />
                <label>Enter Passkey *</label>
              </div>

              {passkeyError && (
                <p className="font-body text-[13px] text-error text-left pl-1">
                  {passkeyError}
                </p>
              )}

              <button
                type="submit"
                className="w-full py-4 bg-primary text-on-primary font-body text-[14px] leading-[1.0] tracking-[0.1em] font-medium rounded-xl hover:bg-[#9d4d6e] active:scale-95 transition-all duration-200 flex justify-center items-center gap-2 custom-shadow"
              >
                <span className="material-symbols-outlined text-[18px]">key</span>
                Unlock Checkout
              </button>
            </form>

            <Link
              href="/cart"
              className="font-body text-[13px] leading-[1.6] text-on-surface-variant hover:text-on-surface underline underline-offset-4 decoration-outline-variant transition-all duration-200"
            >
              Return to Cart
            </Link>
          </motion.div>
        </main>
        <Footer />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="min-h-[100dvh] flex flex-col">
        <GradientBackground />
        <TopNavBar />
        <main className="flex-grow flex flex-col items-center justify-center gap-6 py-24">
          <span className="material-symbols-outlined text-6xl text-outline-variant">
            shopping_cart
          </span>
          <p className="px-6 text-center font-body text-[16px] md:text-[18px] leading-[1.6] text-on-surface-variant">
            Your cart is empty. Add items before checkout.
          </p>
          <Link
            href="/products"
            className="bg-primary text-on-primary px-8 py-3 rounded-full font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium hover:bg-[#9d4d6e] active:scale-95 transition-all duration-200"
          >
            Browse Products
          </Link>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col">
      <GradientBackground />
      <TopNavBar />

      <main className="flex-grow w-full max-w-[var(--spacing-container-max)] mx-auto px-[var(--spacing-margin-mobile)] md:px-[var(--spacing-margin-desktop)] py-10 md:py-[var(--spacing-stack-lg)]">
        <motion.h1
          className="font-display text-[32px] md:text-[48px] leading-[1.2] text-on-surface mb-[var(--spacing-stack-lg)]"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          Checkout
        </motion.h1>

        {isPaymentsPaused && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8 p-5 rounded-2xl bg-amber-50 border border-amber-300 ring-1 ring-amber-400/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-[24px] text-amber-700 mt-0.5 shrink-0">pause_circle</span>
              <div>
                <p className="font-display text-[16px] font-semibold text-amber-950">
                  Online Payments Temporarily Paused
                </p>
                <p className="font-body text-[13px] text-amber-900 mt-0.5 leading-relaxed">
                  {storeSettings?.payments_disabled_message || "Online checkout is temporarily paused for maintenance. You can place your order directly via WhatsApp!"}
                </p>
              </div>
            </div>
            <a
              href={getWhatsAppOrderUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-body text-[13px] font-semibold flex items-center gap-2 shadow-sm shrink-0 whitespace-nowrap active:scale-95 transition-all"
            >
              <span className="material-symbols-outlined text-[18px]">chat</span>
              Order via WhatsApp
            </a>
          </motion.div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-[var(--spacing-stack-lg)] items-start">
            {/* Form Fields */}
            <motion.div
              className="order-2 lg:order-1 lg:col-span-7 flex flex-col gap-[var(--spacing-stack-md)]"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.1 }}
            >
              {/* Contact Info */}
              <section className="bg-surface p-5 md:p-8 rounded-xl border border-outline-variant/50 custom-shadow">
                <h2 className="font-display text-[24px] leading-[1.4] text-on-surface mb-6 pb-4 border-b border-outline-variant/30">
                  Contact Information
                </h2>
                <div className="space-y-5">
                  {renderInput({ name: "name", label: "Full Name *", required: true })}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {renderInput({ name: "phone", label: "Phone Number *", type: "tel", required: true, pattern: "[0-9]{10}" })}
                    {renderInput({ name: "email", label: "Email (Optional)", type: "email" })}
                  </div>
                </div>
              </section>

              {/* Shipping Address */}
              <section className="bg-surface p-5 md:p-8 rounded-xl border border-outline-variant/50 custom-shadow">
                <h2 className="font-display text-[24px] leading-[1.4] text-on-surface mb-6 pb-4 border-b border-outline-variant/30">
                  Shipping Address
                </h2>
                <div className="space-y-5">
                  {renderInput({ name: "address1", label: "Address Line 1 *", required: true })}
                  {renderInput({ name: "address2", label: "Address Line 2" })}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {renderInput({ name: "city", label: "City *", required: true })}
                    <div className="floating-label-group">
                        <select
                          name="state"
                          required
                          value={formData.state}
                          onChange={handleChange}
                          onBlur={handleBlur}
                          className={`floating-label-field appearance-none ${formData.state ? "has-value" : ""}`}
                        >
                          <option value="">Select</option>
                          {INDIAN_STATES.map((state) => (
                            <option key={state} value={state}>
                              {state}
                            </option>
                          ))}
                        </select>
                        <label>State *</label>
                        <span className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-outline-variant pointer-events-none">
                          expand_more
                        </span>
                        {touched.state && isFieldValid("state") && (
                          <span className="material-symbols-outlined text-green-500 absolute right-11 top-1/2 -translate-y-1/2 pointer-events-none">
                            check_circle
                          </span>
                        )}
                    </div>
                    {renderInput({ name: "pincode", label: "Pincode *", required: true, pattern: "[0-9]{6}" })}
                  </div>
                  {autoDetectedState && (
                    <div className="flex items-center gap-2 text-[12px] font-medium text-emerald-700 bg-emerald-50/80 px-3.5 py-2 rounded-xl border border-emerald-200/60">
                      <span className="material-symbols-outlined text-[16px] text-emerald-600">location_on</span>
                      <span>
                        Auto-detected <strong className="font-semibold">{autoDetectedState}</strong> from PIN code
                        {autoDetectedState === "Tamil Nadu" ? " — ₹499 Free Shipping tier unlocked!" : ""}
                      </span>
                    </div>
                  )}
                </div>
              </section>
            </motion.div>

            {/* Order Summary */}
            <motion.div
              className="order-1 lg:order-2 lg:col-span-5 bg-surface-container-low rounded-xl p-5 md:p-8 ambient-shadow-sm border border-outline-variant/20 lg:sticky lg:top-32"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
            >
              <h2 className="font-display text-[22px] md:text-[24px] leading-[1.4] text-on-surface mb-6 pb-4 border-b border-outline-variant/30">
                Order Summary
              </h2>

              {/* Items */}
              <div className="flex flex-col gap-4 mb-6">
                {items.map((item) => (
                  <div key={item.product_id} className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-lg bg-surface-container overflow-hidden flex-shrink-0 relative">
                      <ProductImage
                        src={item.image}
                        alt={item.name}
                        sizes="64px"
                        className="w-full h-full"
                      />
                    </div>
                    <div className="flex-grow">
                      <p className="font-body text-[16px] leading-[1.6] text-on-surface font-medium">
                        {item.name}
                      </p>
                      {item.variant_name && (
                        <p className="font-body text-[13px] leading-[1.4] text-on-surface-variant/70">
                          {item.variant_name}
                        </p>
                      )}
                      <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant">
                        {item.is_combo || item.variant_name === "Combo Pack" ? "Combo Packs" : "Qty"}: {item.quantity}
                      </p>
                    </div>
                    <p className="font-body text-[16px] leading-[1.6] text-on-surface">
                           {formatPrice(item.price * item.quantity)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="border-t border-outline-variant/30 pt-4 space-y-2">

                {/* ── Promo Code Input ── */}
                {!appliedPromo ? (
                  <div className="flex gap-2 pb-2">
                    <input
                      type="text"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (promoInput.trim()) applyPromo(promoInput.trim());
                        }
                      }}
                      placeholder="Promo code"
                      className="flex-1 h-10 px-3 rounded-lg border border-outline-variant/60 bg-surface font-body text-[13px] text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary transition-colors uppercase tracking-wider"
                    />
                    <button
                      type="button"
                      onClick={() => { if (promoInput.trim()) applyPromo(promoInput.trim()); }}
                      disabled={isValidatingPromo || !promoInput.trim()}
                      className="h-10 px-4 rounded-lg bg-primary text-on-primary font-body text-[12px] font-medium hover:bg-[#9d4d6e] active:scale-95 disabled:opacity-50 transition-all flex items-center gap-1 flex-shrink-0"
                    >
                      {isValidatingPromo ? (
                        <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                      ) : "Apply"}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-2">
                    <span className="flex items-center gap-1.5 font-body text-[13px] font-medium text-emerald-700">
                      <span className="material-symbols-outlined text-[15px]">local_offer</span>
                      {appliedPromo.code} applied!
                    </span>
                    <button
                      type="button"
                      onClick={() => { removePromo(); setPromoInput(""); }}
                      className="text-emerald-600 hover:text-error transition-colors"
                      title="Remove promo"
                    >
                      <span className="material-symbols-outlined text-[16px]">close</span>
                    </button>
                  </div>
                )}

                <div className="flex justify-between font-body text-[16px] leading-[1.6] text-on-surface-variant">
                  <span>Subtotal</span>
                  <span className="text-on-surface">{formatPrice(total)}</span>
                </div>
                {appliedPromo && (
                  <div className="flex justify-between font-body text-[14px] leading-[1.6] text-emerald-700">
                    <span className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[15px]">local_offer</span>
                      {appliedPromo.code}
                    </span>
                    <span>−{formatPrice(appliedPromo.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-body text-[16px] leading-[1.6] text-on-surface-variant">
                  <div className="flex flex-col">
                    <span>Shipping</span>
                    {formData.state ? (
                      <span className="font-body text-[11px] text-on-surface-variant/70">
                        {isTN ? "Tamil Nadu (Free on ₹499+)" : "All-India (Free on ₹999+)"}
                      </span>
                    ) : (
                      <span className="font-body text-[11px] text-on-surface-variant/70">
                        Free on ₹499+ (TN) / ₹999+ (India)
                      </span>
                    )}
                  </div>
                  <span className={shippingCharge === 0 ? "text-emerald-700 font-semibold" : "text-on-surface"}>
                    {shippingCharge === 0 ? "Free" : formatPrice(shippingCharge)}
                  </span>
                </div>
                {shippingCharge > 0 && (
                  <p className="font-body text-[11px] leading-[1.4] text-primary/80 bg-primary/5 rounded-lg px-2.5 py-1.5 border border-primary/10">
                    💡 Add {formatPrice(shippingThreshold - discountedTotal)} more for <span className="font-semibold">Free Shipping</span>{isTN ? " in Tamil Nadu" : " nationwide"}!
                  </p>
                )}
                <div className="h-px bg-outline-variant/30 w-full my-3" />
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between">
                    <span className="font-display text-[18px] leading-[1.4] text-on-surface font-semibold">
                      Total
                    </span>
                    <span className="font-body text-[18px] leading-[1.4] text-on-surface font-semibold">
                       {formatPrice(grandTotal)}
                     </span>
                  </div>
                  <p className="font-body text-[10px] leading-[1] text-on-surface-variant/60 text-right">
                    (MRP inclusive of taxes)
                  </p>
                </div>
               </div>

               {limitError && (
                 <div className="mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2.5 shadow-xs text-left">
                   <span className="material-symbols-outlined text-[20px] text-amber-700 shrink-0 mt-0.5">warning</span>
                   <div className="space-y-1">
                     <p className="font-semibold text-[13px] leading-tight text-amber-900">Purchase Limit Restriction</p>
                     <p className="text-[12px] text-amber-800 leading-normal">{limitError}</p>
                     <Link href="/cart" className="inline-block font-semibold text-primary underline text-[11px] mt-0.5">
                       Return to Cart to adjust quantities →
                     </Link>
                   </div>
                 </div>
               )}

               {submitError && (
                 <p className="mt-4 font-body text-[14px] leading-[1.6] text-error text-center">
                   {submitError}
                 </p>
               )}

              {isPaymentsPaused ? (
                <div className="mt-6 space-y-3">
                  <a
                    href={getWhatsAppOrderUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-body text-[15px] font-semibold py-4 rounded-xl active:scale-95 transition-all duration-200 flex items-center justify-center gap-2 shadow-sm text-center"
                  >
                    <span className="material-symbols-outlined text-[20px]">chat</span>
                    Place Order via WhatsApp
                  </a>
                  <button
                    type="button"
                    disabled
                    className="w-full bg-[#f0f0f0] text-[#888] font-body text-[13px] font-medium py-3 rounded-xl cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    Online Payments Paused
                  </button>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={isSubmitting || Boolean(limitError)}
                  className="w-full mt-6 bg-primary text-on-primary font-body text-[16px] md:text-[18px] leading-[1.6] py-4 rounded-xl hover:bg-[#9d4d6e] active:scale-95 transition-all duration-200 flex items-center justify-center gap-2 custom-shadow disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <span className="material-symbols-outlined animate-spin">
                        progress_activity
                      </span>
                      Processing...
                    </>
                  ) : limitError ? (
                    <>
                      <span className="material-symbols-outlined">lock</span>
                      Limit Exceeded — Cannot Checkout
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined">payments</span>
                      Pay Now
                    </>
                  )}
                </button>
              )}

              <p className="text-center font-body text-[14px] leading-[1.6] text-on-surface-variant mt-4 flex items-center justify-center gap-2">
                <span className="material-symbols-outlined text-[16px]">
                  lock
                </span>
                Secured by Razorpay
              </p>
            </motion.div>
          </div>
        </form>
      </main>

      <Footer />
    </div>
  );
}
