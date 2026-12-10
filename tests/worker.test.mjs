import worker from "../worker.js";

const BASE = "https://zelo-api.example.workers.dev";
let pass = 0;
let fail = 0;

function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

async function call(path, { method = "GET", headers = {}, body, env = {} } = {}) {
  const req = new Request(BASE + path, { method, headers, body });
  return worker.fetch(req, env, {});
}

const realFetch = globalThis.fetch;
async function withFetch(impl, fn) {
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const authHeaders = { Authorization: "Bearer test", "Content-Type": "application/json" };

async function sha256(text) {
  const data = new TextEncoder().encode(text.toLowerCase().trim());
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha512(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

// Health and CORS
let res = await call("/api/health");
let body = await res.json();
check("health 200 + status ok", res.status === 200 && body.status === "ok", JSON.stringify(body));

res = await call("/api/health", { headers: { Origin: "https://zeloo.zellong.workers.dev" } });
check(
  "CORS reflects allowed origin",
  res.headers.get("Access-Control-Allow-Origin") === "https://zeloo.zellong.workers.dev"
);

res = await call("/api/health", { headers: { Origin: "https://evil.example" } });
check("CORS omits disallowed origin", !res.headers.get("Access-Control-Allow-Origin"));

// Auth requirements
res = await call("/api/verify-payment", { method: "POST", body: "{}" });
check("verify-payment requires auth", res.status === 401, `status ${res.status}`);

res = await call("/api/create-subaccount", { method: "POST", body: "{}" });
check("create-subaccount requires auth", res.status === 401, `status ${res.status}`);

res = await call("/api/verify-delivery", { method: "POST", body: "{}" });
check("verify-delivery requires auth", res.status === 401, `status ${res.status}`);

res = await call("/api/vendor/pickup-location", { method: "POST", body: "{}" });
check("vendor pickup location requires auth", res.status === 401, `status ${res.status}`);

// Checkout validation
res = await call("/api/checkout", { method: "POST", body: "{}" });
check("checkout rejects missing secrets", res.status === 500, `status ${res.status}`);

const env = {
  SUPABASE_URL: "https://sb.example",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  PAYSTACK_SECRET_KEY: "sk_test_x"
};

// Payout setup must use the server-side percentage and must not be cached.
let subaccountPayload = null;
await withFetch(
  async (url, init = {}) => {
    const s = String(url);
    if (s.includes("/auth/v1/user")) return json({ id: "vendor-1", email: "vendor@example.com" });
    if (s.includes("api.paystack.co/subaccount")) {
      subaccountPayload = JSON.parse(init.body);
      return json({
        status: true,
        data: {
          subaccount_code: "ACCT_test",
          settlement_bank: "058",
          account_number: "0123456789"
        }
      });
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/create-subaccount", {
      method: "POST",
      headers: { Authorization: "Bearer test", "Content-Type": "application/json" },
      body: JSON.stringify({
        businessName: "Store",
        bankCode: "058",
        accountNumber: "0123456789",
        percentageCharge: 0
      }),
      env
    });
    body = await res.json();
    check(
      "create-subaccount forces server payout percentage",
      res.status === 200 && subaccountPayload?.percentage_charge === 10,
      `status ${res.status} payload ${JSON.stringify(subaccountPayload)}`
    );
    check(
      "API responses are not cached",
      res.headers.get("Cache-Control") === "no-store",
      `cache-control ${res.headers.get("Cache-Control")}`
    );
  }
);

// Public marketplace endpoints
const publicVendor = { id: "v1", name: "Store", slug: "store", is_active: true };
const publicProduct = { id: "p1", vendor_id: "v1", name: "Rice", price: 1000, in_stock: true };

res = await call("/api/vendors", { env: {} });
check("public vendors requires service role", res.status === 500, `status ${res.status}`);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([publicVendor]);
    if (s.includes("/rest/v1/products")) return json([publicProduct]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/vendors", { env });
    body = await res.json();
    check(
      "public vendors endpoint returns active vendors",
      res.status === 200 && Array.isArray(body) && body.length === 1 && body[0].id === "v1",
      JSON.stringify(body)
    );

    res = await call("/api/listings", { env });
    body = await res.json();
    check(
      "public listings endpoint returns products with vendor",
      res.status === 200 && Array.isArray(body) && body.length === 1 && body[0].vendors?.id === "v1",
      JSON.stringify(body)
    );
  }
);

// Public vendor cards can include buyer-distance estimates without exposing GPS.
const estimateVendor = {
  id: "v1",
  name: "Store",
  slug: "store",
  is_active: true,
  delivery_fee: 500,
  latitude: 7.6211,
  longitude: 5.2214,
  max_delivery_radius_km: 15
};
await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([estimateVendor]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/vendors?buyerLat=7.6391&buyerLng=5.2214", { env });
    body = await res.json();
    check(
      "public vendors estimate distance fee from buyer location",
      res.status === 200 &&
        body[0]?.estimatedDeliveryFee === 750 &&
        body[0]?.estimatedDeliveryAvailable === true &&
        body[0]?.deliveryEstimateSource === "gps",
      JSON.stringify(body)
    );
    check(
      "public vendors never expose exact vendor coordinates",
      body[0]?.latitude === undefined &&
        body[0]?.longitude === undefined &&
        body[0]?.max_delivery_radius_km === undefined,
      JSON.stringify(body)
    );

    res = await call("/api/vendors?buyerLat=7.8211&buyerLng=5.2214", { env });
    body = await res.json();
    check(
      "public vendors mark far buyers unavailable",
      res.status === 200 &&
        body[0]?.estimatedDeliveryAvailable === false &&
        body[0]?.estimatedDeliveryFee === null,
      JSON.stringify(body)
    );

    res = await call("/api/vendors", { env });
    body = await res.json();
    check(
      "public vendors omit coordinates without buyer location",
      res.status === 200 && body[0]?.latitude === undefined && body[0]?.longitude === undefined,
      JSON.stringify(body)
    );
  }
);

