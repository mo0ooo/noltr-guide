// 의존성 없는 아주 작은 서버. 0.0.0.0:PORT 에서 듣고, 방문 수를 /data 에 저장한다.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const port = Number(process.env.PORT ?? 3000);
const dataFile = join(process.env.DATA_DIR ?? ".", "visits.json");
const html = readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
let visits = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8")).visits : 0;

createServer((req, res) => {
  if (req.url === "/api/visit" && req.method === "POST") {
    visits++;
    writeFileSync(dataFile, JSON.stringify({ visits }));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ visits }));
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
}).listen(port, "0.0.0.0", () => console.log(`listening on ${port}`));
