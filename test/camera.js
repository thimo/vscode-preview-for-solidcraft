const C=require('../camera.js'),A=require('assert');
const near=(a,b,m,e=1e-9)=>a.forEach((n,i)=>A(Math.abs(n-b[i])<e,m+' '+a+' vs '+b)),Q=Math.PI/2;
const front=C.level(0,0),cam=(d)=>({...d,target:[0,0,0],w:1,h:1});
near(front.b,[0,-1,0],'front');near(C.level(Q,0).b,[1,0,0],'right');near(C.level(0,Q).u,[0,1,0],'top up');
// dragging right brings the left side into view; dragging down shows the top
let d=C.dragged(front,Q/0.008,0,true);near(d.b,[-1,0,0],'drag right');d=C.dragged(front,0,Q/0.008,true);near(d.b,[0,0,1],'drag down');
near(C.dragged(front,40,0,true).b,C.dragged(front,40,0,false).b,'both styles sideways');near(C.dragged(front,0,40,true).b,C.dragged(front,0,40,false).b,'both styles down');
d=C.dragged(front,0,1.5*Q/0.008,true);A(d.u[2]<0,'over the top');A(C.dragged(front,0,1e4,false).b[2]<1);
d=front;for(let i=0;i<20000;i++)d=C.dragged(d,Math.sin(i)*9,Math.cos(i*1.7)*7,true);near([C.dot(d.r,d.r),C.dot(d.u,d.u),C.dot(d.b,d.b),C.dot(d.r,d.u),C.dot(d.u,d.b)],[1,1,1,0,0],'no drift');
const iso=C.level(Math.PI/4,Math.asin(1/Math.sqrt(3)));
near(C.snapped(C.dragged(front,10,8,true)).b,front.b,'snap front');near(C.snapped(C.dragged(iso,5,-6,true)).b,iso.b,'snap iso');near(C.snapped(C.dragged(iso,5,-6,true)).u,iso.u,'snap iso up');
const p=[3,-2,5],c={...cam(iso),target:[1,1,1]},t=C.around(c,C.dragged(iso,70,-33,true),p),at=(c)=>['r','u','b'].map(k=>C.dot(C.add(p,c.target,-1),c[k]));near(at(t),at(c),'pivot stays');
for(const [f,g] of [[front,C.level(Math.PI,0)],[iso,C.level(0,Q)],[C.dragged(iso,300,500,true),front],[C.dragged(front,0,Math.PI/0.008,true),front],[front,front]]){const m=C.glide(cam(f),{...cam(g),target:[1,2,3],w:4,h:2});A(m.seconds>=.5&&m.seconds<=1);
 for(const k of 'rub'){near(m.at(0)[k],f[k],'start '+k,1e-6);near(m.at(m.seconds*.99999)[k],g[k],'end '+k,1e-3)}const h=m.at(m.seconds/2);near([C.dot(h.r,h.u),C.dot(h.b,h.b)],[0,1],'mid');near([h.w],[2],'mid size')}
console.log('camera tests pass');
