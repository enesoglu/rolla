FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS tooling
COPY . .

FROM tooling AS builder
ENV NEXT_TELEMETRY_DISABLED=1
ENV ROLLA_STANDALONE=1
# Only build-time placeholders; production secrets are injected at runtime.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/rolla \
    AUTH_SECRET=build-only-placeholder \
    AUTH_GOOGLE_ID=build-only-placeholder \
    AUTH_GOOGLE_SECRET=build-only-placeholder \
    npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN groupadd --system nextjs && useradd --system --gid nextjs nextjs
COPY --from=builder --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
