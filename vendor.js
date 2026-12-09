function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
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
  if (opening === null || closing === null) {
    return workingDays.includes(lagosClock(date).day);
  }

  const { day, minutes } = lagosClock(date);
  if (opening === closing) return workingDays.includes(day);
  if (opening < closing) {
    return workingDays.includes(day) && minutes >= opening && minutes < closing;
  }
  if (minutes >= opening) return workingDays.includes(day);
  if (minutes < closing) return workingDays.includes((day + 6) % 7);
  return false;
}

function orderVendorPayable(order) {
  const stored = Number(order?.vendor_payable);
  if (order?.vendor_payable !== null && order?.vendor_payable !== undefined && stored > 0) {
    return stored;
  }
  const items = Array.isArray(order?.items) ? order.items : [];
  const commission = items.reduce((sum, item) => {
    if (item?.vendorCommissionNaira !== null && item?.vendorCommissionNaira !== undefined) {
      return sum + Number(item.vendorCommissionNaira || 0);
    }
    const lineTotal = Number(item?.price || 0) * (Number(item?.qty) || 1);
    const rate = /food|meal|restaurant|kitchen|shawarma|snack|bakery/i.test(String(item?.category || ""))
      ? 0.15
      : 0.10;
    return sum + Math.round(lineTotal * rate);
  }, 0);
  return Math.max(0, Number(order?.subtotal || 0) - commission);
}

const DISPATCH_STATUS_FLOW = ["paid", "preparing", "ready_for_rider", "in_transit", "delivered"];
const DISPATCH_STATUS_LABELS = {
  paid: "Paid (New Order)",
  preparing: "Preparing in Kitchen / Store",
  ready_for_rider: "Ready for 3rd-Party Rider Pickup",
  in_transit: "Handed to 3rd-Party Rider (In Transit)",
  delivered: "Delivered (Starts 24h PII Redaction)"
};

function dispatchStatusOptions(currentStatus) {
  const currentIndex = DISPATCH_STATUS_FLOW.indexOf(currentStatus);
  return DISPATCH_STATUS_FLOW.map((status, index) => {
    const disabled = currentIndex >= 0 && index < currentIndex;
    return `<option value="${status}"${status === currentStatus ? " selected" : ""}${disabled ? " disabled" : ""}>${DISPATCH_STATUS_LABELS[status]}</option>`;
  }).join("");
}

const cfg = window.ZELO_CONFIG || {};
const db = (cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("YOUR_PROJECT_ID"))
  ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

let authMode = "signup";
let currentUser = null;
let myVendor = null;
let myProducts = [];
let myOrders = [];
let pendingDelivery = null;
let vendorSettlementReady = true;

async function getFreshAccessToken(forceRefresh = false) {
  try {
    const { data: { session } } = await db.auth.getSession();
    if (!session?.access_token) return "";

    const expiresSoon =
      session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000;

    if (!forceRefresh && !expiresSoon) return session.access_token;

    const { data, error } = await db.auth.refreshSession();
    if (!error && data?.session?.access_token) return data.session.access_token;

    if (error) console.warn("Could not refresh vendor session:", error.message || error);
    return session.access_token;
  } catch (err) {
    console.warn("Could not refresh vendor session:", err);
    return "";
  }
}

async function fetchVendorSnapshot() {
  const workerUrl = String(cfg.WORKER_URL || "").replace(/\/$/, "");
  if (!workerUrl) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getFreshAccessToken(attempt > 0);
    if (!token) return null;
    try {
      const res = await fetch(`${workerUrl}/api/vendor/data`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
      });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) {
        console.warn("Vendor snapshot unavailable:", res.status);
        return null;
      }
      return await res.json();
    } catch (err) {
      console.warn("Vendor snapshot request failed:", err);
      return null;
    }
  }

  return null;
}

function showAuthScreen() {
  document.getElementById("sessionBoot").style.display = "none";
  document.getElementById("authSection").style.display = "block";
  document.getElementById("studioSection").style.display = "none";
  document.getElementById("logoutBtn").style.display = "none";
}

