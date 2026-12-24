"""Symbol für Zeitraster: Bordeaux, Raster, Ober- und Unterstimme."""
from PIL import Image, ImageDraw
u=2; im=Image.new("RGBA",(1024*u,1024*u),(0,0,0,0)); d=ImageDraw.Draw(im)
d.rounded_rectangle([100*u,100*u,924*u,924*u],radius=185*u,fill=(0x5E,0x1A,0x2B))
for i in range(1,8):
    v=(100+i*103)*u; d.line([v,130*u,v,894*u],fill=(0x7d,0x35,0x48),width=5*u); d.line([130*u,v,894*u,v],fill=(0x7d,0x35,0x48),width=5*u)
def z(p,c):
    p=[(x*u,y*u) for x,y in p]; w=46*u; d.line(p,fill=c,width=w)
    for x,y in p: d.ellipse([x-w/2,y-w/2,x+w/2,y+w/2],fill=c)
z([(210,440),(370,440),(370,300),(580,300),(580,390),(814,390)],"white")
z([(210,720),(440,720),(440,610),(660,610),(660,680),(814,680)],(0xE3,0x8A,0x9D))
im.resize((1024,1024),Image.LANCZOS).save("mac/AppIcon.icns")
