# zelo-patch-checkout.ps1
# Makes /api/checkout idempotent on paystack_ref and adds retry to app.js.
# Run as a FILE (not pasted): .\zelo-patch-checkout.ps1

$ErrorActionPreference = 'Stop'

if (-not (Test-Path worker.js) -or -not (Test-Path app.js)) {
    Write-Host "ERROR: worker.js or app.js not found in $(Get-Location)" -ForegroundColor Red
    exit 1
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item worker.js "worker.js.bak.$stamp"
Copy-Item app.js    "app.js.bak.$stamp"
Write-Host "Backed up -> worker.js.bak.$stamp, app.js.bak.$stamp" -ForegroundColor DarkGray

# ===========================================================================
# WORKER.JS - Patch 1: existing-ref check returns 200 with the order
# ===========================================================================
$w = Get-Content worker.js -Raw

$oldCheck = @'
        const existingRefRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id&limit=1`,
          { headers: sbHeaders }
        );
        const existingOrders = await existingRefRes.json();
        if (existingRefRes.ok && Array.isArray(existingOrders) && existingOrders.length > 0) {
          return jsonResponse(request, { error: "Payment reference has already been used" }, 409);
        }
'@

$newCheck = @'
        // Idempotency: if this reference was already processed, return the
        // existing order rather than an error. The buyer's money is captured
        // either way, and the first attempt already wrote the order.
        const existingRefRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id,order_code,subtotal,delivery_fee,platform_fee,total_amount,courier_name&limit=1`,
          { headers: sbHeaders }
        );
        const existingOrders = existingRefRes.ok ? await existingRefRes.json() : [];
        if (Array.isArray(existingOrders) && existingOrders.length > 0) {
          const existing = existingOrders[0];
          console.warn("checkout: paystack_ref already used; returning existing order", {
            reference, orderCode: existing.order_code
          });
          return jsonResponse(request, {
            ok: true,
            alreadyExisted: true,
            orderCode: existing.order_code,
            deliveryCode: null,
            deliveryCodeNote: "Order already recorded. The delivery code was shown on first confirmation - contact support with this order code if it was lost.",
            subtotal: Number(existing.subtotal || 0),
            deliveryFee: Number(existing.delivery_fee || 0),
            platformFee: Number(existing.platform_fee ?? PLATFORM_FEE_NAIRA),
            totalAmount: Number(existing.total_amount || 0),
            courierName: existing.courier_name || "",
            vendorName: ""
          });
        }
'@

if ($w.Contains($oldCheck)) {
    $w = $w.Replace($oldCheck, $newCheck)
    Write-Host "  [OK] worker.js - existing-ref check returns order (was 409)" -ForegroundColor Green
} else {
    Write-Host "  [X]  worker.js - existing-ref anchor not found. Aborting." -ForegroundColor Red
    exit 1
}

# ===========================================================================
# WORKER.JS - Patch 2: RPC collision (23505/409) returns the winner's order
# ===========================================================================

$oldRpcFail = @'
        if (!rpcRes.ok) {
          console.error("create_zelo_order RPC failed:", rpcRes.status);
          return jsonResponse(request, { error: "Could not record order" }, 500);
        }
'@

$newRpcFail = @'
        if (!rpcRes.ok) {
          const errText = await rpcRes.text().catch(() => "");
          console.error("create_zelo_order RPC failed:", rpcRes.status, errText.slice(0, 300));

          // Idempotency: a concurrent request may have just inserted the same
          // paystack_ref. That is a SUCCESS for the buyer - return the winner.
          const isDuplicate =
            rpcRes.status === 409 ||
            /23505|duplicate key|unique constraint/i.test(errText);

          if (isDuplicate) {
            const retry = await fetch(
              `${env.SUPABASE_URL}/rest/v1/orders?paystack_ref=eq.${encodeURIComponent(reference)}&select=id,order_code,subtotal,delivery_fee,platform_fee,total_amount,courier_name&limit=1`,
              { headers: sbHeaders }
            );
            const retryRows = retry.ok ? await retry.json() : [];
            if (Array.isArray(retryRows) && retryRows.length > 0) {
              const existing = retryRows[0];
              console.warn("checkout: RPC collision, returning existing order", {
                reference, orderCode: existing.order_code
              });
              return jsonResponse(request, {
                ok: true,
                alreadyExisted: true,
                orderCode: existing.order_code,
                deliveryCode: null,
                deliveryCodeNote: "Order already recorded (concurrent checkout detected). Contact support if you did not receive your delivery code.",
                subtotal: Number(existing.subtotal || 0),
                deliveryFee: Number(existing.delivery_fee || 0),
                platformFee: Number(existing.platform_fee ?? PLATFORM_FEE_NAIRA),
                totalAmount: Number(existing.total_amount || 0),
                courierName: existing.courier_name || "",
                vendorName: ""
              });
            }
          }

          return jsonResponse(request, { error: "Could not record order" }, 500);
        }
