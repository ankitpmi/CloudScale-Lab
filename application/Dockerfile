
# Stage 1: Build application
FROM node:22-alpine AS builder

WORKDIR /app

RUN corepack enable

# Copy dependency configuration
COPY package.json yarn.lock .yarnrc.yml ./

# Install dependencies
RUN yarn install --immutable

# Copy source files
COPY tsconfig.json ./
COPY src ./src

# Compile TypeScript
RUN yarn build


# Stage 2: Runtime
FROM node:22-alpine AS production

WORKDIR /app

ENV NODE_ENV=production

# Copy dependencies from builder
COPY --from=builder /app/node_modules ./node_modules

# Copy package configuration
COPY package.json ./

# Copy compiled application
COPY --from=builder /app/dist ./dist

EXPOSE 3000

CMD ["node", "dist/server.js"]
