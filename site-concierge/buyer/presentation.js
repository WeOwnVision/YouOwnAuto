import { compareAwd } from "../lib/vin-evidence.js";

// These are previews of the available sample responses. Only the check contacts a dealer.
export const previews = {
  a: "Ask for a VIN photo and compare it with the listing.",
  b: "Ask for a badge photo. Only the VIN record can confirm AWD.",
  c: "No photos available. Compare the VINs supplied in the listings.",
  custom: "Enter a dealer URL to check its inventory and available documents."
};

// Only show the current task. Detailed requests and replies stay in the downloadable receipts.
export function activity(event) {
  switch (event.kind) {
    case "inventory": return "Checking VIN records";
    case "request": return event.requested==="badge_photo"?"Asking for a badge photo":event.requested==="vin_photo"?"Asking for a VIN photo":"Checking seller evidence";
    case "reading": return "Reading the photo with Qwen";
    case "alternatives": return event.bodyStyle && event.bodyStyle!=="SUV"?"Comparing other vehicles":"Comparing other SUVs";
    case "permission": return event.approved ? "Checking the new VIN" : "Reviewing your options";
    case "thinking":
      if (event.stage==="listing" || event.stage==="correction") return "Reviewing AWD evidence";
      break;
  }
}

export function personalDecision({documents,listingVin,record,match,mode,approved}) {
  const badge=documents.find(d=>d.type==="badge");
  if (match==="ambiguous") return {title:"The photos show different VINs",detail:"Remove the unrelated photo and check again. No VIN was sent for lookup."};
  if (match==="unreadable") return badge
    ? {title:"A badge alone can’t confirm AWD",detail:"Enter the 17-character VIN or add a clear VIN photo to check the vehicle record."}
    : {title:"Try a clearer photo",detail:"Keep all 17 VIN characters or the entire badge in focus."};
  const mismatch=match==="different";
  const prefix=mismatch?"Entered VIN · "+listingVin+". ":match==="same"?"The VIN matches the photo. ":"";
  const title=mismatch?"The VINs don’t match":null;
  if (!approved) return {title:title || "VIN lookup skipped",detail:prefix+"The drivetrain has not been verified."};
  if (!record) return {title:title || "No matching VIN record",detail:prefix+(mode==="demo"?"No sample record. Use Live NHTSA for a real VIN.":"Check the VIN and try again.")};
  const drive=compareAwd(record.drivetrain);
  const detail=prefix+[record.year,record.make,record.model].filter(Boolean).join(" ")+" · "+(record.drivetrain || "Unknown drivetrain")+".";
  const conflict=documents.some(d=>d.type==="badge" && (
    (drive==="conflict" && compareAwd(d.label)==="confirmed") ||
    (drive==="confirmed" && compareAwd(d.label)==="conflict")));
  if (conflict) return {title:title || "Badge and VIN disagree",detail:detail+" The badge conflicts with the VIN record. Ask the seller to clarify."};
  const confirmed=drive==="confirmed";
  return {title:title || (confirmed?"AWD supported":"AWD not verified"),ok:!mismatch && confirmed,
    detail:detail+(badge?" The drivetrain comes from the VIN record.":"")};
}

// The conversational model needs the outcome, never the raw evidence or identifiers.
export function chatEvidence(result,samplePhoto=false) {
  const decision=personalDecision(result);
  const sample=result.approved?result.mode==="demo":samplePhoto;
  const label=sample?"Sample only. No live VIN check.":result.approved?"NHTSA":"Your evidence";
  const badges=result.documents.filter(doc=>doc.type==="badge").map(doc=>doc.label+" badge");
  const detail=decision.detail.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi,"[VIN]");
  return [label,...badges,decision.title,detail].join(" · ").slice(0,420);
}

export function sellerReply(result) {
  if (result.corrected) return {label:"New VIN",value:result.corrected.audit.drive?.split("/")[0] || "Unknown",detail:result.corrected.car.vin};
  const photo=result.events.find(e=>e.kind==="document" && e.doc.type==="vin_photo");
  if (photo) {
    const declined=result.events.some(e=>e.kind==="permission" && !e.approved);
    const same=photo.doc.transcription===result.focus?.car.vin;
    return {label:"VIN photo",value:declined?"Declined":photo.changed?"Unchecked":same?"Same VIN":"No new VIN",
      detail:same?"Matches the listing":photo.doc.transcription || "Unreadable photo"};
  }
  const badge=result.documents.find(d=>d.doc.type==="badge");
  if (badge) return {label:"Seller reply",value:(badge.doc.label||"AWD")+" badge",detail:"Badge alone can’t verify AWD"};
  if (result.documents.some(d=>d.doc.type==="unreadable")) return {label:"Seller photo",value:"Unreadable",detail:"Request a clearer photo"};
  if (result.documents.some(d=>d.doc.type==="build_sheet")) return {label:"Seller reply",value:"Build sheet",detail:"Needs manual review"};
  if (!result.peer.tools.includes("request_evidence")) return {label:"Seller reply",value:"No documents",detail:"Listings only"};
  if (result.documents.length) return {label:"Seller reply",value:"Unavailable",detail:"No document supplied"};
  return {label:"Seller reply",value:"Not requested",detail:""};
}
