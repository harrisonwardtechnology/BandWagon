import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  async redirects() {
    return [
      // Password managers open this well-known address to help people update
      // their sign-in. BandWagon has no passwords, so it goes to the page where
      // passkeys and sign-in security are managed. Temporary (302/307) per the spec.
      { source: "/.well-known/change-password", destination: "/app/settings/security", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }
        ]
      },
      {
        // The driver's ride pass scanner is the only page that may use the camera.
        source: "/app/rides/scan",
        headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" }]
      },
      {
        // Icons and brand files rarely change; let browsers and Cloudflare keep them for a week.
        source: "/:dir(icons|brand)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }]
      }
    ];
  }
};

export default nextConfig;
