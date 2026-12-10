# Stage 1: build the page (Vite bundles index.html + src/ into static files in /app/dist)
FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./

# --ignore-scripts: no dependency's install script (pre/post-install) runs during the build,
# the way hijacked npm packages usually attack. None of ours needs one: the only package that
# declares a script is fsevents, macOS-only and not even installed on Linux.
RUN npm ci --ignore-scripts

COPY . .

# Empty on purpose: the app calls relative /api paths and the ALB routes them to the backend
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build

# Stage 2: serve the static build. nginx-unprivileged runs as uid 101 on port 8080 and writes
# only to /tmp, so it works with the pod's runAsNonRoot + readOnlyRootFilesystem + drop ALL.
# Mainline (1.31), not stable (1.30): nginx recommends mainline, it gets fixes first, and
# stable 1.30.6 carried 4 critical CVEs with no rebuilt image (Dec 2026). nginx comes from
# nginx.org's repo, so the apk upgrade below cannot patch nginx itself, only Alpine packages.
FROM nginxinc/nginx-unprivileged:1.31-alpine

# Pull in Alpine security fixes released since the image was last rebuilt (Trivy gate in CI)
USER root
RUN apk upgrade --no-cache
USER 101

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
