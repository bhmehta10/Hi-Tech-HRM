import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["nodemailer"],
  // Onboarding documents: photos and PDFs, checked again in src/lib/domain/onboarding.ts.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
  // Some eSSL firmware calls the .aspx paths used by the vendor's own server.
  async rewrites() {
    return [
      { source: "/iclock/cdata.aspx", destination: "/iclock/cdata" },
      { source: "/iclock/getrequest.aspx", destination: "/iclock/getrequest" },
      { source: "/iclock/devicecmd.aspx", destination: "/iclock/devicecmd" },
    ];
  },
};

export default nextConfig;