// Authorized snapshots use the service role and normalize payout defaults.
await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/auth/v1/user")) return json({ id: "admin-1", email: "admin@example.com" });
    if (s.includes("/rest/v1/admin_users")) return json([{ user_id: "admin-1" }]);
    if (s.includes("/rest/v1/orders")) return json([{ id: "o1", dispatch_status: "delivered", seller_note: "No onions" }]);
    if (s.includes("/rest/v1/vendors")) return json([{ id: "v1", name: "Store", payout_acct_number: "0123456789" }]);
    if (s.includes("/rest/v1/products")) return json([{ id: "p1", vendor_id: "v1", name: "Rice" }]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/admin/data", { headers: { Authorization: "Bearer test" }, env });
    body = await res.json();
    check(
      "admin snapshot returns payout defaults",
      res.status === 200 &&
        body.orders?.[0]?.pending_payout === 0 &&
        body.orders?.[0]?.paid_out === 0 &&
        body.orders?.[0]?.seller_note === "No onions" &&
        body.stores?.length === 1 &&
        body.stores?.[0]?.payout_acct_number === "0123456789" &&
        body.products?.length === 1,
      JSON.stringify(body)
    );
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/auth/v1/user")) return json({ id: "vendor-1", email: "vendor@example.com" });
    if (s.includes("/rest/v1/vendors")) return json([{ id: "v1", owner_id: "vendor-1", name: "Store" }]);
    if (s.includes("/rest/v1/products")) return json([{ id: "p1", vendor_id: "v1", name: "Rice" }]);
    if (s.includes("/rest/v1/orders")) {
      return json([{ id: "o1", vendor_id: "v1", dispatch_status: "delivered", vendor_payable: 850, payout_status: "pending", seller_note: "No onions" }]);
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/vendor/data", { headers: { Authorization: "Bearer test" }, env });
    body = await res.json();
    check(
      "vendor snapshot scopes data and returns payout defaults",
      res.status === 200 &&
        body.vendor?.id === "v1" &&
        body.vendor?.pending_payout === 850 &&
        body.vendor?.paid_out === 0 &&
        body.orders?.length === 1 &&
        body.orders?.[0]?.seller_note === "No onions",
      JSON.stringify(body)
    );
  }
);

// Vendor pickup location saves only server-resolved, whitelisted coordinates.
let pickupPatch = null;
await withFetch(
  async (url, init = {}) => {
    const s = String(url);
    if (s.includes("/auth/v1/user")) return json({ id: "vendor-1", email: "vendor@example.com" });
    if (s.includes("/rest/v1/vendors") && (init.method || "GET") === "GET") return json([{ id: "v1" }]);
    if (s.includes("/rest/v1/vendors") && init.method === "PATCH") {
      pickupPatch = JSON.parse(init.body);
      return new Response(null, { status: 204 });
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/vendor/pickup-location", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        address: "Opposite Fajuyi Park",
        zone: "Ado Ekiti • Fajuyi",
        maxDeliveryRadiusKm: 20,
        owner_id: "attacker-controlled"
      }),
      env
    });
    body = await res.json();
    const keys = pickupPatch ? Object.keys(pickupPatch).sort() : [];
    check(
      "vendor pickup location resolves address and saves whitelisted fields",
      res.status === 200 &&
        body.ok === true &&
        body.latitude === 7.615 &&
        body.longitude === 5.225 &&
        body.maxDeliveryRadiusKm === 20 &&
        body.resolvedFrom === "address" &&
        pickupPatch?.latitude === 7.615 &&
        pickupPatch?.pickup_address === "Opposite Fajuyi Park" &&
        pickupPatch?.zone === "Ado Ekiti • Fajuyi" &&
        keys.join(",") === "latitude,longitude,max_delivery_radius_km,pickup_address,zone",
      JSON.stringify({ status: res.status, body, pickupPatch })
    );

    res = await call("/api/vendor/pickup-location", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ address: "Fajuyi", maxDeliveryRadiusKm: 101 }),
      env
    });
    body = await res.json();
    check(
      "vendor pickup location rejects invalid radius",
      res.status === 400 && /radius/i.test(body.error || ""),
      JSON.stringify({ status: res.status, body })
    );

    res = await call("/api/vendor/pickup-location", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ address: "No such place", zone: "Unknown" }),
      env
    });
    body = await res.json();
    check(
      "vendor pickup location requires a resolvable address or area",
      res.status === 400 && /pickup location/i.test(body.error || ""),
      JSON.stringify({ status: res.status, body })
    );

    pickupPatch = null;
    res = await call("/api/vendor/pickup-location", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        address: "My shop gate",
        zone: "Ado Ekiti • Campus",
        latitude: 7.650123,
        longitude: 5.230456,
        maxDeliveryRadiusKm: 12
      }),
      env
    });
    body = await res.json();
    check(
      "vendor pickup location prefers explicit GPS coordinates",
      res.status === 200 &&
        body.resolvedFrom === "gps" &&
        body.latitude === 7.650123 &&
        body.longitude === 5.230456 &&
        pickupPatch?.latitude === 7.650123 &&
        pickupPatch?.pickup_address === "My shop gate",
      JSON.stringify({ status: res.status, body, pickupPatch })
    );
  }
);

