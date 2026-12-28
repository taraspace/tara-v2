// Flat pattern pieces -> triangles -> sewn along named edges -> draped on a body. CPU only.
import Delaunator from "delaunator";
import { writeFileSync } from "node:fs";
const name = process.argv[2] ?? "dress", ease = Number(process.argv[3] ?? 1), H = 0.014;
// ---- the pattern, in metres, right half; mirrored below
const curve = (a, c, b, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [0, 1].map(k => u*u*a[k] + 2*u*t*c[k] + t*t*b[k]); });
const piece = (neck) => {
  const w = (x) => x * ease;
  const side = [...curve([w(.37), .55], [w(.27), .78], [w(.252), .88], 16), ...curve([w(.252), .88], [w(.20), 1.0], [w(.19), 1.07], 10).slice(1), ...curve([w(.19), 1.07], [w(.20), 1.15], [w(.23), 1.23], 10).slice(1)];
  return { hem: [[-w(.37), .55], [w(.37), .55]], side, arm: curve([w(.23), 1.23], [.145, 1.27], [.158, 1.465]), shoulder: [[.158, 1.465], [.078, 1.49]], neck: curve([.078, 1.49], [.07, neck], [0, neck]) };
};
const sample = (line, n) => { // n+1 evenly spaced points
  const d = [0]; for (let i = 1; i < line.length; i++) d.push(d[i-1] + Math.hypot(line[i][0]-line[i-1][0], line[i][1]-line[i-1][1]));
  return Array.from({ length: n + 1 }, (_, k) => { const at = d.at(-1) * k / n; let i = 1; while (i < d.length - 1 && d[i] < at) i++; const t = (at - d[i-1]) / (d[i] - d[i-1]); return [0,1].map(c => line[i-1][c] + t * (line[i][c] - line[i-1][c])); });
};
const len = (l) => l.slice(1).reduce((s, p, i) => s + Math.hypot(p[0]-l[i][0], p[1]-l[i][1]), 0);
const pieces = { front: piece(1.36), back: piece(1.44) };
const flat = [], tris = [], seams = [], tags = {};
for (const [which, p] of Object.entries(pieces)) {
  const base = flat.length, outline = [], tag = (tags[which] = {});
  const add = (label, pts) => { tag[label] = []; pts.forEach((q, i) => { const last = outline.at(-1), first = outline[0]; const same = (o) => o && Math.hypot(o[0]-q[0], o[1]-q[1]) < 1e-9;
    if (same(last)) tag[label].push(base + outline.length - 1); else if (same(first)) tag[label].push(base); else { outline.push(q); tag[label].push(base + outline.length - 1); } }); };
  const mirror = (l) => l.map(([x, y]) => [-x, y]).reverse();
  const n = Object.fromEntries(Object.entries(p).map(([k, l]) => [k, Math.max(2, Math.round(len(l) / H))]));
  add("hem", sample(p.hem, n.hem)); for (const k of ["side", "arm", "shoulder", "neck"]) add(k + "R", sample(p[k], n[k]));
  for (const k of ["neck", "shoulder", "arm", "side"]) add(k + "L", mirror(sample(p[k], n[k])));
  const inside = (x, y) => { let r = false; for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) { const [a, b] = outline[i], [c, d] = outline[j]; if (b > y !== d > y && x < (c - a) * (y - b) / (d - b) + a) r = !r; } return r; };
  const pts = [...outline]; let row = 0;
  for (let y = .55; y < 1.5; y += H * .866, row++) for (let x = -.6 + (row % 2) * H / 2; x < .6; x += H) if (inside(x, y) && outline.every(([a, b]) => (a-x)**2 + (b-y)**2 > (H * .6) ** 2)) pts.push([x, y]);
  const d = Delaunator.from(pts).triangles;
  for (let i = 0; i < d.length; i += 3) { const [a, b, c] = [d[i], d[i+1], d[i+2]]; const [p0, p1, p2] = [pts[a], pts[b], pts[c]];
    const area = Math.abs((p1[0]-p0[0])*(p2[1]-p0[1]) - (p2[0]-p0[0])*(p1[1]-p0[1]));
    if (area > 1e-7 && inside((p0[0]+p1[0]+p2[0])/3, (p0[1]+p1[1]+p2[1])/3)) tris.push(which === "front" ? [base+a, base+c, base+b] : [base+a, base+b, base+c]); }
  for (const q of pts) flat.push([...q, which]);
}
for (const k of ["sideR", "sideL", "shoulderR", "shoulderL"]) tags.front[k].forEach((a, i) => seams.push([a, tags.back[k][i]]));
// ---- the body: a simple mannequin as a distance field
const rings = [[.76,.15,.095],[.88,.175,.115],[1.06,.125,.09],[1.25,.148,.115],[1.36,.15,.085],[1.43,.09,.055]];
const sm = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };
const cap = (x, y, z, a, b, r0, r1) => { const dx=b[0]-a[0], dy=b[1]-a[1], dz=b[2]-a[2]; const t = Math.min(1, Math.max(0, ((x-a[0])*dx+(y-a[1])*dy+(z-a[2])*dz)/(dx*dx+dy*dy+dz*dz))); return Math.hypot(x-a[0]-t*dx, y-a[1]-t*dy, z-a[2]-t*dz) - r0 - t*(r1-r0); };
const body = (X, y, z) => {
  const x = Math.abs(X); let i = 1; while (i < rings.length - 1 && rings[i][0] < y) i++;
  const [a, b] = [rings[i-1], rings[i]]; let t = Math.min(1, Math.max(0, (y-a[0])/(b[0]-a[0]))); t = t*t*(3-2*t);
  const rx = a[1]+t*(b[1]-a[1]), rz = a[2]+t*(b[2]-a[2]); const over = Math.max(rings[0][0]-y, y-rings.at(-1)[0], 0);
  const e = (Math.sqrt((x/rx)**2+(z/rz)**2) - 1) * Math.min(rx, rz); let d = over ? Math.hypot(Math.max(e, 0), over) : e;
  d = sm(d, cap(x,y,z,[0,1.40,0],[.15,1.385,0],.05,.045), .04);
  d = sm(d, cap(x,y,z,[0,1.40,0],[0,1.53,.01],.055,.048), .03); d = sm(d, Math.hypot(x/.075, (y-1.63)/.105, (z-.015)/.09)*.075-.075, .02);
  d = sm(d, cap(x,y,z,[.16,1.385,0],[.38,1.18,0],.044,.036), .03); d = sm(d, cap(x,y,z,[.38,1.18,0],[.55,.99,.03],.036,.024), .02);
  d = sm(d, cap(x,y,z,[.088,.84,0],[.09,.47,0],.082,.05), .04); return sm(d, cap(x,y,z,[.09,.47,0],[.09,.07,-.01],.05,.034), .02);
};
// ---- the cloth
const N = flat.length, pos = new Float64Array(N*3), old = new Float64Array(N*3), vel = new Float64Array(N*3);
flat.forEach(([x, y, w], i) => pos.set([x, y + .02, w === "front" ? .2 : -.2], i*3));
const edges = new Map(), bends = [];
for (const [a,b,c] of tris) for (const [p,q,r] of [[a,b,c],[b,c,a],[c,a,b]]) { const k = Math.min(p,q)*N+Math.max(p,q); if (edges.has(k)) bends.push([edges.get(k), r]); else edges.set(k, r); }
const rest = (a, b) => Math.hypot(flat[a][0]-flat[b][0], flat[a][1]-flat[b][1]);
const links = [...edges.keys()].map(k => { const a = Math.floor(k/N), b = k%N; return [a, b, rest(a,b), 2e-8]; }).concat(bends.map(([a,b]) => [a, b, rest(a,b), 4e-4]));
const L = links.length, la = new Int32Array(L), lb = new Int32Array(L), lr = new Float64Array(L), lc = new Float64Array(L);
links.forEach((l, i) => { la[i]=l[0]*3; lb[i]=l[1]*3; lr[i]=l[2]; lc[i]=l[3]; });
const pull = (a, b, r, c) => { const x=pos[a]-pos[b], y=pos[a+1]-pos[b+1], z=pos[a+2]-pos[b+2], d=Math.sqrt(x*x+y*y+z*z); if (d < 1e-9) return; const s=(d-r)/(d*(2+c)); pos[a]-=x*s; pos[a+1]-=y*s; pos[a+2]-=z*s; pos[b]+=x*s; pos[b+1]+=y*s; pos[b+2]+=z*s; };
const FPS = 24, SUB = Number(process.argv[4] ?? 72), dt = 1/FPS/SUB, SEW = 36, TOTAL = 132, M = 1e-3*.05, frames = []; // M: about 50 mg a point
// The body, measured once on a 8 mm grid; read between its points after that.
const K=.008, O=[-.72,-.04,-.34], W=[181,212,86], field=new Float32Array(W[0]*W[1]*W[2]);
for (let k=0,q=0;k<W[2];k++) for (let j=0;j<W[1];j++) for (let i=0;i<W[0];i++) field[q++]=body(O[0]+i*K,O[1]+j*K,O[2]+k*K);
const near=(x,y,z)=>{ x=(x-O[0])/K; y=(y-O[1])/K; z=(z-O[2])/K; const i=x|0,j=y|0,k=z|0; if (x<0||y<0||z<0||i>=W[0]-1||j>=W[1]-1||k>=W[2]-1) return 1; const u=x-i,v=y-j,w=z-k,q=i+W[0]*(j+W[1]*k),Y=W[0],Z=W[0]*W[1],F=field;
  return (1-w)*((1-v)*((1-u)*F[q]+u*F[q+1])+v*((1-u)*F[q+Y]+u*F[q+Y+1]))+w*((1-v)*((1-u)*F[q+Z]+u*F[q+Z+1])+v*((1-u)*F[q+Z+Y]+u*F[q+Z+Y+1])); };
