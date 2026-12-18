import type { NextConfig } from "next";

const scriptSrc = [
  "'self'",
  "'unsafe-inline'",
  process.env.NODE_ENV === "development" ? "'unsafe-eval'" : "",
  "https://t1.daumcdn.net",
  "https://*.portone.io",
]
  .filter(Boolean)
  .join(" ");

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self' https://*.supabase.co",
  `script-src ${scriptSrc}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.unsplash.com https://*.supabase.co https://t1.daumcdn.net https://postcode.map.daum.net",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.portone.io https://t1.daumcdn.net",
  "frame-src 'self' https://t1.daumcdn.net https://postcode.map.daum.net https://maps.google.com https://www.google.com https://*.portone.io",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "**.supabase.co" },
    ],
  },
  async redirects() {
    return [
      ...[
        ["basalt-coaster-set", "6f1c2a10-0000-4000-8000-000000000001"],
        ["tinkercad-maker-kit", "6f1c2a10-0000-4000-8000-000000000002"],
        ["local-wood-brooch", "6f1c2a10-0000-4000-8000-000000000003"],
      ].map(([slug, id]) => ({
        source: `/store/${slug}`,
        destination: `/store/${id}`,
        permanent: true,
      })),
      { source: "/store/cart", destination: "/checkout", permanent: true },
      { source: "/store/checkout", destination: "/checkout", permanent: true },
    ];
  },
};

export default nextConfig;
