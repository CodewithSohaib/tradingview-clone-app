"""The basket simulator on a fair random walk with no costs must break even on average, and must match a slow plain-Python version."""
import sys; sys.path.insert(0, __file__.rsplit("/",1)[0])
import numpy as np, pandas as pd
from grid import basket

def slow(o,h,l,c,go,a,step,tp,mult,maxn,r0):
    eq=1.0; legs=[]; res=[]; k=0; d=0
    for k in range(len(o)):
        if not legs and go[k]!=0 and a[k]>0: d=int(go[k]); A=a[k]; legs=[(o[k], r0*eq/A)]; lvl=o[k]-d*step*A; e0=eq
        if legs:
            lo,hi=(l[k],h[k]) if d>0 else (h[k],l[k])
            while len(legs)<maxn and (lo-lvl)*d<=0: legs.append((lvl, legs[-1][1]*mult)); lvl-=d*step*A
            U=sum(u for _,u in legs); avg=sum(p*u for p,u in legs)/U
            if eq+d*(lo-avg)*U<=0: res.append(-1.0); return res,0.0
            if (hi-avg)*d>=tp*A: eq+=tp*A*U; res.append(eq/e0-1); legs=[]
    return res,eq if not legs else eq+d*(c[-1]-avg)*U

rs=np.random.default_rng(3); fin=[]; wins=[]; blown=0; mism=0
for t in range(400):
    n=6000; x=rs.standard_normal((n,20))*1.0/np.sqrt(20); p=3000+np.cumsum(x.ravel()).reshape(n,20); o=np.r_[3000,p[:-1,-1]]; h=np.maximum(p.max(1),o); l=np.minimum(p.min(1),o); c=p[:,-1]
    go=np.full(n,1 if t%2 else -1,"i1"); a=np.full(n,2.0); mult=(1.0,1.5,2.0)[t%3]; z=np.zeros(n,"i4")
    r,mdd,bl,path=basket(o,h,l,c,o,h,l,c,go,a,1.0,0.5,mult,30,0.002,0.0,0.0,z,0.0); fin.append(path[-1]); blown+=bl>=0; r=np.array(r); wins.append((r[:,3]>0).mean())
    if t<60:
        q,e=slow(o,h,l,c,go,a,1.0,0.5,mult,30,0.002); mism+= (len(q)!=len(r)) or abs(e-path[-1])>1e-6*max(1,abs(e))
fin=np.array(fin); print(f"fair game: average final equity {fin.mean():.3f} +/- {fin.std()/20:.3f} (should be 1), baskets won {np.mean(wins)*100:.1f}%, accounts wiped out {blown/4:.1f}%, mismatches with slow version {mism}/60")
