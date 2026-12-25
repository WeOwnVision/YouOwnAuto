import test from "node:test";
import assert from "node:assert/strict";
import { askGuide, guideMessages, guideModel, parseGuide, validateProvider } from "../buyer/advisor.js";
import { backupModels, defaultModel, freeModel, models } from "../buyer/policy.js";
import { finishGuideSignIn, setupGuide } from "../buyer/guide.js";
import { decideWithKey } from "../buyer/agent.js";
import { services } from "../buyer/adapters.js";
import { OpenRouterConnect } from "../runtime/openrouter-connect.js";
import { OtariConnect } from "../runtime/otari-connect.js";
import { getSelectedByokProfile,loadTabByokSetup,saveTabByokSetup } from "../runtime/byok.js";
import { guideView } from "../buyer/guide-view.js";
import { readWithKey } from "../buyer/vision.js";
import { investigate } from "../buyer/flow.js";
import { providers, providerForKey, resetOpenRouterModelsForTest } from "../buyer/providers.js";
import { StubDocument } from "./stub_document.mjs";
import { StubOption } from "./stub_option.mjs";
import { Engine } from "../runtime/engine.js";
import { LlmClient } from "../runtime/llm.js";

const custom={baseUrl:"https://provider.example/v1/chat/completions/",model:"vendor/chat:latest"};
const input={model:"custom",custom,message:"I commute in the city.",history:[]};
const token="test-only-provider-key";
const question={message:"Let us narrow down your options. How much do you want to spend?",cars:[]};
const completion=content=>Response.json({choices:[{message:{content}}]});

test("provider URLs accept HTTPS and exact local HTTP hosts and normalize the chat endpoint",()=>{
  for (const [baseUrl,expected] of [
    ["https://api.openai.com/v1/","https://api.openai.com/v1"],
    ["https://openrouter.ai/api/v1/chat/completions","https://openrouter.ai/api/v1"],
    ["https://api.groq.com/openai/v1/chat/completions///","https://api.groq.com/openai/v1"],
    ["http://localhost:11434/v1","http://localhost:11434/v1"],
    ["http://127.0.0.1:8080/","http://127.0.0.1:8080"],
    ["HTTPS://PROVIDER.example:8443/v1/chat/completions/","https://provider.example:8443/v1"],
    ["https://[::1]:8443/v1","https://[::1]:8443/v1"],
    ["https://bücher.example/v1","https://xn--bcher-kva.example/v1"],
    ["https://provider.example/v1/chat/completions/chat/completions/","https://provider.example/v1"],
    ["https://PROVIDER.example","https://provider.example"]
  ]) {
    assert.deepEqual(validateProvider({...custom,baseUrl}),{baseUrl:expected,model:custom.model});
  }
  for (const baseUrl of ["",null,"/v1","https://","https:/example.com","https://bad host","ftp://example.com",
    "http://[::1]","http://127.1","http://127.0.0.2","http://localhost.evil.example","http://example.com",
    "https://user:pass@host","https://user@host","https://@host","https://host/path?query",
    "https://host/path#hash","https://host/?","https://host/#","https://host\n/",
    "https://evil.com\\@x","https://host:65536","http://localhost%2e","http://ｌｏｃａｌｈｏｓｔ"]) {
    assert.throws(()=>validateProvider({...custom,baseUrl}),/base URL/);
  }
});

test("free-form model validation does not extend the hosted model allowlist",()=>{
  for (const model of ["a","z".repeat(120),custom.model]) {
    assert.equal(validateProvider({...custom,model}).model,model);
    assert.equal(guideModel("custom",model),model);
  }
  for (const model of [undefined,null,2,""," "," bad","a b","a\n","a\tb","a\u0000b","a\u007fb","a".repeat(121)]) {
    assert.throws(()=>validateProvider({...custom,model}),/model name/);
  }
  assert.throws(()=>guideModel("custom"),/available chat model/);
  assert.throws(()=>guideModel(custom.model),/available chat model/);
  assert.equal(Object.keys(models).length,5);
  assert.equal(models["google/gemma-4-31b-it:free"],"Gemma 4 31B (free)");
});

test("custom chat bypasses hosting, omits reasoning and sends its key only in Authorization",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push({url,...options});
    return calls.length===1?new Response(null,{status:400}):completion("```json\n"+JSON.stringify(question)+"\n```");
  });
  const reply=await askGuide(input,{chat:true},token);
  assert.equal(reply.message,question.message);
  assert.deepEqual(reply.cars,[]);
  assert.equal(calls.length,2);
  for (const [i,{headers,...request}] of calls.entries()) {
    assert.equal(request.url,"https://provider.example/v1/chat/completions");
    assert.equal(request.method,"POST");
    assert.equal(request.credentials,"omit");
    assert.equal(request.redirect,"error");
    assert.equal(request.referrerPolicy,"no-referrer");
    assert.deepEqual(headers,{"Content-Type":"application/json",Authorization:"Bearer "+token});
    assert.ok(!JSON.stringify(request).includes(token));
    assert.deepEqual(JSON.parse(request.body),{model:custom.model,messages:guideMessages(input),max_tokens:4096,
      ...(i===0?{response_format:{type:"json_object"}}:{})});
  }
});

test("a shortlist retry reuses the accepted format and custom token limit even with a preset model name",async t=>{
  const bodies=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    bodies.push(JSON.parse(options.body));
    if (bodies.length===1) return new Response(null,{status:400});
    if (bodies.length===2) return completion(JSON.stringify(question));
    return completion(JSON.stringify({message:"Try this compact.",cars:[
      {make:"Toyota",model:"Corolla",fit:"Easy to park.",tradeoff:"Small trunk."}]}));
  });
  const reply=await askGuide({...input,custom:{...custom,model:defaultModel},message:"Just recommend."},null,token);
  assert.equal(reply.cars.length,1);
  assert.deepEqual(bodies.map(b=>!!b.response_format),[true,false,false]);
  assert.ok(bodies.every(b=>b.max_tokens===4096 && !("reasoning" in b)));
  assert.match(bodies[2].messages[0].content,/previous response had no usable cards/);
});

test("the format fallback is bounded and no provider error can echo credentials",async t=>{
  for (const [result,expectedCalls,pattern] of [
    [()=>new Response(token,{status:400}),2,/HTTP 400/],
    [()=>Response.json({error:token},{status:401}),1,/HTTP 401/],
    [()=>{throw Error(token);},1,/CORS/],
    [()=>completion(token),1,/valid JSON/],
    [()=>completion(JSON.stringify({...question,memory:token})),1,/valid JSON/]
  ]) {
    const api=t.mock.method(globalThis,"fetch",async()=>result());
    await assert.rejects(askGuide(input,null,token),error=>pattern.test(error.message) && !error.message.includes(token));
    assert.equal(api.mock.callCount(),expectedCalls);
    api.mock.restore();
  }
});

test("the 400 fallback gets a fresh timeout and a timeout while streaming its body is reported safely",async t=>{
  const controllers=[];
  t.mock.method(AbortSignal,"timeout",()=>{
    const controller=new AbortController();
    controllers.push(controller);
    return controller.signal;
  });
  const requests=[];
  t.mock.method(globalThis,"fetch",async (_url,{signal,body})=>{
    requests.push({signal,body:JSON.parse(body)});
    if (requests.length===1) {
      controllers[0].abort(new DOMException(token,"TimeoutError"));
      return new Response(null,{status:400});
    }
    assert.equal(signal.aborted,false);
    return {ok:true,json:async()=>{
      controllers[1].abort(new DOMException(token,"TimeoutError"));
      throw signal.reason;
    }};
  });
  await assert.rejects(askGuide(input,null,token),error=>error.message==="The request timed out.");
  assert.equal(requests.length,2);
  assert.notEqual(requests[0].signal,requests[1].signal);
  assert.deepEqual(requests.map(request=>!!request.body.response_format),[true,false]);
});

test("credentials echoed as JSON-escaped text are rejected before the model reply can be retained",async t=>{
  const escapedKey='provider-"quoted\\key';
  t.mock.method(globalThis,"fetch",async()=>completion(JSON.stringify({...question,
    memory:"A response containing "+escapedKey+" within a sentence."
  })));
  await assert.rejects(askGuide(input,null,escapedKey),error=>
    /valid JSON/.test(error.message) && !error.message.includes(escapedKey));
});

