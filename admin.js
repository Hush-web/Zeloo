const cfg = window.ZELO_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

const loginView = document.getElementById("loginView");
const dashView = document.getElementById("dashView");
const sessionBar = document.getElementById("sessionBar");
const adminEmail = document.getElementById("adminEmail");
const loginMsg = document.getElementById("loginMsg");
const ordersList = document.getElementById("ordersList");
const storesList = document.getElementById("storesList");
const vendorPayoutsList = document.getElementById("vendorPayoutsList");
const riderPayoutsList = document.getElementById("riderPayoutsList");
const tabLive = document.getElementById("tabLive");
const tabPayouts = document.getElementById("tabPayouts");
const paneLive = document.getElementById("paneLive");
const panePayouts = document.getElementById("panePayouts");
function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}
const statusFilter = document.getElementById("statusFilter");

function showAdminTab(tab) {
  const showPayouts = tab === "payouts";
  tabLive.classList.toggle("active", !showPayouts);
  tabPayouts.classList.toggle("active", showPayouts);
  tabLive.setAttribute("aria-selected", String(!showPayouts));
  tabPayouts.setAttribute("aria-selected", String(showPayouts));
  paneLive.classList.toggle("hidden", showPayouts);
  panePayouts.classList.toggle("hidden", !showPayouts);
}

let allOrders = [];
let allStores = [];
let allProducts = [];
let selectedVendorId = null;
let pendingVerify = null;
let settlementSchemaReady = true;

const ORDER_COLUMNS = "id,vendor_id,order_code,dispatch_status,items,delivery_zone,courier_name,subtotal,total_amount,delivery_fee,buyer_name,buyer_phone,delivery_address,delivery_note,rider_info,pii_redacted,delivery_code_verified,created_at";
const SETTLEMENT_COLUMNS = "vendor_commission,vendor_payable,payout_status,payout_date,rider_name,rider_phone,rider_payout_status,rider_payout_date";

