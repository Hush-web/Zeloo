function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

const cfg = window.ZELO_CONFIG || {};
const db = (cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("YOUR_PROJECT_ID"))
  ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
  : null;

let authMode = "signup";
let currentUser = null;
let myVendor = null;
let myProducts = [];
let myOrders = [];

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById("authTabSignup").classList.toggle("active", mode === "signup");
  document.getElementById("authTabLogin").classList.toggle("active", mode === "login");
  document.getElementById("authSubmitBtn").textContent = mode === "signup" ? "Create Vendor Account" : "Sign In to Vendor Studio";
}

async function handleAuth() {
  if (!db) return alert("Configure Supabase keys in config.js first.");
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPass").value;
  if (!email || password.length < 6) return alert("Enter a valid email and 6+ character password.");

  const res = authMode === "signup"
    ? await db.auth.signUp({ email, password })
    : await db.auth.signInWithPassword({ email, password });

  if (res.error) return alert(res.error.message);
  await checkSession();
}

async function signOut() {
  await db.auth.signOut();
  currentUser = null;
  myVendor = null;
  document.getElementById("authSection").style.display = "block";
  document.getElementById("studioSection").style.display = "none";
  document.getElementById("logoutBtn").style.display = "none";
}

async function checkSession() {
  if (!db) return;
  const { data } = await db.auth.getUser();
  if (!data.user) return;

  currentUser = data.user;
  document.getElementById("authSection").style.display = "none";
  document.getElementById("studioSection").style.display = "block";
  document.getElementById("logoutBtn").style.display = "inline-block";

  const { data: vData } = await db.from("vendors").select("*").eq("owner_id", currentUser.id).maybeSingle();
  myVendor = vData;

  if (!myVendor) {
    showTab("store");
    return;
  }

  const subInfo = myVendor.paystack_subaccount_code ? ` • ${myVendor.paystack_subaccount_code}` : "";
  const reviewLabel = myVendor.is_active === false ? " — Pending Zelo review" : "";
  document.getElementById("studioStoreTitle").textContent = `${myVendor.name}${reviewLabel}`;
  document.getElementById("studioStoreLink").textContent = `${myVendor.handle} • ${myVendor.payout_bank} (****${myVendor.payout_acct_last4})${subInfo}`;
  const prev = document.getElementById("previewLink");
  prev.href = `index.html?vendor=${myVendor.slug}`;
  prev.style.display = "inline-block";

  document.getElementById("sName").value = myVendor.name;
  document.getElementById("sHandle").value = myVendor.handle;
  document.getElementById("sFee").value = myVendor.delivery_fee;
  document.getElementById("sZone").value = myVendor.zone;
  document.getElementById("sTime").value = myVendor.prep_time;
  document.getElementById("sBio").value = myVendor.bio;
  document.getElementById("sAcctName").value = myVendor.payout_acct_name || "";

  await Promise.all([loadMyProducts(), loadMyOrders()]);
}

function showTab(tab) {
  ["orders", "menu", "store"].forEach(t => {
    document.getElementById("pane" + t.charAt(0).toUpperCase() + t.slice(1)).style.display = t === tab ? "block" : "none";
  });
  document.getElementById("tOrders").classList.toggle("active", tab === "orders");
  document.getElementById("tMenu").classList.toggle("active", tab === "menu");
  document.getElementById("tStore").classList.toggle("active", tab === "store");
}

async function uploadImage(file, folder) {
  if (!file) return "";
  const ext = file.name.split(".").pop();
  const path = `${currentUser.id}/${folder}-${Date.now()}.${ext}`;
  const { error } = await db.storage.from("zelo-images").upload(path, file, { upsert: true });
  if (error) {
    alert("Image upload failed: " + error.message);
    return "";
  }
  const { data } = db.storage.from("zelo-images").getPublicUrl(path);
  return data.publicUrl;
}