test("the separate photo path hides transport and malformed JSON details that contain its key",async t=>{
  const photoKey="private-photo-key";
  const failure=t.mock.method(globalThis,"fetch",async()=>{throw Error(photoKey);});
  await assert.rejects(readWithKey("fixture-image",photoKey),error=>
    /Could not reach OpenRouter/.test(error.message) && !error.message.includes(photoKey));
  failure.mock.restore();
  t.mock.method(globalThis,"fetch",async()=>completion(photoKey));
  await assert.rejects(readWithKey("fixture-image",photoKey),error=>
    /valid photo analysis/.test(error.message) && !error.message.includes(photoKey));
});

test("invalid custom settings never fall back to a hosted call",async t=>{
  const api=t.mock.method(globalThis,"fetch",async()=>assert.fail("unexpected request"));
  await assert.rejects(askGuide(input,{chat:true},""),/API key/);
  await assert.rejects(askGuide({...input,custom:{...custom,model:"bad model"}},{chat:true},token),/model name/);
  await assert.rejects(askGuide({...input,custom:{...custom,baseUrl:"http://example.com"}},{chat:true},token),/base URL/);
  assert.equal(api.mock.callCount(),0);
});

function setupUi(t,config={chat:true}) {
  const saved=new Map();
  const storage=map=>({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
  const globals={Option:StubOption,location:new URL("https://carproof.example/"),matchMedia:()=>({matches:false}),
    sessionStorage:storage(saved),localStorage:storage(new Map()),
    history:{replaceState:(_state,_title,address)=>{location.href=new URL(address,location).href;}},
    createImageBitmap:async()=>({width:1,height:1,close(){}}),document:null};
  for (const [name,value] of Object.entries(globals)) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>{
      if (old) Object.defineProperty(globalThis,name,old);
      else delete globalThis[name];
    });
  }
  function mount(signIn) {
    const doc=globalThis.document=StubDocument.fromHtml(guideView);
    doc.provide("#agent-app",[]);
    const $=id=>doc.getElementById(id);
    $("chatBody").hidden=false;
    $("chatInput").matches=()=>false;
    $("chatModel").add=option=>$("chatModel").append(option);
    $("chatModel").value=defaultModel;
    const create=doc.createElement.bind(doc);
    doc.createElement=tag=>tag==="canvas"?{
      getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=>"data:image/jpeg;base64,AA=="
    }:create(tag);
    setupGuide($,config,undefined,signIn);
    return $;
  }
  // Keep the network and site-state read local to the fixture.
  t.mock.method(Engine.prototype,"runTurn",async function(text) {
    const network={name:"carproof_concierge",getAgentSpec:()=>({})};
    const actions={entries:new Map([["state",{effect:"read"}]])};
    const tools={
      buildToolTable:async()=>({toolByName:new Map([["website_get_site_state",{kind:"website",ref:"state"}]])}),
      dispatchToolCall:async()=>({status:"succeeded",result:{}})
    };
    return {text:await this.agentRunner({network,actions,trace:this.trace,isTop:true},"concierge_assistant",text,null,null,tools)};
  });
  return {mount,saved};
}

const connectedToken="sk-or-test-only-connected";
const sendMessage=($,message="What does AWD mean?")=>{
  $("chatInput").value=message;
  return $("composer").onsubmit({preventDefault(){}});
};

test("Connect is available only for standalone chat with OpenRouter sign-in support",async t=>{
  const {mount}=setupUi(t,null);
  const available=t.mock.method(OpenRouterConnect,"isAvailable",()=>false);
  let $=mount();
  assert.equal($("chatModel").value,"custom");
  assert.equal($("guideProviderSelect").value,"otari");
  assert.equal($("chatInput").placeholder,"Connect a model to chat…");
  selectChat($,defaultModel);
  assert.equal($("guideConnect").hidden,true);
  assert.equal($("guideAuth").hidden,false);
  available.mock.mockImplementation(()=>true);
  $=mount();
  selectChat($,defaultModel);
  assert.equal($("guideConnect").hidden,false);
  assert.match(guideView,/<button type="button" id="guideConnect"[^>]*>Connect with OpenRouter \(free\)<\/button>/);
  assert.match(guideView,/id="guideConnection" aria-live="polite"/);
  const connect=t.mock.method(OpenRouterConnect,"connect",async (label,report)=>report("Can’t open sign-in.","warn"));
  await $("guideConnect").onclick();
  assert.equal(connect.mock.calls[0].arguments[0],"YourOwnAuto Guide (carproof.example)");
  assert.equal($("guideError").textContent,"Can’t open sign-in.");
  assert.equal($("guideConnect").disabled,false);
});

test("hosted chat ignores a saved OpenRouter account even when sign-in is available",async t=>{
  const {mount}=setupUi(t);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  OpenRouterConnect.saveKey(connectedToken);
  const $=mount();
  assert.equal($("guideConnect").hidden,true);
  assert.equal($("guideConnection").hidden,true);
  assert.equal($("chatModel").value,defaultModel);
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json(question));
  await sendMessage($);
  assert.equal(api.mock.calls[0].arguments[0],"./api/buyer/chat");
  assert.ok(!JSON.stringify(api.mock.calls[0].arguments).includes(connectedToken));
});

test("the Guide defers to a runtime panel, otherwise finishes one sign-in and restores the model page",async t=>{
  const {mount,saved}=setupUi(t,null);
  const finish=t.mock.method(OpenRouterConnect,"finish");
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const exchange=t.mock.method(globalThis,"fetch",async()=>Response.json({key:connectedToken}));
  location.href="https://carproof.example/model.html?make=HONDA&model=Fit#car-guide";
  const original=location.href;
  let redirect;
  location.assign=url=>{redirect=new URL(url);};
  const before=mount();
  document.provide("#agent-app",[{}]);
  assert.equal(await finishGuideSignIn(),null);
  assert.equal(finish.mock.callCount(),0);
  document.provide("#agent-app",[]);
  await before("guideConnect").onclick();
  assert.equal(before("guideError").textContent,"Opening OpenRouter...");
  location.href=redirect.searchParams.get("callback_url")+"?code=test&state="+redirect.searchParams.get("state");
  const pending=finishGuideSignIn();
  assert.equal(location.href,original);
  assert.equal(finishGuideSignIn(),pending);
  saved.set("carproof.guide.v1.model","custom");
  const $=mount(await pending);
  assert.equal(finish.mock.callCount(),1);
  assert.equal(exchange.mock.callCount(),1);
  assert.equal(exchange.mock.calls[0].arguments[0],OpenRouterConnect.KEYS_URL);
  assert.equal($("chatModel").value,OpenRouterConnect.MODEL);
  assert.equal($("guideConnection").hidden,false);
  assert.equal($("guideAuth").hidden,true);
  assert.equal($("guideConnect").hidden,true);
  assert.equal($("guideKey").value,"");
  assert.match($("privacy").textContent,/saved in this browser/);
  assert.ok(!JSON.stringify(document.snapshot()).includes(connectedToken));
  $("guideDisconnect").onclick();
  assert.equal($("guideConnection").hidden,true);
  assert.equal($("guideAuth").hidden,false);
  assert.equal($("guideConnect").hidden,false);
  await sendMessage($);
  assert.equal(exchange.mock.callCount(),1);
  assert.equal(getSelectedByokProfile().key,connectedToken);
  assert.equal(loadTabByokSetup().key,connectedToken);
});

test("saved profile powers Gemma and paid chat, while a pasted key takes priority",async t=>{
  const {mount,saved}=setupUi(t,null);
  OpenRouterConnect.saveKey(connectedToken);
  saveTabByokSetup(null);
  const $=mount();
  const api=t.mock.method(globalThis,"fetch",async()=>completion("```json\n"+JSON.stringify(question)+"\n```"));
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal($("thread").children.at(-1).children[0].textContent,models[freeModel]);
  $("chatModel").value=defaultModel;
  $("chatModel").onchange();
  assert.match($("privacy").textContent,/charges may apply/);
  await sendMessage($);
  assert.ok(!JSON.stringify(document.snapshot()).includes(connectedToken));
  $("guideOverride").onclick();
  assert.equal($("guideAuth").hidden,false);
  $("guideKey").value="  manual-test-key  ";
  $("guideKey").oninput();
  assert.match($("privacy").textContent,/pasted key overrides/);
  await sendMessage($);
  assert.equal(api.mock.callCount(),3);
  for (const [i,call] of api.mock.calls.entries()) {
    const [url,{headers,body}]=call.arguments;
    assert.equal(url,OpenRouterConnect.ROUTER+"/chat/completions");
    assert.equal(headers.Authorization,"Bearer "+(i===2?"manual-test-key":connectedToken));
    assert.doesNotMatch(body,/sk-or-test-only-connected|manual-test-key/);
    const data=JSON.parse(body);
    assert.equal(data.model,i===0?freeModel:defaultModel);
    assert.equal("response_format" in data,i!==0);
    assert.equal("reasoning" in data,i!==0);
  }
  assert.doesNotMatch(JSON.stringify([...saved]),/sk-or-test-only-connected|manual-test-key/);
});

