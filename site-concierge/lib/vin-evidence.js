// MIT. Browser and Node 22+; no I/O or model dependencies.
const normalize = value => typeof value === "string" ? value.trim().toUpperCase() : "";
const weights = [8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];
const map = new Map();
for (const letters of ["ABCDEFGH","JKLMN.P.R",".STUVWXYZ"]) {
  [...letters].forEach((letter,i) => map.set(letter, i+1));
}

// North American VIN, including its check digit. Never strip embedded punctuation.
export function vinOf(raw) {
  const vin = normalize(raw);
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
  const sum = [...vin].reduce((s,c,i) => s + weights[i] * (map.get(c) ?? Number(c)), 0);
  return vin[8] === "0123456789X"[sum % 11] ? vin : null;
}

export function compareAwd(value) {
  const drive = normalize(value).replace(/\s+/g, " ");
  if (/^(AWD|ALL[- ]WHEEL DRIVE|AWD\/ALL[- ]WHEEL DRIVE)$/.test(drive)) return "confirmed";
  if (/^(4X2|[FR]WD|2WD|FRONT[- ]WHEEL DRIVE|REAR[- ]WHEEL DRIVE|[FR]WD\/(FRONT|REAR)[- ]WHEEL DRIVE)$/.test(drive)) return "conflict";
  return drive ? "unclear" : "unchecked";
}

// The sample market's body styles. Older NHTSA classes (CAR, MPV, TRUCK) are no longer listing values.
export const BODY_STYLES = ["SUV","SEDAN","HATCHBACK","COUPE","CONVERTIBLE","WAGON","PICKUP","MINIVAN","VAN"];

export function targets(search, budget, bodyStyle="SUV", requireAwd=true) {
  if (!BODY_STYLES.includes(bodyStyle)) throw Error("Invalid vehicle type");
  if (!Array.isArray(search?.results) || !Number.isFinite(budget) || budget <= 0) throw Error("Invalid search");
  const cars = [], excluded = [], seen = new Set();
  let open = search.truncated !== false;
  for (const item of search.results) {
    const vin = vinOf(item?.vin);
    const reason = normalize(item?.bodyStyle) !== bodyStyle ? "body"
      : requireAwd && compareAwd(item.claimed?.drivetrain) !== "confirmed" ? "drive"
      : !Number.isFinite(item.askingPrice) || item.askingPrice <= 0 || item.askingPrice >= budget ? "price"
      : !vin ? "vin" : seen.has(vin) ? "duplicate" : null;
    if (reason) {
      if (reason === "vin") open = true;
      excluded.push({item, reason});
    } else {
      seen.add(vin);
      cars.push({...item, vin});
    }
  }
  return {cars, excluded, open, budget,...(bodyStyle!=="SUV"?{bodyStyle}:{}),...(!requireAwd?{requireAwd:false}:{})};
}

export function assess(car, response) {
  const vin = vinOf(car.vin);
  if (!response || response.error) return {vin, status:"missing", reason:response?.error || "timeout"};
  if (response.ok !== true || !Array.isArray(response.audits) || !vin) return {vin,status:"error",reason:"batch"};
  const matches = response.audits.filter(a => vinOf(a?.vin) === vin);
  if (!matches.length) return {vin,status:"missing",reason:"no-match"};
  if (matches.length > 1) return {vin,status:"error",reason:"duplicate"};
  const [a] = matches;
  const d = a.decoded;
  if (a.ok !== true || !d || vinOf(d.vin) !== vin || d.errorCode !== "0") {
    return {vin,status:"error",reason:a.reason || "decode"};
  }
  const identity = ["year","make","model"].every(k => car.claimed[k] &&
    normalize(String(car.claimed[k])) === normalize(String(d[k] ?? "")));
  const drive = d.drivetrain || "";
  return {vin, status:"matched", drive, comparison:compareAwd(drive), identity, source:a.source, at:a.at};
}

export function supported(row) {
  return row?.status === "matched" && row.identity === true && row.comparison === "confirmed";
}

// Reconstruct the final state from receipts, never from counters or model text.
export function review(plan, receipts) {
  const rows = new Map(plan.cars.map(c => [c.vin,{vin:c.vin,status:"unsent"}]));
  const byVin = new Map(plan.cars.map(c => [c.vin,c]));
  const invalid = [];
  for (const [i,receipt] of receipts.entries()) {
    const {vins, response, id} = receipt;
    if (id !== i+1 || !Array.isArray(vins) || !vins.length || vins.length > 5 ||
        new Set(vins).size !== vins.length || vins.some(v => !rows.has(v) ||
          rows.get(v).status !== (receipt.retry ? "missing" : "unsent"))) {
      invalid.push(i+1);
      continue;
    }
    for (const v of vins) rows.set(v, {...assess(byVin.get(v),response), request:id});
  }
  const results = [...rows.values()];
  const matched = results.filter(r => r.status === "matched").length;
  const missing = results.filter(r => r.status !== "matched").map(r => r.vin);
  const unchecked = results.filter(r => r.status === "matched" && r.comparison === "unchecked").map(r => r.vin);
  const complete = !plan.open && !invalid.length && !missing.length && !unchecked.length;
  return {results, matched, missing, unchecked, invalid, complete};
}

async function fingerprint(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2,"0")).join("");
}

export async function verifyReport(search, budget, report, bodyStyle="SUV", requireAwd=true) {
  const plan = targets(search,budget,bodyStyle,requireAwd);
  const expected = review(plan,report.receipts);
  return !expected.invalid.length && JSON.stringify(expected) === JSON.stringify(report.summary)
    && report.sha256 === await fingerprint({version:1,plan,receipts:report.receipts,summary:expected});
}

// A failed second call never overwrites the first five. A retry only sends missing VINs.
export function auditSession(search, budget, bodyStyle="SUV", requireAwd=true) {
  const plan = targets(structuredClone(search),budget,bodyStyle,requireAwd);
  const receipts = [];
  let busy = false;
  async function run(send, {retry=false, allow=()=>true, timeout=20000, onBatch=()=>{}}={}) {
    if (busy) throw Error("Audit in progress.");
    busy = true;
    try {
      const queue = review(plan,receipts).results.filter(r=>r.status === (retry ? "missing" : "unsent"));
      for (let i=0; i<queue.length; i+=5) {
        const vins = queue.slice(i,i+5).map(r=>r.vin);
        if (!await allow([...vins],retry)) break;
        const controller = new AbortController();
        let timer, response;
        try {
          response = await Promise.race([
            send([...vins],controller.signal),
            new Promise(resolve=>{timer=setTimeout(()=>{resolve(null);controller.abort();},timeout);})
          ]);
        } catch { response = {error:"network"}; }
        finally { clearTimeout(timer); }
        receipts.push({id:receipts.length+1,retry,vins,response:structuredClone(response ?? null)});
        onBatch(structuredClone(receipts.at(-1)),review(plan,receipts));
      }
      const summary = review(plan,receipts);
      const sha256 = await fingerprint({version:1,plan,receipts,summary});
      return structuredClone({receipts,summary,sha256});
    } finally { busy = false; }
  }
  return {run};
}
