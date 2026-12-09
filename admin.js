const cfg = window.ZELO_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const loginView = document.getElementById("loginView");
const dashView = document.getElementById("dashView");
const sessionBar = document.getElementById("sessionBar");
const adminEmail = document.getElementById("adminEmail");
const loginMsg = document.getElementById("loginMsg");
const ordersList = document.getElementById("ordersList");
const storesList = document.getElementById("storesList");
const ridersList = document.getElementById("ridersList");
const customersList = document.getElementById("customersList");
const vendorPayoutsList = document.getElementById("vendorPayoutsList");
const riderPayoutsList = document.getElementById("riderPayoutsList");
const payoutSummary = document.getElementById("payoutSummary");
const settingsBody = document.getElementById("settingsBody");
const statusFilter = document.getElementById("statusFilter");
const pageTitle = document.getElementById("pageTitle");
const pageCrumb = document.getElementById("pageCrumb");
const navOrdersCount = document.getElementById("navOrdersCount");
const sidebarToggle = document.getElementById("sidebarToggle");
const sidebarOverlay = document.getElementById("sidebarOverlay");

const VIEW_META = {
  dashboard: { title: "Dashboard", id: "viewDashboard" },
  orders: { title: "Live Orders", id: "viewOrders" },
  vendors: { title: "Vendors & Stores", id: "viewVendors" },
  riders: { title: "Riders / Dispatch", id: "viewRiders" },
  customers: { title: "Customers", id: "viewCustomers" },
  payouts: { title: "Payouts & Ledger", id: "viewPayouts" },
  settings: { title: "Zone & Fee Settings", id: "viewSettings" }
};

const ORDER_COLUMNS = "id,vendor_id,order_code,dispatch_status,items,delivery_zone,courier_name,subtotal,total_amount,delivery_fee,buyer_name,buyer_phone,delivery_address,delivery_note,rider_info,pii_redacted,delivery_code_verified,created_at";
const SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone,rider_payout_status,rider_payout_date";
const RETENTION_COLUMNS = "is_gift,recipient_name,recipient_phone,gift_message,loyalty_discount_naira,group_breakdown";
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

let allOrders = [];
let allStores = [];
let allProducts = [];
let selectedVendorId = null;
let pendingVerify = null;
let settlementSchemaReady = true;
let currentView = "dashboard";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function svgIcon(name, className = "icon") {
  return `<svg class="${className}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function formatMoney(value) {
  return `₦${Math.round(toNaira(value)).toLocaleString("en-NG")}`;
}

function formatNumber(value) {
  return Math.round(toNaira(value)).toLocaleString("en-NG");
}

function formatStatus(value) {
  return String(value || "paid").replaceAll("_", " ");
}

function formatAdminDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function normalizePhone(value) {
  return String(value || "").replace(/[^\d+]/g, "");
}

function waLink(phone, text) {
  const clean = String(phone || "").replace(/\D/g, "");
  const encoded = encodeURIComponent(text);
  return clean ? `https://wa.me/${clean}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function itemsSummary(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (items.length === 0) return "Items";
  return items.map(item => `${item.qty ?? 1}× ${item.name ?? "Item"}`).join(", ");
}

function toNaira(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function orderGross(order) {
  const total = toNaira(order?.total_amount);
  if (total > 0) return total;
  return toNaira(order?.subtotal) + toNaira(order?.delivery_fee);
}

function isDelivered(order) {
  return String(order?.dispatch_status || "") === "delivered";
}

function isCancelled(order) {
  return /cancel|refund/i.test(String(order?.dispatch_status || ""));
}

function isActiveOrder(order) {
  return !isDelivered(order) && !isCancelled(order);
}

function parseClockMinutes(value) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function lagosClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const dayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = dayIndex[values.weekday];
  return {
    day: Number.isInteger(day) ? day : 0,
    minutes: Number(values.hour) * 60 + Number(values.minute)
  };
}

function isStoreOpenNow(vendor, date = new Date()) {
  if (!vendor || vendor.is_active === false) return false;
  if (vendor.is_accepting_orders === false) return false;

  const opening = parseClockMinutes(vendor.opening_time);
  const closing = parseClockMinutes(vendor.closing_time);
  const hasWorkingDays = Array.isArray(vendor.working_days);
  const workingDays = hasWorkingDays
    ? vendor.working_days.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6)
    : [0, 1, 2, 3, 4, 5, 6];

  if (opening === null && closing === null && !hasWorkingDays) return true;
  if (opening === null || closing === null) return workingDays.includes(lagosClock(date).day);

  const { day, minutes } = lagosClock(date);
  if (opening === closing) return workingDays.includes(day);
  if (opening < closing) {
    return workingDays.includes(day) && minutes >= opening && minutes < closing;
  }
  if (minutes >= opening) return workingDays.includes(day);
  if (minutes < closing) return workingDays.includes((day + 6) % 7);
  return false;
}

function workingDaysLabel(vendor) {
  const days = Array.isArray(vendor?.working_days) ? vendor.working_days.map(Number) : null;
  if (!days) return "All days";
  if (days.length === 0) return "No days";
  if (days.length === 7) return "All days";
  const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return days.sort((a, b) => a - b).map(day => labels[day]).join(", ");
}

function deriveVendorCommission(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.reduce((sum, item) => {
    if (item?.vendorCommissionNaira !== null && item?.vendorCommissionNaira !== undefined) {
      return sum + toNaira(item.vendorCommissionNaira);
    }
    const lineTotal = toNaira(item?.price) * (toNaira(item?.qty) || 1);
    const rate = /food|meal|restaurant|kitchen|shawarma|snack|bakery/i.test(String(item?.category || ""))
      ? 0.15
      : 0.10;
    return sum + Math.round(lineTotal * rate);
  }, 0);
}

function orderVendorPayable(order) {
  const stored = toNaira(order?.vendor_payable);
  if (order?.vendor_payable !== null && order?.vendor_payable !== undefined && stored > 0) {
    return stored;
  }
  return Math.max(0, toNaira(order?.subtotal) - deriveVendorCommission(order));
}

function orderPlatformRevenue(order) {
  return Math.max(0, toNaira(order?.subtotal) - orderVendorPayable(order));
}

function vendorSummary(vendorId) {
  const orders = allOrders.filter(order => String(order.vendor_id) === String(vendorId));
  const delivered = orders.filter(isDelivered);
  const totalEarnings = delivered.reduce((sum, order) => sum + orderVendorPayable(order), 0);
  const pendingPayout = delivered
    .filter(order => (order.payout_status || "pending") !== "paid")
    .reduce((sum, order) => sum + orderVendorPayable(order), 0);
  const products = allProducts.filter(product => String(product.vendor_id) === String(vendorId));
  return {
    orders: orders.length,
    delivered: delivered.length,
    totalEarnings,
    pendingPayout,
    paidOut: Math.max(0, totalEarnings - pendingPayout),
    listings: products.length,
    inStockListings: products.filter(product => product.in_stock !== false).length
  };
}

function riderNameFor(order) {
  const direct = String(order?.rider_name || "").trim();
  if (direct) return direct;
  const legacy = String(order?.rider_info || "").trim();
  return legacy.replace(/\s*[-–|]?\s*\+?\d[\d\s-]{6,}\d\s*$/, "").trim() || legacy || "Unassigned rider";
}

function riderPhoneFor(order) {
  const direct = String(order?.rider_phone || "").trim();
  if (direct) return direct;
  const match = String(order?.rider_info || "").match(/(\+?\d[\d\s-]{6,}\d)/);
  return match ? match[1].replace(/[^\d+]/g, "") : "";
}

function statusPill(label, className = "") {
  return `<span class="status-pill ${className}"><span class="status-dot"></span>${escapeHtml(label)}</span>`;
}

