import { readFileSync } from "node:fs";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";
import { contentSecurityPolicy } from "#contracts/content-security-policy/content-security-policy.ts";
import { thirdPartyLicenses } from "#packaging/third-party-licenses.ts";

const packageMetadata = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
) as { readonly version: string };

const securityPolicy: Plugin = {
  name: "rebase:security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content: contentSecurityPolicy("ws:"),
      },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  base: "./",
  define: {
    "import.meta.env.REBASE_PRODUCT_VERSION": JSON.stringify(
      process.env.REBASE_PRODUCT_VERSION ??
        process.env.RELEASE_VERSION ??
        packageMetadata.version,
    ),
  },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    thirdPartyLicenses(),
    securityPolicy,
  ],
  build: {
    outDir: "dist/web",
  },
});
