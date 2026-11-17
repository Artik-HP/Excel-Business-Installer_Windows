FROM node:24-alpine
WORKDIR /opt/license-manager
COPY engine.mjs server.mjs ./
COPY web ./web
USER node
EXPOSE 17843
CMD ["node", "server.mjs"]