test("a tab set up for another router cannot supply an OpenRouter credential",async t=>{
  const {mount}=setupUi(t,null);
  OpenRouterConnect.saveKey(connectedToken);
  saveTabByokSetup({router:custom.baseUrl,key:token});
  const api=t.mock.method(globalThis,"fetch",async()=>assert.fail("no network expected"));
  const $=mount();
  assert.equal($("guideConnection").hidden,true);
  await sendMessage($);
  assert.equal(api.mock.callCount(),0);
});

test("connected photos use Qwen with the tab key, including alongside a text-only custom chat provider",async t=>{
  const {mount}=setupUi(t,null);
  saveTabByokSetup({router:OpenRouterConnect.ROUTER,key:connectedToken});
  const $=mount();
  const requests=[];
  t.mock.method(globalThis,"fetch",async (url,{headers,body})=>{
    if (url instanceof URL) return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
    requests.push({url,headers,body});
    return completion(JSON.stringify(url.startsWith(OpenRouterConnect.ROUTER)?{kind:"badge",badge:"AWD"}:question));
  });
  $("chatModel").value="custom";
  $("chatModel").onchange();
  chooseProvider($,"deepseek");
  $("guideCustomModel").value="deepseek-chat";
  $("guideCustomKey").value="sk-deepseek-fixture";
  await $("demoPair").onclick();
  assert.equal($("guideError").textContent,"");
  assert.equal($("guideAuth").hidden,true);
  assert.match($("privacy").textContent,/Qwen.*OpenRouter.*charges may apply/);
  await sendMessage($,"What is on these badges?");
  assert.equal(requests.length,3);
  for (const photo of requests.slice(0,2)) {
    assert.equal(photo.headers.Authorization,"Bearer "+connectedToken);
    assert.equal(JSON.parse(photo.body).model,defaultModel);
    assert.ok(!photo.body.includes(connectedToken));
  }
  assert.equal(requests[2].headers.Authorization,"Bearer sk-deepseek-fixture");
  assert.ok(!JSON.stringify(requests[2]).includes(connectedToken));
});

test("OpenRouter credit and free quota failures give actionable messages without leaking secrets",async t=>{
  const api=t.mock.method(globalThis,"fetch",async()=>new Response(connectedToken,{status:402}));
  await assert.rejects(askGuide({message:"Hello",model:defaultModel},null,connectedToken),
    {message:"This model needs OpenRouter credits. Pick Gemma 4 31B (free) or add credits."});
  api.mock.mockImplementation(async()=>new Response(connectedToken,{status:429}));
  await assert.rejects(askGuide({message:"Hello",model:freeModel},null,connectedToken),
    {message:"The free model allows about 20 requests a minute and 50 a day. Wait a moment or add your own key."});
  api.mock.mockImplementation(async()=>{throw Error(connectedToken);});
  await assert.rejects(askGuide({message:"Hello",model:freeModel},null,connectedToken),{message:"Could not reach OpenRouter."});
  api.mock.mockImplementation(async()=>completion(JSON.stringify({kind:"badge",badge:"AWD",comment:connectedToken})));
  await assert.rejects(readWithKey("fixture-image",connectedToken),/valid photo analysis/);
});

const backups=[...OpenRouterConnect.BACKUP_MODELS];
const busy=()=>Response.json({error:{code:429,message:connectedToken,metadata:{provider_name:"Google AI Studio"}}},{status:429});

test("only the free model on OpenRouter is sent with backup models, on every path",async t=>{
  resetOpenRouterModelsForTest();
  t.after(resetOpenRouterModelsForTest);
  const bodies=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (String(url).endsWith("/models")) return Response.json({data:[{id:freeModel},{id:defaultModel}]});
    bodies.push(JSON.parse(options.body));
    return completion(JSON.stringify(question));
  });
  const message="Hello",onRouter=model=>({baseUrl:OpenRouterConnect.ROUTER,model});
  await askGuide({message,model:freeModel},null,connectedToken);
  await askGuide({message,model:"openrouter-other",openRouterModel:freeModel},null,connectedToken);
  await askGuide({message,model:"custom",custom:onRouter(freeModel)},null,connectedToken);
  assert.deepEqual(bodies.map(b=>[b.model,b.models]),Array(3).fill([freeModel,backups]));
  bodies.length=0;
  await askGuide({message,model:defaultModel},null,connectedToken);
  await askGuide({message,model:"openrouter-other",openRouterModel:defaultModel},null,connectedToken);
  await askGuide({message,model:"custom",custom:{...custom,model:freeModel}},null,token);
  assert.equal(bodies.length,3);
  assert.ok(bodies.every(b=>!("models" in b)));
});

test("seller decisions and the agent panel use the same backups",async t=>{
  const bodies=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    const body=JSON.parse(options.body);
    bodies.push(body);
    return body.stream?new Response('data: {"model":"'+backups[0]+'","choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n')
      :completion('{"action":"stop","reason":"Done."}');
  });
  await decideWithKey(freeModel,{allowed:["stop"]},connectedToken);
  await decideWithKey("custom",{allowed:["stop"]},connectedToken,{baseUrl:OpenRouterConnect.ROUTER,model:freeModel});
  const messages=[{role:"user",content:"Hi"}];
  const reply=await new LlmClient({baseUrl:OpenRouterConnect.ROUTER,apiKey:connectedToken}).chat({model:freeModel,messages});
  assert.equal(reply.model,backups[0]);
  assert.ok(bodies.every(b=>b.model===freeModel));
  assert.deepEqual(bodies.map(b=>b.models),[backups,backups,backups]);
  assert.deepEqual(Object.keys(backupModels),backups);
  await new LlmClient({baseUrl:OpenRouterConnect.ROUTER,apiKey:connectedToken}).chat({model:defaultModel,messages});
  await new LlmClient({baseUrl:custom.baseUrl,apiKey:token}).chat({model:freeModel,messages});
  assert.ok(bodies.slice(3).every(b=>!("models" in b)));
});

test("the chat names the backup that answered and says when every free model is busy",async t=>{
  const {mount}=setupUi(t,null);
  saveTabByokSetup({router:OpenRouterConnect.ROUTER,key:connectedToken});
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json({model:backups[0],choices:[{message:{content:JSON.stringify(question)}}]}));
  const $=mount();
  selectChat($,freeModel);
  assert.match($("privacy").textContent,/NVIDIA logs it/);
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal($("thread").children.at(-1).children[0].textContent,backupModels[backups[0]]);
  api.mock.mockImplementation(async()=>busy());
  await sendMessage($);
  assert.match($("guideError").textContent,/^The free models are busy right now/);
  assert.ok(!$("guideError").textContent.includes(connectedToken));
  selectChat($,defaultModel);
  assert.doesNotMatch($("privacy").textContent,/NVIDIA/);
});

test("an answer repeated as JSON inside the message is read once and never shown as JSON",()=>{
  const inner={message:"How many seats do you need?",cars:[],memory:"Wants AWD.",preferences:{requireAwd:true}};
  for (const copy of [JSON.stringify(inner),"```json\n"+JSON.stringify(inner)+"\n```"]) {
    const reply=parseGuide(JSON.stringify({message:"How many seats do you need?\n\n"+copy,cars:[]}));
    assert.equal(reply.message,inner.message);
    assert.equal(reply.memory,inner.memory);
    assert.equal(reply.preferences.requireAwd,true);
  }
  assert.equal(parseGuide(JSON.stringify({message:'How many seats? {"message":"How many',cars:[]})).message,"How many seats?");
  assert.throws(()=>parseGuide(JSON.stringify({message:'{"message":"cut'})),/Empty guide response/);
  assert.equal(parseGuide(JSON.stringify({message:"Use {curly} words."})).message,"Use {curly} words.");
});

test("Seller tools block foreign keys before decision and vision requests",async t=>{
  const api=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:403}));
  for (const key of ["sk-ant-fixture","Bearer sk-ant-fixture",'"xai-test"']) {
    await assert.rejects(decideWithKey(defaultModel,{},key),/key belongs/);
    await assert.rejects(readWithKey("image",key),/key belongs/);
  }
  assert.equal(api.mock.callCount(),0);
});

