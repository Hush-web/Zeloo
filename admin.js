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

function waLink(phone, text) {
  const clean = (phone || "").replace(/\D/g, "");
  const encoded = encodeURIComponent(text);
  return clean ? `https://wa.me/${clean}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

async function checkAdmin(user) {
  if (!user) {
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
}

async function loadAll() {
  const [ordersRes, storesRes] = await Promise.all([
    sb.from("orders").select("id,vendor_id,status,dispatch_status,items_summary,delivery_area,delivery_zone,courier_name,subtotal,items_total,total_amount,delivery_fee,buyer_phone,pii_redacted,delivery_code_verified,created_at").order("created_at", { ascending: false }),
    sb.from("vendors").select("*")
  ]);

  allOrders = ordersRes.data || [];
  allStores = storesRes.data || [];

  document.getElementById("statOrders").textContent = allOrders.length;
  document.getElementById("statPendingCode").textContent = allOrders.filter(o => !o.delivery_code_verified).length;
  document.getElementById("statStores").textContent = allStores.length;

  renderOrders();
  renderStores();
}

function renderOrders() {
  const filterVal = statusFilter.value;
  const rows = filterVal === "all" ? allOrders : allOrders.filter(o => (o.status || "pending") === filterVal);

  if (!rows.length) {
    ordersList.innerHTML = `<p class="muted">No orders match this filter.</p>`;
    return;
  }

  ordersList.innerHTML = rows.map(o => {
    const store = allStores.find(s => String(s.id) === String(o.vendor_id)) || {};
    const orderRef = String(o.id || "").slice(0, 8);
    const codeBadge = o.delivery_code_verified
      ? `<span class="badge ok">Delivery code verified</span>`
      : `<span class="badge warn">Delivery code pending</span>`;

    const vendorText = `Zelo Order #${orderRef} for ${store.name || "Store"}: ${o.items_summary || "Items"}. Buyer area: ${o.delivery_area || "Ado-Ekiti"}. Please confirm prep.`;
      const riderText = `Zelo Pickup #${orderRef} via ${o.courier_name || "3rd-Party Rider"} at ${store.name || "Store"} (${store.address || "Ado-Ekiti"}) -> Dropoff: ${o.delivery_area || o.delivery_zone || "Ado-Ekiti"}. Rider payout: ₦${Number(o.delivery_fee || 0)} (Paid upfront; nothing to collect from buyer).`;

    return `
      <div class="order-item">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px;">
          <strong>Order #${escapeHtml(orderRef)} · ${escapeHtml(store.name || "Store")}</strong>
          <div>
            <span class="badge">${escapeHtml(o.status || "pending")}</span>
            ${codeBadge}
          </div>
        </div>
        <p class="muted" style="margin:8px 0 4px;">
          Items: <strong>₦${Number(o.subtotal ?? o.items_total ?? o.total_amount ?? 0).toLocaleString()}</strong> ·
          Courier: <strong>${escapeHtml(o.courier_name || "3rd-Party Rider")}</strong> ·
          Rider payout (prepaid): <strong>₦${Number(o.delivery_fee ?? 0).toLocaleString()}</strong> · Platform fee: <strong>₦300</strong>
        </p>
        <p class="muted" style="margin:0;">
          Zone/Area: ${escapeHtml(o.delivery_zone || o.delivery_area || "—")} ·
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
  if (!entered) return;

  const cfg = window.ZELO_CONFIG || {};
  const workerUrl = String(cfg.WORKER_URL || "").replace(/\/$/, "");
  const { data: sessData } = await sb.auth.getSession();
  const token = sessData?.session?.access_token || "";

  if (!workerUrl || !token) {
    alert("Cannot verify delivery right now. Please sign in again.");
    return;
  }

  try {
    const res = await fetch(`${workerUrl}/api/verify-delivery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ orderId, code: entered.trim() })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(result.error || "Could not verify delivery code.");
      return;
    }
  } catch (err) {
    alert("Could not verify delivery code: " + err.message);
    return;
  }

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

sb.auth.getSession().then(({ data }) => checkAdmin(data.session?.user || null));
