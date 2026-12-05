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

const FALLBACK_BANNER = "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80";
const FALLBACK_FOOD = "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=500&q=80";

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str.trim().toLowerCase()));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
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
  byId("lookupOrderBtn")?.addEventListener("click", () => lookupOrder());
  byId("openCheckoutBtn")?.addEventListener("click", openCheckout);
  byId("sheetBg")?.addEventListener("click", (e) => { if (e.target === e.currentTarget) closeCheckout(); });
  byId("closeCheckoutBtn")?.addEventListener("click", closeCheckout);
  byId("clearCartBtn")?.addEventListener("click", clearCart);
  byId("custZone")?.addEventListener("change", syncZoneFromCheckout);
  byId("courierTier")?.addEventListener("change", syncCart);
  byId("sellerNoteField")?.addEventListener("input", updateSellerNoteCounter);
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

  const params = new URLSearchParams(window.location.search);
  if (params.get("vendor")) openStore(params.get("vendor"));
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
  const url = `${window.location.origin}${window.location.pathname}?vendor=${currentStoreSlug}`;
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
    const idx = cart.findIndex(c => String(c.id) === String(id));
    if (idx === -1) return;
    cart[idx].qty += Number(delta);
    if (cart[idx].qty <= 0) cart.splice(idx, 1);
    saveBag();
    syncCart();
    if (cart.length === 0) closeCheckout();
  }
  function clearCart() {
    if (cart.length === 0) return;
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
  return { fee: baseFee + tInfo.add, courierName: `${tInfo.name} (${zone})` };
}

  function syncCart() {
    const qty = cart.reduce((s, i) => s + i.qty, 0);
    const sub = cart.reduce((s, i) => s + i.price * i.qty, 0);
    const quote = getCourierQuote();
    const fee = qty > 0 ? quote.fee : 0;
    const platFee = qty > 0 ? PLATFORM_FEE_NAIRA : 0;
    const grandTotal = sub + fee + platFee;
    const liveVendor = cart.length > 0
      ? vendors.find(v => String(v.id) === String(cart[0].vendor_id))
      : null;
    const vendorOpen = Boolean(liveVendor) && isVendorOpenNow(liveVendor);
    const vendorState = !liveVendor ? " · Unavailable" : (vendorOpen ? "" : " · Closed now");

    document.getElementById("cartFloat").style.display = qty > 0 ? "block" : "none";
    document.getElementById("cCount").textContent = qty;
    document.getElementById("cTotal").textContent = grandTotal.toLocaleString();
    document.getElementById("checkoutVendorLabel").textContent = cart.length > 0
      ? `Store: ${cart[0].vendor_name}${vendorState}`
      : "";
    const payBtn = document.getElementById("paystackBtn");
    if (payBtn) payBtn.disabled = cart.length > 0 && !vendorOpen;

    document.getElementById("subTotal").textContent = sub.toLocaleString();
    document.getElementById("delFeeText").textContent = `₦${fee.toLocaleString()}`;
    document.getElementById("platFeeText").textContent = `₦${platFee.toLocaleString()}`;
    document.getElementById("payTotal").textContent = grandTotal.toLocaleString();
    document.getElementById("btnPayTotal").textContent = grandTotal.toLocaleString();
  document.getElementById("sheetItems").innerHTML = cart.map(i => `
    <div class="cart-item-row">
      <div style="flex:1; min-width:0;">
        <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(i.name)}</div>
        <div style="font-size:12px;color:var(--muted);">₦${Number(i.price * i.qty).toLocaleString()}</div>
      </div>
      <div class="qty-box">
        <button data-qty-id="${escapeHtml(i.id)}" data-delta="-1">−</button>
        <span>${escapeHtml(i.qty)}</span>
        <button data-qty-id="${escapeHtml(i.id)}" data-delta="1">+</button>
      </div>
      <button class="del-btn" data-qty-id="${escapeHtml(i.id)}" data-delta="${-Number(i.qty)}">✕</button>
    </div>
  `).join("");
}

