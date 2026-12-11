# 외부 게임 예시. 서버(ARM64)에서 그대로 빌드되므로 --platform 을 고정하지 않는다.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public public
# /data 는 noltr.json 의 data. 재배포해도 남는 폴더다.
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=3000 DATA_DIR=/data
EXPOSE 3000
CMD ["node", "server.js"]
