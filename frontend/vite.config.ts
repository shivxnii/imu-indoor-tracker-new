import { defineConfig, loadEnv, Plugin } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import fs from "node:fs";
import path from "node:path";
import { attachRelay } from "./server/relay";

// Reads optional settings from ../.env (see .env.example).
// HTTPS: if ../certs/key.pem and ../certs/cert.pem exist (made by scripts/make-cert.ps1 with mkcert) they are used, so the phone can TRUST the certificate.
// Otherwise a self-signed certificate is generated each start (the phone must press Advanced -> Proceed once).
const relay = (): Plugin => ({
  name: "phone-laptop-relay",
  configureServer(s) { attachRelay(s.httpServer as never, (m) => s.config.logger.info("  [relay] " + m)); },
  configurePreviewServer(s) { attachRelay(s.httpServer as never, (m) => s.config.logger.info("  [relay] " + m)); }
});

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, "..", "");
  const keyF = path.resolve(__dirname, "../certs/key.pem"), certF = path.resolve(__dirname, "../certs/cert.pem");
  const haveCert = fs.existsSync(keyF) && fs.existsSync(certF) && env.HTTPS !== "0";
  const https = command === "serve" && env.HTTPS !== "0";
  const tls = haveCert ? { key: fs.readFileSync(keyF), cert: fs.readFileSync(certF) } : undefined;
  return {
    base: env.BASE || "/",
    envDir: "..",
    plugins: [react(), relay(), ...(https && !haveCert ? [basicSsl()] : [])],
    server: { host: true, port: Number(env.PORT || 5173), allowedHosts: true, https: tls },
    preview: { host: true, port: Number(env.PORT || 4173), allowedHosts: true, https: tls }
  };
});