function openCheckout() {
  document.getElementById("custZone").value = document.getElementById("zoneText").textContent;
  document.getElementById("sheetBg").style.display = "flex";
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

  if (!name || !phone || !email || !addr) {
    showToast("Please enter your Name, Phone Number, Email, and Delivery Address.", "warning");
    return;
  }

  const vendorId = cart[0].vendor_id;
  const sub = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const quote = getCourierQuote();
  let onlinePayNaira = sub + quote.fee + PLATFORM_FEE_NAIRA;
  const orderItems = cart.map(i => ({ id: i.id, qty: i.qty }));

  const submitVerifiedOrder = async (reference) => {
    const workerUrl = (cfg.WORKER_URL || "").replace(/\/+$/, "");
    if (!workerUrl) throw new Error("Checkout service is not configured");
    const res = await fetch(`${workerUrl}/api/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference,
        vendorId,
        customerName: name,
        customerPhone: phone,
        customerEmail: email,
        deliveryZone: zone,
        deliveryAddress: addr,
        riderNote: note,
        sellerNote,
        courierTier: tier,
        items: orderItems
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Checkout failed (${res.status})`);
    }
    return data;
  };

  const finalizeOrder = (order) => {
    const itemsSummary = cart.map(i => `${i.qty}× ${i.name}`).join(", ");
    cart = [];
    saveBag();
    syncCart();
    document.getElementById("custName").value = "";
    document.getElementById("custPhone").value = "";
    document.getElementById("addrField").value = "";
    document.getElementById("noteField").value = "";
    document.getElementById("sellerNoteField").value = "";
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
    switchView("trackView");
    const trackBox = document.getElementById("trackResult");
    if (trackBox) {
      trackBox.innerHTML = `
        <div class="card-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>${escapeHtml(order.orderCode)} • ${escapeHtml(order.vendorName)}</strong>
            <span class="status-badge">Confirmed</span>
          </div>
          <div style="font-size:13px;margin-bottom:8px;">${escapeHtml(itemsSummary)}</div>
          <div style="font-size:12px;background:var(--bg);padding:10px;border-radius:12px;">
            <div>📍 Zone: <strong>${escapeHtml(zone)}</strong> · 🛵 Courier: <strong>${escapeHtml(order.courierName)}</strong></div>
            <div style="margin-top:6px;padding:8px;border:1px dashed var(--accent);border-radius:8px;">🔑 <strong>Save your 6-digit delivery code:</strong> <span style="font-size:15px;letter-spacing:2px;">${escapeHtml(order.deliveryCode)}</span> (Give it to the rider only when your order arrives)</div>
            <div style="margin-top:6px;">Items: <strong>₦${Number(order.subtotal).toLocaleString()}</strong> · Delivery: <strong>₦${Number(order.deliveryFee).toLocaleString()}</strong> · Platform Fee: <strong>₦${Number(order.platformFee).toLocaleString()}</strong></div>
            <div style="margin-top:4px;font-weight:800;">Total: ₦${Number(order.totalAmount).toLocaleString()}</div>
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
        courierTier: tier,
        items: orderItems
      })
    });
    const quoteData = await quoteRes.json().catch(() => ({}));
    if (!quoteRes.ok || !quoteData.ok) {
      throw new Error(quoteData.error || `Could not validate your cart (${quoteRes.status})`);
    }
    serverQuote = quoteData;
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

  const pk = cfg.PAYSTACK_PUBLIC_KEY || "";
  if (window.PaystackPop && pk.startsWith("pk_") && !pk.includes("YOUR_PAYSTACK")) {
    const handler = PaystackPop.setup({
      key: pk,
      email: email,
      amount: Math.max(100, onlinePayNaira * 100),
      currency: "NGN",
      ref: `ZLO-${Date.now()}`,
      callback: (res) => {
        (async () => {
          try {
            const order = await submitVerifiedOrder(res.reference);
            finalizeOrder(order);
          } catch (err) {
            console.error("Checkout error:", err);
            const reason = friendlyError(err, "Payment received, but the order could not be created.");
            showToast(`${reason}\n\nReference: ${res.reference}\nPlease contact support with this reference.`, "error", 8000);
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
        const order = await submitVerifiedOrder("PSK_TEST_" + Date.now());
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
  }
});

bindControls();
renderPills();
syncCart();
loadMarketplace();