function waLink(phone, text) {
  const clean = (phone || "").replace(/\D/g, "");
  const encoded = encodeURIComponent(text);
  return clean ? `https://wa.me/${clean}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function itemsSummary(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (items.length === 0) return "Items";
  return items.map(i => `${i.qty ?? 1}× ${i.name ?? "Item"}`).join(", ");
}

function toNaira(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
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

function vendorSummary(vendorId) {
  const orders = allOrders.filter(order => String(order.vendor_id) === String(vendorId));
  const delivered = orders.filter(order => (order.dispatch_status || "") === "delivered");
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

function buildVendorPayoutGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if ((order.dispatch_status || "") !== "delivered") continue;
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
    group.commission += Math.max(0, toNaira(order.subtotal) - payable);
    groups.set(order.vendor_id, group);
  }
  return Array.from(groups.values()).sort((a, b) => b.total - a.total);
}

function buildRiderPayoutGroups() {
  const groups = new Map();
  for (const order of allOrders) {
    if ((order.dispatch_status || "") !== "delivered") continue;
    if ((order.rider_payout_status || "pending") === "paid") continue;

    const phone = riderPhoneFor(order);
    const name = riderNameFor(order);
    const key = phone ? `phone:${phone.replace(/[^\d+]/g, "")}` : `name:${name.toLowerCase()}`;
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
    alert(message);
  } catch {
    // Fallback for browsers without the async clipboard API.
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    document.execCommand("copy");
    helper.remove();
    alert(message);
  }
}

async function copyReceipt(textId) {
  const textarea = document.getElementById(textId);
  await copyTextToClipboard(textarea.value, "Receipt copied. Paste it into WhatsApp.");
}

async function getFreshAccessToken(forceRefresh = false) {
  try {
    let { data: { session } } = await sb.auth.getSession();
    const expiresSoon =
      session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000;

    if (forceRefresh || !session?.access_token || expiresSoon) {
      const { data, error } = await sb.auth.refreshSession();
      if (!error && data?.session) session = data.session;
    }

    return session?.access_token || "";
  } catch (err) {
    console.warn("Could not refresh admin session:", err);
    return "";
  }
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
    loginView.classList.remove("hidden");
    dashView.classList.add("hidden");
    sessionBar.classList.add("hidden");
    return;
  }

  // Refresh an expired/near-expiry JWT before the RLS-protected admin query.
  const token = await getFreshAccessToken();
  if (!token) {
    loginMsg.textContent = "Your session expired. Please sign in again.";
    loginView.classList.remove("hidden");
    dashView.classList.add("hidden");
    sessionBar.classList.add("hidden");
    return;
  }

  const { data, error } = await sb
    .from("admin_users")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) {
    await sb.auth.signOut();
    loginMsg.textContent = "This account is not listed in admin_users.";
    loginView.classList.remove("hidden");
    dashView.classList.add("hidden");
    sessionBar.classList.add("hidden");
    return;
  }

  adminEmail.textContent = user.email;
  sessionBar.classList.remove("hidden");
  loginView.classList.add("hidden");
  dashView.classList.remove("hidden");
  await loadAll();

  // If an admin signed back in after a 401 during delivery verification,
  // retry the saved code automatically instead of making them type it again.
  if (pendingVerify) {
    const pending = pendingVerify;
    pendingVerify = null;
    const result = await postDeliveryVerification(pending.orderId, pending.code);
    if (result.status >= 200 && result.status < 300) {
      alert("Signed in and delivery confirmed.");
      await loadAll();
    } else if (result.status === 401) {
      pendingVerify = pending;
      alert("Your session is still expired. Please sign in again.");
    } else {
      alert("Could not verify the saved delivery code: " + (result.data?.error || "Unknown error"));
    }
  }
}

async function fetchAdminOrders() {
  const full = await sb
    .from("orders")
    .select(`${ORDER_COLUMNS},${SETTLEMENT_COLUMNS}`)
    .order("created_at", { ascending: false });

  if (!full.error) {
    settlementSchemaReady = true;
    return full;
  }

  // If the manual-payout migration has not been applied yet, the settlement
  // columns do not exist and PostgREST rejects the whole select. Fall back to
  // the original order columns so the dashboard keeps working.
  console.error("Settlement columns unavailable, using fallback order query:", full.error);
  settlementSchemaReady = false;
  return sb
    .from("orders")
    .select(ORDER_COLUMNS)
    .order("created_at", { ascending: false });
}

async function loadAll() {
  // Only select columns that exist in the live schema. The old query asked
  // for orders.status / items_summary / delivery_area / items_total, which do
  // not exist, so PostgREST rejected the whole request and the dashboard
  // silently showed 0 orders.
  const [ordersRes, storesRes, productsRes] = await Promise.all([
    fetchAdminOrders(),
    sb.from("vendors").select("*"),
    sb.from("products").select("id,vendor_id,name,in_stock,created_at")
  ]);

  if (ordersRes.error) {
    console.error("Admin order load failed:", ordersRes.error);
  }
  if (storesRes.error) {
    console.error("Admin store load failed:", storesRes.error);
  }
  if (productsRes.error) {
    console.error("Admin product load failed:", productsRes.error);
  }

  allOrders = ordersRes.error ? [] : (ordersRes.data || []);
  allStores = storesRes.error ? [] : (storesRes.data || []);
  allProducts = productsRes.error ? [] : (productsRes.data || []);

  const activeStores = allStores.filter(store => store.is_active === true);

  document.getElementById("statOrders").textContent = allOrders.length;
  document.getElementById("statPendingCode").textContent = allOrders.filter(
    o => o.dispatch_status !== "delivered" && !o.delivery_code_verified
  ).length;
  document.getElementById("statStores").textContent = activeStores.length;
  document.getElementById("statVendors").textContent = allStores.length;
  document.getElementById("statListings").textContent = allProducts.length;
  document.getElementById("statClosedStores").textContent = activeStores.filter(store => !isStoreOpenNow(store)).length;

  if (ordersRes.error) {
    ordersList.innerHTML = `<p class="muted">Could not load orders: ${escapeHtml(ordersRes.error.message || "database error")}</p>`;
  } else {
    renderOrders();
  }

  if (storesRes.error) {
    storesList.innerHTML = `<p class="muted">Could not load stores: ${escapeHtml(storesRes.error.message || "database error")}</p>`;
  } else {
    renderStores();
  }

  renderPayouts();
  if (selectedVendorId) renderVendorDetail();
}

function renderOrders() {
  const filterVal = statusFilter.value;
  const rows = filterVal === "all"
    ? allOrders
    : allOrders.filter(o => {
        const current = o.dispatch_status || "paid";
        // Treat the initial "pending" state as "Paid / New" too.
        return filterVal === "paid"
          ? current === "paid" || current === "pending"
          : current === filterVal;
      });

  if (!rows.length) {
    ordersList.innerHTML = `<p class="muted">No orders match this filter.</p>`;
    return;
  }

  ordersList.innerHTML = rows.map(o => {
    const store = allStores.find(s => String(s.id) === String(o.vendor_id)) || {};
    const orderRef = String(o.order_code || o.id || "").slice(0, 16);
    const dispatchStatus = o.dispatch_status || "paid";
    const itemsText = itemsSummary(o);
    const codeBadge = o.delivery_code_verified
      ? `<span class="badge ok">Code verified</span>`
      : `<span class="badge warn">Code pending</span>`;
    const riderName = riderNameFor(o);
    const riderPhone = riderPhoneFor(o);
    const hasRider = Boolean(o.rider_name || o.rider_phone || o.rider_info);
    const riderLabel = hasRider
      ? `${riderName}${riderPhone ? ` (${riderPhone})` : ""}`
      : "Unassigned";
    const buyerPhone = o.pii_redacted ? "Redacted (24h)" : (o.buyer_phone || "Not provided");

    const vendorText = `Zelo Order #${orderRef} for ${store.name || "Store"}: ${itemsText}. Buyer area: ${o.delivery_zone || "Ado-Ekiti"}. Please confirm prep.`;
    const riderText = `Zelo Pickup #${orderRef} via ${o.courier_name || "3rd-Party Rider"} at ${store.name || "Store"} (${store.address || "Ado-Ekiti"}) -> Dropoff: ${o.delivery_zone || "Ado-Ekiti"}. Rider fee collected: ₦${Number(o.delivery_fee || 0)} (Zelo owes rider; nothing to collect from buyer).`;

    return `
      <div class="order-item compact">
        <div class="order-head">
          <div>
            <div class="order-title">#${escapeHtml(orderRef)} · ${escapeHtml(store.name || "Store")}</div>
            <div class="order-meta">${escapeHtml(itemsText)}</div>
            <div class="order-meta"><strong>Buyer:</strong> ${escapeHtml(buyerPhone)} · <strong>Zone:</strong> ${escapeHtml(o.delivery_zone || "—")}</div>
            <div class="rider-line">Rider: <strong>${escapeHtml(riderLabel)}</strong></div>
          </div>
          <div class="order-badges">
            <span class="badge">${escapeHtml(dispatchStatus.replaceAll("_", " "))}</span>
            ${codeBadge}
          </div>
        </div>
        <div class="order-meta" style="margin-top:4px;">
          Items ₦${Number(o.subtotal ?? o.total_amount ?? 0).toLocaleString()} ·
          Vendor payable ₦${orderVendorPayable(o).toLocaleString()} ·
          Rider fee ₦${Number(o.delivery_fee ?? 0).toLocaleString()}
        </div>
        <details class="dispatch-details">
          <summary>${hasRider ? "Edit Dispatch" : "Assign / Dispatch"}</summary>
          <div class="dispatch-grid">
            <div>
              <label>Rider name</label>
              <input type="text" id="admin_rider_name_${escapeHtml(o.id)}" value="${escapeHtml(o.rider_name || "")}" placeholder="e.g. Musa">
            </div>
            <div>
              <label>Rider phone</label>
              <input type="tel" id="admin_rider_phone_${escapeHtml(o.id)}" value="${escapeHtml(o.rider_phone || "")}" placeholder="e.g. 08031234567">
            </div>
            <button type="button" class="secondary small" data-action="save-rider" data-order-id="${escapeHtml(o.id)}">
              Save rider
            </button>
          </div>
          <div class="row-actions">
            <a href="${escapeHtml(waLink(store.phone || store.whatsapp_phone, vendorText))}" target="_blank" rel="noopener">
              <button type="button" class="secondary small">WhatsApp Vendor</button>
            </a>
            <a href="${escapeHtml(waLink("", riderText))}" target="_blank" rel="noopener">
              <button type="button" class="secondary small">WhatsApp Rider Dispatch</button>
            </a>
          </div>
        </details>
        ${!o.delivery_code_verified ? `
          <div class="row-actions" style="margin-top:6px;">
            <button type="button" class="small" data-action="verify-deliver" data-order-id="${escapeHtml(o.id)}">
              Verify Code &amp; Mark Delivered
            </button>
          </div>
        ` : ""}
      </div>
    `;
  }).join("");
}