await withFetch(
  async (url, init = {}) => {
    const s = String(url);
    if (s.includes("/auth/v1/user")) return json({ id: "vendor-1", email: "vendor@example.com" });
    if (s.includes("/rest/v1/vendors") && (init.method || "GET") === "GET") return json([{ id: "v1" }]);
    if (s.includes("/rest/v1/vendors") && init.method === "PATCH") {
      const row = JSON.parse(init.body);
      if ("pickup_address" in row) {
        return new Response("column pickup_address does not exist", { status: 400 });
      }
      pickupPatch = row;
      return new Response(null, { status: 204 });
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/vendor/pickup-location", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ address: "Fajuyi", maxDeliveryRadiusKm: 15 }),
      env
    });
    body = await res.json();
    check(
      "vendor pickup location falls back when pickup_address column is missing",
      res.status === 200 &&
        body.ok === true &&
        pickupPatch?.latitude === 7.615 &&
        !("pickup_address" in pickupPatch),
      JSON.stringify({ status: res.status, body, pickupPatch })
    );
  }
);

res = await call("/api/checkout", { method: "POST", body: "{bad", env });
check("checkout bad JSON -> 502", res.status === 502, `status ${res.status}`);

res = await call("/api/checkout", { method: "POST", body: "{}", env });
check("checkout missing fields -> 400", res.status === 400, `status ${res.status}`);

const basePayload = {
  reference: "PSK123456",
  vendorId: "v1",
  customerName: "Ada",
  customerPhone: "08012345678",
  customerEmail: "ada@example.com",
  deliveryZone: "Ado Ekiti • Campus",
  deliveryAddress: "Hostel A",
  sellerNote: "Less pepper, extra napkins",
  items: [{ id: "p1", qty: 1 }],
  courierTier: "standard"
};

res = await call("/api/checkout", {
  method: "POST",
  body: JSON.stringify({ ...basePayload, items: [] }),
  env
});
check("checkout empty cart -> 400", res.status === 400, `status ${res.status}`);

res = await call("/api/checkout", {
  method: "POST",
  body: JSON.stringify({ ...basePayload, items: [{ id: "p1", qty: 0 }] }),
  env
});
check("checkout invalid qty -> 400", res.status === 400, `status ${res.status}`);

const vendor = { id: "v1", name: "Store", delivery_fee: 0, zone: "Ado Ekiti • Campus", is_active: true };
const product = { id: "p1", name: "Rice", price: 1000, category: "food" };

await withFetch(
  async (url) => {
    if (String(url).includes("/rest/v1/vendors")) return json([vendor]);
    if (String(url).includes("/rest/v1/products")) return json([product]);
    if (String(url).includes("api.paystack.co"))
      return json({ status: true, data: { status: "success", currency: "USD", amount: 100000, reference: "PSK123456" } });
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    check("checkout rejects non-NGN payment", res.status === 400, `status ${res.status}`);
  }
);

await withFetch(
  async (url) => {
    if (String(url).includes("/rest/v1/vendors")) return json([vendor]);
    if (String(url).includes("/rest/v1/products")) return json([product]);
    if (String(url).includes("api.paystack.co"))
      return json({ status: true, data: { status: "success", currency: "NGN", amount: 1000000, reference: "PSK123456" } });
    if (String(url).includes("/rest/v1/orders?paystack_ref=")) return json([{ id: "existing" }]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    body = await res.json();
    check("checkout replay -> 409", res.status === 409, `status ${res.status} ${JSON.stringify(body)}`);
  }
);

let raceRefLookups = 0;
await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("api.paystack.co"))
      return json({ status: true, data: { status: "success", currency: "NGN", amount: 1000000, reference: "PSK123456" } });
    if (s.includes("/rest/v1/orders?paystack_ref=")) {
      raceRefLookups++;
      return json(raceRefLookups === 1 ? [] : [{ id: "existing" }]);
    }
    if (s.includes("/rpc/create_zelo_order")) return json({ message: "duplicate key" }, 409);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    body = await res.json();
    check("checkout concurrent replay -> 409", res.status === 409, `status ${res.status} ${JSON.stringify(body)}`);
  }
);

// Checkout creates a six-digit order code and a hashed six-digit delivery code
let rpcBody = null;
let settlementPatchBody = null;
let sellerNotePatchBody = null;
let pricingPatchBody = null;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("api.paystack.co"))
      return json({ status: true, data: { status: "success", currency: "NGN", amount: 1000000, reference: "PSK123456" } });
    if (s.includes("/rest/v1/orders?paystack_ref=")) {
      if (opts.method === "PATCH") {
        const patch = JSON.parse(opts.body);
        if ("seller_note" in patch) sellerNotePatchBody = patch;
        else if ("delivery_fee_breakdown" in patch || "delivery_distance_km" in patch) pricingPatchBody = patch;
        else settlementPatchBody = patch;
        return new Response(null, { status: 204 });
      }
      return json([]);
    }
    if (s.includes("/rpc/create_zelo_order")) {
      rpcBody = JSON.parse(opts.body);
      return json({});
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    body = await res.json();
    check("checkout succeeds", res.status === 200 && body.ok === true, JSON.stringify(body));
    check("order code is six digits", /^ZLO-\d{6}$/.test(body.orderCode || ""), body.orderCode);
    check("delivery code is six digits", /^\d{6}$/.test(body.deliveryCode || ""), body.deliveryCode);
    check("delivery code is hashed before storage", /^[0-9a-f]{64}$/.test(rpcBody?.p_delivery_code || ""), rpcBody?.p_delivery_code);
    check(
      "stored hash is not the plaintext code",
      rpcBody?.p_delivery_code !== body.deliveryCode
    );
    check(
      "checkout persists vendor commission and payable",
      settlementPatchBody?.vendor_commission === 150 &&
        settlementPatchBody?.vendor_payable === 850 &&
        settlementPatchBody?.payout_status === "pending" &&
        settlementPatchBody?.rider_payout_status === "pending",
      JSON.stringify(settlementPatchBody)
    );
    check(
      "checkout persists seller note",
      sellerNotePatchBody?.seller_note === "Less pepper, extra napkins",
      JSON.stringify(sellerNotePatchBody)
    );
    check(
      "checkout stores fallback delivery breakdown",
      pricingPatchBody?.delivery_fee_breakdown?.source === "vendor_base_fallback" &&
        pricingPatchBody?.delivery_distance_km === undefined,
      JSON.stringify(pricingPatchBody)
    );
  }
);

