var Z=u=>Math.min(1,Math.max(0,u)),c=(u,e,y)=>{let P=Z((y-u)/(e-u));return P*P*(3-2*P)},b=(u,e,y)=>u+(e-u)*y;function Pe(u){let e=u.map(o=>o[0]),y=u.map(o=>o[1]),P=e.length,f=[],i=new Array(P).fill(0);for(let o=0;o<P-1;o++)f.push((y[o+1]-y[o])/(e[o+1]-e[o]));for(let o=1;o<P-1;o++){if(f[o-1]*f[o]<=0)continue;let p=e[o]-e[o-1],S=e[o+1]-e[o],v=2*S+p,x=S+2*p;i[o]=(v+x)/(v/f[o-1]+x/f[o])}return o=>{if(o<=e[0])return y[0];if(o>=e[P-1])return y[P-1];let p=0;for(;o>e[p+1];)p++;let S=e[p+1]-e[p],v=(o-e[p])/S,x=v*v,B=x*v;return(2*B-3*x+1)*y[p]+(B-2*x+v)*S*i[p]+(-2*B+3*x)*y[p+1]+(B-x)*S*i[p+1]}}var Se=`
float h12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float h13(vec3 p3){ p3=fract(p3*.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(h12(i),h12(i+vec2(1,0)),u.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),u.x),u.y); }
float fbm2(vec2 p){ float a=.5,s=0.; for(int i=0;i<3;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+vec2(17.1,9.2); a*=.5; } return s/.875; }
float vn3(vec3 p){ vec3 i=floor(p), f=fract(p); vec3 u=f*f*(3.-2.*f);
  float a=h13(i), b=h13(i+vec3(1,0,0)), c=h13(i+vec3(0,1,0)), d=h13(i+vec3(1,1,0));
  float e=h13(i+vec3(0,0,1)), f1=h13(i+vec3(1,0,1)), g=h13(i+vec3(0,1,1)), h=h13(i+vec3(1,1,1));
  return mix(mix(mix(a,b,u.x),mix(c,d,u.x),u.y),mix(mix(e,f1,u.x),mix(g,h,u.x),u.y),u.z); }
float fbm3(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vn3(p); p=p*2.02+vec3(5.1,1.7,9.3); a*=.5; } return s/.9375; }
`,_e=`
precision highp float;
uniform float uTime, uLite, uPixAng, uNear;
uniform vec3 uCamPos, uCamR, uCamU, uCamF; uniform vec2 uTan;
uniform vec3 uMoon, uRingAxis, uGal, uLdir; uniform float uRingAng;
uniform vec4 uWaves[12]; uniform int uNW;
uniform sampler2D uText; uniform vec3 uTextC; uniform vec2 uTextS; uniform float uTextK;
uniform sampler2D uApp; uniform vec3 uPaneC, uPaneX, uPaneY; uniform vec2 uPanePx;
uniform float uPaneBlur, uPaneCA, uPaneCaus, uPaneWob, uPaneGlow, uPaneBack, uRim, uShaftK, uFarGlow, uPaneFog, uInkBg, uGod;
uniform vec4 uCrop;
const vec3 INK = vec3(.0030,.0030,.0034);
varying vec2 vUv;
${Se}
const float MR = .0105;
const float SIG = .04;

/* ---- sky ---- */
vec3 horizonCol(vec3 d){
  vec2 hz = normalize(d.xz + vec2(1e-5)); vec2 m = normalize(uMoon.xz);
  float k = max(dot(hz,m),0.); float k2 = k*k; float k8 = k2*k2; k8 *= k8; float k32 = k8*k8; k32 *= k32;
  return vec3(.0045,.0125,.0290) + vec3(.020,.036,.058)*k8 + vec3(.070,.090,.120)*k32*.6;
}
float stars(vec3 d, float sc, float dens, float sz){
  vec3 p = d*sc; vec3 i = floor(p); vec3 f = fract(p)-.5;
  float h = h13(i); if(h > dens) return 0.;
  vec3 o = (vec3(h13(i+1.7),h13(i+3.1),h13(i+5.3))-.5)*.6;
  float r = length(f-o);
  float b = h13(i+9.2); b = b*b*b;
  float tw = .75+.25*sin(uTime*(1.+h*3.)+h*40.);
  return smoothstep(sz, 0., r)*(.25+b*2.6)*tw;
}
vec3 moonCol(vec3 d, float soft){
  float md = dot(d,uMoon); float a2 = max(2.*(1.-md),0.);
  float R = MR*(1.+soft*1.2); float R2 = R*R;
  float disk = 1.-smoothstep(R2*.86, R2*1.12, a2);
  vec3 c = vec3(0.);
  if(disk > 0.){
    vec3 mx = normalize(cross(uMoon, vec3(0.,1.,0.))); vec3 my = cross(mx, uMoon);
    vec2 l = vec2(dot(d,mx), dot(d,my))/MR;
    float limb = .78 + .22*sqrt(max(1.-dot(l,l),0.));
    float mar = .80 + .20*fbm2(l*1.7+3.);
    c += vec3(1.,.985,.955)*4.5*disk*mar*limb*(1.-soft*.7);
  }
  c += vec3(.55,.68,.86)*(.30*exp(-a2/(R2*4.5)) + .05*exp(-a2/.004) + .014*exp(-a2/.06))*(1.+soft*1.6);
  return c;
}
vec3 sky(vec3 d, float soft, float refl){
  float el = d.y;
  vec3 col = mix(horizonCol(d), vec3(.0008,.0036,.0098), sqrt(smoothstep(-.02,.6,el)));
  if(el > 0.){
    float st = 1.-max(soft, refl*.6);
    if(refl < .5 && uLite < .5){
      float b = dot(d,uGal); float band = exp(-b*b/.022);
      if(band > .01){
        float n = fbm3(d*3.2+vec3(0.,0.,uTime*.002));
        float lanes = fbm3(d*7.5+vec3(3.1));
        float core = exp(-b*b/.004);
        float gal = band*(.35+.9*n)*(1.-.75*smoothstep(.42,.7,lanes)*exp(-b*b/.01));
        col += mix(vec3(.010,.026,.062), vec3(.22,.25,.29), core*n*n)*gal*.42*smoothstep(.02,.3,el);
      }
    }
    if(st > .01){
      float s = stars(d,260.,.18,.11) + stars(d,140.,.06,.08)*1.4;
      if(uLite < .5) s += stars(d,520.,.10,.13)*.6;
      col += vec3(.90,.95,1.)*s*smoothstep(0.,.22,el)*.9*st;
    }
  }
  // the ring: a far inhabited band that rises out of the horizon and arches over the sea
  float ra = acos(clamp(dot(d,uRingAxis),-1.,1.)) - uRingAng;
  float hw = .0034 + .017*smoothstep(-.02,.42,el);
  if(abs(ra) < hw + .09 && el > -.03){
    vec3 ax = normalize(cross(uRingAxis, vec3(0.,1.,0.)));
    vec3 ay = cross(ax, uRingAxis);
    float az = atan(dot(d,ay), dot(d,ax));
    float u = ra/hw;
    float aa = max(.0012/hw, .02);
    float inB = 1.-smoothstep(1.-aa, 1.+aa, abs(u));
    vec2 c = vec2(az*70., u*1.1);
    float isL = smoothstep(.50,.57,fbm2(c*.9+vec2(3.1,0.)));
    vec3 surf = mix(vec3(.010,.026,.058), mix(vec3(.022,.030,.042), vec3(.034,.042,.054), fbm2(c*2.7+7.)), isL*.6);
    float cl = fbm2(c*vec2(1.5,2.4)+vec2(uTime*.004,0.)+11.);
    surf = mix(surf, vec3(.075,.088,.108), smoothstep(.56,.80,cl)*.8);
    surf = mix(surf, vec3(.034,.068,.125), .30);
    vec2 hz = normalize(d.xz+vec2(1e-5));
    float lit = .30 + .70*smoothstep(-.2,.9,dot(hz, normalize(uMoon.xz)));
    lit *= .45 + .55*smoothstep(-1.,.5,u);
    surf *= lit*1.5;
    surf = mix(surf, vec3(.060,.125,.235)*(.4+.6*lit), smoothstep(.45,1.,abs(u))*.65);
    float dist = abs(ra) - hw;
    float rim = exp(-dist*dist/(2.*.0005*.0005));
    float atm = (exp(-max(dist,0.)/.010) + exp(-max(dist,0.)/.035)*.35)*step(0.,dist);
    float haze = smoothstep(-.02,.20,el);
    surf = mix(horizonCol(d)*1.4, surf, haze);
    col = mix(col, surf, inB*smoothstep(-.03,.04,el));
    col += (vec3(.30,.42,.58)*rim*.12*lit + vec3(.040,.095,.200)*atm*.18*(.5+.5*lit))*haze;
  }
  col += moonCol(d, soft);
  return col;
}

/* ---- sea ---- */
vec3 waterN(vec2 p, float fp, out float rough){
  vec2 g = vec2(0.); rough = .0006;
  for(int i=0;i<12;i++){
    if(i >= uNW) break;
    vec4 w = uWaves[i];
    float ph = dot(w.xy,p)*w.z + sqrt(9.81*w.z)*uTime + float(i)*2.39;
    float sl = w.w*w.z;
    float f = 1.-smoothstep(.22,.55, fp*w.z*.159);
    g += w.xy*(sl*cos(ph)*f);
    rough += sl*sl*.5*(1.-f*f);
  }
  // fine cross ripples break the regularity of the sines
  float fr = 1.-smoothstep(.04,.12,fp);
  if(fr > 0.){
    vec2 q = p*5.3 + vec2(uTime*.9, uTime*.35);
    float e = .05;
    float a = vn(q), bx = vn(q+vec2(e,0.)), by = vn(q+vec2(0.,e));
    g += vec2(bx-a, by-a)/e*.012*fr;
  }
  float fm = 1.-smoothstep(.15,.45,fp);
  if(fm > 0.){
    vec2 q = mat2(.8,.6,-.6,.8)*p*1.25 + vec2(-uTime*.3, uTime*.22);
    float e = .08;
    float a = vn(q), bx = vn(q+vec2(e,0.)), by = vn(q+vec2(0.,e));
    g += vec2(bx-a, by-a)/e*.03*fm;
  }
  rough += .0012*(1.-fm);
  rough += .00035*(1.-fr);
  return normalize(vec3(-g.x, 1., -g.y));
}
float waterH(vec2 p){
  float h = 0.;
  for(int i=5;i<12;i++){
    if(i >= uNW) break;
    vec4 w = uWaves[i];
    h += w.w*sin(dot(w.xy,p)*w.z + sqrt(9.81*w.z)*uTime + float(i)*2.39);
  }
  return h*1.3;
}

/* ---- text above the sea ---- */
vec4 textAt(vec3 ro, vec3 rd){
  if(uTextK <= 0. || abs(rd.z) < 1e-4) return vec4(0.);
  float t = (uTextC.z - ro.z)/rd.z; if(t <= 0.) return vec4(0.);
  vec2 q = (ro.xy + rd.xy*t - uTextC.xy)/uTextS;
  if(abs(q.x) > 1. || abs(q.y) > 1.) return vec4(0.);
  float a = texture(uText, q*.5+.5).r*uTextK;
  return vec4(vec3(.84,.82,.77)*.92*a, a);
}

/* ---- the app pane ---- */
vec3 srgb2lin(vec3 c){ c = clamp(c,0.,1.); return mix(c/12.92, pow((c+.055)/1.055, vec3(2.4)), step(.04045,c)); }
float caustic(vec2 p, float t){
  vec2 i = p; float c = 1.; const float inten = .005;
  for(int n=0;n<4;n++){
    float tt = t*(1.-(3.5/float(n+1)));
    i = p + vec2(cos(tt-i.x)+sin(tt+i.y), sin(tt-i.y)+cos(tt+i.x));
    float sx = sin(i.x+tt), cy = cos(i.y+tt);
    sx = sign(sx)*max(abs(sx),1e-3); cy = sign(cy)*max(abs(cy),1e-3);
    c += 1./max(length(vec2(p.x/sx, p.y/cy))*inten, 1e-3);
  }
  c /= 4.;
  c = 1.17 - pow(max(c,0.), 1.4);
  return pow(abs(c), 8.);
}
// x: hit t (or -1), yz: pane uv (unbounded)
vec3 paneHit(vec3 ro, vec3 rd){
  vec3 n = normalize(cross(uPaneX, uPaneY));
  float dn = dot(rd,n); if(abs(dn) < 1e-5) return vec3(-1.,9.,9.);
  float t = dot(uPaneC-ro, n)/dn; if(t <= 0.) return vec3(-1.,9.,9.);
  vec3 q = ro + rd*t - uPaneC;
  vec2 l = vec2(dot(q,uPaneX)/dot(uPaneX,uPaneX), dot(q,uPaneY)/dot(uPaneY,uPaneY));
  return vec3(t, l*.5+.5);
}
vec3 paneShade(vec2 uv, vec3 P, vec3 rd){
  vec2 wob = uPaneWob*vec2(sin(uv.y*23.+uTime*1.3)+sin(uv.y*7.-uTime*.7), cos(uv.x*19.-uTime*1.1)+sin(uv.x*5.+uTime*.6))*.0025;
  vec2 u = mix(uCrop.xy, uCrop.zw, uv + wob);
  vec2 e = min(uv, 1.-uv)*uPanePx; float ePx = min(e.x, e.y);
  vec2 off = (uv-.5)*uPaneCA*(uCrop.zw-uCrop.xy)*(.35 + .65*(1.-smoothstep(0., min(uPanePx.x,uPanePx.y)*.22, ePx)));
  vec3 a = vec3(texture(uApp, u+off, uPaneBlur).r, texture(uApp, u, uPaneBlur).g, texture(uApp, u-off, uPaneBlur).b);
  a = srgb2lin(a);
  // bright and readable; the darks sit on deep blue, never on grey
  vec3 ag = a*(1. + 1.25*uPaneBack);
  vec3 col = ag/(1. + max(ag.r, max(ag.g, ag.b))*.6*uPaneBack) + vec3(.002,.008,.022)*uPaneBack;
  vec2 cq = (uv - .5)*vec2(uPanePx.x/max(uPanePx.y, 1.), 1.);
  float c = caustic(cq*5.5 - 250., uTime*.55);
  col += vec3(.30,.55,.85)*c*uPaneCaus*(.035 + a*.25);
  // light from the surface above: a thin lit top edge, fading down the sides, none at the bottom
  float eTop = (1.-uv.y)*uPanePx.y, eSide = min(uv.x, 1.-uv.x)*uPanePx.x;
  float vary = .78 + .22*sin(uv.x*9. + uTime*.6);
  float rim = (exp(-eTop/1.1)*.95 + exp(-eTop/16.)*.10)*vary + exp(-eSide/1.1)*.35*smoothstep(.25, 1., uv.y);
  col += vec3(.72,.86,1.)*rim*uRim;
  return col;
}
float paneHalo(vec2 uv){
  vec2 o = max(abs(uv-.5)-.5, 0.)*uPanePx; float d = length(o);
  return (exp(-d/26.)*.10 + exp(-d/180.)*.03)*(.35 + .65*smoothstep(.2, 1., uv.y));
}
// light rays that come down from the surface behind the pane and catch its top edge
float godRays(vec2 uv){
  float above = uv.y - 1.;
  if(above < 0.) return 0.;
  float xin = smoothstep(-.02, .14, uv.x)*smoothstep(1.02, .86, uv.x);
  float s = uv.x + above*.16;
  float b = .5 + .5*sin(s*17. + uTime*.22); b = b*b*b;
  float b2 = .5 + .5*sin(s*7.3 - uTime*.13 + 1.1); b2 *= b2;
  return ((b*.7 + b2*.5)*exp(-above*1.4) + exp(-above*30.)*.6)*xin*smoothstep(0., .006, above);
}

/* ---- under the surface ---- */
vec3 deepCol(vec3 d){
  float up = smoothstep(-.9,.95,d.y);
  vec3 c = mix(vec3(.0018,.0060,.0150), vec3(.0090,.0360,.0750), up*up);
  float l = max(dot(d,-uLdir),0.); float l2 = l*l;
  return mix(c + vec3(.018,.045,.085)*l2*l2, INK, uInkBg);
}
// light curtains: parallel shafts along the light, seen as streaks that meet at its vanishing point
float shafts(vec3 ro, vec3 rd, float tEnd){
  vec3 L = uLdir;
  vec3 b1 = normalize(cross(L, vec3(1.,0.,0.))); vec3 b2 = cross(L, b1);
  vec3 v = rd - L*dot(rd,L);
  float lv = length(v);
  vec2 c = vec2(dot(v,b1), dot(v,b2))/max(lv,1e-4);
  vec2 o = vec2(dot(ro,b1), dot(ro,b2))*.03;
  float a = fbm2(c*5.2 + o + vec2(uTime*.03, 0.));
  float b = vn(c*9. - o*2. + vec2(0., uTime*.05) + 4.);
  float k = smoothstep(.52, .74, a)*(.3 + .7*b);
  float fw = 1. + dot(rd, -L); fw = .25 + fw*fw*.6;
  float path = 1. - exp(-tEnd*.06);
  return k*fw*path*smoothstep(.02, .25, lv);
}
vec3 underView(vec3 ro, vec3 rd){
  vec3 ph = paneHit(ro, rd);
  bool onPane = ph.x > 0. && ph.y >= 0. && ph.y <= 1. && ph.z >= 0. && ph.z <= 1.;
  float tS = rd.y > 1e-4 ? -ro.y/rd.y : 1e9;
  vec3 col; float tEnd;
  if(onPane){
    tEnd = ph.x; col = paneShade(ph.yz, ro + rd*ph.x, rd);
  } else if(tS < 1e8){
    tEnd = tS;
    vec3 P = ro + rd*tS;
    float fp = tS*uPixAng/sqrt(max(rd.y,.02));
    float rough; vec3 n = waterN(P.xz, fp*1.6, rough);
    n = normalize(vec3(n.x*.38, n.y, n.z*.38)*vec3(1.-smoothstep(5., 22., tS), 1., 1.-smoothstep(5., 22., tS)));
    vec3 nd = -n;
    vec3 td = refract(rd, nd, 1.33);
    vec3 rr = reflect(rd, nd);
    vec3 below = deepCol(rr)*.85 + vec3(.006,.020,.042)*(.6 + .4*vn(P.xz*.7 + uTime*.1));
    if(dot(td,td) < 1e-6){
      col = below;
    } else {
      float ct = clamp(td.y, 0., 1.);
      float F = .02 + .98*pow(1.-ct, 5.);
      col = mix(sky(normalize(td), 1., 1.)*2.6 + vec3(.010,.022,.036), below, F);
    }
  } else {
    tEnd = 40.; col = deepCol(rd);
  }
  bool hitP = onPane;
  float tr = exp(-tEnd*SIG*(hitP ? .4 : 1.))*(hitP ? 1. - uPaneFog : 1.);
  if(hitP) tr = mix(tr, 1., uInkBg);
  col = col*tr + deepCol(rd)*(1.-tr);
  col += vec3(.12,.30,.55)*shafts(ro, rd, tEnd)*uShaftK*.30;
  if(!hitP) col = mix(col, INK, uInkBg);
  // the pane lights the water around it
  if(!onPane && ph.x > 0.) col += vec3(.50,.70,1.)*paneHalo(ph.yz)*uPaneGlow*(1. - uPaneFog) + vec3(.30,.55,1.)*godRays(ph.yz)*uGod*.22;
  // the pane far below: a faint glow that gives the eye a point to follow
  if(uFarGlow > 0. && !(onPane)){
    float g = 1. - max(dot(rd, normalize(uPaneC - ro)), 0.);
    col += vec3(.35,.60,1.)*(exp(-g*500.)*.35 + exp(-g*40.)*.06 + exp(-g*6.)*.02)*uFarGlow;
  }
  return col;
}

/* ---- over the surface ---- */
vec3 aboveView(vec3 ro, vec3 rd){
  vec3 col;
  if(rd.y < -1e-4){
    float t = -ro.y/rd.y;
    vec3 P = ro + rd*t;
    float fp = t*uPixAng/sqrt(max(-rd.y,.02));
    float rough; vec3 n = waterN(P.xz, fp, rough);
    vec3 R = reflect(rd, n); float Rup = step(0., R.y); R.y = abs(R.y); R = normalize(R);
    float cosi = clamp(dot(-rd,n), 0., 1.);
    float F = .02 + .98*pow(1.-cosi, 5.);
    vec3 refl = sky(R, 0., 1.);
    vec4 tx = textAt(P, R); refl = mix(refl, tx.rgb, tx.a*.55*Rup*smoothstep(.4, .12, -rd.y));
    // the moon path: a lobe that widens with the hidden roughness, and glints inside it
    float a2 = max(2.*(1.-dot(R,uMoon)), 0.);
    float s2 = MR*MR*.5 + 4.*rough;
    float spec = (MR*MR/s2)*exp(-a2/(2.*s2));
    vec2 cs = vec2(.11, .11/sqrt(max(-rd.y,.03)));
    vec2 cid = floor(P.xz/cs);
    float hh = h12(cid);
    float tw = max(sin(uTime*(1.5+hh*3.)+hh*60.), 0.); tw *= tw; tw *= tw; tw *= tw;
    float gl = mix(1., .25 + tw*5., smoothstep(.0004,.004,rough));
    vec3 body = vec3(.0008,.0030,.0068) + vec3(.002,.006,.011)*max(n.x*.6+n.z*.4,0.)*4.;
    col = body*(1.-F) + refl*F + vec3(1.,.97,.93)*min(spec*gl, 60.)*min(F, .35)*28.*(.25 + .75*smoothstep(0., .08, -rd.y));
    float fog = max(1.-exp(-t*.0032), smoothstep(-.06, 0., rd.y));
    col = mix(col, horizonCol(rd)*1.05, fog);
  } else {
    col = sky(rd, 0., 0.);
  }
  // one soft seam where the sea meets the sky
  float hz = 1.-smoothstep(0., .025, abs(rd.y));
  if(hz > 0.) col = mix(col, horizonCol(rd)*1.05, hz);
  vec4 tx = textAt(ro, rd); col = mix(col, tx.rgb, tx.a);
  return col;
}

void main(){
  vec2 q = vUv*2.-1.;
  vec3 rd = normalize(uCamF + q.x*uTan.x*uCamR + q.y*uTan.y*uCamU);
  vec3 ro = uCamPos;
  vec3 rn = ro + rd*uNear;
  float s = rn.y - waterH(rn.xz);
  const float band = .0045;
  vec3 colA = vec3(0.), colU = vec3(0.);
  if(s > -band) colA = aboveView(ro, rd);
  if(s < band) colU = underView(ro, rd);
  vec3 col = mix(colU, colA, smoothstep(-band*.3, band*.3, s));
  // the meniscus: a dark lens of water with a lit lip on top
  float x = s/band;
  col *= 1. - .62*exp(-x*x*3.);
  float lip = (x-.5)/.16;
  col += vec3(.45,.62,.80)*.05*exp(-lip*lip);
  gl_FragColor = vec4(clamp(col, 0., 64.), clamp(s/(band*3.), -1., 1.));
}
`,Ke="varying vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy,0.,1.); }",Ie=`precision highp float; uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec3 c = texture(tSrc, vUv+uTexel*vec2(-.5,-.5)).rgb + texture(tSrc, vUv+uTexel*vec2(.5,-.5)).rgb + texture(tSrc, vUv+uTexel*vec2(-.5,.5)).rgb + texture(tSrc, vUv+uTexel*vec2(.5,.5)).rgb;
  c *= .25;
  float l = max(c.r, max(c.g, c.b));
  float k = clamp(l - .35, 0., 1.6); k = k*k/(4.*.4+1e-4) ;
  float w = max(l - .75, k)/max(l, 1e-4);
  gl_FragColor = vec4(min(c*w, vec3(24.)), 1.);
}`,Re=`precision highp float; uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec3 c = texture(tSrc, vUv).rgb*4.;
  c += texture(tSrc, vUv+uTexel*vec2(-1.,-1.)).rgb + texture(tSrc, vUv+uTexel*vec2(1.,-1.)).rgb + texture(tSrc, vUv+uTexel*vec2(-1.,1.)).rgb + texture(tSrc, vUv+uTexel*vec2(1.,1.)).rgb;
  gl_FragColor = vec4(c/8., 1.);
}`,Oe=`precision highp float; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uW; varying vec2 vUv;
void main(){
  vec3 c = texture(tSrc, vUv+uTexel*vec2(-1.,0.)).rgb*2. + texture(tSrc, vUv+uTexel*vec2(1.,0.)).rgb*2. + texture(tSrc, vUv+uTexel*vec2(0.,-1.)).rgb*2. + texture(tSrc, vUv+uTexel*vec2(0.,1.)).rgb*2.;
  c += texture(tSrc, vUv+uTexel*vec2(-1.,-1.)).rgb + texture(tSrc, vUv+uTexel*vec2(1.,-1.)).rgb + texture(tSrc, vUv+uTexel*vec2(-1.,1.)).rgb + texture(tSrc, vUv+uTexel*vec2(1.,1.)).rgb;
  gl_FragColor = vec4(c/12.*uW, 1.);
}`,Xe=`
precision highp float;
uniform sampler2D tScene, tBloom, tApp;
uniform vec2 uRes; uniform float uAspect, uTime, uBloomK, uCA, uDrop, uVig, uGrain, uFront, uRefr, uInk, uDone, uAlpha, uSplash, uSplashT, uXf;
uniform vec2 uClearC;
varying vec2 vUv;
${Se}
vec3 lin2srgb(vec3 c){ c = clamp(c,0.,1.); return mix(c*12.92, 1.055*pow(c, vec3(1./2.4)) - .055, step(.0031308,c)); }
vec3 tone(vec3 x){ const float a = .62; vec3 y = a + (1.-a)*(1.-exp(-(max(x,0.)-a)/(1.-a))); return mix(x, y, step(a, x)); }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  if(uDone > .5){ gl_FragColor = vec4(textureLod(tApp, uv, 0.).rgb, uAlpha); return; }
  vec4 s0 = texture(tScene, uv);
  float m = s0.a;
  vec2 duv = vec2(0.);
  // the meniscus bends what lies just under it
  float mb = 1.-abs(m);
  duv.y += mb*mb*.010*(m < 0. ? 1. : -.4);
  // drops on the lens, only on the dry part of the lens
  float dropRim = 0., dropHi = 0.;
  if(uDrop > 0.){
    for(int L=0; L<1; L++){
      float sc = L == 0 ? 7. : 15.;
      vec2 g = uv*vec2(uAspect,1.)*sc + float(L)*13.7;
      vec2 id = floor(g); vec2 f = fract(g)-.5;
      float h = h12(id + float(L)*3.3);
      if(h < .16){
        vec2 c = (vec2(h12(id+3.1), h12(id+7.7))-.5)*.45;
        c.y -= uDrop*.12*h12(id+5.5);
        float r = (.16 + .22*h12(id+1.3))*smoothstep(0., .4, uDrop*(1.+h));
        vec2 dv = f - c; float d = length(dv)/max(r,1e-3);
        if(d < 1.){
          float z = sqrt(max(1.-d*d, 0.));
          duv += -dv/sc*vec2(1./uAspect,1.)*(1.5+z)*.9*step(0., m);
          dropRim += smoothstep(.72, 1., d)*step(0., m);
          vec2 hv = dv/max(r,1e-3) - vec2(-.35,.4); dropHi += exp(-dot(hv,hv)*30.)*step(0., m);
        }
      }
    }
  }
  vec3 col;
  if(uCA > 0.){
    vec2 o = (uv-.5)*uCA;
    col = vec3(texture(tScene, uv+duv+o).r, texture(tScene, uv+duv).g, texture(tScene, uv+duv-o).b);
  } else col = texture(tScene, uv+duv).rgb;
  col += texture(tBloom, uv).rgb*uBloomK;
  col *= 1. - dropRim*.08*uDrop;
  col += vec3(.7,.8,.95)*dropHi*.10*uDrop;
  // the entry splash: the water tears open from the centre and runs out past the edges; soft foam threads, bubbles
  if(uSplash > 0.){
    vec2 c = (uv-.5)*vec2(uAspect,1.);
    float r = length(c), s = uSplashT, an = atan(c.y, c.x);
    float R = .42 + 1.1*(1. - (1.-s)*(1.-s));
    float tear = .10*sin(an*3. + 1.3 + s) + .06*sin(an*5. - .7 + s*2.) + .03*sin(an*8. + 2.1);
    float x = r - R*(1. + tear);
    // threads along the torn edge, broken by angle so the edge never closes into a ring
    float fA = pow(abs(sin(an*23. + 2.*sin(an*3. + s*3.))), 10.);
    float fB = pow(abs(sin(an*37. + 1.7 - s*2.)), 14.);
    float brk = smoothstep(.15, .75, .5 + .5*sin(an*4. + 2.*sin(an*2. - s*2.) + s*4.));
    float w = .05 + .05*s;
    float thr = (fA + .7*fB)*exp(-max(x, 0.)/(w*.5))*exp(min(x, 0.)/(w*.7));
    float edge = exp(-x*x/(w*w*.9));
    float foam = (edge*.7 + thr*.35)*brk;
    float core = exp(-r*r/.10)*(1. - s);
    vec3 add = vec3(.55,.75,1.)*foam*.30 + vec3(.30,.48,.85)*core*.26;
    // a short burst of broad rays from the surface above
    vec2 q = uv - vec2(.5, 1.25);
    float ra = atan(q.x, -q.y);
    float rays = pow(.5 + .5*sin(ra*9. + .7), 6.)*.7 + pow(.5 + .5*sin(ra*5. - 1.3), 4.)*.35;
    add += vec3(.20,.40,.80)*rays*smoothstep(.1, 1., uv.y)*sqrt(max(1. - s, 0.))*.10;
    // fine bubbles rushing up past the lens
    float bub = 0.;
    for(int k = 0; k < 2; k++){
      float N = k == 0 ? 60. : 110.;
      vec2 g = vec2(c.x, c.y - s*1.7)*N;
      vec2 id = floor(g), fq = fract(g) - .5;
      float h = h12(id + float(k)*9.1);
      if(h < .28*exp(-c.x*c.x/.2)){
        vec2 o = (vec2(h12(id + 3.3), h12(id + 7.7)) - .5)*.55;
        vec2 dq = (fq - o)*vec2(1., .6);
        float rr = .07 + .07*h12(id + 5.1);
        bub += smoothstep(rr, rr*.3, length(dq))*(k == 0 ? 1. : .6);
      }
    }
    add += vec3(.70,.82,1.)*bub*.22;
    col += add*uSplash;
  }
  col = lin2srgb(tone(col));
  vec2 vq = uv-.5; col *= 1. - uVig*dot(vq*vec2(uAspect*.62,1.), vq*vec2(uAspect*.62,1.))*.55;
  col += (h12(gl_FragCoord.xy + fract(uTime*13.)*400.) - .5)*uGrain*(1. - uSplash)*.018;
  // the pane now sits on the app's own pixels: the last frames cross over to them
  if(uXf > 0.) col = mix(col, textureLod(tApp, uv, 0.).rgb, uXf);
  gl_FragColor = vec4(clamp(col, 0., 1.), uAlpha);
}`,Ye=`
attribute float aSeed; attribute float aType;
uniform vec3 uCam; uniform float uTime, uBox, uK, uPx; uniform vec3 uPaneC, uPaneN;
varying float vA; varying float vT; varying float vD;
void main(){
  vec3 drift = aType < .5
    ? vec3(sin(uTime*.11+aSeed*6.)*.35, -uTime*.05, cos(uTime*.09+aSeed*5.)*.35)
    : vec3(sin(uTime*2.1+aSeed*31.)*.06, uTime*(.45+aSeed*.7), cos(uTime*1.7+aSeed*17.)*.06);
  vec3 f = fract(position + (drift - uCam)/uBox);
  vec3 w = uCam + (f-.5)*uBox;
  vec3 lr = abs(f-.5)*2.;
  float edge = 1. - smoothstep(.72, 1., max(lr.x, max(lr.y, lr.z)));
  float same = step(0., dot(w-uPaneC, uPaneN)*dot(uCam-uPaneC, uPaneN));
  vec4 mv = viewMatrix*vec4(w, 1.);
  gl_Position = projectionMatrix*mv;
  float d = max(-mv.z, .05);
  float base = aType < .5 ? .022 : .016 + .03*aSeed;
  float sz = base*uPx/d;
  float defocus = 1. + 4.*(1.-smoothstep(.4, 2.4, d));
  gl_PointSize = clamp(sz*defocus, 1.2, 46.);
  vA = edge*same*step(w.y, -.06)*uK*(aType < .5 ? .5 + .5*fract(aSeed*7.) : 1.)/(defocus*defocus)*exp(-d*.05);
  vT = aType; vD = defocus;
}`,je=`
precision highp float; varying float vA; varying float vT; varying float vD;
void main(){
  vec2 c = gl_PointCoord*2.-1.; float r = length(c); if(r > 1.) discard;
  if(vT < .5){ gl_FragColor = vec4(vec3(.45,.62,.82), .5*(1.-smoothstep(.2,1.,r))*vA); return; }
  // a bubble: a clear body, a lit top, a darker lower rim; out of focus it goes soft
  float soft = .08 + .25*clamp((vD - 1.)/4., 0., 1.);
  float body = 1. - smoothstep(1. - soft, 1., r);
  float rim = smoothstep(.45, .92, r)*body;
  float low = smoothstep(-.3, .8, c.y);
  vec2 hv = c - vec2(-.22, -.42); float hi = exp(-dot(hv,hv)*16.)*(1. - soft*1.5);
  vec3 col = mix(vec3(.62,.80,1.), vec3(.01,.03,.07), low);
  float a = rim*(.30 + .45*low) + .05*body;
  col = mix(col, vec3(1.), hi/(hi + a + 1e-3));
  gl_FragColor = vec4(col, clamp(max(a, hi), 0., 1.)*vA);
}`;function Ze({renderer:u,THREE:e,appTexture:y,viewport:P,options:f={}}){let i=P.w,o=P.h,p=P.dpr||1,S=f.lite??(i<760||i*o<6e5),v=f.reduce??(typeof matchMedia<"u"&&matchMedia("(prefers-reduced-motion: reduce)").matches),x=f.sceneScale??(S?.75:1),B=f.onHandoff||null,ce=i/o<1?Math.min(.3,Math.atan(Math.tan(32*Math.PI/180)*i/o)*.5):.3,$=i/o<1?.05:.1,Ce=(f.moon||new e.Vector3(Math.sin(ce)*Math.cos($),Math.sin($),-Math.cos(ce)*Math.cos($))).clone().normalize(),Ae=f.ringAxis||new e.Vector3(Math.sin(.1)*Math.cos(-.74),Math.sin(-.74),-Math.cos(.1)*Math.cos(-.74)).normalize(),ze=new e.Vector3(-.25,-1,.35).normalize(),ue=[],Me=[24,15,9.5,6.1,3.9,2.5,1.6,1.02,.66,.42,.27,.17],Te=.35;for(let t=0;t<12;t++){let s=Math.sin(t*12.9898+4.1)*43758.5453%1,a=Te+(Math.abs(s)-.5)*(t<3?1.4:2.8)+t*.9,r=2*Math.PI/Me[t],n=t<3?.028:t<6?.07:.09;ue.push(new e.Vector4(Math.cos(a),Math.sin(a),r,n/r))}let d=new e.PerspectiveCamera(42,i/o,.05,400),le=()=>f.fov??(i/o<1?64:42),W=document.createElement("canvas");W.width=2048,W.height=512;let q=new e.CanvasTexture(W);q.colorSpace=e.NoColorSpace,q.anisotropy=8,q.minFilter=e.LinearMipmapLinearFilter;let ne=()=>{let t=W.getContext("2d");t.clearRect(0,0,2048,512),t.fillStyle="#000",t.fillRect(0,0,2048,512),t.font="600 300px Geist, system-ui, sans-serif",t.letterSpacing="-12px",t.fillStyle="#fff",t.textAlign="center",t.textBaseline="middle",t.fillText(f.line||"Go under.",1024,270),q.needsUpdate=!0},J=f.line!==!1;if(J&&ne(),J&&f.fontUrl)try{new FontFace("Geist",`url(${f.fontUrl})`,{weight:"100 900"}).load().then(s=>{document.fonts.add(s),ne()}).catch(()=>{})}catch{}let re={type:e.HalfFloatType,minFilter:e.LinearFilter,magFilter:e.LinearFilter,depthBuffer:!1},z=new e.WebGLRenderTarget(1,1,re),_=S?4:5,w=[];for(let t=0;t<_;t++)w.push(new e.WebGLRenderTarget(1,1,re));let Q=new e.BufferGeometry;Q.setAttribute("position",new e.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));let M=new e.OrthographicCamera(-1,1,1,-1,0,1),se=[],L=(t,s,a={})=>{let r=new e.ShaderMaterial({vertexShader:Ke,fragmentShader:t,uniforms:s,depthTest:!1,depthWrite:!1,...a});se.push(r);let n=new e.Mesh(Q,r);n.frustumCulled=!1;let C=new e.Scene;return C.add(n),{scene:C,u:s}},l={uTime:{value:0},uLite:{value:S?1:0},uPixAng:{value:.001},uNear:{value:.25},uCamPos:{value:new e.Vector3},uCamR:{value:new e.Vector3},uCamU:{value:new e.Vector3},uCamF:{value:new e.Vector3},uTan:{value:new e.Vector2},uMoon:{value:Ce},uRingAxis:{value:Ae},uRingAng:{value:f.ringAng??1},uGal:{value:new e.Vector3(.82,.38,.42).normalize()},uLdir:{value:ze},uWaves:{value:ue},uNW:{value:S?9:12},uText:{value:q},uTextC:{value:new e.Vector3(0,4.2,-36)},uTextS:{value:new e.Vector2(11,2.75)},uTextK:{value:0},uApp:{value:y},uPaneC:{value:new e.Vector3},uPaneX:{value:new e.Vector3(1,0,0)},uPaneY:{value:new e.Vector3(0,1,0)},uPanePx:{value:new e.Vector2(100,100)},uPaneBlur:{value:3},uPaneCA:{value:0},uPaneCaus:{value:1},uPaneWob:{value:1},uPaneGlow:{value:1},uPaneBack:{value:1},uRim:{value:2},uShaftK:{value:0},uFarGlow:{value:0},uPaneFog:{value:1},uInkBg:{value:0},uGod:{value:0},uCrop:{value:new e.Vector4(0,0,1,1)}},ie=L(_e,l),K=L(Ie,{tSrc:{value:null},uTexel:{value:new e.Vector2}}),I=L(Re,{tSrc:{value:null},uTexel:{value:new e.Vector2}}),D=L(Oe,{tSrc:{value:null},uTexel:{value:new e.Vector2},uW:{value:1}},{blending:e.AdditiveBlending,transparent:!0}),h={tScene:{value:z.texture},tBloom:{value:w[0].texture},tApp:{value:y},uRes:{value:new e.Vector2},uAspect:{value:i/o},uTime:{value:0},uBloomK:{value:1},uCA:{value:0},uDrop:{value:0},uVig:{value:1},uGrain:{value:1},uFront:{value:-1},uRefr:{value:1},uInk:{value:1},uDone:{value:0},uAlpha:{value:1},uSplash:{value:0},uSplashT:{value:0},uXf:{value:0},uClearC:{value:new e.Vector2(.5,.52)}},ve=L(Xe,h,{transparent:!0,blending:e.NormalBlending}),R=S?1400:3600,G=new e.BufferGeometry,O=new Float32Array(R*3),fe=new Float32Array(R),me=new Float32Array(R),H=11,N=()=>(H=H*16807%2147483647,H/2147483647);for(let t=0;t<R;t++)O[t*3]=N(),O[t*3+1]=N(),O[t*3+2]=N(),fe[t]=N(),me[t]=N()<.16?1:0;G.setAttribute("position",new e.BufferAttribute(O,3)),G.setAttribute("aSeed",new e.BufferAttribute(fe,1)),G.setAttribute("aType",new e.BufferAttribute(me,1));let V={uCam:{value:new e.Vector3},uTime:{value:0},uBox:{value:14},uK:{value:0},uPx:{value:500},uPaneC:{value:l.uPaneC.value},uPaneN:{value:new e.Vector3(0,1,0)}},pe=new e.ShaderMaterial({vertexShader:Ye,fragmentShader:je,uniforms:V,transparent:!0,depthTest:!1,depthWrite:!1,blending:e.CustomBlending,blendEquation:e.AddEquation,blendSrc:e.SrcAlphaFactor,blendDst:e.OneMinusSrcAlphaFactor,blendSrcAlpha:e.ZeroFactor,blendDstAlpha:e.OneFactor}),de=new e.Points(G,pe);de.frustumCulled=!1;let E=new e.Scene;E.add(de);let X=!!f.dive,ke=Pe(X?[[0,1.15],[.3,1],[.4,.75],[.43,0],[.45,-.42],[.475,-.8],[.51,-1.35],[.6,-2.9],[.9,-4.7],[1,-4.9]]:[[0,1.15],[.3,.95],[.38,.42],[.415,.07],[.45,-.1],[.475,-.5],[.51,-1.3],[.6,-2.9],[.9,-4.7],[1,-4.9]]),Fe=Pe(X?[[0,-.035],[.3,-.2],[.43,-.54],[.45,-.5],[.5,-.2],[.56,-.05],[.75,-.02],[1,0]]:[[0,-.035],[.3,-.042],[.38,-.01],[.43,.13],[.47,.62],[.5,.6],[.565,-.6],[.6,-.78],[.75,-1],[1,-1.08]]),Be=t=>-42*t,Y=new e.Vector3,j=new e.Vector3,ee=new e.Vector3,T=0,he=0,A=0,k=null,te=!1,xe=new e.Vector4(0,0,1,1);function Ve(t){let s=.03*Math.sin(t*9+.4)+.05*c(.39,.43,t)*(1-c(.46,.52,t)),a=v?0:.015*Math.sin(T*.6)*(1-c(.35,.4,t)),r=f.entry,n=r?c(r.p0,r.p1,t):1;d.fov=r&&r.fov?b(r.fov,le(),c(r.p0,.47,t)):le(),d.aspect=i/o,d.updateProjectionMatrix();let C=ke(t)+a,g=Fe(t);d.position.set(v?0:.04*Math.sin(T*.3)*n,r?b(r.y,C,n):C,Be(t)),d.rotation.set(r?b(r.pitch,g,n):g,0,v?0:s*n,"YXZ"),d.updateMatrixWorld();let m=d.matrixWorld.elements;ee.set(m[0],m[1],m[2]),j.set(m[4],m[5],m[6]),Y.set(-m[8],-m[9],-m[10])}function ge(t,s=1/60){if(T+=Math.min(s,.1)*(v?.25:1),he=Z(t),k){let ye=Z((performance.now()-k.t0)/k.dur);if(A=b(k.from,1,1-Math.pow(1-ye,3)),ye>=1){let We=k.resolve;k=null,A=1,We()}}else A=he;let a=A;Ve(a);let r=Math.tan(d.fov*Math.PI/360);l.uTime.value=T,h.uTime.value=T,V.uTime.value=T,l.uCamPos.value.copy(d.position),l.uCamR.value.copy(ee),l.uCamU.value.copy(j),l.uCamF.value.copy(Y),l.uTan.value.set(r*d.aspect,r),l.uPixAng.value=2*r/(o*x),l.uTextK.value=J?c(.02,.1,a)*(1-c(.25,.33,a)):0;let n=Math.min(13,36*r*d.aspect*.86);l.uTextS.value.set(n,n/4),l.uTextC.value.set(0,4+1.2*c(.2,.34,a)+n*.05,-38);let C=i/o,g=xe,m=c(.85,.93,a),Ue=1-Math.pow(1-Z((a-.452)/.12),3),Le=(g.z-g.x)*i/Math.max(1,(g.w-g.y)*o),U=C<1?(i-32)/i:b(.42,.7,c(.452,.7,a))+.04*c(.7,.85,a),F=U*C/Le;F>.92&&(U*=.92/F,F=.92),U=b(U,1,m),F=b(F,1,m),l.uCrop.value.set(b(g.x,0,m),b(g.y,0,m),b(g.z,1,m),b(g.w,1,m));let De=b(-(1+F)-.15,0,Ue),we=b(14,3,c(.452,.7,a)),ae=we*r,Ge=ae*d.aspect;l.uPaneC.value.copy(d.position).addScaledVector(Y,we).addScaledVector(j,De*ae),l.uPaneX.value.copy(ee).multiplyScalar(U*Ge),l.uPaneY.value.copy(j).multiplyScalar(F*ae),V.uPaneN.value.copy(Y).negate(),l.uPanePx.value.set(Math.max(U*i,1)*x,Math.max(F*o,1)*x),l.uPaneFog.value=1-c(.452,.56,a),l.uInkBg.value=c(.74,.84,a),l.uPaneBlur.value=.8*(1-c(.5,.66,a)),l.uFarGlow.value=0,l.uPaneCA.value=v?0:.003*(1-c(.76,.85,a)),l.uPaneCaus.value=v?.4*(1-c(.74,.85,a)):1-c(.74,.85,a),l.uPaneWob.value=v?0:1-c(.76,.85,a),l.uPaneBack.value=1-c(.74,.85,a),l.uPaneGlow.value=1-c(.74,.84,a),l.uRim.value=b(1.6,1,c(.6,.85,a))*(1-c(.78,.86,a)),l.uGod.value=(v?.5:c(.5,.6,a))*(1-c(.74,.84,a)),l.uShaftK.value=c(.45,.49,a)*(1+.7*c(.47,.5,a)*(1-c(.56,.62,a)))*(1-c(.72,.84,a));let Ne=d.position.y<.2;V.uK.value=Ne?c(.42,.48,a)*(1-c(.74,.84,a)):0,V.uCam.value.copy(d.position),V.uPx.value=o*x/(2*r),h.uDrop.value=v||X?0:c(.385,.405,a)*(1-c(.445,.47,a)),h.uSplash.value=X&&!v?c(.4355,.4375,a)*(1-c(.458,.466,a)):0,h.uSplashT.value=Math.min(1,Math.max(0,(a-.4365)/.026)),h.uCA.value=v?0:.006*c(.4,.43,a)*(1-c(.46,.5,a)),h.uBloomK.value=b(1,.45,c(.7,.78,a))*(1-c(.76,.85,a)),h.uVig.value=1-c(.74,.84,a),h.uGrain.value=v?0:1-c(.74,.84,a),h.uXf.value=c(.93,.966,a);let oe=a>=.968;h.uDone.value=oe?1:0,oe&&!te&&(te=!0,B&&B()),oe||(te=!1)}function qe(t=null,s=1){h.uAlpha.value=s;let a=u.getRenderTarget(),r=u.autoClear;if(u.autoClear=!1,h.uDone.value<.5){u.setRenderTarget(z),u.render(ie.scene,M),V.uK.value>0&&u.render(E,d),K.u.tSrc.value=z.texture,K.u.uTexel.value.set(1/z.width,1/z.height),u.setRenderTarget(w[0]),u.render(K.scene,M);for(let n=1;n<_;n++)I.u.tSrc.value=w[n-1].texture,I.u.uTexel.value.set(1/w[n-1].width,1/w[n-1].height),u.setRenderTarget(w[n]),u.render(I.scene,M);for(let n=_-2;n>=0;n--)D.u.tSrc.value=w[n+1].texture,D.u.uTexel.value.set(1/w[n+1].width,1/w[n+1].height),D.u.uW.value=.9,u.setRenderTarget(w[n]),u.render(D.scene,M)}u.setRenderTarget(t),u.render(ve.scene,M),u.setRenderTarget(a),u.autoClear=r}function be(t,s,a=p){i=t,o=s,p=a;let r=Math.max(1,Math.round(i*p)),n=Math.max(1,Math.round(o*p));z.setSize(Math.max(1,Math.round(r*x)),Math.max(1,Math.round(n*x)));let C=Math.max(1,r>>1),g=Math.max(1,n>>1);for(let m=0;m<_;m++)w[m].setSize(C,g),C=Math.max(1,C>>1),g=Math.max(1,g>>1);h.uRes.value.set(r,n),h.uAspect.value=i/o}return be(i,o,p),{update:ge,render:qe,resize:be,isLegible:(t=A)=>t>=.85,complete(t=500){return A>=.968?Promise.resolve():v||t<=0?(k=null,A=1,ge(1,0),Promise.resolve()):new Promise(s=>{k={from:A,t0:performance.now(),dur:t,resolve:s}})},get progress(){return A},setAppTexture(t,s){l.uApp.value=t,h.tApp.value=t,s&&xe.set(s[0],s[1],s[2],s[3])},async compile(){if(!u.compileAsync)return;let t=u.getRenderTarget();u.setRenderTarget(z),await u.compileAsync(ie.scene,M),await u.compileAsync(E,d),u.setRenderTarget(w[0]);for(let s of[K,I,D])await u.compileAsync(s.scene,M);u.setRenderTarget(null),await u.compileAsync(ve.scene,M),u.setRenderTarget(t)},get handedOff(){return h.uDone.value>.5},set time(t){T=t},get time(){return T},camera:d,_u:{scene:l,comp:h},dispose(){z.dispose(),w.forEach(t=>t.dispose()),q.dispose(),G.dispose(),pe.dispose(),Q.dispose(),se.forEach(t=>t.dispose())}}}export{Ze as createEnding};