async function saveRider(orderId) {
  const name = document.getElementById("admin_rider_name_" + orderId).value.trim();
  const phone = document.getElementById("admin_rider_phone_" + orderId).value.trim();
  const cleanPhone = phone.replace(/[\s-]/g, "");

  if (!name && !phone) {
    alert("Enter the rider's name or phone number.");
    return;
  }
  if (phone && !/^\+?\d{7,15}$/.test(cleanPhone)) {
    alert("Enter a valid rider phone number.");
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    alert("Your session expired. Please sign in again.");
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
    alert("Could not save rider details: " + error.message);
    return;
  }

  await loadAll();
}

window.verifyAndDeliver = async function(orderId) {
  const entered = prompt("Enter buyer's 6-digit delivery code to confirm handoff (older orders may be 4 digits):");
  if (entered === null) return;

  const code = entered.trim();
  if (!/^\d{4,6}$/.test(code)) {
    alert("Enter the buyer's 6-digit delivery code (older orders may use 4 digits).");
    return;
  }

  const result = await postDeliveryVerification(orderId, code);

  if (result.status === 401) {
    // Keep the code so it can be retried after the admin signs back in.
    pendingVerify = { orderId, code };
    alert("Your admin session expired. Please sign in again. The delivery code has been saved and will be retried automatically.");
    await sb.auth.signOut();
    await checkAdmin(null);
    return;
  }

  if (result.status < 200 || result.status >= 300) {
    alert(result.data?.error || "Could not verify delivery code.");
    return;
  }

  pendingVerify = null;
  await loadAll();
};