function showStudioScreen() {
  document.getElementById("sessionBoot").style.display = "none";
  document.getElementById("authSection").style.display = "none";
  document.getElementById("studioSection").style.display = "block";
  document.getElementById("logoutBtn").style.display = "inline-block";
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

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById("authTabSignup").classList.toggle("active", mode === "signup");
  document.getElementById("authTabLogin").classList.toggle("active", mode === "login");
  document.getElementById("authSubmitBtn").textContent = mode === "signup" ? "Create Vendor Account" : "Sign In to Vendor Studio";
}

async function handleAuth() {
  if (!db) {
    showToast("The app is not connected to its database. Please contact support.", "error");
    return;
  }
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPass").value;
  if (!email || password.length < 6) {
    showToast("Enter a valid email and 6+ character password.", "warning");
    return;
  }

  const btn = document.getElementById("authSubmitBtn");
  btn.disabled = true;
  btn.textContent = authMode === "signup" ? "Creating account..." : "Signing in...";
  try {
    const res = authMode === "signup"
      ? await db.auth.signUp({ email, password })
      : await db.auth.signInWithPassword({ email, password });

    if (res.error) {
      const fallback = authMode === "signup"
        ? "Could not create your account. Please try again."
        : "Could not sign in. Check your details and try again.";
      showToast(friendlyError(res.error, fallback), "error");
      return;
    }
    await checkSession();
  } catch (err) {
    showToast(friendlyError(err, "Could not sign you in. Please try again."), "error");
  } finally {
    btn.disabled = false;
    setAuthMode(authMode);
  }
}

async function signOut() {
  await db.auth.signOut();
  currentUser = null;
  myVendor = null;
  myProducts = [];
  myOrders = [];
  showAuthScreen();
}

async function checkSession() {
  if (!db) {
    showAuthScreen();
    return;
  }

  const { data: { session } } = await db.auth.getSession();
  if (!session?.user) {
    showAuthScreen();
    return;
  }

  const token = await getFreshAccessToken();
  if (!token) {
    console.warn("Vendor session exists but the access token could not be refreshed yet");
  }

  currentUser = session.user;
  showStudioScreen();

  const snapshot = await fetchVendorSnapshot();
  let vData = null;
  let vError = null;

  if (snapshot) {
    myVendor = snapshot.vendor || null;
    myProducts = Array.isArray(snapshot.products) ? snapshot.products : [];
    myOrders = Array.isArray(snapshot.orders) ? snapshot.orders : [];
    vendorSettlementReady = snapshot.settlementReady !== false;
  } else {
    ({ data: vData, error: vError } = await db.rpc("zelo_get_my_vendor"));
    if (vError && /function|schema cache|does not exist|could not find/i.test(vError.message || "")) {
      ({ data: vData, error: vError } = await db.from("vendors").select("*").eq("owner_id", currentUser.id).maybeSingle());
    }
    if (vError) {
      console.error("Could not load vendor profile:", vError);
      showToast(friendlyError(vError, "Could not load your storefront. Please refresh and try again."), "error");
    }
    myVendor = Array.isArray(vData) ? vData[0] : vData;
  }

  if (!myVendor) {
    showTab("store");
    return;
  }

  const subInfo = myVendor.paystack_subaccount_code ? ` • ${myVendor.paystack_subaccount_code}` : "";
  const openNow = isVendorOpenNow(myVendor);
  const statusLabel = myVendor.is_active === false
    ? " — Pending Zelo review"
    : (openNow ? " — Open now" : " — Closed now");
  document.getElementById("studioStoreTitle").textContent = `${myVendor.name}${statusLabel}`;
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
  document.getElementById("sLat").value = myVendor.latitude ?? "";
  document.getElementById("sLng").value = myVendor.longitude ?? "";
  document.getElementById("sRadius").value = myVendor.max_delivery_radius_km ?? 15;
  updateVendorGpsStatus();
  document.getElementById("sAcctNum").value = myVendor.payout_acct_number || "";
  document.getElementById("sAcctName").value = myVendor.payout_acct_name || "";
  document.getElementById("sAccepting").value = myVendor.is_accepting_orders === false ? "false" : "true";
  document.getElementById("sOpenTime").value = String(myVendor.opening_time || "08:00").slice(0, 5);
  document.getElementById("sCloseTime").value = String(myVendor.closing_time || "22:00").slice(0, 5);
  const workingDays = Array.isArray(myVendor.working_days)
    ? myVendor.working_days.map(Number)
    : [0, 1, 2, 3, 4, 5, 6];
  document.querySelectorAll("#sWorkingDays input[data-day]").forEach(input => {
    input.checked = workingDays.includes(Number(input.getAttribute("data-day")));
  });

  if (snapshot) {
    document.getElementById("vOrderCount").textContent = myOrders.length;
    renderMyProducts();
    renderVendorEarnings();
    renderMyOrders();
  } else {
    await Promise.all([loadMyProducts(), loadMyOrders()]);
  }

  // If the vendor had to sign back in after a 401, retry the code they
  // already entered instead of asking them to type it again.
  if (pendingDelivery) {
    const pending = pendingDelivery;
    pendingDelivery = null;
    const result = await postDeliveryVerification(pending.orderId, pending.code);
    if (result.status >= 200 && result.status < 300) {
      showToast("Signed in and delivery confirmed.", "success");
      await loadMyOrders();
    } else if (result.status === 401) {
      pendingDelivery = pending;
      showToast("Your session is still expired. Please sign in again.", "warning");
    } else {
      showToast(friendlyError(result.data?.error, "Could not verify the saved delivery code."), "error");
      await loadMyOrders();
    }
  }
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
    showToast(friendlyError(error, "Image upload failed. Please try a smaller image."), "error");
    return "";
  }
  const { data } = db.storage.from("zelo-images").getPublicUrl(path);
  return data.publicUrl;
}

