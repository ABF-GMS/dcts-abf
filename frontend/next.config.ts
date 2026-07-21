import type { NextConfig } from "next"
import createNextIntlPlugin from "next-intl/plugin"

const withNextIntl = createNextIntlPlugin("./i18n/request.ts")

const nextConfig: NextConfig = {
  // Required for the Docker production stage — bundles the server into
  // .next/standalone so the image only needs `node server.js`
  output: "standalone",
}

export default withNextIntl(nextConfig)
