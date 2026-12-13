// Liquid-glass logo: the flat mark's circles, given depth and lit by moving studio lights.
export const liquidLogo = (canvas, { at = () => .5, y = () => 0, scale = () => 1, still = false, time = 4 } = {}) => {
  const gl = canvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: still });
  if (!gl) return false;
  const frag = `precision highp float;
uniform vec2 R; uniform float T; uniform vec3 V; uniform vec2 M;
const float K = 0.2400;
float blob(vec2 p){
  vec3 c[5];
  c[0]=vec3(0.0000,-0.0400,0.3800);
  c[1]=vec3(-0.2160,0.4062,0.2300);
  c[2]=vec3(0.4375,0.1421,0.2000);
  c[3]=vec3(0.2347,-0.4415,0.2400);
  c[4]=vec3(-0.4698,-0.1710,0.2100);
  float d=length(p-c[0].xy)-c[0].z;
  for(int i=1;i<5;i++){
    vec2 w=.014*vec2(sin(T*.7+float(i)*2.1),cos(T*.6+float(i)*1.7));
    float e=length(p-c[i].xy-w)-c[i].z,h=clamp(.5+.5*(e-d)/K,0.,1.);
    d=mix(e,d,h)-K*h*(1.-h);
  }
  return min(d,length(p-vec2(0.3595,0.7370)-.02*vec2(sin(T*.5),cos(T*.43)))-0.1450);
}
// A round bevel no wider than the thinnest arm, plus one soft dome, so no arm gets a pinched centre.
float hgt(vec2 p){float s=clamp(-blob(p)/.14,0.,1.);return .14*sqrt(1.-(1.-s)*(1.-s))+.2*exp(-dot(p,p)*1.9);}
float band(float v,float c,float w){return exp(-pow((v-c)/w,2.));}
float studio(vec3 r){
  float a=r.x*.8+r.y*.6+.16*sin(r.y*4.+T*.35)+M.x*.25,b=r.y*.9-r.x*.35+.12*sin(r.x*5.-T*.3)+M.y*.25;
  return 1.25*band(a,.72,.07)+.55*band(a,.42,.035)+.9*band(b,-.66,.06)+.4*band(b,.55,.16)+.28*band(a,-.5,.2);
}
float folds(vec2 p){
  p+=.35*vec2(sin(p.y*1.3+T*.1),cos(p.x*1.1-T*.08));p+=.2*vec2(sin(p.y*2.6-T*.07),cos(p.x*2.2));
  float v=sin(p.x*1.7+p.y*2.3);return pow(1.-abs(v),14.);
}
void main(){
  vec2 p=((gl_FragCoord.xy-.5*R)/min(R.x,R.y)*2.-V.xy)/V.z;float px=2./min(R.x,R.y)/V.z,d=blob(p);
  vec3 bg=vec3(.043);
  bg+=vec3(folds(p*.8),folds(p*.8+.012),folds(p*.8+.024))*.2*smoothstep(.0,.7,d);
  bg*=1.-.55*exp(-max(d,0.)*7.);
  vec2 e=vec2(.006,0.);
  vec3 n=normalize(vec3(hgt(p-e.xy)-hgt(p+e.xy),hgt(p-e.yx)-hgt(p+e.yx),2.*e.x));
  vec3 r=reflect(vec3(0.,0.,-1.),n);float f=pow(1.-clamp(n.z,0.,1.),2.4),k=.045+.09*f;
  vec3 s=vec3(studio(r+vec3(k,k*.5,0.)),studio(r),studio(r-vec3(k,k*.5,0.)));
  vec3 c=vec3(.012)+s*(.5+.7*f)+vec3(.35,.42,.55)*f*.28;
  c+=vec3(1.)*.5*smoothstep(-.02,-.004,d)*(.35+.65*smoothstep(-.3,.9,n.x*.6+n.y*.8));
  c=c/(1.+c*.22);
  gl_FragColor=vec4(mix(c,bg,smoothstep(-px,px,d)),1.);
}`;
  const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}')); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'a'), 2, gl.FLOAT, false, 0, 0);
  const u = n => gl.getUniformLocation(pr, n), uR = u('R'), uT = u('T'), uV = u('V'), uM = u('M');
  const calm = still || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let tx = 0, ty = 0, mx = 0, my = 0;
  const draw = t => {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * dpr) || canvas.width, h = Math.round(canvas.clientHeight * dpr) || canvas.height;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.uniform2f(uR, w, h); gl.uniform1f(uT, t); gl.uniform3f(uV, (at() - .5) * 2 * w / Math.min(w, h), y(), scale()); gl.uniform2f(uM, mx, my); gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  if (calm) { draw(time); if (!still) new ResizeObserver(() => draw(time)).observe(canvas); return true; }
  const move = e => { tx = e.clientX / innerWidth * 2 - 1; ty = 1 - e.clientY / innerHeight * 2; };
  addEventListener('pointermove', move, { passive: true });
  const loop = ms => {
    if (!canvas.isConnected) { removeEventListener('pointermove', move); gl.getExtension('WEBGL_lose_context')?.loseContext(); return; }
    mx += (tx - mx) * .05; my += (ty - my) * .05; draw(time + ms / 1000); requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop); return true;
};