function readVendorCoordinates() {
  const radiusRaw = document.getElementById("sRadius").value.trim();
  const radius = radiusRaw === "" ? 15 : Number(radiusRaw);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100) {
    return { ok: false, error: "Delivery radius must be between 1 and 100 km." };
  }
  const latRaw = document.getElementById("sLat").value.trim();
  const lngRaw = document.getElementById("sLng").value.trim();
  if (!latRaw && !lngRaw) return { ok: true, latitude: null, longitude: null, radius };
  if (!latRaw || !lngRaw) {
    return { ok: false, error: "Enter both pickup latitude and longitude." };
  }
  const latitude = Number(latRaw);
  const longitude = Number(lngRaw);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, error: "Latitude must be between -90 and 90." };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, error: "Longitude must be between -180 and 180." };
  }
  return { ok: true, latitude, longitude, radius };
}

function updateVendorGpsStatus() {
  const status = document.getElementById("sGpsStatus");
  if (!status) return;
  const coords = readVendorCoordinates();
  if (!coords.ok) {
    status.textContent = coords.error;
  } else if (coords.latitude === null) {
    status.textContent = "Coordinates not set · base fee fallback";
  } else {
    status.textContent = `GPS pricing active · ${coords.radius} km radius`;
  }
}

function useVendorCurrentLocation() {
  if (!navigator.geolocation) {
    showToast("Location is not available in this browser. Enter coordinates manually.", "warning");
    return;
  }
  const btn = document.getElementById("sUseLocationBtn");
  const resetButton = () => {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Use my current location";
    }
  };
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Locating...";
  }
  navigator.geolocation.getCurrentPosition(
    (position) => {
      document.getElementById("sLat").value = Number(position.coords.latitude).toFixed(6);
      document.getElementById("sLng").value = Number(position.coords.longitude).toFixed(6);
      updateVendorGpsStatus();
      showToast("Pickup location captured.", "success");
      resetButton();
    },
    () => {
      showToast("Could not read your location. Enter coordinates manually.", "warning");
      resetButton();
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
  );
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
  const acctNumRaw = document.getElementById("sAcctNum").value.trim();
  const acctNum = acctNumRaw.replace(/\D/g, "");
  const existingAcctNum = String(myVendor?.payout_acct_number || "").replace(/\D/g, "");
  const effectiveAcctNum = acctNum || existingAcctNum;
  const acctName = document.getElementById("sAcctName").value.trim();
  const acceptingOrders = document.getElementById("sAccepting").value === "true";
  const openingTime = document.getElementById("sOpenTime").value || "08:00";
  const closingTime = document.getElementById("sCloseTime").value || "22:00";
  const workingDays = Array.from(document.querySelectorAll("#sWorkingDays input[data-day]:checked"))
    .map(input => Number(input.getAttribute("data-day")));
  const bannerFile = document.getElementById("sBannerFile").files[0];
  const vendorCoords = readVendorCoordinates();

  if (!name || !handle) {
    showToast("Store Name and @Handle are required.", "warning");
    return;
  }
  if (!vendorCoords.ok) {
    showToast(vendorCoords.error, "warning");
    return;
  }
  if (!myVendor && (acctNum.length !== 10 || !acctName)) {
    showToast("Enter a valid 10-digit bank account number and account name for payouts.", "warning");
    return;
  }
  if (myVendor && acctNum && acctNum.length !== 10) {
    showToast("Enter a valid 10-digit bank account number for payouts.", "warning");
    return;
  }
  if (workingDays.length === 0) {
    showToast("Select at least one working day. Use the availability switch to close the store temporarily.", "warning");
    return;
  }
  if (!handle.startsWith("@")) handle = "@" + handle;
  const slug = handle.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase();

  const btn = document.getElementById("saveStoreBtn");
  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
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
        const accessToken = await getFreshAccessToken();
        if (!accessToken) throw new Error("Your session expired. Please sign in again.");
        const subRes = await fetch(`${workerUrl}/api/create-subaccount`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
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
        showToast(friendlyError(subData.error, "Store saved, but the Paystack payout setup could not be completed. Please contact support."), "warning", 7000);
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
    latitude: vendorCoords.latitude,
    longitude: vendorCoords.longitude,
    max_delivery_radius_km: vendorCoords.radius ?? 15,
    banner_url: bannerUrl,
    payout_bank: bankLabel,
    payout_acct_number: effectiveAcctNum,
    payout_acct_last4: effectiveAcctNum ? effectiveAcctNum.slice(-4) : (myVendor?.payout_acct_last4 || ""),
    payout_acct_name: acctName || (myVendor?.payout_acct_name || ""),
    paystack_subaccount_code: subaccountCode,
    is_accepting_orders: acceptingOrders,
    opening_time: openingTime,
    closing_time: closingTime,
    working_days: workingDays
  };

  const saveStoreRow = (row) => myVendor
    ? db.from("vendors").update(row).eq("id", myVendor.id)
    : db.from("vendors").insert({ ...row, is_active: false });

  let { error } = await saveStoreRow(payload);
  let availabilitySkipped = false;
  let payoutNumberSkipped = false;
  let gpsSkipped = false;
  let saveRow = { ...payload };

  while (error) {
    const message = error.message || "";
    const retry = { ...saveRow };
    let changed = false;

    if (/payout_acct_number/i.test(message) && "payout_acct_number" in retry) {
      delete retry.payout_acct_number;
      payoutNumberSkipped = true;
      changed = true;
    }
    if (/is_accepting_orders|opening_time|closing_time|working_days/i.test(message)) {
      delete retry.is_accepting_orders;
      delete retry.opening_time;
      delete retry.closing_time;
      delete retry.working_days;
      availabilitySkipped = true;
      changed = true;
    }
    if (/latitude|longitude|max_delivery_radius_km/i.test(message)) {
      delete retry.latitude;
      delete retry.longitude;
      delete retry.max_delivery_radius_km;
      gpsSkipped = true;
      changed = true;
    }

    if (!changed) break;
    saveRow = retry;
    ({ error } = await saveStoreRow(saveRow));
  }

  if (error) {
    showToast(friendlyError(error, "Could not save your storefront. Please try again."), "error");
    return;
  }
  document.getElementById("sAcctNum").value = "";

  const saveWarnings = [];
  if (payoutNumberSkipped) {
    saveWarnings.push("your full payout account number was not stored");
  }
  if (availabilitySkipped) {
    saveWarnings.push("your availability settings were not saved");
  }
  if (gpsSkipped) {
    saveWarnings.push("your GPS pickup location was not saved");
  }

  if (saveWarnings.length) {
    showToast("Storefront saved, but " + saveWarnings.join(" and ") + ". Please contact Zelo support to finish setup.", "warning", 7000);
  } else if (!myVendor) {
    showToast("Storefront submitted for Zelo review. It will appear to buyers after an admin approves it and your payout account is confirmed.", "success", 7000);
  } else {
    showToast("Storefront saved.", "success");
  }
  } catch (err) {
    showToast(friendlyError(err, "Could not save your storefront. Please try again."), "error");
    return;
  } finally {
    btn.disabled = false;
    btn.textContent = "Save Storefront & Payout";
  }
  await checkSession();
  showTab("menu");
}