test("short keys embedded in memory never enter tab history or the next provider request",async t=>{
  const {mount,saved}=setupUi(t,null);
  const api=t.mock.method(globalThis,"fetch",async()=>completion(JSON.stringify({...question,memory:"API-Key=abc123"})));
  const $=mount();
  selectChat($,"custom");
  enter($,"guideBaseUrl",custom.baseUrl);
  enter($,"guideCustomModel",custom.model);
  enter($,"guideCustomKey","abc123");
  await sendMessage($);
  assert.equal(api.mock.callCount(),1);
  assert.ok(!String(saved.get("carproof.guide.v1") || "").includes("abc123"));
  selectChat($,freeModel);
  enter($,"guideKey",connectedToken);
  await sendMessage($);
  assert.ok(!api.mock.calls.at(-1).arguments[1].body.includes("abc123"));
  assert.ok(!String(saved.get("carproof.guide.v1") || "").includes("abc123"));
});

test("photo-only OAuth returns to a text-only custom chat and keeps local history off OpenRouter",async t=>{
  const {mount,saved}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  t.mock.method(OpenRouterConnect,"connect",async()=>{});
  const posts=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url instanceof URL) return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
    posts.push([url,options.body]);
    return completion(JSON.stringify(question));
  });
  const $=mount();
  selectChat($,"custom");
  chooseProvider($,"deepseek");
  enter($,"guideCustomKey","sk-deepseek-fixture");
  enter($,"guideCustomModel","deepseek-chat");
  await sendMessage($,"I commute locally with my kid");
  await $("demoPair").onclick();
  await $("guideConnect").onclick();
  saveTabByokSetup({router:OpenRouterConnect.ROUTER,key:connectedToken});
  const back=mount({status:"connected"});
  assert.equal(back("chatModel").value,"custom");
  assert.equal(saved.get("carproof.guide.v1.model"),"custom");
  await sendMessage(back);
  assert.equal(posts.length,2);
  assert.ok(posts.every(([url])=>url.startsWith("https://api.deepseek.com/")));
  assert.match(posts[1][1],/commute locally/);
});

test("model fields reject active secrets and key prefixes before storage, labels or chat",async t=>{
  const {mount,saved}=setupUi(t,null);
  const api=t.mock.method(globalThis,"fetch",async()=>completion(JSON.stringify(question)));
  const $=mount();
  selectChat($,"custom");
  for (const [secret,id] of [["xai-fixture","xai-fixture"],["abc123","abc123"],["abc123","sk-ant-other"],["abc123","sk-proj-test"]]) {
    enter($,"guideCustomKey",secret);
    enter($,"guideCustomModel",id);
    await sendMessage($);
    assert.equal(api.mock.callCount(),0);
    assert.equal($("guideCustomModel").value,"");
    assert.ok(!String(saved.get("carproof.guide.v1.provider") || "").includes(id));
    assert.ok(!String(saved.get("carproof.guide.v1") || "").includes(id));
    assert.equal($("thread").children.length,0);
    assert.ok(!$("guideError").textContent.includes(id));
  }
  selectChat($,"openrouter-other");
  enter($,"guideKey","abc123");
  enter($,"guideRouterModel","vendor/abc123");
  assert.equal($("guideRouterModel").value,"");
  assert.ok(!$("privacy").textContent.includes("abc123"));
  assert.ok(!saved.has("carproof.guide.v1.routerModel"));
  await assert.rejects(askGuide({...input,custom:{...custom,model:"abc123"}},null,"Bearer abc123"),/model/i);
  assert.equal(api.mock.callCount(),0);
});

test("Seller tools require a key for the active decision and photo services independently",async t=>{
  setupUi(t);
  location.href="http://localhost:8080/";
  let config;
  t.mock.method(globalThis,"fetch",async url=>url==="./api/buyer/config"?Response.json(config):
    new Response("sample",{headers:{"Content-Type":"image/jpeg"}}));
  for (const models of [true,false]) {
    config={models,vision:!models};
    const doc=globalThis.document=new StubDocument();
    const $=id=>doc.getElementById(id);
    doc.provide("#agent-app",[{}]);
    $("buyer-dock").attachShadow=()=>doc;
    $("buyer").elements={branch:{value:"a"},side:{value:"seller"}};
    $("seller").classList={toggle(){}};
    $("mode").provide('option[value="live"]',[{}]);
    $("chatInput").matches=()=>false;
    $("chatModel").value=defaultModel;
    $("model").value=defaultModel;
    for (const field of ["model","chatModel","engine"]) $(field).add=o=>$(field).append(o);
    const create=doc.createElement.bind(doc);
    doc.createElement=tag=>tag==="canvas"?{getContext:()=>({drawImage(){},fillRect(){}}),
      toDataURL:()=>"data:image/jpeg;base64,AA=="}:create(tag);
    await import("../buyer/page.js?models="+models);
    const required=value=>{
      assert.equal($("auth").hidden,!value);
      assert.equal($("key").required,value);
    };
    required(true);
    $("buyer").elements.branch.value="c";
    $("buyer").onchange();
    required(!models);
    $("enterVin").onclick();
    required(false);
    $("badgeExample").onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal($("readerName").textContent,"Qwen 3.8 Flash");
    required(!config.vision);
  }
});

test("custom chat never uses a photo key as a model or accepts it in a reply",async t=>{
  const {mount,saved}=setupUi(t,null);
  const posts=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url instanceof URL) return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
    posts.push(url);
    return completion(JSON.stringify(url.startsWith(OpenRouterConnect.ROUTER)?{kind:"badge",badge:"AWD"}:
      {...question,memory:"API-Key=abc123"}));
  });
  const $=mount();
  selectChat($,"custom");
  chooseProvider($,"ollama");
  await $("demoPair").onclick();
  enter($,"guideKey","abc123");
  enter($,"guideCustomModel","abc123");
  await sendMessage($);
  assert.equal(posts.length,0);
  assert.equal($("guideCustomModel").value,"");
  enter($,"guideCustomModel","local-chat");
  await sendMessage($);
  assert.equal(posts.length,3);
  assert.ok(!JSON.stringify([...saved]).includes("abc123"));
  assert.ok(!$("guideError").textContent.includes("abc123"));
});

test("hosted chat parsing and service errors hide a previously used custom credential",async t=>{
  const {mount}=setupUi(t,{chat:true});
  const api=t.mock.method(globalThis,"fetch",async()=>completion(JSON.stringify(question)));
  const $=mount();
  selectChat($,"custom");
  enter($,"guideBaseUrl",custom.baseUrl);
  enter($,"guideCustomModel",custom.model);
  enter($,"guideCustomKey","abc123");
  await sendMessage($);
  selectChat($,defaultModel);
  for (const response of [new Response("abc123"),Response.json({error:"echo abc123"},{status:400})]) {
    api.mock.mockImplementation(async()=>response);
    await sendMessage($);
    assert.ok($("guideError").textContent);
    assert.doesNotMatch($("guideError").textContent,/abc123|Unexpected token/);
  }
});

test("the shared model picker also supports fenced Gemma decisions without structured output",async t=>{
  const api=t.mock.method(globalThis,"fetch",async()=>completion('```json\n{"action":"stop","reason":"Done."}\n```'));
  const result=await decideWithKey(freeModel,{allowed:["stop"]},connectedToken);
  assert.equal(result.action,"stop");
  const body=JSON.parse(api.mock.calls[0].arguments[1].body);
  assert.equal("response_format" in body,false);
  assert.equal("reasoning" in body,false);
});