function renderStores() {
  if (!allStores.length) {
    storesList.innerHTML = `<p class="muted">No stores found.</p>`;
    return;
  }
  storesList.innerHTML = allStores.map(s => {
    const active = s.is_active === true;
    const openNow = isStoreOpenNow(s);
    const payoutReady = Boolean(s.paystack_subaccount_code);
    const summary = vendorSummary(s.id);
    const stateLabel = !active
      ? (payoutReady ? "Paused" : "Pending review")
      : (openNow ? "Open now" : "Closed now");
    const stateClass = active ? (openNow ? "ok" : "warn") : "";
    const payout = payoutReady ? "Payouts ready" : "Payout setup incomplete";
    const blocked = !active && !payoutReady;
    const opening = String(s.opening_time || "").slice(0, 5);
    const closing = String(s.closing_time || "").slice(0, 5);
    const hours = opening && closing
      ? `${opening}–${closing} · ${workingDaysLabel(s)}`
      : "Hours not set";
    return `
    <div class="order-item" data-action="view-vendor" data-store-id="${escapeHtml(s.id)}" style="cursor:pointer;" title="Open ${escapeHtml(s.name)} details">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:flex-start;">
        <div>
          <strong>${escapeHtml(s.name)}</strong>
          <span class="badge ${stateClass}" style="margin-left:6px;">${escapeHtml(stateLabel)}</span>
          <div class="muted">${escapeHtml(s.address || "Ado-Ekiti")} · ${payout}</div>
          <div class="muted">Hours: ${escapeHtml(hours)}</div>
          <div class="muted">${summary.orders} order${summary.orders === 1 ? "" : "s"} · ${summary.delivered} delivered · ${summary.listings} listing${summary.listings === 1 ? "" : "s"}</div>
          <div class="muted" style="margin-top:6px;color:var(--accent);font-weight:600;">View earnings &amp; details →</div>
        </div>
        <div style="text-align:right;min-width:190px;">
          <div style="font-size:1.15rem;font-weight:800;">₦${summary.totalEarnings.toLocaleString()}</div>
          <div class="muted">total earned</div>
          <div class="muted">₦${summary.pendingPayout.toLocaleString()} pending · ₦${summary.paidOut.toLocaleString()} paid</div>
          <button type="button" class="secondary small" style="margin-top:8px;" data-action="toggle-store" data-store-id="${escapeHtml(s.id)}" data-next="${active ? "false" : "true"}" ${blocked ? "disabled" : ""}>
            ${active ? "Pause Store" : (payoutReady ? "Approve & Activate" : "Payout setup pending")}
          </button>
        </div>
      </div>
    </div>
  `;
  }).join("");
}

function formatAdminDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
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
  const accountDisplay = accountNumber || (store.payout_acct_last4 ? `****${store.payout_acct_last4}` : "Not set");

  title.textContent = store.name;

  const statBox = (label, value) => `
    <div class="order-item" style="margin:0;padding:10px;">
      <div class="stat-label">${escapeHtml(label)}</div>
      <div style="font-size:1.05rem;font-weight:700;margin-top:4px;">${escapeHtml(value)}</div>
    </div>
  `;

  const orderCards = orders.slice(0, 20).map(order => {
    const status = order.dispatch_status || "paid";
    const payoutStatus = order.payout_status || "pending";
    return `
      <div class="order-item" style="padding:10px;">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">
          <strong>#${escapeHtml(String(order.order_code || order.id || "").slice(0, 16))}</strong>
          <span class="badge">${escapeHtml(status.replaceAll("_", " "))}</span>
        </div>
        <div class="muted" style="margin-top:4px;">${escapeHtml(itemsSummary(order))}</div>
        <div class="muted" style="margin-top:4px;">
          Items ₦${Number(order.subtotal ?? order.total_amount ?? 0).toLocaleString()} ·
          Vendor payout ₦${orderVendorPayable(order).toLocaleString()} ·
          Payout: ${escapeHtml(String(payoutStatus).replaceAll("_", " "))}
        </div>
        <div class="muted" style="margin-top:4px;">${escapeHtml(formatAdminDate(order.created_at))}</div>
      </div>
    `;
  }).join("");

  const listingCards = products.map(product => `
    <div class="order-item" style="padding:10px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">
        <strong>${escapeHtml(product.name || "Item")}</strong>
        <span class="badge ${product.in_stock === false ? "warn" : "ok"}">${product.in_stock === false ? "Out of stock" : "In stock"}</span>
      </div>
      <div class="muted" style="margin-top:4px;">₦${Number(product.price || 0).toLocaleString()} · ${escapeHtml(product.category || "General")}</div>
    </div>
  `).join("");

  body.innerHTML = `
    <div class="order-item" style="margin-top:0;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:flex-start;">
        <div>
          <span class="badge ${stateClass}">${escapeHtml(stateLabel)}</span>
          <div class="muted" style="margin-top:6px;">${escapeHtml(store.address || "Ado-Ekiti")}</div>
          <div class="muted">Hours: ${escapeHtml(hours)}</div>
          <div class="muted">Payout: ${escapeHtml(store.payout_bank || "Bank not set")} · ${escapeHtml(store.payout_acct_name || "Account name missing")} · ${escapeHtml(accountDisplay)}</div>
          <div class="muted">Paystack subaccount: ${escapeHtml(store.paystack_subaccount_code || "Not created")}</div>
        </div>
        <div class="row-actions" style="margin-top:0;">
          <button type="button" class="secondary small" data-action="toggle-store" data-store-id="${escapeHtml(store.id)}" data-next="${active ? "false" : "true"}" ${blocked ? "disabled" : ""}>
            ${active ? "Pause Store" : (payoutReady ? "Approve & Activate" : "Payout setup pending")}
          </button>
          ${accountNumber ? `<button type="button" class="secondary small" data-action="copy-account" data-account="${escapeHtml(accountNumber)}">Copy Account</button>` : ""}
          <button type="button" class="secondary small" data-action="open-payouts">Payouts &amp; Ledger</button>
        </div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:12px;">
      ${statBox("Total earned", `₦${summary.totalEarnings.toLocaleString()}`)}
      ${statBox("Pending payout", `₦${summary.pendingPayout.toLocaleString()}`)}
      ${statBox("Paid out", `₦${summary.paidOut.toLocaleString()}`)}
      ${statBox("Orders", String(summary.orders))}
      ${statBox("Delivered", String(summary.delivered))}
      ${statBox("Listings", `${summary.inStockListings}/${summary.listings} in stock`)}
    </div>

    ${settlementSchemaReady ? "" : `<p class="muted" style="margin-top:10px;">Settlement columns are unavailable. Run <code>supabase/migrations/20261204_manual_payouts.sql</code> for payout tracking.</p>`}

    <h4 style="margin:16px 0 8px;">Recent Orders</h4>
    ${orders.length ? orderCards : `<p class="muted">No orders for this vendor yet.</p>`}
    ${orders.length > 20 ? `<p class="muted">Showing the latest 20 of ${orders.length} orders.</p>` : ""}

    <h4 style="margin:16px 0 8px;">Listings</h4>
    ${products.length ? listingCards : `<p class="muted">No listings for this vendor yet.</p>`}
  `;
  card.classList.remove("hidden");
}