function renderMyProducts() {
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

async function loadMyProducts() {
  if (!myVendor) return;
  const { data } = await db.from("products").select("*").eq("vendor_id", myVendor.id).order("created_at", { ascending: false });
  myProducts = data || [];
  renderMyProducts();
}

async function addProduct() {
  if (!myVendor) {
    showToast("Please set up your storefront in 'Store & Payout' first.", "warning");
    return;
  }
  const name = document.getElementById("pName").value.trim();
  const description = document.getElementById("pDesc").value.trim();
  const price = Number(document.getElementById("pPrice").value);
  const category = document.getElementById("pCat").value;
  const file = document.getElementById("pFile").files[0];
  let imageUrl = document.getElementById("pUrl").value.trim();

  if (!name || !price) {
    showToast("Enter product name and price.", "warning");
    return;
  }

  const btn = document.getElementById("saveProdBtn");
  btn.disabled = true;
  btn.textContent = "Publishing...";

  try {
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

    if (error) {
      showToast(friendlyError(error, "Could not publish this product. Please try again."), "error");
      return;
    }
    document.getElementById("pName").value = "";
    document.getElementById("pDesc").value = "";
    document.getElementById("pPrice").value = "";
    document.getElementById("pUrl").value = "";
    await loadMyProducts();
    showToast("Product live on your storefront.", "success");
  } catch (err) {
    showToast(friendlyError(err, "Could not publish this product. Please try again."), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Publish Product";
  }
}

async function deleteProduct(id) {
  const product = myProducts.find(item => String(item.id) === String(id));
  const confirmed = await showConfirm({
    title: "Delete product?",
    message: product
      ? `Remove "${product.name}" from your storefront? This cannot be undone.`
      : "Remove this product from your storefront? This cannot be undone.",
    confirmText: "Delete",
    danger: true
  });
  if (!confirmed) return;

  const { error } = await db.from("products").delete().eq("id", id);
  if (error) {
    showToast(friendlyError(error, "Could not delete this product. Please try again."), "error");
    return;
  }
  await loadMyProducts();
  showToast("Product deleted.", "success");
}

function renderVendorEarnings() {
  const box = document.getElementById("vendorEarnings");
  if (!box || !myVendor) return;

  const delivered = myOrders.filter(o => (o.dispatch_status || "") === "delivered");
  const totalEarned = delivered.reduce((sum, order) => sum + orderVendorPayable(order), 0);
  const pendingFromVendor = Number(myVendor.pending_payout);
  const paidFromVendor = Number(myVendor.paid_out);
  const pendingPayout = Number.isFinite(pendingFromVendor)
    ? pendingFromVendor
    : (vendorSettlementReady
        ? delivered
            .filter(order => (order.payout_status || "pending") !== "paid")
            .reduce((sum, order) => sum + orderVendorPayable(order), 0)
        : 0);
  const paidOut = Number.isFinite(paidFromVendor)
    ? paidFromVendor
    : (vendorSettlementReady ? Math.max(0, totalEarned - pendingPayout) : 0);
  const openNow = isVendorOpenNow(myVendor);
  const statusText = myVendor.is_active === false
    ? "Pending review"
    : (openNow ? "Open now" : "Closed now");

  box.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
        <strong>Earnings & Orders</strong>
        <span class="badge">${escapeHtml(statusText)}</span>
      </div>
      <div class="row-2">
        <div>
          <div class="lbl" style="margin-top:0;">Total earned</div>
          <div style="font-size:20px;font-weight:800;">₦${totalEarned.toLocaleString()}</div>
        </div>
        <div>
          <div class="lbl" style="margin-top:0;">Pending payout</div>
          <div style="font-size:20px;font-weight:800;">₦${pendingPayout.toLocaleString()}</div>
        </div>
      </div>
      <div class="row-2" style="margin-top:12px;">
        <div class="muted">${myOrders.length} order${myOrders.length === 1 ? "" : "s"} total · ${delivered.length} delivered</div>
        <div class="muted" style="text-align:right;">₦${paidOut.toLocaleString()} paid out</div>
      </div>
    </div>
  `;
}

function renderMyOrders() {
  const pane = document.getElementById("paneOrders");
  document.getElementById("vOrderCount").textContent = myOrders.length;
  renderVendorEarnings();

  if (myOrders.length === 0) {
    pane.innerHTML = `<div class="card muted" style="text-align:center;">No customer orders for ${escapeHtml(myVendor?.name || "your store")} yet.</div>`;
    return;
  }

  pane.innerHTML = myOrders.map(o => {
      const safeId = escapeHtml(o.id);
      const rawStatus = o.dispatch_status || "paid";
      const itemsText = (o.items || []).map(i => `${escapeHtml(i.qty)}× ${escapeHtml(i.name)}`).join(", ");
      const contactBlock = o.pii_redacted
        ? `<span class="muted">🔒 Buyer contact & address redacted (24h post-delivery privacy rule)</span>`
        : `<div>👤 <strong>${escapeHtml(o.buyer_name)}</strong> (${escapeHtml(o.buyer_phone)})</div>
           <div>📍 <strong>${escapeHtml(o.delivery_zone)}:</strong> ${escapeHtml(o.delivery_address)}</div>
           ${o.delivery_note ? `<div>📝 Note: ${escapeHtml(o.delivery_note)}</div>` : ""}`;
      return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>${escapeHtml(o.order_code)} • Items ₦${Number(o.subtotal ?? o.total_amount ?? 0).toLocaleString()} · Rider Fee Collected: ₦${Number(o.delivery_fee ?? 0).toLocaleString()} (Zelo owes Rider)</strong>
          <span class="badge">${escapeHtml((o.dispatch_status || "paid").replaceAll("_", " "))}</span>
      </div>
      <div style="font-size:12px;margin-bottom:6px;">
        ${o.courier_name ? `🛵 Courier: <strong>${escapeHtml(o.courier_name)}</strong> · ` : ""}
        ${o.delivery_code_verified ? "🔑 Delivery code verified" : "⏳ Delivery code pending"}
      </div>
      <div style="font-size:12px;margin-bottom:6px;">
        Your payout: <strong>₦${orderVendorPayable(o).toLocaleString()}</strong>
        ${vendorSettlementReady ? ` · ${escapeHtml((o.payout_status || "pending").replaceAll("_", " "))}` : ""}
      </div>
      ${o.is_gift ? `
        <div style="background:#F0FDF4;border:1px solid #BBF7D0;color:#166534;padding:9px 11px;border-radius:12px;font-size:12px;margin-bottom:8px;">
          🎁 <strong>Gift Drop</strong> for ${escapeHtml(o.recipient_name || o.buyer_name || "recipient")}${o.recipient_phone ? ` · ${escapeHtml(o.recipient_phone)}` : ""}
          ${o.gift_message ? `<div style="margin-top:4px;">“${escapeHtml(o.gift_message)}”</div>` : ""}
        </div>
      ` : ""}
      <div style="font-size:13px;margin-bottom:8px;">${itemsText}</div>
      ${Array.isArray(o.group_breakdown) && o.group_breakdown.length ? `
        <div style="background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;padding:10px;border-radius:12px;font-size:12px;margin-bottom:10px;">
          <strong>👥 Group order breakdown</strong>
          ${o.group_breakdown.map(person => `
            <div style="margin-top:6px;"><strong>${escapeHtml(person.name || "Guest")}</strong>: ${(person.items || []).map(item => `${escapeHtml(item.qty)}× ${escapeHtml(item.name)}${item.sellerNote ? ` (${escapeHtml(item.sellerNote)})` : ""}`).join(", ")}</div>
          `).join("")}
        </div>
      ` : ""}
      <div style="background:var(--bg);padding:10px;border-radius:12px;font-size:12px;margin-bottom:10px;">
        ${contactBlock}
      </div>
      ${o.seller_note ? `
        <div style="background:#FFFBEB;border:1px solid #FDE68A;color:#78350F;padding:10px;border-radius:12px;font-size:13px;line-height:1.5;margin-bottom:10px;">
          <strong>Note to seller:</strong> ${escapeHtml(o.seller_note)}
        </div>
      ` : ""}

      <label class="lbl" style="margin-top:0;">3rd-Party Rider Details (Optional)</label>
      <label class="lbl">Rider Name</label>
      <input type="text" id="rider_name_${safeId}" class="field" style="padding:8px;margin-bottom:6px;" value="${escapeHtml(o.rider_name || "")}" placeholder="e.g. Musa">
      <label class="lbl">Rider Phone Number</label>
      <div style="display:flex;gap:6px;margin-bottom:8px;">
          <input type="tel" id="rider_phone_${safeId}" class="field" style="padding:8px;" value="${escapeHtml(o.rider_phone || "")}" placeholder="e.g. 08031234567">
          <button class="pill-btn" data-action="save-rider" data-order-id="${safeId}">Save Rider</button>
      </div>
      ${!o.rider_name && !o.rider_phone && o.rider_info ? `<div class="muted" style="margin-bottom:8px;">Saved legacy rider info: ${escapeHtml(o.rider_info)}</div>` : ""}

      <label class="lbl">Update Fulfillment & 3rd-Party Dispatch Status</label>
        <select class="field" style="padding:9px;" data-action="update-status" data-order-id="${safeId}">
          ${dispatchStatusOptions(rawStatus)}
      </select>
    </div>
    `;
    }).join("");
}

