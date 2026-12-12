/** @type {import("next").NextConfig} */
const nextConfig = {
  ...(process.env.ROLLA_STANDALONE === "1" ? { output: "standalone" } : {}),
};

export default nextConfig;
