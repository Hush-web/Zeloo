const cfg = window.ZELO_CONFIG || {};
const db = (cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("YOUR_PROJECT_ID"))
  ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

const zones = ["Ado Ekiti • Campus", "Ado Ekiti • Okesa", "Ado Ekiti • Fajuyi", "Ado Ekiti • Ajilosun", "Ado Ekiti • Old Garage", "Ado Ekiti • Odo-Ado", "Ado Ekiti • Adebayo", "Ado Ekiti • Basiri", "Ado Ekiti • GRA", "Ado Ekiti • Housing Estate", "Ado Ekiti • Oke-Ila", "Ado Ekiti • Dallimore", "Ado Ekiti • Nova Road", "Ado Ekiti • Ajebamidele", "Ado Ekiti • Ureje", "Ado Ekiti • Poly Road", "Ado Ekiti • Omisanjana", "Ado Ekiti • Ilokun", "Iworoko", "Ado Ekiti • EKSU Axis", "Ado Ekiti • Awedele", "Ado Ekiti • Ikere Road", "Ado Ekiti • ABUAD Axis"];
let zoneIdx = 0;

const cats = [
  { id: "All", label: "All Items" },
  { id: "Food", label: "🍔 Food" },
  { id: "Pharmacy", label: "💊 Pharmacy" },
  { id: "Groceries", label: "🛒 Essentials" }
];

let vendors = [];
let products = [];
let cart = JSON.parse(sessionStorage.getItem("zelo_bag") || "[]");
let activeCat = "All";
let currentStoreSlug = null;

const LS_ORDERS = "zelo_orders";
const LS_LANDMARKS = "zelo_landmarks";
const LS_GROUP_NAME = "zelo_group_name";
const LS_GROUP_NOTE = "zelo_group_note";
const LS_REF = "zelo_ref";
const LOYALTY_INTERVAL = 5;
const LOYALTY_REWARD = 400;

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {}
}

let orderHistory = readJson(LS_ORDERS, []);
let landmarks = readJson(LS_LANDMARKS, []);
let groupCartToken = null;
let groupCart = null;
let groupMemberName = localStorage.getItem(LS_GROUP_NAME) || "";
let groupMemberNote = localStorage.getItem(LS_GROUP_NOTE) || "";
let lastLoyalty = null;
let lastPerks = null;
let activeReferralCode = localStorage.getItem(LS_REF) || "";
let ownReferralCode = "";

const FALLBACK_BANNER = "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80";
const FALLBACK_FOOD = "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=500&q=80";

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str.trim().toLowerCase()));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function workerBase() {
  return String(cfg.WORKER_URL || "").replace(/\/+$/, "");
}

let locationAccuracyMeters = null;
let latestServerQuote = null;
let latestQuoteError = null;
let quoteTimer = null;

function getDeliveryCoordinates() {
  const latEl = document.getElementById("deliveryLat");
  const lngEl = document.getElementById("deliveryLng");
  const latRaw = latEl ? latEl.value.trim() : "";
  const lngRaw = lngEl ? lngEl.value.trim() : "";
  if (!latRaw && !lngRaw) {
    return { ok: true, latitude: null, longitude: null, missing: true };
  }
  if (!latRaw || !lngRaw) {
    return { ok: false, error: "Enter both latitude and longitude." };
  }
  const latitude = Number(latRaw);
  const longitude = Number(lngRaw);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, error: "Latitude must be between -90 and 90." };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, error: "Longitude must be between -180 and 180." };
  }
  return { ok: true, latitude, longitude, missing: false };
}

function updateLocationStatus(message) {
  const status = document.getElementById("locationStatus");
  if (status) status.textContent = message;
}

function setDeliveryCoordinateInputs(latitude, longitude) {
  const latEl = document.getElementById("deliveryLat");
  const lngEl = document.getElementById("deliveryLng");
  if (latEl) latEl.value = Number(latitude).toFixed(6);
  if (lngEl) lngEl.value = Number(longitude).toFixed(6);
  latestServerQuote = null;
  latestQuoteError = null;
  syncCart({ skipServerQuote: true });
  scheduleServerQuote(0);
}

function useCurrentLocation() {
  if (!navigator.geolocation) {
    updateLocationStatus("This browser does not support location. Enter coordinates manually.");
    showToast("Location is not available in this browser.", "warning");
    return;
  }
  updateLocationStatus("Getting your current location...");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      locationAccuracyMeters = Number(accuracy) || null;
      setDeliveryCoordinateInputs(latitude, longitude);
      const accuracyText = locationAccuracyMeters
        ? ` (+/- ${Math.round(locationAccuracyMeters)}m)`
        : "";
      updateLocationStatus(`Location captured${accuracyText}. You can adjust the coordinates below.`);
      showToast("Location captured for delivery pricing.", "success");
    },
    (error) => {
      const message = error?.code === 1
        ? "Location permission was blocked. Enter coordinates manually or allow access."
        : "Could not read your location. Enter coordinates manually or try again.";
      updateLocationStatus(message);
      showToast(message, "warning");
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
  );
}

function clearDeliveryLocation() {
  const latEl = document.getElementById("deliveryLat");
  const lngEl = document.getElementById("deliveryLng");
  if (latEl) latEl.value = "";
  if (lngEl) lngEl.value = "";
  locationAccuracyMeters = null;
  latestServerQuote = null;
  latestQuoteError = null;
  updateLocationStatus("Set your location so Zelo can verify the delivery distance.");
  syncCart({ skipServerQuote: true });
}

function onManualCoordinatesChanged() {
  locationAccuracyMeters = null;
  const coords = getDeliveryCoordinates();
  latestServerQuote = null;
  latestQuoteError = null;
  if (!coords.ok) {
    updateLocationStatus(coords.error);
    syncCart({ skipServerQuote: true });
    return;
  }
  updateLocationStatus(coords.missing
    ? "Set your location so Zelo can verify the delivery distance."
    : "Manual coordinates set.");
  syncCart({ skipServerQuote: true });
  scheduleServerQuote();
}

function currentQuoteKey() {
  const coords = getDeliveryCoordinates();
  const itemsKey = cart
    .map(item => `${item.id}:${item.qty}`)
    .sort()
    .join(",");
  const lat = coords.ok && coords.latitude !== null ? coords.latitude.toFixed(6) : "";
  const lng = coords.ok && coords.longitude !== null ? coords.longitude.toFixed(6) : "";
  const zone = document.getElementById("custZone")?.value || "";
  const tier = document.getElementById("courierTier")?.value || "standard";
  const email = document.getElementById("custEmail")?.value.trim() || "";
  const phone = document.getElementById("custPhone")?.value.trim() || "";
  return [
    cart[0]?.vendor_id || "",
    zone,
    tier,
    itemsKey,
    lat,
    lng,
    groupCartToken || "",
    email,
    phone,
    activeReferralCode || ""
  ].join("|");
}

function getMatchedServerQuote() {
  if (!latestServerQuote) return null;
  return latestServerQuote.key === currentQuoteKey() ? latestServerQuote.data : null;
}

function scheduleServerQuote(delay = 650) {
  if (quoteTimer) clearTimeout(quoteTimer);
  quoteTimer = setTimeout(() => {
    quoteTimer = null;
    refreshServerQuote();
  }, delay);
}

async function refreshServerQuote({ silent = true } = {}) {
  const workerUrl = workerBase();
  if (!workerUrl || cart.length === 0) {
    latestServerQuote = null;
    latestQuoteError = null;
    syncCart({ skipServerQuote: true });
    return;
  }

  const coords = getDeliveryCoordinates();
  const requestKey = currentQuoteKey();
  if (!coords.ok) {
    latestServerQuote = null;
    latestQuoteError = { key: requestKey, message: coords.error };
    syncCart({ skipServerQuote: true });
    return;
  }

  try {
    const res = await fetch(`${workerUrl}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vendorId: cart[0].vendor_id,
        deliveryZone: document.getElementById("custZone")?.value || "",
        courierTier: document.getElementById("courierTier")?.value || "standard",
        items: cart.map(item => ({ id: item.id, qty: item.qty })),
        groupCartToken: groupCartToken || "",
        customerEmail: document.getElementById("custEmail")?.value.trim() || "",
        customerPhone: document.getElementById("custPhone")?.value.trim() || "",
        referralCode: activeReferralCode || "",
        deliveryLatitude: coords.latitude,
        deliveryLongitude: coords.longitude
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Could not calculate delivery fee (${res.status})`);
    }
    if (requestKey !== currentQuoteKey()) return;
    latestServerQuote = { key: requestKey, data };
    latestQuoteError = null;
  } catch (err) {
    if (requestKey === currentQuoteKey()) {
      latestServerQuote = null;
      latestQuoteError = {
        key: requestKey,
        message: friendlyError(err, "Could not calculate delivery fee.")
      };
    }
    if (!silent) showToast(friendlyError(err, "Could not calculate delivery fee."), "warning");
  } finally {
    syncCart({ skipServerQuote: true });
  }
}

function copyText(text, message = "Copied") {
  const value = String(text || "");
  if (!value) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(value).then(
      () => showToast(message, "success"),
      () => showToast(value, "info", 7000)
    );
  } else {
    showToast(value, "info", 7000);
  }
}

function referralLink(code) {
  return `${window.location.origin}/?ref=${encodeURIComponent(code)}`;
}

function giftLink(orderCode, token) {
  return `${window.location.origin}/track/${encodeURIComponent(orderCode)}?gift=${encodeURIComponent(token)}`;
}