// Seller note is optional: checkout still succeeds and settlement is saved when
// the database has not received the seller_note migration yet.
let noteFallbackPatches = [];
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("api.paystack.co"))
      return json({ status: true, data: { status: "success", currency: "NGN", amount: 1000000, reference: "PSK123456" } });
    if (s.includes("/rest/v1/orders?paystack_ref=")) {
      if (opts.method === "PATCH") {
        const patch = JSON.parse(opts.body);
        noteFallbackPatches.push(patch);
        if ("seller_note" in patch) return json({ message: "column seller_note does not exist" }, 400);
        return new Response(null, { status: 204 });
      }
      return json([]);
    }
    if (s.includes("/rpc/create_zelo_order")) return json({});
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    body = await res.json();
    check(
      "checkout still succeeds when seller_note column is missing",
      res.status === 200 &&
        body.ok === true &&
        noteFallbackPatches.length === 3 &&
        !("seller_note" in noteFallbackPatches[0]) &&
        "delivery_fee_breakdown" in noteFallbackPatches[1] &&
        "seller_note" in noteFallbackPatches[2],
      JSON.stringify(noteFallbackPatches)
    );
  }
);

// Test checkout must not bypass Paystack outside staging.
await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("api.paystack.co")) return json({ status: false }, 400);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", {
      method: "POST",
      body: JSON.stringify({ ...basePayload, reference: "PSK_TEST_123" }),
      env: { ...env, ENVIRONMENT: "production" }
    });
    check("test checkout rejected outside staging", res.status === 400, `status ${res.status}`);
  }
);

let paystackCalls = 0;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("api.paystack.co")) {
      paystackCalls++;
      return json({ status: false }, 400);
    }
    if (s.includes("/rest/v1/orders?paystack_ref=")) return json([]);
    if (s.includes("/rpc/create_zelo_order")) return json({});
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", {
      method: "POST",
      body: JSON.stringify({ ...basePayload, reference: "PSK_TEST_123" }),
      env: { ...env, ENVIRONMENT: "staging" }
    });
    body = await res.json();
    check("staging test checkout succeeds", res.status === 200 && body.ok === true, JSON.stringify(body));
    check("staging test checkout skips Paystack", paystackCalls === 0, `calls ${paystackCalls}`);
  }
);

// Pending checkout init freezes the server quote and returns the reference
// that the browser must pass to Paystack.
let pendingInsert = null;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("/rest/v1/orders?select=id&dispatch_status=eq.delivered")) return json([]);
    if (s.includes("/rest/v1/zelo_delivery_credits")) return json([]);
    if (s.includes("/rest/v1/zelo_pending_checkouts")) {
      if (opts.method === "POST") {
        pendingInsert = JSON.parse(opts.body);
        return new Response(null, { status: 201 });
      }
      return json([]);
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout/init", {
      method: "POST",
      body: JSON.stringify(basePayload),
      env
    });
    body = await res.json();
    check(
      "checkout init creates a pending checkout",
      res.status === 200 &&
        body.ok === true &&
        /^ZLO-[A-Z0-9]+-[A-F0-9]+$/.test(body.reference || "") &&
        pendingInsert?.reference === body.reference &&
        pendingInsert?.vendor_id === "v1" &&
        pendingInsert?.amount_naira === 1300 &&
        pendingInsert?.payload?.totalAmount === 1300 &&
        pendingInsert?.payload?.verifiedItems?.length === 1 &&
        /^\d{6}$/.test(pendingInsert?.payload?.deliveryCode || ""),
      JSON.stringify({ body, pendingInsert })
    );
  }
);

let gpsPendingInsert = null;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) {
      return json([{ ...vendor, latitude: 7.6211, longitude: 5.2214, max_delivery_radius_km: 15 }]);
    }
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("/rest/v1/orders?select=id&dispatch_status=eq.delivered")) return json([]);
    if (s.includes("/rest/v1/zelo_delivery_credits")) return json([]);
    if (s.includes("/rest/v1/zelo_pending_checkouts") && opts.method === "POST") {
      gpsPendingInsert = JSON.parse(opts.body);
      return new Response(null, { status: 201 });
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout/init", {
      method: "POST",
      body: JSON.stringify({
        ...basePayload,
        deliveryLatitude: 7.6211,
        deliveryLongitude: 5.2214
      }),
      env
    });
    body = await res.json();
    check(
      "checkout init freezes GPS distance and breakdown",
      res.status === 200 &&
        body.ok === true &&
        body.deliveryPricingSource === "gps" &&
        body.deliveryDistanceKm === 0 &&
        body.deliveryFeeBreakdown?.source === "gps" &&
        gpsPendingInsert?.payload?.deliveryPricingSource === "gps" &&
        gpsPendingInsert?.payload?.deliveryFeeBreakdown?.source === "gps" &&
        gpsPendingInsert?.amount_naira === 1950,
      JSON.stringify({ body, gpsPendingInsert })
    );
  }
);

