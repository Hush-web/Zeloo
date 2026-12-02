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

async function requireAuthUser(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: "Missing bearer token" };
  }

  const token = match[1].trim();
  const apiKey = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !apiKey) {
    console.error("Missing Supabase configuration in Worker env");
    return { ok: false, status: 500, error: "Authentication service misconfigured" };
  }

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    return { ok: false, status: 401, error: "Invalid or expired session token" };
  }

  const user = await res.json();
  if (!user?.id) {
    return { ok: false, status: 401, error: "Invalid user session" };
  }

  return { ok: true, user };
}

function isValidReference(ref) {
  return typeof ref === "string" && /^[A-Za-z0-9_-]{6,120}$/.test(ref.trim());
}

function isValidAccountNumber(acct) {
  return typeof acct === "string" && /^\d{10}$/.test(acct.trim());
}

function isValidBankCode(code) {
  return typeof code === "string" && /^[A-Za-z0-9_-]{2,20}$/.test(code.trim());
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

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse(request, { status: "ok" });
    }

    // 1. Verify Paystack Payment Reference (Authenticated)
    if (url.pathname === "/api/verify-payment" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { verified: false, error: auth.error }, auth.status);
      }

      try {
        const body = await request.json();
        const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
        const expectedAmountNaira = body?.expectedAmountNaira;

        if (!isValidReference(reference)) {
          return jsonResponse(request, { verified: false, error: "Invalid payment reference" }, 400);
        }

        if (
          expectedAmountNaira !== undefined &&
          (!Number.isFinite(Number(expectedAmountNaira)) || Number(expectedAmountNaira) <= 0)
        ) {
          return jsonResponse(request, { verified: false, error: "Invalid expected amount" }, 400);
        }

        const psRes = await fetch(
          `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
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

    // 2. Create Paystack Subaccount for Vendor Payout Splits (Authenticated)
    if (url.pathname === "/api/create-subaccount" && request.method === "POST") {
      const auth = await requireAuthUser(request, env);
      if (!auth.ok) {
        return jsonResponse(request, { error: auth.error }, auth.status);
      }

      try {
        const body = await request.json();
        const businessName = typeof body?.businessName === "string" ? body.businessName.trim() : "";
        const bankCode = typeof body?.bankCode === "string" ? body.bankCode.trim() : "";
        const accountNumber = typeof body?.accountNumber === "string" ? body.accountNumber.trim() : "";
        const percentageCharge = body?.percentageCharge;

        if (businessName.length < 2 || businessName.length > 120 || !isValidBankCode(bankCode) || !isValidAccountNumber(accountNumber)) {
          return jsonResponse(request, { error: "Invalid business name, bank code, or 10-digit account number" }, 400);
        }

        const charge =
          typeof percentageCharge === "number" && Number.isFinite(percentageCharge) && percentageCharge >= 0 && percentageCharge <= 50
            ? percentageCharge
            : 10;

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
            percentage_charge: charge
          })
        });

        const psData = await psRes.json();
        if (!psRes.ok || !psData?.status || !psData?.data?.subaccount_code) {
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