function saveOrderToHistory(order, meta) {
  const record = {
    code: order.orderCode,
    email: meta.email,
    buyer_name: meta.buyerName || "",
    buyer_phone: meta.buyerPhone || "",
    vendor_id: meta.vendorId,
    vendor_name: order.vendorName || meta.vendorName || "",
    vendor_slug: meta.vendorSlug || "",
    created_at: new Date().toISOString(),
    items: meta.items || [],
    subtotal: Number(order.subtotal || 0),
    delivery_fee: Number(order.deliveryFee || 0),
    delivery_distance_km: order.deliveryDistanceKm ?? null,
    delivery_fee_breakdown: order.deliveryFeeBreakdown || null,
    total: Number(order.totalAmount || 0),
    seller_note: meta.sellerNote || "",
    delivery_address: meta.deliveryAddress || "",
    delivery_zone: meta.deliveryZone || "",
    courier_tier: meta.courierTier || "standard",
    is_gift: Boolean(order.isGift),
    gift_token: order.giftToken || "",
    delivery_code: order.isGift ? order.deliveryCode || "" : "",
    recipient_name: order.recipientName || ""
  };
  orderHistory = [record, ...(Array.isArray(orderHistory) ? orderHistory : []).filter(item => item.code !== record.code)].slice(0, 20);
  writeJson(LS_ORDERS, orderHistory);
  renderOrderHistory();
}