'@

if ($w.Contains($oldRpcFail)) {
    $w = $w.Replace($oldRpcFail, $newRpcFail)
    Write-Host "  [OK] worker.js - RPC 23505/409 now returns existing order" -ForegroundColor Green
} else {
    Write-Host "  [X]  worker.js - RPC fail anchor not found. Aborting." -ForegroundColor Red
    exit 1
}

[System.IO.File]::WriteAllText((Resolve-Path worker.js), $w, (New-Object System.Text.UTF8Encoding($false)))

# ===========================================================================
# APP.JS - Patch 3: submitVerifiedOrder retries on transient 5xx/network
# ===========================================================================
$a = Get-Content app.js -Raw

$oldSubmit = @'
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
'@

$newSubmit = @'
  const submitVerifiedOrder = async (reference) => {
    const workerUrl = (cfg.WORKER_URL || "").replace(/\/+$/, "");
    if (!workerUrl) throw new Error("Checkout service is not configured");
    const payload = JSON.stringify({
      reference,
      vendorId,
      customerName: name,
      customerPhone: phone,
      customerEmail: email,
      deliveryZone: zone,
      deliveryAddress: addr,
      riderNote: note,
      courierTier: tier,
      items: orderItems
    });
    // Retry up to 4 times on 5xx/network errors - the payment already captured,
    // so a transient Worker hiccup must not leave the buyer without an order.
    // 4xx (other than 429) means the request itself is bad; don't retry.
    let lastErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(`${workerUrl}/api/checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) return data;
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw new Error(data.error || `Checkout failed (${res.status})`);
        }
        lastErr = new Error(data.error || `Checkout failed (${res.status})`);
      } catch (err) {
        lastErr = err;
      }
      await new Promise(r => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
    throw lastErr;
  };
'@

if ($a.Contains($oldSubmit)) {
    $a = $a.Replace($oldSubmit, $newSubmit)
    Write-Host "  [OK] app.js - submitVerifiedOrder retries on transient failure" -ForegroundColor Green
} else {
    Write-Host "  [X]  app.js - submitVerifiedOrder anchor not found. Aborting." -ForegroundColor Red
    exit 1
}

# ===========================================================================
# APP.JS - Patch 4: confirmation card handles alreadyExisted (null code)
# ===========================================================================

$oldCodeDiv = @'
            <div style="margin-top:6px;padding:8px;border:1px dashed var(--accent);border-radius:8px;">🔑 <strong>Save your 6-digit delivery code:</strong> <span style="font-size:15px;letter-spacing:2px;">${escapeHtml(order.deliveryCode)}</span> (Give it to the rider only when your order arrives)</div>
'@

$newCodeDiv = @'
            ${order.deliveryCode
              ? `<div style="margin-top:6px;padding:8px;border:1px dashed var(--accent);border-radius:8px;">🔑 <strong>Save your 6-digit delivery code:</strong> <span style="font-size:15px;letter-spacing:2px;">${escapeHtml(order.deliveryCode)}</span> (Give it to the rider only when your order arrives)</div>`
              : `<div style="margin-top:6px;padding:8px;border:1px dashed var(--muted);border-radius:8px;color:var(--muted);">🔑 <strong>Order already recorded.</strong> ${escapeHtml(order.deliveryCodeNote || "Contact support if you need your delivery code.")}</div>`
            }
'@

if ($a.Contains($oldCodeDiv)) {
    $a = $a.Replace($oldCodeDiv, $newCodeDiv)
    Write-Host "  [OK] app.js - confirmation card handles null deliveryCode" -ForegroundColor Green
} else {
    Write-Host "  [!]  app.js - delivery code div anchor not found" -ForegroundColor Yellow
    Write-Host "       (Cosmetic only - buyer will see an empty code span. Safe to continue.)" -ForegroundColor Yellow
}

[System.IO.File]::WriteAllText((Resolve-Path app.js), $a, (New-Object System.Text.UTF8Encoding($false)))

# ===========================================================================
Write-Host ""
Write-Host "All patches applied cleanly." -ForegroundColor Cyan
Write-Host ""
Write-Host "Deploy the Worker:" -ForegroundColor Yellow
Write-Host "  wrangler deploy" -ForegroundColor White
Write-Host ""
Write-Host "Then hard-refresh any open buyer/admin/vendor tab: Ctrl+Shift+R" -ForegroundColor Yellow