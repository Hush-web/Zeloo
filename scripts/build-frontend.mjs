import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || ".");
const outFile = process.argv[3] || "frontend-worker.mjs";

const entries = [
  ["/", "index.html", "text/html; charset=utf-8"],
  ["/index.html", "index.html", "text/html; charset=utf-8"],
  ["/vendor.html", "vendor.html", "text/html; charset=utf-8"],
  ["/admin.html", "admin.html", "text/html; charset=utf-8"],
  ["/config.js", "config.js", "application/javascript; charset=utf-8"],
  ["/ui.css", "ui.css", "text/css; charset=utf-8"],
  ["/ui.js", "ui.js", "application/javascript; charset=utf-8"],
  ["/app.js", "app.js", "application/javascript; charset=utf-8"],
  ["/vendor.js", "vendor.js", "application/javascript; charset=utf-8"],
  ["/admin.js", "admin.js", "application/javascript; charset=utf-8"]
];

const files = {};
for (const [route, file, type] of entries) {
  if (files[route]) continue;
  const full = path.join(root, file);
  const b64 = fs.readFileSync(full).toString("base64");
  files[route] = { type, b64 };
}

const script = `const FILES = ${JSON.stringify(files, null, 2)};

function bytesFromBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export default {
  async fetch(request) {
    const method = request.method;
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" }
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }

    const clientRoute = new RegExp("^/(track|store)/([^/]+)/?$").exec(url.pathname);
    const isClientRoute = url.pathname === "/" || Boolean(clientRoute && !clientRoute[2].includes("."));
    const file = FILES[url.pathname] || (isClientRoute ? FILES["/index.html"] : null);
    if (!file) {
      return new Response("Not Found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }

    const headers = {
      "Content-Type": file.type,
      "Cache-Control": url.pathname === "/config.js" ? "no-cache" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    };

    if (method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(bytesFromBase64(file.b64), { status: 200, headers });
  }
};
`;

fs.writeFileSync(outFile, script);
console.log(`Wrote ${outFile} (${(Buffer.byteLength(script) / 1024).toFixed(1)} KiB) from ${root}`);
