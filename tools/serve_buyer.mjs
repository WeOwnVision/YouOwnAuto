// Local preview with separate origins. Optional server-side model integration is supplied by the host.
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { SiteServer } from "./serve_site.mjs";
import { gallery } from "../site-concierge/buyer/demo.js";
import { models } from "../site-concierge/buyer/policy.js";

export async function startBuyerDemo({decide,onClose}={}) {
  const origin="http://127.0.0.1:8080";
  const dealer="http://127.0.0.1:8082";
  const enabled=typeof decide === "function";
  const options=(name,port)=>SiteServer.parseArgs([
    fileURLToPath(new URL("../"+name,import.meta.url)),"--port",String(port)
  ]);
  function json(res,status,body) {
    res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    res.end(JSON.stringify(body));
  }
  async function payload(req) {
    if (req.headers["content-type"]!=="application/json") throw Error("Invalid content type");
    const chunks=[];
    let len=0;
    for await (const chunk of req) {
      len+=chunk.length;
      if (len>6000) throw Error("Oversized body");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks));
  }
  const busy=new Set();
  class Research extends SiteServer {
    async answer(req,res) {
      if (!req.url.startsWith("/api/buyer/")) return super.answer(req,res);
      if (req.headers.host!==new URL(origin).host || (req.headers.origin && req.headers.origin!==origin)) return json(res,403,{});
      if (req.method==="GET" && req.url==="/api/buyer/config") return json(res,200,{dealer,models:enabled});
      if (!enabled || req.method!=="POST" || req.url!=="/api/buyer/decision") return json(res,404,{});
      try {
        const {model,state}=await payload(req);
        if (!Object.hasOwn(models,model) || !Array.isArray(state?.allowed) ||
            !["intent","listing","seller","refused","correction","alternative"].includes(state.stage)) return json(res,400,{});
        if (busy.has(model)) return json(res,429,{error:"A decision is in progress."});
        busy.add(model);
        try {
          return json(res,200,await decide(model,state));
        } finally { busy.delete(model); }
      } catch (e) {
        const code=e.message.match(/^(HTTP \d{3}|USER_\w+|FREE_\w+|Timed out after \d+s)/)?.[0];
        json(res,400,{error:code || "Could not obtain an allowed model decision."});
      }
    }
  }
  const seller=createServer(async(req,res)=>{
    if (req.headers.host!==new URL(dealer).host || (req.headers.origin && req.headers.origin!==origin)) return json(res,403,{});
    res.setHeader("Access-Control-Allow-Origin",origin);
    res.setHeader("Access-Control-Allow-Headers","Content-Type");
    res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
    if (req.method==="OPTIONS") return res.writeHead(204).end();
    try {
      const result=gallery(req.url,req.method==="POST"?await payload(req):null);
      json(res,result?200:404,result||{});
    } catch { json(res,400,{}); }
  });
  const buyer=new Research(options("site-concierge",8080));
  const audit=new SiteServer(options("site-audit-node",8081));
  function stop() {
    for (const server of [buyer.server,audit.server,seller]) server?.close();
    onClose?.();
  }
  try {
    await audit.start();
    seller.listen(8082,"127.0.0.1");
    await once(seller,"listening");
    await buyer.start();
    console.log(origin+"/buyer.html","· Audit http://localhost:8081 · Dealer",dealer,"· OpenRouter",enabled?"configured":"BYOK");
    return stop;
  } catch (e) { stop(); throw e; }
}

if (import.meta.main) process.once("SIGINT",await startBuyerDemo());