// Address fallback lets checkout start when GPS permission is denied.
let addressPendingInsert = null;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) {
      return json([{ ...vendor, latitude: 7.6211, longitude: 5.2214, max_delivery_radius_km: 15 }]);
    }
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("/rest/v1/orders?select=id&dispatch_status=eq.delivered")) return json([]);
    if (s.includes("/rest/v1/zelo_delivery_credits")) return json([]);
    if (s.includes("/rest/v1/zelo_pending_checkouts") && opts.method === "POST") {
      addressPendingInsert = JSON.parse(opts.body);
      return new Response(null, { status: 201 });
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout/init", {
      method: "POST",
      body: JSON.stringify({ ...basePayload, deliveryZone: "Ado Ekiti • Campus", deliveryAddress: "Hostel A" }),
      env
    });
    body = await res.json();
    check(
      "checkout init resolves a known address without GPS",
      res.status === 200 &&
        body.ok === true &&
        body.deliveryFee === 650 &&
        body.deliveryDistanceKm === 0 &&
        addressPendingInsert?.amount_naira === 1950,
      JSON.stringify({ body, addressPendingInsert })
    );
  }
);

// If the pending-checkout table is unavailable, checkout still starts and the
// browser falls back to /api/checkout.
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([vendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    if (s.includes("/rest/v1/orders?select=id&dispatch_status=eq.delivered")) return json([]);
    if (s.includes("/rest/v1/zelo_delivery_credits")) return json([]);
    if (s.includes("/rest/v1/zelo_pending_checkouts") && opts.method === "POST") {
      return json({ message: "relation does not exist" }, 404);
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout/init", {
      method: "POST",
      body: JSON.stringify(basePayload),
      env
    });
    body = await res.json();
    check(
      "checkout init degrades safely before migration",
      res.status === 200 && body.ok === true && body.pending === false && Boolean(body.reference),
      JSON.stringify(body)
    );
  }
);

// Webhook signature and idempotent finalization.
const webhookReference = "ZLO-WEBHOOK-1";
const webhookEvent = {
  event: "charge.success",
  data: {
    id: 12345,
    status: "success",
    reference: webhookReference,
    amount: 130000,
    currency: "NGN"
  }
};
const webhookRaw = JSON.stringify(webhookEvent);

res = await call("/api/paystack/webhook", { env });
check("paystack webhook health probe returns 200", res.status === 200, `status ${res.status}`);

res = await call("/api/paystack/webhook", { method: "HEAD", env });
check("paystack webhook HEAD probe returns 200", res.status === 200, `status ${res.status}`);

res = await call("/api/paystack/webhook", {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-paystack-signature": "bad" },
  body: webhookRaw,
  env
});
check("paystack webhook rejects a bad signature", res.status === 401, `status ${res.status}`);

const webhookSecret = "whsec_test_x";
const newWebhookRaw = JSON.stringify({ event: "transfer.success", data: {} });
const newWebhookSignature = await hmacSha512(webhookSecret, newWebhookRaw);
res = await call("/api/paystack/webhook", {
  method: "POST",
  headers: { "Content-Type": "application/json", "paystack-signature": newWebhookSignature },
  body: newWebhookRaw,
  env: { ...env, PAYSTACK_WEBHOOK_SECRET: webhookSecret }
});
check(
  "paystack webhook accepts Paystack-Signature with webhook secret",
  res.status === 200,
  `status ${res.status}`
);

const webhookSignature = await hmacSha512(env.PAYSTACK_SECRET_KEY, webhookRaw);
const pendingPayload = {
  vendorId: "v1",
  vendorName: "Store",
  customerName: "Ada",
  customerPhone: "08012345678",
  deliveryZone: "Ado Ekiti • Campus",
  deliveryAddress: "Hostel A",
  riderNote: "",
  sellerNote: "",
  isGift: false,
  recipientName: "",
  recipientPhone: "",
  giftMessage: "",
  emailHash: await sha256("ada@example.com"),
  phoneHash: await sha256("08012345678"),
  discountNaira: 0,
  totalAmount: 1300,
  subtotal: 1000,
  deliveryFee: 0,
  deliveryDistanceKm: 3.456,
  deliveryRoadDistanceKm: 4.666,
  deliveryFeeBreakdown: { source: "gps", deliveryFeeNaira: 0 },
  deliveryPricingSource: "gps",
  vendorCommissionNaira: 150,
  vendorPayoutNaira: 850,
  courierName: "Standard Bike Dispatch (Ado Ekiti • Campus)",
  verifiedItems: [{ id: "p1", name: "Rice", price: 1000, qty: 1 }],
  validReferralCode: "",
  groupCartId: null,
  groupBreakdown: null,
  creditId: null,
  orderCode: "ZLO-123456",
  deliveryCode: "654321",
  giftTrackToken: "",
  loyalty: { deliveredCount: 0, nextRewardIn: 5, rewardNaira: 400 }
};
const pendingRow = {
  reference: webhookReference,
  vendor_id: "v1",
  amount_naira: 1300,
  status: "pending",
  payload: pendingPayload,
  response: null,
  order_code: null
};

