"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import toast from "react-hot-toast";
import Link from "next/link";
import { listOrders, updateOrderStatus, bulkUpdateOrderStatus, updateOrderNotes, updateOrderPaymentStatus, subscribeToOrders } from "@/lib/supabase/data";
import { formatDateTimeIST, formatPrice } from "@/lib/utils";
import type { Order, OrderStatus } from "@/lib/types";

const tabs = ["All", "Paid", "Pending", "New", "Processing", "Shipped", "Delivered", "Cancelled"];

function getPaymentBadgeClass(status: Order["payment_status"]) {
  if (status === "paid") {
    return "bg-emerald-100 text-emerald-800";
  }
  if (status === "failed") {
    return "bg-red-100 text-red-800";
  }
  return "bg-yellow-100 text-yellow-800";
}

function getTabStatus(tab: string): OrderStatus | null {
  if (tab === "New") return "new";
  if (tab === "Processing") return "processing";
  if (tab === "Shipped") return "shipped";
  if (tab === "Delivered") return "delivered";
  if (tab === "Cancelled") return "cancelled";
  return null;
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeTab, setActiveTab] = useState<string>("All");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "pending" | "paid" | "failed">("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "highest" | "lowest">("newest");
  const [showFilters, setShowFilters] = useState(false);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesValue, setNotesValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const detailPanelRef = useRef<HTMLDivElement | null>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const isFirstLoad = useRef(true);

  useEffect(() => {
    async function loadOrders() {
      try {
        const data = await listOrders();
        setOrders(data);
        setSelectedOrderId(data[0]?.id ?? null);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Failed to load orders.");
      }
    }
    loadOrders();

    // Realtime subscription
    const unsubscribe = subscribeToOrders(
      (newOrder) => {
        setOrders((prev) => [newOrder, ...prev]);
        if (!isFirstLoad.current) {
          toast.success(`🛍️ New order: ${newOrder.order_number}`, { duration: 5000 });
        }
      },
      (updatedOrder) => {
        setOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
      }
    );

    // Read initial query params for tab / payment
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab") || params.get("status");
      const paymentParam = params.get("payment");
      if (tabParam) {
        const match = tabs.find((t) => t.toLowerCase() === tabParam.toLowerCase());
        if (match) setActiveTab(match);
      } else if (paymentParam === "paid") {
        setActiveTab("Paid");
      }
      if (paymentParam && ["all", "pending", "paid", "failed"].includes(paymentParam.toLowerCase())) {
        setPaymentFilter(paymentParam.toLowerCase() as "all" | "pending" | "paid" | "failed");
      }
    }

    setTimeout(() => { isFirstLoad.current = false; }, 3000);
    return unsubscribe;
  }, []);

  const filteredOrders = useMemo(() => {
    let result = [...orders];

    if (activeTab === "Paid") {
      result = result.filter((order) => order.payment_status === "paid");
    } else if (activeTab === "Pending") {
      result = result.filter((order) => order.payment_status === "pending");
    } else if (activeTab !== "All") {
      const tabStatus = getTabStatus(activeTab);
      if (tabStatus) {
        result = result.filter((order) => order.order_status === tabStatus);
      }
    }

    const query = searchTerm.trim().toLowerCase();
    if (query) {
      result = result.filter((order) => {
        return (
          order.order_number.toLowerCase().includes(query) ||
          order.customer_name.toLowerCase().includes(query) ||
          order.customer_phone.toLowerCase().includes(query)
        );
      });
    }

    if (dateFrom) {
      const from = new Date(dateFrom);
      result = result.filter((order) => new Date(order.created_at) >= from);
    }

    if (dateTo) {
      const to = new Date(`${dateTo}T23:59:59`);
      result = result.filter((order) => new Date(order.created_at) <= to);
    }

    if (activeTab !== "Paid" && activeTab !== "Pending" && paymentFilter !== "all") {
      result = result.filter((order) => order.payment_status === paymentFilter);
    }

    if (stateFilter !== "all") {
      result = result.filter((order) => order.state === stateFilter);
    }

    result.sort((a, b) => {
      if (sortBy === "newest") {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      if (sortBy === "oldest") {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      if (sortBy === "highest") {
        return b.total - a.total;
      }
      return a.total - b.total;
    });

    return result;
  }, [orders, activeTab, searchTerm, dateFrom, dateTo, paymentFilter, stateFilter, sortBy]);

  const availableStates = useMemo(() => {
    return [...new Set(orders.map((order) => order.state))].sort();
  }, [orders]);

  const tabCounts = useMemo(() => {
    return tabs.reduce<Record<string, number>>((acc, tab) => {
      if (tab === "All") {
        acc[tab] = orders.length;
      } else if (tab === "Paid") {
        acc[tab] = orders.filter((order) => order.payment_status === "paid").length;
      } else if (tab === "Pending") {
        acc[tab] = orders.filter((order) => order.payment_status === "pending").length;
      } else {
        const tabStatus = getTabStatus(tab);
        if (tabStatus) {
          acc[tab] = orders.filter((order) => order.order_status === tabStatus).length;
        } else {
          acc[tab] = 0;
        }
      }
      return acc;
    }, {});
  }, [orders]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (dateFrom) count += 1;
    if (dateTo) count += 1;
    if (paymentFilter !== "all") count += 1;
    if (stateFilter !== "all") count += 1;
    if (sortBy !== "newest") count += 1;
    return count;
  }, [dateFrom, dateTo, paymentFilter, stateFilter, sortBy]);

  const selectedOrder = useMemo(() => {
    if (filteredOrders.length === 0) {
      return null;
    }
    const matched = filteredOrders.find((order) => order.id === selectedOrderId);
    return matched ?? filteredOrders[0];
  }, [filteredOrders, selectedOrderId]);

  function handleSelectOrder(order: Order) {
    setSelectedOrderId(order.id);
    setEditingNotes(false);
    setNotesValue(order.notes ?? "");
    detailPanelRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    if (order.payment_status === "pending" && order.razorpay_order_id) {
      void handleSyncRazorpayPayment(order.id, true);
    }
  }

  const selectedVisibleIds = useMemo(
    () => filteredOrders.filter((o) => selectedOrderIds.has(o.id)).map((o) => o.id),
    [filteredOrders, selectedOrderIds]
  );

  const allVisibleSelected =
    filteredOrders.length > 0 && selectedVisibleIds.length === filteredOrders.length;
  const someVisibleSelected =
    selectedVisibleIds.length > 0 && selectedVisibleIds.length < filteredOrders.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  function toggleOrderSelection(orderId: string) {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredOrders.forEach((o) => next.delete(o.id));
      } else {
        filteredOrders.forEach((o) => next.add(o.id));
      }
      return next;
    });
  }

  async function handleBulkUpdateStatus(nextStatus: OrderStatus) {
    if (selectedVisibleIds.length === 0) return;

    if (
      nextStatus === "cancelled" &&
      !window.confirm(`Cancel ${selectedVisibleIds.length} selected order${selectedVisibleIds.length === 1 ? "" : "s"}?`)
    ) {
      return;
    }

    setIsBulkUpdating(true);
    setError(null);
    const idsToUpdate = [...selectedVisibleIds];
    const idSet = new Set(idsToUpdate);
    try {
      await bulkUpdateOrderStatus(idsToUpdate, nextStatus);
      setOrders((prev) =>
        prev.map((order) =>
          idSet.has(order.id) ? { ...order, order_status: nextStatus } : order
        )
      );
      setSelectedOrderIds((prev) => {
        const next = new Set(prev);
        idsToUpdate.forEach((id) => next.delete(id));
        return next;
      });
      toast.success(
        `${idsToUpdate.length} ${idsToUpdate.length === 1 ? "order" : "orders"} marked as ${nextStatus}`
      );
    } catch (bulkError) {
      const msg = bulkError instanceof Error ? bulkError.message : "Failed to bulk update orders.";
      setError(msg);
      toast.error(msg);
    } finally {
      setIsBulkUpdating(false);
    }
  }

  async function handleUpdateStatus(nextStatus: OrderStatus) {
    if (!selectedOrder) {
      return;
    }

    setIsUpdating(true);
    setError(null);
    try {
      await updateOrderStatus(selectedOrder.id, nextStatus);
      setOrders((prev) =>
        prev.map((order) =>
          order.id === selectedOrder.id
            ? {
                ...order,
                order_status: nextStatus,
              }
            : order
        )
      );
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Failed to update order status.");
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleSaveNotes() {
    if (!selectedOrder) {
      return;
    }

    setIsUpdating(true);
    setError(null);
    try {
      const nextNotes = notesValue.trim() || null;
      await updateOrderNotes(selectedOrder.id, nextNotes);
      setOrders((prev) =>
        prev.map((order) => (order.id === selectedOrder.id ? { ...order, notes: nextNotes } : order))
      );
      setEditingNotes(false);
    } catch (notesError) {
      setError(notesError instanceof Error ? notesError.message : "Failed to update order notes.");
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleSyncRazorpayPayment(orderId: string, silent = false) {
    if (!silent) setIsUpdating(true);
    try {
      const res = await fetch(`/api/orders/${orderId}/reconcile-payment`, { method: "POST" });
      const data = await res.json();
      if (data?.reconciled && data.paymentStatus === "paid") {
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  payment_status: "paid",
                  razorpay_payment_id: data.razorpayPaymentId ?? o.razorpay_payment_id,
                }
              : o
          )
        );
        toast.success("Synced with Razorpay: Payment confirmed!");
      } else if (!silent) {
        toast("Razorpay reports payment is still pending/not captured yet.");
      }
    } catch {
      if (!silent) toast.error("Failed to check Razorpay payment status.");
    } finally {
      if (!silent) setIsUpdating(false);
    }
  }

  async function handleUpdatePaymentStatus(nextStatus: Order["payment_status"]) {
    if (!selectedOrder) return;
    setIsUpdating(true);
    setError(null);
    try {
      await updateOrderPaymentStatus(selectedOrder.id, nextStatus);
      setOrders((prev) =>
        prev.map((o) => (o.id === selectedOrder.id ? { ...o, payment_status: nextStatus } : o))
      );
      toast.success(`Payment marked as ${nextStatus}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update payment status.");
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleCopyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch (clipboardError) {
      setError(clipboardError instanceof Error ? clipboardError.message : "Failed to copy.");
    }
  }

  function clearAllFilters() {
    setDateFrom("");
    setDateTo("");
    setPaymentFilter("all");
    setStateFilter("all");
    setSortBy("newest");
    setActiveTab("All");
  }

  function renderStatusActions(order: Order) {
    if (order.order_status === "delivered") {
      return (
        <span className="inline-flex items-center px-3 py-2 rounded-lg bg-primary-container text-on-primary-container font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium uppercase">
          Order Complete
        </span>
      );
    }

    if (order.order_status === "cancelled") {
      return (
        <span className="inline-flex items-center px-3 py-2 rounded-lg bg-red-100 text-red-700 font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium uppercase">
          Cancelled
        </span>
      );
    }

    if (order.order_status === "new") {
      return (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleUpdateStatus("processing")}
            disabled={isUpdating}
            className="px-4 py-2 rounded-lg bg-tertiary-container text-on-background font-body text-[14px] leading-[1.4] disabled:opacity-50"
          >
            Mark Processing
          </button>
          <button
            type="button"
            onClick={() => handleUpdateStatus("cancelled")}
            disabled={isUpdating}
            className="px-4 py-2 rounded-lg border border-red-300 text-red-700 bg-red-50 font-body text-[14px] leading-[1.4] disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      );
    }

    if (order.order_status === "processing") {
      return (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleUpdateStatus("shipped")}
            disabled={isUpdating}
            className="px-4 py-2 rounded-lg bg-tertiary-container text-on-background font-body text-[14px] leading-[1.4] disabled:opacity-50"
          >
            Mark Shipped
          </button>
          <button
            type="button"
            onClick={() => handleUpdateStatus("cancelled")}
            disabled={isUpdating}
            className="px-4 py-2 rounded-lg border border-red-300 text-red-700 bg-red-50 font-body text-[14px] leading-[1.4] disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      );
    }

    return (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => handleUpdateStatus("delivered")}
          disabled={isUpdating}
          className="px-4 py-2 rounded-lg bg-tertiary-container text-on-background font-body text-[14px] leading-[1.4] disabled:opacity-50"
        >
          Mark Delivered
        </button>
        <button
          type="button"
          onClick={() => handleUpdateStatus("cancelled")}
          disabled={isUpdating}
          className="px-4 py-2 rounded-lg border border-red-300 text-red-700 bg-red-50 font-body text-[14px] leading-[1.4] disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden">
      <div className="flex-1 min-w-0 min-h-0 flex flex-col lg:overflow-hidden border-r border-outline-variant/30">
        <div className="shrink-0 px-[var(--spacing-margin-mobile)] md:px-[var(--spacing-margin-desktop)] pt-[var(--spacing-stack-md)]">
          <motion.section initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col 2xl:flex-row 2xl:items-center 2xl:justify-between gap-3">
              <h2 className="font-display text-[32px] leading-[1.3] text-on-background tracking-tight shrink-0">
                Order Management
              </h2>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full 2xl:w-auto min-w-0">
                <div className="relative flex-1 min-w-[180px]">
                  <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-outline">
                    search
                  </span>
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Search order #, customer, phone..."
                    className="w-full h-11 pl-11 pr-3 bg-surface-container-lowest border border-outline-variant rounded-xl font-body text-[14px] leading-[1.5] text-on-surface focus:outline-none focus:border-tertiary-container focus:ring-1 focus:ring-tertiary-container/30 transition-all"
                  />
                </div>
                {/* Quick Paid filter button */}
                <button
                  type="button"
                  onClick={() => {
                    if (activeTab === "Paid") {
                      setActiveTab("All");
                      setPaymentFilter("all");
                    } else if (paymentFilter === "paid") {
                      setPaymentFilter("all");
                    } else {
                      setPaymentFilter("paid");
                    }
                  }}
                  className={`h-11 px-3.5 rounded-xl border font-body text-[13px] leading-[1.0] tracking-[0.04em] font-medium inline-flex items-center gap-2 shrink-0 whitespace-nowrap cursor-pointer transition-all ${
                    paymentFilter === "paid" || activeTab === "Paid"
                      ? "bg-emerald-100 border-emerald-400 text-emerald-900 font-semibold shadow-xs"
                      : "bg-surface-container-low border-outline-variant/50 text-on-surface hover:border-emerald-300 hover:bg-emerald-50/50"
                  }`}
                  title="Filter by Paid orders"
                >
                  <span className={`w-2.5 h-2.5 rounded-full ${paymentFilter === "paid" || activeTab === "Paid" ? "bg-emerald-600 animate-pulse" : "bg-emerald-500"}`} />
                  <span>Paid ({tabCounts["Paid"] ?? 0})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFilters((prev) => !prev)}
                  className="h-11 px-3.5 rounded-xl bg-surface-container-low border border-outline-variant/50 font-body text-[13px] leading-[1.0] tracking-[0.08em] font-medium text-on-surface inline-flex items-center gap-2 shrink-0 whitespace-nowrap uppercase cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">tune</span>
                  Filters
                  {activeFilterCount > 0 && (
                    <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-primary-container text-on-primary-container text-[10px] leading-[1.0] tracking-[0.08em] font-medium">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {showFilters && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <div className="bg-surface-container-low border border-outline-variant/50 rounded-xl p-4 mt-1">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-2">
                          Date From
                        </label>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(event) => setDateFrom(event.target.value)}
                          className="w-full h-11 px-3 bg-surface-container-lowest border border-outline-variant rounded-lg font-body text-[14px] leading-[1.4] text-on-surface focus:outline-none focus:border-tertiary-container"
                        />
                      </div>

                      <div>
                        <label className="block font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-2">
                          Date To
                        </label>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(event) => setDateTo(event.target.value)}
                          className="w-full h-11 px-3 bg-surface-container-lowest border border-outline-variant rounded-lg font-body text-[14px] leading-[1.4] text-on-surface focus:outline-none focus:border-tertiary-container"
                        />
                      </div>

                      <div>
                        <label className="block font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-2">
                          Payment Status
                        </label>
                        <select
                          value={paymentFilter}
                          onChange={(event) =>
                            setPaymentFilter(event.target.value as "all" | "pending" | "paid" | "failed")
                          }
                          className="w-full h-11 px-3 bg-surface-container-lowest border border-outline-variant rounded-lg font-body text-[14px] leading-[1.4] text-on-surface focus:outline-none focus:border-tertiary-container"
                        >
                          <option value="all">All</option>
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                          <option value="failed">Failed</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-2">
                          Sort By
                        </label>
                        <select
                          value={sortBy}
                          onChange={(event) =>
                            setSortBy(event.target.value as "newest" | "oldest" | "highest" | "lowest")
                          }
                          className="w-full h-11 px-3 bg-surface-container-lowest border border-outline-variant rounded-lg font-body text-[14px] leading-[1.4] text-on-surface focus:outline-none focus:border-tertiary-container"
                        >
                          <option value="newest">Newest</option>
                          <option value="oldest">Oldest</option>
                          <option value="highest">Highest Total</option>
                          <option value="lowest">Lowest Total</option>
                        </select>
                      </div>

                      <div className="md:col-span-2">
                        <label className="block font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-2">
                          State
                        </label>
                        <select
                          value={stateFilter}
                          onChange={(event) => setStateFilter(event.target.value)}
                          className="w-full h-11 px-3 bg-surface-container-lowest border border-outline-variant rounded-lg font-body text-[14px] leading-[1.4] text-on-surface focus:outline-none focus:border-tertiary-container"
                        >
                          <option value="all">All States</option>
                          {availableStates.map((state) => (
                            <option key={state} value={state}>
                              {state}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="mt-4 font-body text-[13px] leading-[1.6] text-primary hover:underline"
                    >
                      Clear All Filters
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.section>

        {error && (
          <p className="mt-4 font-body text-[14px] leading-[1.6] text-error border border-red-200 bg-red-50 rounded-lg p-3">
            {error}
          </p>
        )}

        <div className="mt-5 flex gap-4 border-b border-outline-variant overflow-x-auto no-scrollbar">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
                if (tab === "Paid" && paymentFilter === "paid") {
                  setPaymentFilter("all");
                }
              }}
              className={`pb-3 px-1 border-b-2 font-body text-[14px] leading-[1.0] tracking-[0.08em] font-medium uppercase whitespace-nowrap transition-colors ${
                activeTab === tab
                  ? "border-primary text-primary"
                  : "border-transparent text-on-surface-variant hover:text-on-surface"
              }`}
            >
              {tab} ({tabCounts[tab] ?? 0})
            </button>
          ))}
        </div>

        {(paymentFilter === "paid" || activeTab === "Paid") && (
          <div className="mt-4 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50/90 border border-emerald-200 text-emerald-900 text-[13px] font-body">
            <span className="material-symbols-outlined text-[18px] text-emerald-600">verified</span>
            <span>
              Showing <strong>Paid</strong> orders only ({filteredOrders.length} {filteredOrders.length === 1 ? "order" : "orders"})
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTab("All");
                setPaymentFilter("all");
              }}
              className="ml-auto text-emerald-700 hover:text-emerald-950 underline text-[12px] font-medium cursor-pointer"
            >
              Reset to All
            </button>
          </div>
        )}

        {filteredOrders.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 py-2 px-3 rounded-xl bg-surface-container-low/80 border border-outline-variant/40">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                ref={selectAllCheckboxRef}
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                disabled={isBulkUpdating}
                aria-label={`Select all ${filteredOrders.length} visible orders`}
                className="w-4 h-4 rounded border-outline-variant accent-[#9D4D6E] cursor-pointer"
              />
              <span className="font-body text-[12px] font-medium text-on-surface-variant">
                {selectedVisibleIds.length > 0
                  ? `${selectedVisibleIds.length} of ${filteredOrders.length} selected`
                  : `Select all (${filteredOrders.length})`}
              </span>
            </label>

            {selectedVisibleIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleBulkUpdateStatus("processing")}
                  disabled={isBulkUpdating}
                  className="px-2.5 py-1.5 rounded-lg bg-tertiary-container text-on-background font-body text-[12px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  Mark Processing
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkUpdateStatus("shipped")}
                  disabled={isBulkUpdating}
                  className="px-2.5 py-1.5 rounded-lg bg-secondary-container text-on-secondary-container font-body text-[12px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  Mark Shipped
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkUpdateStatus("delivered")}
                  disabled={isBulkUpdating}
                  className="px-2.5 py-1.5 rounded-lg bg-[#C9A74D] text-[#1A1A1A] font-body text-[12px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  Mark Delivered
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkUpdateStatus("cancelled")}
                  disabled={isBulkUpdating}
                  className="px-2.5 py-1.5 rounded-lg border border-red-300 bg-red-50 text-red-700 font-body text-[12px] font-medium hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderIds(new Set())}
                  disabled={isBulkUpdating}
                  className="px-2 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface font-body text-[12px] underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        )}

        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-[var(--spacing-margin-mobile)] md:px-[var(--spacing-margin-desktop)] pt-5 pb-8 flex flex-col gap-4 custom-scrollbar">
          {filteredOrders.length === 0 && (
            <p className="font-body text-[16px] leading-[1.6] text-on-surface-variant">No orders found.</p>
          )}

          {filteredOrders.map((order) => {
            const isChecked = selectedOrderIds.has(order.id);
            const isActive = selectedOrder?.id === order.id;

            return (
              <motion.div
                key={order.id}
                role="button"
                tabIndex={0}
                onClick={() => handleSelectOrder(order)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleSelectOrder(order);
                  }
                }}
                className={`w-full text-left rounded-xl p-4 flex items-center justify-between gap-4 transition-all cursor-pointer ${
                  isActive
                    ? "bg-primary-container/10 border border-primary/30"
                    : isChecked
                    ? "bg-primary-container/5 border border-primary/25"
                    : "bg-surface-container-lowest border border-outline-variant/50 hover:bg-surface-container-low/50"
                }`}
                whileHover={{ scale: 1.003 }}
                whileTap={{ scale: 0.997 }}
              >
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                  <div
                    className="flex items-center justify-center shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleOrderSelection(order.id)}
                      disabled={isBulkUpdating}
                      aria-label={`Select order ${order.order_number}`}
                      className="w-4 h-4 rounded border-outline-variant accent-[#9D4D6E] cursor-pointer"
                    />
                  </div>
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 font-body text-[12px] leading-[1.0] tracking-[0.1em] font-medium ${
                      isActive
                        ? "bg-primary-container text-on-primary-container"
                        : "bg-surface-container text-on-surface-variant"
                    }`}
                  >
                    {order.customer_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-[18px] leading-[1.6] text-on-surface font-medium truncate">
                      {order.order_number}
                    </p>
                    <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant truncate">
                      {order.customer_name} • {order.customer_phone}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2 shrink-0">
                  <p className="font-body text-[16px] leading-[1.6] text-on-surface">{formatPrice(order.total)}</p>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-1 rounded-full font-body text-[10px] leading-[1.0] tracking-[0.1em] font-medium uppercase ${getPaymentBadgeClass(order.payment_status)}`}
                    >
                      {order.payment_status}
                    </span>
                    <span className="inline-flex items-center px-2 py-1 rounded-full bg-primary-container text-on-primary-container font-body text-[10px] leading-[1.0] tracking-[0.1em] font-medium uppercase">
                      {order.order_status}
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      <div
        ref={detailPanelRef}
        className="hidden lg:flex flex-col w-[400px] xl:w-[500px] shrink-0 min-h-0 bg-surface-container-lowest border-l border-outline-variant/30 overflow-y-auto custom-scrollbar"
      >
        <div className="p-[var(--spacing-gutter)] border-b border-outline-variant/50 sticky top-0 bg-surface-container-lowest/95 backdrop-blur z-10">
          <h3 className="font-display text-[24px] leading-[1.4] text-on-surface">Order Details</h3>
        </div>

        {!selectedOrder ? (
          <div className="p-6">
            <p className="font-body text-[16px] leading-[1.6] text-on-surface-variant">
              Select an order to view details.
            </p>
          </div>
        ) : (
          <div className="p-[var(--spacing-gutter)] flex flex-col gap-[var(--spacing-stack-md)]">
            <section className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display text-[36px] leading-[1.2] text-on-surface">
                  {selectedOrder.order_number}
                </h4>
                <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant mt-1">
                  {formatDateTimeIST(selectedOrder.created_at)}
                </p>
              </div>
              <span className="inline-flex items-center px-3 py-2 rounded-lg bg-primary-container text-on-primary-container font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium uppercase">
                {selectedOrder.order_status}
              </span>
            </section>

            <section className="bg-surface-container-low border border-outline-variant/40 rounded-xl p-4">
              <h5 className="font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-3">
                Customer Information
              </h5>
              <div className="flex items-start justify-between gap-2">
                <p className="font-body text-[16px] leading-[1.6] text-on-surface font-medium">
                  {selectedOrder.customer_name}
                </p>
                <Link
                  href={`/admin/customers/${encodeURIComponent(selectedOrder.customer_phone)}`}
                  className="text-primary font-body text-[12px] hover:underline flex items-center gap-1 flex-shrink-0"
                >
                  <span className="material-symbols-outlined text-[14px]">person</span>
                  Profile
                </Link>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant">
                  {selectedOrder.customer_phone}
                </p>
                <a
                  href={`https://wa.me/91${selectedOrder.customer_phone.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-body text-[11px] font-medium hover:bg-emerald-100 transition-colors"
                >
                  <span className="material-symbols-outlined text-[13px]">chat</span>
                  WhatsApp
                </a>
              </div>
              {selectedOrder.customer_email && (
                <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant">
                  {selectedOrder.customer_email}
                </p>
              )}
              <div className="h-px bg-outline-variant/40 my-4" />
              <p className="font-body text-[14px] leading-[1.6] text-on-surface whitespace-pre-line">
                {selectedOrder.address_line1}
                {selectedOrder.address_line2 ? `\n${selectedOrder.address_line2}` : ""}
                {`\n${selectedOrder.city}, ${selectedOrder.state} - ${selectedOrder.pincode}`}
              </p>
              {selectedOrder.razorpay_payment_id && (
                <div className="mt-4 flex items-center justify-between gap-2 bg-surface-container-lowest border border-outline-variant/40 rounded-lg px-3 py-2">
                  <p className="font-body text-[12px] leading-[1.6] text-on-surface-variant truncate">
                    Payment ID: {selectedOrder.razorpay_payment_id}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyText(selectedOrder.razorpay_payment_id as string)}
                    className="inline-flex items-center gap-1 text-primary font-body text-[12px] leading-[1.4]"
                  >
                    <span className="material-symbols-outlined text-[16px]">content_copy</span>
                    Copy
                  </button>
                </div>
              )}
            </section>

            <section>
              <h5 className="font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase mb-3">
                Order Items
              </h5>
              <div className="space-y-3">
                {selectedOrder.items.map((item, index) => (
                  <div
                    key={`${item.product_id}-${index}`}
                    className="flex items-center gap-3 p-3 rounded-xl bg-surface-container-low border border-outline-variant/30"
                  >
                    {item.image ? (
                      <img src={item.image} alt={item.name} className="w-16 h-16 rounded-lg object-cover" />
                    ) : (
                      <div className="w-16 h-16 rounded-lg bg-surface-container flex items-center justify-center">
                        <span className="material-symbols-outlined text-outline">inventory_2</span>
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-body text-[14px] leading-[1.6] text-on-surface font-medium truncate">
                        {item.name}
                      </p>
                      {item.variant && (
                        <p className="font-body text-[12px] leading-[1.4] text-on-surface-variant truncate">
                          {item.variant}
                        </p>
                      )}
                      <p className="font-body text-[12px] leading-[1.4] text-on-surface-variant">
                        Qty: {item.qty}
                      </p>
                    </div>
                    <p className="font-body text-[14px] leading-[1.6] text-on-surface">
                      {formatPrice(item.price * item.qty)}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-surface-container-low border border-outline-variant/30 rounded-xl p-4">
              <div className="flex items-center justify-between">
                <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant">Subtotal</p>
                <p className="font-body text-[14px] leading-[1.6] text-on-surface">
                  {formatPrice(selectedOrder.subtotal)}
                </p>
              </div>
              <div className="flex items-center justify-between mt-2">
                <p className="font-body text-[14px] leading-[1.6] text-on-surface-variant">Shipping</p>
                <p className="font-body text-[14px] leading-[1.6] text-on-surface">
                  {formatPrice(selectedOrder.shipping_charge)}
                </p>
              </div>
              <div className="h-px bg-outline-variant/40 my-3" />
              <div className="flex items-center justify-between">
                <p className="font-display text-[24px] leading-[1.4] text-on-surface">Total</p>
                <p className="font-display text-[24px] leading-[1.4] text-on-surface">
                  {formatPrice(selectedOrder.total)}
                </p>
              </div>
            </section>

            <section className="bg-surface-container-low border border-outline-variant/30 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h5 className="font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase">
                  Notes
                </h5>
                {!editingNotes && (
                  <button
                    type="button"
                    onClick={() => {
                      setNotesValue(selectedOrder.notes ?? "");
                      setEditingNotes(true);
                    }}
                    className="inline-flex items-center gap-1 text-primary font-body text-[12px] leading-[1.4]"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                    Edit
                  </button>
                )}
              </div>

              {editingNotes ? (
                <div className="space-y-3">
                  <textarea
                    value={notesValue}
                    onChange={(event) => setNotesValue(event.target.value)}
                    rows={4}
                    className="w-full resize-none bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 font-body text-[14px] leading-[1.6] text-on-surface focus:outline-none focus:border-tertiary-container"
                    placeholder="Add internal notes..."
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveNotes}
                      disabled={isUpdating}
                      className="px-4 py-2 rounded-lg bg-tertiary-container text-on-background font-body text-[14px] leading-[1.4] disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNotes(false);
                        setNotesValue(selectedOrder.notes ?? "");
                      }}
                      disabled={isUpdating}
                      className="px-4 py-2 rounded-lg border border-outline-variant text-on-surface font-body text-[14px] leading-[1.4] disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <p className="font-body text-[14px] leading-[1.6] text-on-surface">
                  {selectedOrder.notes ?? "No notes"}
                </p>
              )}
            </section>

            <section className="space-y-3">
              <h5 className="font-body text-[11px] leading-[1.0] tracking-[0.1em] font-medium text-on-surface-variant uppercase">
                Status Actions
              </h5>
              {renderStatusActions(selectedOrder)}
              {/* Payment status actions */}
              {selectedOrder.payment_status !== "paid" && (
                <div className="flex flex-wrap gap-2">
                  {selectedOrder.razorpay_order_id && (
                    <button
                      type="button"
                      onClick={() => handleSyncRazorpayPayment(selectedOrder.id)}
                      disabled={isUpdating}
                      className="px-4 py-2 rounded-lg bg-primary-container/60 border border-primary/30 text-on-primary-container font-body text-[14px] leading-[1.4] disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">sync</span>
                      Sync Razorpay Status
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleUpdatePaymentStatus("paid")}
                    disabled={isUpdating}
                    className="px-4 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 font-body text-[14px] leading-[1.4] disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">payments</span>
                    Mark as Paid (COD)
                  </button>
                </div>
              )}
            </section>

            <section className="flex flex-wrap gap-2 pb-4">
              <button
                type="button"
                onClick={() => handleCopyText(selectedOrder.order_number)}
                className="px-4 py-2 rounded-lg border border-outline-variant text-on-surface font-body text-[13px] leading-[1.4] inline-flex items-center gap-2"
              >
                <span className="material-symbols-outlined text-[16px]">content_copy</span>
                Copy Order Number
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg border border-outline-variant text-on-surface font-body text-[13px] leading-[1.4] inline-flex items-center gap-2"
              >
                <span className="material-symbols-outlined text-[16px]">print</span>
                Print Invoice
              </button>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