test("custom UI routes vision through custom vision providers, falls back to OpenRouter for text-only providers, and persists key in tab session",async t=>{
  const {mount,saved}=setupUi(t);
  const routerKey="openrouter-photo-test-key";
  const api=t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url instanceof URL && url.pathname.endsWith("-sample.jpg")) return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
    if (url==="https://openrouter.ai/api/v1/chat/completions") {
      assert.equal(options.headers.Authorization,"Bearer "+routerKey);
      return completion(JSON.stringify({kind:"badge",badge:"AWD"}));
    }
    const expectedToken=url.includes("api.deepseek.com")?"sk-deepseek-test":token;
    assert.equal(options.headers.Authorization,"Bearer "+expectedToken);
    return completion(JSON.stringify(url.includes("provider.example") && options.body.includes("data:image/")?{kind:"badge",badge:"AWD"}:question));
  });
  const $=mount();
  const picker=$("chatModel");
  assert.equal(picker.children.at(-1).value,"custom");
  assert.equal($("guideProvider").hidden,true);
  picker.value="custom";
  picker.onchange();
  assert.equal($("guideProvider").hidden,false);
  assert.equal($("guideAuth").hidden,true);
  $("guideBaseUrl").value=custom.baseUrl;
  $("guideBaseUrl").oninput();
  assert.match($("privacy").textContent,/Your provider \(provider\.example\) gets recent chat/);
  const send=()=>$("composer").onsubmit({preventDefault(){}});
  $("chatInput").value=input.message;
  await send();
  assert.match($("guideError").textContent,/API key and model/);
  assert.equal(api.mock.callCount(),0);
  $("guideCustomModel").value=custom.model;
  $("guideCustomKey").value=token;
  await send();
  assert.equal($("guideError").textContent,"");
  assert.equal(api.mock.calls[0].arguments[0],"https://provider.example/v1/chat/completions");
  assert.equal($("thread").children.at(-1).children[0].textContent,custom.model);
  assert.ok(!String(saved.get("carproof.guide.v1") || "").includes(token));
  await $("demoPair").onclick();
  assert.equal($("guideAuth").hidden,true);
  assert.match($("privacy").textContent,/reads photos/);
  await send();
  assert.equal(api.mock.callCount(),6);
  // Switch to a text-only provider (DeepSeek): photos fall back to OpenRouter.
  chooseProvider($,"deepseek");
  enter($,"guideCustomModel","deepseek-chat");
  enter($,"guideCustomKey","sk-deepseek-test");
  await $("demoPair").onclick();
  assert.equal($("guideAuth").hidden,false);
  assert.match($("guideError").textContent,/separate OpenRouter key/);
  await send();
  assert.equal(api.mock.callCount(),8); // Two sample images fetched, no vision call without OpenRouter key.
  $("guideKey").value=routerKey;
  await send();
  assert.equal(api.mock.callCount(),11);
  assert.match(api.mock.calls[10].arguments[1].body,/AWD badge/);
  const restored=mount();
  assert.equal(restored("chatModel").value,"custom");
  assert.equal(restored("guideBaseUrl").value,"https://api.deepseek.com");
  assert.equal(restored("guideCustomModel").value,"deepseek-chat");
  assert.equal(restored("guideCustomKey").value,"sk-deepseek-test");
  assert.equal(restored("guideProvider").hidden,false);
  assert.equal(restored("guideAuth").hidden,true);
  assert.equal(restored("thread").children.at(-1).children[0].textContent,"deepseek-chat");
  restored("guideDisconnect").onclick();
  assert.equal(restored("guideCustomKey").value,"");
});

test("hosted chat without hosted vision offers a Qwen key for a preset model",async t=>{
  const {mount}=setupUi(t);
  const api=t.mock.method(globalThis,"fetch",async url=>{
    assert.ok(url instanceof URL && url.pathname.endsWith("-sample.jpg"));
    return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
  });
  const $=mount();
  assert.equal($("guideAuth").hidden,true);
  await $("demoPair").onclick();
  assert.equal($("guideAuth").hidden,false);
  await $("composer").onsubmit({preventDefault(){}});
  assert.match($("guideError").textContent,/Enter an OpenRouter key/);
  assert.equal($("guideKey").focused,true);
  assert.equal(api.mock.callCount(),2);
});

test("same-origin endpoint edits keep the key, while a new origin requires re-entry before any request",async t=>{
  const {mount,saved}=setupUi(t);
  const storage="carproof.guide.v1";
  saved.set(storage+".model","custom");
  saved.set(storage+".provider",JSON.stringify(custom));
  saved.set(storage,JSON.stringify([{
    display:"Bana araba lazım",model:defaultModel,evidence:"",reply:question
  }]));
  const api=t.mock.method(globalThis,"fetch",async()=>completion(JSON.stringify(question)));
  const $=mount();
  const send=()=>$("composer").onsubmit({preventDefault(){}});
  assert.equal($("guideProvider").hidden,false);
  assert.equal($("thread").children.at(-1).children[0].textContent,models[defaultModel]);
  assert.match(guideView,/id="guideBaseUrl"[^>]*aria-describedby="guideProviderHelp"/);
  assert.match(guideView,/id="guideCustomKey"[^>]*aria-describedby="guideProviderHelp"/);
  $("guideCustomKey").value=token;
  $("guideCustomKey").oninput();
  $("guideBaseUrl").value="HTTPS://PROVIDER.EXAMPLE/new/v1/";
  $("guideBaseUrl").oninput();
  assert.equal($("guideCustomKey").value,token);
  $("chatInput").value=input.message;
  await send();
  assert.equal(api.mock.calls[0].arguments[0],"https://provider.example/new/v1/chat/completions");
  $("guideBaseUrl").value="https://provider.example:8443/new/v1/";
  $("guideBaseUrl").oninput();
  $("chatInput").value="Evet.";
  await send();
  assert.equal(api.mock.callCount(),1);
  assert.equal($("guideCustomKey").value,"");
  assert.equal($("guideCustomKey").focused,true);
  assert.match($("guideError").textContent,/address changed/);
  assert.ok(!JSON.stringify([...saved]).includes(token));
});

function selectChat($,value) {
  $("chatModel").value=value;
  $("chatModel").onchange();
}
function enter($,field,value) {
  $(field).value=value;
  $(field).oninput();
}
function chooseProvider($,id) {
  $("guideProviderSelect").value=id;
  $("guideProviderSelect").onchange();
}

test("other OpenRouter models restore after sign-in and reload, check one public list and prefer a pasted key",async t=>{
  t.after(resetOpenRouterModelsForTest);
  const {mount,saved}=setupUi(t,null);
  const paid="mistralai/mistral-small-3.2",free="vendor/model:free",pasted="sk-or-pasted-example";
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:paid},{id:free}]}):completion("```json\n"+JSON.stringify(question)+"\n```"));
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  let $=mount();
  assert.equal($("guideRouterField").hidden,true);
  assert.ok($("chatModel").children.some(o=>o.value==="openrouter-other" && o.textContent==="Other OpenRouter model…"));
  selectChat($,"openrouter-other");
  assert.equal($("guideRouterField").hidden,false);
  assert.equal($("guideProvider").hidden,true);
  enter($,"guideRouterModel",paid);
  await sendMessage($);
  assert.match($("guideError").textContent,/Connect with OpenRouter/);
  assert.equal($("guideConnect").hidden,false);
  assert.equal(api.mock.callCount(),0);
  OpenRouterConnect.saveKey(connectedToken);
  // The existing OAuth runtime owns its tab credentials. Guide must not copy them.
  const credentialEntries=()=>[...saved].filter(([,value])=>value.includes(connectedToken) || value.includes(pasted));
  const beforeGuide=credentialEntries();
  $=mount({status:"connected"});
  assert.equal($("chatModel").value,"openrouter-other");
  assert.equal($("guideRouterModel").value,paid);
  assert.equal($("guideConnection").hidden,false);
  assert.equal($("guideKey").value,"");
  assert.ok($("privacy").textContent.includes("OpenRouter shares recent chat with "+paid));
  assert.match($("privacy").textContent,/Paid model: needs OpenRouter credits/);
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal($("thread").children.at(-1).children[0].textContent,paid);
  $("guideOverride").onclick();
  enter($,"guideKey",pasted);
  enter($,"guideRouterModel",free);
  assert.doesNotMatch($("privacy").textContent,/Paid model|charges may apply/);
  await sendMessage($);
  enter($,"guideRouterModel","missing/model");
  await sendMessage($);
  assert.match($("guideError").textContent,/OpenRouter has no model named missing\/model/);
  assert.equal(api.mock.callCount(),3);
  const [get,...posts]=api.mock.calls.map(call=>call.arguments);
  assert.equal(get[0],OpenRouterConnect.ROUTER+"/models");
  assert.equal(get[1].credentials,"omit");
  assert.equal(get[1].headers?.Authorization,undefined);
  for (const [i,[url,options]] of posts.entries()) {
    assert.equal(url,OpenRouterConnect.ROUTER+"/chat/completions");
    assert.equal(options.headers.Authorization,"Bearer "+[connectedToken,pasted][i]);
    assert.ok(!options.body.includes(connectedToken) && !options.body.includes(pasted));
    const body=JSON.parse(options.body);
    assert.equal(body.model,[paid,free][i]);
    assert.equal("reasoning" in body,false);
    assert.deepEqual(body.response_format,{type:"json_object"});
  }
  enter($,"guideRouterModel",free);
  $=mount();
  assert.equal($("chatModel").value,"openrouter-other");
  assert.equal($("guideRouterModel").value,free);
  assert.equal($("guideKey").value,"");
  assert.equal($("thread").children.at(-1).children[0].textContent,free);
  assert.deepEqual(credentialEntries(),beforeGuide);
});