let webhookRpcBody = null;
let completedPendingPatch = null;
let webhookPricingPatch = null;
await withFetch(
  async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("/rest/v1/zelo_pending_checkouts?reference=")) {
      if (opts.method === "PATCH") {
        completedPendingPatch = JSON.parse(opts.body);
        return new Response(null, { status: 204 });
      }
      return json([pendingRow]);
    }
    if (s.includes("/rest/v1/orders?paystack_ref=")) {
      if (opts.method === "PATCH") {
        const patch = JSON.parse(opts.body);
        if ("delivery_distance_km" in patch || "delivery_fee_breakdown" in patch) {
          webhookPricingPatch = patch;
        }
        return new Response(null, { status: 204 });
      }
      return json([]);
    }
    if (s.includes("/rpc/create_zelo_order")) {
      webhookRpcBody = JSON.parse(opts.body);
      return json({});
    }
    if (s.includes("/rest/v1/zelo_referral_codes")) {
      if (opts.method === "POST") return new Response(null, { status: 201 });
      return json([]);
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/paystack/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-paystack-signature": webhookSignature
      },
      body: webhookRaw,
      env
    });
    body = await res.json();
    check(
      "paystack webhook finalizes a pending checkout",
      res.status === 200 &&
        body.matched === true &&
        webhookRpcBody?.p_paystack_ref === webhookReference &&
        webhookRpcBody?.p_total_amount === 1300 &&
        webhookRpcBody?.p_delivery_code === await sha256("654321") &&
        completedPendingPatch?.status === "completed" &&
        completedPendingPatch?.order_code === "ZLO-123456" &&
        completedPendingPatch?.response?.deliveryCode === "654321" &&
        completedPendingPatch?.paystack_transaction_id === 12345 &&
        webhookPricingPatch?.delivery_distance_km === 3.456 &&
        webhookPricingPatch?.delivery_fee_breakdown?.source === "gps",
      JSON.stringify({ body, webhookRpcBody, completedPendingPatch, webhookPricingPatch })
    );
  }
);

// A completed pending checkout can be fetched again without another Paystack call.
const completedReference = "ZLO-COMPLETE-1";
await withFetch(
  async (url) => {
    if (String(url).includes("/rest/v1/zelo_pending_checkouts?reference=")) {
      return json([{
        reference: completedReference,
        status: "completed",
        response: { ok: true, orderCode: "ZLO-999999", deliveryCode: "111111" }
      }]);
    }
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout/complete", {
      method: "POST",
      body: JSON.stringify({ reference: completedReference }),
      env
    });
    body = await res.json();
    check(
      "completed checkout is idempotent",
      res.status === 200 &&
        body.orderCode === "ZLO-999999" &&
        body.deliveryCode === "111111",
      JSON.stringify(body)
    );
  }
);

// Unknown route
res = await call("/api/nope");
check("unknown route -> 404", res.status === 404, `status ${res.status}`);

// Tracking
res = await call("/api/track", { method: "POST", body: "{}", env });
check("track missing fields -> 400", res.status === 400, `status ${res.status}`);

await withFetch(
  async (url) => {
    if (String(url).includes("/rpc/track_zelo_order"))
      return json([{ order_code: "ZLO-1234", delivery_code: "9999", delivery_code_verified: false }]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/track", { method: "POST", body: JSON.stringify({ orderCode: "ZLO-1234", email: "a@b.com" }), env });
    body = await res.json();
    check(
      "track strips delivery_code",
      res.status === 200 && Array.isArray(body) && body.length === 1 && !("delivery_code" in body[0]),
      JSON.stringify(body)
    );
  }
);

// Retention, gifting, referrals, and group carts
res = await call("/api/gift-track", { method: "POST", body: "{}", env });
check("gift track missing token -> 400", res.status === 400, `status ${res.status}`);

res = await call("/api/buyer/perks", { method: "POST", body: "{}", env });
check("buyer perks missing identity -> 400", res.status === 400, `status ${res.status}`);

res = await call("/api/group-cart", { method: "POST", body: "{}", env });
check("group cart create missing vendor -> 400", res.status === 400, `status ${res.status}`);

res = await call("/api/group-cart/items", { method: "POST", body: JSON.stringify({ token: "bad", productId: "p1" }), env });
check("group cart item invalid token -> 404", res.status === 404, `status ${res.status}`);

res = await call("/api/checkout", {
  method: "POST",
  body: JSON.stringify({ ...basePayload, isGift: true, recipientName: "", recipientPhone: "" }),
  env
});
check("gift checkout requires recipient -> 400", res.status === 400, `status ${res.status}`);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/orders?gift_track_token=")) {
      return json([{ order_code: "ZLO-555555", vendor_id: "v1", dispatch_status: "in_transit", items: [{ name: "Rice", qty: 1, price: 1000 }], delivery_zone: "Ado Ekiti • Campus", courier_name: "Express", recipient_name: "Ada", gift_message: "Enjoy", created_at: "2026-12-06T00:00:00Z", delivered_at: null }]);
    }
    if (s.includes("/rest/v1/vendors")) return json([{ name: "Store" }]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/gift-track", { method: "POST", body: JSON.stringify({ giftToken: "a".repeat(48) }), env });
    body = await res.json();
    check(
      "gift track returns recipient-safe order",
      res.status === 200 &&
        body.order_code === "ZLO-555555" &&
        body.recipient_name === "Ada" &&
        body.items?.[0]?.name === "Rice" &&
        !("total_amount" in body) &&
        !("buyer_email_hash" in body),
      JSON.stringify(body)
    );
  }
);

