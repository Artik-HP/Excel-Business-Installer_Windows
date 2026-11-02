FROM node:24-alpine
WORKDIR /opt/license-manager
COPY server/license-manager ./
USER node
EXPOSE 17843
CMD ["node", "server.mjs"]
