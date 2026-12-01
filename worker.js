const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS }
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // 1. Verify Paystack Payment Reference
    if (url.pathname === "/api/verify-payment" && request.method === "POST") {
      try {
        const { reference, expectedAmountNaira } = await request.json();
        if (!reference) {
          return jsonResponse({ verified: false, error: "Missing payment reference" }, 400);
        }

        const psRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
          headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
            "Content-Type": "application/json"
          }
        });

        const psData = await psRes.json();
        const tx = psData?.data;

        if (!psRes.ok || !psData.status || tx?.status !== "success") {
          return jsonResponse({ verified: false, error: "Transaction not successful on Paystack" }, 400);
        }

        const paidNaira = Math.round((tx.amount || 0) / 100);
        if (expectedAmountNaira && paidNaira < Number(expectedAmountNaira)) {
          return jsonResponse({
            verified: false,
            error: `Amount mismatch: expected ₦${expectedAmountNaira}, paid ₦${paidNaira}`
          }, 400);
        }

        return jsonResponse({
          verified: true,
          reference: tx.reference,
          amountNaira: paidNaira,
          paidAt: tx.paid_at
        });
      } catch (err) {
        return jsonResponse({ verified: false, error: err.message }, 500);
      }
    }

    // 2. Create Paystack Subaccount for Vendor Payout Splits
    if (url.pathname === "/api/create-subaccount" && request.method === "POST") {
      try {
        const { businessName, bankCode, accountNumber, percentageCharge } = await request.json();
        if (!businessName || !bankCode || !accountNumber) {
          return jsonResponse({ error: "businessName, bankCode, and accountNumber are required" }, 400);
        }

        const psRes = await fetch("https://api.paystack.co/subaccount", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            business_name: businessName,
            settlement_bank: bankCode,
            account_number: accountNumber,
            percentage_charge: typeof percentageCharge === "number" ? percentageCharge : 10
          })
        });

        const psData = await psRes.json();
        if (!psRes.ok || !psData.status) {
          return jsonResponse({ error: psData.message || "Failed to create Paystack subaccount" }, 400);
        }

        return jsonResponse({
          subaccountCode: psData.data.subaccount_code,
          settlementBank: psData.data.settlement_bank,
          accountNumber: psData.data.account_number
        });
      } catch (err) {
        return jsonResponse({ error: err.message }, 500);
      }
    }

    // 3. Trigger 24h Post-Delivery PII Redaction RPC in Supabase
    if (url.pathname === "/api/redact-pii" && request.method === "POST") {
      const result = await runPiiRedaction(env);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    return jsonResponse({ status: "Zelo Worker online" });
  },

  // Scheduled cron runs every hour if configured in wrangler.toml
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPiiRedaction(env));
  }
};

async function runPiiRedaction(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, error: "Missing Supabase worker secrets" };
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

  const redactedRows = await res.json();
  if (!res.ok) {
    return { ok: false, error: redactedRows };
  }
  return { ok: true, redactedRows };
}