// Delivery verification
const orderRow = { id: "order-1", vendor_id: "v1", delivery_code: "1234", delivery_code_verified: false };
let deliveryPatchBody = null;
function deliveryStubs({ admin = [], vendorRows = [{ id: "v1" }], patchOk = true, order = orderRow } = {}) {
  return async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("/auth/v1/user")) return json({ id: "user-1", email: "vendor@example.com" });
    if (u.includes("/rest/v1/admin_users")) return json(admin);
    if (u.includes("/rest/v1/vendors")) return json(vendorRows);
    if (u.includes("/rest/v1/orders") && (opts.method || "GET") === "PATCH") {
      deliveryPatchBody = opts.body ? JSON.parse(opts.body) : null;
      return new Response(null, { status: patchOk ? 204 : 500 });
    }
    if (u.includes("/rest/v1/orders")) return json([order]);
    return json({}, 404);
  };
}

await withFetch(deliveryStubs(), async () => {
  res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-1", code: "0000" }), env });
  check("verify-delivery rejects wrong code", res.status === 400, `status ${res.status}`);
});

await withFetch(deliveryStubs(), async () => {
  res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-1", code: "1234" }), env });
  body = await res.json();
  check("verify-delivery accepts legacy plaintext code", res.status === 200 && body.ok === true, `status ${res.status} ${JSON.stringify(body)}`);
});

await withFetch(
  async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("/auth/v1/user")) return json({ id: "user-1", email: "vendor@example.com" });
    if (u.includes("/rest/v1/admin_users")) return json([]);
    if (u.includes("/rest/v1/vendors")) return json([{ id: "v1" }]);
    if (u.includes("/rest/v1/orders") && (opts.method || "GET") === "PATCH") {
      return new Response(null, { status: 204 });
    }
    if (u.includes("/rest/v1/orders") && u.includes("buyer_phone_hash")) {
      return json({ message: "column buyer_phone_hash does not exist" }, 400);
    }
    if (u.includes("/rest/v1/orders")) return json([orderRow]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-1", code: "1234" }), env });
    check("verify-delivery works before retention migration", res.status === 200, `status ${res.status}`);
  }
);

const hashedCode = "123456";
const hashedRow = { id: "order-h", vendor_id: "v1", delivery_code: await sha256(hashedCode), delivery_code_verified: false };
await withFetch(deliveryStubs({ order: hashedRow }), async () => {
  res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-h", code: hashedCode }), env });
  body = await res.json();
  check("verify-delivery accepts hashed six-digit code", res.status === 200 && body.ok === true, `status ${res.status} ${JSON.stringify(body)}`);
  check(
    "verify-delivery writes dispatch_status only (no legacy status column)",
    deliveryPatchBody?.dispatch_status === "delivered" && !("status" in (deliveryPatchBody || {})),
    JSON.stringify(deliveryPatchBody)
  );
});

await withFetch(deliveryStubs({ vendorRows: [] }), async () => {
  res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-1", code: "1234" }), env });
  check("verify-delivery blocks non-owner", res.status === 403, `status ${res.status}`);
});

await withFetch(deliveryStubs({ admin: [{ user_id: "user-1" }], vendorRows: [] }), async () => {
  res = await call("/api/verify-delivery", { method: "POST", headers: authHeaders, body: JSON.stringify({ orderId: "order-1", code: "1234" }), env });
  check("verify-delivery allows admin", res.status === 200, `status ${res.status}`);
});

// Quote
const quoteEnv = { SUPABASE_URL: "https://sb.example", SUPABASE_SERVICE_ROLE_KEY: "service" };
const quoteVendor = { id: "v1", name: "Store", delivery_fee: 500, zone: "Ado Ekiti • Campus", is_active: true };
const quoteBody = { vendorId: "v1", deliveryZone: "Ado Ekiti • Campus", courierTier: "standard", items: [{ id: "p1", qty: 2 }] };

res = await call("/api/quote", { method: "POST", body: JSON.stringify(quoteBody) });
check("quote missing secrets -> 500", res.status === 500, `status ${res.status}`);

res = await call("/api/quote", { method: "POST", body: JSON.stringify({ ...quoteBody, vendorId: "" }), env: quoteEnv });
check("quote missing vendor -> 400", res.status === 400, `status ${res.status}`);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([quoteVendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", { method: "POST", body: JSON.stringify(quoteBody), env: quoteEnv });
    body = await res.json();
    check("quote valid cart -> 200", res.status === 200 && body.ok === true, JSON.stringify(body));
    check(
      "quote totals",
      body.subtotal === 2000 && body.deliveryFee === 500 && body.platformFee === 300 && body.totalAmount === 2800,
      JSON.stringify(body)
    );
  }
);

// Regression: vendor base fee + selected speed tier, not a zone/hardcoded fee.
for (const scenario of [
  {
    name: "quote uses vendor base fee + bulk tier",
    vendorFee: 1000,
    tier: "bulk",
    expectedDelivery: 1700,
    expectedTotal: 4000
  },
  {
    name: "quote falls back to 1000 when vendor fee is null",
    vendorFee: null,
    tier: "standard",
    expectedDelivery: 1000,
    expectedTotal: 3300
  },
  {
    name: "quote respects a free vendor fee and adds express tier",
    vendorFee: 0,
    tier: "express",
    expectedDelivery: 400,
    expectedTotal: 2700
  }
]) {
  await withFetch(
    async (url) => {
      const s = String(url);
      if (s.includes("/rest/v1/vendors")) {
        return json([{ ...quoteVendor, delivery_fee: scenario.vendorFee }]);
      }
      if (s.includes("/rest/v1/products")) return json([product]);
      return json({}, 404);
    },
    async () => {
      res = await call("/api/quote", {
        method: "POST",
        body: JSON.stringify({ ...quoteBody, courierTier: scenario.tier }),
        env: quoteEnv
      });
      body = await res.json();
      check(
        scenario.name,
        res.status === 200 &&
          body.deliveryFee === scenario.expectedDelivery &&
          body.totalAmount === scenario.expectedTotal,
        JSON.stringify(body)
      );
    }
  );
}

