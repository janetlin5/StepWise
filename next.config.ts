import type { NextConfig } from "next";
import { deploymentMode, serverSupabaseConfig } from "./src/lib/deploymentIsolation";

const isDevelopment = process.env.NODE_ENV === "development";
const mode = deploymentMode(process.env);
const config = mode === "local" && !process.env.NEXT_PUBLIC_SUPABASE_URL
  ? null : serverSupabaseConfig(mode, process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY);
const connectSrc = config
  ? `connect-src 'self' ${config.url} ${config.url.replace(/^http/, "ws")}`
  : "connect-src 'self'";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_STEPWISE_DEPLOYMENT: mode },
  devIndicators: {
    position: "top-right",
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Allow same-origin embedding only. Use CSP frame-ancestors if
          // specific external embed origins need to be allowed in future.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          // Content-Security-Policy: defense-in-depth for model-generated
          // output. Kept Next-compatible: Next.js needs 'unsafe-inline'
          // for scripts/styles (and 'unsafe-eval' in dev). The binding parts
          // are object-src, base-uri, frame-ancestors, and a connect-src
          // that only allows the app itself plus Supabase (realtime uses
          // wss). Fonts are self-hosted via next/font; images are same-origin
          // or client data/blob URLs. If a new third-party embed is ever
          // added, its origin must be allow-listed here first.
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              connectSrc,
              "frame-ancestors 'self'",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              ...(isDevelopment ? [] : ["upgrade-insecure-requests"]),
            ].join("; "),
          },
        ],
      },
      { source: "/auth/recovery", headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "no-store" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ] },
    ];
  },
};

export default nextConfig;