test("changing provider cannot rebind a previous key through a cosmetic input event",async t=>{
  const {mount}=setupUi(t);
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json({data:[]}));
  const $=mount();
  selectChat($,"custom");
  chooseProvider($,"openai");
  enter($,"guideCustomKey","sk-fixture-example");
  chooseProvider($,"deepseek");
  enter($,"guideCustomKey",$("guideCustomKey").value+" ");
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.callCount(),0);
  enter($,"guideCustomKey",'Bearer "sk-fixture-example"');
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.callCount(),0);
  enter($,"guideCustomKey","sk-new-fixture");
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.calls[0].arguments[1].headers.Authorization,"Bearer sk-new-fixture");
  enter($,"guideCustomKey","sk-fixture-example");
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.callCount(),1);
});

test("the provider picker fills the base, auto-switches strict prefixes and prevents wrong-host discovery and chat",async t=>{
  const {mount}=setupUi(t);
  const api=t.mock.method(globalThis,"fetch",async()=>assert.fail("No key should leave the browser"));
  const $=mount();
  selectChat($,"custom");
  assert.equal($("guideProviderSelect").children.length,13);
  chooseProvider($,"openai");
  assert.equal($("guideBaseUrl").value,"https://api.openai.com/v1");
  enter($,"guideCustomKey","sk-proj-ambiguous");
  assert.equal($("guideProviderSelect").value,"openai");
  enter($,"guideCustomKey","sk-ant-claude-fixture");
  assert.equal($("guideProviderSelect").value,"anthropic");
  assert.equal($("guideBaseUrl").value,"https://api.anthropic.com");
  enter($,"guideCustomKey","otk_v1_eu_sample");
  assert.equal($("guideProviderSelect").value,"otari_eu");
  assert.equal($("guideBaseUrl").value,"https://eu.api.otari.ai/api/v1");
  enter($,"guideCustomKey","otk_sample");
  assert.equal($("guideProviderSelect").value,"otari");
  assert.equal($("guideBaseUrl").value,"https://api.otari.ai/api/v1");
  // Even when a custom URL was typed, pasting a strict vendor key auto-switches cleanly.
  chooseProvider($,"other");
  assert.equal($("guideBaseUrl").value,"");
  enter($,"guideBaseUrl","https://custom-proxy.example/v1");
  enter($,"guideCustomKey","xai-sensitive-fixture");
  assert.equal($("guideProviderSelect").value,"xai");
  assert.equal($("guideBaseUrl").value,"https://api.x.ai/v1");
  // An unprefixed key stays on the typed URL; forcing a strict key onto a mismatched URL is blocked.
  chooseProvider($,"openai");
  enter($,"guideCustomKey","");
  $("guideCustomKey").value="xai-fresh-mismatch";
  enter($,"guideCustomModel","test-chat");
  await sendMessage($);
  assert.equal(api.mock.callCount(),0);
  assert.match($("guideError").textContent,/key belongs to xAI/);
  assert.doesNotMatch($("guideError").textContent,/fresh-mismatch/);
});

test("model focus loads 200 sorted suggestions once, invalidates on key change, preserves key across reload, and permits manual entry after failure",async t=>{
  const {mount,saved}=setupUi(t);
  const first="xai-first-fixture",second="xai-second-fixture";
  const data=Array.from({length:205},(_,i)=>({id:"model-"+String(204-i).padStart(3,"0")}));
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>{
    if (options.method==="POST") return completion(JSON.stringify(question));
    if (options.headers.Authorization==="Bearer "+second) throw Error(second);
    return Response.json({data:[{id:"echo-"+first},null,{id:5},...data]});
  });
  const $=mount();
  selectChat($,"custom");
  enter($,"guideCustomKey",first);
  assert.equal($("guideProviderSelect").value,"xai");
  assert.equal(api.mock.callCount(),0);
  const focus=()=>$("guideCustomModel").onfocus();
  const ids=()=>$("guideModelSuggestions").children.map(o=>o.value);
  await Promise.all([focus(),focus()]);
  await focus();
  assert.equal(api.mock.callCount(),1);
  const [url,options]=api.mock.calls[0].arguments;
  assert.equal(url,"https://api.x.ai/v1/models");
  assert.equal(options.method,"GET");
  assert.equal(options.headers.Authorization,"Bearer "+first);
  assert.equal(options.credentials,"omit");
  assert.equal(options.redirect,"error");
  assert.equal(options.referrerPolicy,"no-referrer");
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(ids(),data.map(row=>row.id).reverse().slice(0,200));
  enter($,"guideCustomKey",second);
  assert.deepEqual(ids(),[]);
  await focus();await focus();
  assert.equal(api.mock.callCount(),2);
  assert.deepEqual(ids(),[]);
  assert.equal($("guideError").textContent,"");
  enter($,"guideCustomModel","grok-example");
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal(api.mock.calls[2].arguments[0],"https://api.x.ai/v1/chat/completions");
  const restored=mount();
  assert.equal(restored("guideProviderSelect").value,"xai");
  assert.equal(restored("guideCustomKey").value,second);
  assert.equal(restored("guideCustomModel").value,"grok-example");
  assert.ok(!String(saved.get("carproof.guide.v1") || "").includes(second));
});

test("a key entered before the base is bound to its first discovery origin, even if discovery fails",async t=>{
  const {mount}=setupUi(t);
  const api=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:403}));
  const $=mount();
  selectChat($,"custom");
  enter($,"guideCustomKey","sk-ambiguous-fixture");
  chooseProvider($,"openai");
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.calls[0].arguments[0],"https://api.openai.com/v1/models");
  assert.equal($("guideError").textContent,"");
  chooseProvider($,"deepseek");
  await $("guideCustomModel").onfocus();
  enter($,"guideCustomModel","deepseek-chat");
  await sendMessage($);
  assert.match($("guideError").textContent,/address changed/);
  assert.equal(api.mock.callCount(),1);
});

test("a late model list cannot replace Ollama suggestions or send the previous key to localhost",async t=>{
  const {mount}=setupUi(t);
  let resolve;
  const api=t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url.startsWith("https://api.groq.com/")) return new Promise(done=>{resolve=done;});
    if (options.method==="GET") return Response.json({data:[{id:"local-model"}]});
    return completion(JSON.stringify(question));
  });
  const $=mount();
  selectChat($,"custom");
  enter($,"guideCustomKey","gsk_test-only");
  const old=$("guideCustomModel").onfocus();
  chooseProvider($,"ollama");
  await $("guideCustomModel").onfocus();
  assert.equal(api.mock.callCount(),1);
  enter($,"guideCustomKey","");
  await $("guideCustomModel").onfocus();
  resolve(Response.json({data:[{id:"stale-id"}]}));
  await old;
  assert.deepEqual($("guideModelSuggestions").children.map(o=>o.value),["local-model"]);
  enter($,"guideCustomModel","local-model");
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal(api.mock.callCount(),3);
  for (const call of api.mock.calls.slice(1)) {
    assert.match(call.arguments[0],/^http:\/\/localhost:11434\/v1\//);
    assert.equal("Authorization" in call.arguments[1].headers,false);
  }
});

test("suggestions and restored cards use local Turkish samples even without US catalog links",async t=>{
  const {mount}=setupUi(t);
  const car={make:"Fiat",model:"Egea",fit:"Easy to park.",tradeoff:"Try the back seat.",referenceListings:"forged"};
  const api=t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(url,"./api/buyer/chat");
    return Response.json({message:"Start with the Egea.",cars:[car,{...car,model:"Unknown"}]});
  });
  const $=mount();
  await sendMessage($,"Suggest cars for under $20k.");
  assert.equal($("guideError").textContent,"");
  for (const view of [$,mount()]) {
    const cards=view("thread").children.at(-1).children.filter(node=>node.className==="suggestion");
    assert.equal(cards.length,2);
    // Upstream adds the US sample-listing link first; the Turkish reference follows it.
    const notes=card=>card.children.filter(node=>node.className==="guide-note");
    assert.equal(notes(cards[0])[0].textContent,"Turkish sample listings (synthetic): 12 · 565k–985k TL · ~106k km");
    assert.match(notes(cards[0])[1].children[1].textContent,/Ekspertize göre/);
    assert.ok(cards[0].children.some(node=>node.className==="sample-search"));
    assert.equal(notes(cards[1]).length,0);
  }
  assert.equal(api.mock.callCount(),1);
});

