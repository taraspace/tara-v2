import type { NextConfig } from "next";

const config: NextConfig = {
  // The preview is opened from the machine's own address, not from localhost.
  allowedDevOrigins: ["*.e2b.app"],
  devIndicators: false,
};

export default config;