async function loadMyOrders() {
  if (!myVendor) return;
  const baseColumns = "id,order_code,vendor_id,dispatch_status,items,subtotal,total_amount,delivery_fee,courier_name,rider_info,delivery_code_verified,buyer_name,buyer_phone,delivery_zone,delivery_address,delivery_note,pii_redacted,created_at";
  const settlementColumns = "vendor_commission,vendor_payable,payout_status,payout_date";
  const retentionColumns = "is_gift,recipient_name,recipient_phone,gift_message,loyalty_discount_naira,group_breakdown";
  const attempts = [
    `${baseColumns},rider_name,rider_phone,${settlementColumns},seller_note,${retentionColumns}`,
    `${baseColumns},rider_name,rider_phone,${settlementColumns},seller_note`,
    `${baseColumns},rider_name,rider_phone,${settlementColumns}`,
    `${baseColumns},seller_note,${retentionColumns}`,
    `${baseColumns},seller_note`,
    baseColumns
  ];
  let data = null;
  let error = null;
  let settlementReady = false;

  for (const select of attempts) {
    const result = await db
      .from("orders")
      .select(select)
      .eq("vendor_id", myVendor.id)
      .order("created_at", { ascending: false });

    if (!result.error) {
      data = result.data;
      error = null;
      settlementReady = select.includes("vendor_payable");
      break;
    }
    error = result.error;
  }

  vendorSettlementReady = settlementReady;

  if (error) {
    const pane = document.getElementById("paneOrders");
    pane.innerHTML = `<div class="card muted">${escapeHtml(friendlyError(error, "Could not load orders right now. Please refresh and try again."))}</div>`;
    renderVendorEarnings();
    return;
  }

  myOrders = data || [];
  renderMyOrders();
}