function renderOrderHistory() {
  const box = document.getElementById("ordersList");
  if (!box) return;
  const orders = Array.isArray(orderHistory) ? orderHistory : [];
  if (orders.length === 0) {
    box.innerHTML = `<div class="empty-state">No saved orders yet. Your next order will appear here for 1-tap reorder.</div>`;
    return;
  }
  box.innerHTML = orders.map(order => {
    const items = (order.items || []).map(item => `${item.qty}× ${escapeHtml(item.name)}`).join(", ");
    const when = order.created_at ? new Date(order.created_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" }) : "";
    return `
      <div class="order-card">
        <div class="order-card-top">
          <div>
            <div style="font-weight:800;">${escapeHtml(order.code)} · ${escapeHtml(order.vendor_name || "Zelo")}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;">${escapeHtml(when)} · ₦${Number(order.total || 0).toLocaleString()}</div>
          </div>
          <span class="status-badge">${order.is_gift ? "Gift Drop" : "Order"}</span>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-top:7px;">${items || "Items saved"}</div>
        ${order.delivery_distance_km != null ? `<div style="font-size:11px;color:var(--muted);margin-top:3px;">📏 Delivery distance: ${Number(order.delivery_distance_km).toFixed(1)} km</div>` : ""}
        ${order.seller_note ? `<div style="font-size:11px;color:#92400E;margin-top:5px;">Note: ${escapeHtml(order.seller_note)}</div>` : ""}
        <div class="order-actions">
          <button type="button" class="mini-btn" data-track-code="${escapeHtml(order.code)}" data-track-email="${escapeHtml(order.email)}">Track</button>
          <button type="button" class="mini-btn emerald" data-reorder-code="${escapeHtml(order.code)}">Order Again</button>
          ${order.gift_token ? `<button type="button" class="mini-btn" data-share-gift="${escapeHtml(order.code)}" data-gift-token="${escapeHtml(order.gift_token)}">Copy Gift Link</button><button type="button" class="mini-btn emerald" data-whatsapp-gift="${escapeHtml(giftLink(order.code, order.gift_token))}" data-gift-code="${escapeHtml(order.delivery_code || "")}">WhatsApp</button>` : ""}
        </div>
      </div>
    `;
  }).join("");
}

function renderPerksCard() {
  const box = document.getElementById("perksCard");
  if (!box) return;
  const loyalty = lastPerks?.loyalty || lastLoyalty || {
    deliveredCount: 0,
    nextRewardIn: LOYALTY_INTERVAL,
    rewardNaira: LOYALTY_REWARD
  };
  const count = Number(loyalty.deliveredCount || 0);
  const credit = Number(lastPerks?.availableCreditNaira || 0);
  const rewardReady = count > 0 && count % LOYALTY_INTERVAL === 0 && credit > 0;
  const progress = rewardReady
    ? 100
    : Math.round(((count % LOYALTY_INTERVAL) / LOYALTY_INTERVAL) * 100);
  const referralCode = lastPerks?.referralCode || ownReferralCode;
  box.innerHTML = `
    <div class="loyalty-box" style="margin-top:0;">
      <strong>Zelo Rewards</strong>
      <div style="margin-top:4px;">${count > 0 ? `${count} delivered order${count === 1 ? "" : "s"}. ` : ""}${credit > 0 ? `₦${credit.toLocaleString()} delivery credit ready.` : `${loyalty.nextRewardIn} more to unlock ₦${Number(loyalty.rewardNaira || LOYALTY_REWARD).toLocaleString()} off delivery.`}</div>
      <div class="loyalty-progress"><span style="width:${progress}%;"></span></div>
    </div>
    ${referralCode ? `
      <div class="card-box" style="margin-bottom:14px;">
        <div style="font-weight:800;font-size:14px;">Refer a friend, earn ₦400</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">Your friend gets a great first Zelo order. You get ₦400 off delivery after their first delivered order.</div>
        <div style="display:flex;gap:7px;margin-top:9px;flex-wrap:wrap;">
          <button type="button" class="mini-btn emerald" data-share-referral="${escapeHtml(referralCode)}">Share referral link</button>
          <button type="button" class="mini-btn" data-copy-referral="${escapeHtml(referralCode)}">Copy code</button>
        </div>
      </div>
    ` : ""}
  `;
}

function renderLoyaltyBox(loyalty, creditNaira = 0, discountNaira = 0) {
  const text = document.getElementById("loyaltyText");
  const bar = document.getElementById("loyaltyBar");
  if (!text || !bar) return;
  const info = loyalty || lastLoyalty || { deliveredCount: 0, nextRewardIn: LOYALTY_INTERVAL, rewardNaira: LOYALTY_REWARD };
  const count = Number(info.deliveredCount || 0);
  const rewardReady = count > 0 && count % LOYALTY_INTERVAL === 0 && (creditNaira > 0 || discountNaira > 0);
  const progress = rewardReady
    ? 100
    : Math.round(((count % LOYALTY_INTERVAL) / LOYALTY_INTERVAL) * 100);
  if (discountNaira > 0) {
    text.textContent = `₦${Number(discountNaira).toLocaleString()} rewards discount applied to this order.`;
  } else if (creditNaira > 0) {
    text.textContent = `₦${Number(creditNaira).toLocaleString()} delivery credit ready — it will be applied at payment.`;
  } else {
    text.textContent = `${count > 0 ? `${count} delivered order${count === 1 ? "" : "s"}. ` : ""}${info.nextRewardIn} more to unlock ₦${Number(info.rewardNaira || LOYALTY_REWARD).toLocaleString()} off delivery.`;
  }
  bar.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  const discountRow = document.getElementById("discountRow");
  const discountText = document.getElementById("discountText");
  if (discountRow && discountText) {
    discountRow.style.display = discountNaira > 0 ? "flex" : "none";
    discountText.textContent = Number(discountNaira || 0).toLocaleString();
  }
}

async function refreshPerks() {
  const email = document.getElementById("custEmail")?.value.trim() || orderHistory?.[0]?.email || "";
  const phone = document.getElementById("custPhone")?.value.trim() || "";
  if (!email && !phone) {
    renderPerksCard();
    return;
  }
  const base = workerBase();
  if (!base) return;
  try {
    const res = await fetch(`${base}/api/buyer/perks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, phone })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return;
    lastPerks = data;
    lastLoyalty = data.loyalty || lastLoyalty;
    if (data.referralCode) {
      ownReferralCode = data.referralCode;
    }
    renderPerksCard();
    renderLoyaltyBox(lastLoyalty, data.availableCreditNaira || 0, 0);
  } catch (_) {}
}

function loadLandmarks() {
  landmarks = readJson(LS_LANDMARKS, []);
  renderLandmarks();
  syncLandmarksFromCloud();
}

function renderLandmarks() {
  const select = document.getElementById("landmarkSelect");
  if (!select) return;
  const list = Array.isArray(landmarks) ? landmarks : [];
  select.innerHTML = `<option value="">Saved landmarks</option>` + list.map((item, index) =>
    `<option value="${index}">${escapeHtml(item.label || "Custom")} — ${escapeHtml(item.address || "")}</option>`
  ).join("");
}

function applyLandmark(index) {
  const item = (landmarks || [])[Number(index)];
  if (!item) return;
  const addr = document.getElementById("addrField");
  const zone = document.getElementById("custZone");
  if (addr) addr.value = item.address || "";
  if (zone && item.zone) {
    zone.value = item.zone;
    syncZoneFromCheckout();
  }
  const hasCoordinates = item.latitude !== null && item.latitude !== undefined &&
    item.longitude !== null && item.longitude !== undefined;
  const latitude = hasCoordinates ? Number(item.latitude) : NaN;
  const longitude = hasCoordinates ? Number(item.longitude) : NaN;
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
    setDeliveryCoordinateInputs(latitude, longitude);
    updateLocationStatus("Saved landmark coordinates applied.");
  } else {
    latestServerQuote = null;
    syncCart();
  }
  showToast(`${item.label || "Landmark"} filled in.`, "success");
}

async function syncLandmarksFromCloud() {
  if (!db) return;
  try {
    const { data: sessionData } = await db.auth.getSession();
    if (!sessionData?.session?.user) return;
    let result = await db.from("zelo_saved_landmarks")
      .select("label,address,zone,latitude,longitude")
      .order("created_at", { ascending: false });
    if (result.error) {
      result = await db.from("zelo_saved_landmarks")
        .select("label,address,zone")
        .order("created_at", { ascending: false });
    }
    const { data, error } = result;
    if (error || !Array.isArray(data)) return;
    const merged = [...data, ...landmarks].filter((item, index, all) =>
      all.findIndex(other => other.label === item.label && other.address === item.address) === index
    ).slice(0, 10);
    landmarks = merged;
    writeJson(LS_LANDMARKS, landmarks);
    renderLandmarks();
  } catch (_) {}
}

async function saveCurrentLandmark() {
  const addr = document.getElementById("addrField")?.value.trim() || "";
  const zone = document.getElementById("custZone")?.value || "";
  if (!addr) {
    showToast("Enter a delivery address first.", "warning");
    return;
  }
  const label = await showPrompt({
    title: "Save this landmark",
    message: "Choose a short label so checkout is faster next time.",
    label: "Label",
    placeholder: "Home, Hostel, Office, Custom",
    value: "Home",
    maxLength: 30,
    confirmText: "Save landmark"
  });
  if (label === null) return;
  const coords = getDeliveryCoordinates();
  const entry = {
    label: String(label || "Custom").trim().slice(0, 30) || "Custom",
    address: addr,
    zone
  };
  if (coords.ok && coords.latitude !== null && coords.longitude !== null) {
    entry.latitude = coords.latitude;
    entry.longitude = coords.longitude;
  }
  landmarks = [entry, ...(landmarks || []).filter(item => !(item.label === entry.label && item.address === entry.address))].slice(0, 10);
  writeJson(LS_LANDMARKS, landmarks);
  renderLandmarks();
  showToast("Landmark saved.", "success");

  if (!db) return;
  try {
    const { data: sessionData } = await db.auth.getSession();
    const user = sessionData?.session?.user;
    if (!user) return;
    const baseRow = {
      user_id: user.id,
      label: entry.label,
      address: entry.address,
      zone: entry.zone
    };
    let saved = await db.from("zelo_saved_landmarks").upsert({
      ...baseRow,
      ...(entry.latitude != null ? { latitude: entry.latitude, longitude: entry.longitude } : {})
    }, { onConflict: "user_id,label,address" });
    if (saved.error && entry.latitude != null) {
      await db.from("zelo_saved_landmarks").upsert(baseRow, { onConflict: "user_id,label,address" });
    }
  } catch (_) {}
}

async function ensureGroupMemberName() {
  if (groupMemberName) return groupMemberName;
  const name = await showPrompt({
    title: "Join the group order",
    message: "Your name helps the vendor pack each person's items separately.",
    label: "Your name",
    placeholder: "e.g. Tunde",
    maxLength: 60,
    confirmText: "Join group"
  });
  if (name === null) return "";
  groupMemberName = String(name || "").trim().slice(0, 60) || "Guest";
  localStorage.setItem(LS_GROUP_NAME, groupMemberName);
  const input = document.getElementById("groupMemberName");
  if (input) input.value = groupMemberName;
  return groupMemberName;
}

function renderGroupBanner() {
  const banner = document.getElementById("groupBanner");
  const members = document.getElementById("groupMembers");
  const startBtn = document.getElementById("startGroupBtn");
  if (!banner) return;
  const activeForStore = Boolean(
    groupCartToken &&
    (!groupCart?.vendorSlug || !currentStoreSlug || groupCart.vendorSlug === currentStoreSlug)
  );
  banner.style.display = activeForStore ? "block" : "none";
  if (startBtn) startBtn.textContent = activeForStore ? "👥 Group Link" : "👥 Group Order";
  if (members) {
    const byPerson = new Map();
    for (const item of groupCart?.items || []) {
      const name = item.addedBy || "Guest";
      byPerson.set(name, (byPerson.get(name) || 0) + Number(item.qty || 0));
    }
    members.textContent = byPerson.size
      ? Array.from(byPerson.entries()).map(([name, qty]) => `${name}: ${qty} item${qty === 1 ? "" : "s"}`).join(" · ")
      : "No items yet. Add the first item.";
  }
  const nameInput = document.getElementById("groupMemberName");
  if (nameInput && groupMemberName) nameInput.value = groupMemberName;
  const noteInput = document.getElementById("groupNote");
  if (noteInput && groupMemberNote) noteInput.value = groupMemberNote;
}

function applyGroupCart(group) {
  if (!group) return;
  groupCart = group;
  groupCartToken = group.token;
  const vendor = vendors.find(item => String(item.id) === String(group.vendorId));
  cart = (group.items || []).map(item => ({
    id: item.productId,
    group_item_id: item.id,
    vendor_id: group.vendorId,
    vendor_name: vendor?.name || "Group order",
    vendor_zone: vendor?.zone || "",
    delivery_fee: vendor?.delivery_fee ?? 1000,
    name: item.name,
    price: Number(item.price || 0),
    qty: Number(item.qty || 0),
    added_by: item.addedBy || "Guest",
    seller_note: item.sellerNote || ""
  }));
  saveBag();
  syncCart();
  renderGroupBanner();
}

async function loadGroupCartToken(token) {
  const base = workerBase();
  if (!base || !token) return false;
  try {
    const res = await fetch(`${base}/api/group-cart?token=${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.cart) {
      showToast("This group cart link is invalid or expired.", "error");
      return false;
    }
    applyGroupCart(data.cart);
    if (data.cart.vendorSlug) openStore(data.cart.vendorSlug);
    return true;
  } catch (_) {
    showToast("Could not load the group cart.", "error");
    return false;
  }
}

async function groupCartAction(payload) {
  const base = workerBase();
  if (!base || !groupCartToken) return null;
  try {
    const res = await fetch(`${base}/api/group-cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: groupCartToken, ...payload })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(data.error || "Could not update the group cart.", "error");
      return null;
    }
    if (data.cart) applyGroupCart(data.cart);
    return data.cart;
  } catch (_) {
    showToast("Could not update the group cart.", "error");
    return null;
  }
}

async function addGroupCartItem(productId) {
  const name = await ensureGroupMemberName();
  if (!name) return false;
  const note = (document.getElementById("groupNote")?.value || groupMemberNote || "").trim().slice(0, 200);
  const cartData = await groupCartAction({ productId, qty: 1, addedBy: name, sellerNote: note });
  if (!cartData) return false;
  showToast("Added to the group order.", "success");
  return true;
}

async function setGroupCartItemQty(itemId, qty) {
  if (qty <= 0) return groupCartAction({ action: "remove", itemId });
  return groupCartAction({ action: "set", itemId, qty });
}

async function clearGroupCart() {
  const data = await groupCartAction({ action: "clear" });
  if (data) {
    cart = [];
    saveBag();
    syncCart();
    closeCheckout();
  }
}

async function startGroupOrder() {
  const base = workerBase();
  const vendor = vendors.find(item => item.slug === currentStoreSlug);
  if (!base || !vendor) {
    showToast("Open a store first to start a group order.", "warning");
    return;
  }
  if (groupCartToken && groupCart?.vendorSlug === currentStoreSlug) {
    shareGroupCart();
    return;
  }
  if (cart.length > 0) {
    const start = await showConfirm({
      title: "Start a group order?",
      message: "Your current bag will be replaced by the shared group cart.",
      confirmText: "Start group order"
    });
    if (!start) return;
  }
  try {
    const res = await fetch(`${base}/api/group-cart`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: vendor.id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.token) {
      showToast(data.error || "Could not start a group order.", "error");
      return;
    }
    const path = `/store/${encodeURIComponent(vendor.slug)}?cart=${data.token}`;
    window.history.replaceState({}, "", path);
    await loadGroupCartToken(data.token);
    const link = `${window.location.origin}${path}`;
    copyText(link, "Group link copied. Send it to friends.");
  } catch (_) {
    showToast("Could not start a group order.", "error");
  }
}

function shareGroupCart() {
  const vendor = vendors.find(item => item.slug === currentStoreSlug);
  const slug = groupCart?.vendorSlug || vendor?.slug || currentStoreSlug;
  if (!groupCartToken || !slug) return;
  const link = `${window.location.origin}/store/${encodeURIComponent(slug)}?cart=${groupCartToken}`;
  copyText(link, "Group link copied. Send it to friends.");
}

async function loadGiftTracking(token) {
  const box = document.getElementById("trackResult");
  if (!box) return;
  box.innerHTML = `<div class="empty-state">Loading your gift drop...</div>`;
  const base = workerBase();
  if (!base) {
    box.innerHTML = `<div class="card-box" style="text-align:center;color:var(--red);font-size:13px;">Gift tracking is unavailable right now.</div>`;
    return;
  }
  try {
    const res = await fetch(`${base}/api/gift-track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ giftToken: token })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.order_code) {
      box.innerHTML = `<div class="card-box" style="text-align:center;color:var(--red);font-size:13px;">This gift link is invalid or expired.</div>`;
      return;
    }
    const labels = {
      paid: "Paid • Awaiting Vendor",
      preparing: "Vendor Preparing",
      ready_for_rider: "Ready for Rider",
      in_transit: "Rider In Transit",
      delivered: "Delivered"
    };
    box.innerHTML = `
      <div class="card-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong>🎁 ${escapeHtml(data.order_code)} • ${escapeHtml(data.vendor_name || "Zelo")}</strong>
          <span class="status-badge">${escapeHtml(labels[data.dispatch_status] || data.dispatch_status)}</span>
        </div>
        <div style="font-size:13px;margin-bottom:8px;">For <strong>${escapeHtml(data.recipient_name || "you")}</strong></div>
        ${data.gift_message ? `<div class="gift-share">“${escapeHtml(data.gift_message)}”</div>` : ""}
        <div style="font-size:12px;background:var(--bg);padding:10px;border-radius:12px;margin-top:10px;">
          <div>📍 Zone: <strong>${escapeHtml(data.delivery_zone || "Ado Ekiti")}</strong>${data.courier_name ? ` · 🛵 ${escapeHtml(data.courier_name)}` : ""}</div>
          <div style="margin-top:6px;">${(data.items || []).map(item => `${escapeHtml(item.qty)}× ${escapeHtml(item.name)}`).join(", ")}</div>
        </div>
        <div class="privacy-note">This gift link is private. It shows delivery progress only — never payment details.</div>
      </div>
    `;
  } catch (_) {
    box.innerHTML = `<div class="card-box" style="text-align:center;color:var(--red);font-size:13px;">Could not load this gift link.</div>`;
  }
}