function dispatchStatusClass(status) {
  const value = String(status || "paid");
  if (value === "delivered") return "ok";
  if (value === "preparing" || value === "ready_for_rider") return "warn";
  if (/cancel|refund/i.test(value)) return "danger";
  return "";
}

function payoutStatusClass(status) {
  const value = String(status || "pending");
  if (value === "paid") return "ok";
  if (value === "pending") return "warn";
  return "";
}

function buildCustomerGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if (isCancelled(order)) continue;
    const phone = normalizePhone(order.buyer_phone);
    const name = String(order.buyer_name || "Guest").trim() || "Guest";
    const key = phone ? `phone:${phone}` : `name:${name.toLowerCase()}`;
    const group = groups.get(key) || {
      key,
      name,
      phone,
      orders: 0,
      delivered: 0,
      totalSpent: 0,
      lastOrder: null
    };
    group.orders += 1;
    if (isDelivered(order)) group.delivered += 1;
    group.totalSpent += orderGross(order);
    if (!group.lastOrder || new Date(order.created_at) > new Date(group.lastOrder)) {
      group.lastOrder = order.created_at;
    }
    groups.set(key, group);
  }
  return Array.from(groups.values()).sort((a, b) => new Date(b.lastOrder || 0) - new Date(a.lastOrder || 0));
}

function buildRiderGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if (!order.rider_name && !order.rider_phone && !order.rider_info) continue;

    const phone = riderPhoneFor(order);
    const name = riderNameFor(order);
    const key = phone ? `phone:${normalizePhone(phone)}` : `name:${name.toLowerCase()}`;
    const group = groups.get(key) || {
      key,
      name,
      phone,
      orders: 0,
      active: 0,
      delivered: 0,
      pendingPayout: 0,
      lastOrder: null
    };
    group.orders += 1;
    if (isActiveOrder(order)) group.active += 1;
    if (isDelivered(order)) group.delivered += 1;
    if (isDelivered(order) && (order.rider_payout_status || "pending") !== "paid") {
      group.pendingPayout += toNaira(order.delivery_fee);
    }
    if (!group.lastOrder || new Date(order.created_at) > new Date(group.lastOrder)) {
      group.lastOrder = order.created_at;
    }
    groups.set(key, group);
  }
  return Array.from(groups.values()).sort((a, b) => b.active - a.active || b.orders - a.orders);
}

function buildZoneGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if (isCancelled(order)) continue;
    const zone = String(order.delivery_zone || "Ado-Ekiti").trim() || "Ado-Ekiti";
    const group = groups.get(zone) || {
      zone,
      orders: 0,
      delivered: 0,
      fees: [],
      commission: 0,
      vendors: new Set()
    };
    group.orders += 1;
    if (isDelivered(order)) {
      group.delivered += 1;
      group.commission += orderPlatformRevenue(order);
    }
    group.fees.push(toNaira(order.delivery_fee));
    if (order.vendor_id) group.vendors.add(String(order.vendor_id));
    groups.set(zone, group);
  }
  return Array.from(groups.values()).sort((a, b) => b.orders - a.orders);
}

function buildVendorPayoutGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if (!isDelivered(order)) continue;
    if ((order.payout_status || "pending") === "paid") continue;
    if (!order.vendor_id) continue;

    const payable = orderVendorPayable(order);
    const group = groups.get(order.vendor_id) || {
      vendorId: order.vendor_id,
      orders: [],
      total: 0,
      subtotal: 0,
      commission: 0
    };
    group.orders.push(order);
    group.total += payable;
    group.subtotal += toNaira(order.subtotal);
    group.commission += orderPlatformRevenue(order);
    groups.set(order.vendor_id, group);
  }
  return Array.from(groups.values()).sort((a, b) => b.total - a.total);
}

function buildRiderPayoutGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if (!isDelivered(order)) continue;
    if ((order.rider_payout_status || "pending") === "paid") continue;

    const phone = riderPhoneFor(order);
    const name = riderNameFor(order);
    const key = phone ? `phone:${normalizePhone(phone)}` : `name:${name.toLowerCase()}`;
    const group = groups.get(key) || {
      key,
      name,
      phone,
      orders: [],
      total: 0
    };
    group.orders.push(order);
    group.total += toNaira(order.delivery_fee);
    groups.set(key, group);
  }
  return Array.from(groups.values()).sort((a, b) => b.total - a.total);
}

function renderDashboard() {
  const customers = buildCustomerGroups();
  const riders = buildRiderGroups();
  const delivered = allOrders.filter(isDelivered);
  const pending = allOrders.filter(isActiveOrder);
  const cancelled = allOrders.filter(isCancelled);
  const validOrders = allOrders.filter(order => !isCancelled(order));
  const grossSales = validOrders.reduce((sum, order) => sum + orderGross(order), 0);
  const platformRevenue = delivered.reduce((sum, order) => sum + orderPlatformRevenue(order), 0);
  const repeaters = customers.filter(customer => customer.orders >= 2).length;
  const inactive = customers.filter(customer => {
    if (!customer.lastOrder) return false;
    return Date.now() - new Date(customer.lastOrder).getTime() > THIRTY_DAYS_MS;
  }).length;
  const openStores = allStores.filter(store => isStoreOpenNow(store)).length;
  const onlineRiders = riders.filter(rider => rider.active > 0).length;

  setText("kpiGrossSales", formatMoney(grossSales));
  setText("kpiDelivered", formatNumber(delivered.length));
  setText("kpiOrders", formatNumber(allOrders.length));
  setText("kpiCustomers", formatNumber(customers.length));

  setText("orderPending", formatNumber(pending.length));
  setText("orderCompleted", formatNumber(delivered.length));
  setText("orderRevenue", formatMoney(platformRevenue));
  setText("orderCancelled", formatNumber(cancelled.length));

  setText("customerTotal", formatNumber(customers.length));
  setText("customerRepeaters", formatNumber(repeaters));
  setText("customerInactive", formatNumber(inactive));

  setText("vendorTotal", formatNumber(allStores.length));
  setText("vendorOpen", formatNumber(openStores));
  setText("vendorClosed", formatNumber(Math.max(0, allStores.length - openStores)));

  setText("riderTotal", formatNumber(riders.length));
  setText("riderOnline", formatNumber(onlineRiders));
  setText("riderOffline", formatNumber(Math.max(0, riders.length - onlineRiders)));

  if (navOrdersCount) {
    navOrdersCount.textContent = formatNumber(pending.length);
    navOrdersCount.classList.toggle("hidden", pending.length === 0);
  }
}

