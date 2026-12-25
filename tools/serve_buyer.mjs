// Local preview with separate origins. Optional server-side model integration is supplied by the host.
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { SiteServer } from "./serve_site.mjs";
import { gallery } from "../site-concierge/buyer/demo.js";
import { defaultModel, models } from "../site-concierge/buyer/policy.js";
import { backupLabel } from "../site-concierge/buyer/model-response.js";
import { guideMessages,guideModel,guideTokenLimit,parseGuide } from "../site-concierge/buyer/advisor.js";

export async function startBuyerDemo({decide,readPhoto,advise,onClose}={}) {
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
  async function payload(req,limit=6000) {
    if (req.headers["content-type"]!=="application/json") throw Error("Invalid content type");
    const chunks=[];
    let len=0;
    for await (const chunk of req) {
      len+=chunk.length;
      if (len>limit) throw Error("Oversized body");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks));
  }
  const busy=new Set();
  class Research extends SiteServer {
    async answer(req,res) {
      if (!req.url.startsWith("/api/buyer/")) return super.answer(req,res);
      if (req.headers.host!==new URL(origin).host || (req.headers.origin && req.headers.origin!==origin)) return json(res,403,{});
      if (req.method==="GET" && req.url==="/api/buyer/config") return json(res,200,{dealer,models:enabled,vision:!!readPhoto,chat:!!advise});
      const photo=req.url==="/api/buyer/photo" && !!readPhoto;
      const chat=req.url==="/api/buyer/chat" && !!advise;
      if (req.method!=="POST" || (!photo && !chat && !(enabled && req.url==="/api/buyer/decision"))) return json(res,404,{});
      try {
        const data=await payload(req,photo?600000:chat?80000:6000);
        const {state,image}=data;
        const model=photo?defaultModel:chat?guideModel(data.model):data.model;
        let messages;
        if (chat) {
          messages=guideMessages(data);
        } else if (photo) {
          if (typeof image!=="string" || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(image)) return json(res,400,{error:"Invalid photo."});
        } else if (!Object.hasOwn(models,model) || !Array.isArray(state?.allowed) ||
          !["intent","listing","seller","refused","correction","alternative"].includes(state.stage)) return json(res,400,{});
        if (busy.has(model)) return json(res,429,{error:"This model is busy. Please try again shortly."});
        busy.add(model);
        try {
          if (chat) {
            // The host reports the model that answered, so a free backup is not shown as Gemma.
            let answered;
            const reply=parseGuide(await advise(messages,model,guideTokenLimit(model),id=>{answered=id;}),data);
            const answeredBy=backupLabel(model,answered);
            return json(res,200,answeredBy?{...reply,answeredBy}:reply);
          }
          return json(res,200,photo?await readPhoto(image):await decide(model,state));
        } finally { busy.delete(model); }
      } catch (e) {
        const code=e.message.match(/^(HTTP \d{3}|USER_\w+|FREE_\w+|Timed out after \d+s)/)?.[0];
        const chatError=e.message==="fetch failed"?"Could not connect to OpenRouter.":"The selected model could not answer this time.";
        json(res,400,{error:code || (chat?chatError:photo?"Could not read this photo. Try a clearer image.":"Could not obtain an allowed model decision.")});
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
    console.log(origin+"/","· Audit http://localhost:8081 · Dealer",dealer,"· OpenRouter",enabled?"configured":"BYOK");
    return stop;
  } catch (e) { stop(); throw e; }
}

if (import.meta.main) process.once("SIGINT",await startBuyerDemo());
