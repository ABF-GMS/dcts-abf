import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Required for the Docker production stage — bundles the server into
  // .next/standalone so the image only needs `node server.js`
  output: "standalone",
}

export default nextConfig
