# The full image already has the openssl that Prisma's migration engine needs.
FROM node:24-bookworm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# prisma.config.js needs a URL to load; generate never connects to it.
RUN DATABASE_URL=postgresql://build@db/build npm run build
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npm", "run", "start:hosted"]
