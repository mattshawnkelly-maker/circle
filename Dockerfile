# Optional: run in Docker instead of installing Node.
#   docker build -t people-graph .
#   docker run -d --name people-graph -p 127.0.0.1:8430:8430 -v people-data:/data people-graph
# Inside the container it must listen on 0.0.0.0 (PG_ALLOW_OPEN=1 allows that
# without a password). The -p 127.0.0.1:8430:8430 mapping is what keeps it on
# this computer — set a password in Settings before mapping it any wider.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs reset-password.mjs ./
COPY lib ./lib
COPY public ./public
ENV PG_DATA=/data HOST=0.0.0.0 PORT=8430 PG_ALLOW_OPEN=1
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8430
USER node
CMD ["node", "server.mjs"]
