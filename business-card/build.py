#!/usr/bin/env python3
"""Fills the card template (contact details + QR code) -> index.html. Edit the CONFIG block, then run render.js."""
import segno, io, os, re
HERE=os.path.dirname(os.path.abspath(__file__))
CONFIG=dict(
  NAME="Efrem Yates", ROLE="Project Coordinator",
  PHONE="(717) 598-5441", EMAIL="eyates717@comcast.net",
  WEB="3rdpowersoul.com",                                   # <- text printed on the card; confirm before printing
  QR_URL="https://3rd-power-family-soul.thetoptenfotography.workers.dev/",   # <- what the QR code opens
)
qr=segno.make(CONFIG["QR_URL"],error="m",boost_error=False)
m=[list(r) for r in qr.matrix]; n=len(m); q=1   # 1-module margin inside the ivory panel
rects=[]
for y,row in enumerate(m):
    x=0
    while x<n:
        if row[x]:
            s=x
            while x<n and row[x]: x+=1
            rects.append(f"M{s+q} {y+q}h{x-s}v1h-{x-s}z")
        else: x+=1
svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n+2*q} {n+2*q}" shape-rendering="crispEdges"><path fill="#0b0c10" d="{"".join(rects)}"/></svg>'
t=open(HERE+"/card-template.html",encoding="utf-8").read()
for k,v in CONFIG.items():
    if k!="QR_URL": t=t.replace(f"%%{k}%%",v)
t=t.replace("%%QR%%",svg)
open(HERE+"/index.html","w",encoding="utf-8").write(t); print("QR modules:",n,"| built index.html")
