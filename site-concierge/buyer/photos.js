import { carById, sampleVin } from "./demo.js";

function canvas(width,height) {
  const c=document.createElement("canvas");
  c.width=width;
  c.height=height;
  return c;
}

// Only the re-encoded pixels leave the browser. Strip filenames and camera metadata.
export async function normalizePhoto(file) {
  if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type) || file.size>10*1024*1024)
    throw Error("Choose a JPEG, PNG or WebP up to 10 MB.");
  const image=await createImageBitmap(file).catch(()=>{throw Error("Could not open that image.");});
  try {
    const ratio=Math.min(1,1024/Math.max(image.width,image.height));
    const c=canvas(Math.max(1,Math.round(image.width*ratio)),Math.max(1,Math.round(image.height*ratio)));
    const ctx=c.getContext("2d");
    ctx.fillStyle="white";
    ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(image,0,0,c.width,c.height);
    for (const quality of [.88,.76,.6,.45]) {
      const url=c.toDataURL("image/jpeg",quality);
      if (url.startsWith("data:image/jpeg;base64,") && url.length<590000) return url;
    }
    throw Error("Crop the photo closer to the VIN or badge.");
  } finally { image.close(); }
}

// Other sample vehicles have individual, synthetic labels. No OCR answer travels with the pixels.
export async function samplePhoto(kind,id) {
  const car=carById.get(id);
  if (!car || !["vin","badge"].includes(kind)) throw Error("No photo for this sample.");
  if (kind==="badge" || id==="C101") {
    const r=await fetch(new URL("./"+kind+"-sample.jpg",import.meta.url),{redirect:"error"});
    if (!r.ok) throw Error("The sample photo could not be loaded.");
    return normalizePhoto(await r.blob());
  }
  const c=canvas(960,320),ctx=c.getContext("2d");
  const paint=ctx.createLinearGradient(0,0,60,320);
  paint.addColorStop(0,"#425565");
  paint.addColorStop(.6,"#142027");
  paint.addColorStop(1,"#283239");
  ctx.fillStyle=paint;
  ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle="#131619";
  ctx.strokeStyle="#828c91";
  ctx.lineWidth=2;
  ctx.beginPath();ctx.roundRect(30,68,900,184,20);ctx.fill();ctx.stroke();
  ctx.fillStyle="#a9b1b4";
  for (const x of [65,895]) {ctx.beginPath();ctx.arc(x,160,12,0,Math.PI*2);ctx.fill();}
  ctx.fillStyle="#f3f3ef";
  ctx.font="bold 68px monospace";
  ctx.textAlign="center";ctx.textBaseline="middle";
  ctx.fillText(sampleVin(car),480,163,775);
  return c.toDataURL("image/jpeg",.94);
}