test("interleaved check turns cannot evict the two clarification turns from planning history",async t=>{
  const {mount,saved}=setupUi(t);
  const storage="carproof.guide.v1";
  const check={display:"Check this VIN",evidence:"The evidence was shown.",model:defaultModel,reply:question,clarification:false};
  const clarifying={display:"I commute in the city.",model:defaultModel,reply:question};
  saved.set(storage,JSON.stringify([clarifying,...Array(7).fill(check),
    {...clarifying,clarification:true,display:"Evet.",reply:{message:"How many people ride with you?",cars:[]}}]));
  const api=t.mock.method(globalThis,"fetch",async (_url,{body})=>{
    const request=JSON.parse(body);
    assert.equal(request.history.length,12);
    assert.equal(request.history.filter(turn=>turn.clarification===true).length,2);
    assert.match(guideMessages(request)[0].content,/Recommend now/);
    return Response.json({message:"A compact option.",cars:[
      {make:"Togg",model:"T10X",fit:"Room for your family.",tradeoff:"Check where you can charge."}
    ]});
  });
  const $=mount();
  $("chatInput").value="4 kişiyiz.";
  await $("composer").onsubmit({preventDefault(){}});
  assert.equal(api.mock.callCount(),1);
  assert.equal($("guideError").textContent,"");
  assert.match($("thread").children.at(-1).children[1].textContent,/A compact option/);
});

test("standalone Guide surfaces provider selector, prefills non-OpenRouter tab BYOK setup, and supports Otari chat & vision",async t=>{
  const {mount}=setupUi(t,null);
  t.mock.method(OtariConnect,"isAvailable",()=>true);
  const otariKey="otk_test_mozilla_otari";
  saveTabByokSetup({router:OtariConnect.ROUTER,model:OtariConnect.MODEL,key:otariKey});
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url instanceof URL) return new Response("sample",{headers:{"Content-Type":"image/jpeg"}});
    calls.push({url,headers:options.headers,body:JSON.parse(options.body)});
    return completion(JSON.stringify(options.body.includes("data:image/")?{kind:"badge",badge:"AWD"}:question));
  });
  const $=mount();
  assert.equal($("guideQuickProvider").hidden,false);
  assert.equal($("guideQuickProviderSelect").value,"otari");
  assert.equal($("chatModel").value,"custom");
  assert.equal($("guideProvider").hidden,false);
  assert.equal($("guideBaseUrl").value,OtariConnect.ROUTER);
  assert.equal($("guideCustomModel").value,OtariConnect.MODEL);
  assert.equal($("guideCustomKey").value,otariKey);
  assert.equal($("guideAuth").hidden,true);
  assert.equal($("guideOtariConnect").hidden,true);
  await $("demoPair").onclick();
  assert.equal($("guideAuth").hidden,true);
  await sendMessage($,"Is this AWD?");
  assert.equal(calls.length,3);
  for (const call of calls) {
    assert.equal(call.url,OtariConnect.ROUTER+"/chat/completions");
    assert.equal(call.headers.Authorization,"Bearer "+otariKey);
  }
  // Switching quick provider clears key requirement for Otari Connect visibility when key is empty.
  $("guideDisconnect").onclick();
  assert.equal($("guideOtariConnect").hidden,false);
  $("guideQuickProviderSelect").value="openrouter";
  $("guideQuickProviderSelect").onchange();
  assert.notEqual($("chatModel").value,"custom");
});

test("model.onfocus does not prematurely bind keys into usedKeys before submission",async t=>{
  const {mount}=setupUi(t,null);
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:"gpt-5.5"}]})
    :completion(JSON.stringify(question)));
  const $=mount();
  selectChat($,"custom");
  chooseProvider($,"openai");
  const focusKey="sk-proj-focus-only";
  enter($,"guideCustomKey",focusKey);
  await $("guideCustomModel").onfocus();
  // Because model.onfocus did not permanently bind into usedKeys, a non-key model check works cleanly
  // and switching to a different key/provider still works when submitted.
  enter($,"guideCustomModel","gpt-5.5");
  await sendMessage($);
  assert.equal(api.mock.callCount(),2);
  assert.equal(api.mock.calls[1].arguments[0],"https://api.openai.com/v1/chat/completions");
});

test("readWithKey and Seller tools support Otari, Anthropic, Gemini, OpenAI, and generic sk- keys on DeepSeek",async t=>{
  assert.equal(providerForKey("otk_v1_eu_abc"),"otari_eu");
  assert.equal(providerForKey("otk_abc"),"otari");
  assert.equal(providerForKey("sk-ant-abc"),"anthropic");
  assert.equal(providerForKey("sk-or-abc"),"openrouter");
  assert.equal(providerForKey("sk-proj-abc"),"openai");
  assert.equal(providerForKey("sk-generic"),"openai");
  assert.equal(providerForKey("sk-generic",{strict:true}),undefined);

  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push({url,headers:options.headers,body:JSON.parse(options.body)});
    if (url.startsWith("https://api.anthropic.com/")) {
      const text=options.body.includes('"type":"image"')
        ?JSON.stringify({kind:"badge",badge:"AWD",comment:"Anthropic badge."})
        :JSON.stringify({action:"stop",reason:"Anthropic decision."});
      return Response.json({content:[{type:"text",text}],usage:{}});
    }
    return completion(options.body.includes("image_url")
      ?JSON.stringify({kind:"badge",badge:"AWD",comment:"Vision badge."})
      :JSON.stringify({action:"stop",reason:"Provider decision."}));
  });

  // Anthropic multimodal + decision via Seller tools services()
  const anthropicApi=services({
    branch:"a",
    model:"custom",
    key:"sk-ant-test-only",
    custom:{baseUrl:providers.anthropic.baseUrl,model:"claude-sonnet-4-6"},
    mode:"demo",
  });
  const doc=await anthropicApi.read("data:image/jpeg;base64,/9j/4AAQ");
  assert.equal(doc.type,"badge");
  assert.equal(doc.label,"AWD");
  const decision=await anthropicApi.decide({allowed:["stop"]});
  assert.equal(decision.action,"stop");
  assert.equal(calls[0].url,"https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].headers["x-api-key"],"sk-ant-test-only");
  assert.equal(calls[0].body.messages[0].content[0].type,"image");
  assert.equal(calls[1].url,"https://api.anthropic.com/v1/messages");

  // Otari vision + decision
  const otariDoc=await readWithKey("data:image/jpeg;base64,/9j/4AAQ","otk_test_only",{baseUrl:providers.otari.baseUrl,model:OtariConnect.MODEL});
  assert.equal(otariDoc.label,"AWD");
  assert.equal(calls[2].url,OtariConnect.ROUTER+"/chat/completions");

  // Generic sk- key allowed on DeepSeek without false OpenAI host mismatch
  const deepseekDecision=await decideWithKey("custom",{allowed:["stop"]},"sk-deepseek-key",{baseUrl:providers.deepseek.baseUrl,model:"deepseek-chat"});
  assert.equal(deepseekDecision.action,"stop");
  assert.equal(calls[3].url,"https://api.deepseek.com/chat/completions");
});

test("investigate accepts custom model mode with a keyless local provider",async t=>{
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"http://127.0.0.1:8081/v1/chat/completions");
    const state=JSON.parse(JSON.parse(options.body).messages[1].content);
    return completion(JSON.stringify({action:"stop",reason:"Stopping for local test."}));
  });
  const api=services({
    branch:"a",
    model:"custom",
    key:"",
    custom:{baseUrl:"http://127.0.0.1:8081/v1",model:"Qwen4-35B-A3B"},
    mode:"demo",
  });
  const outcome=await investigate({...api,consent:{gallery:true,listingVins:true,model:true,photo:false},approveNew:()=>false});
  assert.equal(outcome.model,"custom");
  assert.equal(outcome.status,"stopped");
  assert.equal(outcome.error,undefined);
});