async function reorderOrder(code) {
  const record = (orderHistory || []).find(item => item.code === code);
  if (!record) return;
  const available = [];
  const unavailable = [];
  const priceChanged = [];
  for (const item of record.items || []) {
    const live = products.find(product => String(product.id) === String(item.id) && String(product.vendor_id) === String(record.vendor_id));
    if (!live || live.in_stock === false) {
      unavailable.push(item.name);
      continue;
    }
    if (Number(live.price) !== Number(item.price)) priceChanged.push(item.name);
    available.push({
      id: live.id,
      vendor_id: live.vendor_id,
      vendor_name: live.vendors.name,
      vendor_zone: live.vendors.zone,
      delivery_fee: live.vendors.delivery_fee,
      name: live.name,
      price: Number(live.price),
      qty: Number(item.qty || 1)
    });
  }
  if (available.length === 0) {
    showToast("None of those items are available right now.", "error");
    return;
  }
  if (cart.length > 0) {
    const replace = await showConfirm({
      title: "Replace your bag?",
      message: "Your current bag will be replaced with this past order.",
      confirmText: "Replace bag"
    });
    if (!replace) return;
  }
  groupCartToken = null;
  groupCart = null;
  renderGroupBanner();
  window.history.replaceState({}, "", "/");
  cart = available;
  saveBag();
  syncCart();
  document.getElementById("custName").value = record.buyer_name || document.getElementById("custName").value;
  document.getElementById("custEmail").value = record.email || "";
  document.getElementById("custPhone").value = record.buyer_phone || document.getElementById("custPhone").value;
  document.getElementById("addrField").value = record.delivery_address || "";
  document.getElementById("sellerNoteField").value = record.seller_note || "";
  document.getElementById("courierTier").value = record.courier_tier || "standard";
  if (record.delivery_zone) {
    document.getElementById("custZone").value = record.delivery_zone;
    syncZoneFromCheckout();
  }
  updateSellerNoteCounter();
  syncCart();
  openCheckout();
  if (unavailable.length) showToast(`Unavailable and removed: ${unavailable.join(", ")}`, "warning", 6000);
  if (priceChanged.length) showToast(`Prices updated for: ${priceChanged.join(", ")}`, "info", 6000);
  if (!unavailable.length && !priceChanged.length) showToast("Past order loaded. Review and pay.", "success");
}

function saveBag() {
  sessionStorage.setItem("zelo_bag", JSON.stringify(cart));
}

function rehydrateCart() {
  if (!Array.isArray(cart) || cart.length === 0) return;

  const productById = new Map(products.map(p => [String(p.id), p]));
  const activeVendorIds = new Set(vendors.map(v => String(v.id)));
  const removed = [];
  const next = [];

  for (const row of cart) {
    // Group-cart rows are restored from the server token, never as a normal bag.
    if (row.group_item_id) continue;
    const product = productById.get(String(row.id));
    const vendorId = String(row.vendor_id ?? "");
    if (!product || !activeVendorIds.has(vendorId) || String(product.vendor_id) !== vendorId) {
      removed.push({ id: row.id, vendor_id: row.vendor_id, name: row.name });
      continue;
    }
    next.push({
      ...row,
      vendor_id: product.vendor_id,
      vendor_name: product.vendors.name,
      vendor_zone: product.vendors.zone,
      delivery_fee: product.vendors.delivery_fee,
      name: product.name,
      price: Number(product.price)
    });
  }

  if (removed.length > 0) {
    console.warn("Removed unavailable cart items", removed);
  }

  cart = next;
  saveBag();
  syncCart();
}

function switchView(viewId) {
  const sheet = document.getElementById("sheetBg");
  if (sheet) sheet.style.display = "none";
  document.querySelectorAll(".view-pane").forEach(el => el.style.display = "none");
  document.getElementById(viewId).style.display = "block";
  window.scrollTo(0, 0);
  if (viewId === "ordersView") {
    renderOrderHistory();
    refreshPerks();
  }
}

function cycleZone() {
  zoneIdx = (zoneIdx + 1) % zones.length;
  document.getElementById("zoneText").textContent = zones[zoneIdx];
  document.getElementById("custZone").value = zones[zoneIdx];
  syncCart();
}

function syncZoneFromCheckout() {
  const z = document.getElementById("custZone").value;
  const idx = zones.indexOf(z);
  if (idx !== -1) zoneIdx = idx;
  document.getElementById("zoneText").textContent = z;
  syncCart();
}

function updateSellerNoteCounter() {
  const field = document.getElementById("sellerNoteField");
  const counter = document.getElementById("sellerNoteCount");
  if (field && counter) counter.textContent = `${field.value.length}/200`;
}