async function saveStore() {
  const name = document.getElementById("sName").value.trim();
  let handle = document.getElementById("sHandle").value.trim();
  const fee = Number(document.getElementById("sFee").value || 500);
  const zone = document.getElementById("sZone").value;
  const prepTime = document.getElementById("sTime").value.trim() || "25-40 min";
  const bio = document.getElementById("sBio").value.trim();
  const bankSelect = document.getElementById("sBank");
  const bankCode = bankSelect.value;
  const bankLabel = bankSelect.options[bankSelect.selectedIndex]?.dataset.label || bankCode;
  const acctNum = document.getElementById("sAcctNum").value.trim();
  const acctName = document.getElementById("sAcctName").value.trim();
  const bannerFile = document.getElementById("sBannerFile").files[0];

  if (!name || !handle) return alert("Store Name and @Handle are required.");
  if (!myVendor && (acctNum.length !== 10 || !acctName)) {
    return alert("Enter a valid 10-digit bank account number and account name for payouts.");
  }
  if (!handle.startsWith("@")) handle = "@" + handle;
  const slug = handle.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase();

  const btn = document.getElementById("saveStoreBtn");
  btn.disabled = true;
  btn.textContent = "Saving...";

  let bannerUrl = myVendor?.banner_url || "";
  if (bannerFile) bannerUrl = await uploadImage(bannerFile, "banner");

  let subaccountCode = myVendor?.paystack_subaccount_code || "";
  const workerUrl = cfg.WORKER_URL || "";

  // Create Paystack Subaccount via Cloudflare Worker when bank details are entered & WORKER_URL is configured
    // Create Paystack Subaccount via Cloudflare Worker only when not already provisioned
    const bankChanged =
      (myVendor?.payout_acct_last4 && acctNum && acctNum.slice(-4) !== myVendor.payout_acct_last4) ||
      (myVendor?.payout_bank && bankLabel && bankLabel !== myVendor.payout_bank);
    if (workerUrl && !workerUrl.includes("YOUR_SUBDOMAIN") && acctNum.length === 10 && acctName && (!subaccountCode || bankChanged)) {
    try {
        const { data: sessData } = await db.auth.getSession();
        const accessToken = sessData?.session?.access_token || "";
        const subRes = await fetch(`${workerUrl}/api/create-subaccount`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(accessToken ? { "Authorization": `Bearer ${accessToken}` } : {})
          },
          body: JSON.stringify({
            businessName: acctName || name,
            bankCode,
            accountNumber: acctNum,
            percentageCharge: 10
          })
        });
      const subData = await subRes.json();
      if (subRes.ok && subData.subaccountCode) {
        subaccountCode = subData.subaccountCode;
      } else if (subData.error) {
        alert("Note: Store saved, but Paystack subaccount returned: " + subData.error);
      }
    } catch (err) {
      console.warn("Subaccount worker call skipped/failed:", err);
    }
  }

  const payload = {
    owner_id: currentUser.id,
    slug,
    name,
    handle,
    bio,
    zone,
    prep_time: prepTime,
    delivery_fee: fee,
    banner_url: bannerUrl,
    payout_bank: bankLabel,
    payout_acct_last4: acctNum ? acctNum.slice(-4) : (myVendor?.payout_acct_last4 || ""),
    payout_acct_name: acctName || (myVendor?.payout_acct_name || ""),
    paystack_subaccount_code: subaccountCode
  };

  const { error } = myVendor
    ? await db.from("vendors").update(payload).eq("id", myVendor.id)
    : await db.from("vendors").insert({ ...payload, is_active: false });

  btn.disabled = false;
  btn.textContent = "Save Storefront & Payout";

  if (error) return alert(error.message);
  document.getElementById("sAcctNum").value = "";
  if (!myVendor) {
    alert("Storefront submitted for Zelo review. It will appear to buyers after an admin approves it and your payout account is confirmed.");
  } else {
    alert(subaccountCode ? `Storefront saved! Subaccount: ${subaccountCode}` : "Storefront saved!");
  }
  await checkSession();
  showTab("menu");
}

async function loadMyProducts() {
  if (!myVendor) return;
  const { data } = await db.from("products").select("*").eq("vendor_id", myVendor.id).order("created_at", { ascending: false });
  myProducts = data || [];
  document.getElementById("myProductsList").innerHTML = myProducts.map(p => `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;">
      <div>
        <strong style="font-size:14px;">${escapeHtml(p.name)}</strong>
        <div class="muted">₦${Number(p.price).toLocaleString()} • ${escapeHtml(p.category)}</div>
      </div>
      <button class="del-btn" data-action="delete-product" data-product-id="${escapeHtml(p.id)}">Delete</button>
    </div>
  `).join("");
}

