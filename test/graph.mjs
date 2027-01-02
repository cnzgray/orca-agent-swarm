// Optional browser test with a disposable Chromium profile and synthetic native mail.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { seed, clean } from "./sandbox.mjs";
import activate, { deactivate } from "../worker.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({executablePath:process.env.CHROMIUM});
process.env.HOME = process.env.USERPROFILE = process.env.SWARM_FIXTURE_DIR;
try {
  let request;
  activate({panels:{handle:(_,fn) => request=fn},storage:{keys:async()=>[]}});
  const view = await request({action:"view",id:seed(),locale:"en"});
  const second = await request({action:"view",id:seed(2),locale:"en"});
  const errors = [], layouts = new Map();
  let reject = false;
  function bridge(p) {
    if (p.action === "layoutGet") return {layout:layouts.get(p.id === "current" ? view.id : p.id) || []};
    if (p.action === "layoutSet") {
      if (reject) throw Error("storage unavailable");
      layouts.set(p.id,p.layout);
      return {};
    }
    if (p.action === "view") return p.id === second.id ? second : view;
    if (p.action === "list") return { rows: [], projects: [], defaultScope: "all" };
    return [];
  }
  async function decode(page,bytes) {
    return page.evaluate(async input => {
      const decoder = new ImageDecoder({data:Uint8Array.from(input),type:"image/gif"});
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      const frames = new Set();
      for (let frameIndex=0;frameIndex<count;frameIndex++) {
        const {image} = await decoder.decode({frameIndex});
        const canvas = document.createElement("canvas");
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        canvas.getContext("2d").drawImage(image,0,0);
        frames.add(canvas.toDataURL());
        image.close();
      }
      decoder.close();
      return [count,frames.size];
    },bytes);
  }
  const page = await browser.newPage({viewport:{width:320,height:800}});
  page.setDefaultTimeout(4000);
  page.on("pageerror",e => errors.push(e.message));
  await page.exposeFunction("bridge",bridge);
  await page.addInitScript(() => {
    window.orca = {locale:"en",plugin:{request:(_,p)=>window.bridge(p)},host:{
      async call(method,p) {
        window.saved = {method,bytes:[...new Uint8Array(p.data)],gesture:navigator.userActivation.isActive};
        return {status:"cancelled"};
      }
    }};
  });
  await page.goto(new URL("../panel.html",import.meta.url).href);
  async function run(id) {
    await page.evaluate(id=>navigate(id),id);
    await page.click("#tab-network");
    await page.waitForSelector("#graph g");
  }
  async function assertConnected() {
    const gaps = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll("#graph .node")].map(c => {
        const {x,y,width} = c.getBoundingClientRect();
        return {x:x+width/2,y:y+width/2,r:width/2};
      });
      return [...document.querySelectorAll("#graph .route")].map(path => {
        const ends = [0,path.getTotalLength()].map(length => {
          const p = path.getPointAtLength(length).matrixTransform(path.getScreenCTM());
          return Math.min(...nodes.map(n => Math.abs(Math.hypot(p.x-n.x,p.y-n.y)-n.r)));
        });
        return ends.map(gap => Math.round(gap*100)/100);
      });
    });
    assert.ok(gaps.length && gaps.flat().every(gap => gap < .5),
      `Route endpoints must meet node outlines; gaps in px: ${JSON.stringify(gaps)}`);
  }
  async function clearPaths(count) {
    const issues=await page.evaluate(count=>{
      const routes=[...document.querySelectorAll("#graph .route")];
      const obstacles=[...document.querySelectorAll("#graph .label,#graph g > circle:not(.receiving)")].map(e=>{
        const r=e.getBoundingClientRect();
        return {r,label:e.classList.contains("label"),name:e.parentNode.dataset.member};
      });
      const seen=[], issues=new Set();
      if(routes.length!==count) issues.add("missing routes");
      for (const path of routes) {
        const length=path.getTotalLength(), matrix=path.getScreenCTM();
        const at=n=>path.getPointAtLength(n).matrixTransform(matrix);
        const tip=at(length);
        if (seen.some(p=>Math.hypot(tip.x-p.x,tip.y-p.y)<7)) issues.add("crowded arrows "+path.getAttribute("aria-label")+" "+Math.min(...seen.map(p=>Math.hypot(tip.x-p.x,tip.y-p.y))));
        seen.push(tip);
        for(let n=0;n<=length;n+=1) {
          const {x,y}=at(n);
          for(const {r,label,name} of obstacles) {
            const gap=label ? Math.max(r.left-x,x-r.right,r.top-y,y-r.bottom) :
              Math.hypot(x-r.x-r.width/2,y-r.y-r.height/2)-r.width/2;
            if(gap<(label?1:r.width<25?1:-.5))
              issues.add(path.getAttribute("aria-label")+" intersects "+name+(label?" label":r.width<25?" badge":" node"));
          }
        }
      }
      return [...issues];
    },count);
    assert.deepEqual(issues,[]);
  }
  await run(view.id);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  await assertConnected();
  await page.evaluate(()=>window.openMail = query => window.pairQuery=query);
  const edge = page.locator(".route").first();
  const [x,y] = await edge.evaluate(path=>{
    const point = path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM());
    return [point.x,point.y];
  });
  await page.mouse.click(x,y);
  assert.deepEqual(await page.evaluate(()=>window.pairQuery),{pair:["coordinator","api"],seq:1});
  await page.evaluate(()=>window.pairQuery=null);
  await edge.press("Enter");
  assert.deepEqual(await page.evaluate(()=>window.pairQuery),{pair:["coordinator","api"],seq:1});
  await page.click("#advancedToggle");
  await page.clock.install({time:0});
  await page.clock.pauseAt(1000);
  await page.locator("#replay").dispatchEvent("click");
  for (const [rate,ms] of [["5",160],["10",80],["20",40]]) {
    if (rate !== "5") await page.selectOption("#rate",rate);
    assert.equal(await page.inputValue("#rate"),rate);
    await page.clock.runFor(ms-1);
    assert.match(await page.innerText("#event"),/#1 /);
    await page.clock.runFor(1);
    assert.match(await page.innerText("#event"),/#2 /);
    await page.locator("#goLive").dispatchEvent("click");
    if (rate !== "20") await page.locator("#replay").dispatchEvent("click");
  }
  await page.clock.resume();
  await page.selectOption("#rate","1");
  await page.click("#replay");
  await page.waitForSelector("animateMotion",{state:"attached"});
  const flight = page.locator(".flight").first();
  const start = await flight.evaluate(e=>e.getCTM().e);
  await page.waitForFunction(x=>document.querySelector(".flight").getCTM().e > x+4,start);
  assert.equal(await flight.evaluate(e=>getComputedStyle(e).visibility),"visible");
  await page.click("#replay");
  await page.selectOption("#rate","2");
  await page.click("#nextFrame");
  assert.match(await page.innerText("#event"),/#2 /);
  await page.click("#prevFrame");
  assert.match(await page.innerText("#event"),/#1 /);
  await page.fill("#jumpIndex","2");
  await page.press("#jumpIndex","Enter");
  assert.match(await page.innerText("#event"),/#2 /);
  await page.evaluate(()=>{
    const replay = [...data.replay,{...data.replay[0],seq:10}];
    detail({...data,replay});
  });
  assert.match(await page.innerText("#event"),/#2 /);
  await page.evaluate(()=>detail({...data,replay:data.replay.slice(2)}));
  assert.equal(await page.innerText("#event"),"");
  await page.evaluate(()=>detail({...data,replay:[...data.replay,{...data.replay[0],seq:11}],
    members:[...data.members,{...data.members[1],name:"more",report:"done",state:"idle"}]}));
  assert.equal(await page.locator(".arrival").count(),1);
  assert.equal(await page.locator(".receiving").count(),1);
  assert.equal(await page.locator("animateMotion").count(),1);
  await page.click("#viewToggle");
  await page.check("#hideDone");
  assert.equal(await page.locator("#viewToggle.filtered").count(),1);
  assert.equal(await page.locator('#graph [data-member="more"]').count(),0);
  await page.uncheck("#hideDone");
  await page.check("#hideIdle");
  assert.equal(await page.locator('#graph [data-member="more"]').count(),0);
  await page.uncheck("#hideIdle");
  await page.click("#viewToggle");
  const api = page.locator('#graph g[data-member="api"]');
  const box = await api.locator(".node").boundingBox();
  await page.mouse.move(box.x+18,box.y+18);
  await page.mouse.down();
  await page.mouse.move(box.x-40,box.y-55,{steps:4});
  await page.mouse.up();
  await page.waitForTimeout(80);
  assert.equal(layouts.get(view.id)[0][0],"api");
  await page.click("#replay");
  await run(second.id);
  assert.equal(await page.innerText("#event"),"");
  await run(view.id);
  await page.waitForFunction(()=>positions.has("api"));
  reject = true;
  await page.click("#advancedToggle");
  await page.click("#viewToggle");
  await page.click("#resetLayout");
  await page.getByText(/Layout storage unavailable/).waitFor();
  await page.emulateMedia({reducedMotion:"reduce",colorScheme:"dark"});
  await page.click("#replay");
  assert.equal(await page.locator("animateMotion").count(),0);
  await page.click("#goLive");
  await page.click("#gifToggle");
  await page.click("#generateGif");
  await page.click("#saveGif");
  const saved = await page.evaluate(()=>window.saved);
  assert.equal(saved.method,"files.saveAs");
  assert.ok(saved.gesture);
  assert.equal(await page.innerText("#gifResult"),"Cancelled");
  const [frames,distinct] = await decode(page,saved.bytes);
  assert.ok(frames >= 8 && distinct >= 4);
  await page.evaluate(()=>window.orca.host.call = async () => { throw Error("denied"); });
  await page.click("#saveGif");
  assert.match(await page.innerText("#gifResult"),/Could not save/);
  await page.click("#prevFrame");
  await page.click("#prevFrame");
  assert.ok(await page.isHidden("#saveGif"));
  await page.evaluate(()=>{
    const replay = Array.from({length:30},(_,i)=>({...data.replay[0],seq:i+1}));
    detail({...data,replay});
    seek(-1);
  });
  assert.match(await page.innerText("#gifRange"),/20 .*#11–30/);
  await page.evaluate(()=>seek(3));
  assert.match(await page.innerText("#gifRange"),/4 .*#1–4/);
  assert.match(await page.innerText("#gifResult"),/Content changed/);
  const tab = await browser.newPage({viewport:{width:820,height:680}});
  tab.setDefaultTimeout(5000);
  tab.on("pageerror",e=>errors.push(e.message));
  await tab.exposeFunction("editorBridge",
    p => p.action === "surface" ? "editor" : bridge(p));
  await tab.addInitScript(({ run }) => {
    window.orca = {
      locale: "en",
      document: { get: async () => ({ version: 1, readOnly: false,
        content: { kind: "text", text: JSON.stringify({ run }) } }) },
      plugin: { request: (_, p) => window.editorBridge(p) },
      on: () => ({ dispose() {} }),
      host: { call: async (method, p) => {
        if (method !== "files.saveAs") return { status: "cancelled" };
        window.saved = { method, suggestedName: p.suggestedName, bytes: [...new Uint8Array(p.data)],
          gesture: navigator.userActivation.isActive };
        return { status: "saved" };
      } },
    };
  }, { run: view.id });
  await tab.goto(new URL("../panel.html", import.meta.url).href);
  await tab.click("#tab-network");
  await tab.waitForFunction(()=>positions.has("api"));
  await tab.click("#advancedToggle");
  await tab.click("#gifToggle");
  await tab.click("#generateGif");
  await tab.click("#saveGif");
  const tabSaved = await tab.evaluate(() => window.saved);
  assert.equal(tabSaved.method, "files.saveAs");
  assert.equal(tabSaved.suggestedName, "swarm.gif");
  assert.equal((await decode(tab, tabSaved.bytes))[0], frames);
  await tab.close();
  // A historical Run can have messages and no registered workers. Never
  // project display-only endpoints into the recipient or profile controls.
  const detached = {
    ...view, size:1, count:12, coordinatorUnbound:true, directives:[],
    members:[{...view.members[0],binding:null,presence:"unbound",state:"unknown"}],
    graphNodes:[{name:"term_secret_42",label:"Node 1"},{name:"review",label:"review"}],
    edges:[
      {author:"coordinator",target:"term_secret_42",weight:3},
      {author:"term_secret_42",target:"coordinator",weight:3},
      {author:"term_secret_42",target:"review",weight:3},
      {author:"review",target:"coordinator",weight:3},
    ],
  };
  detached.replay = Array.from({length:12},(_,i)=>({...detached.edges[i%4],seq:i+1,created:view.created}));
  await page.selectOption("#rate","5");
  await page.evaluate(d=>{
    detail({...d,members:[],graphNodes:[],size:0});
  },detached);
  assert.equal(await page.locator("#graph .external").count(),3);
  assert.equal(await page.locator("#graph .route").count(),4);
  assert.doesNotMatch(await page.textContent("#graph"),/term_secret_42/);
  assert.equal(await page.locator("#recipient option").count(),1);
  await page.evaluate(d=>{
    window.bridge = async p=>p.action==="view" ? data : {};
    detail(d);
    seek(-1);
  },detached);
  if (await page.isVisible("#gifOptions")) await page.click("#gifToggle");
  assert.equal(await page.locator("#graph .route").count(),4);
  assert.equal(await page.locator("#graph .external").count(),2);
  assert.equal(await page.locator("#recipient option").count(),2);
  assert.ok(await page.isDisabled("#recipient"));
  await page.locator("#graph .external").first().click();
  assert.equal(await page.innerText("#who"),"");
  assert.doesNotMatch(await page.textContent("#graph"),/term_secret_42/);
  assert.match(await page.textContent("#routes"),/term_secret_42/);
  assert.doesNotMatch(await page.evaluate(()=>[...gifScene.names.values()].join()),/term_secret_42/);
  await page.locator("#graph .route").nth(1).press("Enter");
  assert.deepEqual(await page.evaluate(()=>window.pairQuery),{pair:["term_secret_42","coordinator"],seq:1});
  async function shot(name) {
    if (!process.env.SHOTS) return;
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await page.screenshot({path:process.env.SHOTS+"/"+name+".png",animations:"disabled"});
  }
  for (const [lang,mode] of [["zh","dark"],["en","light"]]) {
    await page.evaluate(([lang,mode])=>{
      document.documentElement.className=mode;
      applyLocale(lang);
    },[lang,mode]);
    for (const width of [285,320,461,900]) {
      await page.setViewportSize({width,height:820});
      if (await page.isVisible("#advanced")) await page.click("#advancedToggle");
      assert.ok(await page.isHidden("#frameCount"));
      assert.equal(await page.locator("#graphBar button:visible").count(),2);
      assert.equal(await page.locator("#playbar input[type=range]").count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth === innerWidth));
      assert.ok(await page.isHidden("#availability"));
      await assertConnected();
      await shot("history-"+lang+"-"+width);
      await page.evaluate(d=>{
        const replay = Array.from({length:200},(_,i)=>({...d.replay[i%12],seq:i+1}));
        detail({...d,replay});
      },detached);
      await page.click("#advancedToggle");
      assert.equal(await page.inputValue("#jumpIndex"),"200");
      for (const invalid of ["201","0","","2.5"]) {
        await page.fill("#jumpIndex",invalid);
        await page.press("#jumpIndex","Enter");
        assert.ok(await page.isHidden("#frameCount"));
      }
      await page.fill("#jumpIndex","17");
      await page.click("#jumpTo");
      assert.equal(await page.innerText("#frameCount"),"17/200");
      assert.equal(await page.innerText("#goLive"),lang==="en"?"To latest":"回最新");
      assert.ok(await page.evaluate(()=>$("playbar").scrollWidth<=$("playbar").clientWidth));
      await page.evaluate(d=>{detail(d);seek(-1)},detached);
      if (width === 461) {
        await page.click("#prevFrame");
        assert.equal(await page.innerText("#frameCount"),"12/12");
        await page.click("#prevFrame");
        await page.click("#gifToggle");
        await shot("paused-"+lang);
        await page.click("#gifToggle");
        await page.click("#goLive");
      }
    }
  }
  await page.setViewportSize({width:320,height:820});
  await page.click("#gifToggle");
  await page.evaluate(()=>{
    window.encodeOriginal = encodeScene;
    encodeScene = async ()=>{throw Error("encoding failed")};
  });
  await page.click("#generateGif");
  await page.getByText("Encoding failed. Try again.").waitFor();
  await page.evaluate(()=>{
    encodeScene = job=>new Promise(resolve=>window.finishEncoding=()=>resolve(window.encodeOriginal(job)));
  });
  await page.click("#generateGif");
  assert.ok(await page.isDisabled("#generateGif"));
  await page.click("#viewToggle");
  assert.ok(await page.isVisible("#tools"));
  assert.ok(await page.isHidden("#gifOptions"));
  await shot("view-options");
  await page.evaluate(()=>window.finishEncoding());
  await page.waitForFunction(()=>$("gifMark").textContent==="✓");
  await page.click("#gifToggle");
  assert.ok(await page.isVisible("#saveGif"));
  assert.ok(await page.isHidden("#generateGif"));
  assert.ok(await page.isHidden("#tools"));
  assert.equal(await page.innerText("#gifResult"),"");
  await shot("history-gif");
  await page.evaluate(()=>{
    encodeScene=window.encodeOriginal;
    window.orca.host.call=async (_,p)=>{
      window.historyBytes=[...new Uint8Array(p.data)];
      return {status:"saved"};
    };
  });
  await page.click("#saveGif");
  assert.equal(await page.innerText("#gifResult"),"Saved");
  assert.equal((await decode(page,await page.evaluate(()=>window.historyBytes)))[0],48);
  await page.evaluate(d=>detail({...d,replay:d.replay.slice(0,1)}),detached);
  assert.ok(await page.isHidden("#saveGif"));
  for (const control of ["jumpIndex","prevFrame","nextFrame"]) assert.ok(await page.isDisabled("#"+control));
  await page.selectOption("#rate","5");
  await page.click("#replay");
  await page.getByRole("button",{name:"Play again"}).waitFor();
  assert.match(await page.innerText("#event"),/#1 .*Node 1/);
  await page.click("#goLive");
  assert.equal(await page.innerText("#event"),"");
  await page.evaluate(d=>detail({...d,replay:[],edges:[],directives:[
    {seq:1,id:"relay",author:"you",target:"coordinator",summary:"Example",created:d.created}
  ]}),detached);
  assert.ok(await page.isDisabled("#generateGif"));
  assert.match(await page.innerText("#gifRange"),/No mail/);
  await page.evaluate(d=>detail({...d,replay:[],edges:[],count:0}),detached);
  assert.ok(await page.isHidden("#transport"));
  assert.ok(await page.isHidden("#gifOptions"));
  assert.equal(await page.innerText("#noEvents"),"No events");
  await shot("history-empty");
  await page.click("#viewToggle");
  assert.ok(await page.isVisible("#resetLayout"));
  await page.click("#viewToggle");
  await page.setViewportSize({width:461,height:900});
  await page.evaluate(d=>{
    applyLocale("zh");
    document.documentElement.className="dark";
    const keys = ["coordinator","api","desktop","mobile","product","design","guest"];
    const graphNodes = keys.slice(1).map(name=>({name,label:name}));
    const edges = keys.slice(1).flatMap(name=>[
      {author:"coordinator",target:name,weight:3},{author:name,target:"coordinator",weight:3},
    ]);
    for (let i=1;i<5;i++) edges.push({author:keys[i],target:keys[i+1],weight:4});
    const replay = Array.from({length:52},(_,i)=>({...edges[i%16],seq:i+1,created:d.created}));
    detail({...d,graphNodes,edges,replay,count:52});
    seek(5);
  },detached);
  assert.equal(await page.locator("#graph .route").count(),16);
  await page.click("#advancedToggle");
  await shot("many");
  await clearPaths(16);
  await page.click("#advancedToggle");
  await page.click("#gifToggle");
  await shot("many-gif");
  await page.click("#gifToggle");
  await page.click("#advancedToggle");
  const remote = "term_abcdefghijklmnopqrstuvwxyz0123456789-abcdef0123456789";
  await page.evaluate(remote=>{
    const names = [remote,remote+"2","review","design"];
    const graphNodes = names.map((name,i)=>({name,label:i<2 ? "?afe00"+i : name}));
    const edges = names.map((author,i)=>({author,target:i===0 ? names[1] : "coordinator",weight:i+2}));
    detail({...data,graphNodes,edges,replay:edges.map((e,i)=>({...e,seq:i+1,created:data.created}))});
    seek(-1);
  },remote);
  await page.locator("#routes summary").first().press("Enter");
  for (const [lang,width] of [["zh",461],["en",285]]) {
    await page.setViewportSize({width,height:820});
    await page.evaluate(lang=>{
      document.documentElement.className=lang==="zh" ? "dark" : "light";
      applyLocale(lang);
      $("network").scrollTop=$("network").scrollHeight;
    },lang);
    await shot("routes-"+lang);
  }
  const reveal=page.locator("#routes .reveal").first();
  await reveal.press("Enter");
  assert.equal(await page.innerText("#routes .address"),remote+" → "+remote+"2");
  await page.evaluate(()=>draw(data));
  assert.ok(await reveal.evaluate(b=>b===document.activeElement && b.getAttribute("aria-expanded")==="true"));
  await shot("full-address");
  await page.locator("#routes .pair").first().press("Enter");
  assert.deepEqual(await page.evaluate(()=>window.pairQuery),{pair:[remote,remote+"2"],seq:1});
  await page.locator("#routes summary").first().press("Enter");
  await page.evaluate(d=>{
    document.documentElement.className="dark";
    applyLocale("zh");
    const names=["coordinator","product","designer","architect"];
    const members=names.map((name,i)=>({...d.members[0],name,state:"working",presence:"online",
      report:i ? i===1?"done":"working" : null}));
    names.push("guest");
    const edges=[[1,3],[0,2],[1,2],[2,1],[0,1],[1,0],[0,3],[0,4],[4,0]]
      .map(([a,b])=>({author:names[a],target:names[b],weight:2}));
    detail({...d,members,edges,participantCount:names.length,graphNodes:[{name:"guest",label:"?a1b2c3"}],
      replay:edges.map((e,i)=>({...e,seq:i+1,created:d.created}))});
    $("network").scrollTop=0;
    seek(-1);
  },detached);
  for (const width of [461,285,320,900]) {
    await page.setViewportSize({width,height:880});
    await page.waitForFunction(()=>$("graph").firstChild.viewBox.baseVal.width===$("graph").clientWidth);
    await shot("cross-"+width);
    await assertConnected();
    await clearPaths(9);
  }
  await page.setViewportSize({width:461,height:880});
  await page.waitForFunction(()=>$("graph").firstChild.viewBox.baseVal.width===461);
  const dragNode = await page.locator('#graph [data-member="product"] .node').boundingBox();
  await page.mouse.move(dragNode.x+18,dragNode.y+18);
  await page.mouse.down();
  await page.mouse.move(dragNode.x-34,dragNode.y-14,{steps:5});
  await page.mouse.up();
  await shot("dragged");
  await assertConnected();
  await clearPaths(9);
  await page.evaluate(()=>{
    positions.clear();
    const members=["coordinator","api","designer","product","mail","guide","review","alerts","docs","graph","verify","ui"]
      .map(name=>({...data.members[0],name}));
    const edges=members.slice(1).flatMap(({name},i)=>[
      {author:"coordinator",target:name,weight:1},
      {author:name,target:"coordinator",weight:8},
      {author:name,target:members[1+(i+4)%11].name,weight:1}
    ]);
    detail({...data,members,participantCount:members.length,graphNodes:[],edges,replay:edges.map((e,i)=>({...e,seq:i+1,created:data.created}))});
    seek(-1);
  });
  await shot("dense");
  await assertConnected();
  await clearPaths(33);
  const alpha=await page.locator(".route").evaluateAll(lines=>lines.map(line=>+line.getAttribute("opacity")));
  assert.ok(alpha[1]>alpha[0] && alpha[0]===alpha[2]);
  await page.evaluate(()=>{
    const edges=data.edges.map(e=>({...e,weight:e.weight===1 ? 8 : 1}));
    detail({...data,edges});
  });
  const reversed=await page.locator(".route").evaluateAll(lines=>lines.map(line=>+line.getAttribute("opacity")));
  assert.ok(reversed[1]<reversed[0]);
  for (const width of [461,320,285,900]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>detail({...data,
      members:[data.members[0],data.members.at(-1),...data.members.slice(1,-1)],
      edges:[...data.edges.slice(7),...data.edges.slice(0,7)]
    }));
    await assertConnected();
    await clearPaths(33);
    if (width===900) {
      for (const mode of ["dark","light"]) {
        await page.evaluate(mode=>{document.documentElement.className=mode;draw(data)},mode);
        await shot("dense-"+mode);
      }
    }
  }
  // Match the reported wide graph, including the historical read-only node.
  await page.setViewportSize({width:1122,height:1020});
  await page.mouse.move(0,0);
  await page.evaluate(d=>{
    document.activeElement.blur();
    $("graph").style.flex="0 0 741px";
    const names=["coordinator","architect","scout","qa","backend","designer","supervisor"];
    const members=names.slice(0,-1).map((name,i)=>({...d.members[0],name,presence:"online",
      state:[0,3,4].includes(i)?"working":"done",report:i ? [3,4].includes(i)?"working":"done" : null}));
    const edges=[[0,1,8],[0,2,2],[0,3,7],[0,4,8],[0,5,2],[0,6,7],
      [1,4,3],[4,3,6],[4,5,1]].flatMap(([a,b,weight])=>[
        {author:names[a],target:names[b],weight},
        {author:names[b],target:names[a],weight:Math.max(1,weight-1)}
      ]);
    edges.push({author:"scout",target:"architect",weight:1});
    detail({...d,members,edges,participantCount:names.length,count:edges.reduce((sum,e)=>sum+e.weight,0),graphNodes:[{name:"supervisor",label:"supervisor"}],
      replay:edges.map((e,i)=>({...e,seq:i+1,created:d.created}))});
    seek(-1);
  },detached);
  for (const mode of ["dark","light"]) {
    await page.evaluate(mode=>{document.documentElement.className=mode;draw(data)},mode);
    if (process.env.SHOTS) await page.locator("#graph").screenshot({
      path:process.env.SHOTS+"/seven-"+mode+".png",animations:"disabled"});
  }
  await assertConnected();
  await clearPaths(19);
  const inspectPairs=()=>page.evaluate(()=>{
    const points=[...document.querySelectorAll("#graph g[data-member]")].map(g=>g.transform.baseVal[0].matrix);
    const xs=points.map(p=>p.e), ys=points.map(p=>p.f);
    const ratio=(Math.max(...xs)-Math.min(...xs))/(Math.max(...ys)-Math.min(...ys));
    const routes=[...document.querySelectorAll("#graph .route")];
    const crossing=[];
    const samples=routes.map(path=>{
      const length=path.getTotalLength();
      return Array.from({length:101},(_,i)=>path.getPointAtLength(length*i/100));
    });
    function side(a,b,c) { return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x); }
    for (const [i,e] of data.edges.entries()) {
      const opposite=data.edges.findIndex(o=>o.author===e.target && o.target===e.author);
      if (opposite<=i) continue;
      const a=samples[i], b=samples[opposite];
      for(let j=1;j<a.length;j++) for(let k=1;k<b.length;k++){
        if(side(a[j-1],a[j],b[k-1])*side(a[j-1],a[j],b[k])<0 &&
           side(b[k-1],b[k],a[j-1])*side(b[k-1],b[k],a[j])<0)
          crossing.push(routes[i].textContent);
      }
    }
    return {ratio,crossing,distance:Math.hypot(xs[1]-xs[4],ys[1]-ys[4])};
  });
  const stats=await inspectPairs();
  assert.deepEqual(stats.crossing,[]);
  assert.ok(stats.ratio>1.4 && stats.ratio<1.8 && stats.distance<370);
  const slots=()=>page.locator("#graph g[data-member]").evaluateAll(nodes=>
    Object.fromEntries(nodes.map(g=>[g.dataset.member,g.getAttribute("transform")])));
  const original=await slots();
  await page.evaluate(()=>{
    detail({...data,edges:[...data.edges].reverse().map(e=>({...e,weight:e.weight+1}))});
    seek(4);
  });
  assert.deepEqual(await slots(),original);
  await page.evaluate(()=>{seek(-1);$("graph").style.flex=""});
  for (const width of [461,320,285]) {
    await page.setViewportSize({width,height:880});
    await page.evaluate(()=>draw(data));
    await shot("seven-"+width);
    await assertConnected();
    await clearPaths(19);
    assert.deepEqual((await inspectPairs()).crossing,[],String(width));
  }
  assert.deepEqual(errors,[]);
  console.log("PASS graph, layout, playback, isolated GIF decode",frames,distinct);
} finally {
  await browser.close();
  await deactivate();
  clean();
}
