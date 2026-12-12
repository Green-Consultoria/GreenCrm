# Uma imagem para os dois serviços. Web: CMD padrão. Worker: comando "node dist/worker.js".
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build

# O pacote do esbuild já inclui as dependências: a imagem final não tem node_modules.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY --from=build /app/supabase/migrations ./supabase/migrations
USER node
EXPOSE 3000
CMD ["node", "dist/api.js"]