async function saveRider(orderId) {
  const name = document.getElementById("rider_name_" + orderId).value.trim();
  const phone = document.getElementById("rider_phone_" + orderId).value.trim();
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
    await signOut();
    return;
  }

  // Keep rider_info populated for the buyer tracking page, while also storing
  // the structured fields used by the admin rider-settlement list.
  const legacyInfo = [name, cleanPhone].filter(Boolean).join(" - ");
  const { error } = await db
    .from("orders")
    .update({
      rider_name: name || null,
      rider_phone: cleanPhone || null,
      rider_info: legacyInfo || null
    })
    .eq("id", orderId);

  if (error) {
    showToast(friendlyError(error, "Could not update rider details. Please try again."), "error");
    return;
  }
  showToast("Rider details updated for buyer tracking and settlement.", "success");
  await loadMyOrders();
}

async function updateStatus(orderId, status) {
  const order = myOrders.find(item => String(item.id) === String(orderId));
  const currentStatus = order?.dispatch_status || "paid";
  const currentIndex = DISPATCH_STATUS_FLOW.indexOf(currentStatus);
  const nextIndex = DISPATCH_STATUS_FLOW.indexOf(status);

  if (currentStatus === "delivered" && status !== "delivered") {
    showToast("Delivered orders cannot be changed back to an earlier status.", "warning");
    await loadMyOrders();
    return;
  }
  if (nextIndex === -1 || (currentIndex >= 0 && nextIndex < currentIndex)) {
    showToast("Orders cannot move backward in the fulfilment flow.", "warning");
    await loadMyOrders();
    return;
  }

  if (status === "delivered") {
    const code = await showPrompt({
      title: "Confirm delivery",
      message: "Enter the buyer's delivery code to confirm delivery. Newer orders use 6 digits; older orders may use 4.",
      label: "Delivery code",
      placeholder: "4–6 digit code",
      inputMode: "numeric",
      autocomplete: "one-time-code",
      maxLength: 6,
      confirmText: "Confirm delivery",
      validate: value => /^\d{4,6}$/.test(value) ? "" : "Enter the buyer's 4–6 digit delivery code."
    });
    if (code === null) {
      await loadMyOrders();
      return;
    }

    const result = await postDeliveryVerification(orderId, code);

    if (result.status === 401) {
      // Preserve the code across the re-login instead of dropping it.
      pendingDelivery = { orderId, code };
      showToast("Your session expired. Please sign in again. Your delivery code has been saved and will be retried automatically.", "warning", 7000);
      await signOut();
      return;
    }

    if (result.status < 200 || result.status >= 300) {
      showToast(friendlyError(result.data?.error, "Could not verify delivery code."), "error");
      await loadMyOrders();
      return;
    }

    pendingDelivery = null;
    showToast("Delivery confirmed.", "success");
    await loadMyOrders();
    return;
  }

  // Refresh the JWT before a normal Supabase update so a long-open vendor
  // tab does not fail with an expired-token error.
  const token = await getFreshAccessToken();
  if (!token) {
    showToast("Your session expired. Please sign in again.", "warning");
    await signOut();
    return;
  }

  const { error } = await db.from("orders").update({ dispatch_status: status }).eq("id", orderId);
  if (error) {
    showToast(friendlyError(error, "Could not update order status. Please try again."), "error");
  } else {
    showToast("Order status updated.", "success");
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
document.getElementById("sUseLocationBtn").addEventListener("click", useVendorCurrentLocation);
["sLat", "sLng", "sRadius"].forEach(id => {
  document.getElementById(id).addEventListener("input", updateVendorGpsStatus);
});

if (db) {
  db.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      currentUser = null;
      myVendor = null;
      myProducts = [];
      myOrders = [];
      showAuthScreen();
    } else if (event === "TOKEN_REFRESHED" && session?.user) {
      currentUser = session.user;
    }
  });
  checkSession();
} else {
  showAuthScreen();
}
