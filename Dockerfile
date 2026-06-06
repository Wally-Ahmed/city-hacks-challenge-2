# Next.js 16 (App Router) — self-hosted via `next start`. Multi-stage build.
# Build:  npm ci -> next build ; Run: next start (reads runtime env / Fly secrets).
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# --- all deps (for the build) ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# --- build the app ---
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
RUN npm run build

# --- production deps only (lean runtime) ---
FROM base AS proddeps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# --- runtime image ---
FROM base AS run
ENV NODE_ENV=production
ENV PORT=3000
ENV NEXT_TELEMETRY_DISABLED=1
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.ts ./next.config.ts
USER nextjs
EXPOSE 3000
CMD ["./node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