function renderPills() {
  document.getElementById("catPills").innerHTML = cats.map(c =>
    `<button type="button" class="pill ${activeCat === c.id ? 'active' : ''}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
  ).join("");
}

function setCat(c) {
  activeCat = c;
  renderPills();
  renderFeed();
}

function bindControls() {
  const byId = (id) => document.getElementById(id);
  byId("cycleZoneBtn")?.addEventListener("click", cycleZone);
  byId("searchInput")?.addEventListener("input", renderFeed);
  byId("searchBtn")?.addEventListener("click", renderFeed);
  byId("shareStoreBtn")?.addEventListener("click", shareStore);
  byId("startGroupBtn")?.addEventListener("click", startGroupOrder);
  byId("shareGroupBtn")?.addEventListener("click", shareGroupCart);
  byId("lookupOrderBtn")?.addEventListener("click", () => lookupOrder());
  byId("openCheckoutBtn")?.addEventListener("click", openCheckout);
  byId("sheetBg")?.addEventListener("click", (e) => { if (e.target === e.currentTarget) closeCheckout(); });
  byId("closeCheckoutBtn")?.addEventListener("click", closeCheckout);
  byId("clearCartBtn")?.addEventListener("click", clearCart);
  byId("custZone")?.addEventListener("change", syncZoneFromCheckout);
  byId("courierTier")?.addEventListener("change", syncCart);
  byId("sellerNoteField")?.addEventListener("input", updateSellerNoteCounter);
  byId("giftToggle")?.addEventListener("change", () => {
    const fields = byId("giftFields");
    if (fields) fields.style.display = byId("giftToggle").checked ? "block" : "none";
  });
  byId("giftMessage")?.addEventListener("input", () => {
    const counter = byId("giftMessageCount");
    if (counter) counter.textContent = `${byId("giftMessage").value.length}/240`;
  });
  byId("landmarkSelect")?.addEventListener("change", (event) => applyLandmark(event.target.value));
  byId("saveLandmarkBtn")?.addEventListener("click", saveCurrentLandmark);
  byId("useLocationBtn")?.addEventListener("click", useCurrentLocation);
  byId("clearLocationBtn")?.addEventListener("click", clearDeliveryLocation);
  byId("deliveryLat")?.addEventListener("input", onManualCoordinatesChanged);
  byId("deliveryLng")?.addEventListener("input", onManualCoordinatesChanged);
  byId("custEmail")?.addEventListener("change", () => { refreshPerks(); scheduleServerQuote(); });
  byId("custPhone")?.addEventListener("change", () => { refreshPerks(); scheduleServerQuote(); });
  byId("groupMemberName")?.addEventListener("input", (event) => {
    groupMemberName = event.target.value.trim().slice(0, 60);
    localStorage.setItem(LS_GROUP_NAME, groupMemberName);
  });
  byId("groupNote")?.addEventListener("input", (event) => {
    groupMemberNote = event.target.value.trim().slice(0, 200);
    localStorage.setItem(LS_GROUP_NOTE, groupMemberNote);
  });
  byId("paystackBtn")?.addEventListener("click", triggerPaystack);
}

async function fetchMarketplaceData() {
  const workerUrl = String(cfg.WORKER_URL || "").replace(/\/$/, "");
  if (workerUrl) {
    try {
      const [vRes, lRes] = await Promise.all([
        fetch(`${workerUrl}/api/vendors`, { headers: { Accept: "application/json" } }),
        fetch(`${workerUrl}/api/listings`, { headers: { Accept: "application/json" } })
      ]);
      if (vRes.ok && lRes.ok) {
        const [vendorRows, listingRows] = await Promise.all([vRes.json(), lRes.json()]);
        if (Array.isArray(vendorRows) && Array.isArray(listingRows)) {
          return { vendors: vendorRows, listings: listingRows };
        }
      }
      console.warn("Worker marketplace unavailable, falling back to Supabase:", vRes.status, lRes.status);
    } catch (err) {
      console.warn("Worker marketplace request failed, falling back to Supabase:", err);
    }
  }

  if (!db) return { vendors: [], listings: [] };

  const [vRes, pRes] = await Promise.all([
    db.from("vendors")
      .select("id,name,handle,slug,bio,zone,prep_time,delivery_fee,banner_url,rating,promo,is_active,is_accepting_orders,opening_time,closing_time,working_days,created_at")
      .order("created_at", { ascending: false }),
    db.from("products").select("*").order("created_at", { ascending: false })
  ]);

  if (vRes.error) console.warn("Vendor marketplace query failed:", vRes.error);
  if (pRes.error) console.warn("Listing marketplace query failed:", pRes.error);

  const vendorRows = vRes.data || [];
  const vendorMap = Object.fromEntries(vendorRows.map(v => [v.id, v]));
  return {
    vendors: vendorRows,
    listings: (pRes.data || []).map(p => ({ ...p, vendors: vendorMap[p.vendor_id] }))
  };
}

async function loadMarketplace() {
  if (!db && !(cfg.WORKER_URL || "").trim()) {
    document.getElementById("vendorCarousel").innerHTML = `<div class="empty-state">Add your Supabase URL &amp; Key in <code>config.js</code> to load live stores.</div>`;
    return;
  }

  const data = await fetchMarketplaceData();
  vendors = (data.vendors || []).filter(v => v.is_active === true);
  const vendorMap = Object.fromEntries(vendors.map(v => [String(v.id), v]));

  products = (data.listings || [])
    .filter(p => p.in_stock !== false)
    .map(p => ({ ...p, vendors: p.vendors || vendorMap[String(p.vendor_id)] }))
    .filter(p => p.vendors && vendorMap[String(p.vendors.id)]);

  renderVendors();
  renderFeed();
  rehydrateCart();
  renderOrderHistory();
  renderPerksCard();
  loadLandmarks();
  if (orderHistory?.[0]?.email) refreshPerks();

  const params = new URLSearchParams(window.location.search);
  const ref = params.get("ref");
  if (ref) {
    activeReferralCode = ref.trim().toUpperCase();
    localStorage.setItem(LS_REF, activeReferralCode);
    showToast("Referral saved. Your friend earns a reward after your first delivered order.", "info", 6000);
  }

  const storeMatch = window.location.pathname.match(/^\/store\/([^/]+)/);
  const trackMatch = window.location.pathname.match(/^\/track\/([^/]+)/);
  const cartToken = params.get("cart");
  const giftToken = params.get("gift");

  if (giftToken) {
    switchView("trackView");
    await loadGiftTracking(giftToken);
  } else if (cartToken) {
    const loaded = await loadGroupCartToken(cartToken);
    if (!loaded && storeMatch) openStore(decodeURIComponent(storeMatch[1]));
  } else if (storeMatch) {
    openStore(decodeURIComponent(storeMatch[1]));
  } else if (params.get("vendor")) {
    openStore(params.get("vendor"));
  } else if (trackMatch) {
    const code = decodeURIComponent(trackMatch[1]);
    const input = document.getElementById("trackCode");
    if (input) input.value = code;
    switchView("trackView");
  }
}

function renderVendors() {
  const box = document.getElementById("vendorCarousel");
  if (vendors.length === 0) {
    box.innerHTML = `<div class="card-box" style="width:100%;text-align:center;font-size:13px;color:var(--muted);">No live storefronts yet. <a href="vendor.html" style="color:var(--emerald);font-weight:700;">Be the first vendor →</a></div>`;
    return;
  }
  box.innerHTML = vendors.map(v => {
    const feeTag = v.delivery_fee === 0 ? "Free" : `₦${v.delivery_fee}`;
    const openNow = isVendorOpenNow(v);
    const promoBadge = openNow
      ? (v.delivery_fee === 0 ? "Free Delivery" : (v.promo || `₦${v.delivery_fee} Dispatch`))
      : "Closed now";
    return `
      <div class="v-card" data-open-slug="${escapeHtml(v.slug)}"${openNow ? "" : ' style="opacity:.72;"'}>
        <div class="v-banner">
          <img class="v-banner-img" src="${safeUrl(v.banner_url, FALLBACK_BANNER)}" alt="" loading="lazy">
          <span class="v-promo">${escapeHtml(promoBadge)}</span>
          <div class="v-avatar">${escapeHtml(v.name.charAt(0))}</div>
        </div>
        <div class="v-body">
          <div class="v-title">${escapeHtml(v.name)}</div>
          <div class="v-meta">
            <span class="v-tag">${escapeHtml(feeTag)}</span>
            <span>• ${escapeHtml(v.prep_time || '20-35 min')} •</span>
            <span>👍 ${escapeHtml(v.rating || '98%')}</span>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function renderFeed() {
  const q = document.getElementById("searchInput").value.toLowerCase();
  const filtered = products.filter(p =>
    (activeCat === "All" || p.category === activeCat) &&
    (p.name.toLowerCase().includes(q) || (p.description || "").toLowerCase().includes(q) || p.vendors.name.toLowerCase().includes(q))
  );
  const feed = document.getElementById("productFeed");
  if (filtered.length === 0) {
    feed.innerHTML = `<div class="empty-state">No items found yet.</div>`;
    return;
  }
  feed.innerHTML = filtered.map(p => {
    const openNow = isVendorOpenNow(p.vendors);
    return `
    <div class="p-card">
      <img class="p-img" src="${safeUrl(p.image_url, FALLBACK_FOOD)}" alt="${escapeHtml(p.name)}" loading="lazy">
      <div class="p-info">
        <div class="p-vendor" data-open-slug="${escapeHtml(p.vendors.slug)}">${escapeHtml(p.vendors.name)} ›</div>
        <div class="p-name">${escapeHtml(p.name)}</div>
        <div class="p-desc">${escapeHtml(p.description || "")}</div>
        <div class="p-price">₦${Number(p.price).toLocaleString()}</div>
        <div class="p-actions">
          <button class="btn-add" data-add-id="${escapeHtml(p.id)}" data-instant="false"${openNow ? "" : " disabled"}>${openNow ? "+ Add" : "Closed"}</button>
          <button class="btn-buy" data-add-id="${escapeHtml(p.id)}" data-instant="true"${openNow ? "" : " disabled"}>${openNow ? "Buy Now" : "Closed now"}</button>
        </div>
      </div>
    </div>
  `;
  }).join("");
}

function openStore(slug) {
  const v = vendors.find(x => x.slug === slug);
  if (!v) return;
  const openNow = isVendorOpenNow(v);
  currentStoreSlug = v.slug;
  renderGroupBanner();
  switchView("storeView");

  document.getElementById("stInitial").textContent = v.name.charAt(0);
  document.getElementById("stName").textContent = v.name;
  document.getElementById("stHandle").textContent = v.handle;
  document.getElementById("stBio").textContent = v.bio || "";
  document.getElementById("stRating").textContent = "👍 " + (v.rating || "98%");
  document.getElementById("stTime").textContent = openNow
    ? (v.prep_time || "20-35'")
    : "Closed now";
  document.getElementById("stFee").textContent = v.delivery_fee === 0 ? "Free" : "₦" + v.delivery_fee;

  const storeItems = products.filter(p => p.vendor_id === v.id);
  document.getElementById("storeGrid").innerHTML = storeItems.length
    ? storeItems.map(p => `
        <div class="g-card">
          <div>
            <img class="g-img" src="${safeUrl(p.image_url, FALLBACK_FOOD)}" alt="${escapeHtml(p.name)}">
            <div class="g-name">${escapeHtml(p.name)}</div>
            <div class="g-desc">${escapeHtml(p.description || "")}</div>
          </div>
          <div>
            <div class="g-price">₦${Number(p.price).toLocaleString()}</div>
            <button class="btn-buy" style="width:100%;padding:9px;" data-add-id="${escapeHtml(p.id)}" data-instant="false"${openNow ? "" : " disabled"}>${openNow ? "+ Add to Bag" : "Closed now"}</button>
          </div>
        </div>
      `).join("")
    : `<div class="empty-state" style="grid-column:1/-1;">No menu items published yet.</div>`;
}

function shareStore() {
  const url = `${window.location.origin}/?vendor=${encodeURIComponent(currentStoreSlug)}`;
  navigator.clipboard?.writeText(url);
  showToast("Storefront link copied:\n" + url, "success");
}

async function addItem(id, instantBuy) {
  const item = products.find(p => p.id === id);
  if (!item) return;
  if (!isVendorOpenNow(item.vendors)) {
    showToast(`${item.vendors.name} is closed right now. Please try again during their working hours.`, "warning");
    return;
  }

  if (groupCartToken) {
    if (groupCart && String(item.vendor_id) !== String(groupCart.vendorId)) {
      showToast("This group order is locked to one store.", "warning");
      return;
    }
    const added = await addGroupCartItem(id);
    if (added && instantBuy) openCheckout();
    return;
  }

  if (cart.length > 0 && cart[0].vendor_id !== item.vendor_id) {
    const startNew = await showConfirm({
      title: "Start a new bag?",
      message: `Your bag has items from ${cart[0].vendor_name}. Start a new bag with ${item.vendors.name}?`,
      confirmText: "Start new bag"
    });
    if (!startNew) return;
    cart = [];
  }

  const existing = cart.find(c => c.id === id);
  if (existing) existing.qty++;
  else {
    cart.push({
      id: item.id,
      vendor_id: item.vendor_id,
      vendor_name: item.vendors.name,
      vendor_zone: item.vendors.zone,
      delivery_fee: item.vendors.delivery_fee,
      name: item.name,
      price: Number(item.price),
      qty: 1
    });
  }
  saveBag();
  syncCart();
  if (instantBuy) openCheckout();
}
  function updateQty(id, delta) {
    const idx = cart.findIndex(c => String(c.group_item_id || c.id) === String(id));
    if (idx === -1) return;
    if (groupCartToken && cart[idx].group_item_id) {
      const nextQty = Number(cart[idx].qty) + Number(delta);
      setGroupCartItemQty(cart[idx].group_item_id, nextQty);
      return;
    }
    cart[idx].qty += Number(delta);
    if (cart[idx].qty <= 0) cart.splice(idx, 1);
    saveBag();
    syncCart();
    if (cart.length === 0) closeCheckout();
  }
  function clearCart() {
    if (cart.length === 0) return;
    if (groupCartToken) {
      clearGroupCart();
      return;
    }
    cart = [];
    saveBag();
    syncCart();
    closeCheckout();
  }
  function escapeHtml(v) {
    return String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;")
      .replaceAll("'", "&#39;");
  }
  function safeUrl(u, fallback) {
    const s = String(u ?? "").trim();
    if (/^https?:\/\//i.test(s) || /^\//.test(s)) return escapeHtml(s);
    return escapeHtml(fallback);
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

  function isVendorOpenNow(vendor, date = new Date()) {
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
  const PLATFORM_FEE_NAIRA = 300;
  const DEFAULT_VENDOR_DELIVERY_FEE_NAIRA = 1000;

  function getCourierQuote() {
  const zoneEl = document.getElementById("custZone");
  const tierEl = document.getElementById("courierTier");
  const zone = zoneEl ? zoneEl.value : document.getElementById("zoneText").textContent;
  const tier = tierEl ? tierEl.value : "standard";
  const tierConfig = {
    standard: { name: "Standard Dispatch", add: 0 },
    express: { name: "Priority Dispatch", add: 400 },
    bulk: { name: "Bulk / Heavy Parcel", add: 700 }
  };
  const serverQuote = getMatchedServerQuote();
  if (serverQuote) {
    return {
      fee: Number(serverQuote.deliveryFee) || 0,
      discountNaira: Number(serverQuote.discountNaira) || 0,
      totalAmount: Number(serverQuote.totalAmount) || 0,
      courierName: serverQuote.courierName || "3rd-Party Dispatch",
      deliveryDistanceKm: serverQuote.deliveryDistanceKm ?? null,
      deliveryRoadDistanceKm: serverQuote.deliveryRoadDistanceKm ?? null,
      deliveryPricingSource: serverQuote.deliveryPricingSource || null,
      server: true
    };
  }

  // Prefer the live vendor row over the cart snapshot so a vendor fee change
  // is reflected immediately, even if the bag was saved earlier.
  const liveVendor = cart.length > 0
    ? vendors.find(v => String(v.id) === String(cart[0].vendor_id))
    : null;
  const rawVendorFee = cart.length > 0
    ? (liveVendor ? liveVendor.delivery_fee : cart[0].delivery_fee)
    : null;
  const hasVendorFee = rawVendorFee !== null && rawVendorFee !== undefined && rawVendorFee !== "" && !Number.isNaN(Number(rawVendorFee));
  const baseFee = hasVendorFee ? Math.max(0, Math.round(Number(rawVendorFee))) : DEFAULT_VENDOR_DELIVERY_FEE_NAIRA;
  const tInfo = tierConfig[tier] || tierConfig.standard;
  return {
    fee: baseFee + tInfo.add,
    courierName: `${tInfo.name} (${zone})`,
    deliveryDistanceKm: null,
    deliveryRoadDistanceKm: null,
    deliveryPricingSource: "local_estimate",
    server: false
  };
}

  function syncCart(options = {}) {
    const qty = cart.reduce((s, i) => s + i.qty, 0);
    const sub = cart.reduce((s, i) => s + i.price * i.qty, 0);
    const quote = getCourierQuote();
    const fee = qty > 0 ? quote.fee : 0;
    const discount = qty > 0 ? Number(quote.discountNaira || 0) : 0;
    const platFee = qty > 0 ? PLATFORM_FEE_NAIRA : 0;
    const quotedTotal = Number(quote.totalAmount);
    const grandTotal = qty > 0
      ? (Number.isFinite(quotedTotal) && quotedTotal > 0 ? quotedTotal : sub + fee + platFee)
      : 0;
    const liveVendor = cart.length > 0
      ? vendors.find(v => String(v.id) === String(cart[0].vendor_id))
      : null;
    const vendorOpen = Boolean(liveVendor) && isVendorOpenNow(liveVendor);
    const vendorState = !liveVendor ? " · Unavailable" : (vendorOpen ? "" : " · Closed now");

    document.getElementById("cartFloat").style.display = qty > 0 ? "block" : "none";
    document.getElementById("cCount").textContent = qty;
    document.getElementById("cTotal").textContent = grandTotal.toLocaleString();
    document.getElementById("checkoutVendorLabel").textContent = cart.length > 0
      ? `${groupCartToken ? "Group order · " : ""}Store: ${cart[0].vendor_name}${vendorState}`
      : "";
    const payBtn = document.getElementById("paystackBtn");
    if (payBtn) payBtn.disabled = cart.length > 0 && !vendorOpen;

    document.getElementById("subTotal").textContent = sub.toLocaleString();
    document.getElementById("delFeeText").textContent = `₦${fee.toLocaleString()}`;
    document.getElementById("platFeeText").textContent = `₦${platFee.toLocaleString()}`;
    document.getElementById("payTotal").textContent = grandTotal.toLocaleString();
    document.getElementById("btnPayTotal").textContent = grandTotal.toLocaleString();

    const discountRow = document.getElementById("discountRow");
    if (discountRow) discountRow.style.display = discount > 0 ? "flex" : "none";
    const discountText = document.getElementById("discountText");
    if (discountText) discountText.textContent = discount.toLocaleString();

    const distanceEl = document.getElementById("deliveryDistanceText");
    if (distanceEl) {
      if (quote.deliveryDistanceKm !== null && quote.deliveryDistanceKm !== undefined) {
        const displayKm = quote.deliveryRoadDistanceKm ?? quote.deliveryDistanceKm;
        distanceEl.textContent = `${Number(displayKm).toFixed(1)} km`;
      } else if (quote.deliveryPricingSource === "vendor_base_fallback") {
        distanceEl.textContent = "Store base fee";
      } else {
        distanceEl.textContent = "—";
      }
    }

    const quoteNote = document.getElementById("deliveryQuoteNote");
    if (quoteNote) {
      const quoteKey = currentQuoteKey();
      const quoteError = latestQuoteError && latestQuoteError.key === quoteKey
        ? latestQuoteError.message
        : "";
      if (quoteError) {
        quoteNote.textContent = quoteError;
      } else if (quote.server && quote.deliveryPricingSource === "gps") {
        const displayKm = quote.deliveryRoadDistanceKm ?? quote.deliveryDistanceKm;
        quoteNote.textContent = `Road distance about ${Number(displayKm).toFixed(1)} km. Fee includes distance and selected speed.`;
      } else if (quote.server && quote.deliveryPricingSource === "vendor_base_fallback") {
        quoteNote.textContent = "This store has not set GPS pickup coordinates yet; its base delivery fee is being used.";
      } else if (qty > 0) {
        quoteNote.textContent = "Set your delivery location to see the distance-based delivery fee.";
      } else {
        quoteNote.textContent = "";
      }
    }

  document.getElementById("sheetItems").innerHTML = cart.map(i => `
    <div class="cart-item-row">
      <div style="flex:1; min-width:0;">
        <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(i.name)}</div>
        <div style="font-size:12px;color:var(--muted);">₦${Number(i.price * i.qty).toLocaleString()}${i.added_by ? ` · ${escapeHtml(i.added_by)}` : ""}</div>
        ${i.seller_note ? `<div style="font-size:11px;color:#92400E;margin-top:2px;">Note: ${escapeHtml(i.seller_note)}</div>` : ""}
      </div>
      <div class="qty-box">
        <button data-qty-id="${escapeHtml(i.group_item_id || i.id)}" data-delta="-1">−</button>
        <span>${escapeHtml(i.qty)}</span>
        <button data-qty-id="${escapeHtml(i.group_item_id || i.id)}" data-delta="1">+</button>
      </div>
      <button class="del-btn" data-qty-id="${escapeHtml(i.group_item_id || i.id)}" data-delta="${-Number(i.qty)}">✕</button>
    </div>
  `).join("");

    if (!options.skipServerQuote && qty > 0) scheduleServerQuote();
}

function openCheckout() {
  document.getElementById("custZone").value = document.getElementById("zoneText").textContent;
  document.getElementById("sheetBg").style.display = "flex";
  renderLoyaltyBox(lastLoyalty, lastPerks?.availableCreditNaira || 0, 0);
  if (document.getElementById("custEmail")?.value.trim()) refreshPerks();
  scheduleServerQuote(0);
}
function closeCheckout() { document.getElementById("sheetBg").style.display = "none"; }

async function triggerPaystack() {
  if (!db) {
    showToast("The app is not connected to its database. Please contact support.", "error");
    return;
  }
  if (cart.length === 0) {
    showToast("Your bag is empty.", "warning");
    return;
  }
  const liveVendor = vendors.find(v => String(v.id) === String(cart[0].vendor_id));
  if (!liveVendor) {
    showToast("This store is no longer available. Please clear your bag and choose another store.", "error");
    return;
  }
  if (!isVendorOpenNow(liveVendor)) {
    showToast(`${liveVendor.name} is closed right now. Please try again during their working hours.`, "warning");
    return;
  }

  const name = document.getElementById("custName").value.trim();
  const phone = document.getElementById("custPhone").value.trim();
  const email = document.getElementById("custEmail").value.trim();
  const zone = document.getElementById("custZone").value;
  const tier = document.getElementById("courierTier").value;
  const addr = document.getElementById("addrField").value.trim();
  const note = document.getElementById("noteField").value.trim();
  const sellerNote = document.getElementById("sellerNoteField").value.trim().slice(0, 200);
  const isGift = Boolean(document.getElementById("giftToggle")?.checked);
  const recipientName = document.getElementById("recipientName")?.value.trim() || "";
  const recipientPhone = document.getElementById("recipientPhone")?.value.trim() || "";
  const giftMessage = document.getElementById("giftMessage")?.value.trim().slice(0, 240) || "";
  const deliveryLocation = getDeliveryCoordinates();

  if (!name || !phone || !email || !addr) {
    showToast("Please enter your Name, Phone Number, Email, and Delivery Address.", "warning");
    return;
  }
  if (!deliveryLocation.ok) {
    showToast(deliveryLocation.error, "warning");
    return;
  }
  if (isGift && (!recipientName || !recipientPhone)) {
    showToast("Add the recipient's name and phone for a gift order.", "warning");
    return;
  }

  const vendorId = cart[0].vendor_id;
  const sub = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const quote = getCourierQuote();
  let onlinePayNaira = sub + quote.fee + PLATFORM_FEE_NAIRA;
  const orderItems = cart.map(i => ({ id: i.id, qty: i.qty }));
  const workerUrl = (cfg.WORKER_URL || "").replace(/\/+$/, "");
  const checkoutBody = {
    vendorId,
    customerName: name,
    customerPhone: phone,
    customerEmail: email,
    deliveryZone: zone,
    deliveryAddress: addr,
    deliveryLatitude: deliveryLocation.latitude,
    deliveryLongitude: deliveryLocation.longitude,
    riderNote: note,
    sellerNote,
    courierTier: tier,
    items: orderItems,
    groupCartToken: groupCartToken || "",
    referralCode: activeReferralCode || "",
    isGift,
    recipientName,
    recipientPhone,
    giftMessage
  };

  const completePendingOrder = async (reference) => {
    if (!workerUrl) throw new Error("Checkout service is not configured");
    const res = await fetch(`${workerUrl}/api/checkout/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      // Pending checkouts are not available yet (migration not applied or the
      // row expired). Fall back to the legacy post-payment checkout path.
      return submitLegacyOrder(reference);
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Checkout failed (${res.status})`);
    }
    return data;
  };

  const submitLegacyOrder = async (reference) => {
    if (!workerUrl) throw new Error("Checkout service is not configured");
    const res = await fetch(`${workerUrl}/api/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference, ...checkoutBody })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Checkout failed (${res.status})`);
    }
    return data;
  };

  const finalizeOrder = (order) => {
    const orderedItems = cart.map(i => ({
      id: i.id,
      name: i.name,
      price: Number(i.price),
      qty: Number(i.qty)
    }));
    const itemsSummary = cart.map(i => `${i.qty}× ${i.name}`).join(", ");
    saveOrderToHistory(order, {
      email,
      buyerName: name,
      buyerPhone: phone,
      vendorId,
      vendorName: order.vendorName,
      vendorSlug: liveVendor.slug,
      items: orderedItems,
      sellerNote,
      deliveryAddress: addr,
      deliveryZone: zone,
      courierTier: tier
    });
    cart = [];
    saveBag();
    syncCart();
    groupCartToken = null;
    groupCart = null;
    renderGroupBanner();
    window.history.replaceState({}, "", "/");
    document.getElementById("custName").value = "";
    document.getElementById("custPhone").value = "";
    document.getElementById("addrField").value = "";
    document.getElementById("noteField").value = "";
    document.getElementById("sellerNoteField").value = "";
    if (document.getElementById("deliveryLat")) document.getElementById("deliveryLat").value = "";
    if (document.getElementById("deliveryLng")) document.getElementById("deliveryLng").value = "";
    locationAccuracyMeters = null;
    latestServerQuote = null;
    latestQuoteError = null;
    updateLocationStatus("Set your location so Zelo can verify the delivery distance.");
    document.getElementById("giftToggle").checked = false;
    document.getElementById("giftFields").style.display = "none";
    document.getElementById("recipientName").value = "";
    document.getElementById("recipientPhone").value = "";
    document.getElementById("giftMessage").value = "";
    document.getElementById("giftMessageCount").textContent = "0/240";
    updateSellerNoteCounter();
    closeCheckout();
    const sheetEl = document.getElementById("sheetBg");
    if (sheetEl) sheetEl.style.display = "none";
    try {
      const savedCodes = JSON.parse(sessionStorage.getItem("zelo_delivery_codes") || "{}");
      if (order.orderCode && order.deliveryCode) {
        savedCodes[String(order.orderCode).toUpperCase()] = String(order.deliveryCode);
        sessionStorage.setItem("zelo_delivery_codes", JSON.stringify(savedCodes));
      }
    } catch (_) {}
    document.getElementById("trackCode").value = order.orderCode;
    document.getElementById("trackEmail").value = email;
    if (order.loyalty) {
      lastLoyalty = order.loyalty;
      renderLoyaltyBox(order.loyalty, 0, order.discountNaira || 0);
    }
    if (order.referralCode) ownReferralCode = order.referralCode;
    refreshPerks();
    switchView("trackView");
    const trackBox = document.getElementById("trackResult");
    if (trackBox) {
      const giftShare = order.isGift && order.giftToken
        ? `<div class="gift-share">
             <strong>🎁 Gift link ready</strong>
             <div style="margin-top:4px;">Send this private link to ${escapeHtml(order.recipientName || "the recipient")} so they can follow the meal drop.</div>
             <div class="order-actions">
               <button type="button" class="mini-btn emerald" data-copy-gift="${escapeHtml(giftLink(order.orderCode, order.giftToken))}">Copy gift link</button>
               <button type="button" class="mini-btn" data-whatsapp-gift="${escapeHtml(giftLink(order.orderCode, order.giftToken))}" data-gift-code="${escapeHtml(order.deliveryCode || "")}">Share on WhatsApp</button>
             </div>
             <div style="margin-top:6px;font-size:11px;">The WhatsApp share includes your delivery code. If you copy only the link, send the code separately so the recipient can give it to the rider.</div>
           </div>`
        : "";
      const referralShare = order.referralCode
        ? `<div class="gift-share" style="background:#F8FAFC;border-color:var(--border);color:var(--navy);">
             <strong>Refer a friend, earn ₦400</strong>
             <div style="margin-top:4px;">Share your code <strong>${escapeHtml(order.referralCode)}</strong>. You get ₦400 off delivery after their first delivered order.</div>
             <div class="order-actions">
               <button type="button" class="mini-btn" data-share-referral="${escapeHtml(order.referralCode)}">Share referral link</button>
               <button type="button" class="mini-btn" data-copy-referral="${escapeHtml(order.referralCode)}">Copy code</button>
             </div>
           </div>`
        : "";
      trackBox.innerHTML = `
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>${escapeHtml(order.orderCode)} • ${escapeHtml(order.vendorName)}</strong>
            <span class="status-badge">Confirmed</span>
          </div>
          <div style="font-size:13px;margin-bottom:8px;">${escapeHtml(itemsSummary)}</div>
          <div style="font-size:12px;background:var(--bg);padding:10px;border-radius:12px;">
            <div>📍 Zone: <strong>${escapeHtml(zone)}</strong>${order.deliveryDistanceKm != null ? ` · 📏 Road distance: <strong>${Number(order.deliveryRoadDistanceKm ?? order.deliveryDistanceKm).toFixed(1)} km</strong>` : ""} · 🛵 Courier: <strong>${escapeHtml(order.courierName)}</strong></div>
            <div style="margin-top:6px;padding:8px;border:1px dashed var(--accent);border-radius:8px;">🔑 <strong>Save your 6-digit delivery code:</strong> <span style="font-size:15px;letter-spacing:2px;">${escapeHtml(order.deliveryCode)}</span> (Give it to the rider only when your order arrives)</div>
            <div style="margin-top:6px;">Items: <strong>₦${Number(order.subtotal).toLocaleString()}</strong> · Delivery: <strong>₦${Number(order.deliveryFee).toLocaleString()}</strong>${order.discountNaira ? ` · Rewards: <strong style="color:var(--emerald);">-₦${Number(order.discountNaira).toLocaleString()}</strong>` : ""} · Platform Fee: <strong>₦${Number(order.platformFee).toLocaleString()}</strong></div>
            <div style="margin-top:4px;font-weight:800;">Total: ₦${Number(order.totalAmount).toLocaleString()}</div>
          </div>
          ${giftShare}
          ${referralShare}
          <div class="order-actions">
            <button type="button" class="mini-btn" data-view="ordersView">View My Orders</button>
          </div>
        </div>
      `;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    };

  let serverQuote;
  try {
    const workerUrl = (cfg.WORKER_URL || "").replace(/\/+$/, "");
    if (!workerUrl) throw new Error("Checkout service is not configured");
    const quoteRes = await fetch(`${workerUrl}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vendorId,
        deliveryZone: zone,
        deliveryLatitude: deliveryLocation.latitude,
        deliveryLongitude: deliveryLocation.longitude,
        courierTier: tier,
        items: orderItems,
        groupCartToken: groupCartToken || "",
        customerEmail: email,
        customerPhone: phone,
        referralCode: activeReferralCode || ""
      })
    });
    const quoteData = await quoteRes.json().catch(() => ({}));
    if (!quoteRes.ok || !quoteData.ok) {
      throw new Error(quoteData.error || `Could not validate your cart (${quoteRes.status})`);
    }
    serverQuote = quoteData;
    latestServerQuote = { key: currentQuoteKey(), data: quoteData };
    syncCart({ skipServerQuote: true });
  } catch (err) {
    console.error("Checkout preflight failed:", err);
    showToast(friendlyError(err, "Checkout could not start. You have not been charged."), "error");
    return;
  }

  if (String(serverQuote.vendorId) !== String(vendorId)) {
    showToast("Your bag no longer matches this store. Please refresh the store and try again. You have not been charged.", "error");
    return;
  }

  const quotedTotal = Number(serverQuote.totalAmount);
  if (!Number.isFinite(quotedTotal) || quotedTotal <= 0) {
    showToast("Checkout could not start because the total was invalid. You have not been charged.", "error");
    return;
  }

  onlinePayNaira = quotedTotal;
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  setText("subTotal", Number(serverQuote.subtotal).toLocaleString());
  setText("delFeeText", `₦${Number(serverQuote.deliveryFee).toLocaleString()}`);
  setText("platFeeText", `₦${Number(serverQuote.platformFee).toLocaleString()}`);
  setText("payTotal", quotedTotal.toLocaleString());
  setText("btnPayTotal", quotedTotal.toLocaleString());
  if (serverQuote.loyalty) lastLoyalty = serverQuote.loyalty;
  renderLoyaltyBox(serverQuote.loyalty, serverQuote.availableCreditNaira || serverQuote.discountNaira || 0, serverQuote.discountNaira || 0);

  const pk = cfg.PAYSTACK_PUBLIC_KEY || "";
  if (window.PaystackPop && pk.startsWith("pk_") && !pk.includes("YOUR_PAYSTACK")) {
    let pendingCheckout;
    try {
      if (!workerUrl) throw new Error("Checkout service is not configured");
      const initRes = await fetch(`${workerUrl}/api/checkout/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(checkoutBody)
      });
      const initData = await initRes.json().catch(() => ({}));
      if (!initRes.ok || !initData.ok || !initData.reference) {
        throw new Error(initData.error || `Checkout could not start (${initRes.status})`);
      }
      pendingCheckout = initData;
    } catch (err) {
      console.error("Checkout init failed:", err);
      showToast(friendlyError(err, "Checkout could not start. You have not been charged."), "error", 8000);
      return;
    }

    const payAmount = Math.max(100, Number(pendingCheckout.amountNaira) * 100);
    setText("payTotal", Number(pendingCheckout.amountNaira).toLocaleString());
    setText("btnPayTotal", Number(pendingCheckout.amountNaira).toLocaleString());

    const handler = PaystackPop.setup({
      key: pk,
      email: email,
      amount: payAmount,
      currency: "NGN",
      ref: pendingCheckout.reference,
      callback: (res) => {
        (async () => {
          try {
            const order = await completePendingOrder(res.reference || pendingCheckout.reference);
            finalizeOrder(order);
          } catch (err) {
            console.error("Checkout error:", err);
            const reason = friendlyError(err, "Payment received, but the order could not be created.");
            showToast(`${reason}\n\nReference: ${res.reference || pendingCheckout.reference}\nPlease contact support with this reference.`, "error", 8000);
          }
        })();
      },
      onClose: () => {}
    });
    handler.openIframe();
  } else {
    const proceed = await showConfirm({
      title: "Test checkout",
      message: `Pay ₦${onlinePayNaira.toLocaleString()} for items from ${cart[0].vendor_name}?\n\nThis only succeeds on a staging Worker with a Paystack test key.`,
      confirmText: "Pay test amount"
    });
    if (proceed) {
      try {
        const order = await submitLegacyOrder("PSK_TEST_" + Date.now());
        finalizeOrder(order);
      } catch (err) {
        showToast(friendlyError(err, "Test checkout failed. Please try again."), "error");
      }
    }
  }
}

async function lookupOrder(preserveExisting = false) {
  if (!db) return;
  const code = document.getElementById("trackCode").value.trim();
  const email = document.getElementById("trackEmail").value.trim();
  const box = document.getElementById("trackResult");

  if (!code || !email) {
    showToast("Enter both your Order Code and checkout Email.", "warning");
    return;
  }

  if (!preserveExisting) {
    box.innerHTML = `<div class="empty-state">Checking order status...</div>`;
  }
  const workerUrl = String(cfg.WORKER_URL || "").replace(/\/$/, "");
  if (!workerUrl) {
    box.innerHTML = `<div class="card-box" style="text-align:center;color:var(--red);font-size:13px;">Tracking is unavailable right now.</div>`;
    return;
  }

  let data = [];
  try {
    const res = await fetch(`${workerUrl}/api/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderCode: code, email })
    });
    data = await res.json().catch(() => []);
    if (!res.ok || !Array.isArray(data)) data = [];
  } catch {
    data = [];
  }

  if (data.length === 0) {
    box.innerHTML = `<div class="card-box" style="text-align:center;color:var(--red);font-size:13px;">No matching order found. Check your Order Code and Email.</div>`;
    return;
  }

  const o = data[0];
  const labels = {
    paid: "Paid • Awaiting Vendor",
    preparing: "Vendor Preparing Order",
    ready_for_rider: "Ready for 3rd-Party Rider",
    in_transit: "3rd-Party Rider In Transit",
    delivered: "Delivered"
  };
  const subtotal = Number(o.subtotal ?? o.total_amount ?? 0);
  const deliveryFee = Number(o.delivery_fee ?? 0);
  const totalAmount = Number(o.total_amount ?? 0);
  const platformFee =
    o.platform_fee !== null &&
    o.platform_fee !== undefined &&
    Number.isFinite(Number(o.platform_fee))
      ? Number(o.platform_fee)
      : Math.max(0, totalAmount - subtotal - deliveryFee);

  box.innerHTML = `
    <div class="card-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong>${escapeHtml(o.order_code)} • ${escapeHtml(o.vendor_name)}</strong>
        <span class="status-badge">${escapeHtml(labels[o.dispatch_status] || o.dispatch_status)}</span>
      </div>
      <div style="font-size:13px;margin-bottom:8px;">
        ${(o.items || []).map(i => `${escapeHtml(i.qty)}× ${escapeHtml(i.name)}`).join(", ")}
      </div>
      <div style="font-size:12px;background:var(--bg);padding:10px;border-radius:12px;">
        <div>📍 Zone: <strong>${escapeHtml(o.delivery_zone)}</strong>${o.courier_name ? ` · 🛵 Courier: <strong>${escapeHtml(o.courier_name)}</strong>` : ""}</div>
        ${o.rider_info ? `<div style="margin-top:4px;color:var(--emerald);">🛵 <strong>3rd-Party Dispatch:</strong> ${escapeHtml(o.rider_info)}</div>` : ""}
        ${(() => {
          let cachedCode = "";
          try {
            const savedCodes = JSON.parse(sessionStorage.getItem("zelo_delivery_codes") || "{}");
            cachedCode = savedCodes[String(o.order_code || "").toUpperCase()] || "";
          } catch (_) {}
          const codeToShow = o.delivery_code || cachedCode;
          if (o.delivery_code_verified) {
            return `<div style="margin-top:6px;color:var(--emerald);">🔑 Delivery code verified.</div>`;
          }
          if (codeToShow) {
            return `<div style="margin-top:6px;padding:8px;border:1px dashed var(--accent);border-radius:8px;">🔑 <strong>6-Digit Delivery Code:</strong> <span style="font-size:15px;letter-spacing:2px;">${escapeHtml(codeToShow)}</span> (Share with rider upon arrival)</div>`;
          }
          return `<div style="margin-top:6px;color:var(--muted);">🔑 Your 6-digit delivery code was shown at checkout. Share it with the rider on arrival. If you lost it, contact Zelo support.</div>`;
        })()}
        <div style="margin-top:6px;">Items: <strong>₦${subtotal.toLocaleString()}</strong> · Delivery: <strong>${deliveryFee === 0 ? "Free" : "₦" + deliveryFee.toLocaleString()}</strong> · Platform Fee: <strong>₦${platformFee.toLocaleString()}</strong></div>
        <div style="margin-top:4px;font-weight:800;">Total: ₦${totalAmount.toLocaleString()}</div>
        ${o.pii_redacted ? `<div style="margin-top:6px;color:var(--muted);">🔒 Personal delivery address/phone redacted per 24h privacy policy.</div>` : ""}
      </div>
    </div>
  `;
}

document.addEventListener("click", (event) => {
  const viewBtn = event.target.closest("[data-view]");
  if (viewBtn) {
    switchView(viewBtn.getAttribute("data-view"));
    return;
  }
  const openBtn = event.target.closest("[data-open-slug]");
  if (openBtn) {
    openStore(openBtn.getAttribute("data-open-slug"));
    return;
  }
  const addBtn = event.target.closest("[data-add-id]");
  if (addBtn) {
    addItem(addBtn.getAttribute("data-add-id"), addBtn.getAttribute("data-instant") === "true");
    return;
  }
  const catBtn = event.target.closest("[data-cat]");
  if (catBtn) {
    setCat(catBtn.getAttribute("data-cat"));
    return;
  }
  const qtyBtn = event.target.closest("[data-qty-id]");
  if (qtyBtn) {
    updateQty(qtyBtn.getAttribute("data-qty-id"), Number(qtyBtn.getAttribute("data-delta")));
    return;
  }
  const trackBtn = event.target.closest("[data-track-code]");
  if (trackBtn) {
    document.getElementById("trackCode").value = trackBtn.getAttribute("data-track-code") || "";
    document.getElementById("trackEmail").value = trackBtn.getAttribute("data-track-email") || "";
    switchView("trackView");
    lookupOrder();
    return;
  }
  const reorderBtn = event.target.closest("[data-reorder-code]");
  if (reorderBtn) {
    reorderOrder(reorderBtn.getAttribute("data-reorder-code"));
    return;
  }
  const copyGiftBtn = event.target.closest("[data-copy-gift]");
  if (copyGiftBtn) {
    copyText(copyGiftBtn.getAttribute("data-copy-gift"), "Gift link copied.");
    return;
  }
  const shareGiftBtn = event.target.closest("[data-share-gift]");
  if (shareGiftBtn) {
    const code = shareGiftBtn.getAttribute("data-share-gift");
    const token = shareGiftBtn.getAttribute("data-gift-token");
    copyText(giftLink(code, token), "Gift link copied.");
    return;
  }
  const whatsappGiftBtn = event.target.closest("[data-whatsapp-gift]");
  if (whatsappGiftBtn) {
    const link = whatsappGiftBtn.getAttribute("data-whatsapp-gift");
    const deliveryCode = whatsappGiftBtn.getAttribute("data-gift-code") || "";
    const text = `Track your Zelo gift drop: ${link}${deliveryCode ? `\nDelivery code: ${deliveryCode}` : ""}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    return;
  }
  const shareReferralBtn = event.target.closest("[data-share-referral]");
  if (shareReferralBtn) {
    const code = shareReferralBtn.getAttribute("data-share-referral");
    const link = referralLink(code);
    copyText(link, "Referral link copied.");
    window.open(`https://wa.me/?text=${encodeURIComponent(`Order on Zelo with my link: ${link}`)}`, "_blank", "noopener");
    return;
  }
  const copyReferralBtn = event.target.closest("[data-copy-referral]");
  if (copyReferralBtn) {
    copyText(copyReferralBtn.getAttribute("data-copy-referral"), "Referral code copied.");
  }
});

bindControls();
renderPills();
syncCart();
loadLandmarks();
renderOrderHistory();
renderPerksCard();
loadMarketplace();