function renderOrders() {
  if (!ordersList) return;
  const filterVal = statusFilter?.value || "all";
  const rows = filterVal === "all"
    ? allOrders
    : allOrders.filter(order => {
      const current = order.dispatch_status || "paid";
      return filterVal === "paid"
        ? current === "paid" || current === "pending"
        : current === filterVal;
    });

  if (!rows.length) {
    ordersList.innerHTML = `<div class="table-empty">No orders match this filter.</div>`;
    return;
  }

  ordersList.innerHTML = `
    <div class="order-list">
      ${rows.map(order => {
        const store = allStores.find(item => String(item.id) === String(order.vendor_id)) || {};
        const orderRef = String(order.order_code || order.id || "").slice(0, 16);
        const dispatchStatus = order.dispatch_status || "paid";
        const itemsText = itemsSummary(order);
        const riderName = riderNameFor(order);
        const riderPhone = riderPhoneFor(order);
        const hasRider = Boolean(order.rider_name || order.rider_phone || order.rider_info);
        const riderLabel = hasRider
          ? `${riderName}${riderPhone ? ` (${riderPhone})` : ""}`
          : "Unassigned";
        const buyerPhone = order.pii_redacted ? "Redacted (24h)" : (order.buyer_phone || "Not provided");
        const sellerNoteText = order.seller_note ? ` Note to seller: ${order.seller_note}.` : "";
        const vendorText = `Zelo Order #${orderRef} for ${store.name || "Store"}: ${itemsText}. Buyer area: ${order.delivery_zone || "Ado-Ekiti"}.${sellerNoteText} Please confirm prep.`;
        const riderText = `Zelo Pickup #${orderRef} via ${order.courier_name || "3rd-Party Rider"} at ${store.name || "Store"} (${store.address || "Ado-Ekiti"}) -> Dropoff: ${order.delivery_zone || "Ado-Ekiti"}. Rider fee collected: ₦${Number(order.delivery_fee || 0)} (Zelo owes rider; nothing to collect from buyer).`;
        const codeBadge = order.delivery_code_verified
          ? statusPill("Code verified", "ok")
          : statusPill("Code pending", "warn");

        return `
          <article class="order-row">
            <div class="order-head">
              <div>
                <div class="order-code">#${escapeHtml(orderRef)}</div>
                <div class="order-vendor">${escapeHtml(store.name || "Store")}</div>
              </div>
              <div class="order-badges">
                ${statusPill(formatStatus(dispatchStatus), dispatchStatusClass(dispatchStatus))}
                ${order.is_gift ? statusPill("Gift Drop", "ok") : ""}
                ${codeBadge}
              </div>
            </div>
            <div class="order-grid">
              <div class="order-field">
                <span>Items</span>
                <strong title="${escapeHtml(itemsText)}">${escapeHtml(itemsText)}</strong>
              </div>
              <div class="order-field">
                <span>Buyer</span>
                <strong>${escapeHtml(buyerPhone)}</strong>
              </div>
              <div class="order-field">
                <span>Zone</span>
                <strong>${escapeHtml(order.delivery_zone || "—")}</strong>
              </div>
              <div class="order-field">
                <span>Rider</span>
                <strong>${escapeHtml(riderLabel)}</strong>
              </div>
            </div>
            <div class="order-values">
              <span>Items <strong>${formatMoney(order.subtotal ?? order.total_amount)}</strong></span>
              <span>Vendor payable <strong>${formatMoney(orderVendorPayable(order))}</strong></span>
              <span>Rider fee <strong>${formatMoney(order.delivery_fee)}</strong></span>
            </div>
            ${order.is_gift ? `
              <div class="order-note" style="background:#F0FDF4;border-color:#BBF7D0;color:#166534;">
                <strong>🎁 Gift Drop:</strong> ${escapeHtml(order.recipient_name || "Recipient")}${order.recipient_phone ? ` · ${escapeHtml(order.recipient_phone)}` : ""}${order.gift_message ? ` — “${escapeHtml(order.gift_message)}”` : ""}
              </div>
            ` : ""}
            ${Array.isArray(order.group_breakdown) && order.group_breakdown.length ? `
              <div class="order-note" style="background:#ECFDF5;border-color:#A7F3D0;color:#065F46;">
                <strong>👥 Group order breakdown</strong>
                ${order.group_breakdown.map(person => `
                  <div style="margin-top:4px;"><strong>${escapeHtml(person.name || "Guest")}</strong>: ${(person.items || []).map(item => `${escapeHtml(item.qty)}× ${escapeHtml(item.name)}${item.sellerNote ? ` (${escapeHtml(item.sellerNote)})` : ""}`).join(", ")}</div>
                `).join("")}
              </div>
            ` : ""}
            ${order.seller_note ? `
              <div class="order-note">
                <strong>Note to seller:</strong> ${escapeHtml(order.seller_note)}
              </div>
            ` : ""}
            <div class="order-footer">
              <details class="dispatch-details">
                <summary>${svgIcon("bike")} ${hasRider ? "Edit dispatch" : "Assign / dispatch"}</summary>
                <div class="dispatch-panel">
                  <div class="dispatch-grid">
                    <label class="field">
                      <span>Rider name</span>
                      <input type="text" id="admin_rider_name_${escapeHtml(order.id)}" value="${escapeHtml(order.rider_name || "")}" placeholder="e.g. Musa">
                    </label>
                    <label class="field">
                      <span>Rider phone</span>
                      <input type="tel" id="admin_rider_phone_${escapeHtml(order.id)}" value="${escapeHtml(order.rider_phone || "")}" placeholder="e.g. 08031234567">
                    </label>
                    <button type="button" class="btn btn-secondary" data-action="save-rider" data-order-id="${escapeHtml(order.id)}">
                      Save rider
                    </button>
                  </div>
                  <div class="button-row">
                    <a class="btn btn-secondary btn-small" href="${escapeHtml(waLink(store.phone || store.whatsapp_phone, vendorText))}" target="_blank" rel="noopener">
                      ${svgIcon("message", "icon icon-sm")} WhatsApp vendor
                    </a>
                    <a class="btn btn-secondary btn-small" href="${escapeHtml(waLink("", riderText))}" target="_blank" rel="noopener">
                      ${svgIcon("message", "icon icon-sm")} WhatsApp rider dispatch
                    </a>
                  </div>
                </div>
              </details>
              ${!order.delivery_code_verified ? `
                <button type="button" class="btn btn-primary btn-small" data-action="verify-deliver" data-order-id="${escapeHtml(order.id)}">
                  ${svgIcon("check", "icon icon-sm")} Verify &amp; mark delivered
                </button>
              ` : statusPill("Delivered", "ok")}
            </div>
          </article>
        `;
      }).join("")}
    </div>
  `;
}

function renderStores() {
  if (!storesList) return;
  if (!allStores.length) {
    storesList.innerHTML = `<div class="table-empty">No stores found.</div>`;
    return;
  }

  storesList.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Vendor</th>
            <th>Status</th>
            <th>Hours</th>
            <th>Orders</th>
            <th class="num">Total Earned</th>
            <th class="actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${allStores.map(store => {
            const active = store.is_active === true;
            const openNow = isStoreOpenNow(store);
            const payoutReady = Boolean(store.paystack_subaccount_code);
            const summary = vendorSummary(store.id);
            const stateLabel = !active
              ? (payoutReady ? "Paused" : "Pending review")
              : (openNow ? "Open now" : "Closed now");
            const stateClass = active ? (openNow ? "ok" : "warn") : "";
            const blocked = !active && !payoutReady;
            const opening = String(store.opening_time || "").slice(0, 5);
            const closing = String(store.closing_time || "").slice(0, 5);
            const hours = opening && closing
              ? `${opening}–${closing} · ${workingDaysLabel(store)}`
              : "Hours not set";
            return `
              <tr class="table-row-clickable" data-action="view-vendor" data-store-id="${escapeHtml(store.id)}" title="Open ${escapeHtml(store.name)} details">
                <td>
                  <div class="table-primary">${escapeHtml(store.name)}</div>
                  <div class="table-sub">${escapeHtml(store.address || "Ado-Ekiti")} · ${payoutReady ? "Payouts ready" : "Payout setup incomplete"}</div>
                </td>
                <td>
                  ${statusPill(stateLabel, stateClass)}
                  <div class="table-sub">${summary.orders} orders · ${summary.delivered} delivered</div>
                </td>
                <td>${escapeHtml(hours)}</td>
                <td>${formatNumber(summary.orders)}</td>
                <td class="num">${formatMoney(summary.totalEarnings)}</td>
                <td class="actions">
                  <button type="button" class="btn btn-secondary btn-small" data-action="view-vendor" data-store-id="${escapeHtml(store.id)}">Details</button>
                  <button type="button" class="btn btn-secondary btn-small" data-action="toggle-store" data-store-id="${escapeHtml(store.id)}" data-next="${active ? "false" : "true"}" ${blocked ? "disabled" : ""}>
                    ${active ? "Pause" : (payoutReady ? "Activate" : "Payout pending")}
                  </button>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function showVendorDetail(vendorId) {
  selectedVendorId = vendorId;
  renderVendorDetail();
  document.getElementById("vendorDetailCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function hideVendorDetail() {
  selectedVendorId = null;
  document.getElementById("vendorDetailCard")?.classList.add("hidden");
}

function renderVendorDetail() {
  const card = document.getElementById("vendorDetailCard");
  const body = document.getElementById("vendorDetailBody");
  const title = document.getElementById("vendorDetailTitle");
  if (!card || !body || !title) return;

  const store = selectedVendorId
    ? allStores.find(item => String(item.id) === String(selectedVendorId))
    : null;
  if (!store) {
    card.classList.add("hidden");
    return;
  }

  const summary = vendorSummary(store.id);
  const active = store.is_active === true;
  const openNow = isStoreOpenNow(store);
  const payoutReady = Boolean(store.paystack_subaccount_code);
  const blocked = !active && !payoutReady;
  const stateLabel = !active
    ? (payoutReady ? "Paused" : "Pending review")
    : (openNow ? "Open now" : "Closed now");
  const stateClass = active ? (openNow ? "ok" : "warn") : "";
  const orders = allOrders.filter(order => String(order.vendor_id) === String(store.id));
  const products = allProducts.filter(product => String(product.vendor_id) === String(store.id));
  const opening = String(store.opening_time || "").slice(0, 5);
  const closing = String(store.closing_time || "").slice(0, 5);
  const hours = opening && closing
    ? `${opening}–${closing} · ${workingDaysLabel(store)}`
    : "Hours not set";
  const accountNumber = String(store.payout_acct_number || "").trim();
  const accountDisplay = accountNumber || "No account saved";

  title.textContent = store.name || "Vendor";

  const orderRows = orders.slice(0, 20).map(order => {
    const status = order.dispatch_status || "paid";
    const payoutStatus = order.payout_status || "pending";
    return `
      <tr>
        <td><span class="table-primary">#${escapeHtml(String(order.order_code || order.id || "").slice(0, 16))}</span></td>
        <td>${statusPill(formatStatus(status), dispatchStatusClass(status))}</td>
        <td>${escapeHtml(itemsSummary(order))}</td>
        <td class="num">${formatMoney(orderVendorPayable(order))}</td>
        <td>${statusPill(formatStatus(payoutStatus), payoutStatusClass(payoutStatus))}</td>
        <td>${escapeHtml(formatAdminDate(order.created_at))}</td>
      </tr>
    `;
  }).join("");

  const listingRows = products.map(product => `
    <tr>
      <td><span class="table-primary">${escapeHtml(product.name || "Item")}</span></td>
      <td>${escapeHtml(product.category || "General")}</td>
      <td class="num">${formatMoney(product.price)}</td>
      <td>${product.in_stock === false ? statusPill("Out of stock", "warn") : statusPill("In stock", "ok")}</td>
    </tr>
  `).join("");

  body.innerHTML = `
    <div class="detail-header">
      <div>
        <div class="detail-title-row">
          <h3 class="detail-title">${escapeHtml(store.name)}</h3>
          ${statusPill(stateLabel, stateClass)}
        </div>
        <p class="detail-subtitle">${escapeHtml(store.address || "Ado-Ekiti")} · ${escapeHtml(hours)}</p>
      </div>
      <div class="button-row">
        <button type="button" class="btn btn-secondary" data-action="toggle-store" data-store-id="${escapeHtml(store.id)}" data-next="${active ? "false" : "true"}" ${blocked ? "disabled" : ""}>
          ${active ? "Pause Store" : (payoutReady ? "Approve & Activate" : "Payout setup pending")}
        </button>
        ${accountNumber ? `
          <button type="button" class="btn btn-secondary" data-action="copy-account" data-account="${escapeHtml(accountNumber)}">
            ${svgIcon("copy", "icon icon-sm")} Copy account
          </button>
        ` : ""}
        <button type="button" class="btn btn-secondary" data-action="open-payouts">Payouts &amp; Ledger</button>
      </div>
    </div>

    <div class="detail-metrics">
      <div class="detail-metric">
        <span class="detail-metric-value">${formatMoney(summary.totalEarnings)}</span>
        <span class="detail-metric-label">Total earned</span>
      </div>
      <div class="detail-metric">
        <span class="detail-metric-value">${formatMoney(summary.pendingPayout)}</span>
        <span class="detail-metric-label">Pending payout</span>
      </div>
      <div class="detail-metric">
        <span class="detail-metric-value">${formatMoney(summary.paidOut)}</span>
        <span class="detail-metric-label">Paid out</span>
      </div>
      <div class="detail-metric">
        <span class="detail-metric-value">${formatNumber(summary.orders)}</span>
        <span class="detail-metric-label">Orders</span>
      </div>
      <div class="detail-metric">
        <span class="detail-metric-value">${formatNumber(summary.delivered)}</span>
        <span class="detail-metric-label">Delivered</span>
      </div>
      <div class="detail-metric">
        <span class="detail-metric-value">${formatNumber(summary.inStockListings)}/${formatNumber(summary.listings)}</span>
        <span class="detail-metric-label">Listings in stock</span>
      </div>
    </div>

    <div class="detail-section">
      <h3>Store Details</h3>
      <dl class="detail-list">
        <div>
          <dt>Hours</dt>
          <dd>${escapeHtml(hours)}</dd>
        </div>
        <div>
          <dt>GPS pickup</dt>
          <dd>${store.latitude != null && store.longitude != null
            ? `${escapeHtml(Number(store.latitude).toFixed(6))}, ${escapeHtml(Number(store.longitude).toFixed(6))}`
            : "Not set · base fee fallback"}</dd>
        </div>
        <div>
          <dt>Delivery radius</dt>
          <dd>${escapeHtml(String(store.max_delivery_radius_km ?? 15))} km</dd>
        </div>
        <div>
          <dt>Payout bank</dt>
          <dd>${escapeHtml(store.payout_bank || "Bank not set")}</dd>
        </div>
        <div>
          <dt>Account name</dt>
          <dd>${escapeHtml(store.payout_acct_name || "Account name missing")}</dd>
        </div>
        <div>
          <dt>Account number</dt>
          <dd>
            ${accountNumber
              ? `<code class="account-number">${escapeHtml(accountNumber)}</code>
                 <button type="button" class="btn btn-secondary btn-small" data-action="copy-account" data-account="${escapeHtml(accountNumber)}">
                   ${svgIcon("copy", "icon icon-sm")} Copy
                 </button>`
              : escapeHtml(accountDisplay)}
          </dd>
        </div>
        <div>
          <dt>Paystack subaccount</dt>
          <dd>${escapeHtml(store.paystack_subaccount_code || "Not created")}</dd>
        </div>
        <div>
          <dt>Listings</dt>
          <dd>${formatNumber(summary.listings)} total · ${formatNumber(summary.inStockListings)} in stock</dd>
        </div>
      </dl>
    </div>

    <div class="detail-section">
      <h3>Recent Orders</h3>
      ${orders.length ? `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Status</th>
                <th>Items</th>
                <th class="num">Vendor Payout</th>
                <th>Payout</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>${orderRows}</tbody>
          </table>
        </div>
        ${orders.length > 20 ? `<p class="table-sub">Showing the latest 20 of ${formatNumber(orders.length)} orders.</p>` : ""}
      ` : `<div class="table-empty">No orders for this vendor yet.</div>`}
    </div>

    <div class="detail-section">
      <h3>Listings</h3>
      ${products.length ? `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th class="num">Price</th>
                <th>Stock</th>
              </tr>
            </thead>
            <tbody>${listingRows}</tbody>
          </table>
        </div>
      ` : `<div class="table-empty">No listings for this vendor yet.</div>`}
    </div>

  `;
  card.classList.remove("hidden");
}

function renderRiders() {
  if (!ridersList) return;
  const riders = buildRiderGroups();
  if (!riders.length) {
    ridersList.innerHTML = `<div class="table-empty">No rider assignments yet.</div>`;
    return;
  }

  ridersList.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Rider</th>
            <th>Phone</th>
            <th>Status</th>
            <th>Active</th>
            <th>Delivered</th>
            <th class="num">Pending Payout</th>
            <th>Last Order</th>
            <th class="actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${riders.map(rider => `
            <tr>
              <td><span class="table-primary">${escapeHtml(rider.name)}</span><div class="table-sub">${formatNumber(rider.orders)} total assignments</div></td>
              <td>${rider.phone ? escapeHtml(rider.phone) : "Not provided"}</td>
              <td>${rider.active > 0 ? statusPill("Online / Available", "ok") : statusPill("Offline")}</td>
              <td>${formatNumber(rider.active)}</td>
              <td>${formatNumber(rider.delivered)}</td>
              <td class="num">${formatMoney(rider.pendingPayout)}</td>
              <td>${escapeHtml(formatAdminDate(rider.lastOrder))}</td>
              <td class="actions">
                ${rider.phone ? `
                  <a class="btn btn-secondary btn-small" href="${escapeHtml(waLink(rider.phone, `Zelo dispatch update for ${rider.name}.`))}" target="_blank" rel="noopener">
                    ${svgIcon("message", "icon icon-sm")} WhatsApp
                  </a>
                ` : `<span class="muted">—</span>`}
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderCustomers() {
  if (!customersList) return;
  const customers = buildCustomerGroups();
  if (!customers.length) {
    customersList.innerHTML = `<div class="table-empty">No customers yet.</div>`;
    return;
  }

  customersList.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Buyer</th>
            <th>Phone</th>
            <th>Orders</th>
            <th>Delivered</th>
            <th class="num">Total Spent</th>
            <th>Last Order</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${customers.map(customer => {
            const inactive = customer.lastOrder
              && Date.now() - new Date(customer.lastOrder).getTime() > THIRTY_DAYS_MS;
            const statusLabel = inactive ? "Inactive" : (customer.orders >= 2 ? "Repeater" : "New");
            return `
              <tr>
                <td><span class="table-primary">${escapeHtml(customer.name)}</span></td>
                <td>${customer.phone ? escapeHtml(customer.phone) : "Not provided"}</td>
                <td>${formatNumber(customer.orders)}</td>
                <td>${formatNumber(customer.delivered)}</td>
                <td class="num">${formatMoney(customer.totalSpent)}</td>
                <td>${escapeHtml(formatAdminDate(customer.lastOrder))}</td>
                <td><span class="badge">${escapeHtml(statusLabel)}</span></td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderSettings() {
  if (!settingsBody) return;
  const zones = buildZoneGroups();
  const totalFees = zones.reduce((sum, zone) => sum + zone.fees.reduce((inner, fee) => inner + fee, 0), 0);
  const totalOrders = zones.reduce((sum, zone) => sum + zone.orders, 0);
  const averageFee = totalOrders ? totalFees / totalOrders : 0;
  const totalCommission = zones.reduce((sum, zone) => sum + zone.commission, 0);

  const zoneRows = zones.map(zone => {
    const minFee = zone.fees.length ? Math.min(...zone.fees) : 0;
    const maxFee = zone.fees.length ? Math.max(...zone.fees) : 0;
    const avgFee = zone.orders
      ? zone.fees.reduce((sum, fee) => sum + fee, 0) / zone.orders
      : 0;
    return `
      <tr>
        <td><span class="table-primary">${escapeHtml(zone.zone)}</span></td>
        <td>${formatNumber(zone.orders)}</td>
        <td>${formatNumber(zone.vendors.size)}</td>
        <td class="num">${formatMoney(avgFee)}</td>
        <td>${minFee === maxFee ? formatMoney(minFee) : `${formatMoney(minFee)} – ${formatMoney(maxFee)}`}</td>
        <td class="num">${formatMoney(zone.commission)}</td>
      </tr>
    `;
  }).join("");

  const vendorRows = allStores.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))).map(store => `
    <tr>
      <td><span class="table-primary">${escapeHtml(store.name || "Vendor")}</span></td>
      <td>${escapeHtml(store.zone || "Ado-Ekiti")}</td>
      <td class="num">${formatMoney(store.delivery_fee)}</td>
      <td>${isStoreOpenNow(store) ? statusPill("Open now", "ok") : statusPill("Closed")}</td>
      <td>${escapeHtml(workingDaysLabel(store))}</td>
    </tr>
  `).join("");

  settingsBody.innerHTML = `
    <div class="metric-row">
      <div class="metric-row-item">
        <span class="metric-row-value">${formatNumber(zones.length)}</span>
        <span class="metric-row-label">Delivery Zones</span>
      </div>
      <div class="metric-row-item">
        <span class="metric-row-value">${formatMoney(averageFee)}</span>
        <span class="metric-row-label">Average Delivery Fee</span>
      </div>
      <div class="metric-row-item">
        <span class="metric-row-value">${formatMoney(totalCommission)}</span>
        <span class="metric-row-label">Platform Commission</span>
      </div>
    </div>

    <div class="detail-section">
      <h3>Delivery Zones</h3>
      ${zones.length ? `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Zone</th>
                <th>Orders</th>
                <th>Vendors</th>
                <th class="num">Avg Fee</th>
                <th>Fee Range</th>
                <th class="num">Commission</th>
              </tr>
            </thead>
            <tbody>${zoneRows}</tbody>
          </table>
        </div>
      ` : `<div class="table-empty">No zone activity yet.</div>`}
    </div>

    <div class="detail-section">
      <h3>Vendor Fee Defaults</h3>
      ${allStores.length ? `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Zone</th>
                <th class="num">Base Delivery Fee</th>
                <th>Status</th>
                <th>Working Days</th>
              </tr>
            </thead>
            <tbody>${vendorRows}</tbody>
          </table>
        </div>
      ` : `<div class="table-empty">No vendor fee defaults found.</div>`}
    </div>

    <div class="detail-section">
      <h3>Commission Model</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Category Group</th>
              <th class="num">Fallback Rate</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><span class="table-primary">Food &amp; restaurant</span></td>
              <td class="num">15%</td>
              <td>Used when an order has no stored vendor commission.</td>
            </tr>
            <tr>
              <td><span class="table-primary">Other categories</span></td>
              <td class="num">10%</td>
              <td>Used when an order has no stored vendor commission.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <p class="notice">Zone fees and commission are derived from live orders and vendor defaults. Update the checkout and Worker configuration to change the underlying fee model.</p>
  `;
}

function renderPayouts() {
  const vendorGroups = buildVendorPayoutGroups();
  const riderGroups = buildRiderPayoutGroups();
  const pendingVendor = vendorGroups.reduce((sum, group) => sum + group.total, 0);
  const pendingRider = riderGroups.reduce((sum, group) => sum + group.total, 0);
  const platformRevenue = allOrders.filter(isDelivered).reduce((sum, order) => sum + orderPlatformRevenue(order), 0);

  if (payoutSummary) {
    payoutSummary.innerHTML = `
      <div class="metric-row-item">
        <span class="metric-row-value">${formatMoney(pendingVendor)}</span>
        <span class="metric-row-label">Pending Vendor Payouts</span>
      </div>
      <div class="metric-row-item">
        <span class="metric-row-value">${formatMoney(pendingRider)}</span>
        <span class="metric-row-label">Pending Rider Settlements</span>
      </div>
      <div class="metric-row-item">
        <span class="metric-row-value">${formatMoney(platformRevenue)}</span>
        <span class="metric-row-label">Platform Commission</span>
      </div>
    `;
  }

  if (!vendorGroups.length) {
    vendorPayoutsList.innerHTML = `<div class="table-empty">No pending vendor payouts. Every delivered order is settled.</div>`;
  } else {
    vendorPayoutsList.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Vendor Name</th>
              <th>Bank / Acct Name</th>
              <th>Account Number</th>
              <th class="num">Pending Balance</th>
              <th class="actions">Action</th>
            </tr>
          </thead>
          <tbody>
            ${vendorGroups.map(group => {
              const store = allStores.find(item => String(item.id) === String(group.vendorId)) || {};
              const bank = store.payout_bank || "Bank not set";
              const acctName = store.payout_acct_name || "Account name missing";
              const accountNumber = String(store.payout_acct_number || "").trim();
              return `
                <tr>
                  <td>
                    <span class="table-primary">${escapeHtml(store.name || "Vendor")}</span>
                    <div class="table-sub">${formatNumber(group.orders.length)} pending order${group.orders.length === 1 ? "" : "s"}</div>
                  </td>
                  <td>${escapeHtml(bank)}<div class="table-sub">${escapeHtml(acctName)}</div></td>
                  <td>
                    ${accountNumber ? `
                      <code class="account-number">${escapeHtml(accountNumber)}</code>
                      <button type="button" class="btn btn-secondary btn-small" data-action="copy-account" data-account="${escapeHtml(accountNumber)}">
                        ${svgIcon("copy", "icon icon-sm")} Copy
                      </button>
                    ` : `<span class="table-sub">No account saved</span>`}
                  </td>
                  <td class="num">${formatMoney(group.total)}</td>
                  <td class="actions">
                    <button type="button" class="btn btn-primary btn-small" data-action="pay-vendor" data-vendor-id="${escapeHtml(group.vendorId)}">
                      Mark as Paid
                    </button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  if (!riderGroups.length) {
    riderPayoutsList.innerHTML = `<div class="table-empty">No pending rider settlements. Every delivered order is settled.</div>`;
  } else {
    riderPayoutsList.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Rider Name</th>
              <th>Phone</th>
              <th>Deliveries</th>
              <th class="num">Pending Balance</th>
              <th class="actions">Action</th>
            </tr>
          </thead>
          <tbody>
            ${riderGroups.map(group => `
              <tr>
                <td><span class="table-primary">${escapeHtml(group.name)}</span></td>
                <td>${group.phone ? escapeHtml(group.phone) : "Not provided"}</td>
                <td>${formatNumber(group.orders.length)}</td>
                <td class="num">${formatMoney(group.total)}</td>
                <td class="actions">
                  <button type="button" class="btn btn-primary btn-small" data-action="pay-rider" data-rider-key="${escapeHtml(group.key)}">
                    Mark as Paid
                  </button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }
}

function showView(view) {
  const meta = VIEW_META[view] || VIEW_META.dashboard;
  currentView = VIEW_META[view] ? view : "dashboard";

  document.querySelectorAll(".nav-item[data-view]").forEach(item => {
    const active = item.getAttribute("data-view") === currentView;
    item.classList.toggle("active", active);
    item.setAttribute("aria-current", active ? "page" : "false");
  });

  document.querySelectorAll(".view").forEach(section => {
    section.classList.toggle("hidden", section.id !== meta.id);
  });

  pageTitle.textContent = meta.title;
  pageCrumb.textContent = `Home > ${meta.title}`;

  if (currentView === "dashboard") renderDashboard();
  if (currentView === "orders") renderOrders();
  if (currentView === "vendors") renderStores();
  if (currentView === "riders") renderRiders();
  if (currentView === "customers") renderCustomers();
  if (currentView === "payouts") renderPayouts();
  if (currentView === "settings") renderSettings();

  closeSidebar();
}

function openSidebar() {
  dashView.classList.add("sidebar-open");
  sidebarToggle?.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  dashView.classList.remove("sidebar-open");
  sidebarToggle?.setAttribute("aria-expanded", "false");
}

function showReceipt({ boxId, textId, linkId, text, phone }) {
  const box = document.getElementById(boxId);
  const textarea = document.getElementById(textId);
  const link = document.getElementById(linkId);
  textarea.value = text;
  link.href = waLink(phone, text);
  box.classList.remove("hidden");
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function copyTextToClipboard(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(message, "success");
  } catch {
    const helper = document.createElement("textarea");
    helper.className = "clipboard-helper";
    helper.value = text;
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    document.execCommand("copy");
    helper.remove();
    showToast(message, "success");
  }
}

async function copyReceipt(textId) {
  const textarea = document.getElementById(textId);
  await copyTextToClipboard(textarea.value, "Receipt copied. Paste it into WhatsApp.");
}

async function getFreshAccessToken(forceRefresh = false) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) return "";

    const expiresSoon =
      session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000;

    if (!forceRefresh && !expiresSoon) return session.access_token;

    const { data, error } = await sb.auth.refreshSession();
    if (!error && data?.session?.access_token) return data.session.access_token;

    if (error) console.warn("Could not refresh admin session:", error.message || error);
    return session.access_token;
  } catch (err) {
    console.warn("Could not refresh admin session:", err);
    return "";
  }
}

async function fetchAdminSnapshot() {
  const workerUrl = String((window.ZELO_CONFIG || {}).WORKER_URL || "").replace(/\/$/, "");
  if (!workerUrl) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getFreshAccessToken(attempt > 0);
    if (!token) return null;
    try {
      const res = await fetch(`${workerUrl}/api/admin/data`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
      });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) {
        console.warn("Admin snapshot unavailable:", res.status);
        return null;
      }
      const data = await res.json();
      return Array.isArray(data?.orders) ? data : null;
    } catch (err) {
      console.warn("Admin snapshot request failed:", err);
      return null;
    }
  }

  return null;
}

function showLoginScreen(message = "") {
  document.getElementById("sessionBoot")?.classList.add("hidden");
  loginMsg.textContent = message;
  loginView.classList.remove("hidden");
  dashView.classList.add("hidden");
  sessionBar.classList.add("hidden");
  closeSidebar();
}

function showDashboardScreen() {
  document.getElementById("sessionBoot")?.classList.add("hidden");
  loginView.classList.add("hidden");
  dashView.classList.remove("hidden");
  sessionBar.classList.remove("hidden");
}

async function postDeliveryVerification(orderId, code) {
  const workerUrl = String((window.ZELO_CONFIG || {}).WORKER_URL || "").replace(/\/$/, "");
  if (!workerUrl) {
    return { status: 0, data: { error: "Verification service is not configured" } };
  }

  let last = { status: 0, data: { error: "Verification service unavailable" } };
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getFreshAccessToken(attempt > 0);
    if (!token) {
      return { status: 401, data: { error: "Your session has expired. Please sign in again." } };
    }

    try {
      const res = await fetch(`${workerUrl}/api/verify-delivery`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ orderId, code })
      });
      const data = await res.json().catch(() => ({}));
      last = { status: res.status, data };
      if (res.status !== 401) return last;
    } catch (err) {
      return { status: 0, data: { error: err.message } };
    }
  }

  return last;
}

async function checkAdmin(user) {
  if (!user) {
    showLoginScreen();
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.user) {
      showLoginScreen("Your session expired. Please sign in again.");
      return;
    }
    console.warn("Admin session exists but the access token could not be refreshed yet");
  }

  let adminRes = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    adminRes = await sb
      .from("admin_users")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!adminRes.error) break;
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 300));
  }

  if (adminRes?.error) {
    console.error("Admin access check failed:", adminRes.error);
    showLoginScreen("Could not verify admin access right now. Please refresh and try again.");
    return;
  }

  if (!adminRes?.data) {
    await sb.auth.signOut();
    showLoginScreen("This account is not listed in admin_users.");
    return;
  }

  adminEmail.textContent = user.email || "";
  loginMsg.textContent = "";
  showDashboardScreen();
  await loadAll();

  if (pendingVerify) {
    const pending = pendingVerify;
    pendingVerify = null;
    const result = await postDeliveryVerification(pending.orderId, pending.code);
    if (result.status >= 200 && result.status < 300) {
      showToast("Signed in and delivery confirmed.", "success");
      await loadAll();
    } else if (result.status === 401) {
      pendingVerify = pending;
      showToast("Your session is still expired. Please sign in again.", "warning");
    } else {
      showToast(friendlyError(result.data?.error, "Could not verify the saved delivery code."), "error");
    }
  }
}

async function fetchAdminOrders() {
  const attempts = [
    `${ORDER_COLUMNS},${SETTLEMENT_COLUMNS},seller_note,${RETENTION_COLUMNS}`,
    `${ORDER_COLUMNS},${SETTLEMENT_COLUMNS},seller_note`,
    `${ORDER_COLUMNS},${SETTLEMENT_COLUMNS}`,
    `${ORDER_COLUMNS},seller_note,${RETENTION_COLUMNS}`,
    `${ORDER_COLUMNS},seller_note`,
    ORDER_COLUMNS
  ];
  let lastError = null;

  for (const select of attempts) {
    const result = await sb
      .from("orders")
      .select(select)
      .order("created_at", { ascending: false });

    if (!result.error) {
      settlementSchemaReady = select.includes("vendor_payable");
      return result;
    }
    lastError = result.error;
  }

  console.error("Order columns unavailable, using last fallback error:", lastError);
  settlementSchemaReady = false;
  return { data: null, error: lastError };
}

async function fetchAdminStores() {
  const { data, error } = await sb.rpc("zelo_admin_list_vendors");
  if (!error) return { data: data || [], error: null };
  if (/function|schema cache|does not exist|could not find/i.test(error.message || "")) {
    return sb.from("vendors").select("*");
  }
  return { data: null, error };
}

async function loadAll() {
  const snapshot = await fetchAdminSnapshot();
  if (snapshot) {
    allOrders = snapshot.orders || [];
    allStores = snapshot.stores || [];
    allProducts = snapshot.products || [];
    settlementSchemaReady = snapshot.settlementReady !== false;
    renderDashboard();
    renderOrders();
    renderRiders();
    renderCustomers();
    renderSettings();
    renderStores();
    renderPayouts();
    if (selectedVendorId) renderVendorDetail();
    return;
  }

  const [ordersRes, storesRes, productsRes] = await Promise.all([
    fetchAdminOrders(),
    fetchAdminStores(),
    sb.from("products").select("id,vendor_id,name,in_stock,created_at")
  ]);

  if (ordersRes.error) console.error("Admin order load failed:", ordersRes.error);
  if (storesRes.error) console.error("Admin store load failed:", storesRes.error);
  if (productsRes.error) console.error("Admin product load failed:", productsRes.error);

  allOrders = ordersRes.error ? [] : (ordersRes.data || []);
  allStores = storesRes.error ? [] : (storesRes.data || []);
  allProducts = productsRes.error ? [] : (productsRes.data || []);

  renderDashboard();

  if (ordersRes.error) {
    const message = `<div class="table-empty">${escapeHtml(friendlyError(ordersRes.error, "Could not load orders right now. Please refresh and try again."))}</div>`;
    ordersList.innerHTML = message;
    ridersList.innerHTML = message;
    customersList.innerHTML = message;
    settingsBody.innerHTML = message;
  } else {
    renderOrders();
    renderRiders();
    renderCustomers();
    renderSettings();
  }

  if (storesRes.error) {
    storesList.innerHTML = `<div class="table-empty">${escapeHtml(friendlyError(storesRes.error, "Could not load stores right now. Please refresh and try again."))}</div>`;
  } else {
    renderStores();
  }

  renderPayouts();
  if (selectedVendorId) renderVendorDetail();
}

async function saveRider(orderId) {
  const name = document.getElementById("admin_rider_name_" + orderId).value.trim();
  const phone = document.getElementById("admin_rider_phone_" + orderId).value.trim();
  const cleanPhone = phone.replace(/[\s-]/g, "");

  if (!name && !phone) {
    showToast("Enter the rider's name or phone number.", "warning");
    return;
  }
  if (phone && !/^\+?\d{7,15}$/.test(cleanPhone)) {
    showToast("Enter a valid rider phone number.", "warning");
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    showToast("Your session expired. Please sign in again.", "warning");
    return;
  }

  const legacyInfo = [name, cleanPhone].filter(Boolean).join(" - ");
  const { error } = await sb
    .from("orders")
    .update({
      rider_name: name || null,
      rider_phone: cleanPhone || null,
      rider_info: legacyInfo || null
    })
    .eq("id", orderId);

  if (error) {
    showToast(friendlyError(error, "Could not save rider details. Please try again."), "error");
    return;
  }

  showToast("Rider details saved.", "success");
  await loadAll();
}

async function verifyAndDeliver(orderId) {
  const code = await showPrompt({
    title: "Confirm delivery",
    message: "Enter the buyer's delivery code to confirm handoff. Newer orders use 6 digits; older orders may use 4.",
    label: "Delivery code",
    placeholder: "4–6 digit code",
    inputMode: "numeric",
    autocomplete: "one-time-code",
    maxLength: 6,
    confirmText: "Confirm delivery",
    validate: value => /^\d{4,6}$/.test(value) ? "" : "Enter the buyer's 4–6 digit delivery code."
  });
  if (code === null) return;

  const result = await postDeliveryVerification(orderId, code);

  if (result.status === 401) {
    pendingVerify = { orderId, code };
    showToast("Your admin session expired. Please sign in again. The delivery code has been saved and will be retried automatically.", "warning", 7000);
    await sb.auth.signOut();
    await checkAdmin(null);
    return;
  }

  if (result.status < 200 || result.status >= 300) {
    showToast(friendlyError(result.data?.error, "Could not verify delivery code."), "error");
    return;
  }

  pendingVerify = null;
  showToast("Delivery confirmed.", "success");
  await loadAll();
}

async function markVendorPaid(vendorId) {
  const group = buildVendorPayoutGroups().find(item => String(item.vendorId) === String(vendorId));
  if (!group) return;

  const store = allStores.find(item => String(item.id) === String(group.vendorId)) || {};
  const amount = group.total;
  const vendorLabel = store.name || "this vendor";
  const confirmed = await showConfirm({
    title: "Mark vendor payout as paid?",
    message: `Mark ₦${amount.toLocaleString()} as paid to ${vendorLabel}?\n\nThis covers ${group.orders.length} delivered order${group.orders.length === 1 ? "" : "s"}.`,
    confirmText: "Mark as paid"
  });
  if (!confirmed) return;

  const token = await getFreshAccessToken();
  if (!token) {
    showToast("Your session expired. Please sign in again.", "warning");
    return;
  }

  const batchId = crypto.randomUUID();
  const { error, count } = await sb
    .from("orders")
    .update({ payout_status: "paid", payout_batch_id: batchId })
    .in("id", group.orders.map(order => order.id))
    .eq("payout_status", "pending")
    .select("id", { count: "exact" });

  if (error) {
    showToast(friendlyError(error, "Could not mark vendor payout as paid. Please try again."), "error");
    return;
  }

  if (typeof count === "number" && count < group.orders.length) {
    showToast(`${group.orders.length - count} order(s) were already marked paid in another session and were skipped.\n\nBatch: ${batchId.slice(0, 8)}`, "warning", 7000);
  } else {
    showToast("Vendor payout marked as paid.", "success");
  }

  const text = `Zelo Payout Receipt (${batchId.slice(0, 8)}): Hi ${vendorLabel}, we have just sent ₦${amount.toLocaleString()} to your ${store.payout_bank || "bank"} account. This covers ${group.orders.length} orders after Zelo commission. Thank you!`;
  await loadAll();
  showReceipt({
    boxId: "vendorReceiptBox",
    textId: "vendorReceiptText",
    linkId: "vendorReceiptWa",
    text,
    phone: store.whatsapp_phone || store.phone || ""
  });
}

async function markRiderPaid(riderKey) {
  const group = buildRiderPayoutGroups().find(item => item.key === riderKey);
  if (!group) return;

  const amount = group.total;
  const confirmed = await showConfirm({
    title: "Mark rider settlement as paid?",
    message: `Mark ₦${amount.toLocaleString()} as paid to ${group.name}?\n\nThis covers ${group.orders.length} delivered order${group.orders.length === 1 ? "" : "s"}.`,
    confirmText: "Mark as paid"
  });
  if (!confirmed) return;

  const token = await getFreshAccessToken();
  if (!token) {
    showToast("Your session expired. Please sign in again.", "warning");
    return;
  }

  const batchId = crypto.randomUUID();
  const { error, count } = await sb
    .from("orders")
    .update({ rider_payout_status: "paid", payout_batch_id: batchId })
    .in("id", group.orders.map(order => order.id))
    .eq("rider_payout_status", "pending")
    .select("id", { count: "exact" });

  if (error) {
    showToast(friendlyError(error, "Could not mark rider settlement as paid. Please try again."), "error");
    return;
  }

  if (typeof count === "number" && count < group.orders.length) {
    showToast(`${group.orders.length - count} order(s) were already marked paid in another session and were skipped.\n\nBatch: ${batchId.slice(0, 8)}`, "warning", 7000);
  } else {
    showToast("Rider settlement marked as paid.", "success");
  }

  const text = `Zelo Dispatch Receipt (${batchId.slice(0, 8)}): Hi ${group.name}, we have transferred ₦${amount.toLocaleString()} to you for recent deliveries. Thank you!`;
  await loadAll();
  showReceipt({
    boxId: "riderReceiptBox",
    textId: "riderReceiptText",
    linkId: "riderReceiptWa",
    text,
    phone: group.phone
  });
}

async function toggleStore(storeId, nextActive) {
  const store = allStores.find(item => String(item.id) === String(storeId));
  if (nextActive && store && !store.paystack_subaccount_code) {
    showToast("This vendor must complete Paystack payout setup before the store can be activated.", "warning");
    return;
  }
  if (!nextActive) {
    const confirmed = await showConfirm({
      title: "Deactivate store?",
      message: `Deactivate ${store?.name || "this store"}? Buyers will no longer be able to order until it is reactivated.`,
      confirmText: "Deactivate",
      danger: true
    });
    if (!confirmed) return;
  }
  const { error } = await sb.from("vendors").update({ is_active: nextActive }).eq("id", storeId);
  if (error) {
    showToast(friendlyError(error, "Could not update store status. Please try again."), "error");
    return;
  }
  showToast(nextActive ? "Store activated." : "Store deactivated.", "success");
  await loadAll();
}

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const submitBtn = event.currentTarget.querySelector('button[type="submit"]');
  loginMsg.textContent = "Signing in...";
  submitBtn.disabled = true;
  submitBtn.textContent = "Signing in...";
  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      loginMsg.textContent = friendlyError(error, "Could not sign in. Check your email and password.");
      return;
    }
    await checkAdmin(data.user);
  } catch (err) {
    loginMsg.textContent = friendlyError(err, "Could not sign in. Check your email and password.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign In";
  }
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  await sb.auth.signOut();
  await checkAdmin(null);
});

document.getElementById("refreshBtn").addEventListener("click", loadAll);
statusFilter.addEventListener("change", renderOrders);

document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => showView(button.getAttribute("data-view")));
});

sidebarToggle.addEventListener("click", () => {
  if (dashView.classList.contains("sidebar-open")) closeSidebar();
  else openSidebar();
});
sidebarOverlay.addEventListener("click", closeSidebar);

ordersList.addEventListener("click", event => {
  const verifyBtn = event.target.closest('[data-action="verify-deliver"]');
  if (verifyBtn) {
    verifyAndDeliver(verifyBtn.getAttribute("data-order-id"));
    return;
  }

  const riderBtn = event.target.closest('[data-action="save-rider"]');
  if (riderBtn) {
    saveRider(riderBtn.getAttribute("data-order-id"));
  }
});

storesList.addEventListener("click", event => {
  const toggleBtn = event.target.closest('[data-action="toggle-store"]');
  if (toggleBtn) {
    toggleStore(toggleBtn.getAttribute("data-store-id"), toggleBtn.getAttribute("data-next") === "true");
    return;
  }

  const vendorTarget = event.target.closest('[data-action="view-vendor"]');
  if (vendorTarget) {
    showVendorDetail(vendorTarget.getAttribute("data-store-id"));
  }
});

document.getElementById("closeVendorDetailBtn").addEventListener("click", hideVendorDetail);

document.getElementById("vendorDetailBody").addEventListener("click", event => {
  const toggleBtn = event.target.closest('[data-action="toggle-store"]');
  if (toggleBtn) {
    toggleStore(toggleBtn.getAttribute("data-store-id"), toggleBtn.getAttribute("data-next") === "true");
    return;
  }

  const copyBtn = event.target.closest('[data-action="copy-account"]');
  if (copyBtn) {
    copyTextToClipboard(copyBtn.getAttribute("data-account"), "Account number copied");
    return;
  }

  const payoutsBtn = event.target.closest('[data-action="open-payouts"]');
  if (payoutsBtn) {
    showView("payouts");
  }
});

vendorPayoutsList.addEventListener("click", event => {
  const copyBtn = event.target.closest('[data-action="copy-account"]');
  if (copyBtn) {
    copyTextToClipboard(copyBtn.getAttribute("data-account"), "Account number copied");
    return;
  }

  const payBtn = event.target.closest('[data-action="pay-vendor"]');
  if (payBtn) markVendorPaid(payBtn.getAttribute("data-vendor-id"));
});

riderPayoutsList.addEventListener("click", event => {
  const btn = event.target.closest('[data-action="pay-rider"]');
  if (btn) markRiderPaid(btn.getAttribute("data-rider-key"));
});

document.getElementById("copyVendorReceipt").addEventListener("click", () => copyReceipt("vendorReceiptText"));
document.getElementById("copyRiderReceipt").addEventListener("click", () => copyReceipt("riderReceiptText"));

showView("dashboard");

sb.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") {
    showLoginScreen();
  } else if (event === "TOKEN_REFRESHED" && session?.user) {
    adminEmail.textContent = session.user.email || "";
  }
});

(async () => {
  try {
    const { data: { session } } = await sb.auth.getSession();
    await checkAdmin(session?.user || null);
  } catch (err) {
    console.error("Could not restore admin session:", err);
    showLoginScreen("Could not restore your session. Please sign in again.");
  }
})();