const GAP = .004; const began = performance.now();
for (let f = 0; f < TOTAL; f++) {
  frames.push(Float32Array.from(pos));
  for (let s = 0; s < SUB; s++) {
    const sewing = f < SEW, now = f + s/SUB, close = .4*Math.max(0, 1-now/SEW), damp = (sewing ? .985 : now > 100 ? .996 : .9985) ** (24/SUB);
    for (let i = 0; i < N*3; i++) { old[i]=pos[i]; if (i%3===1 && !sewing) vel[i]-=9.81*dt; vel[i]*=damp; pos[i]+=vel[i]*dt; }
    for (let i = 0; i < L; i++) pull(la[i], lb[i], lr[i], lc[i]/M/(dt*dt)*1e-3);
    for (const [a,b] of seams) pull(a*3, b*3, close, 0);
    for (let i = 0; i < N*3; i += 3) { const x=pos[i], y=pos[i+1], z=pos[i+2], d = near(x,y,z)-GAP; if (d >= 0) continue; const e=2e-3;
      let nx=near(x+e,y,z)-near(x-e,y,z), ny=near(x,y+e,z)-near(x,y-e,z), nz=near(x,y,z+e)-near(x,y,z-e); const n=Math.hypot(nx,ny,nz)||1; nx/=n; ny/=n; nz/=n; pos[i]-=d*nx; pos[i+1]-=d*ny; pos[i+2]-=d*nz;
      const mx=pos[i]-old[i], my=pos[i+1]-old[i+1], mz=pos[i+2]-old[i+2], m=mx*nx+my*ny+mz*nz; const tx=mx-m*nx, ty=my-m*ny, tz=mz-m*nz, tl=Math.hypot(tx,ty,tz), k=tl>1e-12?Math.min(1, .35*-d/tl):0; pos[i]-=tx*k; pos[i+1]-=ty*k; pos[i+2]-=tz*k; }
    for (let i = 0; i < N*3; i++) vel[i]=(pos[i]-old[i])/dt;
  }
}
const took = (performance.now()-began)/1000;
// ---- what the fit says: stretch of each edge, and the seams
const strain = new Float32Array(N), count = new Uint8Array(N); let inBody = 0, open = 0, fast = 0;
for (let i = 0; i < edges.size; i++) { const a=la[i], b=lb[i], s=Math.hypot(pos[a]-pos[b],pos[a+1]-pos[b+1],pos[a+2]-pos[b+2])/lr[i]-1; for (const p of [a/3,b/3]) { strain[p]+=s; count[p]++; } }
for (let i = 0; i < N; i++) { strain[i]/=count[i]||1; if (body(pos[i*3],pos[i*3+1],pos[i*3+2]) < -.001) inBody++; fast=Math.max(fast, Math.hypot(vel[i*3],vel[i*3+1],vel[i*3+2])); }
for (const [a,b] of seams) open=Math.max(open, Math.hypot(...[0,1,2].map(k=>pos[a*3+k]-pos[b*3+k])));
let hip=[0,0], drop=[0,0]; for (let i=0;i<edges.size;i++) { const a=la[i],b=lb[i],[ax,ay]=flat[a/3],[bx,by]=flat[b/3],s=Math.hypot(pos[a]-pos[b],pos[a+1]-pos[b+1],pos[a+2]-pos[b+2])/lr[i]-1; if (Math.abs((ay+by)/2-.88)<.03&&Math.abs(ay-by)<.002) { hip[0]+=s; hip[1]++; } if (ay>1.3&&Math.abs(ay-by)>.01) { drop[0]+=s; drop[1]++; } }
const sorted=[...strain].sort((a,b)=>a-b), girth=(y)=>{ let best=0,l=[]; for(let i=0;i<360;i++){const g=i*Math.PI/180;let r=0;while(r<.4&&body(r*Math.cos(g),y,r*Math.sin(g))<0)r+=.0005;l.push([r*Math.cos(g),r*Math.sin(g)]);} return l.reduce((s,p,i)=>s+Math.hypot(p[0]-l[(i+1)%360][0],p[1]-l[(i+1)%360][1]),0); };
console.log(JSON.stringify({ name, ease, points: N, triangles: tris.length, seconds: +took.toFixed(1), seamGapMm: +(open*1000).toFixed(2), pointsInsideBody: inBody, finalSpeed_mPerS: +fast.toFixed(3), stretchMedian: +(sorted[N>>1]*100).toFixed(2)+"%", stretch99: +(sorted[Math.floor(N*.99)]*100).toFixed(2)+"%", substeps: SUB, aroundHip:(hip[0]/hip[1]*100).toFixed(1)+"%", shoulderStrapsDown:(drop[0]/drop[1]*100).toFixed(1)+"%", bodyHipCm: +(girth(.88)*100).toFixed(1), garmentHipCm: +(.252*ease*400).toFixed(1) }));
// ---- body surface (naive surface nets) and files for the renderer
const G=.012, nx=100, ny=146, nz=26, o=[-.6,.01,-.156], val=new Float32Array(nx*ny*nz), id=(i,j,k)=>i+nx*(j+ny*k);
for (let k=0;k<nz;k++) for (let j=0;j<ny;j++) for (let i=0;i<nx;i++) val[id(i,j,k)]=body(o[0]+i*G,o[1]+j*G,o[2]+k*G);
const bv=[], bi=[], at=new Int32Array(nx*ny*nz).fill(-1), C=[0,1,2,3,4,5,6,7].map(c=>[c&1,c>>1&1,c>>2]);
for (let k=0;k<nz-1;k++) for (let j=0;j<ny-1;j++) for (let i=0;i<nx-1;i++) { const v=C.map(([a,b,c])=>val[id(i+a,j+b,k+c)]); let n=0,p=[0,0,0]; for (let a=0;a<8;a++) for (let b=a+1;b<8;b++) if ([1,2,4].includes(a^b) && (v[a]<0)!==(v[b]<0)) { const t=v[a]/(v[a]-v[b]); for (const q of [0,1,2]) p[q]+=C[a][q]+t*(C[b][q]-C[a][q]); n++; } if (n) { at[id(i,j,k)]=bv.length/3; bv.push(o[0]+(i+p[0]/n)*G,o[1]+(j+p[1]/n)*G,o[2]+(k+p[2]/n)*G); } }
for (let k=1;k<nz-1;k++) for (let j=1;j<ny-1;j++) for (let i=1;i<nx-1;i++) { const s=val[id(i,j,k)]<0; [[1,0,0],[0,1,0],[0,0,1]].forEach((d,x)=>{ if (s===(val[id(i+d[0],j+d[1],k+d[2])]<0)) return; const u=[0,0,0],w=[0,0,0]; u[(x+1)%3]=1; w[(x+2)%3]=1; const q=[[0,0],[1,0],[1,1],[0,1]].map(([a,b])=>at[id(i-a*u[0]-b*w[0],j-a*u[1]-b*w[1],k-a*u[2]-b*w[2])]); if (!s) q.reverse(); bi.push(q[0],q[1],q[2],q[0],q[2],q[3]); }); }
const b64=(a)=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString("base64"), all=new Float32Array(N*3*TOTAL); frames.forEach((f,i)=>all.set(f,i*N*3));
const weld=Int32Array.from({length:N},(_,i)=>i); for (const [a,b] of seams) weld[b]=a;
writeFileSync(`${name}.data.js`, `export default ${JSON.stringify({ n:N, total:TOTAL, front:flat.filter(p=>p[2]==="front").length, frames:b64(all), tris:b64(Uint32Array.from(tris.flat())), weld:b64(weld), strain:b64(strain), bv:b64(Float32Array.from(bv)), bi:b64(Uint32Array.from(bi)) })};`);
// ---- the paper pattern, in real millimetres, with a 10 mm seam allowance
const mm=([x,y],dx)=>`${(x*1000+dx).toFixed(1)},${(1520-y*1000).toFixed(1)}`; let svg="";
Object.entries(pieces).forEach(([w,p],i)=>{ const half=[p.hem[1],...p.side,...p.arm,...p.shoulder,...p.neck], line=[...half,...half.map(([x,y])=>[-x,y]).reverse()].map(q=>mm(q,430+i*880)).join(" "); svg+=`<polygon points="${line}" fill="none" stroke="#999" stroke-width="22" stroke-linejoin="round"/><polygon points="${line}" fill="#fff" stroke="#fff" stroke-width="20" stroke-linejoin="round"/><polygon points="${line}" fill="#f3ead9" stroke="#222" stroke-width="1.5" stroke-dasharray="8 5"/><text x="${430+i*880}" y="520" font-size="36" text-anchor="middle" font-family="sans-serif">${w}, cut 1</text>`; });
writeFileSync(`${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="1740mm" height="1010mm" viewBox="0 0 1740 1010"><rect width="1740" height="1010" fill="#fff"/>${svg}</svg>`);