async function addProduct() {
  if (!myVendor) return alert("Please set up your storefront in 'Store & Payout' first.");
  const name = document.getElementById("pName").value.trim();
  const description = document.getElementById("pDesc").value.trim();
  const price = Number(document.getElementById("pPrice").value);
  const category = document.getElementById("pCat").value;
  const file = document.getElementById("pFile").files[0];
  let imageUrl = document.getElementById("pUrl").value.trim();

  if (!name || !price) return alert("Enter product name and price.");

  const btn = document.getElementById("saveProdBtn");
  btn.disabled = true;
  btn.textContent = "Publishing...";

  if (file) imageUrl = await uploadImage(file, "prod");

  const { error } = await db.from("products").insert({
    vendor_id: myVendor.id,
    name,
    description,
    price,
    category,
    image_url: imageUrl,
    in_stock: true
  });

  btn.disabled = false;
  btn.textContent = "Publish Product";

  if (error) return alert(error.message);
  document.getElementById("pName").value = "";
  document.getElementById("pDesc").value = "";
  document.getElementById("pPrice").value = "";
  document.getElementById("pUrl").value = "";
  await loadMyProducts();
  alert("Product live on your storefront!");
}

async function deleteProduct(id) {
  await db.from("products").delete().eq("id", id);
  await loadMyProducts();
}