const gpsVendor = {
  ...quoteVendor,
  latitude: 7.6211,
  longitude: 5.2214,
  max_delivery_radius_km: 15
};

for (const scenario of [
  {
    name: "GPS quote charges the 2 km base fee at the pickup point",
    buyerLat: 7.6211,
    buyerLng: 5.2214,
    expectedDelivery: 650,
    expectedTotal: 2950,
    expectedDistance: 0
  },
  {
    name: "GPS quote rounds road distance fee up to the nearest 50 naira",
    buyerLat: 7.6391,
    buyerLng: 5.2214,
    expectedDelivery: 750,
    expectedTotal: 3050
  }
]) {
  await withFetch(
    async (url) => {
      const s = String(url);
      if (s.includes("/rest/v1/vendors")) return json([gpsVendor]);
      if (s.includes("/rest/v1/products")) return json([product]);
      return json({}, 404);
    },
    async () => {
      res = await call("/api/quote", {
        method: "POST",
        body: JSON.stringify({
          ...quoteBody,
          deliveryLatitude: scenario.buyerLat,
          deliveryLongitude: scenario.buyerLng
        }),
        env: quoteEnv
      });
      body = await res.json();
      check(
        scenario.name,
        res.status === 200 &&
          body.deliveryFee === scenario.expectedDelivery &&
          body.totalAmount === scenario.expectedTotal &&
          body.deliveryPricingSource === "gps" &&
          body.deliveryFeeBreakdown?.source === "gps",
        JSON.stringify(body)
      );
      if (scenario.expectedDistance !== undefined) {
        check(
          "GPS quote reports straight-line distance",
          body.deliveryDistanceKm === scenario.expectedDistance,
          JSON.stringify(body)
        );
      }
    }
  );
}

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([gpsVendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", {
      method: "POST",
      body: JSON.stringify({
        ...quoteBody,
        deliveryLatitude: 7.8211,
        deliveryLongitude: 5.2214
      }),
      env: quoteEnv
    });
    body = await res.json();
    check(
      "GPS quote rejects addresses outside the vendor radius",
      res.status === 400 && /radius/i.test(body.error || ""),
      `status ${res.status} ${JSON.stringify(body)}`
    );

    res = await call("/api/quote", {
      method: "POST",
      body: JSON.stringify(quoteBody),
      env: quoteEnv
    });
    body = await res.json();
    check(
      "GPS quote resolves a known delivery address without GPS",
      res.status === 200 &&
        body.deliveryFee === 650 &&
        body.deliveryPricingSource === "gps",
      `status ${res.status} ${JSON.stringify(body)}`
    );

    res = await call("/api/quote", {
      method: "POST",
      body: JSON.stringify({
        ...quoteBody,
        deliveryZone: "Unknown Area",
        deliveryAddress: "Somewhere not in Ado Ekiti"
      }),
      env: quoteEnv
    });
    body = await res.json();
    check(
      "GPS quote requires resolvable location without GPS",
      res.status === 400 && /location/i.test(body.error || ""),
      `status ${res.status} ${JSON.stringify(body)}`
    );

    res = await call("/api/quote", {
      method: "POST",
      body: JSON.stringify({ ...quoteBody, deliveryLatitude: 7.6211, deliveryLongitude: 999 }),
      env: quoteEnv
    });
    check("GPS quote rejects invalid coordinates", res.status === 400, `status ${res.status}`);
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([quoteVendor]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", {
      method: "POST",
      body: JSON.stringify({
        ...quoteBody,
        deliveryLatitude: 7.6211,
        deliveryLongitude: 5.2214
      }),
      env: quoteEnv
    });
    body = await res.json();
    check(
      "quote keeps base-fee fallback when vendor has no coordinates",
      res.status === 200 &&
        body.deliveryFee === 500 &&
        body.deliveryPricingSource === "vendor_base_fallback" &&
        body.deliveryDistanceKm === null,
      JSON.stringify(body)
    );
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([{ ...quoteVendor, is_active: false }]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", { method: "POST", body: JSON.stringify(quoteBody), env: quoteEnv });
    check("quote inactive vendor -> 400", res.status === 400, `status ${res.status}`);
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([{ ...quoteVendor, is_accepting_orders: false }]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", { method: "POST", body: JSON.stringify(quoteBody), env: quoteEnv });
    body = await res.json();
    check(
      "quote manually closed vendor -> 400",
      res.status === 400 && /closed/i.test(body.error || ""),
      `status ${res.status} ${JSON.stringify(body)}`
    );
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([{ ...quoteVendor, working_days: [] }]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/quote", { method: "POST", body: JSON.stringify(quoteBody), env: quoteEnv });
    body = await res.json();
    check(
      "quote closed working days -> 400",
      res.status === 400 && /closed/i.test(body.error || ""),
      `status ${res.status} ${JSON.stringify(body)}`
    );
  }
);

await withFetch(
  async (url) => {
    const s = String(url);
    if (s.includes("/rest/v1/vendors")) return json([{ ...vendor, is_accepting_orders: false }]);
    if (s.includes("/rest/v1/products")) return json([product]);
    return json({}, 404);
  },
  async () => {
    res = await call("/api/checkout", { method: "POST", body: JSON.stringify(basePayload), env });
    body = await res.json();
    check(
      "checkout closed vendor -> 400 before payment",
      res.status === 400 && /closed/i.test(body.error || ""),
      `status ${res.status} ${JSON.stringify(body)}`
    );
  }
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
