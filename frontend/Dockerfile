FROM node:18-alpine

WORKDIR /app

# Copy package files and install dependencies. The lockfile is committed so
# image builds and CI resolve the same tree (npm ci fails fast on drift).
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Copy application code
COPY . .

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]