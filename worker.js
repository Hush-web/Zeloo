const ALLOWED_ORIGINS = new Set([
  "https://zellong.workers.dev",
  "https://zeloo.zellong.workers.dev"
]);

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...getCorsHeaders(request)
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request)
      });
    }

    const url = new URL(request.url);

    // 1. Verify Paystack Payment Reference
    if (url.pathname === "/api/verify-payment" && request.method === "POST") {
      try {
        const { reference, expectedAmountNaira } = await request.json();
        if (!reference || typeof reference !== "string") {
          return jsonResponse(request, { verified: false, error: "Invalid payment reference" }, 400);
        }

        const psRes = await fetch(
          `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference.trim())}`,
          {
            headers: {
              Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
              "Content-Type": "application/json"
            }
          }
        );

        const psData = await psRes.json();
        const tx = psData?.data;

        if (!psRes.ok || !psData?.status || tx?.status !== "success") {
          return jsonResponse(request, { verified: false, error: "Payment not verified" }, 400);
        }

        const paidNaira = Math.round((tx.amount || 0) / 100);
        if (expectedAmountNaira !== undefined && paidNaira < Number(expectedAmountNaira)) {
          return jsonResponse(request, {
            verified: false,
            error: "Paid amount does not match expected total"
          }, 400);
        }

        return jsonResponse(request, {
          verified: true,
          reference: tx.reference,
          amountNaira: paidNaira,
          paidAt: tx.paid_at
        });
      } catch (err) {
        console.error("verify-payment error:", err);
        return jsonResponse(request, { verified: false, error: "Verification service unavailable" }, 502);
      }
    }

    // 2. Create Paystack Subaccount for Vendor Payout Splits
    if (url.pathname === "/api/create-subaccount" && request.method === "POST") {
      try {
        const { businessName, bankCode, accountNumber, percentageCharge } = await request.json();
        if (!businessName || !bankCode || !accountNumber) {
          return jsonResponse(request, { error: "Missing required bank or business fields" }, 400);
        }

        const psRes = await fetch("https://api.paystack.co/subaccount", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            business_name: String(businessName).trim(),
            settlement_bank: String(bankCode).trim(),
            account_number: String(accountNumber).trim(),
            percentage_charge: typeof percentageCharge === "number" ? percentageCharge : 10
          })
        });

        const psData = await psRes.json();
        if (!psRes.ok || !psData?.status) {
          return jsonResponse(request, { error: "Could not create payout subaccount" }, 400);
        }

        return jsonResponse(request, {
          subaccountCode: psData.data.subaccount_code,
          settlementBank: psData.data.settlement_bank,
          accountNumber: psData.data.account_number
        });
      } catch (err) {
        console.error("create-subaccount error:", err);
        return jsonResponse(request, { error: "Payout service unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse(request, { status: "ok" });
    }

    return jsonResponse(request, { error: "Not found" }, 404);
  },

  // Scheduled cron runs every hour if configured in wrangler.toml
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPiiRedaction(env));
  }
};

async function runPiiRedaction(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing Supabase worker secrets for PII redaction");
    return { ok: false };
  }

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/redact_delivered_order_pii`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json"
    },
    body: "{}"
  });

  if (!res.ok) {
    console.error("PII redaction RPC failed with status:", res.status);
    return { ok: false };
  }

  const redactedRows = await res.json();
  return { ok: true, redactedRows };
}
