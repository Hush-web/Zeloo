const cfg = window.ZELO_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

const loginView = document.getElementById("loginView");
const dashView = document.getElementById("dashView");
const sessionBar = document.getElementById("sessionBar");
const adminEmail = document.getElementById("adminEmail");
const loginMsg = document.getElementById("loginMsg");
const ordersList = document.getElementById("ordersList");
const storesList = document.getElementById("storesList");
function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}
const statusFilter = document.getElementById("statusFilter");

let allOrders = [];
let allStores = [];
let pendingVerify = null;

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

async function loadAll() {
  // Only select columns that exist in the live schema. The old query asked
  // for orders.status / items_summary / delivery_area / items_total, which do
  // not exist, so PostgREST rejected the whole request and the dashboard
  // silently showed 0 orders.
  const [ordersRes, storesRes] = await Promise.all([
    sb.from("orders").select("id,vendor_id,order_code,dispatch_status,items,delivery_zone,courier_name,subtotal,total_amount,delivery_fee,buyer_name,buyer_phone,delivery_address,delivery_note,rider_info,pii_redacted,delivery_code_verified,created_at").order("created_at", { ascending: false }),
    sb.from("vendors").select("*")
  ]);

  if (ordersRes.error) {
    console.error("Admin order load failed:", ordersRes.error);
  }
  if (storesRes.error) {
    console.error("Admin store load failed:", storesRes.error);
  }

  allOrders = ordersRes.error ? [] : (ordersRes.data || []);
  allStores = storesRes.error ? [] : (storesRes.data || []);

  document.getElementById("statOrders").textContent = allOrders.length;
  document.getElementById("statPendingCode").textContent = allOrders.filter(
    o => o.dispatch_status !== "delivered" && !o.delivery_code_verified
  ).length;
  document.getElementById("statStores").textContent = allStores.filter(s => s.is_active === true).length;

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
      ? `<span class="badge ok">Delivery code verified</span>`
      : `<span class="badge warn">Delivery code pending</span>`;

    const vendorText = `Zelo Order #${orderRef} for ${store.name || "Store"}: ${itemsText}. Buyer area: ${o.delivery_zone || "Ado-Ekiti"}. Please confirm prep.`;
    const riderText = `Zelo Pickup #${orderRef} via ${o.courier_name || "3rd-Party Rider"} at ${store.name || "Store"} (${store.address || "Ado-Ekiti"}) -> Dropoff: ${o.delivery_zone || "Ado-Ekiti"}. Rider payout: ₦${Number(o.delivery_fee || 0)} (Paid upfront; nothing to collect from buyer).`;

    return `
      <div class="order-item">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px;">
          <strong>Order #${escapeHtml(orderRef)} · ${escapeHtml(store.name || "Store")}</strong>
          <div>
            <span class="badge">${escapeHtml(dispatchStatus.replaceAll("_", " "))}</span>
            ${codeBadge}
          </div>
        </div>
        <p class="muted" style="margin:8px 0 4px;">${escapeHtml(itemsText)}</p>
        <p class="muted" style="margin:0 0 4px;">
          Items: <strong>₦${Number(o.subtotal ?? o.total_amount ?? 0).toLocaleString()}</strong> ·
          Courier: <strong>${escapeHtml(o.courier_name || "3rd-Party Rider")}</strong> ·
          Rider payout (prepaid): <strong>₦${Number(o.delivery_fee ?? 0).toLocaleString()}</strong> · Platform fee: <strong>₦300</strong>
        </p>
        <p class="muted" style="margin:0;">
          Zone/Area: ${escapeHtml(o.delivery_zone || "—")} ·
          Buyer phone: ${o.pii_redacted ? "🔒 Redacted (24h)" : escapeHtml(o.buyer_phone || "Not provided")}
        </p>
        <div class="row-actions">
          <a href="${escapeHtml(waLink(store.phone || store.whatsapp_phone, vendorText))}" target="_blank" rel="noopener">
            <button type="button" class="secondary small">WhatsApp Vendor</button>
          </a>
          <a href="${escapeHtml(waLink("", riderText))}" target="_blank" rel="noopener">
            <button type="button" class="secondary small">WhatsApp Rider Dispatch</button>
          </a>
          ${!o.delivery_code_verified ? `
            <button type="button" class="small" data-action="verify-deliver" data-order-id="${escapeHtml(o.id)}">
              Verify Code & Mark Delivered
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }).join("");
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
    const payoutReady = Boolean(s.paystack_subaccount_code);
    const status = active ? "Active" : "Pending review / paused";
    const payout = payoutReady ? "Payouts ready" : "Payout setup incomplete";
    const blocked = !active && !payoutReady;
    return `
    <div class="order-item" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
      <div>
        <strong>${escapeHtml(s.name)}</strong>
        <div class="muted">${escapeHtml(s.address || "Ado-Ekiti")} · ${status} · ${payout}</div>
      </div>
      <button type="button" class="secondary small" data-action="toggle-store" data-store-id="${escapeHtml(s.id)}" data-next="${active ? "false" : "true"}" ${blocked ? "disabled" : ""}>
        ${active ? "Pause" : (payoutReady ? "Approve & Activate" : "Payout setup pending")}
      </button>
    </div>
  `;
  }).join("");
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

ordersList.addEventListener("click", (event) => {
  const btn = event.target.closest('[data-action="verify-deliver"]');
  if (btn) verifyAndDeliver(btn.getAttribute("data-order-id"));
});

storesList.addEventListener("click", (event) => {
  const btn = event.target.closest('[data-action="toggle-store"]');
  if (btn) toggleStore(btn.getAttribute("data-store-id"), btn.getAttribute("data-next") === "true");
});

(async () => {
  const token = await getFreshAccessToken();
  if (!token) {
    await checkAdmin(null);
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  await checkAdmin(session?.user || null);
})();