function renderPayouts() {
  renderVendorPayouts();
  renderRiderPayouts();
}

function renderVendorPayouts() {
  if (!settlementSchemaReady) {
    vendorPayoutsList.innerHTML = `<p class="muted">Run <code>supabase/migrations/20261204_manual_payouts.sql</code> to enable vendor balances and payouts.</p>`;
    return;
  }

  const groups = buildVendorPayoutGroups();
  if (!groups.length) {
    vendorPayoutsList.innerHTML = `<div class="table-empty">No pending vendor payouts. Every delivered order is settled.</div>`;
    return;
  }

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
          ${groups.map(group => {
            const store = allStores.find(s => String(s.id) === String(group.vendorId)) || {};
            const bank = store.payout_bank || "Bank not set";
            const acctName = store.payout_acct_name || "Account name missing";
            const last4 = store.payout_acct_last4 ? `****${store.payout_acct_last4}` : "****----";
            const accountNumber = String(store.payout_acct_number || "").trim();
            const accountDisplay = accountNumber || last4;
            const copyBtn = accountNumber
              ? `<button type="button" class="secondary small" data-action="copy-account" data-account="${escapeHtml(accountNumber)}">Copy</button>`
              : `<button type="button" class="secondary small" disabled title="Vendor must re-save payout details to store the full account number">Copy</button>`;
            return `
              <tr>
                <td>
                  <strong>${escapeHtml(store.name || "Vendor")}</strong>
                  <div class="muted">${group.orders.length} pending order${group.orders.length === 1 ? "" : "s"}</div>
                </td>
                <td>${escapeHtml(bank)}<div class="muted">${escapeHtml(acctName)}</div></td>
                <td><code>${escapeHtml(accountDisplay)}</code> ${copyBtn}</td>
                <td class="num">₦${group.total.toLocaleString()}</td>
                <td class="actions">
                  <button type="button" class="small" data-action="pay-vendor" data-vendor-id="${escapeHtml(group.vendorId)}">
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

function renderRiderPayouts() {
  if (!settlementSchemaReady) {
    riderPayoutsList.innerHTML = `<p class="muted">Run <code>supabase/migrations/20261204_manual_payouts.sql</code> to enable rider settlements.</p>`;
    return;
  }

  const groups = buildRiderPayoutGroups();
  if (!groups.length) {
    riderPayoutsList.innerHTML = `<div class="table-empty">No pending rider settlements. Every delivered order is settled.</div>`;
    return;
  }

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
          ${groups.map(group => `
            <tr>
              <td><strong>${escapeHtml(group.name)}</strong></td>
              <td>${group.phone ? escapeHtml(group.phone) : "Not provided"}</td>
              <td>${group.orders.length}</td>
              <td class="num">₦${group.total.toLocaleString()}</td>
              <td class="actions">
                <button type="button" class="small" data-action="pay-rider" data-rider-key="${escapeHtml(group.key)}">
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

async function markVendorPaid(vendorId) {
  const group = buildVendorPayoutGroups().find(g => String(g.vendorId) === String(vendorId));
  if (!group) return;

  const store = allStores.find(s => String(s.id) === String(group.vendorId)) || {};
  const amount = group.total;
  const vendorLabel = store.name || "this vendor";
  if (!confirm(`Mark ₦${amount.toLocaleString()} as paid to ${vendorLabel}?\n\nThis covers ${group.orders.length} delivered order${group.orders.length === 1 ? "" : "s"}.`)) {
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    alert("Your session expired. Please sign in again.");
    return;
  }

  const batchId = crypto.randomUUID();
  const { error, count } = await sb
    .from("orders")
    .update({ payout_status: "paid", payout_batch_id: batchId })
    .in("id", group.orders.map(o => o.id))
    .eq("payout_status", "pending")
    .select("id", { count: "exact" });

  if (error) {
    alert("Could not mark vendor payout as paid: " + error.message);
    return;
  }

  if (typeof count === "number" && count < group.orders.length) {
    alert(`Note: ${group.orders.length - count} order(s) were already marked paid in another session and were skipped.\n\nBatch: ${batchId.slice(0, 8)}`);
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
  const group = buildRiderPayoutGroups().find(g => g.key === riderKey);
  if (!group) return;

  const amount = group.total;
  if (!confirm(`Mark ₦${amount.toLocaleString()} as paid to ${group.name}?\n\nThis covers ${group.orders.length} delivered order${group.orders.length === 1 ? "" : "s"}.`)) {
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    alert("Your session expired. Please sign in again.");
    return;
  }

  const batchId = crypto.randomUUID();
  const { error, count } = await sb
    .from("orders")
    .update({ rider_payout_status: "paid", payout_batch_id: batchId })
    .in("id", group.orders.map(o => o.id))
    .eq("rider_payout_status", "pending")
    .select("id", { count: "exact" });

  if (error) {
    alert("Could not mark rider settlement as paid: " + error.message);
    return;
  }

  if (typeof count === "number" && count < group.orders.length) {
    alert(`Note: ${group.orders.length - count} order(s) were already marked paid in another session and were skipped.\n\nBatch: ${batchId.slice(0, 8)}`);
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
window.toggleStore = async function(storeId, nextActive) {
  const store = allStores.find(s => String(s.id) === String(storeId));
  if (nextActive && store && !store.paystack_subaccount_code) {
    alert("This vendor must complete Paystack payout setup before the store can be activated.");
    return;
  }
  const { error } = await sb.from("vendors").update({ is_active: nextActive }).eq("id", storeId);
  if (error) {
    alert("Store update failed: " + error.message);
    return;
  }
  await loadAll();
};

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  loginMsg.textContent = "Signing in...";
  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    loginMsg.textContent = error.message;
    return;
  }
  await checkAdmin(data.user);
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  await sb.auth.signOut();
  await checkAdmin(null);
});

document.getElementById("refreshBtn").addEventListener("click", loadAll);
statusFilter.addEventListener("change", renderOrders);

tabLive.addEventListener("click", () => showAdminTab("live"));
tabPayouts.addEventListener("click", () => {
  showAdminTab("payouts");
  renderPayouts();
});

ordersList.addEventListener("click", (event) => {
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

storesList.addEventListener("click", (event) => {
  const toggleBtn = event.target.closest('[data-action="toggle-store"]');
  if (toggleBtn) {
    toggleStore(toggleBtn.getAttribute("data-store-id"), toggleBtn.getAttribute("data-next") === "true");
    return;
  }

  const vendorCard = event.target.closest('[data-action="view-vendor"]');
  if (vendorCard) {
    showVendorDetail(vendorCard.getAttribute("data-store-id"));
  }
});

document.getElementById("closeVendorDetailBtn").addEventListener("click", hideVendorDetail);

document.getElementById("vendorDetailBody").addEventListener("click", (event) => {
  const toggleBtn = event.target.closest('[data-action="toggle-store"]');
  if (toggleBtn) {
    toggleStore(toggleBtn.getAttribute("data-store-id"), toggleBtn.getAttribute("data-next") === "true");
    return;
  }

  const copyBtn = event.target.closest('[data-action="copy-account"]');
  if (copyBtn) {
    copyTextToClipboard(copyBtn.getAttribute("data-account"), "Vendor account number copied.");
    return;
  }

  const payoutsBtn = event.target.closest('[data-action="open-payouts"]');
  if (payoutsBtn) {
    showAdminTab("payouts");
    renderPayouts();
  }
});

vendorPayoutsList.addEventListener("click", (event) => {
  const copyBtn = event.target.closest('[data-action="copy-account"]');
  if (copyBtn) {
    copyTextToClipboard(copyBtn.getAttribute("data-account"), "Vendor account number copied.");
    return;
  }

  const payBtn = event.target.closest('[data-action="pay-vendor"]');
  if (payBtn) markVendorPaid(payBtn.getAttribute("data-vendor-id"));
});

riderPayoutsList.addEventListener("click", (event) => {
  const btn = event.target.closest('[data-action="pay-rider"]');
  if (btn) markRiderPaid(btn.getAttribute("data-rider-key"));
});

document.getElementById("copyVendorReceipt").addEventListener("click", () => copyReceipt("vendorReceiptText"));
document.getElementById("copyRiderReceipt").addEventListener("click", () => copyReceipt("riderReceiptText"));

(async () => {
  const token = await getFreshAccessToken();
  if (!token) {
    await checkAdmin(null);
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  await checkAdmin(session?.user || null);
})();