test("provider widget remembers saved baseUrl, model, key and recent model suggestions when switching providers",async t=>{
  const {mount}=setupUi(t,null);
  t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:"gpt-5.5"}]})
    :completion(JSON.stringify(question)));
  const $=mount();
  selectChat($,"custom");

  // Local provider setup on Other
  chooseProvider($,"other");
  enter($,"guideBaseUrl","http://127.0.0.1:8081/v1");
  enter($,"guideCustomModel","Qwen4-35B-A3B");
  await sendMessage($);
  assert.equal($("guideError").textContent,"");

  // Switch to OpenAI and test another model + key
  chooseProvider($,"openai");
  assert.equal($("guideBaseUrl").value,"https://api.openai.com/v1");
  assert.equal($("guideCustomModel").value,"gpt-5.5");
  enter($,"guideCustomModel","gpt-5.4");
  enter($,"guideCustomKey","sk-proj-judge-key");
  await sendMessage($);
  assert.equal($("guideError").textContent,"");

  // Switching back to Other restores local baseUrl, Qwen4-35B-A3B, and recent datalist option
  chooseProvider($,"other");
  assert.equal($("guideBaseUrl").value,"http://127.0.0.1:8081/v1");
  assert.equal($("guideCustomModel").value,"Qwen4-35B-A3B");
  assert.equal($("guideCustomKey").value,"");
  assert.ok($("guideModelSuggestions").children.some(o=>o.value==="Qwen4-35B-A3B"));

  // Switching back to OpenAI restores gpt-5.4, OpenAI key, and remembers gpt-5.4 in suggestions
  chooseProvider($,"openai");
  assert.equal($("guideBaseUrl").value,"https://api.openai.com/v1");
  assert.equal($("guideCustomModel").value,"gpt-5.4");
  assert.equal($("guideCustomKey").value,"sk-proj-judge-key");
  assert.ok($("guideModelSuggestions").children.some(o=>o.value==="gpt-5.4"));
});

test("pasting an Otari key into the Guide key box switches automatically to Otari",async t=>{
  const {mount}=setupUi(t,null);
  const requests=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    requests.push({url,options});
    return completion(JSON.stringify(question));
  });
  const $=mount();
  selectChat($,defaultModel);
  enter($,"guideKey","otk_test_otari_auto_switch");
  assert.equal($("chatModel").value,"custom");
  assert.equal($("guideProviderSelect").value,"otari");
  assert.equal($("guideBaseUrl").value,OtariConnect.ROUTER);
  assert.equal($("guideCustomModel").value,OtariConnect.MODEL);
  assert.equal($("guideCustomKey").value,"otk_test_otari_auto_switch");
  assert.equal($("guideKey").value,"");
  await sendMessage($);
  assert.equal($("guideError").textContent,"");
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,OtariConnect.ROUTER+"/chat/completions");
  assert.equal(requests[0].options.headers.Authorization,"Bearer otk_test_otari_auto_switch");
});

test("Otari Connect targets api.otari.ai / eu.api.otari.ai instead of bare otari.ai",async t=>{
  assert.equal(OtariConnect.AUTHORIZE_URL,"https://api.otari.ai/api/v1/oauth/apps/authorize");
  assert.equal(OtariConnect.EU_AUTHORIZE_URL,"https://eu.api.otari.ai/api/v1/oauth/apps/authorize");
  const {mount}=setupUi(t,null);
  t.mock.method(OtariConnect,"isAvailable",()=>true);
  let assigned="";
  location.href="https://youownauto.vercel.app/";
  location.assign=url=>{assigned=url;};
  const $=mount();
  selectChat($,"custom");
  chooseProvider($,"otari");
  await $("guideOtariConnect").onclick();
  assert.ok(assigned.startsWith("https://api.otari.ai/api/v1/oauth/apps/authorize"));
  chooseProvider($,"otari_eu");
  await $("guideOtariConnect").onclick();
  assert.ok(assigned.startsWith("https://eu.api.otari.ai/api/v1/oauth/apps/authorize"));
});

test("without a provider the Guide shows two choices, and no key means straight to OpenRouter",async t=>{
  const {mount,saved}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const connect=t.mock.method(OpenRouterConnect,"connect",async()=>{});
  const $=mount();
  assert.equal($("guideStart").hidden,false);
  assert.equal($("guideSettings").hidden,true,"no form before a choice");
  assert.equal($("chatModel").hidden,true);
  $("chatInput").value="A small car for two kids";
  await $("startOpenRouter").onclick();
  assert.equal(connect.mock.callCount(),1,"one click opens the sign-in");
  assert.equal(saved.get("carproof.guide.v1.draft"),"A small car for two kids");

  const later=mount({status:"connected"});
  assert.equal(later("chatInput").value,"A small car for two kids","the message is still there after the sign-in");
  assert.equal(saved.has("carproof.guide.v1.draft"),false);
});

test("a VIN in an unsent message is not kept for the sign-in",async t=>{
  const {mount,saved}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  t.mock.method(OpenRouterConnect,"connect",async()=>{});
  const $=mount();
  $("chatInput").value="Is 5N1AT2MV8KC000001 all-wheel drive?";
  await $("startOpenRouter").onclick();
  assert.equal(saved.has("carproof.guide.v1.draft"),false);
});

test("choosing \"I have an API key\" opens one short form, and back returns to the choices",t=>{
  const {mount}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const $=mount();
  $("startKey").onclick();
  assert.equal($("guideStart").hidden,true);
  assert.equal($("guideSettings").hidden,false);
  assert.equal($("guideSettings").open,true);
  assert.equal($("guideProvider").hidden,false);
  assert.equal($("guideProviderField").hidden,true,"one provider menu, not two");
  assert.equal($("guideBaseField").hidden,true,"a known provider needs no address");
  $("guideQuickProviderSelect").value="other";
  $("guideQuickProviderSelect").onchange();
  assert.equal($("guideBaseField").hidden,false);
  $("guideBack").onclick();
  assert.equal($("guideStart").hidden,false);
  $("startKey").onclick();
  $("guideCustomKey").value="sk-ant-test-only";
  $("guideCustomKey").oninput();
  assert.equal($("guideQuickProviderSelect").value,"anthropic");
  assert.equal($("guideBack").hidden,true);
  assert.equal($("guideStart").hidden,true);
});

test("a message sent before connecting stays in the box and calls nobody",async t=>{
  const {mount}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const api=t.mock.method(globalThis,"fetch",async()=>{throw Error("must not be called");});
  const $=mount();
  await sendMessage($,"Which car should I buy?");
  assert.equal(api.mock.callCount(),0);
  assert.equal($("chatInput").value,"Which car should I buy?");
  assert.match($("guideError").textContent,/connect/i);
  assert.equal($("guideStart").hidden,false);
});

test("where OpenRouter sign-in cannot run, the first choice explains how to get a free key",async t=>{
  const {mount}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>false);
  const connect=t.mock.method(OpenRouterConnect,"connect",async()=>{});
  const $=mount();
  await $("startOpenRouter").onclick();
  assert.equal(connect.mock.callCount(),0);
  assert.equal($("guideAuth").hidden,false);
  assert.match($("guideError").textContent,/openrouter\.ai\/settings\/keys/);
});

test("on the home page the Guide picks up the key that the agent panel received",async t=>{
  const {mount,saved}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const events=new EventTarget();
  for (const name of ["addEventListener","dispatchEvent"]) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value:events[name].bind(events),configurable:true,writable:true});
    t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);
  }
  saved.set("carproof.guide.v1.signIn","1");
  saved.set("carproof.guide.v1.model","custom");
  const $=mount(null);
  assert.equal($("guideStart").hidden,true,"no choices while the sign-in finishes");
  assert.match($("workingText").textContent,/sign-in/i);
  OpenRouterConnect.saveKey(connectedToken);
  events.dispatchEvent(new Event("yourownauto:assistant-ready"));
  assert.equal($("working").hidden,true);
  assert.equal($("chatModel").value,OpenRouterConnect.MODEL);
  assert.equal($("guideConnection").hidden,false);
  assert.equal($("guideStart").hidden,true);
  assert.equal(saved.has("carproof.guide.v1.signIn"),false);

});

test("a sign-in that was given up on the home page brings the choices back",t=>{
  const {mount,saved}=setupUi(t,null);
  t.mock.method(OpenRouterConnect,"isAvailable",()=>true);
  const events=new EventTarget();
  const old=Object.getOwnPropertyDescriptor(globalThis,"addEventListener");
  Object.defineProperty(globalThis,"addEventListener",{value:events.addEventListener.bind(events),configurable:true,writable:true});
  t.after(()=>old?Object.defineProperty(globalThis,"addEventListener",old):delete globalThis.addEventListener);
  saved.set("carproof.guide.v1.signIn","1");
  const $=mount(null);
  events.dispatchEvent(new Event("yourownauto:assistant-ready"));
  assert.equal($("guideStart").hidden,false);
  assert.match($("guideError").textContent,/not finished/);
});

test("hosted chat shows no connection choices",t=>{
  const {mount}=setupUi(t);
  const $=mount();
  assert.equal($("guideStart").hidden,true);
  assert.equal($("guideSettings").hidden,false);
  assert.equal($("chatModel").hidden,false);
});