async function loadMyOrders() {
  if (!myVendor) return;
  const { data } = await db.from("orders").select("id,order_code,vendor_id,dispatch_status,items,subtotal,total_amount,delivery_fee,courier_name,rider_info,delivery_code_verified,buyer_name,buyer_phone,delivery_zone,delivery_address,delivery_note,pii_redacted,created_at").eq("vendor_id", myVendor.id).order("created_at", { ascending: false });
  myOrders = data || [];
  document.getElementById("vOrderCount").textContent = myOrders.length;

  const pane = document.getElementById("paneOrders");
  if (myOrders.length === 0) {
    pane.innerHTML = `<div class="card muted" style="text-align:center;">No customer orders for ${escapeHtml(myVendor.name)} yet.</div>`;
    return;
  }

  pane.innerHTML = myOrders.map(o => {
      const safeId = escapeHtml(o.id);
      const statusVal = escapeHtml(o.dispatch_status || "paid");
      const itemsText = (o.items || []).map(i => `${escapeHtml(i.qty)}× ${escapeHtml(i.name)}`).join(", ");
      const contactBlock = o.pii_redacted
        ? `<span class="muted">🔒 Buyer contact & address redacted (24h post-delivery privacy rule)</span>`
        : `<div>👤 <strong>${escapeHtml(o.buyer_name)}</strong> (${escapeHtml(o.buyer_phone)})</div>
           <div>📍 <strong>${escapeHtml(o.delivery_zone)}:</strong> ${escapeHtml(o.delivery_address)}</div>
           ${o.delivery_note ? `<div>📝 Note: ${escapeHtml(o.delivery_note)}</div>` : ""}`;
      return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>${escapeHtml(o.order_code)} • Items ₦${Number(o.subtotal ?? o.total_amount ?? 0).toLocaleString()} · Rider Payout ₦${Number(o.delivery_fee ?? 0).toLocaleString()} (Paid Upfront)</strong>
          <span class="badge">${escapeHtml((o.dispatch_status || "paid").replaceAll("_", " "))}</span>
      </div>
      <div style="font-size:12px;margin-bottom:6px;">
        ${o.courier_name ? `🛵 Courier: <strong>${escapeHtml(o.courier_name)}</strong> · ` : ""}
        ${o.delivery_code_verified ? "🔑 Delivery code verified" : "⏳ Delivery code pending"}
      </div>
      <div style="font-size:13px;margin-bottom:8px;">${itemsText}</div>
      <div style="background:var(--bg);padding:10px;border-radius:12px;font-size:12px;margin-bottom:10px;">
        ${contactBlock}
      </div>

      <label class="lbl" style="margin-top:0;">3rd-Party Rider Details (Optional)</label>
      <div style="display:flex;gap:6px;margin-bottom:8px;">
          <input type="text" id="rider_${safeId}" class="field" style="padding:8px;" value="${escapeHtml(o.rider_info || "")}" placeholder="e.g. Dispatch Rider Musa - 0803...">
          <button class="pill-btn" data-action="save-rider" data-order-id="${safeId}">Save</button>
      </div>

      <label class="lbl">Update Fulfillment & 3rd-Party Dispatch Status</label>
        <select class="field" style="padding:9px;" data-action="update-status" data-order-id="${safeId}">
          <option value="paid" ${statusVal === 'paid' ? 'selected' : ""}>Paid (New Order)</option>
          <option value="preparing" ${statusVal === 'preparing' ? 'selected' : ""}>Preparing in Kitchen / Store</option>
          <option value="ready_for_rider" ${statusVal === 'ready_for_rider' ? 'selected' : ""}>Ready for 3rd-Party Rider Pickup</option>
          <option value="in_transit" ${statusVal === 'in_transit' ? 'selected' : ""}>Handed to 3rd-Party Rider (In Transit)</option>
          <option value="delivered" ${statusVal === 'delivered' ? 'selected' : ""}>Delivered (Starts 24h PII Redaction)</option>
      </select>
    </div>
    `;
    }).join("");
}

async function saveRider(orderId) {
  const info = document.getElementById("rider_" + orderId).value.trim();
    const { error } = await db.from("orders").update({ rider_info: info }).eq("id", orderId);
    if (error) return alert("Could not update rider info: " + error.message);
  alert("3rd-party rider info updated for buyer tracking!");
}

async function updateStatus(orderId, status) {
  if (status === "delivered") {
    const entered = prompt("Enter the buyer's 6-digit delivery code to confirm delivery (older orders may be 4 digits):");
    if (entered === null) {
      await loadMyOrders();
      return;
    }

    const cfg = window.ZELO_CONFIG || {};
    const workerUrl = String(cfg.WORKER_URL || "").replace(/\/$/, "");
    const { data: sessData } = await db.auth.getSession();
    const token = sessData?.session?.access_token || "";

    if (!workerUrl || !token) {
      alert("Cannot verify delivery right now. Please sign in again.");
      await loadMyOrders();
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
        await loadMyOrders();
        return;
      }
    } catch (err) {
      alert("Could not verify delivery code: " + err.message);
      await loadMyOrders();
      return;
    }

    await loadMyOrders();
    return;
  }

  const { error } = await db.from("orders").update({ dispatch_status: status }).eq("id", orderId);
  if (error) {
    alert("Could not update order status: " + error.message);
  }
  await loadMyOrders();
}

document.getElementById("paneOrders").addEventListener("click", (event) => {
  const btn = event.target.closest('[data-action="save-rider"]');
  if (btn) saveRider(btn.getAttribute("data-order-id"));
});

document.getElementById("paneOrders").addEventListener("change", (event) => {
  const select = event.target.closest('select[data-action="update-status"]');
  if (select) updateStatus(select.getAttribute("data-order-id"), select.value);
});

document.getElementById("myProductsList").addEventListener("click", (event) => {
  const btn = event.target.closest('[data-action="delete-product"]');
  if (btn) deleteProduct(btn.getAttribute("data-product-id"));
});

document.getElementById("logoutBtn").addEventListener("click", signOut);
document.getElementById("authTabSignup").addEventListener("click", () => setAuthMode("signup"));
document.getElementById("authTabLogin").addEventListener("click", () => setAuthMode("login"));
document.getElementById("authSubmitBtn").addEventListener("click", handleAuth);
document.getElementById("tOrders").addEventListener("click", () => showTab("orders"));
document.getElementById("tMenu").addEventListener("click", () => showTab("menu"));
document.getElementById("tStore").addEventListener("click", () => showTab("store"));
document.getElementById("saveProdBtn").addEventListener("click", addProduct);
document.getElementById("saveStoreBtn").addEventListener("click", saveStore);

checkSession();
